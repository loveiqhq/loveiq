import { NextResponse } from "next/server";

import {
  STRIPE_CHECKOUT_DISABLED_MESSAGE,
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import {
  LIBIDO_PRODUCT_NAME,
  type LibidoStatusResponse,
} from "@features/libido-blueprint/logic/payment";
import { confirmLibidoSession } from "@features/libido-blueprint/server/confirm";
import { libidoBlueprintEnabled } from "@features/libido-blueprint/server/store";
import { CHECKOUT_SESSION_ID_REGEX } from "@features/pay-to-start/logic/journey";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";

/**
 * GET /api/stripe/libido-blueprint/status?session_id=: what the page Stripe returns to
 * (/libido-blueprint/checkout) polls. It settles the session itself, so a late webhook (or none)
 * does not hold the reader there: a paid answer means the report is open.
 *
 * It answers the state and, once paid, the purchase for the browser's one purchase event. Never
 * the report's address or anything that opens it: the server keeps only the link's hash, and the
 * page finds the report through what its own tab kept. A session id is no secret (it rides in the
 * return URL and goes to analytics), so a leaked one opens nothing. Off (404) unless
 * LIBIDO_BLUEPRINT_ENABLED is "true". IP rate limit.
 */

const RATE_LIMIT = { bucket: "libido-checkout-status", limit: 60, windowMs: 60_000 };
const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

function reply(body: LibidoStatusResponse) {
  return NextResponse.json(body, { headers: NO_STORE });
}

export async function GET(request: Request) {
  if (!libidoBlueprintEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const rateLimit = await checkRateLimit(getClientIp(request), RATE_LIMIT);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }

  const sessionId = new URL(request.url).searchParams.get("session_id") ?? "";
  if (!CHECKOUT_SESSION_ID_REGEX.test(sessionId)) {
    return NextResponse.json({ error: "Invalid session." }, { status: 400 });
  }
  if (!isStripeCheckoutEnabled()) {
    return reply({ state: "unavailable", message: STRIPE_CHECKOUT_DISABLED_MESSAGE });
  }
  const stripe = getStripeServerClient();
  if (!stripe) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  try {
    const { state, payment } = await confirmLibidoSession({ sessionId, source: "status", stripe });
    if (!payment || state === "unknown") return reply({ state: "unknown" });
    if (state !== "paid") return reply({ state });
    return reply({
      state: "paid",
      purchase: {
        value: (payment.amount_paid_cents ?? 0) / 100,
        currency: (payment.currency || "eur").toUpperCase(),
        transaction_id: sessionId,
        item_name: LIBIDO_PRODUCT_NAME,
        isTest: payment.is_test,
      },
    });
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? { name: error.name, message: error.message } : error },
      "libido payment: status check failed"
    );
    // An id Stripe doesn't know is the caller's mistake: a 5xx here rings the on-call phone.
    const unknownId = (error as { code?: string }).code === "resource_missing";
    return NextResponse.json(
      { error: "Unable to check payment." },
      { status: unknownId ? 404 : 500 }
    );
  }
}
