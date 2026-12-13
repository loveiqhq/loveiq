import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetSlackDedupForTests } from "@shared/observability/slack";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";

const mockFetchWithTimeout = vi.fn();

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: Parameters<typeof mockFetchWithTimeout>) =>
    mockFetchWithTimeout(...args),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: vi.fn(),
  resolveSubmissionAccessContext: vi.fn(),
  unlockAllArchetypesForPersonalReport: vi.fn(),
  upsertArchetypeTierForPersonalReport: vi.fn(),
}));

vi.mock("@features/analytics/server/ga4", () => ({ sendGa4PurchaseEvent: vi.fn() }));
vi.mock("@features/analytics/server/posthog", () => ({ sendPosthogPurchaseEvent: vi.fn() }));

// C1's switch (features/email-journeys): off unless a test turns it on.
const mockSwitchOn = vi.fn(async (_key: string) => false);
vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));
const mockResendSend = vi.fn();
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: (...args: unknown[]) => mockResendSend(...args) } }),
}));

// Spread the real module rather than listing exports: the purchase notification
// reads the live price catalogue (getPricingBucketsForPlan) to say which SIDE of
// the price test the buyer was on, and a hand-listed mock silently breaks the
// moment the notification reaches for one more export.
vi.mock("@features/pricing/logic/reportPricing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/pricing/logic/reportPricing")>();
  return { ...actual, markReportPriceQuotePurchased: vi.fn() };
});

import { classifyTraffic, processStripeWebhookEvent } from "@features/checkout/server/fulfillment";
import {
  ensurePersonalReportForSubmission,
  resolveSubmissionAccessContext,
  unlockAllArchetypesForPersonalReport,
  upsertArchetypeTierForPersonalReport,
} from "@features/report/server/personalReport";
import { markReportPriceQuotePurchased } from "@features/pricing/logic/reportPricing";
import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";

function createJsonResponse(body: unknown, ok = true) {
  return {
    ok,
    json: async () => body,
  } as Response;
}

describe("checkout fulfillment", () => {
  const originalSupabaseUrl = process.env.SUPABASE_URL;
  const originalSupabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
      submissionId: 70,
      userEmail: "testsupabase@gmail.com",
      userId: 70,
    });
    vi.mocked(ensurePersonalReportForSubmission).mockResolvedValue({
      id: 5,
    });
    vi.mocked(markReportPriceQuotePurchased).mockResolvedValue(undefined);
    vi.mocked(upsertArchetypeTierForPersonalReport).mockResolvedValue({});
    vi.mocked(unlockAllArchetypesForPersonalReport).mockResolvedValue({});
  });

  afterEach(() => {
    process.env.SUPABASE_URL = originalSupabaseUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalSupabaseServiceRoleKey;
    delete process.env.STRIPE_COUPON_100;
  });

  it("persists promo details and request context for a fully discounted checkout", async () => {
    let paymentPayload: Record<string, unknown> | null = null;
    let paymentItemPayload: Record<string, unknown> | null = null;
    let personalReportPayload: Record<string, unknown> | null = null;

    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (
          url.includes(
            "/rest/v1/payment_webhook_event?stripe_event_id=eq.evt_test_checkout_free&select=id,payment_id,processed&limit=1"
          )
        ) {
          return createJsonResponse([]);
        }

        if (
          url.includes(
            "/rest/v1/payment_webhook_event?stripe_event_id=eq.evt_test_checkout_free&select=id&limit=1"
          )
        ) {
          return createJsonResponse([]);
        }

        if (
          url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
          url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
          url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
        ) {
          return createJsonResponse([]);
        }

        if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
          paymentPayload = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
          return createJsonResponse([{ id: 41 }]);
        }

        if (url.includes("/rest/v1/payment_item?payment_id=eq.41")) {
          return createJsonResponse([]);
        }

        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
          paymentItemPayload = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
          return createJsonResponse([{ id: 1 }]);
        }

        if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
          personalReportPayload = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
          return createJsonResponse([]);
        }

        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          return createJsonResponse([{ id: 42 }]);
        }

        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: {
        retrieve: vi.fn(),
      },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_free_123",
            amount_total: 0,
            currency: "eur",
            customer: null,
            discounts: [
              {
                coupon: {
                  id: "coupon_loveiq_100",
                  amount_off: null,
                  name: "LOVEIQ 100% Off",
                  percent_off: 100,
                },
                promotion_code: {
                  code: "LOVEIQ100",
                  promotion: {
                    coupon: {
                      id: "coupon_loveiq_100",
                      amount_off: null,
                      name: "LOVEIQ 100% Off",
                      percent_off: 100,
                    },
                  },
                },
              },
            ],
            metadata: {
              plan: "full_report",
              pricingQuoteId: "8",
              pricingClusterId:
                "A-full_report-full_low_2-tier_2-desktop-direct-consistent-engaged-d0",
              experimentGroup: "A",
              basePriceBucket: "full_low_2",
              discountStep: "0",
              currentPrice: "24.49",
              initialPrice: "24.49",
              countryTier: "tier_2",
              deviceType: "Desktop",
              trafficSource: "direct",
              engagementScore: "40",
              behavioralBucket: "consistent",
              reportSessionId: "",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              requestIp: "127.0.0.1",
              requestUserAgent: "Mozilla/5.0 (Vitest)",
            },
            payment_intent: null,
            payment_status: "no_payment_required",
            total_details: {
              amount_discount: 2449,
            },
          }),
        },
      },
      paymentIntents: {
        retrieve: vi.fn(),
      },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_checkout_free",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_free_123",
            metadata: {
              plan: "full_report",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
            },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    expect(paymentPayload).toEqual(
      expect.objectContaining({
        amount: 0,
        currency: "EUR",
        ip_address: "127.0.0.1",
        pricing_quote_id: 8,
        status: "succeeded",
        user_agent: "Mozilla/5.0 (Vitest)",
      })
    );
    expect(paymentPayload?.metadata).toEqual(
      expect.objectContaining({
        checkoutSessionId: "cs_test_free_123",
        promotionCode: "LOVEIQ100",
        couponId: "coupon_loveiq_100",
        couponName: "LOVEIQ 100% Off",
        couponPercentOff: 100,
        discountAmount: 24.49,
        experimentGroup: "A",
        requestIp: "127.0.0.1",
        requestUserAgent: "Mozilla/5.0 (Vitest)",
        stripePaymentStatus: "no_payment_required",
      })
    );
    expect(paymentItemPayload).toEqual(
      expect.objectContaining({
        item_name: "Only Your Highest Archetype",
        quantity: 1,
        total_price: 0,
        unit_price: 0,
      })
    );
    expect(personalReportPayload).toEqual(
      expect.objectContaining({
        payment_id: 41,
        payment_status: "succeeded",
        price: 0,
        updated_date_time: expect.any(String),
      })
    );
    expect(markReportPriceQuotePurchased).toHaveBeenCalledWith({ paymentId: 41, quoteId: 8 });
    expect(upsertArchetypeTierForPersonalReport).not.toHaveBeenCalled();
    // The server's purchase sends carry the promo, as the browser's does.
    const promo = { promotion_code: "LOVEIQ100", coupon_percent_off: 100, discount_amount: 24.49 };
    expect(vi.mocked(sendGa4PurchaseEvent).mock.calls[0]?.[0].params).toMatchObject(promo);
    expect(vi.mocked(sendPosthogPurchaseEvent).mock.calls[0]?.[0].params).toMatchObject(promo);
  });

  it("appends unlocked archetype when full_report checkout includes metadata.archetype", async () => {
    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (
          url.includes(
            "/rest/v1/payment_webhook_event?stripe_event_id=eq.evt_test_checkout_archetype&select=id,payment_id,processed&limit=1"
          )
        ) {
          return createJsonResponse([]);
        }

        if (
          url.includes(
            "/rest/v1/payment_webhook_event?stripe_event_id=eq.evt_test_checkout_archetype&select=id&limit=1"
          )
        ) {
          return createJsonResponse([]);
        }

        if (
          url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
          url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
          url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
        ) {
          return createJsonResponse([]);
        }

        if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
          return createJsonResponse([{ id: 77 }]);
        }

        if (url.includes("/rest/v1/payment_item?payment_id=eq.77")) {
          return createJsonResponse([]);
        }

        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
          return createJsonResponse([{ id: 7 }]);
        }

        if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
          return createJsonResponse([]);
        }

        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          return createJsonResponse([{ id: 78 }]);
        }

        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_archetype_123",
            amount_total: 2999,
            currency: "eur",
            customer: null,
            metadata: {
              archetype: "Spark Seeker",
              plan: "full_report",
              pricingQuoteId: "9",
              pricingClusterId:
                "A-full_report-full_mid_1-tier_2-desktop-direct-consistent-engaged-d0",
              experimentGroup: "A",
              basePriceBucket: "full_mid_1",
              discountStep: "0",
              currentPrice: "29.99",
              initialPrice: "29.99",
              countryTier: "tier_2",
              deviceType: "Desktop",
              trafficSource: "direct",
              engagementScore: "50",
              behavioralBucket: "consistent",
              reportSessionId: "",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              requestIp: "127.0.0.1",
              requestUserAgent: "Mozilla/5.0 (Vitest)",
            },
            payment_intent: null,
            payment_status: "paid",
            total_details: { amount_discount: 0 },
          }),
        },
      },
      paymentIntents: { retrieve: vi.fn() },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_checkout_archetype",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_archetype_123",
            metadata: {
              archetype: "Spark Seeker",
              plan: "full_report",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
            },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    expect(upsertArchetypeTierForPersonalReport).toHaveBeenCalledWith({
      archetype: "Spark Seeker",
      personalReportId: 5,
      tier: "full_report",
    });
  });

  it("bulk-unlocks every archetype on an all_reports purchase", async () => {
    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
          return createJsonResponse([]);
        }
        if (
          url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
          url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
          url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
        ) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
          return createJsonResponse([{ id: 99 }]);
        }
        if (url.includes("/rest/v1/payment_item?payment_id=eq.99")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
          return createJsonResponse([{ id: 9 }]);
        }
        if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          return createJsonResponse([{ id: 100 }]);
        }
        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_all_reports_999",
            amount_total: 12949,
            currency: "eur",
            customer: null,
            metadata: {
              plan: "all_reports",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              requestIp: "127.0.0.1",
              requestUserAgent: "Mozilla/5.0 (Vitest)",
            },
            payment_intent: null,
            payment_status: "paid",
            total_details: { amount_discount: 0 },
          }),
        },
      },
      paymentIntents: { retrieve: vi.fn() },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_all_reports",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_all_reports_999",
            metadata: {
              plan: "all_reports",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
            },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    expect(unlockAllArchetypesForPersonalReport).toHaveBeenCalledWith(5);
    expect(upsertArchetypeTierForPersonalReport).not.toHaveBeenCalled();
  });

  it("all_reports partner-code quote lookup is NOT filtered to full_report (I-2 regression)", async () => {
    // Tier-3's partner 100%-off code is carried by ANY of the buyer's quote rows
    // (resolveNurturePromo scans them all at redemption). Filtering the lookup to
    // plan=full_report meant an all_reports buyer — who may have no full_report
    // quote — never got a code minted. Guard: the lookup keys on the submission
    // only, never plan=full_report. STRIPE_COUPON_100 set so the path runs past
    // the coupon guard to the quote lookup (the mint then no-ops on the unmocked
    // Stripe client — we only assert the query shape here).
    process.env.STRIPE_COUPON_100 = "nurture_100";
    let quoteLookupUrl: string | null = null;

    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
          return createJsonResponse([]);
        }
        if (
          url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
          url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
          url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
        ) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
          return createJsonResponse([{ id: 99 }]);
        }
        if (url.includes("/rest/v1/payment_item?payment_id=eq.99")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
          return createJsonResponse([{ id: 9 }]);
        }
        if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          return createJsonResponse([{ id: 100 }]);
        }
        // The partner-code carrier lookup inside mintAndEmailPartnerCode.
        if (url.includes("/rest/v1/report_price_quote?survey_submission_id=eq.")) {
          quoteLookupUrl = url;
          return createJsonResponse([{ id: 55, metadata: {} }]);
        }
        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_all_reports_i2",
            amount_total: 4900,
            currency: "eur",
            customer: null,
            metadata: {
              plan: "all_reports",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              requestIp: "127.0.0.1",
              requestUserAgent: "Mozilla/5.0 (Vitest)",
            },
            payment_intent: null,
            payment_status: "paid",
            total_details: { amount_discount: 0 },
          }),
        },
      },
      paymentIntents: { retrieve: vi.fn() },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_all_reports_i2",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_all_reports_i2",
            metadata: { plan: "all_reports", reportToken: "rpt_ABCDEFGHIJKLMNOPQRST" },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    // The lookup fired and is scoped to the submission — NOT plan=full_report.
    expect(quoteLookupUrl).not.toBeNull();
    expect(quoteLookupUrl).toContain("survey_submission_id=eq.");
    expect(quoteLookupUrl).not.toContain("plan=eq.full_report");
  });

  it("a Pricing 3.0 all_reports sale mints no partner code — that perk was the old tier's", async () => {
    // all_reports was "For you & your partner" before Pricing 3.0, and its buyers got a
    // free partner code. "All 14 Archetype Reports" does not offer one, so a session the
    // 3.0 paygate opened (metadata.pricingCatalog "3.0") must not mint it. The test
    // above, with no catalogue stamp, is the pre-3.0 session that still keeps its
    // promise. Same wiring, so only the stamp differs.
    process.env.STRIPE_COUPON_100 = "nurture_100";
    let quoteLookupUrl: string | null = null;

    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
          return createJsonResponse([]);
        }
        if (
          url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
          url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
          url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
        ) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
          return createJsonResponse([{ id: 99 }]);
        }
        if (url.includes("/rest/v1/payment_item?payment_id=eq.99")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
          return createJsonResponse([{ id: 9 }]);
        }
        if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          return createJsonResponse([{ id: 100 }]);
        }
        // The partner-code carrier lookup inside mintAndEmailPartnerCode.
        if (url.includes("/rest/v1/report_price_quote?survey_submission_id=eq.")) {
          quoteLookupUrl = url;
          return createJsonResponse([{ id: 55, metadata: {} }]);
        }
        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_all_reports_30",
            amount_total: 4900,
            currency: "eur",
            customer: null,
            metadata: {
              plan: "all_reports",
              pricingCatalog: "3.0",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              requestIp: "127.0.0.1",
              requestUserAgent: "Mozilla/5.0 (Vitest)",
            },
            payment_intent: null,
            payment_status: "paid",
            total_details: { amount_discount: 0 },
          }),
        },
      },
      paymentIntents: { retrieve: vi.fn() },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_all_reports_30",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_all_reports_30",
            metadata: { plan: "all_reports", reportToken: "rpt_ABCDEFGHIJKLMNOPQRST" },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    // The partner-code carrier lookup never ran: no code was minted or emailed.
    expect(quoteLookupUrl).toBeNull();
    expect(unlockAllArchetypesForPersonalReport).toHaveBeenCalledWith(5);
  });

  it("does not append unlocked archetype when metadata.archetype is unknown", async () => {
    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
          return createJsonResponse([]);
        }
        if (
          url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
          url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
          url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
        ) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
          return createJsonResponse([{ id: 88 }]);
        }
        if (url.includes("/rest/v1/payment_item?payment_id=eq.88")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
          return createJsonResponse([{ id: 8 }]);
        }
        if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          return createJsonResponse([{ id: 89 }]);
        }
        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_unknown_arch_456",
            amount_total: 2999,
            currency: "eur",
            customer: null,
            metadata: {
              archetype: "Not A Real Archetype",
              plan: "full_report",
              pricingQuoteId: "10",
              pricingClusterId: "x",
              experimentGroup: "A",
              basePriceBucket: "full_mid_1",
              discountStep: "0",
              currentPrice: "29.99",
              initialPrice: "29.99",
              countryTier: "tier_2",
              deviceType: "Desktop",
              trafficSource: "direct",
              engagementScore: "50",
              behavioralBucket: "consistent",
              reportSessionId: "",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              requestIp: "127.0.0.1",
              requestUserAgent: "Mozilla/5.0 (Vitest)",
            },
            payment_intent: null,
            payment_status: "paid",
            total_details: { amount_discount: 0 },
          }),
        },
      },
      paymentIntents: { retrieve: vi.fn() },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_checkout_unknown_arch",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_unknown_arch_456",
            metadata: {
              archetype: "Not A Real Archetype",
              plan: "full_report",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
            },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    expect(upsertArchetypeTierForPersonalReport).not.toHaveBeenCalled();
  });

  it("returns early when the webhook event was already processed", async () => {
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (
        url.includes(
          "/rest/v1/payment_webhook_event?stripe_event_id=eq.evt_test_checkout_duplicate&select=id,payment_id,processed&limit=1"
        )
      ) {
        return createJsonResponse([{ id: 42, payment_id: 41, processed: true }]);
      }

      throw new Error(`Unexpected fetch call: GET ${url}`);
    });

    const stripe = {
      checkout: {
        sessions: {
          retrieve: vi.fn(),
        },
      },
      paymentIntents: {
        retrieve: vi.fn(),
      },
      charges: {
        retrieve: vi.fn(),
      },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_checkout_duplicate",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_duplicate_123",
            metadata: {
              plan: "full_report",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
            },
          },
        },
      } as never,
      stripe: stripe as never,
    });

    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    expect(markReportPriceQuotePurchased).not.toHaveBeenCalled();
  });

  it("gracefully marks expired checkout sessions without plan metadata as processed", async () => {
    let webhookProcessed = false;
    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          if (options.body?.includes('"processed":true')) webhookProcessed = true;
          return createJsonResponse([{ id: 200 }]);
        }
        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: "cs_test_expired_no_plan",
            amount_total: 0,
            currency: "eur",
            customer: null,
            metadata: {},
            payment_intent: null,
            payment_status: "unpaid",
            total_details: { amount_discount: 0 },
          }),
        },
      },
      paymentIntents: { retrieve: vi.fn() },
    };

    await processStripeWebhookEvent({
      event: {
        id: "evt_test_expired_no_plan",
        type: "checkout.session.expired",
        data: {
          object: {
            id: "cs_test_expired_no_plan",
            metadata: {},
          },
        },
      } as never,
      stripe: stripe as never,
    });

    expect(webhookProcessed).toBe(true);
    expect(upsertArchetypeTierForPersonalReport).not.toHaveBeenCalled();
    expect(unlockAllArchetypesForPersonalReport).not.toHaveBeenCalled();
  });

  it("acks a legacy prepaid-token session (pay-first removed) instead of throwing on missing submission context", async () => {
    // Regression: white pay-first sessions carry `prepaidToken` + `plan` but no
    // submission context. After the pay-first removal they must be acked, not
    // routed into the normal fulfillment path (which would throw
    // stripe_checkout_missing_submission_context → 500 → endless Stripe retries).
    let webhookProcessed = false;
    mockFetchWithTimeout.mockImplementation(
      async (url: string, options?: { body?: string; method?: string }) => {
        if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
          return createJsonResponse([]);
        }
        if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
          if (options.body?.includes('"processed":true')) webhookProcessed = true;
          return createJsonResponse([{ id: 201 }]);
        }
        throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
      }
    );

    const stripe = {
      charges: { retrieve: vi.fn() },
      checkout: { sessions: { retrieve: vi.fn() } },
      paymentIntents: { retrieve: vi.fn() },
    };

    await expect(
      processStripeWebhookEvent({
        event: {
          id: "evt_test_legacy_prepaid_expired",
          type: "checkout.session.expired",
          data: {
            object: {
              id: "cs_live_legacy_prepaid",
              metadata: {
                plan: "full_report",
                prepaidToken: "rpp_legacy",
                landingVariant: "white",
              },
            },
          },
        } as never,
        stripe: stripe as never,
      })
    ).resolves.toBeUndefined();

    expect(webhookProcessed).toBe(true);
    // Guard short-circuits BEFORE the submission-context resolution that throws.
    expect(resolveSubmissionAccessContext).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  describe("a checkout whose report is gone", () => {
    // Regression (5 Dec 2026, staging): the nightly walk's test checkouts expired a day after it
    // opened them, when their reports were gone. Each expiry threw
    // stripe_checkout_missing_submission_context -> 500, and Stripe retried for days, posting
    // "Stripe webhook fulfillment failed" every time.
    const webhookRecords = () => {
      const bodies: string[] = [];
      mockFetchWithTimeout.mockImplementation(
        async (url: string, options?: { body?: string; method?: string }) => {
          if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
            return createJsonResponse([]);
          }
          if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
            bodies.push(options.body ?? "");
            return createJsonResponse([{ id: 202 }]);
          }
          throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
        }
      );
      return bodies;
    };
    const stripe = () => ({
      charges: { retrieve: vi.fn() },
      checkout: { sessions: { retrieve: vi.fn() } },
      paymentIntents: { retrieve: vi.fn() },
    });
    const event = (type: string) =>
      ({
        id: `evt_test_report_gone_${type}`,
        type,
        data: {
          object: {
            id: "cs_test_report_gone",
            metadata: { plan: "initial", reportToken: "rpt_ABCDEFGHIJKLMNOPQRST" },
          },
        },
      }) as never;

    it("acks an expired one (nothing was charged) instead of failing", async () => {
      const bodies = webhookRecords();
      vi.mocked(resolveSubmissionAccessContext).mockResolvedValueOnce(null);

      await expect(
        processStripeWebhookEvent({
          event: event("checkout.session.expired"),
          stripe: stripe() as never,
        })
      ).resolves.toBeUndefined();

      expect(resolveSubmissionAccessContext).toHaveBeenCalled();
      expect(bodies.some((b) => b.includes('"processed":true'))).toBe(true);
    });

    it("still fails a completed one, so a paid checkout we can't fulfill surfaces", async () => {
      webhookRecords();
      vi.mocked(resolveSubmissionAccessContext).mockResolvedValueOnce(null);

      await expect(
        processStripeWebhookEvent({
          event: event("checkout.session.completed"),
          stripe: stripe() as never,
        })
      ).rejects.toThrow("stripe_checkout_missing_submission_context");
    });
  });

  describe("Slack purchase notification", () => {
    const SLACK_URL = "https://hooks.slack.com/services/TEST/PAYMENTS/secret";

    beforeEach(() => {
      // notifySlack dedups identical messages for 60s, keyed on the first 100
      // chars of the fallback text. These fixtures all reuse submission #70 with
      // the same plan and amount, so without a reset the 2nd and 3rd assertions
      // would silently receive zero calls. Real buyers have distinct ids.
      __resetSlackDedupForTests();
    });

    /**
     * The purchase ping now sends Block Kit, so the detail lives in `blocks`, not
     * in `text` (which is only the fallback / dead-letter string). Flatten
     * everything Slack will actually display so these assertions cover the whole
     * message.
     */
    function rendered(body: string): string {
      const parsed = JSON.parse(body) as {
        text: string;
        blocks?: Array<{
          text?: { text?: string };
          fields?: Array<{ text?: string }>;
          elements?: Array<{ text?: { text?: string }; url?: string; text_?: string }>;
        }>;
      };
      const parts: string[] = [parsed.text];
      for (const block of parsed.blocks ?? []) {
        if (block.text?.text) parts.push(block.text.text);
        for (const field of block.fields ?? []) if (field.text) parts.push(field.text);
        for (const el of block.elements ?? []) {
          if (typeof el.text === "string") parts.push(el.text);
          else if (el.text?.text) parts.push(el.text.text);
          if (el.url) parts.push(el.url);
        }
      }
      return parts.join("\n");
    }

    function setupHappyPathMocks(
      opts: {
        existingPayment?: boolean;
        /** The found row's metadata, when `existingPayment`. */
        existingMetadata?: Record<string, unknown>;
        primary?: string;
        utmTracker?: string | null;
        /** The report's E07 arm, from its own read (lookupGiftArm). */
        giftArm?: string | null;
        /** That read fails (a 500), as when the column is gone. */
        giftArmFails?: boolean;
        /** The recipient lookup fails (a 503). */
        recipientFails?: boolean;
        /** When the survey was finished. */
        createdDateTime?: string;
      } = {}
    ) {
      const slackCalls: Array<{ url: string; body: string }> = [];

      mockFetchWithTimeout.mockImplementation(
        async (
          url: string,
          options?: { body?: string; method?: string; headers?: Record<string, string> }
        ) => {
          // Slack webhook (capture for assertions)
          if (url.startsWith("https://hooks.slack.com/")) {
            slackCalls.push({ url, body: options?.body ?? "" });
            return { ok: true, status: 200, text: async () => "" } as Response;
          }
          if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) {
            return createJsonResponse([]);
          }
          if (
            url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
            url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
            url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.cs_test_slack_001")
          ) {
            return createJsonResponse(
              opts.existingPayment ? [{ id: 99, metadata: opts.existingMetadata ?? null }] : []
            );
          }
          // The reader's own archetype, which names a single report (getPurchaseTitle).
          if (url.includes("/rest/v1/scoring_result?survey_submission_id=eq.70")) {
            return createJsonResponse(
              opts.primary
                ? [{ primary_archetype: opts.primary, v5_primary_archetype: opts.primary }]
                : []
            );
          }
          // Recipient lookup for the receipt and the Slack payload
          if (url.includes("/rest/v1/survey_submission?id=eq.70&select=")) {
            if (opts.recipientFails) return { ok: false, status: 503 } as Response;
            // The failure the receipt must survive: an embed of the report that errors.
            if (opts.giftArmFails && url.includes("personal_report")) {
              return { ok: false, status: 400 } as Response;
            }
            return createJsonResponse([
              {
                utm_tracker: opts.utmTracker ?? null,
                ...(opts.createdDateTime ? { created_date_time: opts.createdDateTime } : {}),
                app_user: { email: "Eman@LoveIQ.org", first_name: "Eman" },
              },
            ]);
          }
          // The report's E07 arm, read on its own for the Slack post
          if (
            url.includes(
              "/rest/v1/personal_report?survey_submission_id=eq.70&select=initial_gift_arm"
            )
          ) {
            if (opts.giftArmFails) return { ok: false, status: 500 } as Response;
            return createJsonResponse(
              opts.giftArm !== undefined ? [{ initial_gift_arm: opts.giftArm }] : []
            );
          }
          if (options?.method === "POST" && url.endsWith("/rest/v1/payment")) {
            return createJsonResponse([{ id: 101 }]);
          }
          if (url.includes("/rest/v1/payment_item?payment_id=eq.")) {
            return createJsonResponse([]);
          }
          if (options?.method === "POST" && url.endsWith("/rest/v1/payment_item")) {
            return createJsonResponse([{ id: 11 }]);
          }
          if (options?.method === "PATCH" && url.includes("/rest/v1/personal_report?id=eq.5")) {
            return createJsonResponse([]);
          }
          if (options?.method === "PATCH" && url.includes("/rest/v1/payment?id=eq.")) {
            return createJsonResponse([]);
          }
          if (options?.method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
            return createJsonResponse([{ id: 102 }]);
          }
          throw new Error(`Unexpected fetch call: ${options?.method ?? "GET"} ${url}`);
        }
      );

      return slackCalls;
    }

    function buildStripe(
      plan: "essentials" | "full_report" | "all_reports",
      archetype?: string,
      paymentIntent: string | null = "pi_test_slack_001",
      landingVariant?: string,
      session: Record<string, unknown> = {}
    ) {
      return {
        charges: { retrieve: vi.fn().mockResolvedValue({ id: "ch_test_slack_001" }) },
        checkout: {
          sessions: {
            retrieve: vi.fn().mockResolvedValue({
              id: "cs_test_slack_001",
              amount_total: 1999,
              currency: "eur",
              customer: null,
              metadata: {
                plan,
                ...(archetype ? { archetype } : {}),
                ...(landingVariant ? { landingVariant } : {}),
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
              payment_intent: paymentIntent,
              payment_status: "paid",
              total_details: { amount_discount: 0 },
              ...session,
            }),
          },
        },
        paymentIntents: {
          retrieve: vi.fn().mockResolvedValue({
            id: paymentIntent ?? "pi_test_slack_001",
            // T-04: status field is now required to pass the
            // paymentIntent-vs-event-status re-check in fulfillment.ts.
            // "succeeded" matches the event type and lets fulfillment proceed.
            status: "succeeded",
            latest_charge: "ch_test_slack_001",
          }),
        },
      };
    }

    it("fires one Slack ping with masked email + plan + archetype + amount on first fulfillment", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({ primary: "Relational Nurturer" });

      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_first_fulfillment",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: {
                plan: "full_report",
                archetype: "Relational Nurturer",
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
            },
          },
        } as never,
        stripe: buildStripe("full_report", "Relational Nurturer") as never,
      });

      expect(slackCalls).toHaveLength(1);
      const body = JSON.parse(slackCalls[0]!.body) as { text: string; username: string };
      const all = rendered(slackCalls[0]!.body);
      expect(body.username).toBe("payment_notification");
      expect(all).toContain("*Eman*");
      // lookupRecipientForSubmission lowercases the email before returning it,
      // so the masked output is also lowercase. It is rendered as a code span so
      // Slack does not treat the mask's asterisks as bold markers.
      expect(all).toContain("`e***@loveiq.org`");
      expect(all).toContain("Only Your Highest Archetype");
      expect(all).toContain("Relational Nurturer");
      expect(all).toContain("EUR 19.99");
      // The fallback text must stand alone: it is all that gets dead-lettered on a
      // delivery failure, and its first 100 chars are the 60s dedup key.
      expect(body.text).toContain("Purchase #");
      expect(body.text).toContain("EUR 19.99");
      // No utm_tracker → Direct.
      expect(all).toContain("Direct");
      /**
       * The landing test is live again (round 3), so the block is back with its
       * landing row. This buyer's survey carried no arm, so it says so: the Stripe
       * session's copy ("white" when there was no cookie) is not read as one.
       */
      expect(all).toContain("Experiments they were in");
      expect(all).toContain("*Landing page design*\nNot recorded");
      expect(all).not.toContain("Paywall style");
      // every arm is named in plain English, never as a raw code
      expect(all).not.toContain("white_prev");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    /** The payment row as it was written, off the POST to /rest/v1/payment. */
    function paymentRowMetadata(): Record<string, unknown> {
      const call = mockFetchWithTimeout.mock.calls.find(
        ([url, options]) =>
          String(url).endsWith("/rest/v1/payment") &&
          (options as { method?: string } | undefined)?.method === "POST"
      );
      const body = JSON.parse(String((call?.[1] as { body?: string }).body)) as
        { metadata: Record<string, unknown> } | Array<{ metadata: Record<string, unknown> }>;
      return (Array.isArray(body) ? body[0]! : body).metadata;
    }

    const fullReportEvent = (id: string) =>
      ({
        id,
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_slack_001",
            metadata: {
              plan: "full_report",
              archetype: "Relational Nurturer",
              reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
            },
          },
        },
      }) as never;

    // Sync, 23 Nov: #payments never named the EUR 1.99 page's half, not even for a buyer whose
    // survey stamped it (#2890), and the payment row carried none, so Metabase could not split it.
    it("names the EUR 1.99 page's half and E07's arm, and stores the half on the payment", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({
        primary: "Relational Nurturer",
        utmTracker: JSON.stringify({ landing_variant: "pain_point", gate_reveal_arm: "reveal" }),
        giftArm: "holdout",
      });

      await processStripeWebhookEvent({
        event: fullReportEvent("evt_slack_gate_half"),
        stripe: buildStripe("full_report", "Relational Nurturer") as never,
      });

      const all = rendered(slackCalls[0]!.body);
      expect(all).toContain("*Landing page design*\nLanding Page V4 (Pain Points)");
      expect(all).toContain("*€1.99 page*\nCore Archetype shown (new page)");
      expect(all).toContain("*Gift email (E07)*\nHeld out (no gift email)");
      expect(paymentRowMetadata().gateRevealArm).toBe("reveal");
      // The receipt's lookup reads only the survey and its user; the E07 arm has its own read.
      expect(
        mockFetchWithTimeout.mock.calls
          .map(([url]) => String(url))
          .find((u) => u.includes("/rest/v1/survey_submission?id=eq.70&select="))
      ).not.toContain("personal_report");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    it("sends the receipt when the E07 arm cannot be read, and leaves only that row out", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      process.env.SES_ACCESS_KEY_ID = "test";
      process.env.SES_SECRET_ACCESS_KEY = "test";
      mockResendSend.mockResolvedValue({ data: { id: "email_test_gift" }, error: null });
      const slackCalls = setupHappyPathMocks({
        primary: "Relational Nurturer",
        utmTracker: JSON.stringify({ landing_variant: "pain_point", gate_reveal_arm: "reveal" }),
        giftArmFails: true,
      });

      await processStripeWebhookEvent({
        event: fullReportEvent("evt_gift_read_fails"),
        stripe: buildStripe("full_report", "Relational Nurturer") as never,
      });

      expect(mockResendSend).toHaveBeenCalledTimes(1);
      expect(mockResendSend.mock.calls[0]![0]).toMatchObject({ to: "eman@loveiq.org" });
      const all = rendered(slackCalls[0]!.body);
      expect(all).toContain("*€1.99 page*\nCore Archetype shown (new page)");
      expect(all).not.toContain("Gift email (E07)");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    it("keeps the half an earlier run stored when this run's lookup fails", async () => {
      setupHappyPathMocks({
        primary: "Relational Nurturer",
        existingPayment: true,
        existingMetadata: { plan: "full_report", gateRevealArm: "control" },
        recipientFails: true,
      });

      await processStripeWebhookEvent({
        event: fullReportEvent("evt_rerun_lookup_fails"),
        stripe: buildStripe("full_report", "Relational Nurturer") as never,
      });

      const patch = mockFetchWithTimeout.mock.calls.find(
        ([url, options]) =>
          String(url).includes("/rest/v1/payment?id=eq.") &&
          (options as { method?: string } | undefined)?.method === "PATCH"
      );
      const body = JSON.parse(String((patch?.[1] as { body?: string }).body)) as {
        metadata: Record<string, unknown>;
      };
      expect(body.metadata.gateRevealArm).toBe("control");
    });

    it("stores no half for a buyer whose survey stamped none", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({ primary: "Relational Nurturer" });

      await processStripeWebhookEvent({
        event: fullReportEvent("evt_slack_no_half"),
        stripe: buildStripe("full_report", "Relational Nurturer") as never,
      });

      expect(rendered(slackCalls[0]!.body)).not.toContain("€1.99 page");
      expect(paymentRowMetadata().gateRevealArm).toBeNull();

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    // Pricing 3.0 ended when the EUR 1.99 gate went on (27 Oct): the gate quotes list A3.
    it("names no Pricing 3.0 arm for a survey finished after the test ended", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({
        primary: "Relational Nurturer",
        createdDateTime: "2026-11-22T21:44:46.000Z",
      });

      await processStripeWebhookEvent({
        event: fullReportEvent("evt_slack_after_price_test"),
        stripe: buildStripe("full_report", "Relational Nurturer", "pi_test_slack_001", undefined, {
          metadata: {
            plan: "full_report",
            archetype: "Relational Nurturer",
            experimentGroup: "A3",
            reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
          },
        }) as never,
      });

      expect(rendered(slackCalls[0]!.body)).not.toContain("Report pricing");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    it("includes referral source, and never the removed paywall arm, in the Slack ping", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({
        utmTracker: JSON.stringify({
          utm_source: "referral",
          utm_medium: "email",
          utm_campaign: "survey_invite",
          // utm_content base64s the referrer email — must NOT be echoed to Slack.
          utm_content: "cmVmZXJyZXJAZXhhbXBsZS5jb20=",
        }),
      });

      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_referral_treatment",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: {
                plan: "full_report",
                archetype: "Spark Seeker",
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
            },
          },
        } as never,
        stripe: buildStripe("full_report", "Spark Seeker", "pi_test_slack_001", "white") as never,
      });

      expect(slackCalls).toHaveLength(1);
      const all = rendered(slackCalls[0]!.body);
      // AP-Analytics' channel for a link tagged utm_medium=email (classifySource): the line
      // and the dashboard name it alike, and the tags below still say it was a referral.
      expect(all).toContain("Email — referral / email / survey_invite");
      // utm values travel literally: Slack has no backslash escape, so the old
      // "survey\_invite" put a visible backslash in front of the whole team.
      expect(all).toContain("referral / email / survey_invite");
      expect(all).not.toContain("survey\\_invite");
      // The paywall arm is no longer listed: that experiment concluded, so
      // presenting it as one the buyer "was in" was wrong. It is still stored
      // in the experiment registry.
      expect(all).not.toContain("Forced paywall");
      expect(all).not.toContain("Paywall style");
      // The landing row is the survey's own stamp. This survey carried none, so the
      // Stripe session's "white" (what checkout writes without a cookie) is not shown
      // as the version the buyer saw.
      expect(all).toContain("*Landing page design*\nNot recorded");
      expect(all).not.toContain("Landing Page V2");
      // utm_content (base64 referrer email) must never reach Slack — in the
      // fallback text OR in any block.
      expect(all).not.toContain("cmVmZXJyZXJAZXhhbXBsZS5jb20=");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    it("includes organic source, and never the removed paywall arm, in the Slack ping", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({
        utmTracker: JSON.stringify({ utm_source: "google", utm_medium: "organic" }),
      });

      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_organic_control",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: {
                plan: "full_report",
                archetype: "Spark Seeker",
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
            },
          },
        } as never,
        stripe: buildStripe("full_report", "Spark Seeker", "pi_test_slack_001", "control") as never,
      });

      expect(slackCalls).toHaveLength(1);
      const all = rendered(slackCalls[0]!.body);
      expect(all).toContain("Organic");
      expect(all).not.toContain("Dismissible paywall");
      /**
       * The Stripe session says "control" here, but the buyer's survey carried no
       * arm, and the survey's stamp is the only source the purchase message reads:
       * the session's copy defaults to "white" without a cookie, so it cannot tell
       * an arm from none. Round 3 is live, so the row is there, saying so.
       */
      expect(all).not.toContain("Dark landing page (before V1)");
      expect(all).toContain("*Landing page design*\nNot recorded");
      expect(all).not.toContain("Landing Page V1 (First Design)");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    it("omits archetype suffix on all_reports purchase", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks();

      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_all_reports",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: {
                plan: "all_reports",
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
            },
          },
        } as never,
        stripe: buildStripe("all_reports") as never,
      });

      expect(slackCalls).toHaveLength(1);
      const all = rendered(slackCalls[0]!.body);
      expect(all).toContain("All 14 Archetype Reports");
      // all_reports unlocks every archetype, so naming one would mislead.
      expect(all).not.toContain("Relational Nurturer");

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    it("skips the Slack ping when SLACK_PAYMENTS_WEBHOOK_URL is unset", async () => {
      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
      const slackCalls = setupHappyPathMocks();

      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_no_env",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: {
                plan: "full_report",
                archetype: "Spark Seeker",
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
            },
          },
        } as never,
        stripe: buildStripe("full_report", "Spark Seeker") as never,
      });

      expect(slackCalls).toHaveLength(0);
    });

    /**
     * #payments announced "EUR 0.00" with no test tag, while the ops lines about
     * the same payment already said "[internal]". The tag follows the payment's
     * own `is_test` verdict: the address that paid.
     */
    describe("whose money it was", () => {
      const purchaseBy = async (buyer: string, amountTotal: number) => {
        process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
        delete process.env.ADMIN_TEST_EMAIL_REGEX;
        __resetStaffEmailRegexForTests();
        const slackCalls = setupHappyPathMocks({ primary: "Spark Seeker" });
        await processStripeWebhookEvent({
          event: {
            id: `evt_slack_whose_${amountTotal}`,
            type: "checkout.session.completed",
            data: {
              object: {
                id: "cs_test_slack_001",
                metadata: { plan: "full_report", reportToken: "rpt_ABCDEFGHIJKLMNOPQRST" },
              },
            },
          } as never,
          stripe: buildStripe("full_report", "Spark Seeker", null, undefined, {
            amount_total: amountTotal,
            customer_details: { email: buyer },
            payment_status: amountTotal === 0 ? "no_payment_required" : "paid",
          }) as never,
        });
        delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
        expect(slackCalls).toHaveLength(1);
        return JSON.parse(slackCalls[0]!.body) as {
          text: string;
          blocks: Array<{ type: string; text?: { text?: string } }>;
        };
      };

      // Since Marcus's journey line (9 Dec 2026) every payment at the price page is a green
      // "Paywall paid", its kind named: a staff purchase reads "(test)", under the [internal] tag.
      it("marks a staff €0 purchase as internal, and its payment as a test", async () => {
        const body = await purchaseBy("qa@loveiq.org", 0);
        expect(body.blocks.find((b) => b.type === "header")?.text?.text).toBe(
          ":test_tube: [internal] 💳 EUR 0.00 — Only Your Highest Archetype"
        );
        expect(body.text).toMatch(
          /^:test_tube: \[internal\] :credit_card: Purchase #70 — EUR 0\.00/
        );
        expect(rendered(JSON.stringify(body))).toContain(
          ":large_green_circle: Paywall paid €0 (test)"
        );
      });

      it("leaves a customer's sale untagged and green", async () => {
        const all = rendered(JSON.stringify(await purchaseBy("buyer@gmail.com", 1999)));
        expect(all).not.toContain("[internal]");
        expect(all).not.toContain("€0");
        expect(all).toContain(":large_green_circle: Paywall paid €19.99");
      });
    });

    it("skips the Slack ping on re-delivery (existing payment row)", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({ existingPayment: true });

      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_redelivery",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: {
                plan: "full_report",
                archetype: "Spark Seeker",
                reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
              },
            },
          },
        } as never,
        stripe: buildStripe("full_report", "Spark Seeker") as never,
      });

      expect(slackCalls).toHaveLength(0);

      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
    });

    /**
     * The return page's fallback and the Stripe webhook both fulfil a checkout the
     * webhook has not reached yet, and Stripe re-delivers. Slack, GA4 and PostHog went
     * out once; the buyer's email went out on every pass.
     */
    it("names a single report bought for another archetype in #payments", async () => {
      process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
      const slackCalls = setupHappyPathMocks({ primary: "Relational Nurturer" });
      await processStripeWebhookEvent({
        event: {
          id: "evt_slack_other_archetype",
          type: "checkout.session.completed",
          data: {
            object: {
              id: "cs_test_slack_001",
              metadata: { plan: "full_report", archetype: "Spark Seeker" },
            },
          },
        } as never,
        stripe: buildStripe("full_report", "Spark Seeker") as never,
      });
      delete process.env.SLACK_PAYMENTS_WEBHOOK_URL;
      const all = rendered(slackCalls[0]!.body);
      expect(all).toContain("Only the Spark Seeker Report");
      expect(all).not.toContain("Only Your Highest Archetype");
    });

    it("sends the buyer's confirmation email once when the same purchase is processed twice", async () => {
      process.env.SES_ACCESS_KEY_ID = "test";
      process.env.SES_SECRET_ACCESS_KEY = "test";
      mockResendSend.mockResolvedValue({ data: { id: "email_test_1" }, error: null });
      const processSession = (eventId: string) =>
        processStripeWebhookEvent({
          event: {
            id: eventId,
            type: "checkout.session.completed",
            data: {
              object: {
                id: "cs_test_slack_001",
                metadata: { plan: "full_report", reportToken: "rpt_ABCDEFGHIJKLMNOPQRST" },
              },
            },
          } as never,
          stripe: buildStripe("full_report", "Spark Seeker") as never,
        });

      setupHappyPathMocks();
      await processSession("cs_status_poll_cs_test_slack_001");
      expect(mockResendSend).toHaveBeenCalledTimes(1);
      expect(mockResendSend.mock.calls[0]![0]).toMatchObject({ to: "eman@loveiq.org" });

      // The webhook arrives after the fallback wrote the payment row.
      setupHappyPathMocks({ existingPayment: true });
      await processSession("evt_email_after_fallback");
      expect(mockResendSend).toHaveBeenCalledTimes(1);

      delete process.env.SES_SECRET_ACCESS_KEY;
    });

    it.each([
      ["the reader's own archetype", "Spark Seeker", true],
      ["another archetype's report", "Relational Nurturer", false],
    ] as const)(
      "with C1's switch on, a full report bought for %s gets %s",
      async (_case, primary, redesigned) => {
        mockSwitchOn.mockImplementation(async (key: string) => key === "c1");
        process.env.SES_ACCESS_KEY_ID = "test";
        process.env.SES_SECRET_ACCESS_KEY = "test";
        mockResendSend.mockResolvedValue({ data: { id: "email_test_c1" }, error: null });
        try {
          setupHappyPathMocks({ primary });
          await processStripeWebhookEvent({
            event: {
              id: `evt_c1_${primary}`,
              type: "checkout.session.completed",
              data: {
                object: {
                  id: "cs_test_slack_001",
                  metadata: {
                    plan: "full_report",
                    archetype: "Spark Seeker",
                    reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
                  },
                },
              },
            } as never,
            stripe: buildStripe("full_report", "Spark Seeker") as never,
          });
          const sent = mockResendSend.mock.calls[0]![0] as {
            subject: string;
            html: string;
            tags: Array<{ name: string; value: string }>;
          };
          if (redesigned) {
            expect(sent.subject).toMatch(/your full report is open\. Here’s where to start$/);
            expect(sent.html).toContain("share=1");
            expect(sent.tags.slice(0, 2)).toEqual([
              { name: "template", value: "full_unlocked" },
              { name: "stage", value: "full_unlocked" },
            ]);
            expect(sent.tags[2]?.name).toBe("sub");
          } else {
            // Bought from another archetype's tile: today's email (it names that archetype).
            expect(sent.subject).not.toMatch(/Here’s where to start/);
            expect(sent.html).not.toContain("share=1");
            expect(sent.tags.map((t) => t.name)).toEqual([
              "template",
              "exp",
              "arm",
              "stage",
              "sub",
            ]);
            expect(sent.tags[0]).toEqual({ name: "template", value: "receipt_full_report" });
            expect(sent.tags.slice(3)).toEqual([
              { name: "stage", value: "receipt_full_report" },
              { name: "sub", value: "70" },
            ]);
          }
        } finally {
          mockSwitchOn.mockImplementation(async () => false);
          delete process.env.SES_SECRET_ACCESS_KEY;
        }
      }
    );

    it("records a €0 checkout once when the return page and the webhook both process it", async () => {
      process.env.SES_ACCESS_KEY_ID = "test";
      process.env.SES_SECRET_ACCESS_KEY = "test";
      mockResendSend.mockResolvedValue({ data: { id: "email_test_1" }, error: null });
      // A 100%-off code or a fully credited All 14: no PaymentIntent, no charge.
      const stripe = buildStripe("full_report", "Spark Seeker", null, undefined, {
        amount_total: 0,
        payment_status: "no_payment_required",
        total_details: { amount_discount: 1999 },
      });
      const processSession = (eventId: string) =>
        processStripeWebhookEvent({
          event: {
            id: eventId,
            type: "checkout.session.completed",
            data: {
              object: {
                id: "cs_test_slack_001",
                metadata: { plan: "full_report", reportToken: "rpt_ABCDEFGHIJKLMNOPQRST" },
              },
            },
          } as never,
          stripe: stripe as never,
        });
      const paymentInserts = () =>
        mockFetchWithTimeout.mock.calls.filter(
          ([url, options]) =>
            String(url).endsWith("/rest/v1/payment") &&
            (options as { method?: string } | undefined)?.method === "POST"
        ).length;

      setupHappyPathMocks();
      await processSession("cs_status_poll_cs_test_slack_001");
      expect(paymentInserts()).toBe(1);

      // The webhook arrives after the return page's fallback wrote the row.
      setupHappyPathMocks({ existingPayment: true });
      await processSession("evt_zero_after_fallback");
      expect(paymentInserts()).toBe(1);
      expect(mockResendSend).toHaveBeenCalledTimes(1);

      delete process.env.SES_SECRET_ACCESS_KEY;
    });
  });
});

describe("classifyTraffic", () => {
  it("returns Direct when the tracker is null/empty/whitespace", () => {
    for (const input of [null, "", "   "]) {
      expect(classifyTraffic(input)).toEqual({
        bucket: "Direct",
        source: null,
        medium: null,
        campaign: null,
        isGoogleAds: false,
        keyword: null,
        matchType: null,
        network: null,
        channel: "direct",
        referrerHost: null,
      });
    }
  });

  it("returns Direct when JSON has no utm_source/medium/campaign", () => {
    expect(classifyTraffic(JSON.stringify({ utm_term: "x" })).bucket).toBe("Direct");
  });

  it("classifies referral (case-insensitive) regardless of campaign", () => {
    expect(classifyTraffic(JSON.stringify({ utm_source: "referral" })).bucket).toBe("Referral");
    expect(classifyTraffic(JSON.stringify({ utm_source: "REFERRAL" })).bucket).toBe("Referral");
    expect(
      classifyTraffic(JSON.stringify({ utm_source: "Referral", utm_campaign: "x" })).bucket
    ).toBe("Referral");
  });

  it("classifies Paid when a campaign is present or medium is a paid medium", () => {
    expect(
      classifyTraffic(JSON.stringify({ utm_source: "google", utm_campaign: "spring" })).bucket
    ).toBe("Paid");
    expect(classifyTraffic(JSON.stringify({ utm_source: "meta", utm_medium: "CPC" })).bucket).toBe(
      "Paid"
    );
  });

  it("classifies Organic when a source exists with no paid/referral signal", () => {
    expect(
      classifyTraffic(JSON.stringify({ utm_source: "google", utm_medium: "organic" })).bucket
    ).toBe("Organic");
  });

  it("falls back to the raw string as source on malformed JSON", () => {
    const result = classifyTraffic("not-json");
    expect(result.source).toBe("not-json");
    expect(result.bucket).toBe("Organic");
  });

  it("ignores non-string utm values without throwing", () => {
    const result = classifyTraffic(JSON.stringify({ utm_source: 123, utm_campaign: true }));
    expect(result).toEqual({
      bucket: "Direct",
      source: null,
      medium: null,
      campaign: null,
      // Google Ads is asserted from the auto-tagging click id, never inferred
      // from utm_source — any link can set that to "google".
      isGoogleAds: false,
      keyword: null,
      matchType: null,
      network: null,
      channel: "direct",
      referrerHost: null,
    });
  });

  it("treats a JSON array as having no utm fields (Direct, no crash)", () => {
    expect(classifyTraffic(JSON.stringify(["referral", "email"]))).toEqual({
      bucket: "Direct",
      source: null,
      medium: null,
      campaign: null,
      isGoogleAds: false,
      keyword: null,
      matchType: null,
      network: null,
      channel: "direct",
      referrerHost: null,
    });
  });

  it("asserts Google Ads from the click id, never from utm_source", () => {
    // Measured over 30 days: 287 of 335 submissions carried a click id and only
    // 2 carried a campaign, because auto-tagging appends ONLY the click id. So
    // the click id is the proof, and utm_source="google" is not.
    for (const key of ["gclid", "gbraid", "wbraid"]) {
      expect(classifyTraffic(JSON.stringify({ [key]: "abc123" })).isGoogleAds).toBe(true);
    }
    // Anyone can write this on a link; it must not claim a paid Google click.
    expect(classifyTraffic(JSON.stringify({ utm_source: "google" })).isGoogleAds).toBe(false);
    // An empty click id is not a click.
    expect(classifyTraffic(JSON.stringify({ gclid: "   " })).isGoogleAds).toBe(false);
  });

  it("carries ValueTrack detail through when the tracking template supplies it", () => {
    const t = classifyTraffic(
      JSON.stringify({
        gclid: "abc",
        utm_campaign: "brand-eu",
        utm_term: "love language test",
        matchtype: "e",
        network: "g",
      })
    );
    expect(t).toMatchObject({
      isGoogleAds: true,
      campaign: "brand-eu",
      keyword: "love language test",
      matchType: "e",
      network: "g",
    });
  });

  it("caps each utm value length so the Slack message can't overflow", () => {
    const long = "x".repeat(5000);
    const result = classifyTraffic(JSON.stringify({ utm_source: long, utm_campaign: long }));
    expect(result.source!.length).toBeLessThanOrEqual(100);
    expect(result.campaign!.length).toBeLessThanOrEqual(100);
    // A campaign is present → Paid.
    expect(result.bucket).toBe("Paid");
  });

  it("caps the raw-string fallback on malformed JSON", () => {
    const result = classifyTraffic("y".repeat(5000));
    expect(result.source!.length).toBeLessThanOrEqual(100);
  });

  it("never surfaces utm_content (it can hold the referrer email)", () => {
    const result = classifyTraffic(
      JSON.stringify({ utm_source: "referral", utm_content: "secret@example.com" })
    );
    expect(Object.values(result)).not.toContain("secret@example.com");
  });
});
