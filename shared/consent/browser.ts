/**
 * What the browser does with a cookie answer: store it, tell Google and Microsoft Clarity, remove
 * the cookies of a declined category, and log the answer for our proof of consent.
 *
 * Each step copies what CookieYes did on www.loveiq.org (measured with a zero-write probe on
 * 4 Dec 2026), so tracking reads the same as before the switch:
 *   - Google gets `consent update` (never a default) and then the `cookie_consent_update` event,
 *     on every page load and on every answer. On a page load it lands after Google's tags have
 *     started, as CookieYes's did (it loaded late), so the tags' first hits read as before.
 *   - Clarity hears an answer when it is given, and an "analytics allowed" answer again on every
 *     later page load (ConsentBanner): Clarity doesn't keep it between pages, and in the EU and UK
 *     it then runs without cookies. CookieYes never told it on a page load here.
 *   - Google Analytics' _ga cookies are removed while analytics is declined, on every page load
 *     and at the answer. _gcl_au stays: it was never on CookieYes's list.
 */
import { onCompanySite } from "@shared/env/company-site";
import { getCsrfToken } from "@shared/http/csrf-client";
import { isProbeRequest } from "@shared/http/probe-cookie";
import {
  COMPANY_CONSENT_VERSION,
  CONSENT_COOKIE,
  CONSENT_VERSION,
  type ConsentCategories,
  type ConsentChoice,
  type ConsentState,
  categoriesFor,
  clarityConsent,
  consentCookieValue,
  googleConsent,
  readCompanyConsent,
  readConsent,
} from "./consent";

type ConsentWindow = Omit<Window, "dataLayer" | "gtag"> & {
  dataLayer?: unknown[];
  gtag?: unknown;
  clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] };
  google_tag_manager?: Record<string, unknown>;
};
const win = () => window as ConsentWindow;

/** Fired on window after every answer and when `recordTest` switches, with the categories as its detail. */
export const CONSENT_CHANGE_EVENT = "liq:consent-change";

/** The answer as it stands, given in whatever tab. */
export const storedConsent = (): ConsentState =>
  (onCompanySite(location.hostname) ? readCompanyConsent : readConsent)(document.cookie);

/** Tells this page of what its own banner didn't: an answer in another tab, or `recordTest`. */
const announce = () =>
  window.dispatchEvent(
    new CustomEvent(CONSENT_CHANGE_EVENT, { detail: storedConsent().categories })
  );

/** Whether analytics may run now. */
export const analyticsAllowed = (): boolean =>
  !onCompanySite(location.hostname) || storedConsent().categories.analytics;

/** PostHog records the Libido Blueprint's test on this page (recordTest). */
let testRecorded = false;

/**
 * Whether PostHog may record now. On the company's site it waits for the cookies' yes too, except in
 * the Libido Blueprint's test: from "I agree" on it records the test and the report whatever the
 * visitor answered on cookies (Eman, 27 Dec 2026). The banner and the privacy policy say so.
 */
export const recordingAllowed = (): boolean => analyticsAllowed() || testRecorded;

/**
 * PostHog's name for the reader of a report, where it keeps nothing on the device: the first letters
 * of the report's link, too few to open it. The test's end ties it to the email. This file is on every
 * page, so it types the path and the key of features/libido-blueprint/logic/payment.ts itself.
 */
export function reportReader(link = location.pathname): string | undefined {
  try {
    // Back from Stripe: the report this tab kept (LIBIDO_RETURN_KEY).
    if (link.endsWith("/checkout")) link = sessionStorage.getItem("libido-blueprint-return") ?? "";
  } catch {
    // Storage blocked: nothing was kept there.
  }
  const token = link.split("/libido-blueprint/report/")[1];
  return token && `report-${token.slice(0, 8)}`;
}

/**
 * Switches that recording on: at the Libido Blueprint's "I agree", and as its report and checkout
 * pages open. Or (`false`) off, until whoever takes the test next has pressed it.
 */
export function recordTest(on = true): void {
  testRecorded = on;
  announce();
}

/**
 * Runs `start`, which measures or stores something: at once on loveiq.org, where that doesn't wait
 * for the banner (owner decision, app/layout.tsx). On the company's site only once it is `allowed`,
 * by default by the visitor's yes to analytics, now or on an earlier visit, as that site's privacy
 * policy promises. Returns what ends the wait.
 */
export function whenAnalyticsAllowed(start: () => void, allowed = analyticsAllowed): () => void {
  const stop = () => window.removeEventListener(CONSENT_CHANGE_EVENT, check);
  function check() {
    if (!allowed()) return;
    stop();
    start();
  }
  window.addEventListener(CONSENT_CHANGE_EVENT, check);
  check();
  return stop;
}

/**
 * On the company's site an answer given in another tab or window is announced in this one too: its
 * settings open in a new tab, so a survey stays open. The browser reports it at once; where it can't
 * (without cookieStore), it is read when the visitor is next in this page.
 */
export function followOtherTabs(): void {
  if (!onCompanySite(location.hostname)) return;
  const stored = () => JSON.stringify(storedConsent());
  let seen = stored();
  const recheck = () => {
    if (stored() === seen) return;
    seen = stored();
    announce();
    // The other tab can't empty this one's sessionStorage.
    clearDeclinedCookies(storedConsent().categories);
  };
  window.cookieStore?.addEventListener("change", recheck);
  for (const type of ["pageshow", "visibilitychange", "focus"])
    window.addEventListener(type, recheck);
}

/** The company's site uses no advertising tools, whatever an answer says. */
const allowedHere = (categories: ConsentCategories): ConsentCategories =>
  onCompanySite(location.hostname) ? { ...categories, advertisement: false } : categories;

/** A year, as CookieYes kept it (its scriptExpiry). */
const COOKIE_DAYS = 365;

/** Our two Google tags (app/layout.tsx). Their start is what a page load's signal waits for. */
const GOOGLE_TAG_IDS = ["G-QTYY69L46N", "AW-18068690553"];

/** A random id for the consent log, 24 url-safe characters. */
export function newConsentId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function writeConsentCookie(consentId: string, categories: ConsentCategories): void {
  const expires = new Date(Date.now() + COOKIE_DAYS * 864e5).toUTCString();
  const secure = location.protocol === "https:" ? "; Secure" : "";
  const answers = onCompanySite(location.hostname)
    ? `,answers:${categories.analytics ? "yes" : "no"}`
    : "";
  document.cookie = `${CONSENT_COOKIE}=${consentCookieValue(consentId, categories)}${answers}; expires=${expires}; path=/; SameSite=Strict${secure}`;
}

/** Google Consent Mode's update, pushed exactly as gtag() pushes a command. */
function gtagPush(..._args: unknown[]): void {
  win().dataLayer?.push(arguments);
}

export function pushConsentUpdate(categories: ConsentCategories): void {
  const layer = win().dataLayer;
  if (!Array.isArray(layer)) return;
  gtagPush("consent", "update", googleConsent(allowedHere(categories)));
  layer.push({ event: "cookie_consent_update" });
}

export function tellClarity(categories: ConsentCategories): void {
  const clarity = win().clarity;
  if (typeof clarity === "function") clarity("consentv2", clarityConsent(allowedHere(categories)));
}

function addScript(src: string, onload: (() => void) | null = null): void {
  const script = document.createElement("script");
  Object.assign(script, { src, async: true, onload });
  document.head.append(script);
}

/**
 * Google Analytics and Clarity on the company's site, after the visitor's yes. app/layout.tsx loads
 * them with the page on loveiq.org, along with the ad tags this site goes without.
 */
export function startCompanyTrackers(): void {
  const page = win();
  page.dataLayer ??= [];
  page.gtag ??= gtagPush;
  gtagPush("consent", "default", googleConsent(categoriesFor("custom", { analytics: true })));
  gtagPush("js", new Date());
  gtagPush("config", GOOGLE_TAG_IDS[0], {
    page_path: location.pathname,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  // A yes taken back in another tab ends what this one sends, without a reload: a survey may be open
  // here. Google asks this switch before every hit, PostHog in before_send (instrumentation-client.ts).
  // Clarity has no such question and is told to stop.
  Object.defineProperty(page, `ga-disable-${GOOGLE_TAG_IDS[0]}`, {
    configurable: true,
    get: () => !analyticsAllowed(),
  });
  window.addEventListener(CONSENT_CHANGE_EVENT, () => {
    if (!analyticsAllowed()) stopClarity();
  });
  addScript(`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_TAG_IDS[0]}`);
  // Already there: stopClarity's stand-in, the visitor's yes came after the first question.
  if (!page.clarity) addScript("/clarity-init.js", () => tellClarity(storedConsent().categories));
}

/**
 * Ends Clarity's recording until the next page load. Its `stop` isn't in Microsoft's documented API,
 * so a page that calls this masks its content too (`data-clarity-mask`), and an error stays here.
 * Where Clarity isn't there yet, a queue like its own (public/clarity-init.js) keeps the stop for it
 * and keeps it from starting later (startCompanyTrackers).
 */
export function stopClarity(): void {
  try {
    const queue: ConsentWindow["clarity"] = (...args) => void (queue!.q ??= []).push(args);
    (win().clarity ??= queue)("stop");
  } catch {
    // Clarity's script changed: the page goes on, and its mask still hides every word.
  }
}

function expireCookie(name: string): void {
  // A `__Host-` cookie is only ever touched with Secure.
  const gone = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${name.startsWith("__Host-") ? "; Secure" : ""}`;
  document.cookie = gone;
  const site = location.hostname.replace(/^www\./, "");
  if (site.includes(".")) document.cookie = `${gone}; domain=.${site}`;
}

/** What analytics keeps on the device: Google Analytics' cookies, all that CookieYes's list held. */
const GA_COOKIES = /^_ga(_|$)/;
/**
 * And all that waits for the yes on the company's site: Clarity's and PostHog's own, our visitor id
 * (proxy.ts), and the visit's tags and first page (shared/url/utm.ts). That site's static pages keep
 * the same list (its repo's public/consent.js): change both.
 */
const COMPANY_ANALYTICS =
  /^(_ga(_|$)|_cl[cst]k$|ph_|(__Host-|__)liq_vid$|loveiq-((survey-)?utm|landing)$)/;

/** Removes what analytics keeps, while it is declined. */
export function clearDeclinedCookies(categories: ConsentCategories): void {
  if (categories.analytics) return;
  const declined = onCompanySite(location.hostname) ? COMPANY_ANALYTICS : GA_COOKIES;
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]!.trim();
    if (declined.test(name)) expireCookie(name);
  }
  try {
    for (const store of [localStorage, sessionStorage])
      Array.from({ length: store.length }, (_, i) => store.key(i)!)
        .filter((key) => declined.test(key))
        .forEach((key) => store.removeItem(key));
  } catch {
    // Storage blocked: nothing was kept there.
  }
}

/** The answer, for our proof of consent (/api/consent). Probes and failures send nothing. */
export function logConsent({
  consentId,
  choice,
  categories,
}: {
  consentId: string;
  choice: ConsentChoice;
  categories: ConsentCategories;
}): void {
  if (isProbeRequest(document.cookie)) return;
  const path = "/" + (location.pathname.split("/")[1] ?? "").toLowerCase();
  try {
    void fetch("/api/consent", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json", "x-csrf-token": getCsrfToken() },
      body: JSON.stringify({
        consentId,
        choice,
        functional: categories.functional,
        analytics: categories.analytics,
        advertisement: categories.advertisement,
        version: onCompanySite(location.hostname) ? COMPANY_CONSENT_VERSION : CONSENT_VERSION,
        path,
      }),
    }).catch(() => {});
  } catch {
    // A browser that refuses the request: the answer still holds in the cookie.
  }
}

/**
 * Resolves once Google's tags have started on this page (both configs registered), plus a moment
 * for their first hits; at most a few seconds after load. Where there is no dataLayer (every build
 * but production) there is nothing to wait for.
 */
export function whenTagsReady(capMs = 6_000, settleMs = 300): Promise<void> {
  return new Promise<void>((resolve) => {
    const start = () => {
      if (!Array.isArray(win().dataLayer)) return resolve();
      const began = Date.now();
      const tick = () => {
        const tags = win().google_tag_manager;
        const started = !!tags && GOOGLE_TAG_IDS.every((id) => id in tags);
        if (started || Date.now() - began >= capMs) setTimeout(resolve, settleMs);
        else setTimeout(tick, 100);
      };
      tick();
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
  });
}
