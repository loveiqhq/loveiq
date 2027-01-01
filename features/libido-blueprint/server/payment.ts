/**
 * The Libido Blueprint's payments (libido_blueprint_payment, one row per Stripe checkout) and the
 * switch they turn (libido_blueprint_response.unlocked_at). Service role only: RLS denies both tables
 * to everyone else.
 *
 *   pending ─(paid: webhook, status poll or checkout route)→ paid ─(full refund / dispute)→ refunded
 *      ├─(session expired, or closed for another price)→ expired      refunded ─(dispute won)→ paid
 *      └─(delayed payment failed)→ failed
 *
 * The report is open while unlocked_at is set: the flip to paid sets it, and a full refund or an
 * opened dispute clears it unless another paid row of the same report still opens it.
 */
import { supabaseRestUrl } from "@shared/env/supabase-urls";
import { getBreaker } from "@shared/http/circuit-breaker";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

import { LIBIDO_TOKEN_REGEX } from "../logic/payment";
import { hashToken } from "./store";

export type LibidoPaymentStatus = "pending" | "paid" | "expired" | "failed" | "refunded";

export interface LibidoPayment {
  id: string;
  response_id: string;
  created_at: string;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  /** The price the reader chose. */
  amount_cents: number;
  /** What Stripe settled (a promotion code can take some off); null until paid. */
  amount_paid_cents: number | null;
  currency: string;
  price_option: string | null;
  status: LibidoPaymentStatus;
  is_test: boolean;
  paid_at: string | null;
  /** The ad, email or site its survey came from, for the #payments line. */
  libido_blueprint_response?: { utm_source: string | null; utm_campaign: string | null } | null;
}

const SELECT =
  "id,response_id,created_at,stripe_session_id,stripe_payment_intent_id,amount_cents,amount_paid_cents,currency,price_option,status,is_test,paid_at,libido_blueprint_response(utm_source,utm_campaign)";
const PAYMENTS = "/rest/v1/libido_blueprint_payment";
const RESPONSES = "/rest/v1/libido_blueprint_response";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUPABASE_TIMEOUT_MS = 5_000;

/**
 * The service-role request the guide's purchases use (features/guide-purchase/server/purchase.ts):
 * through the circuit breaker, with a timeout. Callers check `ok` and throw, so a failed read or write
 * is never mistaken for "no row".
 */
async function serviceFetch(
  path: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Promise<Response> {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error("supabase_not_configured");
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

const isPayment = (row: unknown): row is LibidoPayment =>
  !!row &&
  typeof row === "object" &&
  typeof (row as { id?: unknown }).id === "string" &&
  UUID.test((row as { id: string }).id) &&
  typeof (row as { response_id?: unknown }).response_id === "string";

/** The rows an answer carries; a refused request throws, so no caller mistakes it for none. */
async function rowsOf(res: Response, failure: string): Promise<LibidoPayment[]> {
  if (!res.ok) throw new Error(`${failure}: ${res.status}`);
  const body = (await res.json().catch(() => [])) as unknown;
  return Array.isArray(body) ? body.filter(isPayment) : [];
}

async function first(path: string): Promise<LibidoPayment | null> {
  return (await rowsOf(await serviceFetch(path), "libido_payment_lookup_failed"))[0] ?? null;
}

async function patch(path: string, body: Record<string, unknown>, failure: string) {
  return rowsOf(
    await serviceFetch(path, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(body),
    }),
    failure
  );
}

/**
 * The report behind a private link: its response and whether it is open. Null for a token that is
 * malformed or unknown; a failed read throws. The token itself is only hashed, never stored or sent.
 */
export async function reportByToken(
  token: string
): Promise<{ id: string; unlocked_at: string | null } | null> {
  if (!LIBIDO_TOKEN_REGEX.test(token)) return null;
  const res = await serviceFetch(
    `${RESPONSES}?select=id,unlocked_at&report_token_hash=eq.${hashToken(token)}&limit=1`
  );
  if (!res.ok) throw new Error(`libido_blueprint_response read failed: ${res.status}`);
  const [row] = (await res.json()) as { id: string; unlocked_at: string | null }[];
  return row ?? null;
}

/** A new pending row for a checkout about to be made, or null when the insert failed. */
export async function createPendingPayment({
  amountCents,
  priceOption,
  responseId,
}: {
  amountCents: number;
  priceOption: string;
  responseId: string;
}): Promise<LibidoPayment | null> {
  const res = await serviceFetch(`${PAYMENTS}?select=${SELECT}`, {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      response_id: responseId,
      amount_cents: amountCents,
      price_option: priceOption,
      currency: "eur",
      status: "pending",
    }),
  });
  if (!res.ok) {
    logger.error({ status: res.status }, "libido payment: pending insert failed");
    return null;
  }
  return (await rowsOf(res, "libido_payment_insert_failed"))[0] ?? null;
}

/**
 * This report's checkouts since `since` that are still pending with a session, newest first: the
 * ones a new press settles before it opens another, so nobody pays twice.
 */
export async function recentPendingPayments(
  responseId: string,
  since: Date
): Promise<LibidoPayment[]> {
  return rowsOf(
    await serviceFetch(
      `${PAYMENTS}?response_id=eq.${encodeURIComponent(responseId)}&status=eq.pending&stripe_session_id=not.is.null` +
        `&created_at=gt.${encodeURIComponent(since.toISOString())}&select=${SELECT}&order=created_at.desc&limit=5`
    ),
    "libido_payment_lookup_failed"
  );
}

export async function findPaymentById(id: string): Promise<LibidoPayment | null> {
  if (!UUID.test(id)) return null;
  return first(`${PAYMENTS}?id=eq.${id}&select=${SELECT}&limit=1`);
}

export async function findPaymentByIntent(paymentIntentId: string): Promise<LibidoPayment | null> {
  return first(
    `${PAYMENTS}?stripe_payment_intent_id=eq.${encodeURIComponent(paymentIntentId)}&select=${SELECT}&limit=1`
  );
}

/** A paid payment of this report, other than `excludeId`: what keeps it open, or a second payment. */
export async function paidPaymentOf(
  responseId: string,
  excludeId?: string
): Promise<LibidoPayment | null> {
  const exclude = excludeId && UUID.test(excludeId) ? `&id=neq.${excludeId}` : "";
  return first(
    `${PAYMENTS}?response_id=eq.${encodeURIComponent(responseId)}&status=eq.paid${exclude}&select=${SELECT}&limit=1`
  );
}

/**
 * Points a pending, expired or failed row at its session, pending again. The checkout route stamps
 * the session it just made; confirming a paid session stamps it too, so a stamp that failed, or a row
 * closed while its session was still being paid, follows the money.
 */
export async function setPaymentSession({
  id,
  stripeSessionId,
}: {
  id: string;
  stripeSessionId: string;
}): Promise<boolean> {
  const res = await serviceFetch(`${PAYMENTS}?id=eq.${id}&status=in.(pending,expired,failed)`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ stripe_session_id: stripeSessionId, status: "pending" }),
  });
  if (!res.ok) logger.warn({ paymentId: id, status: res.status }, "libido payment: stamp failed");
  return res.ok;
}

/**
 * pending → paid, with what Stripe settled. Returns the row when THIS call flipped it, null when it
 * was not pending (another path got there first): that return makes the one-time effects run once.
 */
export async function markPaymentPaid({
  amountPaidCents,
  currency,
  id,
  isTest,
  paidAt,
  paymentIntentId,
}: {
  amountPaidCents: number | null;
  currency: string | null;
  id: string;
  isTest: boolean;
  paidAt: string;
  paymentIntentId: string | null;
}): Promise<LibidoPayment | null> {
  const [row] = await patch(
    `${PAYMENTS}?id=eq.${id}&status=eq.pending&select=${SELECT}`,
    {
      status: "paid",
      amount_paid_cents: amountPaidCents,
      ...(currency ? { currency: currency.toLowerCase() } : {}),
      is_test: isTest,
      paid_at: paidAt,
      stripe_payment_intent_id: paymentIntentId,
    },
    "libido_payment_paid_failed"
  );
  return row ?? null;
}

/** pending → expired or failed, only while the row still points at this session. */
export async function markPaymentClosed({
  id,
  status,
  stripeSessionId,
}: {
  id: string;
  status: "expired" | "failed";
  stripeSessionId: string;
}): Promise<void> {
  const res = await serviceFetch(
    `${PAYMENTS}?id=eq.${id}&status=eq.pending&stripe_session_id=eq.${encodeURIComponent(stripeSessionId)}`,
    { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status }) }
  );
  if (!res.ok)
    logger.warn({ paymentId: id, status: res.status }, `libido payment: ${status} failed`);
}

/**
 * Not paid yet → refunded, for money Stripe refunded or saw disputed before anything confirmed it.
 * The refund event found no row then (the intent is stamped at confirmation), so it is stamped here
 * and a later dispute event finds the row.
 */
export async function markPaymentRefundedUnconfirmed({
  id,
  paymentIntentId,
}: {
  id: string;
  paymentIntentId: string | null;
}): Promise<void> {
  await patch(
    `${PAYMENTS}?id=eq.${id}&status=in.(pending,expired,failed)&select=id,response_id`,
    {
      status: "refunded",
      ...(paymentIntentId ? { stripe_payment_intent_id: paymentIntentId } : {}),
    },
    "libido_payment_refund_failed"
  );
}

/** A full refund or an opened dispute: paid → refunded. Throws on failure, so Stripe retries. */
export function voidPaymentByIntent(paymentIntentId: string): Promise<LibidoPayment[]> {
  return patch(
    `${PAYMENTS}?stripe_payment_intent_id=eq.${encodeURIComponent(paymentIntentId)}&status=eq.paid&select=${SELECT}`,
    { status: "refunded" },
    "libido_payment_void_failed"
  );
}

/** A dispute won: refunded → paid. Throws on failure, so Stripe retries. */
export function restorePaymentByIntent(paymentIntentId: string): Promise<LibidoPayment[]> {
  return patch(
    `${PAYMENTS}?stripe_payment_intent_id=eq.${encodeURIComponent(paymentIntentId)}&status=eq.refunded&select=${SELECT}`,
    { status: "paid" },
    "libido_payment_restore_failed"
  );
}

/**
 * Opens the report: sets unlocked_at, once (a later payment keeps the first time). A failed write
 * throws, so the webhook is sent again and the status page asks again; both open it then.
 */
export async function unlockResponse(responseId: string, at: string): Promise<void> {
  const res = await serviceFetch(
    `${RESPONSES}?id=eq.${encodeURIComponent(responseId)}&unlocked_at=is.null`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ unlocked_at: at }),
    }
  );
  if (!res.ok) throw new Error(`libido_blueprint_response unlock failed: ${res.status}`);
}

/**
 * Locks the report again after a full refund or an opened dispute, unless another paid payment
 * still opens it. True when it locked. A failed read or write throws.
 *
 * ponytail: two requests, not one transaction. A refund landing in the same instant as a status
 * poll of the same payment could see the poll open the report again after this locked it; refunds
 * are made by hand in Stripe, long after the poll. A database function if that ever shows up.
 */
export async function relockUnlessPaid(responseId: string): Promise<boolean> {
  if (await paidPaymentOf(responseId)) return false;
  const res = await serviceFetch(`${RESPONSES}?id=eq.${encodeURIComponent(responseId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ unlocked_at: null }),
  });
  if (!res.ok) throw new Error(`libido_blueprint_response relock failed: ${res.status}`);
  return true;
}
