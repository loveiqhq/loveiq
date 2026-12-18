import Stripe from "stripe";
import { isStaffEmail } from "@shared/env/staff-email";
import { supabaseRestUrl } from "@shared/env/supabase-urls";
import { fromAddress, getMailer, sesKeysSet, type Mailer } from "@shared/emails/mailer";
import { getBreaker } from "@shared/http/circuit-breaker";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { notifySlack, maskEmail, escapeSlack } from "@shared/observability/slack";
import { reportAllEmail } from "@features/report/server/emails/report-all";
import { reportAllBEmail } from "@features/report/server/emails/report-all-b";
import { reportCoreEmail } from "@features/report/server/emails/report-core";
import { reportEssentialsEmail } from "@features/report/server/emails/report-essentials";
import { reportFullEmail } from "@features/report/server/emails/report-full";
import { reportFullBEmail } from "@features/report/server/emails/report-full-b";
import { initialUnlockEmail } from "@features/report/server/emails/initial-unlock";
import {
  coreUnlockedEmail,
  fullUnlockedEmail,
  withShareOpen,
} from "@features/email-journeys/emails/purchase";
import { EMAIL_STAGES, isEmailSwitchOn } from "@features/email-journeys/logic/catalog";
import { partnerCodeEmail } from "@features/report/server/emails/nurture/partner-code";
import { getCouponIdForStage, mintUserPromoCode } from "@features/checkout/server/promoCodes";
import { emailExperimentTags, pickEmailVariant } from "@shared/emails/ab-variant";
import { buildUnsubscribeUrl, UNSUBSCRIBE_CAMPAIGNS } from "@shared/emails/unsubscribe-token";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import {
  getPurchaseTitle,
  isReportPurchasePlanId,
  PRICING_CATALOG,
  type ReportPurchasePlanId,
} from "./reportPurchase";
import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";
import { PAY_TO_START_JOURNEY } from "@features/pay-to-start/logic/journey";
import { INITIAL_UNLOCK_PLAN, isInitialUnlockPlan } from "@features/report/logic/initialUnlock";
import {
  INITIAL_UNLOCK_GIFT,
  INITIAL_UNLOCK_TITLE,
} from "@features/report/logic/initialUnlockGate";
import { offerDefinitionOf } from "@features/pay-to-start/logic/offer";
import {
  confirmPayToStartSession,
  type ConfirmResult,
  type ConfirmSource,
} from "@features/pay-to-start/server/confirm";
import {
  findEntitlementByPaymentIntent,
  restoreDisputedEntitlement,
  setEntitlementPaymentId,
  voidEntitlementByPaymentIntent,
  type Entitlement,
} from "@features/pay-to-start/server/entitlement";
import { GUIDE_JOURNEY } from "@features/guide-purchase/logic/journey";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import {
  findPurchaseByPaymentIntent,
  restorePurchaseByPaymentIntent,
  voidPurchaseByPaymentIntent,
} from "@features/guide-purchase/server/purchase";
import { LIBIDO_JOURNEY } from "@features/libido-blueprint/logic/payment";
import {
  confirmLibidoSession,
  syncLibidoDispute,
  syncLibidoRefund,
} from "@features/libido-blueprint/server/confirm";

let _resend: Mailer | null = null;
function getResend(): Mailer | null {
  if (!sesKeysSet()) return null;
  if (!_resend) _resend = getMailer();
  return _resend;
}

// Defensive shape check for `event.data.object`. Stripe's webhook event
// `event.data.object` is loosely typed; before casting to a domain shape, make
// sure the payload at least looks like a Stripe object so we surface a clean
// error instead of throwing on a deeply-nested undefined.
function isStripeObjectShape(value: unknown): value is { id?: string; object?: string } {
  return typeof value === "object" && value !== null;
}

// Stripe error objects can include customer email, payment method last4, and
// other PII not covered by the global pino redact path list. Strip them down
// to a safe shape before logging.
function sanitizeError(error: unknown): Record<string, string | undefined> {
  if (error instanceof Error) {
    const stripeCode = (error as { code?: string }).code;
    return {
      name: error.name,
      message: error.message,
      ...(typeof stripeCode === "string" ? { code: stripeCode } : {}),
    };
  }
  return { name: "UnknownError" };
}

async function lookupRecipientForSubmission(submissionId: number): Promise<{
  email: string | null;
  firstName: string | null;
  utmTracker: string | null;
  /** When the survey was finished: Pricing 3.0's arm is named only for a survey before its end. */
  submittedAt: string | null;
}> {
  const none = { email: null, firstName: null, utmTracker: null, submittedAt: null };
  try {
    // The receipt's address comes from here, so this reads only the survey and its user. The
    // E07 arm, which only the Slack post needs, has a read of its own (lookupGiftArm): a
    // failing embed here would have cost the buyer their receipt.
    const response = await supabaseServiceFetch(
      `/rest/v1/survey_submission?id=eq.${submissionId}&select=utm_tracker,created_date_time,` +
        `app_user!fk_survey_submission_user(email,first_name)&limit=1`
    );
    if (!response.ok) return none;

    const rows = (await response.json()) as Array<{
      utm_tracker?: string | null;
      created_date_time?: string | null;
      app_user?: { email?: string | null; first_name?: string | null } | null;
    }>;
    const user = rows[0]?.app_user;
    return {
      email: user?.email?.toLowerCase().trim() || null,
      firstName: user?.first_name?.trim() || null,
      utmTracker: rows[0]?.utm_tracker ?? null,
      submittedAt: rows[0]?.created_date_time ?? null,
    };
  } catch (err) {
    logger.warn({ err, submissionId }, "lookupRecipientForSubmission failed");
    return none;
  }
}

/** The report's E07 gift email arm, for the purchase's Slack post only. Best effort: null on any failure. */
async function lookupGiftArm(submissionId: number): Promise<string | null> {
  try {
    const response = await supabaseServiceFetch(
      `/rest/v1/personal_report?survey_submission_id=eq.${submissionId}&select=initial_gift_arm&limit=1`
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{ initial_gift_arm?: string | null }>;
    return rows[0]?.initial_gift_arm ?? null;
  } catch (err) {
    logger.warn({ err, submissionId }, "lookupGiftArm failed");
    return null;
  }
}

// classifyTraffic moved to features/attribution/server/traffic.ts so the survey
// notification can share it. Imported for local use here and re-exported, because
// the existing tests (and any other caller) import it from this module.
import { journeyFromPurchase } from "@features/attribution/server/journey";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { refreshJourneyMessage } from "@features/attribution/server/journey-message";
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";
import { buildJourneyMessage } from "@features/attribution/server/slack-journey";
import { classifyTraffic, readGateRevealStamp } from "@features/attribution/server/traffic";

export { classifyTraffic };

/**
 * What a report checkout can sell: a report plan, or the initial unlock (EUR 1.99, the
 * pre-unlock gate's), which is access only and holds no tier (initialUnlock.ts).
 */
type FulfilledPlan = ReportPurchasePlanId | typeof INITIAL_UNLOCK_PLAN;

async function notifySlackPurchase({
  amount,
  archetype,
  basePriceBucket,
  countryTier,
  currency,
  deviceType,
  email,
  experimentGroup,
  firstName,
  giftArm,
  internal,
  paymentId,
  plan,
  purchaseTitle,
  submissionId,
  submittedAt,
  utmTracker,
}: {
  amount: number | null;
  archetype: string | null;
  basePriceBucket: string | null;
  countryTier: string | null;
  currency: string | null;
  deviceType: string | null;
  email: string | null;
  experimentGroup: string | null;
  firstName: string | null;
  /** The report's E07 gift email arm, when drawn. */
  giftArm: string | null;
  /** `isInternalPayment` — the verdict `is_test` and the ops lines' tag carry. */
  internal: boolean;
  paymentId: number;
  plan: FulfilledPlan;
  /**
   * What was bought, as the receipt reads it (`getPurchaseTitle`). The plan's own title
   * said "Only Your Highest Archetype" for a single report bought for another archetype.
   */
  purchaseTitle: string;
  submissionId: number;
  /** When the survey was finished (`survey_submission.created_date_time`). */
  submittedAt: string | null;
  utmTracker: string | null;
}) {
  const planLabel = purchaseTitle;
  const formattedAmount =
    typeof amount === "number" && Number.isFinite(amount)
      ? `${(currency ?? "EUR").toUpperCase()} ${amount.toFixed(2)}`
      : null;

  // Built from the Stripe session metadata already in hand — a frozen snapshot of
  // what this buyer actually experienced. Deliberately no extra queries: this runs
  // inside the webhook, and re-reading would add latency while telling us nothing
  // the session does not already carry.
  const journey = journeyFromPurchase({
    submissionId,
    firstName,
    email,
    internal,
    utmTracker,
    experimentGroup,
    basePriceBucket,
    deviceType,
    countryTier,
    amount,
    currency,
    plan,
    submittedAt,
    giftArm,
  });

  const message = buildJourneyMessage(journey, {
    kind: "purchase",
    planLabel,
    // all_reports covers every archetype, so naming one would be misleading.
    archetype: plan === "all_reports" ? null : archetype,
    amountText: formattedAmount,
  });

  logger.info(
    {
      paymentId,
      plan,
      submissionId,
      blocks: message.blocks.length,
      payloadChars: message.size,
      trimmed: message.trimmed,
      arms: journey.arms,
    },
    "Sending Slack purchase notification"
  );

  await notifySlack({
    channel: "payments",
    kind: "purchase",
    text: message.text,
    blocks: message.blocks,
    username: "payment_notification",
    context: { paymentId, plan, submissionId },
  });

  // Also fill in the ORIGINAL survey-completion message, so the rail there reaches
  // "Paid" instead of staying frozen at the moment the survey was submitted. This
  // is the money ping's counterpart in the survey channel, not a duplicate of it.
  // Never throws, and skips itself when the Slack bot is not configured.
  scheduleAfterResponse("journey-message-paid", async () => {
    await refreshJourneyMessage(submissionId, "paid");
  });
}

async function lookupReportTokenForSubmission(submissionId: number): Promise<string | null> {
  try {
    const response = await supabaseServiceFetch(
      `/rest/v1/report_access_token?survey_submission_id=eq.${submissionId}&select=token&order=created_at.desc&limit=1`
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{ token?: string | null }>;
    return rows[0]?.token ?? null;
  } catch (err) {
    logger.warn({ err, submissionId }, "lookupReportTokenForSubmission failed");
    return null;
  }
}

async function sendPurchaseEmail({
  plan,
  reportTokenOverride,
  submissionId,
  unlockedArchetype,
  paidCents = null,
}: {
  plan: FulfilledPlan;
  reportTokenOverride: string | null;
  submissionId: number;
  unlockedArchetype?: string | null;
  /** What the session took, for U1's "Paid €X" (the price test's readers choose it). */
  paidCents?: number | null;
}): Promise<void> {
  if (
    plan !== "essentials" &&
    plan !== "full_report" &&
    plan !== "all_reports" &&
    plan !== "core" &&
    plan !== INITIAL_UNLOCK_PLAN
  ) {
    return;
  }

  const resend = getResend();
  if (!resend) {
    logger.warn({ plan, submissionId }, "SES keys missing — skipping purchase email");
    return;
  }

  const recipient = await lookupRecipientForSubmission(submissionId);
  if (!recipient.email) {
    logger.warn({ plan, submissionId }, "No recipient email for purchase — skipping");
    return;
  }

  const reportToken = reportTokenOverride || (await lookupReportTokenForSubmission(submissionId));
  const siteUrl = getEmailSiteUrl();
  // `from=email` tags every report link we send so the report page can apply
  // the email-return UX rules (see resolveReportPaywallCohort). Recipients here
  // are already paid, so the arm is moot for them, but the tag keeps all of our
  // report links uniform. buildArchetypeReportUrl appends `&archetype=` safely
  // because the `?` is already present.
  const reportUrl = tagEmailLink(
    reportToken
      ? `${siteUrl}/report/${encodeURIComponent(reportToken)}?from=email`
      : `${siteUrl}/report?from=email`,
    EMAIL_LINKS.receipt
  );

  // Purchase confirmations are transactional — they ship regardless of
  // marketing preferences. The unsubscribe link still flows through for
  // CAN-SPAM / RFC 8058 compliance; future marketing emails honor the
  // suppression list elsewhere.
  const unsubSecret = process.env.UNSUBSCRIBE_SECRET;
  const unsubscribeUrl = unsubSecret
    ? buildUnsubscribeUrl(
        recipient.email,
        siteUrl,
        unsubSecret,
        isInitialUnlockPlan(plan)
          ? UNSUBSCRIBE_CAMPAIGNS.initialUnlocked
          : UNSUBSCRIBE_CAMPAIGNS.reportUnlocked
      )
    : undefined;

  // The initial unlock (E06), essentials and core each have a single template;
  // full_report and all_reports run an A/B copy test. Variant is deterministic per recipient (hashed email)
  // so retries and dashboards stay consistent. Core lists the buyer's unlocked
  // top matches, so resolve them here (best-effort — a miss falls back to a
  // single report CTA inside the template).
  const coreArchetypes =
    plan === "core" ? await lookupTopThreeArchetypesForSubmission(submissionId) : undefined;
  /**
   * `essentials` and `core` are NOT under test — they have one template, and the
   * "a" here is a default, not an arm. Tagging them as an experiment would put a
   * one-armed test in the results with a 100% share and no comparison, which
   * reads as a winner.
   */
  /**
   * The reworked emails (features/email-journeys), each behind its switch: U1 for the EUR 1.99
   * unlock, C1 for a full report bought for the reader's own archetype (one bought from another
   * archetype's tile keeps today's email, which names it). With the switch on: one email, no
   * A/B, and the `stage` and `sub` tags that keep its delivery, opens and clicks per reader.
   */
  const redesign = isInitialUnlockPlan(plan)
    ? (await isEmailSwitchOn("u1"))
      ? EMAIL_STAGES.u1
      : null
    : plan === "full_report" &&
        (await isEmailSwitchOn("c1")) &&
        (!unlockedArchetype ||
          unlockedArchetype === (await lookupPrimaryArchetypeForSubmission(submissionId)))
      ? EMAIL_STAGES.c1
      : null;
  const purchaseExperiment =
    redesign || plan === "essentials" || plan === "core" || isInitialUnlockPlan(plan)
      ? null
      : `purchase-${plan}`;
  const variant = purchaseExperiment ? pickEmailVariant(recipient.email, purchaseExperiment) : "a";

  // The A copy (Figma 1382:2556) names no archetype, because on the main path the
  // reader buys their own ("Only Your Highest Archetype"); one bought from another
  // archetype's tile still names it.
  const fullReportArchetypeA =
    plan === "full_report" &&
    variant === "a" &&
    unlockedArchetype &&
    unlockedArchetype === (await lookupPrimaryArchetypeForSubmission(submissionId))
      ? null
      : (unlockedArchetype ?? null);

  const tpl =
    redesign === EMAIL_STAGES.u1
      ? coreUnlockedEmail({
          firstName: recipient.firstName,
          reportUrl,
          siteUrl,
          unsubscribeUrl,
          paidCents,
        })
      : redesign === EMAIL_STAGES.c1
        ? fullUnlockedEmail({
            firstName: recipient.firstName,
            reportUrl,
            shareUrl: withShareOpen(reportUrl),
            siteUrl,
            unsubscribeUrl,
          })
        : isInitialUnlockPlan(plan)
          ? initialUnlockEmail({
              firstName: recipient.firstName,
              reportUrl,
              siteUrl,
              unsubscribeUrl,
            })
          : plan === "all_reports"
            ? variant === "b"
              ? reportAllBEmail({
                  firstName: recipient.firstName,
                  reportUrl,
                  siteUrl,
                  unsubscribeUrl,
                })
              : reportAllEmail({
                  firstName: recipient.firstName,
                  reportUrl,
                  siteUrl,
                  unsubscribeUrl,
                })
            : plan === "core"
              ? reportCoreEmail({
                  firstName: recipient.firstName,
                  reportUrl,
                  siteUrl,
                  archetypes: coreArchetypes,
                  unsubscribeUrl,
                })
              : plan === "essentials"
                ? reportEssentialsEmail({
                    firstName: recipient.firstName,
                    reportUrl,
                    siteUrl,
                    unlockedArchetype: unlockedArchetype ?? null,
                    unsubscribeUrl,
                  })
                : variant === "b"
                  ? reportFullBEmail({
                      firstName: recipient.firstName,
                      reportUrl,
                      siteUrl,
                      unlockedArchetype: unlockedArchetype ?? null,
                      unsubscribeUrl,
                    })
                  : reportFullEmail({
                      firstName: recipient.firstName,
                      reportUrl,
                      siteUrl,
                      unlockedArchetype: fullReportArchetypeA,
                      unsubscribeUrl,
                    });

  try {
    const { error } = await Promise.race([
      resend.emails.send({
        from: fromAddress(),
        to: recipient.email,
        replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        // Echoed back on every Resend webhook: `exp` and `arm` count the A/B test per day,
        // `stage` and `sub` keep this email's own events per reader (email_message_event).
        tags: redesign
          ? [
              { name: "template", value: redesign },
              { name: "stage", value: redesign },
              { name: "sub", value: String(submissionId) },
            ]
          : [
              { name: "template", value: `receipt_${plan}` },
              ...(purchaseExperiment ? emailExperimentTags(purchaseExperiment, variant) : []),
              { name: "stage", value: `receipt_${plan}` },
              { name: "sub", value: String(submissionId) },
            ],
        headers: {
          "X-LoveIQ-Variant": variant,
          ...(unsubscribeUrl && {
            "List-Unsubscribe": `<${unsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          }),
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Email send timeout")), 8_000)
      ),
    ]);
    if (error) {
      logger.error({ error, plan, submissionId, variant }, "Purchase email send failed");
    } else {
      logger.info({ plan, submissionId, variant }, "Purchase email sent");
    }
  } catch (err) {
    logger.error({ err, plan, submissionId, variant }, "Purchase email error");
  }
}
import {
  STRIPE_CHECKOUT_SESSION_EXPAND,
  getStripeCheckoutPromotionSummary,
  getStripeServerClient,
} from "./stripeCheckout";
import {
  ensurePersonalReportForSubmission,
  resolveSubmissionAccessContext,
  revokeArchetypeTiers,
  unlockAllArchetypesForPersonalReport,
  upsertArchetypeTierForPersonalReport,
  type ArchetypeTier,
} from "@features/report/server/personalReport";
import {
  isArchetypeName,
  KNOWN_ARCHETYPES,
  normalizeArchetypeName,
} from "@features/report/server/archetypeSlug";
import { markReportPriceQuotePurchased } from "@features/pricing/logic/reportPricing";

const SUPABASE_TIMEOUT_MS = 8_000;

// Partner code (tier-3 "For you & your partner") validity window. Longer than
// the post-call grant because the partner has to take the full assessment
// before they can redeem it.
const PARTNER_CODE_EXPIRY_DAYS = 30;

/**
 * Tier-3 only: mint a one-time 100%-off code the buyer can hand to a partner,
 * store it on the buyer's full_report quote (the code carrier), and email it.
 *
 * Redemption is DIFFERENT from nurture codes: the partner is a different person,
 * so the code is NOT wired into a `?promo=` link (owner-scoped resolveNurturePromo
 * would never match them). Instead the partner types it on Stripe's hosted page,
 * which checkout-session enables via `allow_promotion_codes` whenever no owner
 * promo is present. Stripe's `max_redemptions:1` + expiry are the guards.
 *
 * Idempotent + best-effort: never re-mints if a partner code already exists, and
 * every failure degrades to a log (the tier-3 unlock itself already succeeded).
 */
async function mintAndEmailPartnerCode({
  submissionId,
  email,
  firstName,
}: {
  submissionId: number;
  email: string | null;
  firstName: string | null;
}): Promise<void> {
  const couponId = getCouponIdForStage("partner");
  if (!couponId) {
    logger.error(
      { submissionId },
      "Partner code NOT minted — STRIPE_COUPON_100 not configured (tier-3 paid feature broken)"
    );
    return;
  }

  // Any quote row for this submission can carry the per-user partner code
  // (metadata.nurturePromoCodes) — resolveNurturePromo scans ALL of a
  // submission's quotes at redemption. Tier-3 buyers purchased `all_reports`, so
  // filtering to `full_report` risked finding no row (partner code never minted).
  // Take the newest quote, which is guaranteed to exist (the purchased
  // all_reports quote at minimum).
  let quote: { id: number; metadata: Record<string, unknown> | null } | null = null;
  try {
    const res = await supabaseServiceFetch(
      `/rest/v1/report_price_quote?survey_submission_id=eq.${submissionId}&select=id,metadata&order=id.desc&limit=1`
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{
        id: number;
        metadata: Record<string, unknown> | null;
      }>;
      quote = rows[0] ?? null;
    }
  } catch (err) {
    logger.warn({ err, submissionId }, "Partner code: quote lookup failed");
  }
  if (!quote) {
    logger.error({ submissionId }, "Partner code: no quote row to carry the code");
    return;
  }

  const existingCodes =
    (quote.metadata?.nurturePromoCodes as Record<string, { code?: string }> | undefined) ?? {};
  if (existingCodes.partner?.code) return; // already granted — do not re-mint/re-email

  const minted = await mintUserPromoCode({
    percentOff: 100,
    couponId,
    expiresAtSec: Math.floor(Date.now() / 1000) + PARTNER_CODE_EXPIRY_DAYS * 24 * 3600,
  });
  if (!minted) {
    logger.error({ submissionId }, "Partner code: mint failed");
    return;
  }

  const nextMetadata: Record<string, unknown> = {
    ...(quote.metadata ?? {}),
    nurturePromoCodes: {
      ...existingCodes,
      partner: {
        code: minted.code,
        stripePromotionCodeId: minted.stripePromotionCodeId,
        percentOff: minted.percentOff,
        expiresAt: minted.expiresAt,
      },
    },
  };
  try {
    const patch = await supabaseServiceFetch(`/rest/v1/report_price_quote?id=eq.${quote.id}`, {
      body: JSON.stringify({
        metadata: nextMetadata,
        updated_date_time: new Date().toISOString(),
      }),
      headers: { Prefer: "return=minimal" },
      method: "PATCH",
    });
    if (!patch.ok) {
      // Non-fatal: the Stripe code is valid regardless; losing the DB copy only
      // disables the buyer-side ?promo= convenience (partner types it anyway).
      logger.error({ status: patch.status, submissionId }, "Partner code: metadata write failed");
    }
  } catch (err) {
    logger.error({ err, submissionId }, "Partner code: metadata write threw");
  }

  const resend = getResend();
  if (!resend || !email) return;
  const siteUrl = getEmailSiteUrl();
  const ctaUrl = `${siteUrl}/survey?utm_source=email&utm_medium=purchase&utm_campaign=partner_code`;
  const unsubSecret = process.env.UNSUBSCRIBE_SECRET;
  const unsubscribeUrl = unsubSecret
    ? buildUnsubscribeUrl(email, siteUrl, unsubSecret, UNSUBSCRIBE_CAMPAIGNS.reportUnlocked)
    : undefined;
  const tpl = partnerCodeEmail({
    firstName,
    ctaUrl,
    promoCode: minted.code,
    siteUrl,
    unsubscribeUrl,
  });
  try {
    const { error } = await resend.emails.send({
      from: fromAddress(),
      to: email,
      replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      tags: [{ name: "template", value: "partner_code" }],
      headers: {
        "X-LoveIQ-Stage": "partner",
        ...(unsubscribeUrl && {
          "List-Unsubscribe": `<${unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }),
      },
    });
    if (error) logger.error({ error, submissionId }, "Partner code email send failed");
    else logger.info({ submissionId }, "Partner code email sent");
  } catch (err) {
    logger.error({ err, submissionId }, "Partner code email error");
  }
}

interface ServiceFetchOptions {
  body?: string;
  headers?: Record<string, string>;
  method?: string;
  timeoutMs?: number;
}

type PaymentStatus = "canceled" | "disputed" | "failed" | "refunded" | "succeeded";

function getSupabaseServiceConfig() {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("supabase_not_configured");
  }

  return { serviceRoleKey, url };
}

async function supabaseServiceFetch(path: string, options: ServiceFetchOptions = {}) {
  const { url, serviceRoleKey } = getSupabaseServiceConfig();
  const { method = "GET", body, headers = {}, timeoutMs = SUPABASE_TIMEOUT_MS } = options;

  return getBreaker("supabase").fire(() =>
    fetchWithTimeout(`${url}${path}`, {
      body,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      method,
      timeoutMs,
    })
  );
}

/**
 * A Core Archetype paid on a report that already held it for free (Pre-unlock): E07's gift, or
 * EUR 0 chosen on the price test's "Choose your price" page (`priceOption: "free"`). A checkout
 * opened before that and paid after it bought nothing new. Said to #ops, to be refunded by hand.
 * It never holds the fulfillment up, and a lookup that fails says nothing.
 */
async function alertIfPaidAfterGift(
  personalReportId: number,
  paymentIntentId: string | null,
  internalTag: string,
  amount: number
) {
  try {
    const res = await supabaseServiceFetch(
      `/rest/v1/payment?personal_report_id=eq.${personalReportId}&or=(metadata->>gifted.eq.${INITIAL_UNLOCK_GIFT},metadata->>priceOption.eq.free)&select=id&limit=1`
    );
    if (!res.ok || ((await res.json()) as unknown[]).length === 0) return;
    await notifySlack({
      channel: "ops",
      kind: "initial_paid_after_gift",
      // The payment intent first: Slack's dedupe reads the first 100 characters.
      text: `${internalTag}:warning: Refund \`${escapeSlack(paymentIntentId ?? "?")}\`: a €${amount.toFixed(2)} Core Archetype paid on report ${personalReportId} after it was already open for free (E07's gift or €0 chosen).`,
      username: "ops_alerts",
    });
  } catch (err) {
    logger.warn({ err, personalReportId }, "initial unlock: the check for an E07 gift failed");
  }
}

function normalizePlan(value: unknown): ReportPurchasePlanId | null {
  return typeof value === "string" && isReportPurchasePlanId(value) ? value : null;
}

/**
 * Defensive fallback for webhook fulfillment: when a per-archetype plan
 * (essentials/full_report) arrives without a valid `archetype` metadata
 * field — e.g. an older client built before the per-archetype refactor —
 * resolve the buyer's primary archetype from `scoring_result` so the tier
 * write still lands. Returns null if scoring isn't available; the caller
 * logs and skips the tier write in that case.
 */
export async function lookupPrimaryArchetypeForSubmission(
  submissionId: number
): Promise<string | null> {
  try {
    const response = await supabaseServiceFetch(
      `/rest/v1/scoring_result?survey_submission_id=eq.${submissionId}&select=primary_archetype,v5_primary_archetype&limit=1`
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{
      primary_archetype: string | null;
      v5_primary_archetype: string | null;
    }>;
    const row = rows[0];
    if (!row) return null;
    const candidate = row.v5_primary_archetype ?? row.primary_archetype;
    return typeof candidate === "string" && isArchetypeName(candidate) ? candidate : null;
  } catch (err) {
    // eslint-disable-next-line no-secrets/no-secrets -- log message, not a secret
    logger.warn({ err, submissionId }, "lookupPrimaryArchetypeForSubmission failed");
    return null;
  }
}

/**
 * The buyer's TOP 3 archetypes by V5 match % — the "core" tier unlocks all
 * three at full_report tier. Ranked from scoring_result.v5_percentages (falls
 * back to v4 percentages). Returns [] when scoring isn't available.
 */
async function lookupTopThreeArchetypesForSubmission(submissionId: number): Promise<string[]> {
  try {
    const response = await supabaseServiceFetch(
      `/rest/v1/scoring_result?survey_submission_id=eq.${submissionId}&select=v5_percentages,percentages&limit=1`
    );
    if (!response.ok) return [];
    const rows = (await response.json()) as Array<{
      v5_percentages: Record<string, number> | null;
      percentages: Record<string, number> | null;
    }>;
    const pct = rows[0]?.v5_percentages ?? rows[0]?.percentages ?? {};
    return Object.entries(pct)
      .filter(([name, value]) => isArchetypeName(name) && typeof value === "number")
      .sort((a, b) => (b[1] as number) - (a[1] as number))
      .slice(0, 3)
      .map(([name]) => name);
  } catch (err) {
    logger.warn({ err, submissionId }, "top-archetypes lookup failed");
    return [];
  }
}

function toAmount(value: number | null | undefined) {
  if (typeof value !== "number") return null;
  return value / 100;
}

function toIsoDate(epochSeconds: number | null | undefined) {
  if (typeof epochSeconds !== "number" || !Number.isFinite(epochSeconds)) {
    return new Date().toISOString();
  }

  return new Date(epochSeconds * 1000).toISOString();
}

function getMetadataString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function getChargeDetails(charge: Stripe.Charge | null) {
  if (!charge) {
    return {
      cardBrand: null,
      cardExpMonth: null,
      cardExpYear: null,
      cardLast4: null,
      failureCode: null,
      failureMessage: null,
      paymentMethodType: null,
      receiptUrl: null,
      // R-04: Stripe Radar fields. risk_level is the bucketed assessment
      // (normal | elevated | highest), risk_score is the underlying 0-100.
      // We persist both onto metadata so post-hoc analysis is possible even
      // for charges that fulfilled normally, and we Slack-alert at write
      // time when risk_level is elevated/highest.
      riskLevel: null as string | null,
      riskScore: null as number | null,
    };
  }

  const paymentMethodDetails = charge.payment_method_details;
  const card = paymentMethodDetails?.type === "card" ? paymentMethodDetails.card : null;

  return {
    cardBrand: card?.brand ?? null,
    cardExpMonth: card?.exp_month ?? null,
    cardExpYear: card?.exp_year ?? null,
    cardLast4: card?.last4 ?? null,
    failureCode: charge.failure_code ?? null,
    failureMessage: charge.failure_message ?? null,
    paymentMethodType: paymentMethodDetails?.type ?? null,
    receiptUrl: charge.receipt_url ?? null,
    riskLevel: charge.outcome?.risk_level ?? null,
    riskScore: charge.outcome?.risk_score ?? null,
  };
}

async function upsertWebhookEventRecord({
  event,
  paymentId,
  processed,
  processingError,
  stripePaymentIntentId,
}: {
  event: Stripe.Event;
  paymentId?: number | null;
  processed: boolean;
  processingError?: string | null;
  stripePaymentIntentId?: string | null;
}) {
  const lookupResponse = await supabaseServiceFetch(
    `/rest/v1/payment_webhook_event?stripe_event_id=eq.${encodeURIComponent(event.id)}&select=id&limit=1`
  );

  if (!lookupResponse.ok) {
    throw new Error("payment_webhook_event_lookup_failed");
  }

  const lookupRows = (await lookupResponse.json()) as Array<{ id: number }>;

  const payload = {
    event_data: JSON.parse(JSON.stringify(event.data.object)) as Record<string, unknown>,
    event_type: event.type,
    payment_id: typeof paymentId === "number" ? paymentId : null,
    processed,
    processed_at: processed ? new Date().toISOString() : null,
    processing_error: processingError ?? null,
    received_at: new Date().toISOString(),
    stripe_event_id: event.id,
    stripe_payment_intent_id: stripePaymentIntentId ?? null,
  };

  if (lookupRows[0]?.id) {
    const updateResponse = await supabaseServiceFetch(
      `/rest/v1/payment_webhook_event?id=eq.${lookupRows[0].id}`,
      {
        body: JSON.stringify(payload),
        headers: { Prefer: "return=minimal" },
        method: "PATCH",
      }
    );

    if (!updateResponse.ok) {
      throw new Error("payment_webhook_event_update_failed");
    }

    return lookupRows[0].id;
  }

  const createResponse = await supabaseServiceFetch("/rest/v1/payment_webhook_event", {
    body: JSON.stringify(payload),
    headers: { Prefer: "return=representation" },
    method: "POST",
  });

  if (!createResponse.ok) {
    // Concurrent webhook retries may race past the lookup above and both attempt
    // to insert. The unique index on stripe_event_id collapses one of them with
    // a 409 Conflict — treat as already-recorded rather than retrying.
    if (createResponse.status === 409) {
      return null;
    }
    throw new Error("payment_webhook_event_create_failed");
  }

  const createdRows = (await createResponse.json()) as Array<{ id: number }>;
  return createdRows[0]?.id ?? null;
}

async function fetchWebhookEventRecord(stripeEventId: string) {
  const response = await supabaseServiceFetch(
    `/rest/v1/payment_webhook_event?stripe_event_id=eq.${encodeURIComponent(stripeEventId)}&select=id,payment_id,processed&limit=1`
  );

  if (!response.ok) {
    throw new Error("payment_webhook_event_lookup_failed");
  }

  const rows = (await response.json()) as Array<{
    id: number;
    payment_id: number | null;
    processed: boolean | null;
  }>;

  return rows[0] ?? null;
}

/**
 * Whether a payment wrote the report's own payment fields (personal_report.payment_id,
 * payment_status, price) when it was fulfilled, so its refund or chargeback writes them too,
 * as before the gate. Every report plan does, and so does pay to start's EUR 1.99 (journey
 * pay_to_start, applyPayToStartEntitlement). The gate's EUR 1.99 and E07's gift are access
 * only and never do: taking one back must not mark a report bought in full "refunded".
 */
function wroteReportPaymentFields(metadata: Record<string, unknown> | null | undefined): boolean {
  return !isInitialUnlockPlan(metadata?.plan) || metadata?.journey === PAY_TO_START_JOURNEY;
}

/** A payment row found again; `metadata.plan` tells an initial unlock's refund apart. */
interface ExistingPaymentRow {
  id: number;
  personal_report_id: number | null;
  metadata?: Record<string, unknown> | null;
}

async function fetchExistingPayment({
  checkoutSessionId,
  stripeChargeId,
  stripePaymentIntentId,
}: {
  /**
   * The only key a €0 checkout has: no PaymentIntent, no charge. Without it the webhook
   * arriving after the return page's fallback found no row and recorded the purchase a
   * second time (a second payment row, Slack post, PostHog event and email).
   */
  checkoutSessionId?: string | null;
  stripeChargeId?: string | null;
  stripePaymentIntentId?: string | null;
}) {
  if (stripePaymentIntentId) {
    const response = await supabaseServiceFetch(
      `/rest/v1/payment?stripe_payment_intent_id=eq.${encodeURIComponent(stripePaymentIntentId)}&select=id,personal_report_id,metadata&limit=1`
    );

    if (!response.ok) {
      throw new Error("payment_lookup_failed");
    }

    const rows = (await response.json()) as ExistingPaymentRow[];
    if (rows[0]) return rows[0];
  }

  if (stripeChargeId) {
    const response = await supabaseServiceFetch(
      `/rest/v1/payment?stripe_charge_id=eq.${encodeURIComponent(stripeChargeId)}&select=id,personal_report_id,metadata&limit=1`
    );

    if (!response.ok) {
      throw new Error("payment_lookup_failed");
    }

    const rows = (await response.json()) as ExistingPaymentRow[];
    if (rows[0]) return rows[0];
  }

  if (!checkoutSessionId) {
    return null;
  }

  const response = await supabaseServiceFetch(
    `/rest/v1/payment?metadata->>checkoutSessionId=eq.${encodeURIComponent(checkoutSessionId)}&select=id,personal_report_id,metadata&limit=1`
  );

  if (!response.ok) {
    throw new Error("payment_lookup_failed");
  }

  const rows = (await response.json()) as ExistingPaymentRow[];
  return rows[0] ?? null;
}

export async function upsertPaymentRecord({
  amount,
  buyerEmail,
  cardBrand,
  cardExpMonth,
  cardExpYear,
  cardLast4,
  currency,
  description,
  failureCode,
  failureMessage,
  ipAddress,
  metadata,
  paymentDateTime,
  paymentId,
  paymentMethodId,
  paymentMethodType,
  personalReportId,
  pricingQuoteId,
  receiptUrl,
  status,
  stripeChargeId,
  stripeCustomerId,
  stripePaymentIntentId,
  userAgent,
  userId,
}: {
  amount: number | null;
  /** The address that actually paid, from the Stripe session. Decides `is_test`. */
  buyerEmail: string | null;
  cardBrand: string | null;
  cardExpMonth: number | null;
  cardExpYear: number | null;
  cardLast4: string | null;
  currency: string | null;
  description: string;
  failureCode: string | null;
  failureMessage: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  paymentDateTime: string;
  paymentId: number | null;
  paymentMethodId: string | null;
  paymentMethodType: string | null;
  personalReportId: number;
  pricingQuoteId: number | null;
  receiptUrl: string | null;
  status: PaymentStatus;
  stripeChargeId: string | null;
  stripeCustomerId: string | null;
  stripePaymentIntentId: string | null;
  userAgent: string | null;
  userId: number;
}) {
  const now = new Date().toISOString();
  const payload = {
    amount,
    card_brand: cardBrand,
    card_exp_month: cardExpMonth,
    card_exp_year: cardExpYear,
    card_last4: cardLast4,
    currency: currency?.toUpperCase() ?? null,
    description,
    failure_code: failureCode,
    failure_message: failureMessage,
    ip_address: ipAddress,
    /**
     * `is_test` gates roughly thirty admin revenue, KPI and digest queries
     * (`is_test=is.false`) — and until now NOTHING wrote it. It was last set by
     * hand on 2026-05-02, so every internal purchase since has been counted as
     * real: 48 staff-owned rows, 26 of them succeeded, 24 of those €0 comps,
     * against ~79 total purchases. That was enough to inflate the reported
     * iOS-vs-Android conversion gap from 2.0x to 2.4x.
     *
     * Deciding it here, from the address that actually paid, means it can never
     * drift from the payment again. It is a REPORTING flag only: access is
     * derived from `metadata.plan`, so flagging a payment never revokes a
     * report the buyer paid for.
     */
    is_test: isStaffEmail(buyerEmail),
    metadata,
    payment_date_time: paymentDateTime,
    payment_method_type: paymentMethodType,
    personal_report_id: personalReportId,
    pricing_quote_id: pricingQuoteId,
    receipt_url: receiptUrl,
    status,
    stripe_charge_id: stripeChargeId,
    stripe_customer_id: stripeCustomerId,
    stripe_payment_intent_id: stripePaymentIntentId,
    stripe_payment_method_id: paymentMethodId,
    updated_date_time: now,
    user_agent: userAgent,
    user_id: userId,
  };

  if (paymentId) {
    const response = await supabaseServiceFetch(`/rest/v1/payment?id=eq.${paymentId}`, {
      body: JSON.stringify(payload),
      headers: { Prefer: "return=representation" },
      method: "PATCH",
    });

    if (!response.ok) {
      throw new Error("payment_update_failed");
    }

    const rows = (await response.json()) as Array<{ id: number }>;
    return rows[0]?.id ?? paymentId;
  }

  const response = await supabaseServiceFetch("/rest/v1/payment", {
    body: JSON.stringify({
      ...payload,
      created_date_time: now,
    }),
    headers: { Prefer: "return=representation" },
    method: "POST",
  });

  if (!response.ok) {
    // T-05: handle the race where a parallel path inserted first. After the
    // new partial UNIQUE indexes on (stripe_payment_intent_id) and
    // (stripe_charge_id), Postgres returns 409 if a row with the same
    // non-null Stripe ID already exists. Re-fetch and UPDATE in that case
    // so the caller still gets a payment id back. Other failures still
    // throw.
    if (response.status === 409 && (stripePaymentIntentId || stripeChargeId)) {
      const existing = await fetchExistingPayment({
        stripeChargeId,
        stripePaymentIntentId,
      });
      if (existing?.id) {
        logger.info(
          { existingId: existing.id, stripePaymentIntentId, stripeChargeId },
          "T-05: payment INSERT lost race to parallel path; falling back to UPDATE"
        );
        const updateResponse = await supabaseServiceFetch(`/rest/v1/payment?id=eq.${existing.id}`, {
          body: JSON.stringify(payload),
          headers: { Prefer: "return=representation" },
          method: "PATCH",
        });
        if (!updateResponse.ok) {
          throw new Error("payment_create_failed");
        }
        return existing.id;
      }
    }
    throw new Error("payment_create_failed");
  }

  const rows = (await response.json()) as Array<{ id: number }>;
  return rows[0]?.id ?? null;
}

export async function ensurePaymentItem({
  amount,
  itemName,
  paymentId,
}: {
  amount: number | null;
  /** What was bought, as the receipt should read it (see `purchaseTitle`). */
  itemName: string;
  paymentId: number;
}) {
  const lookupResponse = await supabaseServiceFetch(
    `/rest/v1/payment_item?payment_id=eq.${paymentId}&select=id&limit=1`
  );

  if (!lookupResponse.ok) {
    throw new Error("payment_item_lookup_failed");
  }

  const existingRows = (await lookupResponse.json()) as Array<{ id: number }>;
  if (existingRows[0]) {
    return existingRows[0].id;
  }

  const createResponse = await supabaseServiceFetch("/rest/v1/payment_item", {
    body: JSON.stringify({
      item_name: itemName,
      item_type: "report_plan",
      payment_id: paymentId,
      quantity: 1,
      total_price: amount,
      unit_price: amount,
    }),
    headers: { Prefer: "return=representation" },
    method: "POST",
  });

  if (!createResponse.ok) {
    throw new Error("payment_item_create_failed");
  }

  const rows = (await createResponse.json()) as Array<{ id: number }>;
  return rows[0]?.id ?? null;
}

export async function updatePersonalReportPayment({
  amount,
  paymentId,
  personalReportId,
  status,
}: {
  amount: number | null;
  paymentId: number;
  personalReportId: number;
  status: PaymentStatus;
}) {
  const now = new Date().toISOString();
  const response = await supabaseServiceFetch(
    `/rest/v1/personal_report?id=eq.${personalReportId}`,
    {
      body: JSON.stringify({
        payment_id: paymentId,
        payment_status: status,
        price: amount,
        updated_date_time: now,
      }),
      headers: { Prefer: "return=minimal" },
      method: "PATCH",
    }
  );

  if (!response.ok) {
    throw new Error("personal_report_payment_update_failed");
  }
}

async function syncCheckoutSessionPayment({
  event,
  eventStatus,
  session,
  stripe,
}: {
  event: Stripe.Event;
  eventStatus: PaymentStatus;
  session: Stripe.Checkout.Session;
  stripe: Stripe;
}) {
  // Pay to start the survey: paid before any survey exists, settled on its entitlement.
  if (session.metadata?.journey === PAY_TO_START_JOURNEY) {
    await syncPayToStartCheckoutSession({ event, eventStatus, session, stripe });
    return;
  }

  // The body confidence guide: no account and no report, settled on its own purchase row.
  if (session.metadata?.journey === GUIDE_JOURNEY) {
    await syncGuideCheckoutSession({ event, eventStatus, session, stripe });
    return;
  }

  // The Libido Blueprint's full report: settled on its own payment row, which opens the report.
  if (session.metadata?.journey === LIBIDO_JOURNEY) {
    await syncLibidoCheckoutSession({ event, eventStatus, session, stripe });
    return;
  }

  // Legacy white "pay-first" prepaid sessions (feature removed 2026-06-16) keep
  // emitting lifecycle webhooks as the in-flight ones expire. They carry a
  // `prepaidToken` + `plan` but were created BEFORE any survey/report exists, so
  // they have no submission context and the normal fulfillment path below would
  // throw `stripe_checkout_missing_submission_context` → 500 → endless Stripe
  // retries (the ops `api_5xx` storm). There is nothing to fulfill here (the old
  // prepaid path is gone), so ack the event and stop. A genuinely PAID legacy
  // session is surfaced to ops for manual handling rather than silently dropped.
  if (session.metadata?.prepaidToken) {
    if (eventStatus === "succeeded") {
      logger.warn(
        { eventId: event.id, sessionId: session.id, type: event.type },
        "Legacy prepaid checkout completed after the pay-first removal — manual review"
      );
      await notifySlack({
        channel: "ops",
        kind: "legacy_prepaid_session",
        text: `:warning: A legacy white pay-first checkout completed after the feature was removed — session \`${escapeSlack(
          session.id
        )}\` (${escapeSlack(
          String(session.amount_total ?? "?")
        )} ${escapeSlack((session.currency ?? "").toUpperCase())}). No auto-fulfillment exists anymore; review for manual unlock or refund.`,
        username: "ops_alerts",
      });
    } else {
      logger.info(
        { eventId: event.id, eventStatus, sessionId: session.id, type: event.type },
        "Skipping expired/failed legacy prepaid checkout session (pay-first removed)"
      );
    }
    await upsertWebhookEventRecord({
      event,
      processed: true,
      processingError: null,
      stripePaymentIntentId: null,
    });
    return;
  }

  const plan: FulfilledPlan | null = isInitialUnlockPlan(session.metadata?.plan)
    ? INITIAL_UNLOCK_PLAN
    : normalizePlan(session.metadata?.plan);
  if (!plan) {
    // Sessions can expire (or async-fail) before any plan metadata was set —
    // e.g. user abandons checkout, or a malformed session never reached the
    // plan-selection step. Nothing was charged, so nothing to fulfill: mark
    // the event processed and return rather than re-trying forever.
    if (eventStatus !== "succeeded") {
      logger.info(
        { eventId: event.id, eventStatus, sessionId: session.id, type: event.type },
        "Skipping non-success checkout event without plan metadata"
      );
      await upsertWebhookEventRecord({
        event,
        processed: true,
        processingError: null,
        stripePaymentIntentId: null,
      });
      return;
    }
    throw new Error("stripe_checkout_missing_plan");
  }

  const context = await resolveSubmissionAccessContext({
    reportSessionId: session.metadata?.reportSessionId || null,
    reportToken: session.metadata?.reportToken || null,
  });

  // An expired or failed checkout charged nothing. If its report is gone by then (test data
  // cleaned up, a deleted submission, a reset staging database), there is nothing to record:
  // ack it, rather than a 500 that Stripe retries for days. A paid one still throws below.
  if ((!context?.submissionId || !context.userId) && eventStatus !== "succeeded") {
    logger.info(
      { eventId: event.id, eventStatus, sessionId: session.id, type: event.type },
      "Skipping non-success checkout event whose report is gone"
    );
    await upsertWebhookEventRecord({
      event,
      processed: true,
      processingError: null,
      stripePaymentIntentId: null,
    });
    return;
  }

  if (!context?.submissionId) {
    throw new Error("stripe_checkout_missing_submission_context");
  }

  if (!context.userId) {
    throw new Error("stripe_checkout_missing_user_context");
  }

  const personalReport = await ensurePersonalReportForSubmission({
    reportToken: session.metadata?.reportToken || null,
    submissionId: context.submissionId,
  });

  if (!personalReport?.id) {
    throw new Error("stripe_checkout_missing_personal_report");
  }

  const settledSession = await stripe.checkout.sessions.retrieve(session.id, {
    expand: STRIPE_CHECKOUT_SESSION_EXPAND,
  });

  const paymentIntentId =
    typeof settledSession.payment_intent === "string"
      ? settledSession.payment_intent
      : (settledSession.payment_intent?.id ?? null);

  let charge: Stripe.Charge | null = null;
  let paymentMethodId: string | null = null;
  let stripeCustomerId: string | null =
    typeof settledSession.customer === "string"
      ? settledSession.customer
      : (settledSession.customer?.id ?? null);
  let paymentDateTime = new Date().toISOString();

  // T-04: when the event TYPE says "succeeded" (checkout.session.completed
  // or checkout.session.async_payment_succeeded) but Stripe's authoritative
  // PaymentIntent.status disagrees, defer to Stripe. Affects only the async/
  // 3DS code path: a card requiring SCA can have the session complete then
  // the PaymentIntent get voided seconds later by Stripe Radar. Without this
  // re-check we'd grant access on an event whose underlying intent is not
  // actually succeeded. Demote `succeeded` → `failed` for the rest of the
  // function (skips tier write + sends a Slack alert via the failure path).
  let effectiveStatus: PaymentStatus = eventStatus;

  if (paymentIntentId) {
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge"],
    });

    if (
      effectiveStatus === "succeeded" &&
      paymentIntent.status !== "succeeded" &&
      paymentIntent.status !== "processing"
    ) {
      logger.warn(
        {
          eventId: event.id,
          eventType: event.type,
          paymentIntentId,
          paymentIntentStatus: paymentIntent.status,
        },
        "T-04: PaymentIntent status disagrees with success event — demoting to failed"
      );
      effectiveStatus = "failed";
    }

    const latestCharge = paymentIntent.latest_charge;
    charge =
      latestCharge && typeof latestCharge !== "string"
        ? latestCharge
        : latestCharge
          ? await stripe.charges.retrieve(latestCharge)
          : null;
    paymentMethodId =
      typeof paymentIntent.payment_method === "string"
        ? paymentIntent.payment_method
        : (paymentIntent.payment_method?.id ?? null);
    stripeCustomerId =
      typeof paymentIntent.customer === "string"
        ? paymentIntent.customer
        : (paymentIntent.customer?.id ?? stripeCustomerId);
    paymentDateTime = toIsoDate(paymentIntent.created);
  }

  const amount = toAmount(settledSession.amount_total);

  /**
   * Whether this payment is one of OURS rather than a customer's — the same test that
   * decides the `is_test` column, so the Slack line and the database never disagree.
   *
   * It is computed here rather than at each call site because three of them already
   * recomputed it independently and the Slack alerts did not compute it at all: in the
   * fortnight to 2026-09-14, THIRTY-FIVE of thirty-eight ":tag: Promo redeemed (100%
   * off)" pings in #prod-alerts were internal sandbox runs, indistinguishable from a
   * real one. A channel that cries wolf 92% of the time is a channel nobody reads.
   */
  const isInternalPayment = isStaffEmail(
    settledSession.customer_details?.email ?? settledSession.customer_email ?? null
  );
  /** Prefix for any ops line about this payment. Empty for real money. */
  const internalTag = isInternalPayment ? ":test_tube: [internal] " : "";
  const pricingQuoteIdRaw = settledSession.metadata?.pricingQuoteId;
  const pricingQuoteId =
    typeof pricingQuoteIdRaw === "string" && /^\d+$/.test(pricingQuoteIdRaw)
      ? Number(pricingQuoteIdRaw)
      : null;
  const chargeDetails = getChargeDetails(charge);
  const promotionSummary = getStripeCheckoutPromotionSummary(settledSession);
  const requestIp = getMetadataString(settledSession.metadata?.requestIp);
  const requestUserAgent = getMetadataString(settledSession.metadata?.requestUserAgent);
  // The buyer's survey: who they are and its tracker. Read before the existing-payment check,
  // not between it and the insert, so it never widens the window two runs can both pass.
  const recipient = await lookupRecipientForSubmission(context.submissionId);
  const existingPayment = await fetchExistingPayment({
    checkoutSessionId: settledSession.id,
    stripeChargeId: charge?.id ?? null,
    stripePaymentIntentId: paymentIntentId,
  });
  // Cross-source dedupe for the purchase email and pings: webhook + status-poll
  // fallback + cron sweep can all reach this function. We only want one of each
  // per unique purchase, so gate them on whether THIS run is the first write —
  // i.e. there was no payment row before we got here.
  // ponytail: two runs at the same instant both find no row, so either can still send
  // twice; a run that fails after writing the row sends nothing on its retry.
  // Upgrade: a per-checkout-session claim, released when the sends fail.
  const isFirstFulfillment = !existingPayment;

  const rawArchetypeMetadata = settledSession.metadata?.archetype ?? null;
  const unlockedArchetype =
    typeof rawArchetypeMetadata === "string" && isArchetypeName(rawArchetypeMetadata)
      ? rawArchetypeMetadata
      : null;

  // Names the archetype when a single report was bought for another one (getPurchaseTitle).
  const purchaseTitle = isInitialUnlockPlan(plan)
    ? INITIAL_UNLOCK_TITLE
    : getPurchaseTitle(
        plan,
        unlockedArchetype,
        plan === "full_report" && unlockedArchetype
          ? await lookupPrimaryArchetypeForSubmission(context.submissionId)
          : null
      );

  const metadata = {
    archetype: unlockedArchetype,
    checkoutSessionId: settledSession.id,
    plan,
    pricingQuoteId,
    pricingClusterId: settledSession.metadata?.pricingClusterId ?? null,
    experimentGroup: settledSession.metadata?.experimentGroup ?? null,
    // Landing A/B arm ("white" | "control") the buyer first saw, stamped on the
    // Stripe session at checkout-session creation. Persisted here so paid rows are
    // self-describing for CSV/exports; the admin funnel groups via the submission's
    // utm_tracker (source of truth), this is the convenience copy.
    landingVariant: settledSession.metadata?.landingVariant ?? null,
    // Mark's 50/50 of the EUR 1.99 page, off the survey's own stamp (utm_tracker stays the
    // record, as for landingVariant), so a payment says which half its buyer met without a
    // join to the survey: Metabase and exports could not split the test (sync, 23 Nov 2026).
    // A re-run whose lookup failed keeps the half an earlier run (or the backfill) stored.
    gateRevealArm:
      readGateRevealStamp(recipient.utmTracker) ??
      (typeof existingPayment?.metadata?.gateRevealArm === "string"
        ? existingPayment.metadata.gateRevealArm
        : null),
    // The pick on "Choose your price" ("tight", "tight399", "fair", "support", "custom"), stamped
    // on the session by /api/stripe/initial-unlock; the price is `currentPrice`.
    priceOption: settledSession.metadata?.priceOption ?? null,
    basePriceBucket: settledSession.metadata?.basePriceBucket ?? null,
    // Which paygate sold this ("3.0" since Pricing 3.0; absent before it).
    pricingCatalog: settledSession.metadata?.pricingCatalog ?? null,
    discountStep: settledSession.metadata?.discountStep ?? null,
    currentPrice: settledSession.metadata?.currentPrice ?? null,
    initialPrice: settledSession.metadata?.initialPrice ?? null,
    msrp: settledSession.metadata?.msrp ?? null,
    startingPrice: settledSession.metadata?.startingPrice ?? null,
    countryTier: settledSession.metadata?.countryTier ?? null,
    deviceType: settledSession.metadata?.deviceType ?? null,
    trafficSource: settledSession.metadata?.trafficSource ?? null,
    engagementScore: settledSession.metadata?.engagementScore ?? null,
    behavioralBucket: settledSession.metadata?.behavioralBucket ?? null,
    reportSessionId: settledSession.metadata?.reportSessionId ?? null,
    reportToken: settledSession.metadata?.reportToken ?? null,
    requestIp,
    requestUserAgent,
    stripePaymentStatus: settledSession.payment_status ?? null,
    promotionCode: promotionSummary?.promotionCode ?? null,
    couponId: promotionSummary?.couponId ?? null,
    couponName: promotionSummary?.couponName ?? null,
    couponPercentOff: promotionSummary?.couponPercentOff ?? null,
    couponAmountOff:
      promotionSummary?.couponAmountOff !== null && promotionSummary?.couponAmountOff !== undefined
        ? promotionSummary.couponAmountOff / 100
        : null,
    discountAmount: promotionSummary?.discountAmount ?? null,
    // Nurture-email promo attribution — the per-user code (LIQ-50/75-xxxx) and
    // stage (e.g. "30h_no_unlock") stamped on the Stripe session at checkout when
    // a ?promo= link was used. Distinct from `promotionCode` above (that's Stripe's
    // applied-discount readback). NULL for full-price / hand-typed-code purchases.
    // `|| null` (not `??`) so a stray empty-string code from the session coalesces
    // to NULL, keeping GROUP BY promoCode clean.
    promoCode: settledSession.metadata?.promoCode || null,
    promoStage: settledSession.metadata?.promoStage || null,
    // What All 14 credited for reports bought earlier on this report (EUR), taken off as
    // Stripe's discount; the coupon fields above carry the same amount.
    upgradeCredit: settledSession.metadata?.upgradeCredit || null,
    // What the full report credited for the initial unlock bought before it (EUR 10).
    initialCredit: settledSession.metadata?.initialCredit || null,
    // Where an initial unlock was bought: "report_gate", the EUR 1.99 page before the report.
    unlockSource: settledSession.metadata?.unlockSource || null,
    promoPercentOff:
      settledSession.metadata?.promoPercentOff &&
      Number.isFinite(Number(settledSession.metadata.promoPercentOff))
        ? Number(settledSession.metadata.promoPercentOff)
        : null,
    // R-04: persist Stripe Radar outcome on every payment row so admin
    // queries can filter and analytics can correlate risk with refund/
    // dispute outcomes.
    riskLevel: chargeDetails.riskLevel,
    riskScore: chargeDetails.riskScore,
  };

  const paymentId = await upsertPaymentRecord({
    amount,
    // Stripe's own record of who paid — no extra lookup needed.
    buyerEmail: settledSession.customer_details?.email ?? settledSession.customer_email ?? null,
    cardBrand: chargeDetails.cardBrand,
    cardExpMonth: chargeDetails.cardExpMonth,
    cardExpYear: chargeDetails.cardExpYear,
    cardLast4: chargeDetails.cardLast4,
    currency: settledSession.currency ?? null,
    description: `LoveIQ ${purchaseTitle}`,
    failureCode: chargeDetails.failureCode,
    failureMessage: chargeDetails.failureMessage,
    ipAddress: requestIp,
    metadata,
    paymentDateTime,
    paymentId: existingPayment?.id ?? null,
    paymentMethodId,
    paymentMethodType: chargeDetails.paymentMethodType,
    personalReportId: personalReport.id,
    pricingQuoteId,
    receiptUrl: chargeDetails.receiptUrl,
    status: effectiveStatus,
    stripeChargeId: charge?.id ?? null,
    stripeCustomerId,
    stripePaymentIntentId: paymentIntentId,
    userAgent: requestUserAgent,
    userId: context.userId,
  });

  if (!paymentId) {
    throw new Error("stripe_checkout_payment_persist_failed");
  }

  if (effectiveStatus === "succeeded") {
    await ensurePaymentItem({ amount, itemName: purchaseTitle, paymentId });
    if (pricingQuoteId) {
      await markReportPriceQuotePurchased({ paymentId, quoteId: pricingQuoteId });
    }
  }

  // The report's payment fields name the purchase that bought the report. The initial
  // unlock is access only, so it leaves them, and the full report bought after it, alone.
  if (!isInitialUnlockPlan(plan)) {
    await updatePersonalReportPayment({
      amount,
      paymentId,
      personalReportId: personalReport.id,
      status: effectiveStatus,
    });
  }

  if (effectiveStatus === "succeeded" && (plan === "essentials" || plan === "full_report")) {
    // If the checkout session lacked a valid archetype metadata field,
    // resolve the buyer's primary archetype from scoring_result. This
    // prevents silent fulfillment loss when an older client (or a flow
    // that opens the modal without a target tile) sends archetype="".
    const archetypeForTier =
      unlockedArchetype ?? (await lookupPrimaryArchetypeForSubmission(context.submissionId));
    if (archetypeForTier) {
      try {
        await upsertArchetypeTierForPersonalReport({
          archetype: archetypeForTier,
          personalReportId: personalReport.id,
          tier: plan,
        });
      } catch (err) {
        logger.warn(
          { archetype: archetypeForTier, err, personalReportId: personalReport.id, tier: plan },
          "Unable to persist archetype tier after checkout"
        );
      }
    } else {
      logger.error(
        { personalReportId: personalReport.id, plan, submissionId: context.submissionId },
        "No archetype available for tier persistence — purchase recorded but tier write skipped"
      );
    }
  } else if (effectiveStatus === "succeeded" && plan === "core") {
    // Core ("All your core archetypes"): unlock the buyer's TOP 3 archetypes
    // (by V5 match %) at full_report tier.
    const top3 = await lookupTopThreeArchetypesForSubmission(context.submissionId);
    if (top3.length > 0) {
      for (const archetype of top3) {
        try {
          await upsertArchetypeTierForPersonalReport({
            archetype,
            personalReportId: personalReport.id,
            tier: "full_report",
          });
        } catch (err) {
          logger.warn(
            { archetype, err, personalReportId: personalReport.id },
            "Unable to persist core archetype tier after checkout"
          );
        }
      }
    } else {
      logger.error(
        { personalReportId: personalReport.id, plan, submissionId: context.submissionId },
        "No top-3 archetypes for core purchase — tier write skipped"
      );
    }
  } else if (effectiveStatus === "succeeded" && plan === "all_reports") {
    // The all-reports plan unlocks every archetype at full_report tier.
    // Resolver code synthesizes this at read time, but persisting the tiers
    // here keeps admin queries / CSV exports / reporting in sync with the
    // user's actual access without forcing every read path to know about
    // the all_reports special case.
    try {
      await unlockAllArchetypesForPersonalReport(personalReport.id);
    } catch (err) {
      logger.warn(
        { err, personalReportId: personalReport.id, plan },
        "Unable to persist all-archetypes tier after checkout"
      );
    }
  }

  if (effectiveStatus === "succeeded") {
    // The buyer's email, Slack, GA4 and PostHog — each once per unique purchase.
    // isFirstFulfillment is false on Stripe re-deliveries, on the cs_status_poll_*
    // synthetic event from the success-page fallback, and on any future code path
    // that reaches this function with a payment row already in place. The email sat
    // outside this guard, so a buyer whose purchase was processed twice got two.
    if (isFirstFulfillment) {
      await sendPurchaseEmail({
        plan,
        reportTokenOverride:
          typeof settledSession.metadata?.reportToken === "string"
            ? settledSession.metadata.reportToken
            : null,
        submissionId: context.submissionId,
        unlockedArchetype,
        paidCents: settledSession.amount_total ?? null,
      });

      await notifySlackPurchase({
        amount,
        archetype: unlockedArchetype,
        basePriceBucket: metadata.basePriceBucket,
        countryTier: metadata.countryTier,
        currency: settledSession.currency ?? null,
        deviceType: metadata.deviceType,
        experimentGroup: metadata.experimentGroup,
        email: recipient.email,
        firstName: recipient.firstName,
        giftArm: await lookupGiftArm(context.submissionId),
        internal: isInternalPayment,
        paymentId,
        plan,
        purchaseTitle,
        submissionId: context.submissionId,
        submittedAt: recipient.submittedAt,
        utmTracker: recipient.utmTracker,
      });
      if (isInitialUnlockPlan(plan) && amount !== null && amount > 0) {
        await alertIfPaidAfterGift(personalReport.id, paymentIntentId, internalTag, amount);
      }

      // The old tier 3 ("For you & your partner") only: hand the buyer a one-time
      // 100%-off code to share with a partner. Inside isFirstFulfillment so it
      // mints exactly once per purchase (Stripe re-deliveries are skipped).
      //
      // Pricing 3.0 sells all_reports as "All 14 Archetype Reports", whose card
      // promises no partner report, so a session opened on the 3.0 paygate (stamped
      // `pricingCatalog`) gets none. A session opened on the old paygate before the
      // switch and paid after it still gets the code it was sold with.
      if (plan === "all_reports" && metadata.pricingCatalog !== PRICING_CATALOG) {
        await mintAndEmailPartnerCode({
          submissionId: context.submissionId,
          email: recipient.email,
          firstName: recipient.firstName,
        });
      }

      // The promo behind the price, on both sends below, as the browser's purchase carries it.
      const promoParams = {
        promotion_code: promotionSummary?.promotionCode ?? undefined,
        coupon_percent_off: promotionSummary?.couponPercentOff ?? undefined,
        discount_amount: promotionSummary?.discountAmount ?? undefined,
      };

      // Server-side GA4 purchase, for every paid checkout. A consented buyer's browser sends
      // the same transaction_id (= session id) and GA4 keeps one; a declining buyer's sends
      // none (client.ts), so this is their only copy. Best-effort: never throws.
      await sendGa4PurchaseEvent({
        clientId: getMetadataString(settledSession.metadata?.gaClientId),
        sessionId: getMetadataString(settledSession.metadata?.gaSessionId),
        consentGranted: settledSession.metadata?.gaAnalyticsConsent === "1",
        transactionId: settledSession.id,
        value: amount ?? 0,
        isTest: isInternalPayment,
        currency: (settledSession.currency ?? "eur").toUpperCase(),
        itemName: purchaseTitle,
        params: {
          plan,
          archetype: unlockedArchetype ?? undefined,
          pricing_cluster_id: metadata.pricingClusterId ?? undefined,
          experiment_group: metadata.experimentGroup ?? undefined,
          base_price_bucket: metadata.basePriceBucket ?? undefined,
          discount_step: metadata.discountStep ?? undefined,
          country_tier: metadata.countryTier ?? undefined,
          device_type: metadata.deviceType ?? undefined,
          traffic_source: metadata.trafficSource ?? undefined,
          landing_variant: metadata.landingVariant ?? undefined,
          unlock_source: metadata.unlockSource ?? undefined,
          // The pre-unlock's pick and its buyer's half of the gate's test, as the row keeps them.
          price_option: metadata.priceOption ?? undefined,
          gate_reveal_arm: metadata.gateRevealArm ?? undefined,
          ...promoParams,
        },
      });

      // Same purchase to PostHog, for the same reason as the GA4 send above:
      // the client-side half only fires for buyers who return to
      // /checkout/return, so ad blockers and closed tabs silently undercount
      // revenue. Not consent-gated (see the module doc) because PostHog itself
      // is un-gated on this site. Best-effort: never throws.
      await sendPosthogPurchaseEvent({
        email: recipient.email,
        transactionId: settledSession.id,
        value: amount ?? 0,
        isTest: isInternalPayment,
        currency: (settledSession.currency ?? "eur").toUpperCase(),
        plan,
        itemName: purchaseTitle,
        params: {
          archetype: unlockedArchetype ?? undefined,
          pricing_cluster_id: metadata.pricingClusterId ?? undefined,
          experiment_group: metadata.experimentGroup ?? undefined,
          base_price_bucket: metadata.basePriceBucket ?? undefined,
          discount_step: metadata.discountStep ?? undefined,
          country_tier: metadata.countryTier ?? undefined,
          device_type: metadata.deviceType ?? undefined,
          traffic_source: metadata.trafficSource ?? undefined,
          landing_variant: metadata.landingVariant ?? undefined,
          unlock_source: metadata.unlockSource ?? undefined,
          price_option: metadata.priceOption ?? undefined,
          gate_reveal_arm: metadata.gateRevealArm ?? undefined,
          submission_id: context.submissionId ?? undefined,
          ...promoParams,
        },
      });

      // R-04: Stripe Radar elevated/highest risk alert. We still fulfill —
      // a hard block would slow legit buyers — but ops gets a heads-up so
      // they can pre-empt a dispute or refund. `highest` is the urgent
      // category that Stripe flags as likely fraud.
      if (chargeDetails.riskLevel === "elevated" || chargeDetails.riskLevel === "highest") {
        const urgentIcon = chargeDetails.riskLevel === "highest" ? ":rotating_light:" : ":warning:";
        await notifySlack({
          channel: "ops",
          kind: `stripe_risk_${chargeDetails.riskLevel}`,
          text: `${internalTag}${urgentIcon} Stripe Radar *${chargeDetails.riskLevel}* risk on payment #${paymentId} (score ${chargeDetails.riskScore ?? "?"}). Fulfilled; review for proactive refund / contact.`,
          username: "ops_alerts",
        });
      }

      // Promo-code redemption ping to the ops channel — only when a coupon
      // actually applied to this checkout. Keeps the payments channel
      // focused on raw $$$; promo attribution lands in ops alongside the
      // other operational signals.
      if (promotionSummary?.promotionCode) {
        const discountSummary =
          typeof promotionSummary.couponPercentOff === "number"
            ? `${promotionSummary.couponPercentOff}% off`
            : typeof promotionSummary.couponAmountOff === "number"
              ? `${(promotionSummary.couponAmountOff / 100).toFixed(2)} off`
              : "promo applied";
        const stage = settledSession.metadata?.promoStage;
        const stageSuffix = stage ? ` — stage *${escapeSlack(stage)}*` : "";
        await notifySlack({
          channel: "ops",
          kind: "promo_redeemed",
          text: `${internalTag}:tag: Promo *${escapeSlack(promotionSummary.promotionCode)}* redeemed (${discountSummary})${stageSuffix} — payment #${paymentId}`,
          username: "ops_alerts",
        });
      }
    }
  } else if (effectiveStatus === "failed") {
    const recipient = await lookupRecipientForSubmission(context.submissionId);
    const masked = recipient.email ? maskEmail(recipient.email) : "no-email";
    const reason = chargeDetails.failureMessage ?? chargeDetails.failureCode ?? "unknown";
    await notifySlack({
      channel: "ops",
      kind: "stripe_payment_failed",
      text: `${internalTag}:credit_card: Payment failed — ${escapeSlack(masked)} — ${escapeSlack(reason)} — payment #${paymentId}`,
      username: "ops_alerts",
    });
  }

  await upsertWebhookEventRecord({
    event,
    paymentId,
    processed: true,
    processingError: null,
    stripePaymentIntentId: paymentIntentId,
  });
}

/**
 * The archetypes one payment paid for, and at which tier: all 14 for all_reports, the
 * reader's top three for core, else the archetype on the payment (today's name; none
 * means the reader's own, as fulfillment treats it).
 */
async function archetypesPaidFor(
  metadata: Record<string, unknown> | null,
  submissionId: number
): Promise<{ names: string[]; tier: ArchetypeTier } | null> {
  const plan = metadata?.plan;
  if (plan === "all_reports") return { names: [...KNOWN_ARCHETYPES], tier: "full_report" };
  if (plan === "core") {
    return {
      names: await lookupTopThreeArchetypesForSubmission(submissionId),
      tier: "full_report",
    };
  }
  if (plan !== "full_report" && plan !== "essentials") return null;
  const raw = typeof metadata?.archetype === "string" ? metadata.archetype : null;
  const name =
    normalizeArchetypeName(raw) ?? (await lookupPrimaryArchetypeForSubmission(submissionId));
  return name ? { names: [name], tier: plan } : null;
}

/**
 * Take back what one payment unlocked: a full refund, or a dispute opened.
 *
 * Marking the payment refunded or disputed used to be the whole of it, and it no longer
 * locked anything once access moved to `archetype_tiers`: a refunded or charged-back
 * buyer kept every archetype they had paid for (found 2026-10-06, before any real
 * refund, with the 14-day money-back guarantee on every pay screen). Whatever another
 * succeeded payment still covers stays open.
 *
 * ponytail: read-modify-write on the row; a purchase landing in the same instant could
 * be undone. Refunds are rare and Stripe-paced; an RPC with a row lock if that changes.
 */
async function revokeAccessGrantedByPayment(paymentId: number, personalReportId: number) {
  const [paymentRes, reportRes, othersRes] = await Promise.all([
    supabaseServiceFetch(`/rest/v1/payment?id=eq.${paymentId}&select=metadata&limit=1`),
    supabaseServiceFetch(
      `/rest/v1/personal_report?id=eq.${personalReportId}&select=survey_submission_id,archetype_tiers&limit=1`
    ),
    supabaseServiceFetch(
      `/rest/v1/payment?personal_report_id=eq.${personalReportId}&status=eq.succeeded&id=neq.${paymentId}&select=metadata`
    ),
  ]);
  if (!paymentRes.ok || !reportRes.ok || !othersRes.ok) throw new Error("revoke_lookup_failed");
  const [payment] = (await paymentRes.json()) as Array<{
    metadata: Record<string, unknown> | null;
  }>;
  const [report] = (await reportRes.json()) as Array<{
    survey_submission_id: number;
    archetype_tiers: unknown;
  }>;
  const others = (await othersRes.json()) as Array<{ metadata: Record<string, unknown> | null }>;
  if (!payment || !report) throw new Error("revoke_row_missing");

  const granted = await archetypesPaidFor(payment.metadata, report.survey_submission_id);
  if (!granted) return;
  const stillCovered = new Map<string, ArchetypeTier>();
  for (const other of others) {
    const covered = await archetypesPaidFor(other.metadata, report.survey_submission_id);
    for (const name of covered?.names ?? []) {
      if (stillCovered.get(name) !== "full_report") stillCovered.set(name, covered!.tier);
    }
  }
  const tiers = revokeArchetypeTiers(report.archetype_tiers, granted.names, stillCovered);
  const patch = await supabaseServiceFetch(`/rest/v1/personal_report?id=eq.${personalReportId}`, {
    body: JSON.stringify({
      archetype_tiers: tiers,
      unlocked_archetypes: Object.keys(tiers),
      updated_date_time: new Date().toISOString(),
    }),
    headers: { Prefer: "return=minimal" },
    method: "PATCH",
  });
  if (!patch.ok) throw new Error("revoke_patch_failed");
}

/** A dispute won: open again what the payment paid for (the reverse of the revoke above). */
async function regrantAccessForPayment(paymentId: number, personalReportId: number) {
  const [paymentRes, reportRes] = await Promise.all([
    supabaseServiceFetch(`/rest/v1/payment?id=eq.${paymentId}&select=metadata&limit=1`),
    supabaseServiceFetch(
      `/rest/v1/personal_report?id=eq.${personalReportId}&select=survey_submission_id&limit=1`
    ),
  ]);
  if (!paymentRes.ok || !reportRes.ok) throw new Error("regrant_lookup_failed");
  const [payment] = (await paymentRes.json()) as Array<{
    metadata: Record<string, unknown> | null;
  }>;
  const [report] = (await reportRes.json()) as Array<{ survey_submission_id: number }>;
  if (!payment || !report) throw new Error("regrant_row_missing");
  if (payment.metadata?.plan === "all_reports") {
    await unlockAllArchetypesForPersonalReport(personalReportId);
    return;
  }
  const granted = await archetypesPaidFor(payment.metadata, report.survey_submission_id);
  for (const archetype of granted?.names ?? []) {
    await upsertArchetypeTierForPersonalReport({
      archetype,
      personalReportId,
      tier: granted!.tier,
    });
  }
}

/** Access follows the money; a failure here must be loud, never a silently open report. */
async function changeAccessOrAlert(
  action: "revoke" | "regrant",
  paymentId: number,
  personalReportId: number
) {
  try {
    if (action === "revoke") await revokeAccessGrantedByPayment(paymentId, personalReportId);
    else await regrantAccessForPayment(paymentId, personalReportId);
  } catch (err) {
    logger.error({ err, paymentId, personalReportId, action }, "Report access change failed");
    await notifySlack({
      channel: "ops",
      kind: "report_access_change_failed",
      text: `:warning: Could not ${action === "revoke" ? "lock" : "re-open"} the report for payment #${paymentId} (personal_report ${personalReportId}). Fix archetype_tiers by hand.`,
      username: "ops_alerts",
    });
  }
}

/**
 * All 14 credits what was paid before it (`getUpgradeCreditCents`), so refunding or
 * charging back one of those payments afterwards leaves the reader with All 14 for the
 * difference. Nothing is taken back automatically: whether to charge it is a person's call.
 */
async function alertIfAll14CreditedPayment(paymentId: number, personalReportId: number) {
  try {
    const response = await supabaseServiceFetch(
      `/rest/v1/payment?personal_report_id=eq.${personalReportId}&id=gt.${paymentId}&status=eq.succeeded&metadata->>plan=eq.all_reports&metadata->>upgradeCredit=not.is.null&select=id,amount,metadata`
    );
    if (!response.ok) throw new Error(`credited_all14_lookup_${response.status}`);
    const rows = (await response.json()) as Array<{
      id: number;
      amount: number | string | null;
      metadata: Record<string, unknown> | null;
    }>;
    for (const row of rows) {
      await notifySlack({
        channel: "ops",
        kind: "credited_payment_refunded",
        text: `:warning: Payment #${paymentId} was refunded or charged back, but All 14 on the same report (payment #${row.id}, personal_report ${personalReportId}) took €${String(row.metadata?.upgradeCredit ?? "?")} off for the reports bought before it, so the reader keeps All 14 for €${String(row.amount ?? "?")}. Charge the difference or leave it.`,
        username: "ops_alerts",
      });
    }
  } catch (err) {
    logger.error({ err, paymentId, personalReportId }, "Credited-payment refund check failed");
  }
}

/**
 * The full report credits the initial unlock's EUR 10 (`applyInitialCredit`), so refunding
 * or charging back that EUR 1.99 afterwards leaves the reader with the full report for EUR 10
 * less. As for All 14, nothing is taken back automatically: a person decides.
 */
async function alertIfInitialCreditedPayment(paymentId: number, personalReportId: number) {
  try {
    const response = await supabaseServiceFetch(
      `/rest/v1/payment?personal_report_id=eq.${personalReportId}&id=gt.${paymentId}&status=eq.succeeded&metadata->>plan=eq.full_report&metadata->>initialCredit=not.is.null&select=id,amount,metadata`
    );
    if (!response.ok) throw new Error(`credited_full_report_lookup_${response.status}`);
    const rows = (await response.json()) as Array<{
      id: number;
      amount: number | string | null;
      metadata: Record<string, unknown> | null;
    }>;
    for (const row of rows) {
      await notifySlack({
        channel: "ops",
        kind: "credited_payment_refunded",
        text: `:warning: Payment #${paymentId} was refunded or charged back, but the full report on the same report (payment #${row.id}, personal_report ${personalReportId}) took €${String(row.metadata?.initialCredit ?? "?")} off for the initial unlock bought before it, so the reader keeps the full report for €${String(row.amount ?? "?")}. Charge the difference or leave it.`,
        username: "ops_alerts",
      });
    }
  } catch (err) {
    logger.error({ err, paymentId, personalReportId }, "Initial-credit refund check failed");
  }
}

async function syncRefundEvent({ charge, event }: { charge: Stripe.Charge; event: Stripe.Event }) {
  const existingPayment = await fetchExistingPayment({
    stripeChargeId: charge.id,
    stripePaymentIntentId: charge.payment_intent ? String(charge.payment_intent) : null,
  });

  if (!existingPayment?.id) {
    // A pay-to-start payment whose survey has not claimed it has no payment row yet.
    if (await syncPayToStartRefundBeforeClaim({ charge, event })) return;
    // The body confidence guide never writes a payment row either.
    if (await syncGuideRefund({ charge, event })) return;
    // Nor does the Libido Blueprint.
    if (await syncLibidoRefund(charge)) {
      await upsertWebhookEventRecord({
        event,
        processed: true,
        processingError: null,
        stripePaymentIntentId: paymentIntentIdOf(charge.payment_intent),
      });
      return;
    }
    await upsertWebhookEventRecord({
      event,
      processed: false,
      processingError: "payment_not_found_for_refund",
      stripePaymentIntentId:
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id,
    });
    return;
  }

  // F-07: partial vs full refund detection. Stripe sets `amount_refunded`
  // cumulatively, so multiple partial refunds add up. We compare against the
  // captured amount (fall back to gross amount when capture details aren't
  // present, e.g. uncaptured authorisations being refunded).
  const captured = charge.amount_captured ?? charge.amount ?? 0;
  const refunded = charge.amount_refunded ?? 0;
  const isPartialRefund = refunded > 0 && refunded < captured;
  const paymentStatus = isPartialRefund ? "succeeded" : "refunded";

  const updateResponse = await supabaseServiceFetch(
    `/rest/v1/payment?id=eq.${existingPayment.id}`,
    {
      body: JSON.stringify({
        refund_amount: toAmount(refunded),
        refunded_at: new Date().toISOString(),
        status: paymentStatus,
        updated_date_time: new Date().toISOString(),
      }),
      headers: { Prefer: "return=minimal" },
      method: "PATCH",
    }
  );

  if (!updateResponse.ok) {
    throw new Error("payment_refund_update_failed");
  }

  // Only re-lock the report on a FULL refund. A partial (goodwill / partial
  // dispute settlement) keeps the user's access — they paid for the report
  // and only some money came back; revoking access would be hostile UX and
  // the most common support-ticket source on a refund flow.
  if (!isPartialRefund && existingPayment.personal_report_id) {
    // Only a payment that wrote the report's payment fields writes them back.
    if (wroteReportPaymentFields(existingPayment.metadata)) {
      await updatePersonalReportPayment({
        amount: toAmount(captured),
        paymentId: existingPayment.id,
        personalReportId: existingPayment.personal_report_id,
        status: "refunded",
      });
    }
    await changeAccessOrAlert("revoke", existingPayment.id, existingPayment.personal_report_id);
  }
  // A claimed pay-to-start payment: its entitlement stops counting as paid too.
  if (!isPartialRefund)
    await voidEntitlementByPaymentIntent(paymentIntentIdOf(charge.payment_intent));
  if (existingPayment.personal_report_id) {
    await alertIfAll14CreditedPayment(existingPayment.id, existingPayment.personal_report_id);
    await alertIfInitialCreditedPayment(existingPayment.id, existingPayment.personal_report_id);
  }

  await upsertWebhookEventRecord({
    event,
    paymentId: existingPayment.id,
    processed: true,
    processingError: null,
    stripePaymentIntentId:
      typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id,
  });

  const refundAmount = toAmount(refunded);
  const refundCurrency = (charge.currency ?? "eur").toUpperCase();
  const refundLabel = isPartialRefund ? "Partial refund" : "Refund";
  await notifySlack({
    channel: "ops",
    kind: "stripe_refund",
    text: `:money_with_wings: ${refundLabel} — payment #${existingPayment.id} ${refundCurrency} ${refundAmount?.toFixed(2) ?? "?"} (charge ${escapeSlack(charge.id)})${isPartialRefund ? " — access preserved" : ""}`,
    username: "ops_alerts",
  });
}

// Chargebacks: Stripe holds the funds the moment the dispute is created. We
// mirror that on our side so the report re-locks automatically — the access
// query filters payments by status=succeeded, so flipping to disputed drops
// the row from access computation. If the merchant later wins the dispute,
// Stripe emits charge.dispute.closed with status=won and we restore the row.
async function syncDisputeEvent({
  dispute,
  event,
  outcome,
}: {
  dispute: Stripe.Dispute;
  event: Stripe.Event;
  outcome: "opened" | "closed";
}) {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
  const paymentIntentId =
    typeof dispute.payment_intent === "string"
      ? dispute.payment_intent
      : (dispute.payment_intent?.id ?? null);

  const existingPayment = await fetchExistingPayment({
    stripeChargeId: chargeId ?? null,
    stripePaymentIntentId: paymentIntentId,
  });

  if (!existingPayment?.id) {
    if (await syncPayToStartDisputeBeforeClaim({ dispute, event, outcome, paymentIntentId })) {
      return;
    }
    if (await syncGuideDispute({ dispute, event, outcome, paymentIntentId })) return;
    if (await syncLibidoDispute({ dispute, outcome, paymentIntentId })) {
      await upsertWebhookEventRecord({
        event,
        processed: true,
        processingError: null,
        stripePaymentIntentId: paymentIntentId,
      });
      return;
    }
    await upsertWebhookEventRecord({
      event,
      processed: false,
      processingError: "payment_not_found_for_dispute",
      stripePaymentIntentId: paymentIntentId,
    });
    return;
  }

  // Re-lock on dispute open. On close, only restore if the merchant won —
  // lost / warning_closed / charge_refunded outcomes leave the payment locked.
  const restoreToSucceeded = outcome === "closed" && dispute.status === "won";
  const nextStatus = restoreToSucceeded ? "succeeded" : "disputed";

  const updateResponse = await supabaseServiceFetch(
    `/rest/v1/payment?id=eq.${existingPayment.id}`,
    {
      body: JSON.stringify({
        status: nextStatus,
        updated_date_time: new Date().toISOString(),
      }),
      headers: { Prefer: "return=minimal" },
      method: "PATCH",
    }
  );

  if (!updateResponse.ok) {
    throw new Error("payment_dispute_update_failed");
  }

  if (existingPayment.personal_report_id) {
    // As for a refund: only a payment that wrote the report's payment fields writes them.
    if (wroteReportPaymentFields(existingPayment.metadata)) {
      await updatePersonalReportPayment({
        amount: toAmount(dispute.amount),
        paymentId: existingPayment.id,
        personalReportId: existingPayment.personal_report_id,
        status: nextStatus,
      });
    }
    // Opened: lock what it paid for. Won: open it again. Lost: it stays locked from the open.
    if (outcome === "opened") {
      await changeAccessOrAlert("revoke", existingPayment.id, existingPayment.personal_report_id);
      await alertIfAll14CreditedPayment(existingPayment.id, existingPayment.personal_report_id);
      await alertIfInitialCreditedPayment(existingPayment.id, existingPayment.personal_report_id);
    } else if (restoreToSucceeded) {
      await changeAccessOrAlert("regrant", existingPayment.id, existingPayment.personal_report_id);
    }
  }
  // A claimed pay-to-start payment: keep its entitlement's status in step for readouts.
  if (outcome === "opened") await voidEntitlementByPaymentIntent(paymentIntentId);
  else if (restoreToSucceeded) await restoreDisputedEntitlement(paymentIntentId);

  await upsertWebhookEventRecord({
    event,
    paymentId: existingPayment.id,
    processed: true,
    processingError: null,
    stripePaymentIntentId: paymentIntentId,
  });

  const disputeAmount = toAmount(dispute.amount);
  const disputeCurrency = (dispute.currency ?? "eur").toUpperCase();
  if (outcome === "opened") {
    await notifySlack({
      channel: "ops",
      kind: "stripe_dispute_opened",
      text: `:rotating_light: Dispute opened — payment #${existingPayment.id} ${disputeCurrency} ${disputeAmount?.toFixed(2) ?? "?"} — reason: ${escapeSlack(dispute.reason ?? "unknown")}`,
      username: "ops_alerts",
    });
  } else {
    const verdict = dispute.status === "won" ? ":trophy: WON" : `:no_entry: ${dispute.status}`;
    await notifySlack({
      channel: "ops",
      kind: "stripe_dispute_resolved",
      text: `Dispute resolved (${verdict}) — payment #${existingPayment.id} ${disputeCurrency} ${disputeAmount?.toFixed(2) ?? "?"} — access ${restoreToSucceeded ? "restored" : "stays locked"}`,
      username: "ops_alerts",
    });
  }
}

// ─── Pay to start the survey ──────────────────────────────────────────────────
// A visitor pays on /sexual-archetype before any survey, user or report exists, so the
// money lives on a prepaid_report_access entitlement until a submitted survey claims it
// (features/pay-to-start). Whether a session is paid is decided in
// features/pay-to-start/server/confirm.ts; turning a claimed, paid entitlement into the
// usual payment row, report link and tier happens here, beside the code that writes them
// for every other purchase.

/** Stripe's id for the PaymentIntent behind a charge or dispute. */
function paymentIntentIdOf(value: Stripe.Charge["payment_intent"]): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/**
 * The payment row's metadata for a pay-to-start purchase. `plan` and `archetype` drive
 * access exactly as the same plan bought after the survey (the full report, or the initial
 * unlock); `journey` and `prepaid` let readouts tell the two apart (the money arrived on
 * `paidAt`, not on this row's day).
 */
function payToStartPaymentMetadata({
  archetype,
  entitlement,
  promotion,
  reportToken,
  risk,
  stripePaymentStatus,
}: {
  archetype: string | null;
  entitlement: Entitlement;
  promotion?: ReturnType<typeof getStripeCheckoutPromotionSummary>;
  reportToken: string | null;
  risk?: { level: string | null; score: number | null };
  stripePaymentStatus?: string | null;
}): Record<string, unknown> {
  const amount = toAmount(entitlement.amount_cents);
  const listPrice = toAmount(entitlement.list_price_cents);
  return {
    plan: offerDefinitionOf(entitlement.offer).grant.plan,
    archetype,
    checkoutSessionId: entitlement.stripe_session_id,
    journey: PAY_TO_START_JOURNEY,
    offer: entitlement.offer,
    prepaid: "true",
    prepaidEntitlementId: entitlement.id,
    paidAt: entitlement.paid_at,
    currentPrice: amount !== null ? amount.toFixed(2) : null,
    listPrice: listPrice !== null ? listPrice.toFixed(2) : null,
    reportToken,
    ...(stripePaymentStatus !== undefined && { stripePaymentStatus }),
    ...(promotion && {
      promotionCode: promotion.promotionCode,
      couponId: promotion.couponId,
      couponName: promotion.couponName,
      couponPercentOff: promotion.couponPercentOff,
      couponAmountOff: promotion.couponAmountOff !== null ? promotion.couponAmountOff / 100 : null,
      discountAmount: promotion.discountAmount,
    }),
    ...(risk && { riskLevel: risk.level, riskScore: risk.score }),
  };
}

/**
 * The payment row, item, report link and tier for an entitlement that is paid and bound
 * to a submission: the report then opens exactly as one bought after the survey. Returns
 * the payment id, or null when the entitlement is not ready (unpaid, unclaimed, refunded).
 * The initial unlock writes no tier: its payment row is what opens it.
 *
 * Idempotent: an existing payment row for the session or intent is reused as it stands,
 * and the entitlement is stamped last, so a failure part-way leaves it for the sweep
 * (`listBoundUnapplied`) to finish. No Stripe call: this runs inside the survey submit,
 * and the card and receipt details follow after the response.
 */
export async function applyPayToStartEntitlement({
  entitlement,
  reportToken,
  stripe,
}: {
  entitlement: Entitlement;
  reportToken?: string | null;
  stripe?: Stripe | null;
}): Promise<number | null> {
  const submissionId = entitlement.consumed_submission_id;
  if (entitlement.status !== "succeeded" || !submissionId) return null;
  if (entitlement.payment_id) return entitlement.payment_id;

  const context = await resolveSubmissionAccessContext({ submissionId });
  if (!context?.userId) throw new Error("pts_apply_missing_user");
  const personalReport = await ensurePersonalReportForSubmission({
    reportToken: reportToken ?? null,
    submissionId,
  });
  if (!personalReport?.id) throw new Error("pts_apply_missing_personal_report");

  const archetype = await lookupPrimaryArchetypeForSubmission(submissionId);
  if (!archetype) throw new Error("pts_apply_missing_archetype");
  const token = reportToken ?? (await lookupReportTokenForSubmission(submissionId));
  const offer = offerDefinitionOf(entitlement.offer);
  const amount = toAmount(entitlement.amount_cents);

  const existing = await fetchExistingPayment({
    checkoutSessionId: entitlement.stripe_session_id,
    stripePaymentIntentId: entitlement.stripe_payment_intent_id,
  });
  const paymentId =
    existing?.id ??
    (await upsertPaymentRecord({
      amount,
      // Stripe's address decides is_test; the survey's covers a checkout that had none.
      buyerEmail: entitlement.customer_email ?? context.userEmail ?? null,
      cardBrand: null,
      cardExpMonth: null,
      cardExpYear: null,
      cardLast4: null,
      currency: entitlement.currency,
      description: offer.productName,
      failureCode: null,
      failureMessage: null,
      ipAddress: null,
      metadata: payToStartPaymentMetadata({ archetype, entitlement, reportToken: token }),
      paymentDateTime: entitlement.paid_at ?? new Date().toISOString(),
      paymentId: null,
      paymentMethodId: null,
      paymentMethodType: null,
      personalReportId: personalReport.id,
      pricingQuoteId: null,
      receiptUrl: null,
      status: "succeeded",
      stripeChargeId: null,
      stripeCustomerId: null,
      stripePaymentIntentId: entitlement.stripe_payment_intent_id,
      userAgent: null,
      userId: context.userId,
    }));
  if (!paymentId) throw new Error("pts_apply_payment_persist_failed");

  await ensurePaymentItem({ amount, itemName: offer.productName, paymentId });
  await updatePersonalReportPayment({
    amount,
    paymentId,
    personalReportId: personalReport.id,
    status: "succeeded",
  });
  if (offer.grant.kind === "report_plan") {
    await upsertArchetypeTierForPersonalReport({
      archetype,
      personalReportId: personalReport.id,
      tier: offer.grant.plan,
    });
  }

  const stampedNow = await setEntitlementPaymentId({ id: entitlement.id, paymentId });
  if (stampedNow) {
    const applied = { ...entitlement, payment_id: paymentId };
    const internalTag = isStaffEmail(applied.customer_email) ? ":test_tube: [internal] " : "";
    scheduleAfterResponse("pts-applied", async () => {
      await fillPayToStartPaymentDetails({
        archetype,
        entitlement: applied,
        paymentId,
        reportToken: token,
        stripe: stripe ?? getStripeServerClient(),
      }).catch((err) =>
        logger.warn({ err: sanitizeError(err), paymentId }, "pay-to-start: payment details failed")
      );
      await notifySlack({
        channel: "payments",
        kind: "pts_claimed",
        text: `${internalTag}:white_check_mark: Pay to start: survey finished and the ${
          offer.grant.kind === "report_plan"
            ? "full report unlocked"
            : "initial report pre-unlocked"
        } (entitlement #${applied.id}, payment #${paymentId}, submission #${submissionId}).`,
        username: "payment_notification",
        context: { entitlementId: applied.id, paymentId, submissionId },
      });
      await refreshJourneyMessage(submissionId, "paid");
    });
  }
  return paymentId;
}

/**
 * The card, receipt and promotion details Stripe holds, written onto the payment row
 * after the survey response has gone. Best-effort: the row already unlocks the report.
 */
async function fillPayToStartPaymentDetails({
  archetype,
  entitlement,
  paymentId,
  reportToken,
  stripe,
}: {
  archetype: string;
  entitlement: Entitlement;
  paymentId: number;
  reportToken: string | null;
  stripe: Stripe | null;
}): Promise<void> {
  if (!stripe || !entitlement.stripe_session_id) return;
  const session = await stripe.checkout.sessions.retrieve(entitlement.stripe_session_id, {
    expand: [...STRIPE_CHECKOUT_SESSION_EXPAND, "payment_intent.latest_charge"],
  });
  const intent =
    session.payment_intent && typeof session.payment_intent !== "string"
      ? session.payment_intent
      : null;
  const charge =
    intent?.latest_charge && typeof intent.latest_charge !== "string" ? intent.latest_charge : null;
  const details = getChargeDetails(charge);
  const response = await supabaseServiceFetch(`/rest/v1/payment?id=eq.${paymentId}`, {
    body: JSON.stringify({
      card_brand: details.cardBrand,
      card_exp_month: details.cardExpMonth,
      card_exp_year: details.cardExpYear,
      card_last4: details.cardLast4,
      metadata: payToStartPaymentMetadata({
        archetype,
        entitlement,
        promotion: getStripeCheckoutPromotionSummary(session),
        reportToken,
        risk: { level: details.riskLevel, score: details.riskScore },
        stripePaymentStatus: session.payment_status ?? null,
      }),
      payment_method_type: details.paymentMethodType,
      receipt_url: details.receiptUrl,
      stripe_charge_id: charge?.id ?? null,
      stripe_customer_id:
        typeof session.customer === "string" ? session.customer : (session.customer?.id ?? null),
      stripe_payment_method_id:
        typeof intent?.payment_method === "string"
          ? intent.payment_method
          : (intent?.payment_method?.id ?? null),
      updated_date_time: new Date().toISOString(),
    }),
    headers: { Prefer: "return=minimal" },
    method: "PATCH",
  });
  if (!response.ok) {
    logger.warn(
      { paymentId, status: response.status },
      "pay-to-start: payment details update failed"
    );
  }
}

/**
 * Confirm a session, then apply its entitlement if a survey has already claimed it (the
 * survey finished before the money settled). For the webhook, the status page, the
 * checkout route and the sweep. An apply failure is reported, never thrown: the payment
 * is confirmed either way, and the sweep finishes the apply.
 */
export async function settlePayToStartSession({
  sessionId,
  source,
  stripe,
}: {
  sessionId: string;
  source: ConfirmSource;
  stripe: Stripe;
}): Promise<ConfirmResult & { paymentId: number | null }> {
  const outcome = await confirmPayToStartSession({ sessionId, source, stripe });
  let paymentId = outcome.entitlement?.payment_id ?? null;
  const entitlement = outcome.entitlement;
  if (
    outcome.state === "paid" &&
    entitlement?.status === "succeeded" &&
    entitlement.consumed_submission_id &&
    !entitlement.payment_id
  ) {
    try {
      paymentId = await applyPayToStartEntitlement({ entitlement, stripe });
    } catch (err) {
      await reportPayToStartApplyFailure(entitlement, err, source);
    }
  }
  return { ...outcome, paymentId };
}

/** #ops: a paid, claimed entitlement whose report did not unlock. The sweep retries it. */
export async function reportPayToStartApplyFailure(
  entitlement: Entitlement,
  err: unknown,
  source: ConfirmSource
): Promise<void> {
  logger.error(
    { err: sanitizeError(err), entitlementId: entitlement.id, source },
    "pay-to-start: apply failed"
  );
  await notifySlack({
    channel: "ops",
    kind: "pts_apply_failed",
    text: `:rotating_light: Pay to start: entitlement #${entitlement.id} is paid and claimed by submission #${entitlement.consumed_submission_id ?? "?"}, but unlocking the report failed (${escapeSlack(
      err instanceof Error ? err.message : "unknown"
    )}, seen by ${source}). The payment sweep retries it every run; check it went through.`,
    username: "ops_alerts",
  }).catch(() => undefined);
}

async function syncPayToStartCheckoutSession({
  event,
  eventStatus,
  session,
  stripe,
}: {
  event: Stripe.Event;
  eventStatus: PaymentStatus;
  session: Stripe.Checkout.Session;
  stripe: Stripe;
}) {
  const outcome = await settlePayToStartSession({
    sessionId: session.id,
    source: "webhook",
    stripe,
  });
  const entitlement = outcome.entitlement;

  if (eventStatus === "failed" && entitlement && outcome.state !== "paid") {
    await notifySlack({
      channel: "ops",
      kind: "pts_async_payment_failed",
      text: `:credit_card: Pay to start: a delayed payment failed for entitlement #${entitlement.id}${
        entitlement.consumed_submission_id
          ? `, after the buyer finished the survey (submission #${entitlement.consumed_submission_id}); the report stays locked`
          : ""
      }.`,
      username: "ops_alerts",
    });
  }

  logger.info(
    { eventId: event.id, entitlementId: entitlement?.id ?? null, state: outcome.state },
    "pay-to-start: webhook settled"
  );
  await upsertWebhookEventRecord({
    event,
    paymentId: outcome.paymentId,
    processed: true,
    processingError: null,
    stripePaymentIntentId: entitlement?.stripe_payment_intent_id ?? null,
  });
}

/**
 * A refund on a pay-to-start payment no survey has claimed yet, so there is no payment
 * row to find. A full refund voids the entitlement; a partial one keeps it working, as a
 * partial refund keeps a report unlocked. Returns false when it is not one of ours.
 */
async function syncPayToStartRefundBeforeClaim({
  charge,
  event,
}: {
  charge: Stripe.Charge;
  event: Stripe.Event;
}): Promise<boolean> {
  const paymentIntentId = paymentIntentIdOf(charge.payment_intent);
  const entitlement = paymentIntentId
    ? await findEntitlementByPaymentIntent(paymentIntentId)
    : null;
  if (!entitlement) return false;

  const captured = charge.amount_captured ?? charge.amount ?? 0;
  const refunded = charge.amount_refunded ?? 0;
  const isPartialRefund = refunded > 0 && refunded < captured;
  if (!isPartialRefund) await voidEntitlementByPaymentIntent(paymentIntentId);

  await upsertWebhookEventRecord({
    event,
    processed: true,
    processingError: null,
    stripePaymentIntentId: paymentIntentId,
  });
  const amount = toAmount(refunded);
  await notifySlack({
    channel: "ops",
    kind: "pts_refund",
    text: `:money_with_wings: ${isPartialRefund ? "Partial refund" : "Refund"} on pay to start, entitlement #${entitlement.id}, ${(charge.currency ?? "eur").toUpperCase()} ${amount?.toFixed(2) ?? "?"}, before any survey claimed it: ${
      isPartialRefund ? "it still unlocks the report." : "it no longer unlocks anything."
    }`,
    username: "ops_alerts",
  });
  return true;
}

/** A dispute on a pay-to-start payment no survey has claimed yet. False when not ours. */
async function syncPayToStartDisputeBeforeClaim({
  dispute,
  event,
  outcome,
  paymentIntentId,
}: {
  dispute: Stripe.Dispute;
  event: Stripe.Event;
  outcome: "opened" | "closed";
  paymentIntentId: string | null;
}): Promise<boolean> {
  const entitlement = paymentIntentId
    ? await findEntitlementByPaymentIntent(paymentIntentId)
    : null;
  if (!entitlement) return false;

  const won = outcome === "closed" && dispute.status === "won";
  if (outcome === "opened") await voidEntitlementByPaymentIntent(paymentIntentId);
  else if (won) await restoreDisputedEntitlement(paymentIntentId);

  await upsertWebhookEventRecord({
    event,
    processed: true,
    processingError: null,
    stripePaymentIntentId: paymentIntentId,
  });
  await notifySlack({
    channel: "ops",
    kind: outcome === "opened" ? "stripe_dispute_opened" : "stripe_dispute_resolved",
    text:
      outcome === "opened"
        ? `:rotating_light: Dispute opened on pay to start, entitlement #${entitlement.id}, before any survey claimed it; it no longer unlocks anything. Reason: ${escapeSlack(dispute.reason ?? "unknown")}`
        : `Dispute resolved (${won ? ":trophy: WON" : `:no_entry: ${escapeSlack(dispute.status)}`}) on pay to start, entitlement #${entitlement.id}: ${won ? "it unlocks the report again." : "it stays void."}`,
    username: "ops_alerts",
  });
  return true;
}

/**
 * A body confidence guide session (journey "guide"). Confirming it does everything: it flips the
 * purchase to paid (or expired, or refunded) and runs the one-time effects once. A throw goes on
 * to the caller, so Stripe sends the event again.
 */
async function syncGuideCheckoutSession({
  event,
  eventStatus,
  session,
  stripe,
}: {
  event: Stripe.Event;
  eventStatus: PaymentStatus;
  session: Stripe.Checkout.Session;
  stripe: Stripe;
}) {
  const outcome = await confirmGuideSession({ sessionId: session.id, source: "webhook", stripe });
  const purchase = outcome.purchase;

  if (eventStatus === "failed" && purchase && outcome.state !== "paid") {
    await notifySlack({
      channel: "ops",
      kind: "guide_async_payment_failed",
      text: `:credit_card: Body confidence guide: a delayed payment failed for purchase #${purchase.id}, so the guide stays locked.`,
      username: "ops_alerts",
    }).catch(() => undefined);
  }

  logger.info(
    { eventId: event.id, purchaseId: purchase?.id ?? null, state: outcome.state },
    "guide purchase: webhook settled"
  );
  await upsertWebhookEventRecord({
    event,
    processed: true,
    processingError: null,
    stripePaymentIntentId: purchase?.stripe_payment_intent_id ?? null,
  });
}

/**
 * A Libido Blueprint session (journey "libido_blueprint"). Confirming it does everything: it flips
 * the payment row (paid, expired, failed or refunded), opens the report and runs the one-time
 * effects once (features/libido-blueprint/server/confirm.ts). A throw goes on to the caller, so
 * Stripe sends the event again.
 */
async function syncLibidoCheckoutSession({
  event,
  eventStatus,
  session,
  stripe,
}: {
  event: Stripe.Event;
  eventStatus: PaymentStatus;
  session: Stripe.Checkout.Session;
  stripe: Stripe;
}) {
  const outcome = await confirmLibidoSession({ sessionId: session.id, source: "webhook", stripe });
  const payment = outcome.payment;

  if (eventStatus === "failed" && payment && outcome.state !== "paid") {
    await notifySlack({
      channel: "ops",
      kind: "libido_blueprint_async_payment_failed",
      text: `:credit_card: Libido Blueprint: a delayed payment failed (payment ${payment.id.slice(0, 8)}), so the report stays locked.`,
      username: "ops_alerts",
    }).catch(() => undefined);
  }

  logger.info(
    { eventId: event.id, paymentId: payment?.id ?? null, state: outcome.state },
    "libido payment: webhook settled"
  );
  await upsertWebhookEventRecord({
    event,
    processed: true,
    processingError: null,
    stripePaymentIntentId: payment?.stripe_payment_intent_id ?? null,
  });
}

/**
 * A refund on a body confidence guide purchase. A full refund locks the guide again; a partial
 * one keeps it open, as a partial refund keeps a report open. False when it is not a guide's.
 */
async function syncGuideRefund({
  charge,
  event,
}: {
  charge: Stripe.Charge;
  event: Stripe.Event;
}): Promise<boolean> {
  const paymentIntentId = paymentIntentIdOf(charge.payment_intent);
  const purchase = paymentIntentId ? await findPurchaseByPaymentIntent(paymentIntentId) : null;
  if (!purchase) return false;

  const captured = charge.amount_captured ?? charge.amount ?? 0;
  const refunded = charge.amount_refunded ?? 0;
  const isPartialRefund = refunded > 0 && refunded < captured;
  if (!isPartialRefund) await voidPurchaseByPaymentIntent(paymentIntentId);

  await upsertWebhookEventRecord({
    event,
    processed: true,
    processingError: null,
    stripePaymentIntentId: paymentIntentId,
  });
  const amount = toAmount(refunded);
  await notifySlack({
    channel: "ops",
    kind: "guide_refund",
    text: `:money_with_wings: ${isPartialRefund ? "Partial refund" : "Refund"} on the body confidence guide, purchase #${purchase.id}, ${(charge.currency ?? "eur").toUpperCase()} ${amount?.toFixed(2) ?? "?"}: ${
      isPartialRefund ? "it still opens the guide." : "it no longer opens the guide."
    }`,
    username: "ops_alerts",
  }).catch(() => undefined);
  return true;
}

/** A dispute on a body confidence guide purchase. False when it is not a guide's. */
async function syncGuideDispute({
  dispute,
  event,
  outcome,
  paymentIntentId,
}: {
  dispute: Stripe.Dispute;
  event: Stripe.Event;
  outcome: "opened" | "closed";
  paymentIntentId: string | null;
}): Promise<boolean> {
  const purchase = paymentIntentId ? await findPurchaseByPaymentIntent(paymentIntentId) : null;
  if (!purchase) return false;

  const won = outcome === "closed" && dispute.status === "won";
  if (outcome === "opened") await voidPurchaseByPaymentIntent(paymentIntentId);
  else if (won) await restorePurchaseByPaymentIntent(paymentIntentId);

  await upsertWebhookEventRecord({
    event,
    processed: true,
    processingError: null,
    stripePaymentIntentId: paymentIntentId,
  });
  await notifySlack({
    channel: "ops",
    kind: outcome === "opened" ? "stripe_dispute_opened" : "stripe_dispute_resolved",
    text:
      outcome === "opened"
        ? `:rotating_light: Dispute opened on the body confidence guide, purchase #${purchase.id}; it no longer opens the guide. Reason: ${escapeSlack(dispute.reason ?? "unknown")}`
        : `Dispute resolved (${won ? ":trophy: WON" : `:no_entry: ${escapeSlack(dispute.status)}`}) on the body confidence guide, purchase #${purchase.id}: ${won ? "it opens the guide again." : "it stays locked."}`,
    username: "ops_alerts",
  }).catch(() => undefined);
  return true;
}

export async function processStripeWebhookEvent({
  event,
  stripe,
}: {
  event: Stripe.Event;
  stripe: Stripe;
}) {
  try {
    const existingWebhookEvent = await fetchWebhookEventRecord(event.id);
    if (existingWebhookEvent?.processed) {
      return;
    }

    if (!isStripeObjectShape(event.data.object)) {
      await upsertWebhookEventRecord({
        event,
        processed: false,
        processingError: "event_payload_invalid_shape",
        stripePaymentIntentId: null,
      });
      return;
    }

    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        await syncCheckoutSessionPayment({ event, eventStatus: "succeeded", session, stripe });
        return;
      }
      case "checkout.session.async_payment_failed": {
        const session = event.data.object as Stripe.Checkout.Session;
        await syncCheckoutSessionPayment({ event, eventStatus: "failed", session, stripe });
        return;
      }
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        await syncCheckoutSessionPayment({ event, eventStatus: "canceled", session, stripe });
        return;
      }
      case "charge.refunded":
        await syncRefundEvent({ charge: event.data.object as Stripe.Charge, event });
        return;
      case "charge.dispute.created":
        await syncDisputeEvent({
          dispute: event.data.object as Stripe.Dispute,
          event,
          outcome: "opened",
        });
        return;
      case "charge.dispute.closed":
        await syncDisputeEvent({
          dispute: event.data.object as Stripe.Dispute,
          event,
          outcome: "closed",
        });
        return;
      default:
        await upsertWebhookEventRecord({
          event,
          processed: true,
          processingError: null,
          stripePaymentIntentId: null,
        });
        // Surface previously-unhandled Stripe event types so we catch new
        // behaviors before they become invisible regressions. Marked
        // processed=true above so the dead-letter logic doesn't retry.
        logger.info({ eventId: event.id, type: event.type }, "Stripe webhook: unknown event type");
        await notifySlack({
          channel: "ops",
          kind: "stripe_unknown_event",
          text: `:question: Stripe webhook saw an unhandled event type — *${escapeSlack(event.type)}* (event ${escapeSlack(event.id)}). Consider adding a handler or explicit ignore.`,
          username: "ops_alerts",
        });
    }
  } catch (error) {
    logger.error(
      { err: sanitizeError(error), eventId: event.id, type: event.type },
      "Stripe webhook fulfillment failed"
    );

    await upsertWebhookEventRecord({
      event,
      processed: false,
      processingError: error instanceof Error ? error.message : "unknown_webhook_error",
      stripePaymentIntentId: null,
    });

    throw error;
  }
}
