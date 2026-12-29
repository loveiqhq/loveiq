/**
 * Settles a Libido Blueprint Checkout session against its payment row: the one place that decides
 * whether a reader has paid and opens their full report. The webhook, the status page's poll and
 * the checkout route all come here, in any order and any number of times. The guide's rule
 * (features/guide-purchase/server/confirm.ts): paid means the session is complete and paid, and its
 * PaymentIntent succeeded. A `processing` intent is not paid yet: the report must not open on money
 * that can still fail.
 *
 * Paid also means open: every call that finds the row paid makes sure unlocked_at is set, so a write
 * that failed once is mended by the next call (Stripe's retry, the next poll).
 */
import type Stripe from "stripe";

import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";
import {
  STRIPE_CHECKOUT_SESSION_EXPAND,
  getStripeCheckoutPromotionSummary,
  getStripeServerClient,
} from "@features/checkout/server/stripeCheckout";
import { isStaffEmail } from "@shared/env/staff-email";
import { scheduleAfterResponse } from "@shared/http/after-response";
import logger from "@shared/observability/logger";
import { escapeSlack, notifySlack } from "@shared/observability/slack";

import { LIBIDO_JOURNEY, LIBIDO_PRODUCT_NAME, type LibidoSessionState } from "../logic/payment";
import { libidoEmailsEnabled } from "./emails";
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
} from "./payment";
import { contactFor } from "./store";
import { sendLibidoUnlockedEmail } from "./unlockedEmail";

export interface LibidoConfirmResult {
  state: LibidoSessionState;
  payment: LibidoPayment | null;
  session: Stripe.Checkout.Session | null;
  /** True only for the call that flipped the row to paid; its one-time effects ran. */
  firstFlip: boolean;
}

export type LibidoConfirmSource = "webhook" | "status" | "checkout";

/** Bounded, as the guide's: the SDK's defaults are an 80 s timeout and two retries. */
const STRIPE_REQUEST = { timeout: 8_000, maxNetworkRetries: 1 } as const;

const eurosText = (cents: number) => `€${(cents / 100).toFixed(2)}`;
/** The row's id as Slack shows it: enough to find it, short enough to read. */
const shortId = (id: string) => id.slice(0, 8);

function result(
  state: LibidoSessionState,
  payment: LibidoPayment | null,
  session: Stripe.Checkout.Session | null,
  firstFlip = false
): LibidoConfirmResult {
  return { state, payment, session, firstFlip };
}

/** The state an already-settled row reports, whatever this one session did. */
function settledState(payment: LibidoPayment): LibidoSessionState | null {
  if (payment.status === "refunded") return "refunded";
  if (payment.status === "paid") return "paid";
  return null;
}

function paymentIntentOf(session: Stripe.Checkout.Session): {
  id: string | null;
  intent: Stripe.PaymentIntent | null;
} {
  const raw = session.payment_intent;
  if (!raw) return { id: null, intent: null };
  if (typeof raw === "string") return { id: raw, intent: null };
  return { id: raw.id, intent: raw };
}

function chargeOf(intent: Stripe.PaymentIntent | null): Stripe.Charge | null {
  const charge = intent?.latest_charge;
  return charge && typeof charge !== "string" ? charge : null;
}

/** A PaymentIntent that will not complete without the reader starting over. */
const intentGaveUp = (intent: Stripe.PaymentIntent | null) =>
  intent?.status === "requires_payment_method" || intent?.status === "canceled";

export async function confirmLibidoSession({
  sessionId,
  source,
  stripe,
}: {
  sessionId: string;
  source: LibidoConfirmSource;
  stripe: Stripe;
}): Promise<LibidoConfirmResult> {
  const session = await stripe.checkout.sessions.retrieve(
    sessionId,
    { expand: [...STRIPE_CHECKOUT_SESSION_EXPAND, "payment_intent.latest_charge"] },
    STRIPE_REQUEST
  );
  if (session.metadata?.journey !== LIBIDO_JOURNEY) return result("unknown", null, session);

  const payment = await findPaymentById(session.metadata?.paymentId ?? "");
  const sessionPaid =
    session.status === "complete" &&
    (session.payment_status === "paid" || session.payment_status === "no_payment_required");

  if (!payment) {
    if (sessionPaid) await alertPaidWithoutPayment(session, source);
    return result("unknown", null, session);
  }

  const ownSession = payment.status === "pending" && payment.stripe_session_id === session.id;
  if (session.status === "expired") {
    if (!ownSession) return result(settledState(payment) ?? "expired", payment, session);
    await markPaymentClosed({ id: payment.id, status: "expired", stripeSessionId: session.id });
    return result("expired", { ...payment, status: "expired" }, session);
  }
  if (session.status === "open") return result(settledState(payment) ?? "open", payment, session);

  let { id: paymentIntentId, intent } = paymentIntentOf(session);
  const readIntent = async () => {
    if (paymentIntentId && !intent) {
      intent = await stripe.paymentIntents.retrieve(
        paymentIntentId,
        { expand: ["latest_charge"] },
        STRIPE_REQUEST
      );
    }
  };

  // Complete but unpaid: a delayed method still settling, or one that failed.
  if (!sessionPaid) {
    const settled = settledState(payment);
    if (settled) return result(settled, payment, session);
    await readIntent();
    if (!intentGaveUp(intent)) return result("processing", payment, session);
    if (ownSession) {
      await markPaymentClosed({ id: payment.id, status: "failed", stripeSessionId: session.id });
    }
    return result("failed", ownSession ? { ...payment, status: "failed" } : payment, session);
  }

  await readIntent();
  if (intent && intent.status !== "succeeded") {
    const pending = intent.status === "processing" || intent.status === "requires_action";
    return result(settledState(payment) ?? (pending ? "processing" : "failed"), payment, session);
  }

  if (payment.status === "refunded") return result("refunded", payment, session);

  // Refunded in full, or disputed, before anything confirmed it: the refund event found no row to
  // void (the intent is stamped only at confirmation), so this is the place to stop it.
  const charge = chargeOf(intent);
  if (payment.status !== "paid" && charge && (charge.refunded || charge.disputed)) {
    await markPaymentRefundedUnconfirmed({ id: payment.id, paymentIntentId });
    logger.warn(
      { paymentId: payment.id, sessionId: session.id, source },
      "libido payment: refunded or disputed before it was confirmed; not opening"
    );
    return result("refunded", { ...payment, status: "refunded" }, session);
  }

  const paidAt = charge?.created
    ? new Date(charge.created * 1000).toISOString()
    : new Date().toISOString();

  if (payment.status === "paid") {
    await unlockResponse(payment.response_id, payment.paid_at ?? paidAt);
    return result("paid", payment, session);
  }

  // Pending, expired or failed, and this session is paid: the row follows the money. A stamp that
  // fails here throws, so the webhook comes again rather than leaving paid money locked.
  if (!ownSession && !(await setPaymentSession({ id: payment.id, stripeSessionId: session.id }))) {
    throw new Error("libido_payment_stamp_failed");
  }

  const email = session.customer_details?.email?.trim().toLowerCase() || null;
  const isTest = isStaffEmail(email);
  const flipped = await markPaymentPaid({
    amountPaidCents: typeof session.amount_total === "number" ? session.amount_total : null,
    currency: session.currency ?? null,
    id: payment.id,
    isTest,
    paidAt,
    paymentIntentId,
  });

  if (!flipped) {
    // Another path flipped it first, or a refund got there: report what the row says now.
    const fresh = (await findPaymentById(payment.id)) ?? payment;
    if (fresh.status === "paid") await unlockResponse(fresh.response_id, fresh.paid_at ?? paidAt);
    return result(settledState(fresh) ?? "processing", fresh, session);
  }

  logger.info(
    { paymentId: flipped.id, sessionId: session.id, source },
    "libido payment: payment confirmed"
  );
  // The one-time effects are scheduled before the report opens: they run after the response even
  // if that write throws, and the retry that then opens it finds the row paid and runs none.
  const effects = { charge, email, isTest, payment: flipped, session };
  scheduleAfterResponse("libido-first-payment", () => runLibidoFirstPaymentEffects(effects));
  await unlockResponse(flipped.response_id, paidAt);
  return result("paid", flipped, session, true);
}

/**
 * Once per payment, on the flip to paid: the confirmation email's hook, the #payments line, the
 * server-side purchase events (Google's with the buyer's yes), and the Radar, promotion and double-payment
 * lines the guide sends. Each is independent; one failing never stops the others. No name, email or
 * report link goes to Slack: the product is about the reader's sex life.
 */
export async function runLibidoFirstPaymentEffects({
  charge,
  email,
  isTest,
  payment,
  session,
}: {
  charge: Stripe.Charge | null;
  email: string | null;
  isTest: boolean;
  payment: LibidoPayment;
  session: Stripe.Checkout.Session;
}): Promise<void> {
  const amountCents = payment.amount_paid_cents ?? session.amount_total ?? 0;
  const currency = (payment.currency || session.currency || "eur").toUpperCase();
  // Outside the euro area Stripe can charge the price in the buyer's own currency: the email says
  // that amount. Everything we count stays in euros.
  const charged = session.presentment_details;
  const promotion = getStripeCheckoutPromotionSummary(session);
  const internalTag = isTest ? ":test_tube: [internal] " : "";
  const metadata = session.metadata ?? {};

  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      logger.error({ err, paymentId: payment.id, step: name }, "libido payment: effect failed");
    }
  };

  await step("email", async () => {
    let sent = false;
    try {
      sent = await sendLibidoUnlockedEmail({
        responseId: payment.response_id,
        stripeEmail: email,
        amountCents: charged?.presentment_amount ?? amountCents,
        currency: charged?.presentment_currency.toUpperCase() ?? currency,
      });
    } finally {
      if (!sent && libidoEmailsEnabled())
        await notifySlack({
          channel: "ops",
          kind: "libido_confirmation_failed",
          text: `${internalTag}:warning: Libido Blueprint: the order confirmation for payment ${shortId(payment.id)} reached nobody. The buyer can withdraw until they have it, so send it by hand to the address on the payment in Stripe.`,
          username: "ops_alerts",
          context: { paymentId: payment.id },
        });
    }
  });

  const from = payment.libido_blueprint_response;
  const via = [from?.utm_source, from?.utm_campaign].filter(Boolean).map((v) => escapeSlack(v!));
  const line = [
    `${internalTag}:moneybag: Libido Blueprint, full report: *${eurosText(amountCents)}* paid`,
    `pick ${escapeSlack(payment.price_option ?? "?")}`,
    via.length > 0 ? via.join(" / ") : "no campaign",
    ...(amountCents !== payment.amount_cents
      ? [
          `chose ${eurosText(payment.amount_cents)}${
            promotion?.promotionCode ? `, code ${escapeSlack(promotion.promotionCode)}` : ""
          }`,
        ]
      : []),
    `payment ${shortId(payment.id)}`,
  ].join(" · ");
  await step("slack", () =>
    notifySlack({
      channel: "payments",
      kind: "libido_blueprint_paid",
      text: line,
      username: "payment_notification",
      context: { paymentId: payment.id },
    })
  );

  const params = {
    journey: LIBIDO_JOURNEY,
    price_option: payment.price_option ?? undefined,
    list_price: payment.amount_cents / 100,
    promotion_code: promotion?.promotionCode ?? undefined,
    coupon_percent_off: promotion?.couponPercentOff ?? undefined,
    discount_amount: promotion?.discountAmount ?? undefined,
  };
  // Google hears of it only with the buyer's yes to analytics, as the company's site promises.
  // AP-Analytics counts every payment from our own row.
  if (metadata.gaAnalyticsConsent === "1") {
    await step("ga4", () =>
      sendGa4PurchaseEvent({
        clientId: metadata.gaClientId || null,
        sessionId: metadata.gaSessionId || null,
        consentGranted: true,
        transactionId: session.id,
        value: amountCents / 100,
        currency,
        itemName: LIBIDO_PRODUCT_NAME,
        isTest,
        params,
      })
    );
  }
  // PostHog always, as it records the test and the report (shared/consent/browser.ts, recordTest).
  await step("posthog", async () => {
    // The survey's address, by which PostHog knows the reader. A partner may have paid: neither
    // their address nor their browser's id is tied to it, and without it nothing is sent.
    const contact = await contactFor(payment.response_id);
    if (!contact) return;
    await sendPosthogPurchaseEvent({
      email: contact.email,
      transactionId: session.id,
      value: amountCents / 100,
      currency,
      plan: LIBIDO_JOURNEY,
      itemName: LIBIDO_PRODUCT_NAME,
      isTest,
      params: { ...params, payment_id: payment.id },
    });
  });

  const riskLevel = charge?.outcome?.risk_level ?? null;
  if (riskLevel === "elevated" || riskLevel === "highest") {
    const icon = riskLevel === "highest" ? ":rotating_light:" : ":warning:";
    await step("radar", () =>
      notifySlack({
        channel: "ops",
        kind: `stripe_risk_${riskLevel}`,
        text: `${internalTag}${icon} Stripe Radar *${riskLevel}* risk on Libido Blueprint payment ${shortId(payment.id)} (score ${charge?.outcome?.risk_score ?? "?"}). Review for a proactive refund.`,
        username: "ops_alerts",
      })
    );
  }

  if (promotion?.promotionCode) {
    await step("promo", () =>
      notifySlack({
        channel: "ops",
        kind: "promo_redeemed",
        text: `${internalTag}:tag: Promo *${escapeSlack(promotion.promotionCode ?? "")}* redeemed on the Libido Blueprint, payment ${shortId(payment.id)}`,
        username: "ops_alerts",
      })
    );
  }

  await step("duplicate", async () => {
    const other = await paidPaymentOf(payment.response_id, payment.id);
    if (!other) return;
    await notifySlack({
      channel: "ops",
      kind: "libido_blueprint_double_payment",
      text: `${internalTag}:warning: Libido Blueprint: one report was paid twice (payments ${shortId(other.id)} and ${shortId(payment.id)}). Refund one in Stripe; the report stays open while either is paid.`,
      username: "ops_alerts",
      context: { paymentId: payment.id },
    });
  });
}

async function alertPaidWithoutPayment(
  session: Stripe.Checkout.Session,
  source: LibidoConfirmSource
): Promise<void> {
  logger.error(
    { sessionId: session.id, source },
    "libido payment: paid session has no payment row"
  );
  await notifySlack({
    channel: "ops",
    kind: "libido_blueprint_paid_without_payment",
    text: `:rotating_light: Libido Blueprint: session \`${escapeSlack(session.id)}\` is paid (${escapeSlack(
      String(session.amount_total ?? "?")
    )} cents) but no payment row matches it, so no report opened. Refund it, or add the row by hand. Seen by ${source}.`,
    username: "ops_alerts",
  }).catch(() => undefined);
}

/** Stripe's id for the PaymentIntent behind a charge. */
function intentIdOf(value: Stripe.Charge["payment_intent"]): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/** Locks a report again, loudly: a failure alerts #ops and throws, so Stripe sends the event again. */
async function relockOrAlert(payment: LibidoPayment, why: string): Promise<boolean> {
  try {
    return await relockUnlessPaid(payment.response_id);
  } catch (err) {
    logger.error({ err, paymentId: payment.id }, "libido payment: relock failed");
    await notifySlack({
      channel: "ops",
      kind: "libido_blueprint_relock_failed",
      text: `:warning: Libido Blueprint: could not lock the report again after ${why} (payment ${shortId(payment.id)}). Stripe will send the event again; if this repeats, clear unlocked_at by hand.`,
      username: "ops_alerts",
    }).catch(() => undefined);
    throw err;
  }
}

/**
 * A refund on a Libido Blueprint payment. A full one locks the report again (unless another paid
 * payment still opens it); a partial one keeps it open, as a partial refund keeps a main report
 * open. False when the charge is not one of ours; a failed read or write throws.
 */
export async function syncLibidoRefund(charge: Stripe.Charge): Promise<boolean> {
  const paymentIntentId = intentIdOf(charge.payment_intent);
  const payment = paymentIntentId ? await findPaymentByIntent(paymentIntentId) : null;
  if (!payment || !paymentIntentId) return false;

  const captured = charge.amount_captured ?? charge.amount ?? 0;
  const refunded = charge.amount_refunded ?? 0;
  const partial = refunded > 0 && refunded < captured;
  let locked = false;
  if (!partial) {
    await voidPaymentByIntent(paymentIntentId);
    locked = await relockOrAlert(payment, "a refund");
  }

  await notifySlack({
    channel: "ops",
    kind: "libido_blueprint_refund",
    text: `:money_with_wings: ${partial ? "Partial refund" : "Refund"} on Libido Blueprint payment ${shortId(payment.id)}, ${(charge.currency ?? "eur").toUpperCase()} ${(refunded / 100).toFixed(2)}: ${
      partial
        ? "the report stays open."
        : locked
          ? "the report is locked again."
          : "another payment keeps the report open."
    }`,
    username: "ops_alerts",
  }).catch(() => undefined);
  return true;
}

/**
 * Whether the disputed charge was refunded in full: then a won dispute gives nothing back to open the
 * report for, and it stays locked. A failed lookup throws, so Stripe sends the event again.
 */
async function refundedInFull(dispute: Stripe.Dispute): Promise<boolean> {
  const charge = dispute.charge;
  if (charge && typeof charge !== "string") return charge.refunded;
  const stripe = getStripeServerClient();
  if (!charge || !stripe) return false;
  return (await stripe.charges.retrieve(charge)).refunded;
}

/**
 * A dispute on a Libido Blueprint payment: opened locks the report (unless another paid payment
 * still opens it), lost leaves it locked. Won opens it again, and so does a bank's inquiry that ended
 * without a chargeback (warning_closed): either way the money stayed. False when it is not one of ours.
 */
export async function syncLibidoDispute({
  dispute,
  outcome,
  paymentIntentId,
}: {
  dispute: Stripe.Dispute;
  outcome: "opened" | "closed";
  paymentIntentId: string | null;
}): Promise<boolean> {
  const payment = paymentIntentId ? await findPaymentByIntent(paymentIntentId) : null;
  if (!payment || !paymentIntentId) return false;

  const kept = outcome === "closed" && ["won", "warning_closed"].includes(dispute.status);
  let reopened = false;
  if (outcome === "opened") {
    await voidPaymentByIntent(paymentIntentId);
    await relockOrAlert(payment, "a dispute");
  } else if (kept && !(await refundedInFull(dispute))) {
    await restorePaymentByIntent(paymentIntentId);
    await unlockResponse(payment.response_id, new Date().toISOString());
    reopened = true;
  }

  await notifySlack({
    channel: "ops",
    kind: outcome === "opened" ? "stripe_dispute_opened" : "stripe_dispute_resolved",
    text:
      outcome === "opened"
        ? `:rotating_light: Dispute opened on Libido Blueprint payment ${shortId(payment.id)}; the report is locked unless another payment opens it. Reason: ${escapeSlack(dispute.reason ?? "unknown")}`
        : `Dispute resolved (${dispute.status === "won" ? ":trophy: WON" : `${reopened ? ":ok:" : ":no_entry:"} ${escapeSlack(dispute.status)}`}) on Libido Blueprint payment ${shortId(payment.id)}: ${reopened ? "the report is open again." : kept ? "it stays locked: the charge was refunded in full." : "it stays locked."}`,
    username: "ops_alerts",
  }).catch(() => undefined);
  return true;
}
