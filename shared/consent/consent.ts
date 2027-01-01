/**
 * The visitor's cookie choice, kept in the first-party cookie `cookieyes-consent`.
 *
 * Our own banner (shared/ui/consent/ConsentBanner.tsx) replaced CookieYes on 4 Dec 2026. The cookie
 * keeps CookieYes's name and format on purpose: everyone who answered CookieYes keeps their answer
 * (but on the company's site, readCompanyConsent), and every reader here that gates tracking reads
 * one parser, this one. The company's site, which the Libido Blueprint's pages share, reads and
 * writes the same cookie on its static pages (public/consent.js in the appliedpsychometrics-website
 * repo): change the format only in both.
 *
 *   consentid:<id>,consent:yes|no,action:yes,necessary:yes,functional:yes|no,analytics:yes|no,
 *   performance:yes|no,advertisement:yes|no,other:yes|no
 *
 * and on the company's site `answers:yes|no` (readCompanyConsent).
 *
 * `action:yes` means the visitor answered. Works on a Cookie header and on document.cookie, in the
 * browser, on the server and in the proxy.
 */

export const CONSENT_COOKIE = "cookieyes-consent";

/**
 * The banner's wording and choices, stored with every answer in the consent log (proof of what the
 * visitor saw). Bump it when the banner's text or its categories change.
 */
export const CONSENT_VERSION = "2026-12-04.2";
/** The same for the company's site, whose banner has its own words (shared/env/company-site.ts). */
export const COMPANY_CONSENT_VERSION = "2026-12-27.3.ap";

export const CONSENT_CATEGORIES = [
  "functional",
  "analytics",
  "performance",
  "advertisement",
  "other",
] as const;

export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];
export type ConsentCategories = Record<ConsentCategory, boolean>;

export type ConsentState = {
  consentId: string | null;
  /** The visitor answered the banner. */
  decided: boolean;
  categories: ConsentCategories;
};

const NONE: ConsentCategories = {
  functional: false,
  analytics: false,
  performance: false,
  advertisement: false,
  other: false,
};

/** The cookie's value from a Cookie header or document.cookie, decoded; null if absent or broken. */
function cookieValue(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== CONSENT_COOKIE) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function readConsent(cookieHeader: string | null | undefined): ConsentState {
  const fields = new Map<string, string>();
  for (const entry of (cookieValue(cookieHeader) ?? "").split(",")) {
    const colon = entry.indexOf(":");
    if (colon > 0) fields.set(entry.slice(0, colon).trim(), entry.slice(colon + 1).trim());
  }
  const categories = { ...NONE };
  for (const category of CONSENT_CATEGORIES) categories[category] = fields.get(category) === "yes";
  return {
    consentId: fields.get("consentid") || null,
    decided: fields.get("action") === "yes",
    categories,
  };
}

/**
 * The same on the company's site, which asks about analytics alone. There an answer counts only with
 * `answers:yes` or `answers:no`, which both our banners add: they say that PostHog records the test's
 * answers, after a no too. CookieYes's said neither, and it could store a yes before anyone gave one
 * (`action:no`), so whoever answered it is asked once more.
 */
export function readCompanyConsent(cookieHeader: string | null | undefined): ConsentState {
  const stored = readConsent(cookieHeader);
  const ours = /,answers:(yes|no)(,|$)/.exec(cookieValue(cookieHeader) ?? "")?.[1];
  return {
    ...stored,
    decided: stored.decided && ours !== undefined,
    categories: categoriesFor("custom", {
      analytics: stored.categories.analytics && ours === "yes",
    }),
  };
}

export type ConsentChoice = "accept_all" | "reject_all" | "custom";

/** What each answer turns on. A custom answer sets only the toggles the settings offer. */
export function categoriesFor(
  choice: ConsentChoice,
  picked: Partial<Pick<ConsentCategories, "functional" | "analytics" | "advertisement">> = {}
): ConsentCategories {
  if (choice === "accept_all") {
    return {
      functional: true,
      analytics: true,
      performance: true,
      advertisement: true,
      other: true,
    };
  }
  if (choice === "reject_all") return { ...NONE };
  return {
    ...NONE,
    functional: picked.functional === true,
    analytics: picked.analytics === true,
    advertisement: picked.advertisement === true,
  };
}

const yn = (on: boolean) => (on ? "yes" : "no");

/** The cookie's value for an answer, in CookieYes's order and spelling. */
export function consentCookieValue(consentId: string, categories: ConsentCategories): string {
  const anything = CONSENT_CATEGORIES.some((category) => categories[category]);
  return [
    `consentid:${consentId}`,
    `consent:${yn(anything)}`,
    "action:yes",
    "necessary:yes",
    ...CONSENT_CATEGORIES.map((category) => `${category}:${yn(categories[category])}`),
  ].join(",");
}

type Signal = "granted" | "denied";
const signal = (on: boolean): Signal => (on ? "granted" : "denied");

/** Google Consent Mode, mapped from the categories exactly as CookieYes mapped them. */
export function googleConsent(categories: ConsentCategories): Record<string, Signal> {
  return {
    ad_storage: signal(categories.advertisement),
    ad_user_data: signal(categories.advertisement),
    ad_personalization: signal(categories.advertisement),
    analytics_storage: signal(categories.analytics),
    functionality_storage: signal(categories.functional),
    personalization_storage: signal(categories.functional),
    security_storage: "granted",
  };
}

/** Microsoft Clarity's consent call (`clarity("consentv2", …)`), with Clarity's own key spelling. */
export function clarityConsent(categories: ConsentCategories): {
  ad_Storage: Signal;
  analytics_Storage: Signal;
} {
  return {
    ad_Storage: signal(categories.advertisement),
    analytics_Storage: signal(categories.analytics),
  };
}
