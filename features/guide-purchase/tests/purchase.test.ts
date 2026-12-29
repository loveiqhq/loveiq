import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchWithTimeout = vi.fn();

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  GUIDE_TOKEN_REGEX,
  guideCookieName,
  readGuideToken,
} from "@features/guide-purchase/logic/journey";
import {
  GUIDE_COOKIE_MAX_AGE_SECONDS,
  createPendingPurchase,
  findPurchaseById,
  findPurchaseByPaymentIntent,
  findPurchaseByToken,
  findRecentPaidGuideDuplicate,
  generateGuideToken,
  guideCookieOptions,
  hasPaidGuide,
  markPurchaseExpired,
  markPurchasePaid,
  markPurchaseRefundedUnconfirmed,
  restorePurchaseByPaymentIntent,
  setPurchaseSession,
  voidPurchaseByPaymentIntent,
  type GuidePurchase,
} from "@features/guide-purchase/server/purchase";

const TOKEN = `gde_${"a".repeat(32)}`;

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
  prefer: string | undefined;
}

let calls: Call[] = [];

function respond(body: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
}

function routeFetch(reply: (call: Call) => Response) {
  mockFetchWithTimeout.mockImplementation(
    async (
      url: string,
      options: { method?: string; body?: string; headers?: Record<string, string> } = {}
    ) => {
      const call: Call = {
        url,
        method: options.method ?? "GET",
        body: options.body ? (JSON.parse(options.body) as Record<string, unknown>) : null,
        prefer: options.headers?.Prefer,
      };
      calls.push(call);
      return reply(call);
    }
  );
}

function row(overrides: Partial<GuidePurchase> = {}): GuidePurchase {
  return {
    id: 7,
    token: TOKEN,
    guide: "body_confidence",
    status: "pending",
    stripe_session_id: "cs_test_1",
    stripe_payment_intent_id: null,
    amount_cents: null,
    list_price_cents: 399,
    currency: "EUR",
    customer_email: null,
    is_test: false,
    utm_tracker: null,
    paid_at: null,
    created_at: "2026-12-04T18:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  calls = [];
  mockFetchWithTimeout.mockReset();
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("readGuideToken", () => {
  it("reads the token from either name outside production", () => {
    expect(readGuideToken(`a=1; __liq_gd=${TOKEN}`, "body_confidence")).toBe(TOKEN);
    expect(readGuideToken(`__Host-liq_gd=${TOKEN}; b=2`, "body_confidence")).toBe(TOKEN);
  });

  it("keeps each guide's purchase in its own cookie: buying one never loses the other", () => {
    const other = `gde_${"n".repeat(32)}`;
    const both = `__liq_gd=${TOKEN}; __liq_gd_np=${other}`;
    expect(readGuideToken(both, "body_confidence")).toBe(TOKEN);
    expect(readGuideToken(both, "novelty_play")).toBe(other);
    expect(readGuideToken(`__liq_gd=${TOKEN}`, "novelty_play")).toBeNull();
    expect(readGuideToken(`__Host-liq_gd_np=${other}`, "novelty_play")).toBe(other);
  });

  it("ignores other cookies, malformed values and an empty header", () => {
    for (const header of [
      null,
      "",
      `__liq_pp=rpp_${"a".repeat(32)}`,
      "__liq_gd=gde_short",
      `__liq_gd=${TOKEN}x`,
      "__liq_gd=%E0%A4%A",
    ]) {
      expect(readGuideToken(header, "body_confidence")).toBeNull();
    }
  });
});

describe("token and cookie", () => {
  it("mints unique tokens in the accepted format", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateGuideToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(GUIDE_TOKEN_REGEX);
  });

  it("keeps the token away from page scripts, for a year", () => {
    const options = guideCookieOptions();
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(options.maxAge).toBe(GUIDE_COOKIE_MAX_AGE_SECONDS);
    expect(GUIDE_COOKIE_MAX_AGE_SECONDS).toBe(60 * 60 * 24 * 365);
  });

  it("uses the plain cookie name outside production (no __Host- on http)", () => {
    expect(guideCookieName("body_confidence")).toBe("__liq_gd");
    expect(guideCookieName("novelty_play")).toBe("__liq_gd_np");
  });
});

describe("createPendingPurchase", () => {
  it("inserts a pending row with the list price and attribution", async () => {
    routeFetch(() => respond([row()]));
    const created = await createPendingPurchase({
      currency: "eur",
      guide: "body_confidence",
      listPriceCents: 399,
      token: TOKEN,
      utmTracker: '{"utm_source":"ig"}',
    });
    expect(created?.id).toBe(7);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://db.example/rest/v1/guide_purchase");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].prefer).toBe("return=representation");
    expect(calls[0].body).toEqual({
      token: TOKEN,
      guide: "body_confidence",
      status: "pending",
      list_price_cents: 399,
      currency: "EUR",
      utm_tracker: '{"utm_source":"ig"}',
    });
  });

  it("returns null when the insert fails", async () => {
    routeFetch(() => respond({ message: "boom" }, false));
    expect(
      await createPendingPurchase({
        currency: "EUR",
        guide: "body_confidence",
        listPriceCents: 399,
        token: TOKEN,
        utmTracker: null,
      })
    ).toBeNull();
  });
});

describe("setPurchaseSession", () => {
  it("points a pending or expired row at its new session, pending again", async () => {
    routeFetch(() => respond(null));
    expect(await setPurchaseSession({ id: 7, stripeSessionId: "cs_test_2" })).toBe(true);
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toContain("guide_purchase?id=eq.7&status=in.(pending,expired)");
    expect(calls[0].body).toMatchObject({ stripe_session_id: "cs_test_2", status: "pending" });
  });

  it("says so when the stamp fails", async () => {
    routeFetch(() => respond(null, false));
    expect(await setPurchaseSession({ id: 7, stripeSessionId: "cs_test_2" })).toBe(false);
  });
});

describe("lookups", () => {
  it("never queries for a malformed token", async () => {
    routeFetch(() => respond([row()]));
    expect(await findPurchaseByToken("gde_nope")).toBeNull();
    expect(await findPurchaseByToken(`rpp_${"a".repeat(32)}`)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("finds a row by token, id and payment intent", async () => {
    routeFetch(() => respond([row()]));
    expect((await findPurchaseByToken(TOKEN))?.id).toBe(7);
    expect(calls[0].url).toContain(`guide_purchase?token=eq.${TOKEN}&select=`);
    expect(calls[0].url).toContain("&limit=1");
    expect((await findPurchaseById(7))?.id).toBe(7);
    expect(calls[1].url).toContain("guide_purchase?id=eq.7&select=");
    expect((await findPurchaseByPaymentIntent("pi_1"))?.id).toBe(7);
    expect(calls[2].url).toContain("guide_purchase?stripe_payment_intent_id=eq.pi_1&select=");
  });

  it("finds another paid purchase of the same guide from the same address since a time", async () => {
    routeFetch(() => respond([row({ id: 5, status: "paid" })]));
    const since = new Date("2026-12-02T18:00:00.000Z");
    const found = await findRecentPaidGuideDuplicate({
      customerEmail: "buyer+1@example.com",
      guide: "body_confidence",
      excludeId: 7,
      since,
    });
    expect(found?.id).toBe(5);
    // Encoded, or PostgREST reads the + as a space and never matches the address.
    expect(calls[0].url).toContain("guide_purchase?customer_email=eq.buyer%2B1%40example.com&");
    expect(calls[0].url).toContain("&guide=eq.body_confidence&id=neq.7&status=eq.paid&");
    expect(calls[0].url).toContain(`&paid_at=gt.${encodeURIComponent(since.toISOString())}&`);
    expect(calls[0].url).toContain("&limit=1");
  });

  it("refuses an id that is not a positive integer without a request", async () => {
    routeFetch(() => respond([row()]));
    expect(await findPurchaseById(0)).toBeNull();
    expect(await findPurchaseById(Number.NaN)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("throws when the database answers with an error", async () => {
    routeFetch(() => respond({ message: "boom" }, false));
    await expect(findPurchaseByToken(TOKEN)).rejects.toThrow("guide_purchase_lookup_failed");
  });
});

describe("markPurchasePaid", () => {
  const paid = {
    amountCents: 399,
    currency: "eur",
    customerEmail: "buyer@example.com",
    id: 7,
    isTest: false,
    paidAt: "2026-12-04T18:05:00.000Z",
    paymentIntentId: "pi_1",
  };

  it("flips pending to paid and returns the row it flipped", async () => {
    routeFetch(() => respond([row({ status: "paid" })]));
    const flipped = await markPurchasePaid(paid);
    expect(flipped?.status).toBe("paid");
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toContain("guide_purchase?id=eq.7&status=eq.pending&select=");
    expect(calls[0].prefer).toBe("return=representation");
    expect(calls[0].body).toMatchObject({
      status: "paid",
      amount_cents: 399,
      currency: "EUR",
      customer_email: "buyer@example.com",
      is_test: false,
      paid_at: "2026-12-04T18:05:00.000Z",
      stripe_payment_intent_id: "pi_1",
    });
  });

  it("returns null when another path flipped it first", async () => {
    routeFetch(() => respond([]));
    expect(await markPurchasePaid(paid)).toBeNull();
  });
});

describe("expiry and refunds", () => {
  it("expires a row only while it is pending on that session", async () => {
    routeFetch(() => respond(null));
    await markPurchaseExpired({ id: 7, stripeSessionId: "cs_test_1" });
    expect(calls[0].url).toContain(
      "guide_purchase?id=eq.7&status=eq.pending&stripe_session_id=eq.cs_test_1"
    );
    expect(calls[0].body).toMatchObject({ status: "expired" });
  });

  it("marks a row refunded before it was confirmed, and stamps the payment intent", async () => {
    routeFetch(() => respond([{ id: 7 }]));
    expect(await markPurchaseRefundedUnconfirmed({ id: 7, paymentIntentId: "pi_1" })).toBe(true);
    expect(calls[0].url).toContain("guide_purchase?id=eq.7&status=in.(pending,expired)");
    expect(calls[0].body).toMatchObject({ status: "refunded", stripe_payment_intent_id: "pi_1" });
  });

  it("voids a paid row by its payment intent", async () => {
    routeFetch(() => respond([row({ status: "refunded" })]));
    const voided = await voidPurchaseByPaymentIntent("pi_1");
    expect(voided).toHaveLength(1);
    expect(calls[0].url).toContain(
      "guide_purchase?stripe_payment_intent_id=eq.pi_1&status=eq.paid&select="
    );
    expect(calls[0].body).toMatchObject({ status: "refunded" });
  });

  it("restores a refunded row when a dispute is won", async () => {
    routeFetch(() => respond([row({ status: "paid" })]));
    const restored = await restorePurchaseByPaymentIntent("pi_1");
    expect(restored).toHaveLength(1);
    expect(calls[0].url).toContain(
      "guide_purchase?stripe_payment_intent_id=eq.pi_1&status=eq.refunded&select="
    );
    expect(calls[0].body).toMatchObject({ status: "paid" });
  });

  it("does nothing without a payment intent, and never throws", async () => {
    routeFetch(() => {
      throw new Error("network down");
    });
    expect(await voidPurchaseByPaymentIntent(null)).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(await voidPurchaseByPaymentIntent("pi_1")).toEqual([]);
    expect(await restorePurchaseByPaymentIntent("pi_1")).toEqual([]);
  });
});

describe("hasPaidGuide", () => {
  it("is true only for a paid row of a well-formed token", async () => {
    routeFetch(() => respond([row({ status: "paid" })]));
    expect(await hasPaidGuide(TOKEN, "body_confidence")).toBe(true);
    routeFetch(() => respond([row({ status: "pending" })]));
    expect(await hasPaidGuide(TOKEN, "body_confidence")).toBe(false);
    routeFetch(() => respond([row({ status: "refunded" })]));
    expect(await hasPaidGuide(TOKEN, "body_confidence")).toBe(false);
    routeFetch(() => respond([]));
    expect(await hasPaidGuide(TOKEN, "body_confidence")).toBe(false);
  });

  it("opens only the guide that was bought", async () => {
    routeFetch(() => respond([row({ status: "paid", guide: "novelty_play" })]));
    expect(await hasPaidGuide(TOKEN, "novelty_play")).toBe(true);
    expect(await hasPaidGuide(TOKEN, "body_confidence")).toBe(false);
  });

  it("is false for a malformed token without asking the database", async () => {
    routeFetch(() => respond([row({ status: "paid" })]));
    expect(await hasPaidGuide("gde_x", "body_confidence")).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("throws when the lookup fails, so the page decides", async () => {
    routeFetch(() => respond(null, false));
    await expect(hasPaidGuide(TOKEN, "body_confidence")).rejects.toThrow();
  });
});
