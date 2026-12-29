import { NextResponse } from "next/server";
import {
  STRIPE_CHECKOUT_DISABLED_MESSAGE,
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import type { GuideStatusResponse } from "@features/guide-purchase/logic/api";
import {
  GUIDES,
  GUIDE_SESSION_ID_REGEX,
  guideCookieName,
  readGuideToken,
} from "@features/guide-purchase/logic/journey";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import { guideCookieOptions, type GuidePurchase } from "@features/guide-purchase/server/purchase";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";

/**
 * What a guide's status page (GUIDES' checkoutPath) polls after Stripe sends the buyer back:
 * has this session paid? It settles the session itself, so a webhook that is late (or never
 * comes) does not hold the buyer on that page.
 *
 * It also hands the purchase cookie to the browser that comes back when it does not hold it: a
 * wallet or Link payment can finish in another browser than the one that started it. Only for a
 * paid (or settling) session, and only within two hours of the payment. The session id is no
 * secret (it rides in the return URL and goes to analytics), so after that the email's link is
 * the way in.
 */

const RATE_LIMIT = { bucket: "guide-status", limit: 60, windowMs: 60_000 };
const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate" };
const COOKIE_HANDOVER_MAX_AGE_MS = 2 * 60 * 60 * 1000;

function reply(body: GuideStatusResponse, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function summaryOf(purchase: GuidePurchase, sessionId: string) {
  return {
    value: (purchase.amount_cents ?? 0) / 100,
    currency: (purchase.currency ?? "EUR").toUpperCase(),
    transaction_id: sessionId,
    item_name: GUIDES[purchase.guide].name,
    isTest: purchase.is_test,
  };
}

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, RATE_LIMIT);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }

  const sessionId = new URL(request.url).searchParams.get("session_id") ?? "";
  if (!GUIDE_SESSION_ID_REGEX.test(sessionId)) {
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
    const settled = await confirmGuideSession({ sessionId, source: "status", stripe });
    const purchase = settled.purchase;
    if (!purchase || settled.state === "unknown") return reply({ state: "unknown" });

    const response =
      settled.state === "paid"
        ? reply({
            state: "paid",
            purchase: summaryOf(purchase, sessionId),
            ...(settled.session?.metadata?.measured === "0" && { measured: false }),
          })
        : reply({ state: settled.state });

    const handOver =
      (settled.state === "paid" || settled.state === "processing") &&
      Date.now() - new Date(purchase.paid_at ?? purchase.created_at).getTime() <
        COOKIE_HANDOVER_MAX_AGE_MS &&
      readGuideToken(request.headers.get("cookie"), purchase.guide) !== purchase.token;
    if (handOver) {
      response.cookies.set(guideCookieName(purchase.guide), purchase.token, guideCookieOptions());
    }
    return response;
  } catch (error) {
    logger.error(
      { err: error instanceof Error ? { name: error.name, message: error.message } : error },
      "guide purchase: status check failed"
    );
    // An id Stripe doesn't know is the caller's mistake: a 5xx here rings the on-call phone.
    const unknownId = (error as { code?: string }).code === "resource_missing";
    return NextResponse.json(
      { error: "Unable to check payment." },
      { status: unknownId ? 404 : 500 }
    );
  }
}
