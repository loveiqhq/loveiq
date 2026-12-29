/**
 * The payment's two routes: the checkout (POST /api/stripe/libido-blueprint) and the status the
 * return page polls (GET /api/stripe/libido-blueprint/status). Their gates, the price the server
 * charges, the session they make (never the report's token), and how they keep a reader from paying
 * twice.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn() }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn().mockReturnValue("203.0.113.9"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const mockNotifySlack = vi.fn();
vi.mock("@shared/observability/slack", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/observability/slack")>();
  return { ...actual, notifySlack: (...args: unknown[]) => mockNotifySlack(...args) };
});
vi.mock("@features/checkout/server/stripeCheckout", () => ({
  STRIPE_CHECKOUT_DISABLED_MESSAGE: "Checkout preview only.",
  createCheckoutSession: (
    stripe: { checkout: { sessions: { create: (p: unknown, o: unknown) => unknown } } },
    params: unknown,
    idempotencyKey: string
  ) => stripe.checkout.sessions.create(params, { idempotencyKey }),
  getStripeServerClient: vi.fn(),
  isStripeCheckoutEnabled: vi.fn(),
}));
vi.mock("@features/libido-blueprint/server/confirm", () => ({ confirmLibidoSession: vi.fn() }));
vi.mock("@features/libido-blueprint/server/payment", () => ({
  createPendingPayment: vi.fn(),
  markPaymentClosed: vi.fn(),
  recentPendingPayments: vi.fn(),
  reportByToken: vi.fn(),
  setPaymentSession: vi.fn(),
}));

import { POST } from "@/app/api/stripe/libido-blueprint/route";
import { GET as STATUS } from "@/app/api/stripe/libido-blueprint/status/route";
import {
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import { confirmLibidoSession } from "@features/libido-blueprint/server/confirm";
import {
  createPendingPayment,
  markPaymentClosed,
  recentPendingPayments,
  reportByToken,
  setPaymentSession,
  type LibidoPayment,
} from "@features/libido-blueprint/server/payment";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

const ORIGIN = "https://staging.loveiq.org";
const TOKEN = `Tk_${"q".repeat(29)}`;
const RESPONSE_ID = "5f0e2b1c-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const PAYMENT_ID = "0b7c3f8e-2d4a-4c1e-9f3b-5a6d7e8f9a0b";

function row(overrides: Partial<LibidoPayment> = {}): LibidoPayment {
  return {
    id: PAYMENT_ID,
    response_id: RESPONSE_ID,
    created_at: new Date().toISOString(),
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    amount_cents: 699,
    amount_paid_cents: null,
    currency: "eur",
    price_option: "fair",
    status: "pending",
    is_test: false,
    paid_at: null,
    ...overrides,
  };
}

const sessionsCreate = vi.fn();
const sessionsExpire = vi.fn();

const VALID = { token: TOKEN, priceOption: "fair", amountCents: 699 };

function post(body: Record<string, unknown>) {
  return POST(
    new Request(`${ORIGIN}/api/stripe/libido-blueprint`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

function status(sessionId: string) {
  return STATUS(
    new Request(`${ORIGIN}/api/stripe/libido-blueprint/status?session_id=${sessionId}`)
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.LIBIDO_BLUEPRINT_ENABLED = "true";
  mockNotifySlack.mockResolvedValue(undefined);
  vi.mocked(verifyCsrfToken).mockResolvedValue(true);
  vi.mocked(checkRateLimit).mockResolvedValue({
    allowed: true,
    remaining: 9,
    resetAt: new Date(Date.now() + 60_000),
  } as Awaited<ReturnType<typeof checkRateLimit>>);
  vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
  vi.mocked(getStripeServerClient).mockReturnValue({
    checkout: { sessions: { create: sessionsCreate, expire: sessionsExpire } },
  } as unknown as ReturnType<typeof getStripeServerClient>);
  sessionsCreate.mockResolvedValue({ id: "cs_test_new", url: "https://checkout.stripe.com/c/new" });
  sessionsExpire.mockResolvedValue({});
  vi.mocked(reportByToken).mockResolvedValue({ id: RESPONSE_ID, unlocked_at: null });
  vi.mocked(recentPendingPayments).mockResolvedValue([]);
  vi.mocked(createPendingPayment).mockResolvedValue(row());
  vi.mocked(setPaymentSession).mockResolvedValue(true);
});

describe("POST /api/stripe/libido-blueprint: the gates", () => {
  it("is not there while the Libido Blueprint is off", async () => {
    process.env.LIBIDO_BLUEPRINT_ENABLED = "false";
    expect((await post(VALID)).status).toBe(404);
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("refuses a request without a valid CSRF token", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);
    expect((await post(VALID)).status).toBe(403);
    expect(reportByToken).not.toHaveBeenCalled();
  });

  it("refuses when rate limited, and says when to come back", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 30_000),
    } as Awaited<ReturnType<typeof checkRateLimit>>);
    const response = await post(VALID);
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("refuses a body it does not know: no token, a free pick, a tile not on the menu, odd cents", async () => {
    for (const body of [
      { ...VALID, token: "short" },
      { ...VALID, token: undefined },
      { ...VALID, priceOption: "free", amountCents: 0 },
      { ...VALID, priceOption: "tight", amountCents: 199 },
      { ...VALID, priceOption: "custom", amountCents: 0 },
      { ...VALID, priceOption: "custom", amountCents: 49 },
      { ...VALID, priceOption: "custom", amountCents: 10_001 },
      { ...VALID, priceOption: "custom", amountCents: 6.5 },
    ]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(createPendingPayment).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("charges a tile only at its own price: one shown at another is price_changed", async () => {
    const response = await post({ ...VALID, amountCents: 599 });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ state: "price_changed" });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("says checkout is paused while Stripe checkout is off", async () => {
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(false);
    const response = await post(VALID);
    expect(await response.json()).toEqual({
      state: "unavailable",
      message: "Checkout preview only.",
    });
    expect(reportByToken).not.toHaveBeenCalled();
  });

  it("answers 404 for a link it doesn't know, and 503 without Stripe", async () => {
    vi.mocked(reportByToken).mockResolvedValueOnce(null);
    expect((await post(VALID)).status).toBe(404);
    vi.mocked(getStripeServerClient).mockReturnValueOnce(null);
    expect((await post(VALID)).status).toBe(503);
  });
});

describe("POST /api/stripe/libido-blueprint: the session", () => {
  it("records the pick, then a session naming its row and never the report's token", async () => {
    const response = await post(VALID);
    expect(await response.json()).toEqual({
      state: "redirect",
      url: "https://checkout.stripe.com/c/new",
    });
    expect(reportByToken).toHaveBeenCalledWith(TOKEN);
    expect(createPendingPayment).toHaveBeenCalledWith({
      amountCents: 699,
      priceOption: "fair",
      responseId: RESPONSE_ID,
    });

    const [params, options] = sessionsCreate.mock.calls[0]!;
    expect(JSON.stringify(params)).not.toContain(TOKEN);
    expect(params).toMatchObject({
      mode: "payment",
      allow_promotion_codes: true,
      line_items: [
        {
          price_data: {
            currency: "eur",
            tax_behavior: "inclusive",
            unit_amount: 699,
            product_data: { name: "Libido Blueprint: your full report" },
          },
          quantity: 1,
        },
      ],
      consent_collection: { terms_of_service: "required" },
      custom_text: {
        terms_of_service_acceptance: {
          // The company's pages, whichever address the reader pays from.
          message: expect.stringMatching(
            /\(https:\/\/appliedpsychometrics\.org\/terms\).*\(https:\/\/appliedpsychometrics\.org\/subscription-terms\)/
          ),
        },
      },
      metadata: {
        journey: "libido_blueprint",
        paymentId: PAYMENT_ID,
        priceOption: "fair",
        listPriceCents: "699",
      },
      payment_intent_data: { metadata: { journey: "libido_blueprint", paymentId: PAYMENT_ID } },
      success_url: `${ORIGIN}/libido-blueprint/checkout?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${ORIGIN}/libido-blueprint/checkout?cancelled=1`,
    });
    // No address, name or IP: what Stripe keeps is the row and the pick.
    expect(Object.keys(params.metadata)).not.toEqual(
      expect.arrayContaining(["requestIp", "requestUserAgent", "email"])
    );
    expect(params.expires_at - Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(3_599);
    expect(options.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    expect(setPaymentSession).toHaveBeenCalledWith({
      id: PAYMENT_ID,
      stripeSessionId: "cs_test_new",
    });
  });

  it("charges the reader's own amount when it lies in the range", async () => {
    vi.mocked(createPendingPayment).mockResolvedValue(
      row({ amount_cents: 1250, price_option: "custom" })
    );
    await post({ ...VALID, priceOption: "custom", amountCents: 1250 });
    expect(createPendingPayment).toHaveBeenCalledWith({
      amountCents: 1250,
      priceOption: "custom",
      responseId: RESPONSE_ID,
    });
    expect(sessionsCreate.mock.calls[0]![0].line_items[0].price_data.unit_amount).toBe(1250);
  });

  it("never charges an open report", async () => {
    vi.mocked(reportByToken).mockResolvedValue({
      id: RESPONSE_ID,
      unlocked_at: "2026-12-18T10:00:00.000Z",
    });
    expect(await (await post(VALID)).json()).toEqual({ state: "paid" });
    expect(createPendingPayment).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("alerts #ops and answers 500 when the pending row can't be written", async () => {
    vi.mocked(createPendingPayment).mockResolvedValue(null);
    expect((await post(VALID)).status).toBe(500);
    expect(sessionsCreate).not.toHaveBeenCalled();
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "ops", kind: "libido_blueprint_checkout_failure" })
    );
  });

  it("answers 500, never the token, when Stripe refuses the session", async () => {
    sessionsCreate.mockRejectedValue(new Error("stripe down"));
    const response = await post(VALID);
    expect(response.status).toBe(500);
    expect(JSON.stringify(mockNotifySlack.mock.calls)).not.toContain(TOKEN);
  });
});

describe("POST /api/stripe/libido-blueprint: never twice", () => {
  const pending = row({ stripe_session_id: "cs_test_old" });

  beforeEach(() => {
    vi.mocked(recentPendingPayments).mockResolvedValue([pending]);
  });

  it("settles this report's recent checkouts first: a paid one opens the report", async () => {
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "paid",
      payment: { ...pending, status: "paid" },
      session: null,
      firstFlip: true,
    });
    expect(await (await post(VALID)).json()).toEqual({ state: "paid" });
    expect(confirmLibidoSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "cs_test_old", source: "checkout" })
    );
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("sends a payment still settling to the status page", async () => {
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "processing",
      payment: pending,
      session: null,
      firstFlip: false,
    });
    expect(await (await post(VALID)).json()).toEqual({
      state: "redirect",
      url: `${ORIGIN}/libido-blueprint/checkout?session_id=cs_test_old`,
    });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["the same no to analytics", "0", false, "old"],
    ["the same yes", "1", true, "old"],
    // It would tell the tools of the sale after all.
    ["a yes since taken back", "1", false, "new"],
  ])("an open checkout at the same price, with %s", async (_, stored, gaConsent, answered) => {
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "open",
      payment: pending,
      session: {
        url: "https://checkout.stripe.com/c/old",
        amount_subtotal: 699,
        metadata: { gaAnalyticsConsent: stored },
      } as never,
      firstFlip: false,
    });
    expect(await (await post({ ...VALID, gaConsent })).json()).toEqual({
      state: "redirect",
      url: `https://checkout.stripe.com/c/${answered}`,
    });
    expect(sessionsExpire).toHaveBeenCalledTimes(answered === "old" ? 0 : 1);
    expect(sessionsCreate).toHaveBeenCalledTimes(answered === "old" ? 0 : 1);
  });

  it("closes an open checkout at another price, so it can't be paid as well", async () => {
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "open",
      payment: pending,
      session: { url: "https://checkout.stripe.com/c/old", amount_subtotal: 399 } as never,
      firstFlip: false,
    });
    expect(await (await post(VALID)).json()).toEqual({
      state: "redirect",
      url: "https://checkout.stripe.com/c/new",
    });
    expect(sessionsExpire).toHaveBeenCalledWith("cs_test_old");
    expect(markPaymentClosed).toHaveBeenCalledWith({
      id: PAYMENT_ID,
      status: "expired",
      stripeSessionId: "cs_test_old",
    });
  });

  it("opens no second checkout while the first can't be closed: paid a moment ago, or still payable", async () => {
    const open = {
      state: "open" as const,
      payment: pending,
      session: { url: "https://checkout.stripe.com/c/old", amount_subtotal: 399 } as never,
      firstFlip: false,
    };
    // Stripe closes only an open one: this was paid between our look at it and the close.
    sessionsExpire.mockRejectedValue(new Error("not open any more"));
    vi.mocked(confirmLibidoSession)
      .mockResolvedValueOnce(open)
      .mockResolvedValueOnce({ ...open, state: "paid" });
    expect(await (await post(VALID)).json()).toEqual({ state: "paid" });

    // Stripe didn't answer, and it can still be paid: no other one, the reader tries again.
    vi.mocked(confirmLibidoSession).mockResolvedValue(open);
    expect((await post(VALID)).status).toBe(500);
    expect(createPendingPayment).not.toHaveBeenCalled();
    expect(sessionsCreate).not.toHaveBeenCalled();
    expect(markPaymentClosed).not.toHaveBeenCalled();
  });

  it("opens a new checkout after an expired or failed one", async () => {
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "expired",
      payment: pending,
      session: null,
      firstFlip: false,
    });
    expect((await (await post(VALID)).json()).url).toBe("https://checkout.stripe.com/c/new");
    expect(sessionsExpire).not.toHaveBeenCalled();
  });
});

describe("GET /api/stripe/libido-blueprint/status", () => {
  const SESSION = "cs_test_a1B2c3D4e5F6g7H8";

  it("is not there while the Libido Blueprint is off, and refuses a session that isn't Stripe's", async () => {
    process.env.LIBIDO_BLUEPRINT_ENABLED = "false";
    expect((await status(SESSION)).status).toBe(404);
    process.env.LIBIDO_BLUEPRINT_ENABLED = "true";
    expect((await status("cs_live_%3Cscript%3E")).status).toBe(400);
    expect(confirmLibidoSession).not.toHaveBeenCalled();
  });

  it("answers paid with the purchase for the browser's event, and nothing that opens a report", async () => {
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "paid",
      payment: row({ status: "paid", amount_paid_cents: 699 }),
      session: null,
      firstFlip: true,
    });
    const response = await status(SESSION);
    const body = await response.json();
    expect(body).toEqual({
      state: "paid",
      purchase: {
        value: 6.99,
        currency: "EUR",
        transaction_id: SESSION,
        item_name: "Libido Blueprint: your full report",
        isTest: false,
      },
    });
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(JSON.stringify(body)).not.toMatch(/report\/|response|token/);
    expect(confirmLibidoSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: SESSION, source: "status" })
    );
  });

  it("answers the other states as they are, and unknown without a row", async () => {
    for (const state of ["processing", "open", "expired", "failed", "refunded"] as const) {
      vi.mocked(confirmLibidoSession).mockResolvedValueOnce({
        state,
        payment: row(),
        session: null,
        firstFlip: false,
      });
      expect(await (await status(SESSION)).json()).toEqual({ state });
    }
    vi.mocked(confirmLibidoSession).mockResolvedValueOnce({
      state: "unknown",
      payment: null,
      session: null,
      firstFlip: false,
    });
    expect(await (await status(SESSION)).json()).toEqual({ state: "unknown" });
  });

  it("answers 500 when settling fails, so the page asks again; 404 for an id Stripe doesn't know", async () => {
    vi.mocked(confirmLibidoSession).mockRejectedValueOnce(
      new Error("libido_payment_lookup_failed")
    );
    expect((await status(SESSION)).status).toBe(500);
    // The caller's mistake: a 5xx rings the on-call phone.
    vi.mocked(confirmLibidoSession).mockRejectedValueOnce(
      Object.assign(new Error("No such checkout.session"), { code: "resource_missing" })
    );
    expect((await status(SESSION)).status).toBe(404);
  });
});
