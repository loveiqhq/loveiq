import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  STRIPE_CHECKOUT_DISABLED_MESSAGE,
  createCheckoutSession,
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import type { GuideCheckoutResponse } from "@features/guide-purchase/logic/api";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDES,
  GUIDE_IDS,
  GUIDE_PRICE_CENTS,
  guideCookieName,
  readGuideToken,
  type GuideId,
} from "@features/guide-purchase/logic/journey";
import {
  buildGuideSessionParams,
  guideSessionExpiresAt,
} from "@features/guide-purchase/server/checkout";
import { confirmGuideSession } from "@features/guide-purchase/server/confirm";
import { buildGuideOpenUrl } from "@features/guide-purchase/server/emails/confirmation";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import {
  createPendingPurchase,
  findPurchaseByToken,
  generateGuideToken,
  guideCookieOptions,
  setPurchaseSession,
  type GuidePurchase,
} from "@features/guide-purchase/server/purchase";
import { BUY_PLACES } from "@features/guides/server/events";
import { onCompanySite } from "@shared/env/company-site";
import { cleanTrackingText } from "@features/pay-to-start/server/checkout";
import { verifyCsrfToken } from "@shared/http/csrf";
import { publicUrl } from "@shared/http/public-url";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { escapeSlack, notifySlack } from "@shared/observability/slack";
import { siteUrl } from "@shared/seo/site-url";

export const runtime = "nodejs";

/**
 * A guide's checkout: its paywall's "Unlock" buttons and its landing page's. There is no account,
 * so the buyer is anchored by an opaque token in an httpOnly cookie and a pending `guide_purchase`
 * row (features/guide-purchase); Stripe collects the email. Paying is confirmed by the webhook, the
 * status page or this route, whichever comes first.
 *
 * A browser that already holds a token never pays twice: paid sends it to the guide, an open
 * session is handed back (closed instead when its price is no longer the one on sale, or the
 * cookie banner's answer changed since), and an expired or failed one is replaced under the same
 * token. A refunded purchase starts afresh.
 */

const RATE_LIMIT = { bucket: "guide-checkout", limit: 10, windowMs: 60_000 };

const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

const bodySchema = z.object({
  guide: z.enum(GUIDE_IDS),
  /** The price the page showed: a mismatch means the price changed under it. */
  displayedPriceCents: z.number().int().positive(),
  gaClientId: z.string().max(64).nullable().optional(),
  gaSessionId: z.string().max(64).nullable().optional(),
  gaConsent: z.boolean().nullable().optional(),
  /** The browser's anonymous PostHog id, joined to the buyer by the purchase event. */
  posthogDistinctId: z.string().max(200).nullable().optional(),
  /** The button pressed (BUY_PLACES). */
  place: z.string().optional(),
  /** The page's attribution snapshot (shared/url/utm.ts); over 1,000 characters is dropped. */
  utmTracker: z.string().transform(cleanTrackingText).nullable().optional(),
});

/** The tracker with the button that sold the guide, so its sales can be told apart (guideSource). */
function withPlace(tracker: string | null, place: string | undefined): string | null {
  if (!place || !BUY_PLACES.has(place)) return tracker;
  try {
    const kept = JSON.stringify({ ...JSON.parse(tracker ?? "{}"), place });
    return kept.length <= 1050 ? kept : tracker;
  } catch {
    return tracker;
  }
}

function reply(body: GuideCheckoutResponse, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * From the company's site to a guide bought there (useGuideCheckout's "paid"): the purchase cookie
 * is that host's and the guide is on LoveIQ, so this goes on to the email's private link, which
 * opens it. A redirect, because no page script may read the token. `?guide=` names the guide, the
 * body confidence guide without it.
 */
export async function GET(request: Request) {
  const rateLimit = await checkRateLimit(getClientIp(request), {
    ...RATE_LIMIT,
    bucket: "guide-owned",
  });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }
  const asked = z.enum(GUIDE_IDS).safeParse(new URL(request.url).searchParams.get("guide"));
  const guide = asked.success ? asked.data : BODY_CONFIDENCE_GUIDE;
  const token = readGuideToken(request.headers.get("cookie"), guide);
  return NextResponse.redirect(
    token ? buildGuideOpenUrl(siteUrl, guide, token) : siteUrl + GUIDES[guide].landingPath,
    { status: 303, headers: { ...NO_STORE, "Referrer-Policy": "no-referrer" } }
  );
}

async function alertCheckoutFailure(guide: GuideId, detail: string): Promise<void> {
  await notifySlack({
    channel: "ops",
    kind: "guide_checkout_failure",
    text: `:rotating_light: ${GUIDES[guide].name} checkout FAILED: buyers may be unable to pay. ${escapeSlack(detail)}`,
    username: "ops_alerts",
  }).catch(() => undefined);
}

export async function POST(request: Request) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, RATE_LIMIT);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Please try again later." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil((rateLimit.resetAt.getTime() - Date.now()) / 1000)),
        },
      }
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }

  // The paywall off means the guide is free: there is nothing to sell.
  if (!(await guidePaywallOn())) {
    return NextResponse.json({ error: "Not available." }, { status: 404 });
  }
  if (!isStripeCheckoutEnabled()) {
    return reply({ state: "unavailable", message: STRIPE_CHECKOUT_DISABLED_MESSAGE });
  }
  if (parsed.data.displayedPriceCents !== GUIDE_PRICE_CENTS) {
    return reply({ state: "price_changed", priceCents: GUIDE_PRICE_CENTS }, 409);
  }

  const stripe = getStripeServerClient();
  if (!stripe) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  // Where Stripe brings the buyer back, and the email's link. The Libido Blueprint's report sells the
  // guide from the company's site too, but the guide and its pages are only on LoveIQ.
  const { host, origin: visited } = publicUrl(request);
  const company = onCompanySite(host);
  const origin = company ? siteUrl : visited;
  // The company's site promises that no analytics tool hears of a visitor who hasn't said yes.
  const measured = !company || parsed.data.gaConsent === true;
  const { guide } = parsed.data;

  try {
    let reuse: GuidePurchase | null = null;
    const existingToken = readGuideToken(request.headers.get("cookie"), guide);
    const found = existingToken ? await findPurchaseByToken(existingToken) : null;
    const existing = found?.guide === guide ? found : null;

    if (existing?.status === "paid") {
      const response = reply({ state: "paid" });
      response.cookies.set(guideCookieName(guide), existing.token, guideCookieOptions());
      return response;
    }
    if (existing?.status === "pending" && existing.stripe_session_id) {
      const sessionId = existing.stripe_session_id;
      const look = () => confirmGuideSession({ sessionId, source: "checkout", stripe });
      let settled = await look();
      const canReuse =
        !!settled.session?.url &&
        settled.session.amount_subtotal === GUIDE_PRICE_CENTS &&
        (settled.session.metadata?.measured !== "0") === measured;
      if (settled.state === "open" && !canReuse) {
        // At a price no longer on sale, or before the cookie banner's answer changed: closed, so it
        // cannot be paid as well. Stripe closes only an open one: a refusal most likely means it was
        // paid a moment ago, so look again. While it can still be paid no other opens beside it: the
        // buyer gets an error and presses again.
        const closed = await stripe.checkout.sessions.expire(sessionId).then(
          () => true,
          () => false
        );
        settled = closed ? { ...settled, state: "expired" } : await look();
        if (settled.state === "open") throw new Error("guide_stale_checkout_still_open");
      }
      switch (settled.state) {
        case "paid":
          return reply({ state: "paid" });
        case "processing":
          // Paid with a method that is still settling: the status page waits for it.
          return reply({
            state: "redirect",
            url: `${origin}${GUIDES[guide].checkoutPath}?session_id=${encodeURIComponent(sessionId)}`,
          });
        case "open":
          return reply({ state: "redirect", url: settled.session!.url! });
        case "expired":
        case "failed":
          reuse = existing;
          break;
        default:
          // Refunded or unknown: a fresh token below.
          break;
      }
    } else if (existing?.status === "expired" || existing?.status === "pending") {
      // Expired, or pending with no session (an earlier create failed): the same token.
      reuse = existing;
    }

    const utmTracker = withPlace(
      parsed.data.utmTracker && parsed.data.utmTracker.length <= 1000
        ? parsed.data.utmTracker
        : null,
      parsed.data.place
    );
    const token = reuse?.token ?? generateGuideToken();
    const purchase =
      reuse ??
      (await createPendingPurchase({
        currency: "EUR",
        guide,
        listPriceCents: GUIDE_PRICE_CENTS,
        token,
        utmTracker,
      }));
    if (!purchase) {
      await alertCheckoutFailure(guide, "Recording the pending purchase failed.");
      return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
    }

    // One clock for the idempotency minute and the expiry, so both fall in the same minute.
    const nowMs = Date.now();
    const params = buildGuideSessionParams({
      guide,
      priceCents: GUIDE_PRICE_CENTS,
      purchaseId: purchase.id,
      origin,
      expiresAt: guideSessionExpiresAt(nowMs),
      gaClientId: parsed.data.gaClientId ?? null,
      gaSessionId: parsed.data.gaSessionId ?? null,
      gaConsent: parsed.data.gaConsent === true,
      measured,
      posthogDistinctId: parsed.data.posthogDistinctId ?? null,
      utmTracker: purchase.utm_tracker ?? utmTracker,
      requestIp: ip,
      userAgent: request.headers.get("user-agent"),
    });
    // A double click inside the same minute gets the same session back. The key covers
    // everything sent, because Stripe refuses a reused key whose parameters differ.
    const idempotencyKey = createHash("sha256")
      .update(`guide|${token}|${Math.floor(nowMs / 60_000)}|${JSON.stringify(params)}`)
      .digest("hex");
    const session = await createCheckoutSession(stripe, params, idempotencyKey);

    if (!session.url) {
      logger.error({ sessionId: session.id }, "guide purchase: session without a hosted URL");
      await alertCheckoutFailure(guide, "Stripe returned a session without a checkout URL.");
      return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
    }

    // If this stamp fails, the session still names the purchase in its metadata, and confirming
    // it points the row at it then.
    await setPurchaseSession({
      id: purchase.id,
      listPriceCents: GUIDE_PRICE_CENTS,
      stripeSessionId: session.id,
    });

    const response = reply({ state: "redirect", url: session.url });
    response.cookies.set(guideCookieName(guide), token, guideCookieOptions());
    return response;
  } catch (error) {
    const sanitized =
      error instanceof Error
        ? {
            name: error.name,
            message: error.message,
            ...(typeof (error as { code?: string }).code === "string"
              ? { code: (error as { code?: string }).code }
              : {}),
          }
        : { name: "UnknownError" };
    logger.error({ err: sanitized }, "guide purchase: checkout failed");
    await alertCheckoutFailure(
      guide,
      `${sanitized.name}${"message" in sanitized ? `: ${sanitized.message}` : ""}`
    );
    return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
  }
}
