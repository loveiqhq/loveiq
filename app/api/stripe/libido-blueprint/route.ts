import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  STRIPE_CHECKOUT_DISABLED_MESSAGE,
  createCheckoutSession,
  getStripeServerClient,
  isStripeCheckoutEnabled,
} from "@features/checkout/server/stripeCheckout";
import {
  LIBIDO_CHECKOUT_PATH,
  LIBIDO_PRICE_OPTIONS,
  LIBIDO_TOKEN_REGEX,
  libidoPriceCents,
  type LibidoCheckoutResponse,
} from "@features/libido-blueprint/logic/payment";
import { buildLibidoSessionParams } from "@features/libido-blueprint/server/checkout";
import { confirmLibidoSession } from "@features/libido-blueprint/server/confirm";
import {
  createPendingPayment,
  markPaymentClosed,
  recentPendingPayments,
  reportByToken,
  setPaymentSession,
} from "@features/libido-blueprint/server/payment";
import { libidoBlueprintEnabled } from "@features/libido-blueprint/server/store";
import {
  CHOOSE_PRICE_CUSTOM_MAX_CENTS,
  CHOOSE_PRICE_CUSTOM_MIN_CENTS,
} from "@features/report/logic/choosePrice";
import { verifyCsrfToken } from "@shared/http/csrf";
import { publicUrl } from "@shared/http/public-url";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { escapeSlack, notifySlack } from "@shared/observability/slack";

export const runtime = "nodejs";

/**
 * POST /api/stripe/libido-blueprint: the full Libido Blueprint report's checkout, from the price
 * sheet on the report (features/libido-blueprint/ui/report/PriceSheet.tsx). The guide's checkout
 * (app/api/stripe/guide/route.ts) at a price the reader chose:
 *
 * - The report is named by its private link's token, in the body. Only its hash is looked up; the
 *   token never reaches Stripe, a log or a URL. Stripe's metadata names the payment row.
 * - The price is the server's: a tile charges its own price and an own amount must lie in the
 *   menu's range (logic/payment.ts). A tile shown at another price than it sells for is a 409
 *   `price_changed`, and the sheet reloads: nobody pays a price they weren't shown. EUR 0 is no
 *   price here.
 * - Nobody pays twice: an open report answers `paid`, and this report's recent checkouts are
 *   settled first. Paid opens the report, a payment still settling goes to the status page, an open
 *   one at this price is handed back, and one at another price, or opened under another answer to
 *   the cookie banner, is closed so it can't be paid too.
 *
 * Off (404) unless LIBIDO_BLUEPRINT_ENABLED is "true"; `unavailable` while STRIPE_CHECKOUT_ENABLED
 * is not. CSRF, and 10 a minute per IP.
 */

const RATE_LIMIT = { bucket: "libido-checkout", limit: 10, windowMs: 60_000 };
const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate" };
/** Checkouts this recent may still be open or settling: a session lives an hour. */
const RECENT_MS = 2 * 60 * 60 * 1000;

const bodySchema = z.object({
  token: z.string().regex(LIBIDO_TOKEN_REGEX),
  priceOption: z.enum(LIBIDO_PRICE_OPTIONS),
  /** The price the sheet showed, in cents: a tile's, or the reader's own amount. */
  amountCents: z
    .number()
    .int()
    .min(CHOOSE_PRICE_CUSTOM_MIN_CENTS)
    .max(CHOOSE_PRICE_CUSTOM_MAX_CENTS),
  gaClientId: z.string().max(64).nullable().optional(),
  gaSessionId: z.string().max(64).nullable().optional(),
  gaConsent: z.boolean().nullable().optional(),
  posthogDistinctId: z.string().max(200).nullable().optional(),
  /** The page's attribution snapshot (shared/url/utm.ts); over 1,000 characters is dropped. */
  utmTracker: z.string().max(10_000).nullable().optional(),
});

function reply(body: LibidoCheckoutResponse, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

async function alertCheckoutFailure(detail: string): Promise<void> {
  await notifySlack({
    channel: "ops",
    kind: "libido_blueprint_checkout_failure",
    text: `:rotating_light: Libido Blueprint checkout FAILED: readers may be unable to pay. ${escapeSlack(detail)}`,
    username: "ops_alerts",
  }).catch(() => undefined);
}

export async function POST(request: Request) {
  if (!libidoBlueprintEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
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

  if (!isStripeCheckoutEnabled()) {
    return reply({ state: "unavailable", message: STRIPE_CHECKOUT_DISABLED_MESSAGE });
  }

  const { token, priceOption, amountCents } = parsed.data;
  const priceCents = libidoPriceCents(priceOption, amountCents);
  if (priceCents === null) {
    return NextResponse.json({ error: "Please choose a price." }, { status: 400 });
  }
  if (priceCents !== amountCents) return reply({ state: "price_changed" }, 409);

  const stripe = getStripeServerClient();
  if (!stripe) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }
  const origin = publicUrl(request).origin;

  try {
    const report = await reportByToken(token);
    if (!report) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (report.unlocked_at) return reply({ state: "paid" });

    let reuse: string | null = null;
    const since = new Date(Date.now() - RECENT_MS);
    for (const pending of await recentPendingPayments(report.id, since)) {
      const sessionId = pending.stripe_session_id!;
      let settled = await confirmLibidoSession({ sessionId, source: "checkout", stripe });
      const canReuse =
        !reuse &&
        !!settled.session?.url &&
        settled.session.amount_subtotal === priceCents &&
        settled.session.metadata?.gaAnalyticsConsent === (parsed.data.gaConsent ? "1" : "0");
      if (settled.state === "open" && !canReuse) {
        // At another price, a second open one, or opened under another answer to the cookie banner,
        // which it would tell the tools: closed, so it can't be paid as well.
        const closed = await stripe.checkout.sessions.expire(sessionId).then(
          () => true,
          () => false
        );
        if (closed) {
          await markPaymentClosed({
            id: pending.id,
            status: "expired",
            stripeSessionId: sessionId,
          });
          continue;
        }
        // Stripe closes only an open one: most likely this was paid a moment ago, so look again. While
        // it can still be paid no other opens beside it: the reader gets an error and presses again.
        settled = await confirmLibidoSession({ sessionId, source: "checkout", stripe });
        if (settled.state === "open") throw new Error("libido_stale_checkout_still_open");
      }
      if (settled.state === "paid") return reply({ state: "paid" });
      if (settled.state === "processing") {
        return reply({
          state: "redirect",
          url: `${origin}${LIBIDO_CHECKOUT_PATH}?session_id=${encodeURIComponent(sessionId)}`,
        });
      }
      if (settled.state === "open") reuse = settled.session!.url;
    }
    if (reuse) return reply({ state: "redirect", url: reuse });

    const payment = await createPendingPayment({
      amountCents: priceCents,
      priceOption,
      responseId: report.id,
    });
    if (!payment) {
      await alertCheckoutFailure("Recording the pending payment failed.");
      return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
    }

    const params = buildLibidoSessionParams({
      paymentId: payment.id,
      priceCents,
      priceOption,
      origin,
      nowMs: Date.now(),
      gaClientId: parsed.data.gaClientId ?? null,
      gaSessionId: parsed.data.gaSessionId ?? null,
      gaConsent: parsed.data.gaConsent === true,
      posthogDistinctId: parsed.data.posthogDistinctId ?? null,
      utmTracker:
        parsed.data.utmTracker && parsed.data.utmTracker.length <= 1000
          ? parsed.data.utmTracker
          : null,
    });
    // One row per checkout, so a retry of this request (and only that) gets the same session.
    const idempotencyKey = createHash("sha256")
      .update(`libido|${payment.id}|${JSON.stringify(params)}`)
      .digest("hex");
    const session = await createCheckoutSession(stripe, params, idempotencyKey);

    if (!session.url) {
      logger.error({ sessionId: session.id }, "libido payment: session without a hosted URL");
      await alertCheckoutFailure("Stripe returned a session without a checkout URL.");
      return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
    }

    // If this stamp fails, the session still names the row in its metadata, and confirming it
    // stamps it then.
    await setPaymentSession({ id: payment.id, stripeSessionId: session.id });
    return reply({ state: "redirect", url: session.url });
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
    logger.error({ err: sanitized }, "libido payment: checkout failed");
    await alertCheckoutFailure(
      `${sanitized.name}${"message" in sanitized ? `: ${sanitized.message}` : ""}`
    );
    return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
  }
}
