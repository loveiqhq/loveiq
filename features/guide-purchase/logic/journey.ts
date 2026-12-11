/**
 * A paid guide's purchase: the constants the routes, the pages and the webhook share. Pure, and
 * safe for the browser: nothing here is paid copy.
 */

/** The label every record of a guide purchase carries: Stripe metadata and events. */
export const GUIDE_JOURNEY = "guide" as const;

/** The one guide on sale, as `guide_purchase.guide` names it. */
export const BODY_CONFIDENCE_GUIDE = "body_confidence" as const;
export type GuideId = typeof BODY_CONFIDENCE_GUIDE;

/** €3.99 (sync 2 Dec 2026), tax included. */
export const GUIDE_PRICE_CENTS = 399;

/** The guarantee the paywall and the landing page promise (14 days, the standing rule). */
export const GUIDE_GUARANTEE_DAYS = 14;

/** What Stripe's page, the receipt and the purchase events call it. */
export const GUIDE_PRODUCT_NAME = "Body confidence guide";

/** The guide, its paywall, the page Stripe returns to, and the email's private link. */
export const GUIDE_PATH = "/mira/guide";
export const GUIDE_UNLOCK_PATH = "/mira/guide/unlock";
export const GUIDE_CHECKOUT_PATH = "/mira/guide/checkout";
export const GUIDE_OPEN_PATH = "/mira/guide/open";

/** The guide's landing page (Mark's board, 5 Dec 2026): its buttons lead to the checkout. */
export const GUIDE_LANDING_PATH = "/guides/body-confidence";

/** `gde_` + 32 base62 characters, about 190 bits: unguessable and database-backed. */
export const GUIDE_TOKEN_REGEX = /^gde_[a-zA-Z0-9]{32}$/;

/** A Stripe Checkout session id, as the status route accepts it. */
export const GUIDE_SESSION_ID_REGEX = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

/**
 * The purchase cookie. `__Host-` in production (Secure, Path=/, no Domain); the plain name on
 * http://localhost, where a `__Host-` cookie cannot be set.
 */
export const GUIDE_COOKIE_PROD = "__Host-liq_gd";
export const GUIDE_COOKIE_DEV = "__liq_gd";

/**
 * Production reads only the `__Host-` name: a browser keeps it only from this exact host, over
 * https, so a sibling subdomain cannot plant one. Elsewhere either name.
 */
function guideCookieNames(): readonly string[] {
  return process.env.NODE_ENV === "production"
    ? [GUIDE_COOKIE_PROD]
    : [GUIDE_COOKIE_PROD, GUIDE_COOKIE_DEV];
}

/** The purchase token from a raw Cookie header, or null. */
export function readGuideToken(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  const names = guideCookieNames();
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (!names.includes(part.slice(0, eq).trim())) continue;
    let value = part.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      continue;
    }
    if (GUIDE_TOKEN_REGEX.test(value)) return value;
  }
  return null;
}

/** "€3.99", "€4": whole euros print without cents. */
export function guideEuros(cents: number): string {
  return cents % 100 === 0 ? `€${cents / 100}` : `€${(cents / 100).toFixed(2)}`;
}
