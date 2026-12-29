/**
 * A paid guide's purchase: the constants the routes, the pages and the webhook share. Pure, and
 * safe for the browser: nothing here is paid copy.
 */

/** The label every record of a guide purchase carries: Stripe metadata and events. */
export const GUIDE_JOURNEY = "guide" as const;

/** The guides on sale, as `guide_purchase.guide` names them. */
export const BODY_CONFIDENCE_GUIDE = "body_confidence" as const;
export const NOVELTY_PLAY_GUIDE = "novelty_play" as const;
export const GUIDE_IDS = [BODY_CONFIDENCE_GUIDE, NOVELTY_PLAY_GUIDE] as const;
export type GuideId = (typeof GUIDE_IDS)[number];

/**
 * Each guide's own name and addresses: its landing page (its buttons lead to the checkout), the
 * guide itself, its paywall and the page Stripe returns to. The first guide keeps its addresses
 * under /mira; everything of the second is under its landing page.
 */
export const GUIDES = {
  body_confidence: {
    /** What Stripe's page, the receipt and the purchase events call it. */
    name: "Body confidence guide",
    landingPath: "/guides/body-confidence",
    path: "/mira/guide",
    unlockPath: "/mira/guide/unlock",
    checkoutPath: "/mira/guide/checkout",
    cookie: "liq_gd",
  },
  novelty_play: {
    name: "Novelty and Play guide",
    landingPath: "/guides/novelty-and-play",
    path: "/guides/novelty-and-play/read",
    unlockPath: "/guides/novelty-and-play/unlock",
    checkoutPath: "/guides/novelty-and-play/checkout",
    cookie: "liq_gd_np",
  },
} as const satisfies Record<GuideId, Record<string, string>>;

/** €3.99 (sync 2 Dec 2026), tax included. */
export const GUIDE_PRICE_CENTS = 399;

/** The guarantee the paywall and the landing page promise (14 days, the standing rule). */
export const GUIDE_GUARANTEE_DAYS = 14;

/** The email's private link, for every guide: the purchase says which one it opens. */
export const GUIDE_OPEN_PATH = "/mira/guide/open";

/** `gde_` + 32 base62 characters, about 190 bits: unguessable and database-backed. */
export const GUIDE_TOKEN_REGEX = /^gde_[a-zA-Z0-9]{32}$/;

/** A Stripe Checkout session id, as the status route accepts it. */
export const GUIDE_SESSION_ID_REGEX = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

/**
 * A guide's purchase cookie, one per guide, so buying one never loses the other. `__Host-` in
 * production (Secure, Path=/, no Domain); the plain name on http://localhost, where a `__Host-`
 * cookie cannot be set.
 */
export function guideCookieName(guide: GuideId): string {
  return `${process.env.NODE_ENV === "production" ? "__Host-" : "__"}${GUIDES[guide].cookie}`;
}

/**
 * The guide's purchase token from a raw Cookie header, or null. Production reads only the
 * `__Host-` name: a browser keeps it only from this exact host, over https, so a sibling
 * subdomain cannot plant one. Elsewhere either name.
 */
export function readGuideToken(
  cookieHeader: string | null | undefined,
  guide: GuideId
): string | null {
  if (!cookieHeader) return null;
  const names = [guideCookieName(guide), `__Host-${GUIDES[guide].cookie}`];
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
