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
vi.mock("@features/guide-purchase/server/paywall", () => ({ guidePaywallOn: vi.fn() }));
vi.mock("@features/guide-purchase/server/confirm", () => ({ confirmGuideSession: vi.fn() }));
vi.mock("@features/guide-purchase/server/purchase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/guide-purchase/server/purchase")>();
  return {
    ...actual,
    createPendingPurchase: vi.fn(),
    findPurchaseByToken: vi.fn(),
    setPurchaseSession: vi.fn(),
  };
});

import { GET as OWNED, POST } from "@/app/api/stripe/guide/route";
import { GET as STATUS } from "@/app/api/stripe/guide/status/route";
import { GET as OPEN } from "@/app/mira/guide/open/route";
import {
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import {
  createPendingPurchase,
  findPurchaseByToken,
  setPurchaseSession,
  type GuidePurchase,
} from "@features/guide-purchase/server/purchase";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

const TOKEN = `gde_${"e".repeat(32)}`;
const ORIGIN = "https://staging.loveiq.org";

function row(overrides: Partial<GuidePurchase> = {}): GuidePurchase {
  return {
    id: 7,
    token: TOKEN,
    guide: "body_confidence",
    status: "pending",
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    amount_cents: null,
    list_price_cents: 399,
    currency: "EUR",
    customer_email: null,
    is_test: false,
    utm_tracker: null,
    paid_at: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

const sessionsCreate = vi.fn();
const sessionsExpire = vi.fn();

function post(body: Record<string, unknown>, cookie?: string, url = `${ORIGIN}/api/stripe/guide`) {
  return POST(
    new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "vitest",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    })
  );
}

const VALID = { guide: "body_confidence", displayedPriceCents: 399 };

function setCookie(response: Response): string {
  return response.headers.get("set-cookie") ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  mockNotifySlack.mockResolvedValue(undefined);
  vi.mocked(verifyCsrfToken).mockResolvedValue(true);
  vi.mocked(checkRateLimit).mockResolvedValue({
    allowed: true,
    remaining: 9,
    resetAt: new Date(Date.now() + 60_000),
  } as Awaited<ReturnType<typeof checkRateLimit>>);
  vi.mocked(guidePaywallOn).mockResolvedValue(true);
  vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
  vi.mocked(getStripeServerClient).mockReturnValue({
    checkout: { sessions: { create: sessionsCreate, expire: sessionsExpire } },
  } as unknown as ReturnType<typeof getStripeServerClient>);
  sessionsCreate.mockResolvedValue({ id: "cs_test_new", url: "https://checkout.stripe.com/c/new" });
  sessionsExpire.mockResolvedValue({});
  vi.mocked(findPurchaseByToken).mockResolvedValue(null);
  vi.mocked(createPendingPurchase).mockResolvedValue(row());
  vi.mocked(setPurchaseSession).mockResolvedValue(true);
});

describe("POST /api/stripe/guide", () => {
  it("refuses a request without a valid CSRF token", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);
    expect((await post(VALID)).status).toBe(403);
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("refuses when rate limited", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 30_000),
    } as Awaited<ReturnType<typeof checkRateLimit>>);
    expect((await post(VALID)).status).toBe(429);
  });

  it("refuses a body it does not know", async () => {
    expect((await post({ guide: "other", displayedPriceCents: 399 })).status).toBe(400);
    expect((await post({ guide: "body_confidence" })).status).toBe(400);
  });

  it("sells nothing while the paywall is off: the guide is free", async () => {
    vi.mocked(guidePaywallOn).mockResolvedValue(false);
    expect((await post(VALID)).status).toBe(404);
    expect(createPendingPurchase).not.toHaveBeenCalled();
  });

  it("says checkout is off when Stripe checkout is disabled", async () => {
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(false);
    const response = await post(VALID);
    expect(await response.json()).toEqual({
      state: "unavailable",
      message: "Checkout preview only.",
    });
    expect(createPendingPurchase).not.toHaveBeenCalled();
  });

  it("answers a stale price with the price it sells at", async () => {
    const response = await post({ ...VALID, displayedPriceCents: 299 });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ state: "price_changed", priceCents: 399 });
  });

  it("records a pending purchase, opens a €3.99 session and sets the cookie", async () => {
    const response = await post({ ...VALID, utmTracker: '{"utm_source":"ig"}' });
    expect(await response.json()).toEqual({
      state: "redirect",
      url: "https://checkout.stripe.com/c/new",
    });
    expect(createPendingPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        currency: "EUR",
        guide: "body_confidence",
        listPriceCents: 399,
        utmTracker: '{"utm_source":"ig"}',
      })
    );
    const [params, options] = sessionsCreate.mock.calls[0] as [
      { success_url: string; metadata: Record<string, string> },
      { idempotencyKey: string },
    ];
    expect(params.success_url).toBe(
      `${ORIGIN}/mira/guide/checkout?session_id={CHECKOUT_SESSION_ID}`
    );
    expect(params.metadata).toMatchObject({ journey: "guide", purchaseId: "7" });
    expect(options.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
    expect(setPurchaseSession).toHaveBeenCalledWith({
      id: 7,
      listPriceCents: 399,
      stripeSessionId: "cs_test_new",
    });
    const token = vi.mocked(createPendingPurchase).mock.calls[0][0].token;
    expect(token).toMatch(/^gde_[a-zA-Z0-9]{32}$/);
    expect(setCookie(response)).toContain(`__liq_gd=${token}`);
    expect(setCookie(response).toLowerCase()).toContain("httponly");
  });

  it("sells the novelty and play guide as its own purchase, with its own page and cookie", async () => {
    const response = await post({ ...VALID, guide: "novelty_play" });
    expect(createPendingPurchase).toHaveBeenCalledWith(
      expect.objectContaining({ guide: "novelty_play", listPriceCents: 399 })
    );
    const [params] = sessionsCreate.mock.calls[0] as [
      {
        success_url: string;
        cancel_url: string;
        metadata: Record<string, string>;
        line_items: Array<{ price_data: { product_data: { name: string } } }>;
      },
    ];
    expect(params.success_url).toBe(
      `${ORIGIN}/guides/novelty-and-play/checkout?session_id={CHECKOUT_SESSION_ID}`
    );
    expect(params.cancel_url).toBe(`${ORIGIN}/guides/novelty-and-play/unlock?checkout=cancelled`);
    expect(params.metadata.guide).toBe("novelty_play");
    expect(params.line_items[0]?.price_data.product_data.name).toBe("Novelty and Play guide");
    expect(setCookie(response)).toMatch(/^__liq_gd_np=gde_/);
  });

  it("charges a buyer of one guide for the other: each has its own cookie", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: "paid" }));
    const response = await post({ ...VALID, guide: "novelty_play" }, `__liq_gd=${TOKEN}`);
    expect(await response.json()).toMatchObject({ state: "redirect" });
    expect(createPendingPurchase).toHaveBeenCalledTimes(1);
  });

  it("never takes one guide's purchase for the other's, even in the wrong cookie", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: "paid" }));
    await post({ ...VALID, guide: "novelty_play" }, `__liq_gd_np=${TOKEN}`);
    expect(vi.mocked(createPendingPurchase).mock.calls[0]?.[0]).toMatchObject({
      guide: "novelty_play",
    });
    expect(vi.mocked(createPendingPurchase).mock.calls[0]?.[0].token).not.toBe(TOKEN);
  });

  it("sends a payment still settling to its own guide's status page", async () => {
    const slow = row({ guide: "novelty_play", stripe_session_id: "cs_test_slow" });
    vi.mocked(findPurchaseByToken).mockResolvedValue(slow);
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "processing",
      purchase: slow,
      session: null,
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    const response = await post({ ...VALID, guide: "novelty_play" }, `__liq_gd_np=${TOKEN}`);
    expect(await response.json()).toEqual({
      state: "redirect",
      url: `${ORIGIN}/guides/novelty-and-play/checkout?session_id=cs_test_slow`,
    });
  });

  it("keeps the button a sale came from beside how the visitor arrived, never for Stripe", async () => {
    const kept = async (body: Record<string, unknown>) => {
      vi.mocked(createPendingPurchase).mockClear();
      await post({ ...VALID, ...body });
      return vi.mocked(createPendingPurchase).mock.calls[0]?.[0].utmTracker;
    };
    const ad = '{"utm_source":"ig"}';
    expect(await kept({ utmTracker: ad, place: "libido-report" })).toBe(
      '{"utm_source":"ig","place":"libido-report"}'
    );
    expect(await kept({ place: "landing-card" })).toBe('{"place":"landing-card"}');
    expect(JSON.stringify(sessionsCreate.mock.calls)).not.toMatch(/libido-report|landing-card/);
    // A button that isn't ours, and a tracker that can't be read.
    expect(await kept({ utmTracker: ad, place: "<b>" })).toBe(ad);
    expect(await kept({ utmTracker: "utm_source=ig", place: "landing-card" })).toBe(
      "utm_source=ig"
    );
    // A full tracker has room for it. One made to grow when it's written again stays as it came.
    const full = JSON.stringify({ utm_source: "g".repeat(983) });
    expect(full).toHaveLength(1000);
    expect(await kept({ utmTracker: full, place: "landing-card" })).toContain("landing-card");
    for (const grows of [JSON.stringify("a".repeat(998)), `[${"1e20,".repeat(199)}1]`]) {
      expect(await kept({ utmTracker: grows, place: "landing-card" })).toBe(grows);
    }
  });

  it("sells whatever odd tracking text a browser sends, without what would throw", async () => {
    const odd = "a\0😀\ud83d"; // Postgres refuses a NUL, Stripe's library half an emoji.
    const tracking = { gaClientId: odd, gaSessionId: odd, posthogDistinctId: odd };
    await post({ ...VALID, ...tracking, utmTracker: odd });
    expect(vi.mocked(createPendingPurchase).mock.calls[0]?.[0].utmTracker).toBe("a😀");
    expect(sessionsCreate.mock.calls[0]?.[0].metadata).toMatchObject({
      gaClientId: "a😀",
      gaSessionId: "a😀",
      posthogDistinctId: "a😀",
    });
  });

  it("builds Stripe's return address from the visitor's host behind AWS, not 0.0.0.0", async () => {
    const response = await POST(
      new Request("https://0.0.0.0:3000/api/stripe/guide", {
        method: "POST",
        headers: { "content-type": "application/json", host: "staging.loveiq.org" },
        body: JSON.stringify(VALID),
      })
    );
    expect(response.status).toBe(200);
    const [params] = sessionsCreate.mock.calls[0] as [{ success_url: string; cancel_url: string }];
    expect(params.success_url.startsWith("https://staging.loveiq.org/")).toBe(true);
    expect(params.cancel_url.startsWith("https://staging.loveiq.org/")).toBe(true);
  });

  it("brings a buyer from the company's site back to LoveIQ, where the guide is", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    const response = await POST(
      new Request("https://0.0.0.0:3000/api/stripe/guide", {
        method: "POST",
        headers: { "content-type": "application/json", host: "appliedpsychometrics.org" },
        body: JSON.stringify(VALID),
      })
    );
    expect(response.status).toBe(200);
    const [params] = sessionsCreate.mock.calls[0] as [
      { success_url: string; cancel_url: string; metadata: Record<string, string> },
    ];
    expect(params.success_url.startsWith("https://www.loveiq.org/mira/guide/checkout?")).toBe(true);
    expect(params.cancel_url.startsWith("https://www.loveiq.org/mira/guide/")).toBe(true);
    // The confirmation email's link opens there too.
    expect(params.metadata.origin).toBe("https://www.loveiq.org");
  });

  it.each([
    ["appliedpsychometrics.org", false, "0"],
    ["appliedpsychometrics.org", true, "1"],
    ["www.loveiq.org", false, "1"],
  ])("a sale begun on %s with analytics %s is measured: %s", async (host, gaConsent, measured) => {
    await POST(
      new Request("https://0.0.0.0:3000/api/stripe/guide", {
        method: "POST",
        headers: { "content-type": "application/json", host },
        body: JSON.stringify({ ...VALID, gaConsent }),
      })
    );
    const [params] = sessionsCreate.mock.calls[0] as [{ metadata: Record<string, string> }];
    expect(params.metadata.measured).toBe(measured);
  });

  it("sends a browser that already owns the guide straight to it, charging nothing", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: "paid" }));
    const response = await post(VALID, `__liq_gd=${TOKEN}`);
    expect(await response.json()).toEqual({ state: "paid" });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("hands back the open session of this browser instead of a second one", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ stripe_session_id: "cs_test_open" }));
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "open",
      purchase: row({ stripe_session_id: "cs_test_open" }),
      session: { url: "https://checkout.stripe.com/c/open", amount_subtotal: 399 },
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    const response = await post(VALID, `__liq_gd=${TOKEN}`);
    expect(await response.json()).toEqual({
      state: "redirect",
      url: "https://checkout.stripe.com/c/open",
    });
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("opens a new session when a yes to analytics on the company's site was taken back", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ stripe_session_id: "cs_test_open" }));
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "open",
      purchase: row({ stripe_session_id: "cs_test_open" }),
      session: {
        url: "https://checkout.stripe.com/c/open",
        amount_subtotal: 399,
        metadata: { measured: "1" },
      } as never,
      firstFlip: false,
    });
    const response = await POST(
      new Request("https://0.0.0.0:3000/api/stripe/guide", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "appliedpsychometrics.org",
          cookie: `__liq_gd=${TOKEN}`,
        },
        body: JSON.stringify({ ...VALID, gaConsent: false }),
      })
    );
    expect(sessionsExpire).toHaveBeenCalledWith("cs_test_open");
    expect((await response.json()).url).toBe("https://checkout.stripe.com/c/new");
  });

  it("closes an open session at an old price and opens a new one under the same token", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ stripe_session_id: "cs_test_open" }));
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "open",
      purchase: row({ stripe_session_id: "cs_test_open" }),
      session: { url: "https://checkout.stripe.com/c/open", amount_subtotal: 299 },
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    const response = await post(VALID, `__liq_gd=${TOKEN}`);
    expect(sessionsExpire).toHaveBeenCalledWith("cs_test_open");
    expect(createPendingPurchase).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({
      state: "redirect",
      url: "https://checkout.stripe.com/c/new",
    });
    expect(setCookie(response)).toContain(`__liq_gd=${TOKEN}`);
  });

  it("opens no second checkout while the first can't be closed: paid a moment ago, or still payable", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ stripe_session_id: "cs_test_open" }));
    const open = {
      state: "open",
      purchase: row({ stripe_session_id: "cs_test_open" }),
      session: { url: "https://checkout.stripe.com/c/open", amount_subtotal: 299 },
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>;
    // Stripe closes only an open one: this was paid between our look at it and the close.
    sessionsExpire.mockRejectedValue(new Error("not open any more"));
    vi.mocked(confirmGuideSession)
      .mockResolvedValueOnce(open)
      .mockResolvedValueOnce({ ...open, state: "paid" });
    expect(await (await post(VALID, `__liq_gd=${TOKEN}`)).json()).toEqual({ state: "paid" });

    // Stripe didn't answer, and it can still be paid: no other one, the buyer tries again.
    vi.mocked(confirmGuideSession).mockResolvedValue(open);
    expect((await post(VALID, `__liq_gd=${TOKEN}`)).status).toBe(500);
    expect(sessionsCreate).not.toHaveBeenCalled();
  });

  it("sends a payment still settling to the status page", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ stripe_session_id: "cs_test_slow" }));
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "processing",
      purchase: row(),
      session: null,
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    expect(await (await post(VALID, `__liq_gd=${TOKEN}`)).json()).toEqual({
      state: "redirect",
      url: `${ORIGIN}/mira/guide/checkout?session_id=cs_test_slow`,
    });
  });

  it("starts a new purchase for a browser whose last one was refunded", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: "refunded" }));
    await post(VALID, `__liq_gd=${TOKEN}`);
    expect(createPendingPurchase).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createPendingPurchase).mock.calls[0][0].token).not.toBe(TOKEN);
  });

  it("tells #ops and answers 500 when the pending row cannot be written", async () => {
    vi.mocked(createPendingPurchase).mockResolvedValue(null);
    expect((await post({ ...VALID, guide: "novelty_play" })).status).toBe(500);
    expect(mockNotifySlack).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "ops",
        kind: "guide_checkout_failure",
        text: expect.stringContaining("Novelty and Play guide checkout FAILED"),
      })
    );
    expect(sessionsCreate).not.toHaveBeenCalled();
  });
});

describe("GET /api/stripe/guide (a guide bought on the company's site)", () => {
  const owned = (cookie?: string, query = "") =>
    OWNED(
      new Request(`https://appliedpsychometrics.org/api/stripe/guide${query}`, {
        headers: cookie ? { cookie } : {},
      })
    );

  it("opens it on LoveIQ through the buyer's own private link, which no page script sees", async () => {
    const response = await owned(`__liq_gd=${TOKEN}`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://www.loveiq.org/mira/guide/open?g=body_confidence&t=${TOKEN}`
    );
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("shows a browser without a purchase what the guide is", async () => {
    expect((await owned()).headers.get("location")).toBe(
      "https://www.loveiq.org/guides/body-confidence"
    );
  });

  it("opens the guide the page asks for, by that guide's own cookie", async () => {
    const novelty = "?guide=novelty_play";
    expect((await owned(`__liq_gd_np=${TOKEN}`, novelty)).headers.get("location")).toBe(
      `https://www.loveiq.org/mira/guide/open?g=novelty_play&t=${TOKEN}`
    );
    expect((await owned(`__liq_gd=${TOKEN}`, novelty)).headers.get("location")).toBe(
      "https://www.loveiq.org/guides/novelty-and-play"
    );
  });

  it("is rate limited", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    } as Awaited<ReturnType<typeof checkRateLimit>>);
    expect((await owned(`__liq_gd=${TOKEN}`)).status).toBe(429);
  });
});

function status(sessionId: string, cookie?: string) {
  return STATUS(
    new Request(`${ORIGIN}/api/stripe/guide/status?session_id=${sessionId}`, {
      headers: cookie ? { cookie } : {},
    })
  );
}

describe("GET /api/stripe/guide/status", () => {
  it("refuses a malformed session id", async () => {
    expect((await status("nope")).status).toBe(400);
    expect(confirmGuideSession).not.toHaveBeenCalled();
  });

  it("answers paid with the purchase, and hands the cookie to a browser that lacks it", async () => {
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "paid",
      purchase: row({ status: "paid", amount_cents: 399, paid_at: new Date().toISOString() }),
      session: null,
      firstFlip: true,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    const response = await status("cs_test_abcdefghij");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      state: "paid",
      purchase: {
        value: 3.99,
        currency: "EUR",
        transaction_id: "cs_test_abcdefghij",
        item_name: "Body confidence guide",
        isTest: false,
      },
    });
    expect(setCookie(response)).toContain(`__liq_gd=${TOKEN}`);
  });

  it("says when the tools may not hear of the sale: bought on the company's site without a yes", async () => {
    const paid = (measured: string) =>
      vi.mocked(confirmGuideSession).mockResolvedValue({
        state: "paid",
        purchase: row({ status: "paid", amount_cents: 399, paid_at: new Date().toISOString() }),
        session: { metadata: { measured } } as never,
        firstFlip: false,
      });
    paid("0");
    expect((await (await status("cs_test_abcdefghij")).json()).measured).toBe(false);
    paid("1");
    expect(await (await status("cs_test_abcdefghij")).json()).not.toHaveProperty("measured");
  });

  it("names the guide that was bought and hands over its cookie", async () => {
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "paid",
      purchase: row({
        guide: "novelty_play",
        status: "paid",
        amount_cents: 399,
        paid_at: new Date().toISOString(),
      }),
      session: null,
      firstFlip: true,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    // The other guide's cookie, even with this token in it, is not this purchase's.
    const response = await status("cs_test_abcdefghij", `__liq_gd=${TOKEN}`);
    expect(await response.json()).toMatchObject({
      purchase: { item_name: "Novelty and Play guide" },
    });
    expect(setCookie(response)).toContain(`__liq_gd_np=${TOKEN}`);
  });

  it("does not hand the cookie over hours after the payment", async () => {
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "paid",
      purchase: row({
        status: "paid",
        amount_cents: 399,
        paid_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      }),
      session: null,
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    expect(setCookie(await status("cs_test_abcdefghij"))).toBe("");
  });

  it("answers unknown for a session that is not a guide's", async () => {
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "unknown",
      purchase: null,
      session: null,
      firstFlip: false,
    } as Awaited<ReturnType<typeof confirmGuideSession>>);
    expect(await (await status("cs_test_abcdefghij")).json()).toEqual({ state: "unknown" });
  });

  it.each([
    [404, "resource_missing"],
    [500, "api_key_expired"],
  ])("answers %i when Stripe says %s: a made-up id is no broken checkout", async (code, reason) => {
    vi.mocked(confirmGuideSession).mockRejectedValue(
      Object.assign(new Error("Stripe says no"), { code: reason })
    );
    const response = await status("cs_test_abcdefghij");
    expect(response.status).toBe(code);
    expect(await response.json()).toEqual({ error: "Unable to check payment." });
  });
});

function open(query: string, url = `${ORIGIN}/mira/guide/open`) {
  return OPEN(new Request(`${url}${query}`));
}

describe("GET /mira/guide/open (the email's link)", () => {
  it("opens the guide in this browser for a paid purchase", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: "paid" }));
    const response = await open(`?t=${TOKEN}`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/mira/guide`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(setCookie(response)).toContain(`__liq_gd=${TOKEN}`);
  });

  it("opens the guide the purchase is for, and its paywall when it was refunded", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(
      row({ guide: "novelty_play", status: "paid" })
    );
    const response = await open(`?t=${TOKEN}`);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/guides/novelty-and-play/read`);
    expect(setCookie(response)).toContain(`__liq_gd_np=${TOKEN}`);
    vi.mocked(findPurchaseByToken).mockResolvedValue(
      row({ guide: "novelty_play", status: "refunded" })
    );
    expect((await open(`?t=${TOKEN}`)).headers.get("location")).toBe(
      `${ORIGIN}/guides/novelty-and-play/unlock?open=refunded`
    );
  });

  it("never sets the cookie for a purchase that is not paid", async () => {
    for (const [state, reason] of [
      ["pending", "unpaid"],
      ["expired", "unpaid"],
      ["refunded", "refunded"],
    ] as const) {
      vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: state }));
      const response = await open(`?t=${TOKEN}`);
      expect(response.headers.get("location")).toBe(`${ORIGIN}/mira/guide/unlock?open=${reason}`);
      expect(setCookie(response)).toBe("");
    }
  });

  it("sends a malformed or unknown link to the paywall, saying so", async () => {
    expect((await open("?t=gde_bad")).headers.get("location")).toBe(
      `${ORIGIN}/mira/guide/unlock?open=invalid`
    );
    expect(findPurchaseByToken).not.toHaveBeenCalled();
    vi.mocked(findPurchaseByToken).mockResolvedValue(null);
    expect((await open(`?t=${TOKEN}`)).headers.get("location")).toBe(
      `${ORIGIN}/mira/guide/unlock?open=invalid`
    );
    // A link cut short still leads to the paywall of the guide its email was about.
    expect((await open("?g=novelty_play&t=gde_cut")).headers.get("location")).toBe(
      `${ORIGIN}/guides/novelty-and-play/unlock?open=invalid`
    );
  });

  it("redirects to the visitor's host behind AWS", async () => {
    vi.mocked(findPurchaseByToken).mockResolvedValue(row({ status: "paid" }));
    const response = await OPEN(
      new Request(`https://0.0.0.0:3000/mira/guide/open?t=${TOKEN}`, {
        headers: { host: "www.loveiq.org" },
      })
    );
    expect(response.headers.get("location")).toBe("https://www.loveiq.org/mira/guide");
  });
});
