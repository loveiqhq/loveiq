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

import { processStripeWebhookEvent } from "@features/checkout/server/fulfillment";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import {
  findPurchaseByPaymentIntent,
  restorePurchaseByPaymentIntent,
  voidPurchaseByPaymentIntent,
  type GuidePurchase,
} from "@features/guide-purchase/server/purchase";
import { confirmPayToStartSession } from "@features/pay-to-start/server/confirm";
import {
  findEntitlementByPaymentIntent,
  voidEntitlementByPaymentIntent,
} from "@features/pay-to-start/server/entitlement";
import { resolveSubmissionAccessContext } from "@features/report/server/personalReport";

function purchase(overrides: Partial<GuidePurchase> = {}): GuidePurchase {
  return {
    id: 9,
    token: `gde_${"d".repeat(32)}`,
    guide: "body_confidence",
    status: "paid",
    stripe_session_id: "cs_test_guide",
    stripe_payment_intent_id: "pi_test_g",
    amount_cents: 399,
    list_price_cents: 399,
    currency: "EUR",
    customer_email: "buyer@example.com",
    is_test: false,
    utm_tracker: null,
    paid_at: "2026-12-04T18:05:00.000Z",
    created_at: "2026-12-04T18:00:00.000Z",
    ...overrides,
  };
}

function json(body: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
}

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
      // No report payment matches a guide's charge.
      return json([]);
    }
  );
  return captured;
}

function checkoutEvent(type: Stripe.Event.Type, metadata: Record<string, string>): Stripe.Event {
  return {
    id: `evt_${type}`,
    type,
    data: { object: { id: "cs_test_guide", object: "checkout.session", metadata } },
  } as unknown as Stripe.Event;
}

function refundEvent(amountRefunded: number): Stripe.Event {
  return {
    id: "evt_refund_guide",
    type: "charge.refunded",
    data: {
      object: {
        id: "ch_test_g",
        object: "charge",
        amount: 399,
        amount_captured: 399,
        amount_refunded: amountRefunded,
        currency: "eur",
        payment_intent: "pi_test_g",
      },
    },
  } as unknown as Stripe.Event;
}

function disputeEvent(type: "charge.dispute.created" | "charge.dispute.closed", status: string) {
  return {
    id: `evt_${type}_${status}`,
    type,
    data: {
      object: {
        id: "dp_g",
        object: "dispute",
        amount: 399,
        currency: "eur",
        charge: "ch_test_g",
        payment_intent: "pi_test_g",
        reason: "fraudulent",
        status,
      },
    },
  } as unknown as Stripe.Event;
}

const stripe = {} as Stripe;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  delete process.env.STRIPE_SECRET_KEY;
  mockNotifySlack.mockResolvedValue(undefined);
  vi.mocked(findEntitlementByPaymentIntent).mockResolvedValue(null);
  vi.mocked(findPurchaseByPaymentIntent).mockResolvedValue(purchase());
  vi.mocked(voidPurchaseByPaymentIntent).mockResolvedValue([purchase({ status: "refunded" })]);
  vi.mocked(restorePurchaseByPaymentIntent).mockResolvedValue([purchase()]);
});

describe("a guide's checkout session", () => {
  it("settles on its purchase, never the report's path nor pay to start's", async () => {
    const captured = routeSupabase();
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "paid",
      purchase: purchase(),
      session: null,
      firstFlip: true,
    });
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.completed", { journey: "guide" }),
      stripe,
    });
    expect(confirmGuideSession).toHaveBeenCalledWith({
      sessionId: "cs_test_guide",
      source: "webhook",
      stripe,
    });
    expect(confirmPayToStartSession).not.toHaveBeenCalled();
    expect(resolveSubmissionAccessContext).not.toHaveBeenCalled();
    expect(captured.paymentPost).toBeNull();
    expect(captured.webhookRecord).toMatchObject({ processed: true, processing_error: null });
  });

  it("settles an expired session on its purchase too, and records it as processed", async () => {
    const captured = routeSupabase();
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "expired",
      purchase: purchase({ status: "expired", stripe_payment_intent_id: null }),
      session: null,
      firstFlip: false,
    });
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.expired", { journey: "guide" }),
      stripe,
    });
    expect(confirmGuideSession).toHaveBeenCalledWith({
      sessionId: "cs_test_guide",
      source: "webhook",
      stripe,
    });
    expect(captured.webhookRecord).toMatchObject({ processed: true, processing_error: null });
  });

  it("lets a failed settle reach Stripe as an error, so Stripe sends the event again", async () => {
    const captured = routeSupabase();
    vi.mocked(confirmGuideSession).mockRejectedValue(new Error("guide_purchase_lookup_failed"));
    await expect(
      processStripeWebhookEvent({
        event: checkoutEvent("checkout.session.completed", { journey: "guide" }),
        stripe,
      })
    ).rejects.toThrow("guide_purchase_lookup_failed");
    expect(captured.webhookRecord).toMatchObject({ processed: false });
  });

  it("tells #ops when a delayed payment failed", async () => {
    routeSupabase();
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "failed",
      purchase: purchase({ status: "pending" }),
      session: null,
      firstFlip: false,
    });
    await processStripeWebhookEvent({
      event: checkoutEvent("checkout.session.async_payment_failed", { journey: "guide" }),
      stripe,
    });
    const alert = mockNotifySlack.mock.calls.find(
      ([input]) => input.kind === "guide_async_payment_failed"
    );
    expect(alert?.[0].text).toContain("purchase #9");
  });
});

describe("a guide's refunds and disputes", () => {
  it("locks the guide again on a full refund, and records the event", async () => {
    const captured = routeSupabase();
    await processStripeWebhookEvent({ event: refundEvent(399), stripe });
    expect(voidEntitlementByPaymentIntent).not.toHaveBeenCalled();
    expect(voidPurchaseByPaymentIntent).toHaveBeenCalledWith("pi_test_g");
    expect(captured.webhookRecord).toMatchObject({ processed: true, processing_error: null });
    const line = mockNotifySlack.mock.calls.find(([input]) => input.kind === "guide_refund");
    expect(line?.[0].text).toContain("purchase #9");
  });

  it("keeps the guide open on a partial refund", async () => {
    const captured = routeSupabase();
    await processStripeWebhookEvent({ event: refundEvent(100), stripe });
    expect(voidPurchaseByPaymentIntent).not.toHaveBeenCalled();
    expect(captured.webhookRecord).toMatchObject({ processed: true });
  });

  it("locks it on an opened dispute, opens it again when won, and not when lost", async () => {
    routeSupabase();
    await processStripeWebhookEvent({
      event: disputeEvent("charge.dispute.created", "needs_response"),
      stripe,
    });
    expect(voidPurchaseByPaymentIntent).toHaveBeenCalledWith("pi_test_g");
    await processStripeWebhookEvent({
      event: disputeEvent("charge.dispute.closed", "won"),
      stripe,
    });
    expect(restorePurchaseByPaymentIntent).toHaveBeenCalledWith("pi_test_g");
    vi.mocked(restorePurchaseByPaymentIntent).mockClear();
    await processStripeWebhookEvent({
      event: disputeEvent("charge.dispute.closed", "lost"),
      stripe,
    });
    expect(restorePurchaseByPaymentIntent).not.toHaveBeenCalled();
  });

  it("names the guide that was bought in every alert", async () => {
    routeSupabase();
    const bought = purchase({ guide: "novelty_play" });
    vi.mocked(findPurchaseByPaymentIntent).mockResolvedValue(bought);
    vi.mocked(confirmGuideSession).mockResolvedValue({
      state: "failed",
      purchase: bought,
      session: null,
      firstFlip: false,
    });
    for (const event of [
      checkoutEvent("checkout.session.async_payment_failed", { journey: "guide" }),
      refundEvent(399),
      disputeEvent("charge.dispute.created", "needs_response"),
      disputeEvent("charge.dispute.closed", "won"),
    ]) {
      mockNotifySlack.mockClear();
      await processStripeWebhookEvent({ event, stripe });
      const texts = mockNotifySlack.mock.calls.map(([input]) => input.text).join("\n");
      expect(texts).toContain("Novelty and Play guide");
      expect(texts).not.toMatch(/body confidence/i);
    }
  });

  it("leaves a refund that is neither a report's, pay to start's nor a guide's unprocessed", async () => {
    vi.mocked(findPurchaseByPaymentIntent).mockResolvedValue(null);
    const captured = routeSupabase();
    await processStripeWebhookEvent({ event: refundEvent(399), stripe });
    expect(voidPurchaseByPaymentIntent).not.toHaveBeenCalled();
    expect(captured.webhookRecord).toMatchObject({
      processed: false,
      processing_error: "payment_not_found_for_refund",
    });
  });
});
