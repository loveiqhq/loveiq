import Stripe from "stripe";
import type { ReportAccessPlan } from "@features/report/server/access";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

// Pinning the API version makes Stripe API changes deterministic — they cannot
// silently shift behavior on us between SDK upgrades.
//
// IMPORTANT: This pin only affects outbound SDK calls. The Stripe dashboard's
// webhook endpoint config has its own per-endpoint API version. Both must
// agree, or webhook event payload shapes can drift from what the parsing
// code below expects. Verify in Stripe dashboard → Developers → Webhooks
// → click endpoint → "API version" matches the constant below.
const STRIPE_API_VERSION = "2026-04-22.dahlia" as const;

export const STRIPE_CHECKOUT_DISABLED_MESSAGE =
  "Checkout preview only. Payments are not enabled in this environment yet.";

const SUPABASE_TIMEOUT_MS = 5_000;

export type StripeCheckoutSessionResponse =
  | {
      enabled: false;
      message: string;
      reason: "checkout_disabled";
    }
  | {
      enabled: true;
      url: string;
    };

export interface StripeCheckoutPurchaseAnalytics {
  value: number;
  currency: string;
  transaction_id: string;
  pricing_cluster_id?: string;
  base_price_bucket?: string;
  experiment_group?: string;
  discount_step?: number;
  country_tier?: string;
  device_type?: string;
  traffic_source?: string;
  engagement_score?: number;
  behavioral_bucket?: string;
  initial_price?: number;
  promotion_code?: string;
  coupon_id?: string;
  coupon_name?: string;
  coupon_percent_off?: number;
  coupon_amount_off?: number;
  discount_amount?: number;
  /** A staff payer: never a GA4 purchase or an Ads conversion. */
  isTest: boolean;
}

export type StripeCheckoutSessionStatusResponse =
  | {
      enabled: false;
      message: string;
      reason: "checkout_disabled";
    }
  | {
      enabled: true;
      accessPlan: ReportAccessPlan;
      /**
       * Only on an initial-unlock session (the EUR 1.99 gate's): whether THIS purchase is
       * recorded. It opens no plan, so `accessPlan` can't say it landed.
       */
      initialUnlock?: boolean;
      paymentStatus: string | null;
      purchaseAnalytics: StripeCheckoutPurchaseAnalytics | null;
      sessionStatus: string | null;
      surveySubmissionId: number | null;
    };

let stripeClient: Stripe | null = null;

type CheckoutSessionDiscount = NonNullable<Stripe.Checkout.Session["discounts"]>[number];

export interface StripeCheckoutPromotionSummary {
  couponAmountOff: number | null;
  couponId: string | null;
  couponName: string | null;
  couponPercentOff: number | null;
  discountAmount: number | null;
  promotionCode: string | null;
}

export const STRIPE_CHECKOUT_SESSION_EXPAND = [
  "discounts.coupon",
  "discounts.promotion_code",
  "discounts.promotion_code.promotion.coupon",
] satisfies NonNullable<Stripe.Checkout.SessionRetrieveParams["expand"]>;

function getExpandedCoupon(
  discount: CheckoutSessionDiscount | null | undefined
): Stripe.Coupon | null {
  if (!discount) {
    return null;
  }

  if (discount.coupon && typeof discount.coupon !== "string") {
    return discount.coupon;
  }

  const promotionCode = discount.promotion_code;
  if (!promotionCode || typeof promotionCode === "string") {
    return null;
  }

  const coupon = promotionCode.promotion.coupon;
  return coupon && typeof coupon !== "string" ? coupon : null;
}

function getPromotionCodeValue(discount: CheckoutSessionDiscount | null | undefined) {
  const promotionCode = discount?.promotion_code;
  if (!promotionCode) {
    return null;
  }

  return typeof promotionCode === "string" ? null : promotionCode.code;
}

function toMajorCurrencyAmount(minorUnits: number | null | undefined) {
  if (typeof minorUnits !== "number" || !Number.isFinite(minorUnits)) {
    return null;
  }

  return minorUnits / 100;
}

export function getStripeCheckoutPromotionSummary(
  session: Stripe.Checkout.Session
): StripeCheckoutPromotionSummary | null {
  const primaryDiscount =
    session.discounts?.find((discount) => discount.promotion_code != null) ??
    session.discounts?.[0] ??
    null;

  const coupon = getExpandedCoupon(primaryDiscount);
  const promotionCode = getPromotionCodeValue(primaryDiscount);
  const discountAmount = toMajorCurrencyAmount(session.total_details?.amount_discount ?? null);

  if (!coupon && !promotionCode && discountAmount === null) {
    return null;
  }

  return {
    couponAmountOff: coupon?.amount_off ?? null,
    couponId: coupon?.id ?? null,
    couponName: coupon?.name ?? null,
    couponPercentOff: coupon?.percent_off ?? null,
    discountAmount,
    promotionCode,
  };
}

function normalizeCustomerEmail(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null;
}

function getSubmissionUserEmail(
  appUser:
    | {
        email: string | null;
      }
    | Array<{
        email: string | null;
      }>
    | null
) {
  if (Array.isArray(appUser)) {
    return normalizeCustomerEmail(appUser[0]?.email ?? null);
  }

  return normalizeCustomerEmail(appUser?.email ?? null);
}

export function isStripeCheckoutEnabled() {
  return process.env.STRIPE_CHECKOUT_ENABLED === "true";
}

let hasWarnedMissingConfig = false;

function warnIfMisconfigured() {
  if (hasWarnedMissingConfig) return;
  if (!isStripeCheckoutEnabled()) return;

  const missing: string[] = [];
  if (!process.env.STRIPE_SECRET_KEY) missing.push("STRIPE_SECRET_KEY");
  if (!process.env.STRIPE_WEBHOOK_SECRET) missing.push("STRIPE_WEBHOOK_SECRET");
  if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
    missing.push("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY");
  }

  if (missing.length > 0) {
    hasWarnedMissingConfig = true;
    logger.error(
      { missing },
      "Stripe checkout flag is enabled but required Stripe env vars are missing — checkout will return 503"
    );
  }
}

export function getStripeServerClient() {
  const secretKey = process.env.STRIPE_SECRET_KEY;

  if (!secretKey) {
    warnIfMisconfigured();
    return null;
  }

  if (!stripeClient) {
    stripeClient = new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION });
  }

  return stripeClient;
}

/** How long one read of the account's tax settings is trusted. */
const TAX_STATUS_TTL_MS = 10 * 60_000;
let taxStatus: { at: number; active: Promise<boolean> } | null = null;

/**
 * Stripe Tax on a checkout, so the receipt and invoice show the VAT the price includes
 * (LoveIQ Sync, 12 Oct 2026: "Stripe invoices for paid reports must show German VAT").
 * Every line is `tax_behavior: "inclusive"`, so the price a reader sees stays the total.
 * What is charged follows the account's tax registrations: with none, Stripe adds nothing.
 *
 * On only where that mode's tax settings are active. In a mode without them (the test
 * account staging runs on), Stripe refuses a session that asks for automatic tax, and a
 * checkout that cannot open costs more than a receipt without a VAT line.
 */
export async function automaticTax(
  stripe: Stripe
): Promise<Pick<Stripe.Checkout.SessionCreateParams, "automatic_tax">> {
  if (!taxStatus || Date.now() - taxStatus.at > TAX_STATUS_TTL_MS) {
    taxStatus = {
      at: Date.now(),
      active: Promise.resolve()
        .then(() => stripe.tax.settings.retrieve())
        .then((settings) => settings.status === "active")
        .catch((err: unknown) => {
          logger.warn(
            { err: err instanceof Error ? err.message : String(err) },
            "stripe: tax settings unreadable; checkout opens without automatic tax"
          );
          return false;
        }),
    };
  }
  return (await taxStatus.active) ? { automatic_tax: { enabled: true } } : {};
}

/** For tests: forget the cached tax status. */
export function resetAutomaticTaxCache() {
  taxStatus = null;
}

/**
 * Every checkout's session, with automatic tax when the account has it (`automaticTax`).
 *
 * A session Stripe refuses over tax is made again without it, and that is an error in the
 * log (so a #prod-alerts post): a sale with a receipt missing its VAT line beats no sale.
 * Any other refusal is the caller's, as before. The tax variant has its own idempotency
 * key, because Stripe refuses a reused key whose parameters differ.
 */
export async function createCheckoutSession(
  stripe: Stripe,
  params: Stripe.Checkout.SessionCreateParams,
  idempotencyKey: string
): Promise<Stripe.Checkout.Session> {
  const tax = await automaticTax(stripe);
  if (!tax.automatic_tax) return stripe.checkout.sessions.create(params, { idempotencyKey });
  try {
    return await stripe.checkout.sessions.create(
      { ...params, ...tax },
      { idempotencyKey: `${idempotencyKey}:tax` }
    );
  } catch (err) {
    const e = err as { type?: string; param?: string; message?: string };
    const overTax =
      e?.type === "StripeInvalidRequestError" &&
      (e.param?.startsWith("automatic_tax") || /\btax/i.test(e.message ?? ""));
    if (!overTax) throw err;
    logger.error(
      { param: e.param, message: e.message?.slice(0, 200) },
      "stripe: checkout refused automatic tax; opened without it, so this receipt shows no VAT"
    );
    return stripe.checkout.sessions.create(params, { idempotencyKey });
  }
}

/** How the credit reads on Stripe's page and the receipt. */
export const UPGRADE_CREDIT_COUPON_NAME = "Reports you already bought";
/** The initial unlock's EUR 10 off the full report, as Stripe's page and the receipt name it. */
export const INITIAL_CREDIT_COUPON_NAME = "Initial report credit";

/**
 * The coupon that takes a reader's upgrade credit off All 14 (`getUpgradeCreditCents`).
 * One per amount, made on first use and then shared: a coupon is not a promotion code,
 * so nobody can type it, and a stable id keeps a double click on one idempotent session.
 */
export async function ensureUpgradeCreditCoupon(
  stripe: Stripe,
  amountOffCents: number
): Promise<string> {
  return ensureCreditCoupon(
    stripe,
    `upgrade_credit_eur_${amountOffCents}`,
    amountOffCents,
    UPGRADE_CREDIT_COUPON_NAME
  );
}

/**
 * The coupon that takes the initial unlock's credit off the full report (`applyInitialCredit`),
 * under its own id and name: the same amount can already exist as an All 14 coupon.
 */
export async function ensureInitialCreditCoupon(
  stripe: Stripe,
  amountOffCents: number
): Promise<string> {
  return ensureCreditCoupon(
    stripe,
    `initial_credit_eur_${amountOffCents}`,
    amountOffCents,
    INITIAL_CREDIT_COUPON_NAME
  );
}

async function ensureCreditCoupon(
  stripe: Stripe,
  id: string,
  amountOffCents: number,
  name: string
): Promise<string> {
  try {
    await stripe.coupons.retrieve(id);
    return id;
  } catch (err) {
    if ((err as { code?: string }).code !== "resource_missing") throw err;
  }
  try {
    await stripe.coupons.create({
      id,
      amount_off: amountOffCents,
      currency: "eur",
      duration: "once",
      name,
    });
  } catch (err) {
    // Another checkout made it first.
    if ((err as { code?: string }).code !== "resource_already_exists") throw err;
  }
  return id;
}

export async function getStripeCheckoutCustomerEmail({
  reportSessionId,
  reportToken,
}: {
  reportSessionId?: string | null;
  reportToken?: string | null;
}) {
  const supabaseUrl = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };

  let submissionId: number | null = null;

  if (reportToken) {
    const tokenResponse = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/report_access_token?token=eq.${encodeURIComponent(reportToken)}&select=survey_submission_id,revoked_at,expires_at&limit=1`,
      {
        cache: "no-store",
        headers,
        timeoutMs: SUPABASE_TIMEOUT_MS,
      }
    );

    if (!tokenResponse.ok) {
      return null;
    }

    const [token] = (await tokenResponse.json()) as Array<{
      survey_submission_id: number;
      revoked_at?: string | null;
      expires_at?: string | null;
    }>;
    // Refuse revoked or expired tokens here too, with a session or without — a leaked token
    // shouldn't be able to initiate a Stripe session that would later unlock the report.
    // No expires_at means permanent (the default per F-17).
    if (token?.revoked_at || (token?.expires_at && Date.parse(token.expires_at) <= Date.now())) {
      return null;
    }
    submissionId = token?.survey_submission_id ?? null;
  }

  // Only a token we don't know falls back to the session, as in `resolveSubmissionAccessContext`.
  if (!submissionId && reportSessionId) {
    const submissionResponse = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/survey_submission?session_id=eq.${encodeURIComponent(reportSessionId)}&select=id&limit=1`,
      {
        cache: "no-store",
        headers,
        timeoutMs: SUPABASE_TIMEOUT_MS,
      }
    );

    if (!submissionResponse.ok) {
      return null;
    }

    const submissionRows = (await submissionResponse.json()) as Array<{ id: number }>;
    submissionId = submissionRows[0]?.id ?? null;
  }

  if (!submissionId) {
    return null;
  }

  const userResponse = await fetchWithTimeout(
    `${supabaseUrl}/rest/v1/survey_submission?id=eq.${submissionId}&select=app_user!fk_survey_submission_user(email)&limit=1`,
    {
      cache: "no-store",
      headers,
      timeoutMs: SUPABASE_TIMEOUT_MS,
    }
  );

  if (!userResponse.ok) {
    return null;
  }

  const rows = (await userResponse.json()) as Array<{
    app_user:
      | {
          email: string | null;
        }
      | Array<{
          email: string | null;
        }>
      | null;
  }>;

  return getSubmissionUserEmail(rows[0]?.app_user ?? null);
}
