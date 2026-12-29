import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockNotifySlack = vi.fn();
vi.mock("@shared/observability/slack", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@shared/observability/slack")>();
  return { ...actual, notifySlack: (...args: unknown[]) => mockNotifySlack(...args) };
});

vi.mock("@features/analytics/server/ga4", () => ({ sendGa4PurchaseEvent: vi.fn() }));
vi.mock("@features/analytics/server/posthog", () => ({ sendPosthogPurchaseEvent: vi.fn() }));
vi.mock("@features/guide-purchase/server/emails/confirmation", () => ({
  sendGuideConfirmationEmail: vi.fn(),
}));
vi.mock("@features/guide-purchase/server/purchase", () => ({
  findPurchaseById: vi.fn(),
  findRecentPaidGuideDuplicate: vi.fn(),
  markPurchaseExpired: vi.fn(),
  markPurchasePaid: vi.fn(),
  markPurchaseRefundedUnconfirmed: vi.fn(),
  setPurchaseSession: vi.fn(),
}));

import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import { sendGuideConfirmationEmail } from "@features/guide-purchase/server/emails/confirmation";
import {
  findPurchaseById,
  findRecentPaidGuideDuplicate,
  markPurchaseExpired,
  markPurchasePaid,
  markPurchaseRefundedUnconfirmed,
  setPurchaseSession,
  type GuidePurchase,
} from "@features/guide-purchase/server/purchase";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";
import { flushAfterResponse } from "@shared/http/after-response";

const TOKEN = `gde_${"c".repeat(32)}`;
const CHARGE_CREATED = 1_796_400_000;

function row(overrides: Partial<GuidePurchase> = {}): GuidePurchase {
  return {
    id: 7,
    token: TOKEN,
    guide: "body_confidence",
    status: "pending",
    stripe_session_id: "cs_test_paid",
    stripe_payment_intent_id: null,
    amount_cents: null,
    list_price_cents: 399,
    currency: "EUR",
    customer_email: null,
    is_test: false,
    utm_tracker: '{"utm_source":"instagram","utm_campaign":"guide"}',
    paid_at: null,
    created_at: "2026-12-04T18:00:00.000Z",
    ...overrides,
  };
}

function checkoutSession(overrides: Record<string, unknown> = {}): Stripe.Checkout.Session {
  return {
    id: "cs_test_paid",
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    amount_total: 399,
    currency: "eur",
    customer_details: { email: " Buyer@Example.com " },
    discounts: [],
    total_details: { amount_discount: 0 },
    url: null,
    metadata: {
      journey: "guide",
      guide: "body_confidence",
      purchaseId: "7",
      origin: "https://staging.loveiq.org",
      gaClientId: "123.456",
      gaSessionId: "789",
      gaAnalyticsConsent: "1",
      posthogDistinctId: "anon-1",
    },
    payment_intent: {
      id: "pi_test_1",
      status: "succeeded",
      latest_charge: {
        id: "ch_test_1",
        created: CHARGE_CREATED,
        refunded: false,
        disputed: false,
        outcome: { risk_level: "normal", risk_score: 12 },
      },
    },
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

function stripeReturning(session: Stripe.Checkout.Session, intent?: unknown) {
  const retrieve = vi.fn().mockResolvedValue(session);
  const intentRetrieve = vi.fn().mockResolvedValue(intent ?? null);
  return {
    stripe: {
      checkout: { sessions: { retrieve } },
      paymentIntents: { retrieve: intentRetrieve },
    } as unknown as Stripe,
    retrieve,
    intentRetrieve,
  };
}

async function confirm(session: Stripe.Checkout.Session, intent?: unknown) {
  const { stripe } = stripeReturning(session, intent);
  const result = await confirmGuideSession({ sessionId: session.id, source: "webhook", stripe });
  await flushAfterResponse();
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockNotifySlack.mockResolvedValue(undefined);
  vi.mocked(findPurchaseById).mockResolvedValue(row());
  vi.mocked(markPurchasePaid).mockImplementation(async (input) =>
    row({
      status: "paid",
      amount_cents: input.amountCents,
      customer_email: input.customerEmail,
      is_test: input.isTest,
      paid_at: input.paidAt,
      stripe_payment_intent_id: input.paymentIntentId,
    })
  );
  vi.mocked(setPurchaseSession).mockResolvedValue(true);
  vi.mocked(sendGuideConfirmationEmail).mockResolvedValue(true);
  vi.mocked(findRecentPaidGuideDuplicate).mockResolvedValue(null);
  delete process.env.ADMIN_TEST_EMAIL_REGEX;
  __resetStaffEmailRegexForTests();
});

describe("confirmGuideSession", () => {
  it("leaves a session that is not the guide's alone", async () => {
    const result = await confirm(checkoutSession({ metadata: { journey: "pay_to_start" } }));
    expect(result.state).toBe("unknown");
    expect(findPurchaseById).not.toHaveBeenCalled();
  });

  it("flips a pending purchase to paid with what Stripe settled, once", async () => {
    const result = await confirm(checkoutSession());
    expect(result.state).toBe("paid");
    expect(result.firstFlip).toBe(true);
    expect(markPurchasePaid).toHaveBeenCalledWith({
      amountCents: 399,
      currency: "eur",
      customerEmail: "buyer@example.com",
      id: 7,
      isTest: false,
      paidAt: new Date(CHARGE_CREATED * 1000).toISOString(),
      paymentIntentId: "pi_test_1",
    });
  });

  it("names the guide that was bought, in Slack, the email and both purchase events", async () => {
    const novelty = row({ guide: "novelty_play" });
    vi.mocked(findPurchaseById).mockResolvedValue(novelty);
    vi.mocked(markPurchasePaid).mockResolvedValue({
      ...novelty,
      status: "paid",
      amount_cents: 399,
      customer_email: "buyer@example.com",
    });
    vi.mocked(findRecentPaidGuideDuplicate).mockResolvedValue(novelty);
    vi.mocked(sendGuideConfirmationEmail).mockResolvedValue(false);
    await confirm(checkoutSession());
    expect(sendGuideConfirmationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ guide: "novelty_play" })
    );
    const texts = mockNotifySlack.mock.calls.map(([input]) => input.text as string);
    // #payments, the email that didn't go, the second payment.
    expect(texts).toHaveLength(3);
    for (const text of texts) {
      expect(text).toContain("Novelty and Play guide");
      expect(text).not.toContain("Body confidence");
    }
    for (const event of [sendGa4PurchaseEvent, sendPosthogPurchaseEvent]) {
      expect(event).toHaveBeenCalledWith(
        expect.objectContaining({
          itemName: "Novelty and Play guide",
          params: expect.objectContaining({ journey: "guide", guide: "novelty_play" }),
        })
      );
    }
  });

  it("says in #payments when a guide was sold in the Libido Blueprint's report", async () => {
    vi.mocked(markPurchasePaid).mockResolvedValue(
      row({
        status: "paid",
        amount_cents: 399,
        utm_tracker: '{"utm_source":"instagram","place":"libido-report"}',
      })
    );
    await confirm(checkoutSession());
    const paid = mockNotifySlack.mock.calls.find(([input]) => input.kind === "guide_paid");
    expect(paid?.[0].text).toContain(
      "Organic (instagram), from the Libido Blueprint's report · purchase #7"
    );
    expect(sendGa4PurchaseEvent).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(sendGa4PurchaseEvent).mock.calls)).not.toContain("libido");
  });

  it("runs the first payment's effects: the email, #payments and both purchase events", async () => {
    await confirm(checkoutSession());
    expect(sendGuideConfirmationEmail).toHaveBeenCalledWith({
      guide: "body_confidence",
      amountText: "€3.99",
      email: "buyer@example.com",
      origin: "https://staging.loveiq.org",
      purchaseId: 7,
      token: TOKEN,
    });
    const paid = mockNotifySlack.mock.calls.find(([input]) => input.kind === "guide_paid");
    expect(paid?.[0].channel).toBe("payments");
    expect(paid?.[0].text).toContain("Body confidence guide");
    expect(paid?.[0].text).toContain("€3.99");
    expect(paid?.[0].text).not.toContain("buyer@example.com");
    expect(paid?.[0].text).toContain("purchase #7");
    expect(sendGa4PurchaseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        transactionId: "cs_test_paid",
        value: 3.99,
        currency: "EUR",
        itemName: "Body confidence guide",
        params: expect.objectContaining({ journey: "guide", guide: "body_confidence" }),
      })
    );
    expect(sendPosthogPurchaseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "buyer@example.com",
        anonDistinctId: "anon-1",
        transactionId: "cs_test_paid",
        value: 3.99,
        plan: "guide",
      })
    );
  });

  it("a sale from the company's site without a yes to analytics reaches neither tool", async () => {
    const { metadata } = checkoutSession();
    await confirm(checkoutSession({ metadata: { ...metadata, measured: "0" } }));
    expect(sendGa4PurchaseEvent).not.toHaveBeenCalled();
    expect(sendPosthogPurchaseEvent).not.toHaveBeenCalled();
    expect(sendGuideConfirmationEmail).toHaveBeenCalled();
    expect(mockNotifySlack.mock.calls.some(([input]) => input.kind === "guide_paid")).toBe(true);
  });

  it("tells #ops when the email did not go, since it is the way back in", async () => {
    vi.mocked(sendGuideConfirmationEmail).mockResolvedValue(false);
    await confirm(checkoutSession());
    const failed = mockNotifySlack.mock.calls.find(
      ([input]) => input.kind === "guide_confirmation_failed"
    );
    expect(failed?.[0].channel).toBe("ops");
    expect(failed?.[0].text).toContain("#7");
  });

  it("tells #ops when the same address paid for the guide twice within 48 hours", async () => {
    vi.mocked(findRecentPaidGuideDuplicate).mockResolvedValue(row({ id: 5, status: "paid" }));
    await confirm(checkoutSession());
    const asked = vi.mocked(findRecentPaidGuideDuplicate).mock.calls[0]?.[0];
    expect(asked).toMatchObject({
      customerEmail: "buyer@example.com",
      guide: "body_confidence",
      excludeId: 7,
    });
    expect(Math.abs(Date.now() - 48 * 60 * 60 * 1000 - asked!.since.getTime())).toBeLessThan(5_000);
    const alert = mockNotifySlack.mock.calls.find(
      ([input]) => input.kind === "guide_double_payment"
    );
    expect(alert?.[0].channel).toBe("ops");
    expect(alert?.[0].text).toContain("#5");
    expect(alert?.[0].text).toContain("#7");
    expect(alert?.[0].text).not.toContain("buyer@example.com");
  });

  it("says nothing of a first purchase, and looks for no twin without an email", async () => {
    await confirm(checkoutSession());
    expect(findRecentPaidGuideDuplicate).toHaveBeenCalledTimes(1);
    const twice = ([input]: Array<{ kind?: string }>) => input.kind === "guide_double_payment";
    expect(mockNotifySlack.mock.calls.some(twice)).toBe(false);
    vi.mocked(findRecentPaidGuideDuplicate).mockClear();
    await confirm(checkoutSession({ customer_details: { email: null } }));
    expect(findRecentPaidGuideDuplicate).not.toHaveBeenCalled();
  });

  it("runs nothing twice: a row another path already flipped reports paid", async () => {
    vi.mocked(findPurchaseById).mockResolvedValue(
      row({ status: "paid", stripe_payment_intent_id: "pi_test_1" })
    );
    const result = await confirm(checkoutSession());
    expect(result.state).toBe("paid");
    expect(result.firstFlip).toBe(false);
    expect(markPurchasePaid).not.toHaveBeenCalled();
    expect(sendGuideConfirmationEmail).not.toHaveBeenCalled();
  });

  it("reports what the row says when the flip lost a race", async () => {
    vi.mocked(markPurchasePaid).mockResolvedValue(null);
    vi.mocked(findPurchaseById)
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce(row({ status: "paid" }));
    const result = await confirm(checkoutSession());
    expect(result.state).toBe("paid");
    expect(result.firstFlip).toBe(false);
    expect(sendGuideConfirmationEmail).not.toHaveBeenCalled();
  });

  it("follows the money to a session the row did not point at", async () => {
    vi.mocked(findPurchaseById).mockResolvedValue(row({ stripe_session_id: "cs_test_older" }));
    await confirm(checkoutSession());
    expect(setPurchaseSession).toHaveBeenCalledWith({ id: 7, stripeSessionId: "cs_test_paid" });
  });

  it("says open for a checkout not finished, and changes nothing", async () => {
    const result = await confirm(
      checkoutSession({ status: "open", payment_status: "unpaid", payment_intent: null })
    );
    expect(result.state).toBe("open");
    expect(markPurchasePaid).not.toHaveBeenCalled();
  });

  it("expires a pending row whose session ran out", async () => {
    const result = await confirm(
      checkoutSession({ status: "expired", payment_status: "unpaid", payment_intent: null })
    );
    expect(result.state).toBe("expired");
    expect(markPurchaseExpired).toHaveBeenCalledWith({ id: 7, stripeSessionId: "cs_test_paid" });
  });

  it("waits on a payment still settling, and calls a given-up one failed", async () => {
    const unpaid = { status: "complete", payment_status: "unpaid", payment_intent: "pi_test_1" };
    const settling = await confirm(checkoutSession(unpaid), {
      id: "pi_test_1",
      status: "processing",
    });
    expect(settling.state).toBe("processing");
    const gaveUp = await confirm(checkoutSession(unpaid), {
      id: "pi_test_1",
      status: "requires_payment_method",
    });
    expect(gaveUp.state).toBe("failed");
    expect(markPurchasePaid).not.toHaveBeenCalled();
  });

  it("does not open the guide on a paid session whose payment has not succeeded", async () => {
    const result = await confirm(
      checkoutSession({ payment_intent: { id: "pi_test_1", status: "processing" } })
    );
    expect(result.state).toBe("processing");
    expect(markPurchasePaid).not.toHaveBeenCalled();
  });

  it("never opens the guide for money refunded or disputed before it was confirmed", async () => {
    const result = await confirm(
      checkoutSession({
        payment_intent: {
          id: "pi_test_1",
          status: "succeeded",
          latest_charge: { id: "ch_test_1", created: CHARGE_CREATED, refunded: true },
        },
      })
    );
    expect(result.state).toBe("refunded");
    expect(markPurchaseRefundedUnconfirmed).toHaveBeenCalledWith({
      id: 7,
      paymentIntentId: "pi_test_1",
    });
    expect(markPurchasePaid).not.toHaveBeenCalled();
  });

  it("reports a refunded purchase as refunded", async () => {
    vi.mocked(findPurchaseById).mockResolvedValue(row({ status: "refunded" }));
    expect((await confirm(checkoutSession())).state).toBe("refunded");
    expect(markPurchasePaid).not.toHaveBeenCalled();
  });

  it("marks a staff buyer as a test, in the row and in the #payments line", async () => {
    await confirm(checkoutSession({ customer_details: { email: "staff@loveiq.org" } }));
    expect(vi.mocked(markPurchasePaid).mock.calls[0]?.[0].isTest).toBe(true);
    const paid = mockNotifySlack.mock.calls.find(([input]) => input.kind === "guide_paid");
    expect(paid?.[0].text).toContain("[internal]");
  });

  it("alerts #ops for a paid session with no purchase behind it", async () => {
    vi.mocked(findPurchaseById).mockResolvedValue(null);
    const result = await confirm(checkoutSession());
    expect(result.state).toBe("unknown");
    const alert = mockNotifySlack.mock.calls.find(
      ([input]) => input.kind === "guide_paid_without_purchase"
    );
    expect(alert?.[0].channel).toBe("ops");
  });
});
