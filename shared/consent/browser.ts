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
import { getCsrfToken } from "@shared/http/csrf-client";
import { isProbeRequest } from "@shared/http/probe-cookie";
import {
  CONSENT_COOKIE,
  CONSENT_VERSION,
  type ConsentCategories,
  type ConsentChoice,
  clarityConsent,
  consentCookieValue,
  googleConsent,
} from "./consent";

type ConsentWindow = Window & {
  dataLayer?: unknown[];
  clarity?: (...args: unknown[]) => void;
  google_tag_manager?: Record<string, unknown>;
};
const win = () => window as ConsentWindow;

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
  document.cookie = `${CONSENT_COOKIE}=${consentCookieValue(consentId, categories)}; expires=${expires}; path=/; SameSite=Strict${secure}`;
}

/** Google Consent Mode's update, pushed exactly as gtag() pushes a command. */
function gtagPush(..._args: unknown[]): void {
  win().dataLayer?.push(arguments);
}

export function pushConsentUpdate(categories: ConsentCategories): void {
  const layer = win().dataLayer;
  if (!Array.isArray(layer)) return;
  gtagPush("consent", "update", googleConsent(categories));
  layer.push({ event: "cookie_consent_update" });
}

export function tellClarity(categories: ConsentCategories): void {
  const clarity = win().clarity;
  if (typeof clarity === "function") clarity("consentv2", clarityConsent(categories));
}

/**
 * Ends Clarity's recording until the next page load. Its `stop` isn't in Microsoft's documented API,
 * so a page that calls this masks its content too (`data-clarity-mask`), and an error stays here.
 */
export function stopClarity(): void {
  try {
    win().clarity?.("stop");
  } catch {
    // Clarity's script changed: the page goes on, and its mask still hides every word.
  }
}

function expireCookie(name: string): void {
  const gone = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  document.cookie = gone;
  const site = location.hostname.replace(/^www\./, "");
  if (site.includes(".")) document.cookie = `${gone}; domain=.${site}`;
}

/** Google Analytics' cookies, removed while analytics is declined (CookieYes's list: _ga, _ga_*). */
export function clearDeclinedCookies(categories: ConsentCategories): void {
  if (categories.analytics) return;
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]!.trim();
    if (name === "_ga" || name.startsWith("_ga_")) expireCookie(name);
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
        version: CONSENT_VERSION,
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
