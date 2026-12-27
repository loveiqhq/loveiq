import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: vi.fn().mockResolvedValue(true),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@features/checkout/server/stripeCheckout", () => ({
  STRIPE_CHECKOUT_DISABLED_MESSAGE:
    "Checkout preview only. Payments are not enabled in this environment yet.",
  getStripeCheckoutCustomerEmail: vi.fn(),
  // As the real one when Stripe Tax is off; with it on, see stripe-automatic-tax.test.ts.
  createCheckoutSession: (
    stripe: { checkout: { sessions: { create: (p: unknown, o: unknown) => unknown } } },
    params: unknown,
    idempotencyKey: string
  ) => stripe.checkout.sessions.create(params, { idempotencyKey }),
  getStripeServerClient: vi.fn(),
  isStripeCheckoutEnabled: vi.fn().mockReturnValue(false),
}));

vi.mock("@features/pricing/logic/reportPricing", () => ({
  getReportPriceQuoteForContext: vi.fn(),
  markReportPriceQuoteCheckoutStarted: vi.fn().mockResolvedValue(undefined),
  markReportPriceQuotePaywallReached: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@features/checkout/server/fulfillment", () => ({
  applyPayToStartEntitlement: vi.fn(),
  lookupPrimaryArchetypeForSubmission: vi.fn().mockResolvedValue(null),
}));
vi.mock("@features/pay-to-start/server/entitlement", () => ({
  findEntitlementByConsumedSubmission: vi.fn().mockResolvedValue(null),
}));

// No Supabase round-trip in these assertions.
vi.mock("@features/report/server/personalReport", () => ({
  resolveSubmissionAccessContext: vi.fn().mockResolvedValue(null),
  getReportAccessPlanForSubmission: vi.fn(),
  lookupReportTokenBySubmissionId: vi.fn().mockResolvedValue(null),
}));

import { POST } from "@/app/api/stripe/checkout-session/route";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";
import {
  getStripeCheckoutCustomerEmail,
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import {
  getReportPriceQuoteForContext,
  markReportPriceQuoteCheckoutStarted,
  markReportPriceQuotePaywallReached,
} from "@features/pricing/logic/reportPricing";
import {
  getReportAccessPlanForSubmission,
  lookupReportTokenBySubmissionId,
  resolveSubmissionAccessContext,
} from "@features/report/server/personalReport";
import {
  applyPayToStartEntitlement,
  lookupPrimaryArchetypeForSubmission,
} from "@features/checkout/server/fulfillment";
import { findEntitlementByConsumedSubmission } from "@features/pay-to-start/server/entitlement";

/** The quote the route resolves: full report, €27.49, urgency window still open. */
const BASE_QUOTE = {
  id: 22,
  plan: "full_report",
  currency: "EUR",
  experimentGroup: "B",
  basePriceBucket: "full_center",
  basePriceCents: 2999,
  currentPriceCents: 2749,
  chargedPriceCents: 2749,
  initialPriceCents: 2999,
  discountMultiplier: 1,
  discountStep: 0,
  pricingClusterId: "B-full_report-full_center-tier_2-desktop-google-serious-engaged-d0",
  countryTier: "tier_2",
  countryMultiplier: 1,
  deviceType: "Desktop",
  deviceMultiplier: 1.05,
  trafficSource: "google",
  trafficMultiplier: 1.1,
  behavioralBucket: "serious",
  behavioralMultiplier: 1.2,
  engagementScore: 40,
  engagementMultiplier: 1.1,
  reportPreviewViews: 2,
  fantasySignalCount: 1,
  surveyDurationMs: 600000,
  initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
  expiresAt: "2026-05-05T10:00:00.000Z",
  checkoutStartedAt: null,
  purchasedAt: null,
  viewCount: 1,
} as const;

function makeRequest(body: unknown) {
  return new Request("http://localhost/api/stripe/checkout-session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-csrf-token": "valid-token",
      "user-agent": "Mozilla/5.0 (Vitest)",
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/stripe/checkout-session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      resetAt: new Date(),
    });
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(false);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getReportPriceQuoteForContext).mockResolvedValue({ ...BASE_QUOTE });
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue(null);
  });

  it("returns the disabled placeholder payload while checkout is not enabled", async () => {
    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      enabled: false,
      message: "Checkout preview only. Payments are not enabled in this environment yet.",
      reason: "checkout_disabled",
    });
  });

  it("returns 400 when the plan is invalid", async () => {
    const res = await POST(
      makeRequest({
        plan: "invalid",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Invalid input." });
  });

  it("returns 403 when CSRF verification fails", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);

    const res = await POST(
      makeRequest({
        plan: "essentials",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: "Invalid request." });
  });

  it("answers 404 for a report we don't have, and 503 only when the failure is ours", async () => {
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeServerClient).mockReturnValue({} as never);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue(null);
    vi.mocked(getReportPriceQuoteForContext).mockResolvedValue(null);
    const post = () =>
      POST(
        makeRequest({
          archetype: "Spark Seeker",
          plan: "full_report",
          reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
        })
      );

    const unknown = await post();
    expect(unknown.status).toBe(404);
    // The page shows a 4xx's text: the words it has for a 5xx, so the reader sees no difference.
    await expect(unknown.json()).resolves.toEqual({
      error: "We couldn't prepare secure checkout right now. Please try again.",
    });

    vi.mocked(resolveSubmissionAccessContext).mockRejectedValue(new Error("database down"));
    expect((await post()).status).toBe(503);
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 63,
      userEmail: null,
      userId: null,
    });
    expect((await post()).status).toBe(503);
  });

  it("creates a hosted checkout session and returns the redirect URL", async () => {
    const createSession = vi.fn().mockResolvedValue({
      id: "cs_test_session_123",
      url: "https://checkout.stripe.com/c/pay/cs_test_session_123",
    });

    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: {
        sessions: {
          create: createSession,
        },
      },
    } as never);

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      enabled: true,
      url: "https://checkout.stripe.com/c/pay/cs_test_session_123",
    });
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        // Manual promo entry is ON (product decision 2026-06-10) so staff can
        // hand-redeem test codes. Owned codes still auto-apply via discounts[]
        // (?promo= link); the two params are mutually exclusive.
        allow_promotion_codes: true,
        // Backing out on Stripe returns to the REPORT. The /checkout review page
        // that used to catch a cancellation was removed on 2026-08-31.
        cancel_url: "http://localhost/report?archetype=spark-seeker",
        customer_email: "test@example.com",
        line_items: [
          expect.objectContaining({
            price_data: expect.objectContaining({
              currency: "eur",
              // The price includes the VAT the receipt lists.
              tax_behavior: "inclusive",
              unit_amount: 2749,
            }),
          }),
        ],
        metadata: expect.objectContaining({
          archetype: "Spark Seeker",
          requestIp: "127.0.0.1",
          requestUserAgent: "Mozilla/5.0 (Vitest)",
        }),
        success_url:
          "http://localhost/checkout/return?plan=full_report&session_id={CHECKOUT_SESSION_ID}&archetype=spark-seeker",
      }),
      // P-03: second arg carries Stripe RequestOptions including the
      // idempotency key. Shape — not value — is what we pin; the key is a
      // time-bucketed sha256, so we only assert it's a hex string.
      expect.objectContaining({
        idempotencyKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    );
    expect(markReportPriceQuoteCheckoutStarted).toHaveBeenCalledWith({ quoteId: 22 });
  });

  /**
   * Backing out of Stripe returns to the archetype the reader was READING. It used to
   * return to the one being bought, which they cannot view yet, so the report fell back
   * to their own: on 2026-10-06 the founder, reading Minimalist Companion, cancelled a
   * Quiet Withdrawer checkout and was moved to his own report without a word.
   */
  it.each([
    [
      "a single report bought from another archetype's row",
      "full_report",
      "Quiet Withdrawer",
      "http://localhost/report?archetype=minimalist-companion",
      "archetype=quiet-withdrawer",
    ],
    [
      "all 14 bought while reading another archetype",
      "all_reports",
      undefined,
      "http://localhost/report?archetype=minimalist-companion",
      "archetype=minimalist-companion",
    ],
  ])(
    "%s: cancel returns to the report being read",
    async (_label, plan, archetype, cancelUrl, successArchetype) => {
      const createSession = vi.fn().mockResolvedValue({
        id: "cs_test_view",
        url: "https://checkout.stripe.com/c/pay/cs_test_view",
      });
      vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
      vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
      vi.mocked(getStripeServerClient).mockReturnValue({
        checkout: { sessions: { create: createSession } },
      } as never);

      const res = await POST(
        makeRequest({
          ...(archetype ? { archetype } : {}),
          viewArchetype: "Minimalist Companion",
          plan,
          reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        })
      );

      expect(res.status).toBe(200);
      const [params] = createSession.mock.calls[0];
      expect(params.cancel_url).toBe(cancelUrl);
      expect(params.success_url).toContain(successArchetype);
    }
  );

  /**
   * `checkout_started_at` is now the SERVER-SIDE TRUTH for the funnel's
   * begin_checkout stage (migration 20260905180000) and for the Slack journey
   * rail's "Checkout" dot. A session Stripe returns without a hosted URL cannot
   * be handed off — the reader gets a 500 and never sees Stripe — so recording
   * it would put a checkout that provably did not happen into both. The stamp
   * and the Slack update therefore have to sit AFTER the hand-off guard, not
   * before it, which is where they used to be.
   */
  it("records no checkout when the session has no hosted URL to hand off to", async () => {
    const createSession = vi.fn().mockResolvedValue({ id: "cs_test_no_url", url: null });

    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: { sessions: { create: createSession } },
    } as never);

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(500);
    expect(markReportPriceQuoteCheckoutStarted).not.toHaveBeenCalled();
    expect(markReportPriceQuotePaywallReached).not.toHaveBeenCalled();
  });

  /**
   * The sticky "Unlock Full Report" bar went straight to Stripe without the pricing
   * pop-up until 09.10 (V1's "Unlock the full report" still does), and only the pop-up's
   * /api/price call stamped `paywall_reached_at`: 7 of 15 real readers who checked out
   * from 15 September on had no paywall record, so the funnel's paywall step read lower
   * than the checkout step under it.
   */
  it("stamps the paywall as reached when a checkout starts, and a failed stamp costs nothing", async () => {
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: {
        sessions: {
          create: vi.fn().mockResolvedValue({
            id: "cs_test_sticky",
            url: "https://checkout.stripe.com/c/pay/cs_test_sticky",
          }),
        },
      },
    } as never);
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 4242,
      userEmail: "reader@example.com",
      userId: 7,
    } as never);
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: null,
      archetypeTiers: {},
    } as never);
    const body = {
      archetype: "Spark Seeker",
      plan: "full_report",
      reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
    };

    expect((await POST(makeRequest(body))).status).toBe(200);
    expect(markReportPriceQuotePaywallReached).toHaveBeenCalledWith({ submissionId: 4242 });

    vi.mocked(markReportPriceQuotePaywallReached).mockRejectedValueOnce(new Error("db down"));
    expect((await POST(makeRequest(body))).status).toBe(200);
    expect(markReportPriceQuoteCheckoutStarted).toHaveBeenCalledTimes(2);
  });

  it("no longer stamps a forced-paywall arm into session metadata", async () => {
    // The A/B was removed on 2026-08-31. The key must be absent, not "control":
    // fulfillment copies session metadata onto the durable payment row, so a
    // constant would read downstream as a live arm every buyer was in.
    const createSession = vi.fn().mockResolvedValue({
      id: "cs_test_arm_789",
      url: "https://checkout.stripe.com/c/pay/cs_test_arm_789",
    });

    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: { sessions: { create: createSession } },
    } as never);

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        reportToken: "rpt_SkDN8YcTxXRivawCVtY6",
      })
    );

    expect(res.status).toBe(200);
    const metadata = createSession.mock.calls[0]![0].metadata as Record<string, unknown>;
    expect(Object.keys(metadata)).not.toContain("forcedPaywallArm");
    // The consent flag rides in the same block and must survive the removal.
    expect(metadata).toHaveProperty("gaAnalyticsConsent");
  });

  it("rejects archetype when plan is all_reports (global unlock has no archetype scope)", async () => {
    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "all_reports",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Invalid input." });
  });

  it("rejects unknown archetype names", async () => {
    const res = await POST(
      makeRequest({
        archetype: "Not A Real Archetype",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "Invalid input." });
  });

  it("forwards archetype metadata and success URL slug when full_report + valid archetype", async () => {
    const createSession = vi.fn().mockResolvedValue({
      id: "cs_test_archetype_456",
      url: "https://checkout.stripe.com/c/pay/cs_test_archetype_456",
    });

    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: {
        sessions: {
          create: createSession,
        },
      },
    } as never);

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(200);
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          archetype: "Spark Seeker",
          plan: "full_report",
        }),
        success_url:
          "http://localhost/checkout/return?plan=full_report&session_id={CHECKOUT_SESSION_ID}&archetype=spark-seeker",
        cancel_url: "http://localhost/report?archetype=spark-seeker",
      }),
      expect.objectContaining({
        idempotencyKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
    );
  });

  it("charges chargedPriceCents, never the base currentPriceCents", async () => {
    // The number Stripe receives has to be the one the report showed. `chargedPriceCents`
    // is that number; `currentPriceCents` is the base it was built from. They are equal
    // today — the +2 EUR urgency surcharge that separated them was removed on
    // 2026-08-31 — so this pins WHICH FIELD is read, which is the part that can rot.
    const createSession = vi.fn().mockResolvedValue({
      id: "cs_test_session_charged",
      url: "https://checkout.stripe.com/c/pay/cs_test_session_charged",
    });
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: { sessions: { create: createSession } },
    } as never);

    vi.mocked(getReportPriceQuoteForContext).mockResolvedValue({
      ...BASE_QUOTE,
      currentPriceCents: 2749,
      chargedPriceCents: 2949,
    });

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );

    expect(res.status).toBe(200);
    const session = createSession.mock.calls[0]![0];
    expect(session.line_items[0].price_data.unit_amount).toBe(2949);
    // The urgency metadata went with the surcharge; nothing may reintroduce a
    // second price into the audit trail.
    expect(Object.keys(session.metadata)).not.toContain("urgencySurcharge");
    expect(Object.keys(session.metadata)).not.toContain("urgencyDeadlineAt");
  });
});

/**
 * "Link of Paywall brought a user back to the survey beginning."
 *
 * A session-driven checkout — bare `/report`, token in storage only — sent no
 * URL token, so Stripe's success and cancel URLs both fell back to bare
 * `/report`. That URL re-derives the reader's identity FROM STORAGE, and the
 * cross-site Stripe round trip is exactly where Safari ITP and in-app WebViews
 * drop it. With no identifier the report renders "No saved report session",
 * whose only button is `/survey` — the survey beginning. On the success path it
 * strands someone who has just paid.
 *
 * The server already resolves the submission for the already-owns precheck, so
 * the canonical token is one indexed lookup away. Put it in the URL and the
 * return no longer depends on storage at all.
 */
describe("Stripe return URLs identify the report without storage", () => {
  function enableStripe() {
    const createSession = vi.fn().mockResolvedValue({
      id: "cs_test_return_url",
      url: "https://checkout.stripe.com/c/pay/cs_test_return_url",
    });
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: { sessions: { create: createSession } },
    } as never);
    return createSession;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      resetAt: new Date(),
    });
    vi.mocked(getReportPriceQuoteForContext).mockResolvedValue({ ...BASE_QUOTE });
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue(null);
    vi.mocked(lookupReportTokenBySubmissionId).mockResolvedValue(null);
  });

  it("puts the RESOLVED token in both URLs for a session-only checkout", async () => {
    const createSession = enableStripe();
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 568,
      userEmail: "reader@example.com",
      userId: 41,
    });
    vi.mocked(lookupReportTokenBySubmissionId).mockResolvedValue("rpt_ABCDEFGHIJKLMNOPQRST");

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );
    expect(res.status).toBe(200);

    const session = createSession.mock.calls[0]![0];
    // Cancel: backing out returns to the reader's OWN report, not bare /report.
    expect(session.cancel_url).toBe(
      "http://localhost/report/rpt_ABCDEFGHIJKLMNOPQRST?archetype=spark-seeker"
    );
    // Success: the paid reader can be routed back even with storage wiped.
    expect(session.success_url).toContain("token=rpt_ABCDEFGHIJKLMNOPQRST");
    // Resolved from the submission the route already had — no second session lookup.
    expect(lookupReportTokenBySubmissionId).toHaveBeenCalledWith(568);
  });

  it("neither URL can send a reader to the survey", async () => {
    const createSession = enableStripe();
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 568,
      userEmail: null,
      userId: null,
    });
    vi.mocked(lookupReportTokenBySubmissionId).mockResolvedValue("rpt_ABCDEFGHIJKLMNOPQRST");

    await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );
    const session = createSession.mock.calls[0]![0];
    // The bare `/report` fallback is the ONLY thing that can reach the
    // "No saved report session" screen, and that screen's only action is
    // `/survey`. Pin the absence of the fallback, not just the presence of the
    // token — `/report?x=1` would satisfy a token check on cancel_url alone.
    for (const url of [session.cancel_url, session.success_url]) {
      expect(url).not.toMatch(/\/report(\?|$)/);
      expect(url).not.toContain("/survey");
    }
  });

  it("prefers the URL token and skips the lookup entirely", async () => {
    const createSession = enableStripe();
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 568,
      userEmail: null,
      userId: null,
    });

    await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportToken: "rpt_URLTOKEN0123456789AB",
      })
    );

    const session = createSession.mock.calls[0]![0];
    expect(session.cancel_url).toBe(
      "http://localhost/report/rpt_URLTOKEN0123456789AB?archetype=spark-seeker"
    );
    expect(lookupReportTokenBySubmissionId).not.toHaveBeenCalled();
  });

  it("still creates the session when the token lookup finds nothing", async () => {
    // Best-effort: an unresolvable token keeps the OLD behaviour rather than
    // failing a checkout — a bare-/report return beats no checkout at all.
    const createSession = enableStripe();
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 568,
      userEmail: null,
      userId: null,
    });
    vi.mocked(lookupReportTokenBySubmissionId).mockResolvedValue(null);

    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );
    expect(res.status).toBe(200);
    expect(createSession.mock.calls[0]![0].cancel_url).toBe(
      "http://localhost/report?archetype=spark-seeker"
    );
  });
});

describe("Pricing 3.0 — what Stripe is asked to sell", () => {
  function enableStripe() {
    const createSession = vi.fn().mockResolvedValue({
      id: "cs_test_30",
      url: "https://checkout.stripe.com/c/pay/cs_test_30",
    });
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: { sessions: { create: createSession } },
    } as never);
    return createSession;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      resetAt: new Date(),
    });
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 568,
      userEmail: null,
      userId: null,
    });
    vi.mocked(lookupReportTokenBySubmissionId).mockResolvedValue("rpt_ABCDEFGHIJKLMNOPQRST");
    vi.mocked(lookupPrimaryArchetypeForSubmission).mockResolvedValue("Spark Seeker");
    vi.mocked(getReportPriceQuoteForContext).mockImplementation(async ({ plan }) => ({
      ...BASE_QUOTE,
      plan,
      experimentGroup: "A3",
      basePriceBucket: "A3",
    }));
  });

  it.each(["essentials", "core"] as const)(
    "refuses %s, which the paygate no longer sells",
    async (plan) => {
      const createSession = enableStripe();
      const res = await POST(
        makeRequest({
          archetype: "Spark Seeker",
          plan,
          reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        })
      );
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toEqual({
        error: "This plan is no longer available. Reload the page to see the current options.",
      });
      expect(createSession).not.toHaveBeenCalled();
      expect(getReportPriceQuoteForContext).not.toHaveBeenCalled();
    }
  );

  it("names All 14 the way Figma 1382:2562 does, with no line under it, and stamps the catalogue", async () => {
    const createSession = enableStripe();
    const res = await POST(
      makeRequest({ plan: "all_reports", reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848" })
    );
    expect(res.status).toBe(200);
    const session = createSession.mock.calls[0]![0];
    const productData = session.line_items[0].price_data.product_data;
    expect(productData).toEqual({ name: "Unlock All 14 Archetype Reports" });
    expect(session.metadata.pricingCatalog).toBe("3.0");
  });

  it("calls the single report the reader's highest only when it is", async () => {
    const createSession = enableStripe();
    const buy = async (archetype: string) => {
      createSession.mockClear();
      await POST(
        makeRequest({
          archetype,
          plan: "full_report",
          reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        })
      );
      return createSession.mock.calls[0]![0].line_items[0].price_data.product_data.name;
    };
    expect(await buy("Spark Seeker")).toBe("Unlock Only Your Highest Archetype");
    // Bought from another archetype's tile, it names that archetype.
    expect(await buy("Tender Devotee")).toBe("Unlock the Tender Devotee report");
    // A primary that cannot be read is never assumed to match.
    vi.mocked(lookupPrimaryArchetypeForSubmission).mockResolvedValue(null);
    expect(await buy("Spark Seeker")).toBe("Unlock the Spark Seeker report");
  });

  it("gives a checkout from another spot its own idempotency key, and a double-click the same one", async () => {
    const createSession = enableStripe();
    const post = async (anchor: string) => {
      const res = await POST(
        makeRequest({
          anchor,
          archetype: "Spark Seeker",
          plan: "full_report",
          reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        })
      );
      expect(res.status).toBe(200);
    };
    await post("typical_beliefs~~1201~329");
    await post("typical_beliefs~~1201~329");
    await post("typical_beliefs~~1240~300");
    const keys = createSession.mock.calls.map((call) => call[1].idempotencyKey);
    expect(keys).toHaveLength(3);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  /**
   * Stripe refuses a reused key whose parameters differ, and consent rides in the
   * metadata: a reader who backed out, answered the cookie banner and paid again within
   * the minute got "We couldn't prepare secure checkout" instead of a session.
   */
  it("gives a retry after the cookie banner its own idempotency key, and an identical one the same", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-07T10:00:05.000Z"));
    try {
      const createSession = enableStripe();
      const post = async (gaConsent: boolean) => {
        const res = await POST(
          makeRequest({
            archetype: "Spark Seeker",
            gaClientId: "1234567890.1759830000",
            gaConsent,
            gaSessionId: "1759830000",
            plan: "full_report",
            reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
          })
        );
        expect(res.status).toBe(200);
      };
      await post(false);
      await post(false);
      await post(true);
      const calls = createSession.mock.calls;
      expect(calls.map((call) => call[0].metadata.gaAnalyticsConsent)).toEqual(["0", "0", "1"]);
      expect(calls[1]![1].idempotencyKey).toBe(calls[0]![1].idempotencyKey);
      expect(calls[2]![1].idempotencyKey).not.toBe(calls[0]![1].idempotencyKey);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sells whatever odd tracking ids a browser sends, without what Stripe's library throws on", async () => {
    const createSession = enableStripe();
    await POST(
      makeRequest({
        archetype: "Spark Seeker",
        gaClientId: "123.456\ud83d", // half an emoji
        gaSessionId: "789\0",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );
    expect(createSession.mock.calls[0]![0].metadata).toMatchObject({
      gaClientId: "123.456",
      gaSessionId: "789",
    });
  });

  // The page shows a 4xx's text: the words it has for a 5xx, so the reader sees no difference.
  it.each([
    [400, "email_invalid", "We couldn't prepare secure checkout right now. Please try again."],
    [500, "api_key_expired", "Unable to process request."],
  ])("answers %i when Stripe says %s", async (status, code, error) => {
    enableStripe().mockRejectedValue(Object.assign(new Error("Stripe says no"), { code }));
    const res = await POST(
      makeRequest({
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );
    expect(res.status).toBe(status);
    await expect(res.json()).resolves.toEqual({ error });
  });

  it("carries the unlock position through both return URLs", async () => {
    const createSession = enableStripe();
    const anchor = "desire_drivers~2~-120~340";
    await POST(
      makeRequest({
        anchor,
        archetype: "Spark Seeker",
        plan: "full_report",
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
      })
    );
    const session = createSession.mock.calls[0]![0];
    expect(new URL(session.success_url).searchParams.get("anchor")).toBe(anchor);
    expect(new URL(session.cancel_url).searchParams.get("anchor")).toBe(anchor);
    expect(new URL(session.cancel_url).searchParams.get("archetype")).toBe("spark-seeker");
  });

  it.each(["<script>", "a~1~2", "x".repeat(65) + "~0~0~0", "sec~100~0~0"])(
    "rejects a malformed anchor (%s) rather than pass it to Stripe",
    async (anchor) => {
      const createSession = enableStripe();
      const res = await POST(
        makeRequest({
          anchor,
          plan: "full_report",
          reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        })
      );
      expect(res.status).toBe(400);
      expect(createSession).not.toHaveBeenCalled();
    }
  );
});

describe("a report already paid for before the survey (pay to start)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      resetAt: new Date(),
    });
    vi.mocked(isStripeCheckoutEnabled).mockReturnValue(true);
    vi.mocked(getStripeServerClient).mockReturnValue({
      checkout: { sessions: { create: vi.fn() } },
    } as never);
    vi.mocked(getStripeCheckoutCustomerEmail).mockResolvedValue("test@example.com");
    vi.mocked(getReportPriceQuoteForContext).mockResolvedValue({ ...BASE_QUOTE });
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 42,
      userId: 7,
      userEmail: "test@example.com",
    } as never);
  });

  const body = {
    archetype: "Spark Seeker",
    plan: "full_report",
    reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
  };

  it("applies a claimed, paid entitlement before selling the report again", async () => {
    vi.mocked(findEntitlementByConsumedSubmission).mockResolvedValue({
      id: 9,
      status: "succeeded",
      payment_id: null,
      consumed_submission_id: 42,
    } as never);
    // Once applied, the report reads as bought.
    vi.mocked(applyPayToStartEntitlement).mockResolvedValue(77);
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: "full_report",
      archetypeTiers: { "Spark Seeker": "full_report" },
    } as never);
    const res = await POST(makeRequest(body));
    expect(applyPayToStartEntitlement).toHaveBeenCalledWith(
      expect.objectContaining({ entitlement: expect.objectContaining({ id: 9 }) })
    );
    expect(res.status).toBe(409);
  });

  it("applies it before quoting, so the payment counts as upgrade credit", async () => {
    vi.mocked(findEntitlementByConsumedSubmission).mockResolvedValue({
      id: 9,
      status: "succeeded",
      payment_id: null,
      consumed_submission_id: 42,
    } as never);
    vi.mocked(applyPayToStartEntitlement).mockResolvedValue(77);
    await POST(makeRequest(body));
    const applied = vi.mocked(applyPayToStartEntitlement).mock.invocationCallOrder[0];
    const quoted = vi.mocked(getReportPriceQuoteForContext).mock.invocationCallOrder[0];
    expect(applied).toBeDefined();
    expect(quoted).toBeDefined();
    expect(applied!).toBeLessThan(quoted!);
  });

  it("still refuses a plan owned when the entitlement lookup fails", async () => {
    vi.mocked(findEntitlementByConsumedSubmission).mockRejectedValue(new Error("db down"));
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: "full_report",
      archetypeTiers: { "Spark Seeker": "full_report" },
    } as never);
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(409);
    expect(applyPayToStartEntitlement).not.toHaveBeenCalled();
  });
});
