import { randomBytes } from "crypto";
import { supabaseRestUrl } from "@shared/env/supabase-urls";
import { getBreaker } from "@shared/http/circuit-breaker";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import {
  GUIDE_COOKIE_DEV,
  GUIDE_COOKIE_PROD,
  GUIDE_TOKEN_REGEX,
  type GuideId,
} from "@features/guide-purchase/logic/journey";

/**
 * A guide's purchase: one `guide_purchase` row per checkout (supabase/migrations/
 * 20261204180000_guide_purchase.sql), on pay to start's model (features/pay-to-start/server/
 * entitlement.ts). The bearer token in an httpOnly cookie is what ties a browser to the row; it
 * never goes into Stripe, and the private link in the confirmation email carries it to another
 * browser.
 *
 *   pending ─(paid: webhook, status poll or checkout route)→ paid ─(full refund / dispute)→ refunded
 *      └─(session expired)→ expired ─(a new session)→ pending      refunded ─(dispute won)→ paid
 *
 * Service role only: the table's RLS denies everything, the service key bypasses it.
 */

const isProduction = process.env.NODE_ENV === "production";

export const GUIDE_COOKIE = isProduction ? GUIDE_COOKIE_PROD : GUIDE_COOKIE_DEV;

/** A year: the guide is the buyer's to keep, and the email's link sets it again anywhere. */
export const GUIDE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

// eslint-disable-next-line no-secrets/no-secrets -- base62 alphabet, not a secret
const BASE62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function generateGuideToken(): string {
  let token = "gde_";
  for (const b of randomBytes(32)) token += BASE62.charAt(b % BASE62.length);
  return token;
}

/**
 * httpOnly: the token opens a paid guide, so page scripts must never read or forge it. SameSite=Lax,
 * so it rides along on the top-level return from Stripe Checkout and on the email's link.
 */
export function guideCookieOptions() {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax" as const,
    path: "/",
    maxAge: GUIDE_COOKIE_MAX_AGE_SECONDS,
  };
}

export type GuidePurchaseStatus = "pending" | "paid" | "refunded" | "expired";

export interface GuidePurchase {
  id: number;
  token: string;
  guide: string;
  status: GuidePurchaseStatus;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  amount_cents: number | null;
  list_price_cents: number;
  currency: string;
  customer_email: string | null;
  is_test: boolean;
  utm_tracker: string | null;
  paid_at: string | null;
  created_at: string;
}

const SELECT = [
  "id",
  "token",
  "guide",
  "status",
  "stripe_session_id",
  "stripe_payment_intent_id",
  "amount_cents",
  "list_price_cents",
  "currency",
  "customer_email",
  "is_test",
  "utm_tracker",
  "paid_at",
  "created_at",
].join(",");

const SUPABASE_TIMEOUT_MS = 5_000;

function getSupabaseConfig() {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error("supabase_not_configured");
  return { url, serviceRoleKey };
}

async function serviceFetch(
  path: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Promise<Response> {
  const { url, serviceRoleKey } = getSupabaseConfig();
  const { method = "GET", body, headers = {} } = options;
  return getBreaker("supabase").fire(() =>
    fetchWithTimeout(`${url}${path}`, {
      method,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body,
      timeoutMs: SUPABASE_TIMEOUT_MS,
    })
  );
}

async function readRows(response: Response, failure: string): Promise<GuidePurchase[]> {
  if (!response.ok) throw new Error(failure);
  const rows = (await response.json().catch(() => [])) as unknown;
  return Array.isArray(rows) ? (rows as GuidePurchase[]) : [];
}

/**
 * The first row a query returns. Callers spell out the whole path, `select` and `limit=1`
 * included. `npm run check:postgrest-columns` reads literal filters only, so the migration must
 * be applied before this code deploys (PostgREST refuses an unknown table or column).
 */
async function findOne(path: string): Promise<GuidePurchase | null> {
  const rows = await readRows(await serviceFetch(path), "guide_purchase_lookup_failed");
  return rows[0] ?? null;
}

/** A new pending row for a checkout that is about to be created. Returns it, or null. */
export async function createPendingPurchase({
  currency,
  guide,
  listPriceCents,
  token,
  utmTracker,
}: {
  currency: string;
  guide: GuideId;
  listPriceCents: number;
  token: string;
  utmTracker: string | null;
}): Promise<GuidePurchase | null> {
  const response = await serviceFetch("/rest/v1/guide_purchase", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      token,
      guide,
      status: "pending",
      list_price_cents: listPriceCents,
      currency: currency.toUpperCase(),
      utm_tracker: utmTracker,
    }),
  });
  if (!response.ok) {
    logger.error({ status: response.status }, "guide purchase: pending insert failed");
    return null;
  }
  const rows = (await response.json().catch(() => [])) as GuidePurchase[];
  return rows[0] ?? null;
}

/**
 * Point a pending or expired row at its (new) Stripe session, pending again: also when an expired
 * session is replaced under the same token, so the cookie never points at a session nobody paid.
 */
export async function setPurchaseSession({
  id,
  listPriceCents,
  stripeSessionId,
}: {
  id: number;
  listPriceCents?: number;
  stripeSessionId: string;
}): Promise<boolean> {
  const response = await serviceFetch(
    `/rest/v1/guide_purchase?id=eq.${id}&status=in.(pending,expired)`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        stripe_session_id: stripeSessionId,
        status: "pending",
        ...(typeof listPriceCents === "number" ? { list_price_cents: listPriceCents } : {}),
        updated_at: new Date().toISOString(),
      }),
    }
  );
  if (!response.ok) {
    logger.warn({ id, status: response.status }, "guide purchase: session stamp failed");
    return false;
  }
  return true;
}

export async function findPurchaseByToken(token: string): Promise<GuidePurchase | null> {
  if (!GUIDE_TOKEN_REGEX.test(token)) return null;
  return findOne(
    `/rest/v1/guide_purchase?token=eq.${encodeURIComponent(token)}&select=${SELECT}&limit=1`
  );
}

export async function findPurchaseById(id: number): Promise<GuidePurchase | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return findOne(`/rest/v1/guide_purchase?id=eq.${id}&select=${SELECT}&limit=1`);
}

export async function findPurchaseByPaymentIntent(
  paymentIntentId: string
): Promise<GuidePurchase | null> {
  return findOne(
    `/rest/v1/guide_purchase?stripe_payment_intent_id=eq.${encodeURIComponent(paymentIntentId)}&select=${SELECT}&limit=1`
  );
}

/**
 * Another paid purchase of the same guide from the same address since `since`: a buyer who paid
 * twice (two tabs, or the paywall on a second device). Reported, not blocked, as pay to start's
 * `findRecentPaidDuplicate`: each purchase opens the guide through its own link.
 */
export async function findRecentPaidGuideDuplicate({
  customerEmail,
  guide,
  excludeId,
  since,
}: {
  customerEmail: string;
  guide: string;
  excludeId: number;
  since: Date;
}): Promise<GuidePurchase | null> {
  return findOne(
    `/rest/v1/guide_purchase?customer_email=eq.${encodeURIComponent(customerEmail)}&guide=eq.${encodeURIComponent(guide)}&id=neq.${excludeId}&status=eq.paid` +
      `&paid_at=gt.${encodeURIComponent(since.toISOString())}&select=${SELECT}&limit=1`
  );
}

/**
 * Whether this token opens the guide: its row is paid. A malformed token is false without a
 * request; a failed lookup throws, so the page decides what an outage means.
 */
export async function hasPaidGuide(token: string): Promise<boolean> {
  if (!GUIDE_TOKEN_REGEX.test(token)) return false;
  return (await findPurchaseByToken(token))?.status === "paid";
}

/**
 * Flip pending → paid and stamp what Stripe settled. Returns the flipped row when THIS call did
 * the flip, null when the row was not pending (another path got there first, or it is refunded or
 * expired). That return makes the one-time effects (email, Slack, purchase events) run once.
 */
export async function markPurchasePaid({
  amountCents,
  currency,
  customerEmail,
  id,
  isTest,
  paidAt,
  paymentIntentId,
}: {
  amountCents: number | null;
  currency: string | null;
  customerEmail: string | null;
  id: number;
  isTest: boolean;
  paidAt: string;
  paymentIntentId: string | null;
}): Promise<GuidePurchase | null> {
  const response = await serviceFetch(
    `/rest/v1/guide_purchase?id=eq.${id}&status=eq.pending&select=${SELECT}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        status: "paid",
        amount_cents: amountCents,
        ...(currency ? { currency: currency.toUpperCase() } : {}),
        customer_email: customerEmail,
        is_test: isTest,
        paid_at: paidAt,
        stripe_payment_intent_id: paymentIntentId,
        updated_at: new Date().toISOString(),
      }),
    }
  );
  const rows = await readRows(response, "guide_purchase_paid_failed");
  return rows[0] ?? null;
}

/** Pending → expired, only while the row still points at this session. */
export async function markPurchaseExpired({
  id,
  stripeSessionId,
}: {
  id: number;
  stripeSessionId: string;
}): Promise<void> {
  const response = await serviceFetch(
    `/rest/v1/guide_purchase?id=eq.${id}&status=eq.pending&stripe_session_id=eq.${encodeURIComponent(stripeSessionId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "expired", updated_at: new Date().toISOString() }),
    }
  );
  if (!response.ok) logger.warn({ id, status: response.status }, "guide purchase: expire failed");
}

/**
 * Pending (or expired) → refunded, for a payment Stripe refunded or saw disputed before anything
 * confirmed it: the refund event found no row then, because the payment intent is stamped only at
 * confirmation. Stamped here, so a later dispute event finds the row.
 */
export async function markPurchaseRefundedUnconfirmed({
  id,
  paymentIntentId,
}: {
  id: number;
  paymentIntentId: string | null;
}): Promise<boolean> {
  const response = await serviceFetch(
    `/rest/v1/guide_purchase?id=eq.${id}&status=in.(pending,expired)&select=id`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        status: "refunded",
        ...(paymentIntentId ? { stripe_payment_intent_id: paymentIntentId } : {}),
        updated_at: new Date().toISOString(),
      }),
    }
  );
  const rows = await readRows(response, "guide_purchase_refund_failed");
  return rows.length === 1;
}

async function moveByPaymentIntent(
  paymentIntentId: string | null,
  from: GuidePurchaseStatus,
  to: GuidePurchaseStatus
): Promise<GuidePurchase[]> {
  if (!paymentIntentId) return [];
  try {
    const response = await serviceFetch(
      `/rest/v1/guide_purchase?stripe_payment_intent_id=eq.${encodeURIComponent(paymentIntentId)}&status=eq.${from}&select=${SELECT}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ status: to, updated_at: new Date().toISOString() }),
      }
    );
    return await readRows(response, "guide_purchase_status_failed");
  } catch {
    // Not logged with the error: a timeout's message carries the URL.
    logger.warn({ from, to }, "guide purchase: status change failed (non-fatal)");
    return [];
  }
}

/**
 * A full refund or an opened dispute: the money is gone, so the token stops opening the guide.
 * Returns the rows it voided. Never throws: the refund handler's own work has already happened.
 */
export function voidPurchaseByPaymentIntent(
  paymentIntentId: string | null
): Promise<GuidePurchase[]> {
  return moveByPaymentIntent(paymentIntentId, "paid", "refunded");
}

/** A dispute won: the money came back, so the guide opens again. Never throws. */
export function restorePurchaseByPaymentIntent(
  paymentIntentId: string | null
): Promise<GuidePurchase[]> {
  return moveByPaymentIntent(paymentIntentId, "refunded", "paid");
}
