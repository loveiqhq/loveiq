import { randomInt } from "node:crypto";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";
import { gaSessionId } from "@features/analytics/ga-session-id";

/**
 * Server-side GA4 purchase tracking via the Measurement Protocol, sent from the Stripe webhook
 * for every paid purchase (owner decision, 15 Oct 2026: measure everyone).
 *
 * A buyer who accepted analytics goes under their own `_ga` client id and session; their
 * browser's purchase carries the same `transaction_id` (the Stripe checkout session id), and
 * GA4 keeps one of the two. A buyer who declined goes under a one-off client id, marked DENIED
 * for ad use, and this is the only copy: their browser sends GA4 no purchase (client.ts). When
 * it did, GA4 kept the browser's cookieless copy, which no report shows, so 7 of 12 such sales
 * from 15 Oct to 4 Dec never appeared (5 Dec 2026).
 *
 * The `payment` table stays the revenue truth; GA4 is for attribution.
 */

// Mirrors the web-stream ID in app/layout.tsx; override per-env if ever needed.
const GA4_DEFAULT_MEASUREMENT_ID = "G-QTYY69L46N";
const GA4_MP_ENDPOINT = "https://www.google-analytics.com/mp/collect";

export interface Ga4PurchaseInput {
  /** GA4 client_id from the buyer's `_ga` cookie (captured at checkout). */
  clientId: string | null;
  /** GA4 session_id from the `_ga_<id>` cookie — improves session attribution. */
  sessionId: string | null;
  /** Analytics consent captured at checkout time. Send only when true. */
  consentGranted: boolean;
  /** Stripe checkout session id — MUST match the client event for GA4 dedup. */
  transactionId: string;
  /** Revenue in major currency units (e.g. EUR), not cents. */
  value: number;
  /** ISO currency code, e.g. "EUR". */
  currency: string;
  /** Product display name for items[0].item_name. */
  itemName: string;
  /** Optional extra GA4 event params (cluster, arm, device, …). */
  params?: Record<string, string | number | undefined>;
  /**
   * True when the payer is staff — the same classification written to
   * `payment.is_test`. A test purchase must never become an Ads conversion.
   */
  isTest?: boolean;
}

/**
 * Best-effort — never throws. A missing API secret, missing consent, or missing
 * client_id is a clean skip (logged at info); network/HTTP errors log at error.
 * Fulfillment must never fail because analytics did.
 */
/** A GA client id ("<random>.<seconds>") for a buyer with none of their own; random, never reused. */
function oneOffClientId(): string {
  return `${randomInt(1, 2 ** 31)}.${Math.floor(Date.now() / 1000)}`;
}

export async function sendGa4PurchaseEvent(input: Ga4PurchaseInput): Promise<void> {
  /**
   * Production only. This is the one analytics send that survives the client-side
   * gate in app/layout.tsx, because it runs in the Stripe webhook rather than in a
   * browser: staging shares the production Supabase database and can take Stripe
   * test-mode webhooks, so a sandbox test purchase would otherwise arrive in the
   * real GA4 property as revenue — and GA4 purchases feed Google Ads, so it would
   * arrive as a conversion the bidding algorithm optimises on. `GA4_API_SECRET`
   * being unset on staging today is a configuration accident, not a guard.
   */
  if (!isProductionSite()) {
    logger.info(
      { transactionId: input.transactionId },
      "Non-production deploy — skipping server-side GA4 purchase event"
    );
    return;
  }

  /**
   * A GA4 purchase becomes a Google Ads conversion the bidding algorithm
   * optimises on, so a purchase that carried no money must never be sent.
   *
   * Measured 2026-09-09: 34 `purchase` events landed on 2026-09-07 with
   * `value: 0.0` — device-matrix test purchases redeemed with a 100%-off promo
   * code. Nothing excluded them, so Ads was told there were 34 sales worth
   * nothing, which is the strongest possible signal that conversions are free
   * and cheap to buy.
   *
   * Two independent reasons to skip, because they catch different cases:
   * `isTest` catches a staff purchase at any price, and a non-positive value
   * catches a 100%-off comp (including the post-call grant) made by anyone.
   */
  if (input.isTest) {
    logger.info(
      { transactionId: input.transactionId },
      "Test purchase — skipping server-side GA4 purchase event"
    );
    return;
  }
  if (!(input.value > 0)) {
    logger.info(
      { transactionId: input.transactionId, value: input.value },
      "Zero-value purchase — skipping server-side GA4 purchase event"
    );
    return;
  }

  const apiSecret = process.env.GA4_API_SECRET;
  if (!apiSecret) {
    logger.info(
      { transactionId: input.transactionId },
      "GA4_API_SECRET unset — skipping server-side purchase event"
    );
    return;
  }
  // Every paid purchase reaches GA4 (owner decision, 15 Oct 2026: measure everyone). A buyer
  // without a `_ga` id (declined cookies, or a blocker) goes under a one-off id made from
  // nothing about them, so no visit is joined to it; one who declined is marked denied for ad
  // use, as Google's consent mode marks a declined visitor.
  const clientId = input.clientId ?? oneOffClientId();
  const sessionId = gaSessionId(input.sessionId);

  // Drop empty/undefined extras so the GA4 payload stays clean. Built via
  // fromEntries (not dynamic-key assignment) to avoid an object-injection sink.
  const extraParams = Object.fromEntries(
    Object.entries(input.params ?? {}).filter(
      ([, val]) => val !== undefined && val !== null && val !== ""
    )
  ) as Record<string, string | number>;

  const body = {
    client_id: clientId,
    ...(input.consentGranted
      ? {}
      : { consent: { ad_user_data: "DENIED", ad_personalization: "DENIED" } }),
    events: [
      {
        name: "purchase",
        params: {
          // Extras first so the canonical ecommerce fields below always win and
          // can never be clobbered by a stray caller-supplied param.
          ...extraParams,
          transaction_id: input.transactionId,
          value: input.value,
          currency: input.currency,
          items: [{ item_name: input.itemName, price: input.value, quantity: 1 }],
          // session_id + engagement_time_msec let the event attribute to the
          // buyer's session/source instead of landing as a session-less hit.
          ...(sessionId && input.clientId ? { session_id: sessionId } : {}),
          engagement_time_msec: 1,
        },
      },
    ],
  };

  const measurementId = process.env.GA4_MEASUREMENT_ID || GA4_DEFAULT_MEASUREMENT_ID;
  const url = `${GA4_MP_ENDPOINT}?measurement_id=${encodeURIComponent(
    measurementId
  )}&api_secret=${encodeURIComponent(apiSecret)}`;

  try {
    const res = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 5000,
    });
    // MP returns 204 on accept. It does NOT validate event shape here (only the
    // /debug/mp/collect endpoint does), so a 2xx means "received", not "valid".
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      logger.error(
        { transactionId: input.transactionId, status: res.status, body: text },
        "GA4 purchase Measurement Protocol send failed"
      );
    } else {
      logger.info(
        { transactionId: input.transactionId },
        "GA4 purchase Measurement Protocol event sent"
      );
    }
  } catch (err) {
    logger.error(
      { err, transactionId: input.transactionId },
      "GA4 purchase Measurement Protocol send error"
    );
  }
}
