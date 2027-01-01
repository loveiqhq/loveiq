/**
 * The payment rows' writes (server/payment.ts) carry the rules in their filters: a flip to paid only
 * from pending (so it happens once), the report opened only while it is closed, locked again only
 * when no paid payment is left, and the private link's token only ever sent as its hash.
 */
import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  markPaymentPaid,
  relockUnlessPaid,
  reportByToken,
  unlockResponse,
  voidPaymentByIntent,
} from "@features/libido-blueprint/server/payment";
import { reportTexts } from "@features/libido-blueprint/server/store";
import logger from "@shared/observability/logger";

const TOKEN = `Tk_${"q".repeat(29)}`;
const RESPONSE_ID = "5f0e2b1c-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const PAYMENT_ID = "0b7c3f8e-2d4a-4c1e-9f3b-5a6d7e8f9a0b";
const PAID = { id: PAYMENT_ID, response_id: RESPONSE_ID, status: "paid" };

const answer = (body: unknown, ok = true) =>
  ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response;
const calls = () =>
  mockFetch.mock.calls.map(([url, init]) => ({
    url: String(url),
    method: (init as { method?: string })?.method ?? "GET",
    body: (init as { body?: string })?.body ? JSON.parse((init as { body: string }).body) : null,
  }));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  mockFetch.mockResolvedValue(answer([]));
});

describe("libido_blueprint_payment and unlocked_at", () => {
  it("looks a report up by its token's hash, never the token", async () => {
    mockFetch.mockResolvedValue(answer([{ id: RESPONSE_ID, unlocked_at: null }]));
    expect(await reportByToken(TOKEN)).toEqual({ id: RESPONSE_ID, unlocked_at: null });
    const [{ url }] = calls();
    expect(url).toContain(createHash("sha256").update(TOKEN).digest("hex"));
    expect(url).not.toContain(TOKEN);
    mockFetch.mockClear();
    expect(await reportByToken("../x")).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("flips a row to paid only from pending, and says whether this call did", async () => {
    mockFetch.mockResolvedValue(answer([PAID]));
    const flipped = await markPaymentPaid({
      amountPaidCents: 699,
      currency: "EUR",
      id: PAYMENT_ID,
      isTest: false,
      paidAt: "2026-12-18T10:05:00.000Z",
      paymentIntentId: "pi_1",
    });
    expect(flipped?.id).toBe(PAYMENT_ID);
    const [patch] = calls();
    expect(patch.method).toBe("PATCH");
    expect(patch.url).toContain(`id=eq.${PAYMENT_ID}&status=eq.pending`);
    // With what brought its survey, for the #payments line.
    expect(patch.url).toContain("libido_blueprint_response(utm_source,utm_campaign)");
    expect(patch.body).toMatchObject({ status: "paid", amount_paid_cents: 699, currency: "eur" });

    mockFetch.mockResolvedValue(answer([]));
    expect(
      await markPaymentPaid({
        amountPaidCents: 699,
        currency: "eur",
        id: PAYMENT_ID,
        isTest: false,
        paidAt: "2026-12-18T10:05:00.000Z",
        paymentIntentId: "pi_1",
      })
    ).toBeNull();
    mockFetch.mockResolvedValue(answer({ message: "down" }, false));
    await expect(
      markPaymentPaid({
        amountPaidCents: 699,
        currency: "eur",
        id: PAYMENT_ID,
        isTest: false,
        paidAt: "2026-12-18T10:05:00.000Z",
        paymentIntentId: "pi_1",
      })
    ).rejects.toThrow("libido_payment_paid_failed");
  });

  it("opens the report only while it is closed, and throws when it can't", async () => {
    await unlockResponse(RESPONSE_ID, "2026-12-18T10:05:00.000Z");
    const [patch] = calls();
    expect(patch.url).toContain(
      `libido_blueprint_response?id=eq.${RESPONSE_ID}&unlocked_at=is.null`
    );
    expect(patch.body).toEqual({ unlocked_at: "2026-12-18T10:05:00.000Z" });
    mockFetch.mockResolvedValue(answer({}, false));
    await expect(unlockResponse(RESPONSE_ID, "x")).rejects.toThrow("unlock failed");
  });

  it("locks the report again only when no paid payment is left", async () => {
    mockFetch.mockResolvedValueOnce(answer([PAID]));
    expect(await relockUnlessPaid(RESPONSE_ID)).toBe(false);
    expect(calls()).toHaveLength(1);

    mockFetch.mockClear();
    mockFetch.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([]));
    expect(await relockUnlessPaid(RESPONSE_ID)).toBe(true);
    const [lookup, patch] = calls();
    expect(lookup.url).toContain(`response_id=eq.${RESPONSE_ID}&status=eq.paid`);
    expect(patch.method).toBe("PATCH");
    expect(patch.body).toEqual({ unlocked_at: null });
  });

  it("voids only a paid row of the refunded intent, and throws so Stripe retries", async () => {
    await voidPaymentByIntent("pi_1");
    const [patch] = calls();
    expect(patch.url).toContain("stripe_payment_intent_id=eq.pi_1&status=eq.paid");
    expect(patch.body).toEqual({ status: "refunded" });
    mockFetch.mockResolvedValue(answer({}, false));
    await expect(voidPaymentByIntent("pi_1")).rejects.toThrow("libido_payment_void_failed");
  });
});

describe("libido_blueprint_text", () => {
  it("reads every text past the API's 1,000-row cap, and never trips its cut-short alarm", async () => {
    const rows = Array.from({ length: 1_600 }, (_, i) => ({
      key: `report:T${String(i).padStart(4, "0")}`,
      text: "x",
      labels: null,
    }));
    // As PostgREST answers: at most 1,000 rows, from the offset.
    mockFetch.mockImplementation(async (url: string) => {
      const q = new URL(url).searchParams;
      const from = Number(q.get("offset") ?? 0);
      const page = rows.slice(from, from + Math.min(Number(q.get("limit") ?? 1_000), 1_000));
      const span = page.length ? `${from}-${from + page.length - 1}` : "*";
      return new Response(JSON.stringify(page), { headers: { "content-range": `${span}/*` } });
    });
    expect((await reportTexts()).blocks.size).toBe(1_600);
    expect(logger.error).not.toHaveBeenCalled();
  });
});
