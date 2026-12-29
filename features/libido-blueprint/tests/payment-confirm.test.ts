/**
 * Confirming a Libido Blueprint payment (server/confirm.ts): paid flips the row once and opens the
 * report, every later call only makes sure it is open, the one-time effects run once, and refunds and
 * disputes lock it again unless another paid payment still opens it.
 */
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
vi.mock("@features/libido-blueprint/server/unlockedEmail", () => ({
  sendLibidoUnlockedEmail: vi.fn(async () => true),
}));
vi.mock("@features/libido-blueprint/server/store", () => ({ contactFor: vi.fn() }));
vi.mock("@features/libido-blueprint/server/payment", () => ({
  findPaymentById: vi.fn(),
  findPaymentByIntent: vi.fn(),
  markPaymentClosed: vi.fn(),
  markPaymentPaid: vi.fn(),
  markPaymentRefundedUnconfirmed: vi.fn(),
  paidPaymentOf: vi.fn(),
  relockUnlessPaid: vi.fn(),
  restorePaymentByIntent: vi.fn(),
  setPaymentSession: vi.fn(),
  unlockResponse: vi.fn(),
  voidPaymentByIntent: vi.fn(),
}));

import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";
import {
  confirmLibidoSession,
  syncLibidoDispute,
  syncLibidoRefund,
} from "@features/libido-blueprint/server/confirm";
import {
  findPaymentById,
  findPaymentByIntent,
  markPaymentClosed,
  markPaymentPaid,
  markPaymentRefundedUnconfirmed,
  paidPaymentOf,
  relockUnlessPaid,
  restorePaymentByIntent,
  setPaymentSession,
  unlockResponse,
  voidPaymentByIntent,
  type LibidoPayment,
} from "@features/libido-blueprint/server/payment";
import { contactFor } from "@features/libido-blueprint/server/store";
import { sendLibidoUnlockedEmail } from "@features/libido-blueprint/server/unlockedEmail";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";
import { flushAfterResponse } from "@shared/http/after-response";

const PAYMENT_ID = "0b7c3f8e-2d4a-4c1e-9f3b-5a6d7e8f9a0b";
const RESPONSE_ID = "5f0e2b1c-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const CHARGE_CREATED = 1_797_600_000;
const PAID_AT = new Date(CHARGE_CREATED * 1000).toISOString();

function row(overrides: Partial<LibidoPayment> = {}): LibidoPayment {
  return {
    id: PAYMENT_ID,
    response_id: RESPONSE_ID,
    created_at: "2026-12-18T10:00:00.000Z",
    stripe_session_id: "cs_test_paid",
    stripe_payment_intent_id: null,
    amount_cents: 699,
    amount_paid_cents: null,
    currency: "eur",
    price_option: "fair",
    status: "pending",
    is_test: false,
    paid_at: null,
    libido_blueprint_response: { utm_source: "instagram", utm_campaign: "c2-women" },
    ...overrides,
  };
}

function checkoutSession(overrides: Record<string, unknown> = {}): Stripe.Checkout.Session {
  return {
    id: "cs_test_paid",
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    amount_total: 699,
    currency: "eur",
    customer_details: { email: " Reader@Example.com " },
    discounts: [],
    total_details: { amount_discount: 0 },
    url: null,
    metadata: {
      journey: "libido_blueprint",
      paymentId: PAYMENT_ID,
      priceOption: "fair",
      origin: "https://staging.loveiq.org",
      gaClientId: "123.456",
      gaSessionId: "789",
      gaAnalyticsConsent: "1",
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
  return {
    checkout: { sessions: { retrieve: vi.fn().mockResolvedValue(session) } },
    paymentIntents: { retrieve: vi.fn().mockResolvedValue(intent ?? null) },
  } as unknown as Stripe;
}

async function confirm(session: Stripe.Checkout.Session, intent?: unknown) {
  const result = await confirmLibidoSession({
    sessionId: session.id,
    source: "webhook",
    stripe: stripeReturning(session, intent),
  });
  await flushAfterResponse();
  return result;
}

const slackOf = (kind: string) =>
  mockNotifySlack.mock.calls.find(([input]) => input.kind === kind)?.[0] as
    { channel: string; text: string } | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  mockNotifySlack.mockResolvedValue(undefined);
  vi.mocked(findPaymentById).mockResolvedValue(row());
  vi.mocked(markPaymentPaid).mockImplementation(async (input) =>
    row({
      status: "paid",
      amount_paid_cents: input.amountPaidCents,
      is_test: input.isTest,
      paid_at: input.paidAt,
      stripe_payment_intent_id: input.paymentIntentId,
    })
  );
  vi.mocked(setPaymentSession).mockResolvedValue(true);
  vi.mocked(contactFor).mockResolvedValue({
    email: "mia@example.com",
    name: "Mia",
    newsletter_optin: false,
  });
  vi.mocked(unlockResponse).mockResolvedValue(undefined);
  vi.mocked(paidPaymentOf).mockResolvedValue(null);
  vi.mocked(relockUnlessPaid).mockResolvedValue(true);
  vi.mocked(voidPaymentByIntent).mockResolvedValue([row({ status: "refunded" })]);
  vi.mocked(restorePaymentByIntent).mockResolvedValue([row({ status: "paid" })]);
  vi.mocked(findPaymentByIntent).mockResolvedValue(
    row({ status: "paid", stripe_payment_intent_id: "pi_test_1" })
  );
  delete process.env.ADMIN_TEST_EMAIL_REGEX;
  __resetStaffEmailRegexForTests();
});

describe("confirmLibidoSession: paid", () => {
  it("leaves a session that is not the Libido Blueprint's alone", async () => {
    const result = await confirm(checkoutSession({ metadata: { journey: "guide" } }));
    expect(result.state).toBe("unknown");
    expect(findPaymentById).not.toHaveBeenCalled();
    expect(unlockResponse).not.toHaveBeenCalled();
  });

  it("flips the row to paid with what Stripe settled, then opens the report", async () => {
    const result = await confirm(checkoutSession());
    expect(result).toMatchObject({ state: "paid", firstFlip: true });
    expect(markPaymentPaid).toHaveBeenCalledWith({
      amountPaidCents: 699,
      currency: "eur",
      id: PAYMENT_ID,
      isTest: false,
      paidAt: PAID_AT,
      paymentIntentId: "pi_test_1",
    });
    expect(unlockResponse).toHaveBeenCalledWith(RESPONSE_ID, PAID_AT);
    expect(setPaymentSession).not.toHaveBeenCalled();
  });

  it("runs the first payment's effects once: the email hook, #payments, GA4 and PostHog", async () => {
    await confirm(checkoutSession());
    expect(sendLibidoUnlockedEmail).toHaveBeenCalledTimes(1);
    expect(sendLibidoUnlockedEmail).toHaveBeenCalledWith({
      responseId: RESPONSE_ID,
      stripeEmail: "reader@example.com",
      amountCents: 699,
      currency: "EUR",
    });
    const paid = slackOf("libido_blueprint_paid");
    expect(paid?.channel).toBe("payments");
    expect(paid?.text).toContain("*€6.99* paid");
    expect(paid?.text).toContain("pick fair");
    expect(paid?.text).toMatch(/instagram.+c2-women/);
    // Nothing that names the reader: the product is about their sex life.
    expect(paid?.text).not.toMatch(/reader|example\.com|@/i);
    expect(sendGa4PurchaseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: "123.456",
        consentGranted: true,
        transactionId: "cs_test_paid",
        value: 6.99,
        currency: "EUR",
        itemName: "Libido Blueprint: your full report",
        isTest: false,
        params: expect.objectContaining({
          journey: "libido_blueprint",
          price_option: "fair",
          list_price: 6.99,
        }),
      })
    );
    expect(sendPosthogPurchaseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "mia@example.com",
        transactionId: "cs_test_paid",
        value: 6.99,
        plan: "libido_blueprint",
        params: expect.objectContaining({ payment_id: PAYMENT_ID }),
      })
    );
  });

  // Without the confirmation the buyer's right to withdraw runs on (emails/journey.ts, reportPaidEmail).
  it.each([
    ["reached nobody", () => Promise.resolve(false)],
    ["failed", () => Promise.reject(new Error("ses down"))],
  ])("tells #ops when the confirmation email %s, without naming the reader", async (_, send) => {
    vi.mocked(sendLibidoUnlockedEmail).mockImplementationOnce(send);
    await confirm(checkoutSession());
    // Switched off, as on staging: nothing was meant to go.
    expect(slackOf("libido_confirmation_failed")).toBeUndefined();

    for (const key of ["LIBIDO_BLUEPRINT_EMAILS", "SES_ACCESS_KEY_ID", "SES_SECRET_ACCESS_KEY"])
      vi.stubEnv(key, "true");
    vi.mocked(sendLibidoUnlockedEmail).mockImplementationOnce(send);
    await confirm(checkoutSession());
    vi.unstubAllEnvs();
    const alert = slackOf("libido_confirmation_failed");
    expect(alert?.channel).toBe("ops");
    expect(alert?.text).toContain(PAYMENT_ID.slice(0, 8));
    expect(alert?.text).not.toMatch(/reader@|example\.com|mia/i);
    // The rest goes on.
    expect(slackOf("libido_blueprint_paid")).toBeDefined();
  });

  // Outside the euro area Stripe charges the price in the buyer's own currency; our books stay in euros.
  it("emails what the buyer paid in their own currency, and counts it in euros", async () => {
    await confirm(
      checkoutSession({
        presentment_details: { presentment_amount: 1423, presentment_currency: "bam" },
      })
    );
    expect(sendLibidoUnlockedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 1423, currency: "BAM" })
    );
    expect(slackOf("libido_blueprint_paid")?.text).toContain("*€6.99* paid");
    expect(sendPosthogPurchaseEvent).toHaveBeenCalledWith(
      expect.objectContaining({ value: 6.99, currency: "EUR" })
    );
  });

  it("puts the purchase on the survey's person in PostHog and ties no one else to it: a partner may pay", async () => {
    await confirm(checkoutSession());
    expect(contactFor).toHaveBeenCalledWith(RESPONSE_ID);
    const sent = vi.mocked(sendPosthogPurchaseEvent).mock.calls[0]![0];
    expect(sent.email).toBe("mia@example.com");
    expect(JSON.stringify(sent)).not.toMatch(/reader|"Mia"/i);
    // The paying browser's own id would merge its visits into the reader's person.
    expect(sent).not.toHaveProperty("anonDistinctId");

    // Without the survey's address (erased meanwhile, say) nobody else's takes its place.
    vi.mocked(sendPosthogPurchaseEvent).mockClear();
    vi.mocked(contactFor).mockResolvedValueOnce(null);
    await confirm(checkoutSession());
    vi.mocked(contactFor).mockRejectedValueOnce(new Error("down"));
    await confirm(checkoutSession());
    expect(sendPosthogPurchaseEvent).not.toHaveBeenCalled();
    expect(sendGa4PurchaseEvent).toHaveBeenCalledTimes(3);
  });

  it("tells Google of a purchase only with the buyer's yes to cookies, PostHog always, as the test's consent says", async () => {
    const session = checkoutSession();
    session.metadata!.gaAnalyticsConsent = "0";
    await confirm(session);
    expect(sendGa4PurchaseEvent).not.toHaveBeenCalled();
    expect(sendPosthogPurchaseEvent).toHaveBeenCalledTimes(1);
    // What is ours doesn't depend on it: the row, the email, #payments.
    expect(markPaymentPaid).toHaveBeenCalledTimes(1);
    expect(sendLibidoUnlockedEmail).toHaveBeenCalledTimes(1);
    expect(slackOf("libido_blueprint_paid")).toBeDefined();
  });

  it("marks a staff payer a test, and says so on #payments", async () => {
    await confirm(
      checkoutSession({ customer_details: { email: "eman@loveiq.org" }, amount_total: 0 })
    );
    expect(markPaymentPaid).toHaveBeenCalledWith(
      expect.objectContaining({ isTest: true, amountPaidCents: 0 })
    );
    expect(slackOf("libido_blueprint_paid")?.text).toContain("[internal]");
    expect(slackOf("libido_blueprint_paid")?.text).toContain("chose €6.99");
  });

  it("runs nothing twice when another path flipped the row first, but keeps the report open", async () => {
    vi.mocked(markPaymentPaid).mockResolvedValue(null);
    vi.mocked(findPaymentById)
      .mockResolvedValueOnce(row())
      .mockResolvedValueOnce(row({ status: "paid", paid_at: PAID_AT }));
    const result = await confirm(checkoutSession());
    expect(result).toMatchObject({ state: "paid", firstFlip: false });
    expect(unlockResponse).toHaveBeenCalledWith(RESPONSE_ID, PAID_AT);
    expect(sendLibidoUnlockedEmail).not.toHaveBeenCalled();
    expect(slackOf("libido_blueprint_paid")).toBeUndefined();
  });

  it("on a row already paid, only makes sure the report is open (a failed write is mended)", async () => {
    vi.mocked(findPaymentById).mockResolvedValue(row({ status: "paid", paid_at: PAID_AT }));
    const result = await confirm(checkoutSession());
    expect(result).toMatchObject({ state: "paid", firstFlip: false });
    expect(markPaymentPaid).not.toHaveBeenCalled();
    expect(unlockResponse).toHaveBeenCalledWith(RESPONSE_ID, PAID_AT);
    expect(sendLibidoUnlockedEmail).not.toHaveBeenCalled();
  });

  it("throws when opening the report fails, so the webhook comes again; the effects still ran", async () => {
    vi.mocked(unlockResponse).mockRejectedValueOnce(new Error("unlock failed"));
    await expect(confirm(checkoutSession())).rejects.toThrow("unlock failed");
    await flushAfterResponse();
    expect(sendLibidoUnlockedEmail).toHaveBeenCalledTimes(1);
    // Stripe's retry finds the row paid and opens the report, with no second email.
    vi.mocked(findPaymentById).mockResolvedValue(row({ status: "paid", paid_at: PAID_AT }));
    await confirm(checkoutSession());
    expect(unlockResponse).toHaveBeenCalledTimes(2);
    expect(sendLibidoUnlockedEmail).toHaveBeenCalledTimes(1);
  });

  it("lets a row whose stamp failed follow the money, and throws if it can't", async () => {
    vi.mocked(findPaymentById).mockResolvedValue(row({ stripe_session_id: null }));
    await confirm(checkoutSession());
    expect(setPaymentSession).toHaveBeenCalledWith({
      id: PAYMENT_ID,
      stripeSessionId: "cs_test_paid",
    });
    vi.mocked(setPaymentSession).mockResolvedValue(false);
    await expect(confirm(checkoutSession())).rejects.toThrow("libido_payment_stamp_failed");
  });

  it("tells #ops when one report was paid twice", async () => {
    vi.mocked(paidPaymentOf).mockResolvedValue(
      row({ id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", status: "paid" })
    );
    await confirm(checkoutSession());
    expect(paidPaymentOf).toHaveBeenCalledWith(RESPONSE_ID, PAYMENT_ID);
    expect(slackOf("libido_blueprint_double_payment")?.text).toContain("paid twice");
  });

  it("tells #ops about a paid session with no row, and opens nothing", async () => {
    vi.mocked(findPaymentById).mockResolvedValue(null);
    const result = await confirm(checkoutSession());
    expect(result.state).toBe("unknown");
    expect(slackOf("libido_blueprint_paid_without_payment")?.channel).toBe("ops");
    expect(unlockResponse).not.toHaveBeenCalled();
  });
});

describe("confirmLibidoSession: not paid", () => {
  it("never opens on money refunded or disputed before it was confirmed", async () => {
    const session = checkoutSession({
      payment_intent: {
        id: "pi_test_1",
        status: "succeeded",
        latest_charge: { id: "ch_test_1", created: CHARGE_CREATED, refunded: true },
      },
    });
    const result = await confirm(session);
    expect(result.state).toBe("refunded");
    expect(markPaymentRefundedUnconfirmed).toHaveBeenCalledWith({
      id: PAYMENT_ID,
      paymentIntentId: "pi_test_1",
    });
    expect(markPaymentPaid).not.toHaveBeenCalled();
    expect(unlockResponse).not.toHaveBeenCalled();
  });

  it("closes an expired session's row and leaves an open one waiting", async () => {
    expect((await confirm(checkoutSession({ status: "expired" }))).state).toBe("expired");
    expect(markPaymentClosed).toHaveBeenCalledWith({
      id: PAYMENT_ID,
      status: "expired",
      stripeSessionId: "cs_test_paid",
    });
    expect(
      (await confirm(checkoutSession({ status: "open", payment_status: "unpaid" }))).state
    ).toBe("open");
    expect(markPaymentPaid).not.toHaveBeenCalled();
  });

  it("waits on a payment still settling, and marks one that failed", async () => {
    const unpaid = { payment_status: "unpaid", payment_intent: "pi_test_1" };
    const processing = await confirm(checkoutSession(unpaid), {
      id: "pi_test_1",
      status: "processing",
    });
    expect(processing.state).toBe("processing");
    const failed = await confirm(checkoutSession(unpaid), {
      id: "pi_test_1",
      status: "requires_payment_method",
    });
    expect(failed.state).toBe("failed");
    expect(markPaymentClosed).toHaveBeenCalledWith({
      id: PAYMENT_ID,
      status: "failed",
      stripeSessionId: "cs_test_paid",
    });
    expect(markPaymentPaid).not.toHaveBeenCalled();
    expect(unlockResponse).not.toHaveBeenCalled();
  });

  it("reports a refunded row as refunded, whatever the session says", async () => {
    vi.mocked(findPaymentById).mockResolvedValue(row({ status: "refunded" }));
    expect((await confirm(checkoutSession())).state).toBe("refunded");
    expect(unlockResponse).not.toHaveBeenCalled();
  });
});

function charge(amountRefunded: number): Stripe.Charge {
  return {
    id: "ch_test_1",
    object: "charge",
    amount: 699,
    amount_captured: 699,
    amount_refunded: amountRefunded,
    currency: "eur",
    payment_intent: "pi_test_1",
  } as unknown as Stripe.Charge;
}

describe("refunds and disputes", () => {
  it("a full refund voids the payment and locks the report again", async () => {
    expect(await syncLibidoRefund(charge(699))).toBe(true);
    expect(voidPaymentByIntent).toHaveBeenCalledWith("pi_test_1");
    expect(relockUnlessPaid).toHaveBeenCalledWith(RESPONSE_ID);
    expect(slackOf("libido_blueprint_refund")?.text).toContain("locked again");
  });

  it("a partial refund keeps it open", async () => {
    expect(await syncLibidoRefund(charge(200))).toBe(true);
    expect(voidPaymentByIntent).not.toHaveBeenCalled();
    expect(relockUnlessPaid).not.toHaveBeenCalled();
    expect(slackOf("libido_blueprint_refund")?.text).toContain("Partial refund");
  });

  it("keeps the report open when another paid payment still opens it", async () => {
    vi.mocked(relockUnlessPaid).mockResolvedValue(false);
    await syncLibidoRefund(charge(699));
    expect(slackOf("libido_blueprint_refund")?.text).toContain("another payment");
  });

  it("is not ours when no row has the charge's intent", async () => {
    vi.mocked(findPaymentByIntent).mockResolvedValue(null);
    expect(await syncLibidoRefund(charge(699))).toBe(false);
    expect(voidPaymentByIntent).not.toHaveBeenCalled();
  });

  it("a relock that fails tells #ops and throws, so Stripe sends the event again", async () => {
    vi.mocked(relockUnlessPaid).mockRejectedValue(new Error("relock failed"));
    await expect(syncLibidoRefund(charge(699))).rejects.toThrow("relock failed");
    expect(slackOf("libido_blueprint_relock_failed")?.channel).toBe("ops");
  });

  it("a bank's inquiry that took no money back opens it again", async () => {
    const closed = (charge?: object) =>
      syncLibidoDispute({
        dispute: {
          status: "warning_closed",
          reason: "general",
          charge,
        } as unknown as Stripe.Dispute,
        outcome: "closed",
        paymentIntentId: "pi_test_1",
      });
    // Ended by a full refund: nothing left to open it for.
    await closed({ refunded: true });
    expect(unlockResponse).not.toHaveBeenCalled();
    await closed();
    expect(restorePaymentByIntent).toHaveBeenCalledWith("pi_test_1");
    expect(unlockResponse).toHaveBeenCalledWith(RESPONSE_ID, expect.any(String));
    expect(slackOf("stripe_dispute_resolved")?.text).toContain("warning_closed");
  });

  it("a dispute locks it; won opens it again; lost leaves it locked", async () => {
    const dispute = (status: string) => ({ status, reason: "fraudulent" }) as Stripe.Dispute;
    expect(
      await syncLibidoDispute({
        dispute: dispute("needs_response"),
        outcome: "opened",
        paymentIntentId: "pi_test_1",
      })
    ).toBe(true);
    expect(voidPaymentByIntent).toHaveBeenCalledWith("pi_test_1");
    expect(relockUnlessPaid).toHaveBeenCalledWith(RESPONSE_ID);

    await syncLibidoDispute({
      dispute: dispute("won"),
      outcome: "closed",
      paymentIntentId: "pi_test_1",
    });
    expect(restorePaymentByIntent).toHaveBeenCalledWith("pi_test_1");
    expect(unlockResponse).toHaveBeenCalledWith(RESPONSE_ID, expect.any(String));

    vi.mocked(restorePaymentByIntent).mockClear();
    vi.mocked(unlockResponse).mockClear();
    await syncLibidoDispute({
      dispute: dispute("lost"),
      outcome: "closed",
      paymentIntentId: "pi_test_1",
    });
    expect(restorePaymentByIntent).not.toHaveBeenCalled();
    expect(unlockResponse).not.toHaveBeenCalled();
  });

  it("a won dispute on a charge refunded in full leaves the report locked", async () => {
    await syncLibidoDispute({
      dispute: {
        status: "won",
        reason: "fraudulent",
        charge: { refunded: true },
      } as unknown as Stripe.Dispute,
      outcome: "closed",
      paymentIntentId: "pi_test_1",
    });
    expect(restorePaymentByIntent).not.toHaveBeenCalled();
    expect(unlockResponse).not.toHaveBeenCalled();
    expect(slackOf("stripe_dispute_resolved")?.text).toContain("refunded in full");
  });
});
