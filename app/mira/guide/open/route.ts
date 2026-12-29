import { NextResponse } from "next/server";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDES,
  GUIDE_IDS,
  GUIDE_TOKEN_REGEX,
  guideCookieName,
} from "@features/guide-purchase/logic/journey";
import { findPurchaseByToken, guideCookieOptions } from "@features/guide-purchase/server/purchase";
import { publicUrl } from "@shared/http/public-url";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";

/**
 * The link in a guide's confirmation email: "opens your guide on any device". A paid purchase
 * sets its cookie in this browser and opens the guide it bought. Anything else goes to the
 * paywall, which says why (`?open=refunded`, `unpaid` or `invalid`). Opening it changes nothing on
 * the server, so a mail scanner that follows the link spends nothing. `?g=` only picks the paywall
 * for a link that names no purchase (one cut short, say).
 *
 * Only a paid purchase sets the cookie: the email goes out once the payment is confirmed, so a
 * link to one still pending is not one we sent, and setting it would only let someone plant their
 * own checkout in another person's browser.
 */

const RATE_LIMIT = { bucket: "guide-open", limit: 20, windowMs: 60_000 };

function redirect(request: Request, path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, publicUrl(request)), 303);
  response.headers.set("Cache-Control", "no-store");
  // The token is in this URL: never send it on to the next page as a referrer.
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, RATE_LIMIT);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }

  const query = new URL(request.url).searchParams;
  const token = query.get("t") ?? "";
  const { unlockPath } =
    GUIDES[GUIDE_IDS.find((id) => id === query.get("g")) ?? BODY_CONFIDENCE_GUIDE];
  if (!GUIDE_TOKEN_REGEX.test(token)) return redirect(request, `${unlockPath}?open=invalid`);

  try {
    const purchase = await findPurchaseByToken(token);
    if (!purchase) return redirect(request, `${unlockPath}?open=invalid`);
    const bought = GUIDES[purchase.guide];
    if (purchase.status === "paid") {
      const response = redirect(request, bought.path);
      response.cookies.set(guideCookieName(purchase.guide), purchase.token, guideCookieOptions());
      return response;
    }
    const why = purchase.status === "refunded" ? "refunded" : "unpaid";
    return redirect(request, `${bought.unlockPath}?open=${why}`);
  } catch {
    // Not logged with the error: a timeout's message carries the URL, and with it the token.
    logger.error("guide purchase: open link failed");
    return redirect(request, `${unlockPath}?open=error`);
  }
}
