import type Stripe from "stripe";
import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";
import { classifyTraffic } from "@features/attribution/server/traffic";
import {
  STRIPE_CHECKOUT_SESSION_EXPAND,
  getStripeCheckoutPromotionSummary,
} from "@features/checkout/server/stripeCheckout";
import {
  GUIDES,
  GUIDE_IDS,
  GUIDE_JOURNEY,
  guideEuros,
} from "@features/guide-purchase/logic/journey";
import { isStaffEmail } from "@shared/env/staff-email";
import { scheduleAfterResponse } from "@shared/http/after-response";
import logger from "@shared/observability/logger";
import { escapeSlack, maskEmail, notifySlack } from "@shared/observability/slack";
import { sendGuideConfirmationEmail } from "./emails/confirmation";
import {
  findPurchaseById,
  findRecentPaidGuideDuplicate,
  markPurchaseExpired,
  markPurchasePaid,
  markPurchaseRefundedUnconfirmed,
  setPurchaseSession,
  type GuidePurchase,
} from "./purchase";

/** How far back a second payment from the same address counts as paying twice (pay to start's). */
const DUPLICATE_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * Settles a guide's Checkout session against its purchase: the one place that decides whether a
 * buyer has paid. The webhook, the status page's poll and the checkout route all come here, in any
 * order and any number of times. Pay to start's rule (features/pay-to-start/server/confirm.ts):
 * paid means the session is complete and paid, and its PaymentIntent succeeded. A `processing`
 * intent is not paid yet: the guide must not open on money that can still fail.
 */

export type GuideSessionState =
  /** The money is in and the purchase is paid. */
  | "paid"
  /** Stripe is still settling it (a delayed method, or a 3DS step being finished). */
  | "processing"
  /** Checkout not finished yet. */
  | "open"
  /** Checkout expired without payment. */
  | "expired"
  /** The payment failed. */
  | "failed"
  /** Refunded or disputed: the purchase no longer opens the guide. */
  | "refunded"
  /** Not a guide's session, or no purchase behind it. */
  | "unknown";

export interface GuideConfirmResult {
  state: GuideSessionState;
  purchase: GuidePurchase | null;
  session: Stripe.Checkout.Session | null;
  /** True only for the call that flipped the row to paid; its one-time effects ran. */
  firstFlip: boolean;
}

export type GuideConfirmSource = "webhook" | "status" | "checkout";

/** Bounded, as pay to start's: the SDK's defaults are an 80 s timeout and two retries. */
const STRIPE_REQUEST = { timeout: 8_000, maxNetworkRetries: 1 } as const;

function sessionExpand(): string[] {
  return [...STRIPE_CHECKOUT_SESSION_EXPAND, "payment_intent.latest_charge"];
}

/** A PaymentIntent that will not complete without the buyer starting over. */
function intentGaveUp(intent: Stripe.PaymentIntent | null): boolean {
  return intent?.status === "requires_payment_method" || intent?.status === "canceled";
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

function result(
  state: GuideSessionState,
  purchase: GuidePurchase | null,
  session: Stripe.Checkout.Session | null,
  firstFlip = false
): GuideConfirmResult {
  return { state, purchase, session, firstFlip };
}

/** The state an already-settled row reports, whatever this one session did. */
function settledState(purchase: GuidePurchase): GuideSessionState | null {
  if (purchase.status === "refunded") return "refunded";
  if (purchase.status === "paid") return "paid";
  return null;
}

export async function confirmGuideSession({
  sessionId,
  source,
  stripe,
}: {
  sessionId: string;
  source: GuideConfirmSource;
  stripe: Stripe;
}): Promise<GuideConfirmResult> {
  const session = await stripe.checkout.sessions.retrieve(
    sessionId,
    { expand: sessionExpand() },
    STRIPE_REQUEST
  );
  if (session.metadata?.journey !== GUIDE_JOURNEY) return result("unknown", null, session);

  const purchaseId = Number(session.metadata?.purchaseId);
  const purchase = Number.isSafeInteger(purchaseId) ? await findPurchaseById(purchaseId) : null;
  const sessionPaid =
    session.status === "complete" &&
    (session.payment_status === "paid" || session.payment_status === "no_payment_required");

  if (!purchase) {
    if (sessionPaid) await alertPaidWithoutPurchase(session, source);
    return result("unknown", null, session);
  }

  if (session.status === "expired") {
    if (purchase.status === "pending" && purchase.stripe_session_id === session.id) {
      await markPurchaseExpired({ id: purchase.id, stripeSessionId: session.id });
      return result("expired", { ...purchase, status: "expired" }, session);
    }
    return result(settledState(purchase) ?? "expired", purchase, session);
  }
  if (session.status === "open") {
    return result(settledState(purchase) ?? "open", purchase, session);
  }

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

  // Complete but unpaid: a delayed method still settling, or one that failed. Read as "failed",
  // the checkout route opens a new session; as "processing", the status page waits.
  if (!sessionPaid) {
    const settled = settledState(purchase);
    if (settled) return result(settled, purchase, session);
    await readIntent();
    return result(intentGaveUp(intent) ? "failed" : "processing", purchase, session);
  }

  await readIntent();
  if (intent && intent.status !== "succeeded") {
    const pending = intent.status === "processing" || intent.status === "requires_action";
    return result(settledState(purchase) ?? (pending ? "processing" : "failed"), purchase, session);
  }

  if (purchase.status === "refunded") return result("refunded", purchase, session);

  // Refunded in full, or disputed, before anything confirmed it: the refund event found no row to
  // void (the payment intent is stamped only at confirmation), so this is the place to stop it.
  const charge = chargeOf(intent);
  if (purchase.status !== "paid" && charge && (charge.refunded || charge.disputed)) {
    await markPurchaseRefundedUnconfirmed({ id: purchase.id, paymentIntentId });
    logger.warn(
      { purchaseId: purchase.id, sessionId: session.id, source },
      "guide purchase: refunded or disputed before it was confirmed; not opening"
    );
    return result("refunded", { ...purchase, status: "refunded" }, session);
  }

  if (purchase.status === "paid") {
    const samePayment =
      purchase.stripe_session_id === session.id ||
      (!!paymentIntentId && purchase.stripe_payment_intent_id === paymentIntentId);
    if (!samePayment) await alertSecondPaidSession(purchase, session, source);
    return result("paid", purchase, session);
  }

  // Pending or expired, and this session is paid: a row pointing at another session (an older
  // one the buyer still paid, or one from a second tab) follows the money to this one first.
  if (purchase.stripe_session_id !== session.id || purchase.status === "expired") {
    await setPurchaseSession({ id: purchase.id, stripeSessionId: session.id });
  }

  const email = session.customer_details?.email?.trim().toLowerCase() || null;
  const isTest = isStaffEmail(email);
  const flipped = await markPurchasePaid({
    amountCents: typeof session.amount_total === "number" ? session.amount_total : null,
    currency: session.currency ?? null,
    customerEmail: email,
    id: purchase.id,
    isTest,
    paidAt: charge?.created
      ? new Date(charge.created * 1000).toISOString()
      : new Date().toISOString(),
    paymentIntentId,
  });

  if (!flipped) {
    // Another path flipped it first, or a refund got there: report what the row says now.
    const fresh = (await findPurchaseById(purchase.id)) ?? purchase;
    return result(settledState(fresh) ?? "processing", fresh, session);
  }

  logger.info(
    { purchaseId: flipped.id, sessionId: session.id, source },
    "guide purchase: payment confirmed"
  );
  const effects = { charge, isTest, purchase: flipped, session };
  scheduleAfterResponse("guide-first-payment", () => runGuideFirstPaymentEffects(effects));
  return result("paid", flipped, session, true);
}

/**
 * Once per purchase, on the flip to paid: the buyer's email with the private link, the #payments
 * line, the server-side purchase events, and the Radar and promotion lines the report's checkout
 * also sends. Each is independent; one failing never stops the others.
 */
export async function runGuideFirstPaymentEffects({
  charge,
  isTest,
  purchase,
  session,
}: {
  charge: Stripe.Charge | null;
  isTest: boolean;
  purchase: GuidePurchase;
  session: Stripe.Checkout.Session;
}): Promise<void> {
  const amountCents = purchase.amount_cents ?? session.amount_total ?? 0;
  const currency = (purchase.currency ?? session.currency ?? "EUR").toUpperCase();
  const amountText = guideEuros(amountCents);
  const email = purchase.customer_email;
  const promotion = getStripeCheckoutPromotionSummary(session);
  const internalTag = isTest ? ":test_tube: [internal] " : "";
  const metadata = session.metadata ?? {};
  const { name } = GUIDES[purchase.guide];

  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      logger.error({ err, purchaseId: purchase.id, step: name }, "guide purchase: effect failed");
    }
  };

  if (email) {
    await step("email", async () => {
      let sent = false;
      try {
        sent = await sendGuideConfirmationEmail({
          guide: purchase.guide,
          amountText,
          email,
          origin: metadata.origin ?? null,
          purchaseId: purchase.id,
          token: purchase.token,
        });
      } finally {
        if (!sent) {
          await notifySlack({
            channel: "ops",
            kind: "guide_confirmation_failed",
            text: `${internalTag}:warning: ${name}: the confirmation email for purchase #${purchase.id} (${escapeSlack(maskEmail(email))}) was not sent. It is their way to open the guide in another browser: send them the link by hand (docs/runbooks/GUIDE_PURCHASE.md).`,
            username: "ops_alerts",
            context: { purchaseId: purchase.id },
          });
        }
      }
    });
  } else {
    logger.warn({ purchaseId: purchase.id }, "guide purchase: no buyer email, nothing sent");
  }

  await step("slack", () =>
    notifySlack({
      channel: "payments",
      kind: "guide_paid",
      text: paidLine({ amountText, email, internalTag, promotion, purchase }),
      username: "payment_notification",
      context: { purchaseId: purchase.id },
    })
  );

  const promoParams = {
    promotion_code: promotion?.promotionCode ?? undefined,
    coupon_percent_off: promotion?.couponPercentOff ?? undefined,
    discount_amount: promotion?.discountAmount ?? undefined,
  };
  const params = {
    journey: GUIDE_JOURNEY,
    guide: purchase.guide,
    list_price: purchase.list_price_cents / 100,
    ...promoParams,
  };

  // Every sale, except one begun on the company's site without a yes to analytics (the route).
  if (metadata.measured !== "0") {
    await step("ga4", () =>
      sendGa4PurchaseEvent({
        clientId: metadata.gaClientId || null,
        sessionId: metadata.gaSessionId || null,
        consentGranted: metadata.gaAnalyticsConsent === "1",
        transactionId: session.id,
        value: amountCents / 100,
        currency,
        itemName: name,
        isTest,
        params,
      })
    );

    await step("posthog", () =>
      sendPosthogPurchaseEvent({
        email,
        anonDistinctId: metadata.posthogDistinctId || null,
        transactionId: session.id,
        value: amountCents / 100,
        currency,
        plan: GUIDE_JOURNEY,
        itemName: name,
        isTest,
        params: { ...params, purchase_id: purchase.id },
      })
    );
  }

  const riskLevel = charge?.outcome?.risk_level ?? null;
  if (riskLevel === "elevated" || riskLevel === "highest") {
    const icon = riskLevel === "highest" ? ":rotating_light:" : ":warning:";
    await step("radar", () =>
      notifySlack({
        channel: "ops",
        kind: `stripe_risk_${riskLevel}`,
        text: `${internalTag}${icon} Stripe Radar *${riskLevel}* risk on ${name} purchase #${purchase.id} (score ${charge?.outcome?.risk_score ?? "?"}). Review for a proactive refund.`,
        username: "ops_alerts",
      })
    );
  }

  if (promotion?.promotionCode) {
    await step("promo", () =>
      notifySlack({
        channel: "ops",
        kind: "promo_redeemed",
        text: `${internalTag}:tag: Promo *${escapeSlack(promotion.promotionCode ?? "")}* redeemed on ${name}, purchase #${purchase.id}`,
        username: "ops_alerts",
      })
    );
  }

  if (email) {
    await step("duplicate", async () => {
      const duplicate = await findRecentPaidGuideDuplicate({
        customerEmail: email,
        guide: purchase.guide,
        excludeId: purchase.id,
        since: new Date(Date.now() - DUPLICATE_WINDOW_MS),
      });
      if (!duplicate) return;
      await notifySlack({
        channel: "ops",
        kind: "guide_double_payment",
        text: `${internalTag}:warning: ${name}: ${escapeSlack(maskEmail(email))} paid twice within 48 hours (purchases #${duplicate.id} and #${purchase.id}). Each opens the guide through its own link; refund one if they ask (docs/runbooks/GUIDE_PURCHASE.md).`,
        username: "ops_alerts",
        context: { purchaseId: purchase.id },
      });
    });
  }
}

function paidLine({
  amountText,
  email,
  internalTag,
  promotion,
  purchase,
}: {
  amountText: string;
  email: string | null;
  internalTag: string;
  promotion: ReturnType<typeof getStripeCheckoutPromotionSummary>;
  purchase: GuidePurchase;
}): string {
  const traffic = classifyTraffic(purchase.utm_tracker);
  const via = [traffic.source, traffic.campaign].filter(Boolean).map((v) => escapeSlack(v ?? ""));
  const report = purchase.utm_tracker?.includes('"place":"libido-report"')
    ? ", from the Libido Blueprint's report"
    : "";
  const parts = [
    `${internalTag}:moneybag: ${GUIDES[purchase.guide].name}: *${amountText}* paid`,
    email ? escapeSlack(maskEmail(email)) : "no email",
    (via.length > 0 ? `${traffic.bucket} (${via.join(" / ")})` : traffic.bucket) + report,
  ];
  if (purchase.amount_cents !== purchase.list_price_cents) {
    parts.push(
      `list ${guideEuros(purchase.list_price_cents)}${
        promotion?.promotionCode ? `, code ${escapeSlack(promotion.promotionCode)}` : ""
      }`
    );
  }
  parts.push(`purchase #${purchase.id}`);
  return parts.join(" · ");
}

async function alertPaidWithoutPurchase(
  session: Stripe.Checkout.Session,
  source: GuideConfirmSource
): Promise<void> {
  logger.error({ sessionId: session.id, source }, "guide purchase: paid session has no purchase");
  const sold = GUIDE_IDS.find((id) => id === session.metadata?.guide);
  await notifySlack({
    channel: "ops",
    kind: "guide_paid_without_purchase",
    text: `:rotating_light: ${sold ? GUIDES[sold].name : "Guide"}: session \`${escapeSlack(session.id)}\` is paid (${escapeSlack(
      String(session.amount_total ?? "?")
    )} cents) but no purchase row matches it (purchaseId \`${escapeSlack(
      String(session.metadata?.purchaseId ?? "none")
    )}\`). The buyer cannot open the guide: refund, or add the row by hand. Seen by ${source}.`,
    username: "ops_alerts",
  }).catch(() => undefined);
}

async function alertSecondPaidSession(
  purchase: GuidePurchase,
  session: Stripe.Checkout.Session,
  source: GuideConfirmSource
): Promise<void> {
  logger.warn(
    { purchaseId: purchase.id, sessionId: session.id, source },
    "guide purchase: a second paid session for one purchase"
  );
  await notifySlack({
    channel: "ops",
    kind: "guide_second_paid_session",
    text: `:warning: ${GUIDES[purchase.guide].name}: purchase #${purchase.id} was already paid, and session \`${escapeSlack(
      session.id
    )}\` paid for it again (${escapeSlack(String(session.amount_total ?? "?"))} cents). Refund the second payment in Stripe.`,
    username: "ops_alerts",
  }).catch(() => undefined);
}
