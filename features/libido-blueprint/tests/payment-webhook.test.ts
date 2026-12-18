/**
 * The webhook's Libido Blueprint branch (features/checkout/server/fulfillment.ts): a session whose
 * metadata.journey is "libido_blueprint" settles on its own payment row and never reaches the
 * report's, pay to start's or the guide's path; its refunds and disputes are found after theirs; and
 * the other journeys never reach it.
 */
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
const mockNotifySlack = vi.fn();
vi.mock("@shared/observability/slack", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/observability/slack")>();
  return { ...actual, notifySlack: (...args: unknown[]) => mockNotifySlack(...args) };
});
vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: vi.fn(),
  resolveSubmissionAccessContext: vi.fn(),
  revokeArchetypeTiers: vi.fn(() => ({})),
  unlockAllArchetypesForPersonalReport: vi.fn(),
  upsertArchetypeTierForPersonalReport: vi.fn(),
}));
vi.mock("@features/attribution/server/journey-message", () => ({
  refreshJourneyMessage: vi.fn(),
}));
vi.mock("@features/analytics/server/ga4", () => ({ sendGa4PurchaseEvent: vi.fn() }));
vi.mock("@features/analytics/server/posthog", () => ({ sendPosthogPurchaseEvent: vi.fn() }));
vi.mock("resend", () => ({ Resend: class {} }));
vi.mock("@features/pay-to-start/server/confirm", () => ({ confirmPayToStartSession: vi.fn() }));
vi.mock("@features/pay-to-start/server/entitlement", () => ({
  findEntitlementByPaymentIntent: vi.fn(),
  restoreDisputedEntitlement: vi.fn(),
  setEntitlementPaymentId: vi.fn(),
  voidEntitlementByPaymentIntent: vi.fn(),
}));
vi.mock("@features/guide-purchase/server/confirm", () => ({ confirmGuideSession: vi.fn() }));
vi.mock("@features/guide-purchase/server/purchase", () => ({
  findPurchaseByPaymentIntent: vi.fn(),
  restorePurchaseByPaymentIntent: vi.fn(),
  voidPurchaseByPaymentIntent: vi.fn(),
}));
vi.mock("@features/libido-blueprint/server/confirm", () => ({
  confirmLibidoSession: vi.fn(),
  syncLibidoDispute: vi.fn(),
  syncLibidoRefund: vi.fn(),
}));

import { processStripeWebhookEvent } from "@features/checkout/server/fulfillment";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import { findPurchaseByPaymentIntent } from "@features/guide-purchase/server/purchase";
import {
  confirmLibidoSession,
  syncLibidoDispute,
  syncLibidoRefund,
} from "@features/libido-blueprint/server/confirm";
import type { LibidoPayment } from "@features/libido-blueprint/server/payment";
import { confirmPayToStartSession } from "@features/pay-to-start/server/confirm";
import { findEntitlementByPaymentIntent } from "@features/pay-to-start/server/entitlement";
import { resolveSubmissionAccessContext } from "@features/report/server/personalReport";

const PAYMENT: LibidoPayment = {
  id: "0b7c3f8e-2d4a-4c1e-9f3b-5a6d7e8f9a0b",
  response_id: "5f0e2b1c-3a4d-4e5f-8a9b-0c1d2e3f4a5b",
  created_at: "2026-12-18T10:00:00.000Z",
  stripe_session_id: "cs_test_libido",
  stripe_payment_intent_id: "pi_test_l",
  amount_cents: 699,
  amount_paid_cents: 699,
  currency: "eur",
  price_option: "fair",
  status: "paid",
  is_test: false,
  paid_at: "2026-12-18T10:05:00.000Z",
};

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

interface Captured {
  webhookRecord: Record<string, unknown> | null;
  paymentPost: Record<string, unknown> | null;
}

function routeSupabase(): Captured {
  const captured: Captured = { webhookRecord: null, paymentPost: null };
  mockFetchWithTimeout.mockImplementation(
    async (url: string, options: { body?: string; method?: string } = {}) => {
      const method = options.method ?? "GET";
      if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) return json([]);
      if (method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
        captured.webhookRecord = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
        return json([{ id: 1 }]);
      }
      if (method === "POST" && url.endsWith("/rest/v1/payment")) {
        captured.paymentPost = JSON.parse(options.body ?? "{}") as Record<string, unknown>;
        return json([{ id: 41 }]);
      }
      // No report payment matches a Libido Blueprint charge.
      return json([]);
    }
  );
  return captured;
}

function checkoutEvent(type: Stripe.Event.Type, journey: string): Stripe.Event {
  return {
    id: `evt_${type}_${journey}`,
    type,
    data: {
      object: { id: `cs_test_${journey}`, object: "checkout.session", metadata: { journey } },
    },
  } as unknown as Stripe.Event;
}

const refundEvent = {
  id: "evt_refund_libido",
  type: "charge.refunded",
  data: {
    object: {
      id: "ch_test_l",
      object: "charge",
      amount: 699,
      amount_captured: 699,
      amount_refunded: 699,
      currency: "eur",
      payment_intent: "pi_test_l",
    },
  },
} as unknown as Stripe.Event;

const disputeEvent = {
  id: "evt_dispute_libido",
  type: "charge.dispute.created",
  data: {
    object: {
      id: "dp_l",
      object: "dispute",
      amount: 699,
      currency: "eur",
      charge: "ch_test_l",
      payment_intent: "pi_test_l",
      reason: "fraudulent",
      status: "needs_response",
    },
  },
} as unknown as Stripe.Event;

const stripe = {} as Stripe;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  mockNotifySlack.mockResolvedValue(undefined);
  vi.mocked(findEntitlementByPaymentIntent).mockResolvedValue(null);
  vi.mocked(findPurchaseByPaymentIntent).mockResolvedValue(null);
  vi.mocked(confirmLibidoSession).mockResolvedValue({
    state: "paid",
    payment: PAYMENT,
    session: null,
    firstFlip: true,
  });
  vi.mocked(syncLibidoRefund).mockResolvedValue(true);
  vi.mocked(syncLibidoDispute).mockResolvedValue(true);
});

describe("a Libido Blueprint checkout session", () => {
  it("settles on its payment row, never on the report's, pay to start's or the guide's path", async () => {
    const captured = routeSupabase();
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.completed", "libido_blueprint"),
      stripe,
    });
    expect(confirmLibidoSession).toHaveBeenCalledWith({
      sessionId: "cs_test_libido_blueprint",
      source: "webhook",
      stripe,
    });
    expect(confirmGuideSession).not.toHaveBeenCalled();
    expect(confirmPayToStartSession).not.toHaveBeenCalled();
    expect(resolveSubmissionAccessContext).not.toHaveBeenCalled();
    expect(captured.paymentPost).toBeNull();
    expect(captured.webhookRecord).toMatchObject({
      processed: true,
      processing_error: null,
      stripe_payment_intent_id: "pi_test_l",
    });
  });

  it("settles an expired session the same way", async () => {
    const captured = routeSupabase();
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "expired",
      payment: { ...PAYMENT, status: "expired", stripe_payment_intent_id: null },
      session: null,
      firstFlip: false,
    });
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.expired", "libido_blueprint"),
      stripe,
    });
    expect(confirmLibidoSession).toHaveBeenCalledTimes(1);
    expect(captured.webhookRecord).toMatchObject({ processed: true, processing_error: null });
  });

  it("lets a failed settle reach Stripe as an error, so Stripe sends the event again", async () => {
    const captured = routeSupabase();
    vi.mocked(confirmLibidoSession).mockRejectedValue(new Error("libido_payment_lookup_failed"));
    await expect(
      processStripeWebhookEvent({
        event: checkoutEvent("checkout.session.completed", "libido_blueprint"),
        stripe,
      })
    ).rejects.toThrow("libido_payment_lookup_failed");
    expect(captured.webhookRecord).toMatchObject({ processed: false });
  });

  it("tells #ops when a delayed payment failed", async () => {
    routeSupabase();
    vi.mocked(confirmLibidoSession).mockResolvedValue({
      state: "failed",
      payment: { ...PAYMENT, status: "failed" },
      session: null,
      firstFlip: false,
    });
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.async_payment_failed", "libido_blueprint"),
      stripe,
    });
    const alert = mockNotifySlack.mock.calls.find(
      ([input]) => input.kind === "libido_blueprint_async_payment_failed"
    );
    expect(alert?.[0].text).toContain("stays locked");
  });

  it("is never reached by the other journeys' sessions", async () => {
    routeSupabase();
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "paid",
      purchase: null,
      session: null,
      firstFlip: false,
    });
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.completed", "guide"),
      stripe,
    });
    expect(confirmGuideSession).toHaveBeenCalledTimes(1);
    expect(confirmLibidoSession).not.toHaveBeenCalled();
  });
});

describe("a Libido Blueprint refund or dispute", () => {
  it("is tried after pay to start's and the guide's, and recorded as processed", async () => {
    const captured = routeSupabase();
    await processStripeWebhookEvent({ event: refundEvent, stripe });
    expect(findEntitlementByPaymentIntent).toHaveBeenCalled();
    expect(findPurchaseByPaymentIntent).toHaveBeenCalledWith("pi_test_l");
    expect(syncLibidoRefund).toHaveBeenCalledWith(refundEvent.data.object);
    expect(captured.webhookRecord).toMatchObject({
      processed: true,
      processing_error: null,
      stripe_payment_intent_id: "pi_test_l",
    });
  });

  it("goes to its dispute handler with the intent, and is recorded", async () => {
    const captured = routeSupabase();
    await processStripeWebhookEvent({ event: disputeEvent, stripe });
    expect(syncLibidoDispute).toHaveBeenCalledWith({
      dispute: disputeEvent.data.object,
      outcome: "opened",
      paymentIntentId: "pi_test_l",
    });
    expect(captured.webhookRecord).toMatchObject({ processed: true, processing_error: null });
  });

  it("leaves a charge that is nobody's unprocessed, as before", async () => {
    vi.mocked(syncLibidoRefund).mockResolvedValue(false);
    const captured = routeSupabase();
    await processStripeWebhookEvent({ event: refundEvent, stripe });
    expect(captured.webhookRecord).toMatchObject({
      processed: false,
      processing_error: "payment_not_found_for_refund",
    });
  });

  it("lets a failed relock reach Stripe as an error", async () => {
    routeSupabase();
    vi.mocked(syncLibidoRefund).mockRejectedValue(new Error("relock failed"));
    await expect(processStripeWebhookEvent({ event: refundEvent, stripe })).rejects.toThrow(
      "relock failed"
    );
  });
});
