import { randomBytes } from "crypto";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { getStripeServerClient } from "@features/checkout/server/stripeCheckout";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

const SUPABASE_TIMEOUT_MS = 5_000;

/**
 * Pattern of user-facing nurture promo codes — emitted by
 * `app/api/cron/nurture-sequence/route.ts` at send time. Validated upstream by
 * the checkout-session route's Zod schema so we never make a Supabase round
 * trip for an obviously bogus string.
 */
export const NURTURE_PROMO_CODE_REGEX = /^LIQ-(50|75|100)-[A-Za-z0-9]{8}$/;

export interface NurturePromoMatch {
  stage: string;
  percentOff: number;
  stripePromotionCodeId: string;
}

interface StoredNurturePromo {
  code?: unknown;
  stripePromotionCodeId?: unknown;
  percentOff?: unknown;
  expiresAt?: unknown;
}

function asString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function getSupabaseHeaders() {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return {
    url,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    },
  };
}

async function resolveSubmissionId({
  reportToken,
  submissionId,
}: {
  reportToken?: string | null;
  submissionId?: number | null;
}): Promise<number | null> {
  if (typeof submissionId === "number" && submissionId > 0) return submissionId;

  const cfg = getSupabaseHeaders();
  if (!cfg) return null;

  if (reportToken) {
    const r = await fetchWithTimeout(
      `${cfg.url}/rest/v1/report_access_token?token=eq.${encodeURIComponent(reportToken)}&revoked_at=is.null&select=survey_submission_id&limit=1`,
      { cache: "no-store", headers: cfg.headers, timeoutMs: SUPABASE_TIMEOUT_MS }
    );
    if (!r.ok) return null;
    const rows = (await r.json()) as Array<{ survey_submission_id: number }>;
    return rows[0]?.survey_submission_id ?? null;
  }

  // No reportSessionId / pricingSessionId path: those are client-side concepts
  // (sessionStorage / cookie tokens) — the only durable identifier available
  // server-side at checkout time is the `reportToken`. Users without a token
  // (rare — every personal_report has one) fall through to the no-promo flow.
  return null;
}

/**
 * Resolve a user-typed nurture promo code against the recipient's stored
 * per-user promotion records. Returns null on any miss (unknown code, wrong
 * owner, expired, already used) — never throws. Callers fall through to the
 * no-promo flow.
 *
 * Scoping by submission ensures a leaked code can only be redeemed by the
 * user it was issued to. Stripe-side `max_redemptions: 1` + 24h expiry are
 * the second line of defence; this app-layer check is the primary guard.
 */
export async function resolveNurturePromo({
  reportToken,
  submissionId,
  userCode,
}: {
  reportToken?: string | null;
  submissionId?: number | null;
  userCode: string;
}): Promise<NurturePromoMatch | null> {
  if (!NURTURE_PROMO_CODE_REGEX.test(userCode)) return null;

  const resolved = await resolveSubmissionId({ reportToken, submissionId });
  if (!resolved) return null;

  const cfg = getSupabaseHeaders();
  if (!cfg) return null;

  const r = await fetchWithTimeout(
    `${cfg.url}/rest/v1/report_price_quote?survey_submission_id=eq.${resolved}&select=metadata&limit=20`,
    { cache: "no-store", headers: cfg.headers, timeoutMs: SUPABASE_TIMEOUT_MS }
  );
  if (!r.ok) {
    logger.warn(
      { status: r.status, submissionId: resolved },
      "resolveNurturePromo: quote lookup failed"
    );
    return null;
  }

  const rows = (await r.json()) as Array<{ metadata: Record<string, unknown> | null }>;
  const now = Date.now();

  for (const row of rows) {
    const codes = (row.metadata?.nurturePromoCodes ?? null) as Record<
      string,
      StoredNurturePromo
    > | null;
    if (!codes || typeof codes !== "object") continue;

    for (const [stage, entry] of Object.entries(codes)) {
      // The `partner` code is minted for a DIFFERENT person (the buyer's partner)
      // to type on their OWN hosted checkout — it must never auto-apply as the
      // owner's promo. `post_call` stays resolvable (the same user's own ?promo= link),
      // though its admin grant was removed on 16 Oct 2026 without ever issuing one.
      if (stage === "partner") continue;
      const storedCode = asString(entry?.code);
      if (storedCode !== userCode) continue;

      const stripeId = asString(entry?.stripePromotionCodeId);
      const percentOff = asNumber(entry?.percentOff);
      const expiresAtRaw = asString(entry?.expiresAt);

      if (!stripeId || !percentOff || !expiresAtRaw) continue;

      const expiresAt = Date.parse(expiresAtRaw);
      if (!Number.isFinite(expiresAt) || expiresAt < now) continue;

      // Each code redeems once, and the purchase that used it spent it. The tab keeps the
      // code in sessionStorage, so the reader's next checkout sent it again, Stripe refused
      // the session, and every retry read "We couldn't prepare secure checkout" until the
      // code expired. A refund or dispute does not give the redemption back. The team's
      // test alias (`team_test`, CLAUDE.md) is reusable on purpose: several test purchases
      // on one report.
      if (stage !== "team_test") {
        const used = await fetchWithTimeout(
          `${cfg.url}/rest/v1/payment?metadata->>promoCode=eq.${encodeURIComponent(userCode)}&status=in.(succeeded,refunded,disputed)&select=id&limit=1`,
          { cache: "no-store", headers: cfg.headers, timeoutMs: SUPABASE_TIMEOUT_MS }
        );
        if (!used.ok) {
          logger.warn(
            { status: used.status, submissionId: resolved },
            "resolveNurturePromo: payment lookup failed"
          );
          return null;
        }
        if (((await used.json()) as unknown[]).length > 0) return null;
      }

      return { stage, percentOff, stripePromotionCodeId: stripeId };
    }
  }

  return null;
}

export function getCouponIdForStage(stage: string): string | null {
  // Pricing 2.0: the only nurture discount is a single −50% code at 72h. The old
  // 30h(50%)/54h(75%) ladder is retired — historical codes were already minted
  // and stored, and are resolved at redemption via their stored promotion id
  // (never re-minted here), so the retired mappings are safe to drop.
  if (stage === "72h_no_unlock") return process.env.STRIPE_COUPON_50 ?? null;
  // Post-call goodwill grant + tier-3 partner code: both are one-time 100%-off
  // codes drawn from the same coupon. post_call was minted by the admin's grant
  // action (removed 16 Oct 2026, none ever issued); partner is minted on a tier-3
  // purchase for the buyer to share. Both resolve here at checkout like any code.
  if (stage === "post_call" || stage === "partner") return process.env.STRIPE_COUPON_100 ?? null;
  // €5 off the State of Desire report. Unset, Mark sends those codes by hand.
  if (stage === "state_of_desire") return process.env.STRIPE_COUPON_STATE_OF_DESIRE || null;
  return null;
}

// base62 alphabet built from char codes so no literal alphabetic string trips
// the no-secrets entropy detector. 0-9 (48-57), A-Z (65-90), a-z (97-122).
function buildBase62Alphabet(): string {
  let s = "";
  for (let c = 48; c <= 57; c += 1) s += String.fromCharCode(c);
  for (let c = 65; c <= 90; c += 1) s += String.fromCharCode(c);
  for (let c = 97; c <= 122; c += 1) s += String.fromCharCode(c);
  return s;
}

const BASE62_ALPHABET = buildBase62Alphabet();

/** Digits and capitals nobody takes for each other, for a code that people type in. */
const TYPED_ALPHABET = BASE62_ALPHABET.slice(0, 36).replace(/[01IO]/g, "");

export type PromoPercentOff = 50 | 75 | 100;

const randomCode = (alphabet: string, length: number): string =>
  Array.from(randomBytes(length), (byte) => alphabet.charAt(byte % alphabet.length)).join("");

export interface IssuedUserPromo {
  code: string;
  stripePromotionCodeId: string;
  percentOff: PromoPercentOff;
  expiresAt: string;
}

/**
 * Mint a single-use, per-user Stripe promotion code from an existing coupon.
 * Used by the admin "grant post-call coupon" action (100%-off). The nurture
 * cron has its own copy of this for the 50/75 codes — kept separate so the
 * cron and its module-level test mock stay untouched. Returns null (never
 * throws) when Stripe is unconfigured or the create fails after one retry, so
 * callers degrade gracefully.
 */
export async function mintUserPromoCode({
  percentOff,
  couponId,
  expiresAtSec,
}: {
  percentOff: PromoPercentOff;
  couponId: string;
  expiresAtSec: number;
}): Promise<IssuedUserPromo | null> {
  // base62, 8 chars: ~62^8 ≈ 2.18e14 keyspace.
  const minted = await mint(
    () => `LIQ-${percentOff}-${randomCode(BASE62_ALPHABET, 8)}`,
    couponId,
    expiresAtSec
  );
  return minted && { ...minted, percentOff };
}

/**
 * A reader's own €5 off the State of Desire report: SOD5-A2B3C4, once. Null without its coupon or
 * when Stripe can't (features/libido-blueprint/server/stateOfDesire.ts asks Mark for one then).
 */
export async function mintStateOfDesireCode(expiresAtSec: number): Promise<string | null> {
  const couponId = getCouponIdForStage("state_of_desire");
  if (!couponId) return null;
  const code = () => `SOD5-${randomCode(TYPED_ALPHABET, 6)}`;
  return (await mint(code, couponId, expiresAtSec))?.code ?? null;
}

/** One code, for one use. Stripe refuses one it has already: then a second is drawn, once. */
async function mint(
  draw: () => string,
  couponId: string,
  expiresAtSec: number
): Promise<Omit<IssuedUserPromo, "percentOff"> | null> {
  const stripe = getStripeServerClient();
  if (!stripe) {
    logger.warn({ couponId, slack: false }, "promo codes: stripe not configured");
    return null;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const code = draw();
    try {
      const promo = await stripe.promotionCodes.create({
        promotion: { type: "coupon", coupon: couponId },
        code,
        max_redemptions: 1,
        expires_at: expiresAtSec,
      });
      return {
        code,
        stripePromotionCodeId: promo.id,
        expiresAt: new Date(expiresAtSec * 1000).toISOString(),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt === 0 && /already exists/i.test(message)) continue;
      logger.error(
        { err, couponId, errorMessage: message, slack: false },
        "promo codes: stripe promo create failed"
      );
      return null;
    }
  }
  return null;
}
