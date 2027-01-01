import { NextResponse, after } from "next/server";
import { onCompanySite } from "@shared/env/company-site";
import { publicUrl } from "@shared/http/public-url";
import type { NextRequest } from "next/server";
import { createSupabaseMiddleware } from "@shared/auth/supabase-middleware";
import { ADMIN_TEAM_EMAIL } from "@shared/auth/admin-team";
import logger from "@shared/observability/logger";
import {
  LANDING_VARIANT_COOKIE,
  LANDING_VARIANT_HEADER,
  isLandingVariant,
  isLiveLandingArm,
  LANDING_VARIANT_ARMS,
  skipsLandingPage,
  type LandingVariant,
} from "@shared/experiments/landingVariant";
import { hostOfReferrer, sanitizeUtmSource } from "@shared/url/utm";
import { safeAdminNext } from "@shared/url/admin-next";
import { reportingDay } from "@shared/time/reporting-day";
import { CONSENT_COOKIE, readCompanyConsent, readConsent } from "@shared/consent/consent";
import { isProbeRequest } from "@shared/http/probe-cookie";
import { isTeamBrowser } from "@shared/http/team-cookie";
import { BOT_UA_REGEX } from "@shared/http/bot-user-agent";
import { aiRobotOf, aiRobotPath } from "@shared/http/ai-robot";
import { recordAiRobotFetch } from "@shared/observability/recordAiRobotFetch";
import { flaggedVisit, recordUniqueVisit } from "@shared/observability/recordVisit";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import { cronsAllowedHere } from "@shared/http/cron-platform";
import {
  PAY_TO_START_JOURNEY,
  PAY_TO_START_RETURN_PATH,
  readPrepaidToken,
} from "@features/pay-to-start/logic/journey";
import {
  PAY_TO_START_OFFER_IDS,
  PAY_TO_START_STATUS_PATH,
  getOfferDefinition,
  type PayToStartOfferId,
} from "@features/pay-to-start/logic/offer";
import { shortCodeOf, shortLinkTarget } from "@features/short-links/logic/shortLink";
import { followShortLink } from "@features/short-links/server/shortLinks";
import { HELD_BACK_COOKIE, isHeldBackPath } from "@features/libido-blueprint/logic/heldBack";
import { LINK_COOKIE, LINK_COOKIE_MAX_AGE, LINK_PAGES } from "@features/mira/email-link";
import { isUnlockReason } from "@features/unlock-feedback/logic/reasons";

// Google Ads remarketing/audience pixels (`/ads/ga-audiences` and
// `/pagead/1p-user-list/<id>`) are requested from the visitor's LOCAL Google
// country domain, not google.com. CSP host-source syntax cannot wildcard a TLD
// (`https://www.google.*` is invalid), so each country domain must be named or
// that visitor's remarketing data is silently dropped. Only `www.` is allowed —
// narrower than `*.google.<tld>`.
//
// Deliberately NOT the full ~190 Google domains: that measured at +4.4KB on a
// header returned by every page and API response, to serve countries we have no
// visitors in. This is EU/EEA + UK + Balkans + the major English/LatAm/Asia
// markets (~1KB). Adding a country later is one line. Since 2017 Google
// redirects country search domains to google.com, so these pixels are already
// the minority case.
//
// Joined once at module load, not per request: the CSP is otherwise rebuilt on
// every request through the middleware.
const GOOGLE_COUNTRY_DOMAINS = [
  // EU / EEA
  "at",
  "be",
  "bg",
  "ch",
  "com.cy",
  "cz",
  "de",
  "dk",
  "ee",
  "es",
  "fi",
  "fr",
  "gr",
  "hr",
  "hu",
  "ie",
  "is",
  "it",
  "li",
  "lt",
  "lu",
  "lv",
  "com.mt",
  "nl",
  "no",
  "pl",
  "pt",
  "ro",
  "se",
  "si",
  "sk",
  // UK + Balkans (our own region)
  "co.uk",
  "ba",
  "me",
  "mk",
  "rs",
  "al",
  // Major markets outside Europe
  "com",
  "ca",
  "com.au",
  "co.nz",
  "co.in",
  "com.br",
  "com.mx",
  "co.za",
  "co.jp",
  "com.tr",
  "com.ua",
]
  .map((tld) => `https://www.google.${tld}`)
  .join(" ");

const isProduction = process.env.NODE_ENV === "production";
const CSRF_COOKIE_NAME = isProduction ? "__Host-csrf" : "__csrf";
const CSRF_TOKEN_LENGTH = 32;

// Crawlers always get the landing page and are never given a landing cookie (see the
// cookie-mint block), so the index keeps one canonical landing. The regex is shared with
// /api/survey.
const LANDING_BOT_UA_REGEX = BOT_UA_REGEX;

/**
 * Landing variant for a `/` request. **"Skip the landing page" (from 6 Jan 2027): while its
 * switch, `landing_skip_test`, is on, a third of the people arriving get the page (`lp_shown`), a
 * third go straight to the survey's wizard (`lp_skipped`) and a third straight to its first
 * question (`lp_wizard_skipped`), both sent on where the response is made.** Off, or when the
 * switch can't be read, every visitor gets "pain_point_c", the page round 4 left. See
 * shared/experiments/landingVariant.ts for every round.
 *
 * Order matters:
 *   - crawlers get "pain_point_c" whatever the URL says, so the index shows the landing page:
 *     the survey is noindex. Its FAQ renders the same data/faqs as the FAQPage markup in
 *     app/page.tsx;
 *   - `?variant=` is a QA override for any valid value ("video" opens the old page), and
 *     it re-stamps the cookie below, so the survey that follows carries it. It works with the
 *     switch off too;
 *   - a browser keeps the version its cookie holds; one arriving without one is dealt one at
 *     random, whatever an earlier round left in the cookie. The switch is read for these two only;
 *   - everyone else gets "pain_point_c", re-stamped onto the cookie on the next visit to `/`.
 *
 * Round 2 (V2 "white" vs V1 "white_prev"), for the record:
 *
 * CONCLUDED 2026-09-19, on Marcus's 2026-09-16 instruction to shut down the
 * loser. The honest reading of the evidence is that the test could not resolve
 * at our traffic. Over the 30 days to 2026-09-19, of the people who opened a
 * report, V2 reached checkout at 9.90% (20/202) and V1 at 6.63% (12/181): a
 * +3.3pp gap with a 95% CI of -2.2 to +8.8pp, which still straddles zero.
 * Separating a gap that size needs roughly 1,150 report-opens PER ARM; a month
 * produced ~200, so resolving it would take about six more months of running a
 * design we already believe is worse.
 *
 * V1 is nominally ahead on payments (2 vs 1), and that is three payments in
 * total — noise, not a result. V2 leads every upstream metric that has enough
 * events to mean anything, so V2 ships.
 */
async function resolveLandingVariant(request: NextRequest): Promise<LandingVariant> {
  const ua = request.headers.get("user-agent") || "";
  if (LANDING_BOT_UA_REGEX.test(ua)) return "pain_point_c";

  const override = request.nextUrl.searchParams.get("variant");
  if (isLandingVariant(override)) return override;

  const held = request.cookies.get(LANDING_VARIANT_COOKIE)?.value;
  const dealt = isLiveLandingArm(held) ? held : isArrival(request) ? dealLandingVersion() : null;
  if (dealt && (await isFeatureEnabled("landing_skip_test", false))) return dealt;

  return "pain_point_c";
}

/** One of the running test's versions, each as likely as the others. */
function dealLandingVersion(): LandingVariant {
  const [draw] = crypto.getRandomValues(new Uint32Array(1));
  return LANDING_VARIANT_ARMS[draw! % LANDING_VARIANT_ARMS.length]!;
}

// Daily dedup flag for the consent-independent unique-visit count (the
// Visitor→Survey-start CVR denominator). Holds only a date — no identifier, no
// cross-day linkage — so it is a strictly-functional, aggregate-analytics cookie,
// set regardless of analytics consent. The date is the Europe/Berlin reporting day
// (see shared/time/reporting-day.ts), NOT UTC, and must stay the same clock as the
// funnel_event row or every visitor in the offset window counts twice a day.
const VISIT_DAY_COOKIE = "liq_dv";

/**
 * Same idea, same clock, for the SURVEY PAGE: one row per browser per Berlin
 * day, written server-side and set regardless of analytics consent. Holds only
 * a date — no identifier, no cross-day linkage.
 *
 * WHY A SECOND SERVER-SIDE COUNTER EXISTS. `survey_engine_mount` is posted by
 * the browser using the `__liq_vid` cookie, which this middleware mints only
 * AFTER the visitor clicks Accept — so it is consent-gated, while the
 * `unique_visitor` denominator beside it is not. Measured 2026-09-19 over 30
 * days: 637 visitors reached the consent-gated step against 977 server-written
 * survey drafts. The gap was being read as people bouncing on the landing page;
 * most of it is people declining cookies.
 *
 * The identifiers do not match either: of 3,172 mount ids all time, only 632
 * (20%) ever appear as a `unique_visitor` id, because one is a per-day random
 * UUID and the other a persistent cookie value. So the old numerator could not
 * be compared to its denominator even in principle.
 *
 * `survey_page_view` fixes both: same writer, same id scheme, same consent
 * posture, same day clock as `unique_visitor`. It is a NEW event type rather
 * than a change to the old one, so the existing series keeps its meaning and
 * nothing is double counted — the two can run side by side and the difference
 * between them IS the consent gap, which is worth being able to see.
 */
const SURVEY_DAY_COOKIE = "liq_ds";

/**
 * Pay to start (features/pay-to-start): a visit to its pages, and a survey opened by a
 * browser that paid first, are that journey's, labelled `pay_to_start` instead of a
 * landing arm. Without this, an arm cookie left by an earlier visit to "/" credited that
 * arm with ad traffic that never saw its hero, in the landing test's denominator.
 * Exported for unit testing.
 */
const PAY_TO_START_CONTINUE_PATH = `${PAY_TO_START_RETURN_PATH}/continue`;

export function isPayToStartPage(path: string): boolean {
  return path === PAY_TO_START_RETURN_PATH || path.startsWith(`${PAY_TO_START_RETURN_PATH}/`);
}

/**
 * Which offer's page a pay-to-start visit landed on, for the visit's `offer` column: the
 * EUR 1.99 page, or the status page Stripe returns its buyers to (`&offer=pre`), else the
 * full offer's. The label stays `pay_to_start` for both. Exported for unit testing.
 */
export function payToStartOfferOf(path: string, offerParam: string | null): PayToStartOfferId {
  const pre = getOfferDefinition("pre").landingPath;
  if (path === pre || path.startsWith(`${pre}/`)) return "pre";
  return path === PAY_TO_START_STATUS_PATH && offerParam === "pre" ? "pre" : "full";
}

/**
 * Pay to start is retired (27 Nov 2026, Marcus's "Pay to start is retired"): while its switch,
 * `pay_to_start_checkout`, is off, a visitor to either offer's page goes to the free survey, not
 * to a buy button that sells nothing. Read as the checkout reads it, so a switch that can't be
 * read is on and the page shows as before. A buyer's ways back stay: the status page and the
 * email's continue link are other paths, and an offer page with `?continue=` is that link saying
 * why it could not open the survey.
 */
const PAY_TO_START_OFFER_PAGES: readonly string[] = PAY_TO_START_OFFER_IDS.map(
  (id) => getOfferDefinition(id).landingPath
);

/**
 * True when this request is the survey page itself, by the same rules
 * `shouldCountVisit` uses (document GET, not a bot, not a prefetch). Exported
 * for unit testing.
 */
export function shouldCountSurveyView(request: NextRequest): boolean {
  if (!shouldCountVisit(request)) return false;
  const path = request.nextUrl.pathname;
  return path === "/survey" || path.startsWith("/survey/");
}

/**
 * WebKit before 16.4: the one engine still met that sends no fetch metadata (`sec-fetch-dest`),
 * so its page load is read from its Accept header instead and old iPhones still count (8 of
 * PostHog's 3,126 sessions in the 30 days to 13 Dec 2026). On an iPhone or iPad every browser is
 * WebKit, whatever it calls itself (Chrome, Edge, Firefox, and the apps' own views: Instagram,
 * Facebook, TikTok, which name no Safari), so its iOS version decides. Elsewhere only Safari is.
 */
function isWebKitBefore164(ua: string): boolean {
  if (/\((?:iPhone|iPad|iPod);/.test(ua)) {
    const ios = / OS (\d+)_(\d+)/.exec(ua);
    return ios !== null && Number(ios[1]) * 100 + Number(ios[2]) < 1604;
  }
  if (/Chrome|CriOS|FxiOS|EdgiOS|Edg/.test(ua)) return false;
  const v = /Version\/(\d+)\.?(\d*).*Safari/.exec(ua);
  return v !== null && Number(v[1]) * 100 + Number(v[2]) < 1604;
}

/**
 * Our redirect domains, prod's `redirectDomains` in infra/lib/config.ts (the app's build can't
 * import that CommonJS package; a test holds the two lists equal). They answer every request
 * with a 308 to www and show no page, so no browser names one as its referrer: a request that
 * does is a script that followed the redirect with a Referer of its own. From 4 Dec 2026, when
 * the visit log began keeping the referrer, such fetches wrote 35 to 294 visits a day, at every
 * hour; PostHog saw none of them. Exported for unit testing.
 */
export const REDIRECT_DOMAINS: ReadonlySet<string> = new Set([
  "loveiq.org",
  "loveiq.de",
  "www.loveiq.de",
  "myloveiq.org",
  "www.myloveiq.org",
  "tryloveiq.com",
  "www.tryloveiq.com",
  "loveiqreport.com",
  "www.loveiqreport.com",
]);

function refererHost(request: NextRequest): string {
  try {
    return new URL(request.headers.get("referer") ?? "").hostname;
  } catch {
    return "";
  }
}

/**
 * True when this request is a real, countable page view for the daily
 * unique-visit metric: a browser's own load of a public page (13 Dec 2026: not a scanner's
 * fetch, a file's, or one from our redirect domains), not a bot, not
 * `/api|/admin|/jarvis|/libido-blueprint|/login|/_next`. (Next's prefetches stop before this in the proxy,
 * isNextPrefetch; `sec-purpose` is belt-and-suspenders.) Exported for unit testing.
 */
export function shouldCountVisit(request: NextRequest): boolean {
  if (request.method !== "GET") return false;
  const path = request.nextUrl.pathname;
  if (
    path.startsWith("/api") ||
    path.startsWith("/admin") ||
    // The team's Jarvis sign-in page, not a visitor.
    path.startsWith("/jarvis") ||
    // The Libido Blueprint is on the company's site and counts its own visits and starts
    // (libido_blueprint_step): not a LoveIQ visit, and no visit cookie there.
    path.startsWith("/libido-blueprint") ||
    path.startsWith("/_next") ||
    path === "/login" ||
    // Pay to start's email link: a route that answers with a redirect and renders no page,
    // so no visit row is written for it (the layout writes them), yet counting it would set
    // the day's visit cookie and the page it leads to would not count either.
    path === PAY_TO_START_CONTINUE_PATH ||
    // A file, not a page: no page's path holds a dot, but a scanner's probes do (/.env,
    // /wp-login.php) and so do our own files (/sitemap.xml). A scanner keeps no cookie, so each
    // of its fetches was a visit.
    path.includes(".")
  ) {
    return false;
  }
  if (request.headers.get("sec-purpose")?.includes("prefetch")) return false;
  const ua = request.headers.get("user-agent") || "";
  const dest = request.headers.get("sec-fetch-dest");
  // A browser names its own page load (sec-fetch-dest: document); only WebKit before 16.4
  // can't, so its Accept header stands in. A script that merely asks for HTML is no visitor.
  const isDocument =
    dest === "document" ||
    (dest === null &&
      isWebKitBefore164(ua) &&
      (request.headers.get("accept") || "").includes("text/html"));
  if (!isDocument) return false;
  // Our own site checks are not visitors (shared/http/probe-cookie.ts): they open the
  // landing page and the survey on several devices a day, and every open wrote a visit.
  if (isProbeRequest(request.headers.get("cookie"))) return false;
  if (REDIRECT_DOMAINS.has(refererHost(request))) return false;
  return !LANDING_BOT_UA_REGEX.test(ua);
}

/**
 * True when a person arrives from outside our site: a visit we would count that no page of ours
 * led to. The referrer is asked first: iPhone Safari marks a reload `none`, like a typed address,
 * and WebKit before 16.4 sends no `sec-fetch-site` at all. Only an arrival is dealt a version of the
 * landing test or sent past the page, so our logo and "Return to site" always reach it and nobody
 * goes round in a circle. Their address says so itself (SKIPPED_WAY_BACK): loaded again it can look
 * like an arrival, as Firefox's reload repeats the site that first led here and Safari's Back names
 * none.
 */
function isArrival(request: NextRequest): boolean {
  if (!shouldCountVisit(request)) return false;
  if (refererHost(request) === publicUrl(request).hostname) return false;
  if (request.nextUrl.searchParams.get("lp") === "skipped") return false;
  const site = request.headers.get("sec-fetch-site");
  return site !== "same-origin" && site !== "same-site";
}

// Visitor id cookie for top-of-funnel attribution. Stable per-browser UUID
// (1yr) minted server-side so it survives JS being disabled / blocked. The
// companion `liq_vday` cookie is client-owned (set by VisitorPinger after
// the daily ping fires) — middleware must NOT touch it, otherwise the
// "first request of the day" signal disappears before the client can read it.
// SameSite=Lax so cross-site nav from ads/social keeps the cookie.
//
// T-02: minted ONLY after the user has accepted analytics consent via the
// cookie banner. Pre-consent visits do not set the cookie; the user gets
// `__liq_vid` starting with their first request AFTER clicking Accept. Reads the
// answer with the same parser as `hasConsent("analytics")` in
// features/analytics/client.ts (shared/consent/consent.ts).
const VISITOR_ID_COOKIE = isProduction ? "__Host-liq_vid" : "__liq_vid";
const VISITOR_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// ONLY `analytics:yes` authorises a tracking cookie, and on the company's site only one of our banners'.
function hasAnalyticsConsent(request: NextRequest): boolean {
  const read = onCompanySite(request.headers.get("host")) ? readCompanyConsent : readConsent;
  const value = request.cookies.get(CONSENT_COOKIE)?.value ?? "";
  return read(`${CONSENT_COOKIE}=${value}`).categories.analytics;
}

function generateCsrfToken(): string {
  const array = new Uint8Array(CSRF_TOKEN_LENGTH);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Cache staging password hash at module level to avoid recomputing on every request
let stagingPasswordHash: string | null = null;
let stagingPasswordSource: string | null = null;

/**
 * Static media under `public/`, which the staging gate must let through.
 *
 * Next's image optimizer fetches the SOURCE file over HTTP before resizing it.
 * That internal request carries no staging cookie, so a gated path answers it
 * with a 307 to /login and the optimizer reports `received null` — every
 * `/_next/image` URL for it then 400s. `/images/` was already exempt; nothing
 * else under `public/` was, so `/testimonials/`, `/academic/`, `/privacy/`,
 * `/about/` and `/report-previews/` (the blurred locked-chapter images on the
 * report) all 400'd.
 *
 * SCOPE: this bit LOCALLY BUILT servers only — `npm run build && npm start`
 * with STAGING_PASSWORD set, which is the normal local setup. Measured
 * 2026-09-14: staging.loveiq.org and production served the same URLs 200 both
 * before and after, because Vercel optimizes images at the edge and its source
 * fetch never passes through this middleware. So this fixes local builds and
 * the report QA sweep (56 of its 85 failures), not anything a visitor saw.
 *
 * Matched by extension rather than by folder so a new asset directory does not
 * silently reintroduce it. Deliberately NOT matched: `.js`, `.html`, `.json`,
 * `.md` — `public/clarity-init.js` and friends stay behind the gate.
 */
const STATIC_MEDIA_RE = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|mp4|webm|woff2?)$/i;

async function getStagingPasswordHash(password: string): Promise<string> {
  if (stagingPasswordHash && stagingPasswordSource === password) {
    return stagingPasswordHash;
  }
  stagingPasswordHash = await sha256(password);
  stagingPasswordSource = password;
  return stagingPasswordHash;
}

/**
 * The trailing-slash 308 that Next used to do for us.
 *
 * Next's own version of it is switched off in next.config.js, because Next applied that
 * redirect BEFORE any rewrite — `beforeFiles` included — and the proxy forwards endpoints
 * that legitimately end in a slash (`/i/v0/e/`, `/e/`, `/s/`). With the automatic redirect
 * on, every capture POST got a 308 rather than reaching PostHog.
 *
 * Doing it here instead restores the exact previous behaviour for pages, because this
 * middleware does not run on the proxy path at all (see `config.matcher`). `/about/` still
 * 308s to `/about`; the sitemap, the canonical tags and every existing inbound link keep
 * working, and search engines are not handed a second URL for every page.
 *
 * Root is excluded: "/" is entirely a trailing slash, and stripping it yields "".
 */
export function stripTrailingSlash(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  if (pathname === "/" || !pathname.endsWith("/")) return null;
  // A PLAIN `URL` from publicUrl (the visitor's address, behind AWS too), not `request.nextUrl.clone()`.
  //
  // `nextUrl` is a NextURL, which re-applies Next's own trailing-slash normalisation when
  // `pathname` is assigned — so the slash came straight back and the response redirected
  // /about/ to /about/. Verified on a preview deployment: five hops and still 308, an
  // infinite loop on every page with a trailing slash, and browsers cache a 308.
  // A plain URL stores exactly what it is given.
  const url = publicUrl(request);
  url.pathname = url.pathname.replace(/\/+$/, "");
  return NextResponse.redirect(url, 308);
}

/**
 * The redirect for a short link's code, or null for a code nobody created (the 404 page, as
 * for any unknown path). A click is counted only for a person: a link preview (TikTok's,
 * Instagram's, iMessage's), a prefetch and our own probes follow it uncounted, as does a HEAD.
 * A counted click is also recorded with its time, marked as the team's from a teammate's
 * browser. When the database cannot answer, the visitor still reaches the landing page, untagged.
 *
 * ponytail: every path of seven characters with a digit costs one indexed lookup, unthrottled,
 * like the visit write any page costs; add a fail-open checkRateLimit here if scanners show up.
 */
async function answerShortLink(request: NextRequest, code: string): Promise<NextResponse | null> {
  const count =
    request.method === "GET" &&
    // A browser's own prefetch (Chrome's speculation, the address bar) is not a click either.
    !request.headers.get("sec-purpose")?.includes("prefetch") &&
    !LANDING_BOT_UA_REGEX.test(request.headers.get("user-agent") || "") &&
    !isProbeRequest(request.headers.get("cookie"));
  let target: URL;
  try {
    const link = await followShortLink(
      code,
      count,
      count && isTeamBrowser(request.headers.get("cookie"))
    );
    if (!link) return null;
    target = shortLinkTarget(link, code, publicUrl(request).href, request.nextUrl.searchParams);
  } catch (err) {
    logger.warn({ err, code }, "short link: lookup failed, sent to the landing page untagged");
    target = new URL(`/${request.nextUrl.search}`, publicUrl(request));
  }
  return NextResponse.redirect(target, {
    status: 307,
    headers: { "Cache-Control": "private, no-store" },
  });
}

/**
 * What an email's link says about its reader moves into an httpOnly cookie that only its own page
 * receives, and the page opens again without it, before the page or any analytics tag reads the
 * address: the signed token in `?t=` of Mira's links (features/mira/email-link.ts), capped (a token
 * is about 80 characters), and the answer in `?r=` of the Libido Blueprint's last email
 * (features/libido-blueprint/logic/heldBack.ts), if it is one of ours.
 */
function moveLinkSecret(request: NextRequest): NextResponse | null {
  const path = request.nextUrl.pathname;
  const answer = isHeldBackPath(path);
  if (!answer && !LINK_PAGES.includes(path)) return null;
  const param = answer ? "r" : "t";
  const value = request.nextUrl.searchParams.get(param);
  if (value === null) return null;
  const url = publicUrl(request);
  url.searchParams.delete(param);
  const response = NextResponse.redirect(url, {
    status: 307,
    headers: { "Cache-Control": "private, no-store" },
  });
  if (!answer || isUnlockReason(value)) {
    response.cookies.set(answer ? HELD_BACK_COOKIE : LINK_COOKIE, value.slice(0, 200), {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path,
      maxAge: LINK_COOKIE_MAX_AGE,
    });
  }
  return response;
}

/**
 * No page may use the location, camera, payment or microphone, except that Mira's pages may use
 * the microphone themselves: talking to Mira (features/mira/ui/voice) runs on the browser's own
 * speech recognition, which the policy would otherwise refuse. All of Mira's pages, because a
 * move between them inside the app keeps the policy of the page first opened; never a frame.
 */
export function permissionsPolicy(path: string): string {
  const mic = path === "/mira" || path.startsWith("/mira/") ? "(self)" : "()";
  return `geolocation=(), microphone=${mic}, camera=(), autoplay=(self), payment=()`;
}

/**
 * Headers only this proxy sets (a genuine new visit or survey, the signed-in admin). A client's
 * own copies are dropped before the app sees a request: the root layout writes visit rows from
 * the visit headers.
 */
const INTERNAL_HEADERS = [
  "x-liq-new-visit",
  "x-liq-new-visit-utm",
  "x-liq-new-visit-offer",
  "x-liq-new-visit-ref",
  "x-liq-new-visit-medium",
  "x-liq-new-visit-campaign",
  "x-liq-new-survey",
  "x-admin-email",
] as const;

function withoutInternalHeaders(headers: Headers): Headers {
  const clean = new Headers(headers);
  for (const name of INTERNAL_HEADERS) clean.delete(name);
  return clean;
}

/** The admin's pages and API, behind the admin gate below. */
function isAdminPath(path: string): boolean {
  return path.startsWith("/admin") || path.startsWith("/api/admin");
}

/**
 * An AI robot's fetch of a page (shared/http/ai-robot.ts), counted per page and day once the
 * response is on its way: which pages the AI tools read, and how often. A bot is never a visit
 * (BOT_UA_REGEX), so this count is the only trace one leaves in our data. GETs only, and never
 * the API or the dashboard.
 */
function countAiRobotFetch(request: NextRequest): void {
  if (request.method !== "GET") return;
  const path = request.nextUrl.pathname;
  if (path.startsWith("/api") || path.startsWith("/_next") || isAdminPath(path)) return;
  const robot = aiRobotOf(request.headers.get("user-agent"));
  if (!robot) return;
  after(() => recordAiRobotFetch(robot, aiRobotPath(path)));
}

/** Next's router prefetch, by the two headers the matcher's `missing` used to name. */
function isNextPrefetch(request: NextRequest): boolean {
  return (
    request.headers.has("next-router-prefetch") || request.headers.get("purpose") === "prefetch"
  );
}

export async function proxy(request: NextRequest) {
  // Restore Next's trailing-slash redirect, which next.config.js disables for the
  // PostHog proxy's sake. Must run first: everything below assumes a normalised path.
  const trailingSlashRedirect = stripTrailingSlash(request);
  if (trailingSlashRedirect) return trailingSlashRedirect;

  // Scheduled crons run on exactly one hosting platform while Vercel and AWS both serve
  // (shared/http/cron-platform.ts). 200, not an error, so the scheduler doesn't retry.
  if (
    request.nextUrl.pathname.startsWith("/api/cron/") &&
    !(await cronsAllowedHere(request.nextUrl.pathname))
  ) {
    return NextResponse.json(
      { skipped: true, reason: "cron-platform-inactive" },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Staging gate: when STAGING_PASSWORD is set, require a valid session cookie
  const STAGING_PASSWORD = process.env.STAGING_PASSWORD;
  if (STAGING_PASSWORD) {
    const path = request.nextUrl.pathname;
    const isPublic =
      path === "/login" ||
      path === "/api/health" ||
      // Commit sha and deploy env only, the same as production serves publicly. The AWS
      // deploy (deploy.sh, deploy.yml) reads it to prove which build answers.
      path === "/api/build-info" ||
      path === "/api/stripe/webhook" ||
      // SNS posts Amazon SES's email events here, signed (shared/emails/sns.ts), never cookied.
      path === "/api/ses/webhook" ||
      // Meta posts WhatsApp messages to Mira here, signed (features/mira/server/whatsapp-api.ts).
      path === "/api/mira/whatsapp/webhook" ||
      // Slack posts events here signed, not cookied, so it can never satisfy the
      // staging gate — same reason the two webhooks above are exempt. Without
      // this the staging deployment answers Slack with a redirect to /login and
      // the brain silently never replies.
      path === "/api/slack/events" ||
      // The MCP endpoint authenticates with a bearer token and is called by
      // Claude, not a browser, so it has no staging session cookie and never
      // could. Same reason as the webhooks above.
      path === "/api/mcp" ||
      path.startsWith("/api/cron/") ||
      path.startsWith("/api/staging-") ||
      path.startsWith("/admin") ||
      path.startsWith("/_next/") ||
      path.startsWith("/images/") ||
      path.startsWith("/emails/") ||
      STATIC_MEDIA_RE.test(path) ||
      path === "/favicon.ico" ||
      path === "/favicon.svg" ||
      path === "/apple-touch-icon.png";

    if (!isPublic) {
      const session = request.cookies.get("staging_session")?.value;
      const expected = await getStagingPasswordHash(STAGING_PASSWORD);
      if (session !== expected) {
        const loginUrl = new URL("/login", publicUrl(request));
        const nextPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
        if (nextPath.startsWith("/") && !nextPath.startsWith("//")) {
          loginUrl.searchParams.set("next", nextPath);
        }
        return NextResponse.redirect(loginUrl);
      }
    }
  }

  countAiRobotFetch(request);

  // Next's own router prefetch is gated above and gets nothing else here: no CSP, no cookie, no
  // visit counted. The matcher used to leave prefetches out (`missing`), which skipped the
  // staging gate too: any request could add the header and read a gated page (23 Nov 2026).
  // An admin path runs the whole proxy, its admin gate included, and a client's own copies of
  // the headers only this proxy sets never reach the app (review of #803, 28 Nov 2026).
  if (isNextPrefetch(request) && !isAdminPath(request.nextUrl.pathname)) {
    return NextResponse.next({ request: { headers: withoutInternalHeaders(request.headers) } });
  }

  // A short link (features/short-links) is answered here, before anything below, so its own
  // request is never counted as a visit: the tagged landing page it redirects to is.
  const shortCode =
    request.method === "GET" || request.method === "HEAD"
      ? shortCodeOf(request.nextUrl.pathname)
      : null;
  if (shortCode) {
    const shortLink = await answerShortLink(request, shortCode);
    if (shortLink) return shortLink;
  }

  const cleanLink = moveLinkSecret(request);
  if (cleanLink) return cleanLink;
  // A retired pay-to-start page (PAY_TO_START_OFFER_PAGES), answered before the visit is counted
  // too: the survey it sends to is the visit, with the ad's tags it came with. Temporary and never
  // stored, because the switch can come back.
  if (
    PAY_TO_START_OFFER_PAGES.includes(request.nextUrl.pathname) &&
    !request.nextUrl.searchParams.has("continue") &&
    !(await isFeatureEnabled("pay_to_start_checkout"))
  ) {
    const survey = publicUrl(request);
    survey.pathname = "/survey";
    return NextResponse.redirect(survey, {
      status: 307,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  // Generate a random nonce for CSP
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");

  const isDev = !isProduction;
  const googleFontStyleSources = "https://fonts.googleapis.com";
  const googleFontSources = "https://fonts.gstatic.com";
  const stripeScriptSources = "https://js.stripe.com https://*.js.stripe.com";
  const stripeImageSources = "https://*.stripe.com";
  const stripeConnectSources =
    "https://api.stripe.com https://m.stripe.com https://m.stripe.network https://r.stripe.com";
  const stripeFrameSources =
    "https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://checkout.stripe.com";
  // Widen CSP to the configured PostHog host plus its registrable domain (the
  // SDK pulls the recorder/assets from sibling subdomains). Parsing is guarded
  // because this runs in middleware on every request: an unparseable
  // NEXT_PUBLIC_POSTHOG_HOST would otherwise throw and 500 the entire site
  // rather than merely dropping analytics.
  /*
   * Supabase origins for connect-src, including the wss:// scheme.
   *
   * The admin panel's PagePresence widget opens a Supabase Realtime WebSocket.
   * connect-src never listed supabase.co, so that socket has always been refused
   * — silently in Chromium, but Safari THROWS a SecurityError straight out of the
   * WebSocket constructor. That throw escapes PagePresence's useEffect into the
   * app error boundary, which is why every admin page except /admin/login (which
   * returns before PagePresence mounts) rendered and was then replaced by
   * "Something went wrong".
   *
   * Parsed defensively: this runs in middleware on every request, so a malformed
   * NEXT_PUBLIC_SUPABASE_URL must degrade to "no entry" rather than 500 the site.
   */
  const supabaseCspSources = (() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url) return "";
    try {
      const { origin, hostname } = new URL(url);
      return `${origin} wss://${hostname}`;
    } catch {
      return "";
    }
  })();

  /**
   * Still emitted, though the browser no longer talks to PostHog directly.
   *
   * Since the /relay proxy every analytics request is same-origin and covered by 'self',
   * so these entries grant nothing that is currently used. They are kept deliberately
   * rather than tidied away: posthog-js reaches for an absolute host in paths this proxy
   * has not been exercised on — a toolbar load, a replay upload retry — and a CSP refusal
   * is invisible outside the browser console. Removing them is a separate change that
   * needs its own evidence, not a side effect of adding the proxy.
   */
  const posthogCspSources = (() => {
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    if (!host) return "";
    try {
      const { hostname } = new URL(host);
      return `${host} https://*.${hostname.split(".").slice(-2).join(".")}`;
    } catch {
      return "";
    }
  })();

  // Build CSP header
  // Production: 'self' + 'unsafe-inline' + explicit external domain allowlist.
  //   Nonce-based CSP was tried but abandoned: Next.js App Router generates inline bootstrap
  //   scripts (webpack loader, RSC streaming) that don't receive the nonce. WebKit/Safari
  //   strictly enforces that ALL inline scripts need the nonce when nonce-* is in the policy,
  //   which blocked React hydration entirely. Chrome/Firefox are more lenient. Since this site
  //   has no user-generated content, 'unsafe-inline' is an acceptable tradeoff.
  // Development: permissive for HMR/webpack
  const cspHeader = [
    "default-src 'self'",
    isDev
      ? `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${posthogCspSources}`
      : `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.googletagmanager.com https://www.google-analytics.com https://googleads.g.doubleclick.net https://www.googleadservices.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://connect.facebook.net https://analytics.tiktok.com https://www.clarity.ms https://*.clarity.ms https://widget.trustpilot.com ${posthogCspSources} ${stripeScriptSources}`,
    `style-src 'self' 'unsafe-inline' ${googleFontStyleSources}`, // Tailwind requires unsafe-inline for styles
    "worker-src 'self' blob:",
    `font-src 'self' data: ${googleFontSources}`,
    // The Ads hosts are here as well as in connect-src: Safari sends the conversion pings
    // to ad.doubleclick.net and pagead2.googlesyndication.com as images, and img-src alone
    // refused them (measured on production in WebKit, 2026-10-06), so Safari buyers'
    // conversions never reached Google Ads.
    `img-src 'self' data: blob: https://images.unsplash.com https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://googleads.g.doubleclick.net https://stats.g.doubleclick.net https://ad.doubleclick.net https://pagead2.googlesyndication.com https://www.googleadservices.com https://www.google.com ${GOOGLE_COUNTRY_DOMAINS} https://flagcdn.com https://www.facebook.com https://*.clarity.ms https://c.bing.com https://*.trustpilot.com https://*.trustpilotcdn.net ${stripeImageSources}`,
    "media-src 'self' blob:", // Mira's natural voice plays its audio from a blob
    // GA4 does not post only to www.google-analytics.com: it uses region-scoped
    // hosts (region1.google-analytics.com, analytics.google.com) and Google Ads
    // conversions post to stats./ad.doubleclick.net and
    // pagead2.googlesyndication.com. None of those were allowlisted, so every
    // such /collect was refused and GA4 + Ads numbers were silently lossy while
    // the browser console filled with CSP errors. Known remaining gap: the Ads
    // remarketing pixels on Google country domains
    // (www.google.<cc>/ads/ga-audiences, /pagead/1p-user-list) still fail —
    // CSP host-source cannot wildcard a TLD and enumerating ~190 ccTLDs is worse
    // than losing audience pixels. Conversion measurement is unaffected by that.
    `connect-src 'self'${isDev ? " ws://localhost:* http://localhost:*" : ""} https://huggingface.co https://*.hf.co https://www.google-analytics.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com https://googleads.g.doubleclick.net https://stats.g.doubleclick.net https://ad.doubleclick.net https://pagead2.googlesyndication.com https://www.googleadservices.com https://www.google.com https://images.unsplash.com https://www.google.com/recaptcha/ https://www.facebook.com https://analytics.tiktok.com https://*.clarity.ms https://c.bing.com https://widget.trustpilot.com ${posthogCspSources} ${supabaseCspSources} ${stripeConnectSources}`,
    `frame-src 'self' https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://widget.trustpilot.com ${stripeFrameSources}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    isDev || request.nextUrl.hostname === "localhost" || request.nextUrl.hostname === "127.0.0.1"
      ? ""
      : "upgrade-insecure-requests", // Skip in dev and on localhost (Playwright WebKit on Linux doesn't implement the localhost exemption)
    // R-11: CSP violation reporting. Browsers POST a JSON report to this
    // endpoint when a directive blocks content. `report-uri` is the
    // legacy directive (still widely supported); `report-to` is the
    // Reporting API replacement. We send both so old + new browsers
    // both report. The report-to group "csp" is declared in the
    // Report-To header set below.
    isDev ? "" : "report-uri /api/csp-report",
    isDev ? "" : "report-to csp",
  ]
    .filter(Boolean)
    .join("; ");

  // Clone the request headers and set CSP nonce for use in components
  // Strip any inbound copies of our internal headers so a client can't spoof them (they are set
  // below only for a genuine new daily visit, or a signed-in admin). Without this,
  // `x-liq-new-visit` + `x-liq-new-visit-utm` echoed by a client would reach the root layout and
  // inject fake visitor rows / channel labels into funnel_event.
  const requestHeaders = withoutInternalHeaders(request.headers);
  requestHeaders.set("x-nonce", nonce);

  // R-22: mint a request correlation id per request. Honor an inbound
  // x-request-id from the client/edge if present (helps trace across
  // Vercel logs + CDN logs); otherwise mint a UUID. Propagated to API
  // routes via the cloned request headers and echoed on the response so
  // a user can quote it in a support ticket.
  const inboundRequestId = request.headers.get("x-request-id");
  const requestId =
    inboundRequestId && /^[a-zA-Z0-9_-]{1,128}$/.test(inboundRequestId)
      ? inboundRequestId
      : crypto.randomUUID();
  requestHeaders.set("x-request-id", requestId);

  // White-landing A/B: compute the arm for the landing route and hand it to the
  // server render via a request header. Reading it here (not from cookies() in
  // the page) guarantees the FIRST visit renders the assigned arm — on the
  // request that mints the cookie, cookies() wouldn't see it yet.
  const isLandingRoute = request.nextUrl.pathname === "/";
  const landingVariant = isLandingRoute ? await resolveLandingVariant(request) : null;
  if (landingVariant) {
    requestHeaders.set(LANDING_VARIANT_HEADER, landingVariant);
  }

  // Consent-independent daily unique-visit count (the Visitor→Survey-start CVR
  // denominator). Aggregate only — the dedup cookie holds just a date and the
  // funnel_event row gets a throwaway random id, so there is no profiling. The
  // row itself is written by the root layout via after() when this header is
  // present (keeps the DB write in Node app code, not the edge middleware).
  const visitDay = reportingDay();
  // Sent here past the landing page, which counted the visit. A browser that keeps no cookies (a
  // machine, mostly) shows neither that nor its version, so its survey page would count again, as a
  // visit no version owns. One that keeps them counts here by its cookies, as always.
  const countedOnLanding =
    request.nextUrl.pathname === "/survey" &&
    request.nextUrl.searchParams.get("lp") === "skipped" &&
    !request.cookies.get(LANDING_VARIANT_COOKIE);
  const isNewDailyVisit =
    shouldCountVisit(request) &&
    !countedOnLanding &&
    request.cookies.get(VISIT_DAY_COOKIE)?.value !== visitDay;
  if (isNewDailyVisit) {
    // Tag the visit with the landing arm. On "/" the arm is freshly resolved;
    // elsewhere read the sticky __liq_lv cookie.
    //
    // An unresolvable arm is recorded as "unknown", NOT as "white". It used to
    // default to white, which quietly credited one arm with every visit it could
    // not attribute: the arm is only resolved on "/", but a visit is counted on
    // any public page, so every first-time entry via /survey, /glossary/*, an
    // invite link or an email deep-link — plus every cookieless and incognito
    // client — inflated white's denominator. That is the denominator of the
    // landing→survey-start comparison, so the bias landed straight on the
    // headline number.
    const cookieVariant = request.cookies.get(LANDING_VARIANT_COOKIE)?.value;
    const visitVariant = isPayToStartPage(request.nextUrl.pathname)
      ? PAY_TO_START_JOURNEY
      : (landingVariant ?? (isLandingVariant(cookieVariant) ? cookieVariant : "unknown"));
    requestHeaders.set("x-liq-new-visit", visitVariant);
    if (visitVariant === PAY_TO_START_JOURNEY) {
      requestHeaders.set(
        "x-liq-new-visit-offer",
        payToStartOfferOf(request.nextUrl.pathname, request.nextUrl.searchParams.get("offer"))
      );
    }
    // Last-touch acquisition source for THIS visit. sanitizeUtmSource strips to
    // a safe charset + length-caps + lowercases at the trust boundary (the raw
    // query param is attacker-controllable) using the SAME normalizer as the
    // survey-start writer, so channel labels share one format. NB: the two
    // writers read different inputs (this = live-URL last-touch; survey-start =
    // first-touch localStorage), so per-channel start-rate is DIRECTIONAL, not an
    // exact numerator/denominator match. NULL for direct/untagged visits.
    // Google Ads auto-tagging lands with a click id (gclid / gbraid / wbraid) and
    // no utm_source, so attribute those visits to google instead of leaving them
    // untagged (Direct). Mirrors the client-side capture in shared/url/utm.ts.
    const hasGoogleClickId = ["gclid", "gbraid", "wbraid"].some((k) =>
      request.nextUrl.searchParams.has(k)
    );
    const utmSource =
      sanitizeUtmSource(request.nextUrl.searchParams.get("utm_source")) ??
      (hasGoogleClickId ? "google" : undefined);
    if (utmSource) requestHeaders.set("x-liq-new-visit-utm", utmSource);
    // Where the visit came from, by the survey tracker's rule (hostOfReferrer): the referring
    // site's host, so an untagged visit from an AI assistant, a search engine or a social site
    // can be told from Direct; and the link's medium and campaign, cleaned like its source.
    // Each is NULL on the row when absent (recordVisit.ts cleans them again where it writes).
    const referrerHost = hostOfReferrer(
      request.headers.get("referer"),
      publicUrl(request).hostname
    );
    if (referrerHost) requestHeaders.set("x-liq-new-visit-ref", referrerHost);
    const utmMedium = sanitizeUtmSource(request.nextUrl.searchParams.get("utm_medium"));
    if (utmMedium) requestHeaders.set("x-liq-new-visit-medium", utmMedium);
    const utmCampaign = sanitizeUtmSource(request.nextUrl.searchParams.get("utm_campaign"));
    if (utmCampaign) requestHeaders.set("x-liq-new-visit-campaign", utmCampaign);
  }

  /**
   * First survey-page view per browser per day — the consent-independent
   * sibling of the visit count above. Written by the survey page via after(),
   * so the DB write stays in Node app code rather than edge middleware.
   */
  const isNewSurveyView =
    shouldCountSurveyView(request) &&
    !countedOnLanding &&
    request.cookies.get(SURVEY_DAY_COOKIE)?.value !== visitDay;
  if (isNewSurveyView) {
    // Same arm resolution as the visit above: an unresolvable arm is "unknown",
    // never "white". /survey is exactly the entry path that used to inflate
    // white's denominator by defaulting.
    // A browser holding a pay-to-start entitlement opens the survey it paid for.
    const surveyCookieVariant = request.cookies.get(LANDING_VARIANT_COOKIE)?.value;
    requestHeaders.set(
      "x-liq-new-survey",
      readPrepaidToken(request.headers.get("cookie"))
        ? PAY_TO_START_JOURNEY
        : (landingVariant ??
            (isLandingVariant(surveyCookieVariant) ? surveyCookieVariant : "unknown"))
    );
  }

  // Create response with security headers
  let response: NextResponse;
  if (
    skipsLandingPage(landingVariant) &&
    (isArrival(request) || request.nextUrl.searchParams.get("variant") === landingVariant)
  ) {
    // The versions that skip the landing page go to the survey, with the address's tags (which of
    // the two it is, the survey reads off the cookie). A redirect, because the survey, its tracking
    // and its way back all go by that address; temporary and never stored, because the test ends.
    // The cookies below go out with it.
    const survey = publicUrl(request);
    survey.pathname = "/survey";
    survey.searchParams.set("lp", "skipped");
    response = NextResponse.redirect(survey, {
      status: 307,
      headers: { "Cache-Control": "private, no-store" },
    });
    // No page renders here, so no layout writes the visit (app/layout.tsx): this does.
    const newVisit = flaggedVisit(requestHeaders);
    if (newVisit) after(() => recordUniqueVisit(...newVisit));
  } else {
    response = NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });
  }
  response.headers.set("x-request-id", requestId);

  // Admin gate: verify Supabase Auth session for /admin pages AND /api/admin
  // JSON routes. Both must be covered: the `isApiAdmin` 401 branch below and
  // the idle-timeout only fire for paths that ENTER this block, and the admin
  // SPA polls /api/admin/* far more often than it navigates pages — gating
  // only "/admin" would (a) leave the 401 re-auth path dead and (b) let an
  // actively-working-but-not-navigating admin's idle timer go stale. The
  // per-route verifyAdminSession() stays as belt-and-suspenders.
  const adminPath = request.nextUrl.pathname;
  if (adminPath.startsWith("/admin") || adminPath.startsWith("/api/admin")) {
    const isAdminPublic =
      adminPath === "/admin/login" ||
      adminPath === "/api/admin/login" ||
      adminPath === "/api/admin/logout" ||
      // Public-by-design: the digest-image edge route is fetched by Slack's
      // anonymous image proxy (it cannot send cookies/headers). It
      // self-authorizes via an HMAC signature in the URL (verifyImagePayload →
      // 403 on a bad signature), reads no DB and exposes no admin data, so it
      // MUST bypass the admin session gate — otherwise Slack gets a 401 and the
      // funnel-digest charts render as broken images.
      adminPath.startsWith("/api/admin/digest-image/") ||
      adminPath.startsWith("/admin/auth/"); // callback route

    if (!isAdminPublic) {
      const supabase = createSupabaseMiddleware(request, response);
      const {
        data: { user },
      } = await supabase.auth.getUser();

      // For /api/admin/* JSON callers we return 401 so the admin React
      // app can detect re-auth-required and route the user. For page
      // requests we redirect to /admin/login.
      const isApiAdmin = adminPath.startsWith("/api/admin/");

      // The page asked for travels through the sign-in as `next`, so a link to a view still
      // opens that view afterwards. Only a same-site /admin/ path (safeAdminNext), never a
      // way off the site; anything else signs in to the dashboard as before.
      const signIn = (error?: string) => {
        const url = new URL("/admin/login", publicUrl(request));
        if (error) url.searchParams.set("error", error);
        const next = safeAdminNext(`${request.nextUrl.pathname}${request.nextUrl.search}`);
        if (next) url.searchParams.set("next", next);
        return url;
      };

      // The admin opens only for the team account (Eman, 22 Nov 2026: "only login with password").
      // A session made anywhere else on the site (a Jarvis code, a teammate's own account) shares
      // this cookie but is not an admin sign-in.
      if (!user || user.email?.toLowerCase() !== ADMIN_TEAM_EMAIL) {
        if (isApiAdmin) {
          return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
        }
        return NextResponse.redirect(signIn());
      }

      // R-13: 30-min idle timeout on admin sessions. Refresh activity on
      // every authorised admin request; refuse if the prior activity is
      // too stale. Stops a walked-away laptop from leaving the admin
      // panel open for the full Supabase session lifetime (~1h-7d).
      const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
      const lastActivityRaw = request.cookies.get("__admin_activity")?.value;
      const lastActivity = lastActivityRaw ? parseInt(lastActivityRaw, 10) : NaN;
      const now = Date.now();
      if (!Number.isFinite(lastActivity) || now - lastActivity > ADMIN_IDLE_TIMEOUT_MS) {
        // Idle — force re-auth. JSON 401 for API callers, redirect for pages. NO stamp is idle
        // too: every sign-in writes one, and it lives 7 days while the session cookie lasts 400
        // and refreshes, so a stampless session idled past a week (until 22 Nov 2026 it was let
        // in). The stale stamp is KEPT for the same reason: deleting it, as this did, made the
        // next request stampless and a reload walked straight back in. Only a sign-in writes a
        // fresh one.
        if (isApiAdmin) {
          return NextResponse.json(
            { error: "Session idle — please re-authenticate." },
            { status: 401 }
          );
        }
        return NextResponse.redirect(signIn("idle_timeout"));
      }
      // Bump activity. SameSite=lax + secure in prod. httpOnly because the
      // client never reads it and the proxy and the sign-in are its only writers.
      // A missing stamp is refused above, so its 7-day maxAge only bounds how
      // long a browser keeps it.
      response.cookies.set("__admin_activity", String(now), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 7 * 24 * 60 * 60, // 7d — must exceed the Supabase session, not the idle window
      });

      // Pass user email to API routes via header for audit logging
      requestHeaders.set("x-admin-email", user.email || "");
    }
  }

  // Set security headers on response
  response.headers.set("Content-Security-Policy", cspHeader);
  // R-11: reporting endpoint declarations for the `report-to csp` CSP
  // directive above. Two headers for two generations of the spec:
  //   - `Reporting-Endpoints` (modern Reporting API v1, Chrome 96+/current
  //     Edge) — the named-endpoint map that current browsers honor.
  //   - `Report-To` (legacy Reporting API v0) — kept for older browsers that
  //     predate `Reporting-Endpoints`. Both name the same "csp" group so the
  //     single `report-to csp` directive works regardless of vintage.
  if (!isDev) {
    response.headers.set("Reporting-Endpoints", 'csp="/api/csp-report"');
    response.headers.set(
      "Report-To",
      JSON.stringify({
        group: "csp",
        max_age: 10886400,
        endpoints: [{ url: "/api/csp-report" }],
      })
    );
  }
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", permissionsPolicy(request.nextUrl.pathname));
  // 6 months — long enough to satisfy HSTS best practice and security scanners,
  // short enough to give operational room if a cert/CDN migration is ever needed.
  // Shortening server-side is forward-safe: existing browsers retain their cached
  // longer max-age until that TTL expires.
  // R-12: max-age=2yr + includeSubDomains + preload — the trio required to
  // submit loveiq.org to hstspreload.org. Once preloaded, browsers refuse
  // plaintext connections to the apex AND every subdomain on first visit.
  // Operator step: submit https://hstspreload.org/?domain=loveiq.org once
  // this header has been live in prod for a few days.
  // On the company's site only what its own pages ask for: the rest would bind every address under
  // appliedpsychometrics.org.
  response.headers.set(
    "Strict-Transport-Security",
    `max-age=63072000${onCompanySite(request.headers.get("host")) ? "" : "; includeSubDomains; preload"}`
  );
  // Cross-Origin-Opener-Policy for origin isolation
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  // T-16: Cross-Origin-Resource-Policy. `same-origin` stops external sites
  // from embedding our resources (img/script/etc.) cross-origin. Pairs
  // with COOP for Spectre-class defence-in-depth. We don't use COEP yet
  // because it requires every embedded resource (Stripe, reCAPTCHA, GTM
  // iframes) to also set CORP — a separate compatibility audit.
  //
  // Static media is the exception: `cross-origin`. Session replay (PostHog, Clarity)
  // rebuilds the page on its own origin and loads every recorded <img> from there,
  // so `same-origin` drew each wizard and report icon as a broken image in every
  // replay (Mark, 2026-10-07), while visitors, on our origin, saw them fine. Public
  // icons, fonts and videos hold nothing to protect; pages and API responses keep
  // `same-origin`. The same header broke the email logo in Outlook (2026-10-04).
  // The extension alone does not make a path public: `/api/admin/submissions/2373.png`
  // is a submission (its route parseInt()s the id), so /api and /admin never relax.
  const corpPath = request.nextUrl.pathname;
  response.headers.set(
    "Cross-Origin-Resource-Policy",
    STATIC_MEDIA_RE.test(corpPath) &&
      !corpPath.startsWith("/api/") &&
      !corpPath.startsWith("/admin")
      ? "cross-origin"
      : "same-origin"
  );

  // The company's static pages send their cookie answers here, and that site's privacy policy promises
  // that they store the answer alone. The Libido Blueprint's own pages there get both cookies below
  // with the page.
  const keepsNothing =
    request.nextUrl.pathname === "/api/consent" && onCompanySite(request.headers.get("host"));

  // Set CSRF cookie if not present
  const existingCsrf = request.cookies.get(CSRF_COOKIE_NAME);
  if (!existingCsrf && !keepsNothing) {
    const csrfToken = generateCsrfToken();
    response.cookies.set(CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false, // Must be readable by JavaScript
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24, // 24 hours
    });
  }

  // Visitor id cookie: mint if missing/malformed AND the user has accepted
  // analytics consent. The day-stamp companion is managed entirely by the
  // client (see shared/observability/VisitorPinger).
  //
  // T-02: skip the mint entirely when no consent. Pre-consent visitors get
  // no `__liq_vid` at all; the cookie appears on their first request after
  // they accept the analytics category in the cookie banner. An accepted-then-declined
  // user keeps any previously-minted `__liq_vid` until it expires naturally
  // (or they clear cookies) — we don't proactively delete it here because
  // the banner removes Google Analytics' cookies client-side (shared/consent/browser.ts).
  const existingVid = request.cookies.get(VISITOR_ID_COOKIE)?.value;
  const hasValidVid = existingVid && VISITOR_ID_REGEX.test(existingVid);
  if (!hasValidVid && !keepsNothing && hasAnalyticsConsent(request)) {
    response.cookies.set(VISITOR_ID_COOKIE, crypto.randomUUID(), {
      httpOnly: false,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365, // 1 year
    });
  }

  // Landing variant cookie, (re)minted on `/` for non-bots whenever it differs from
  // the resolved variant: a first visit, a `?variant=` override that should stick, a
  // cookie from an earlier round, or a version once its test's switch is off. FUNCTIONAL
  // cookie — stores only the variant, no PII — set regardless of analytics consent,
  // like the CSRF cookie. Bots are never given one.
  if (isLandingRoute && landingVariant) {
    const ua = request.headers.get("user-agent") || "";
    const isBot = LANDING_BOT_UA_REGEX.test(ua);
    const existing = request.cookies.get(LANDING_VARIANT_COOKIE)?.value;
    const shouldSet = !isBot && existing !== landingVariant;
    if (shouldSet) {
      response.cookies.set(LANDING_VARIANT_COOKIE, landingVariant, {
        httpOnly: false,
        secure: isProduction,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 365, // 1 year
      });
    }
  }

  // Daily dedup flag for the unique-visit metric: a date only (no identifier),
  // HttpOnly, short-lived → strictly functional, no cross-day tracking. Set when
  // this is the browser's first countable page view today (see x-liq-new-visit).
  if (isNewDailyVisit) {
    response.cookies.set(VISIT_DAY_COOKIE, visitDay, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 36, // 36h — comfortably covers a UTC-day rollover
    });
  }

  if (isNewSurveyView) {
    response.cookies.set(SURVEY_DAY_COOKIE, visitDay, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 36,
    });
  }

  // Security logging for API routes (3.4)
  // Note: This IP is for observability logging only, not for security decisions
  // (rate limiting uses getClientIp() which trusts only x-real-ip).
  if (request.nextUrl.pathname.startsWith("/api/")) {
    const ip =
      request.headers.get("x-real-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0] ||
      "unknown";
    logger.info({
      type: "api_request",
      method: request.method,
      path: request.nextUrl.pathname,
      ip,
      // R-22: log the correlation id we mint + echo as `x-request-id`, so a
      // user quoting it in a support ticket can be traced to this log line.
      // Without this the echoed header was untraceable server-side.
      requestId,
      userAgent: request.headers.get("user-agent")?.slice(0, 100) || "unknown",
    });
  }

  return response;
}

export const config = {
  matcher: [
    // Match all paths except static files and API routes that don't need CSP
    {
      // `relay` is the PostHog reverse proxy (see shared/analytics/posthog-proxy.ts).
      // Excluded for two reasons: this middleware would otherwise run on EVERY analytics
      // event and every session-replay chunk — by far the highest-volume path on the site
      // — and none of what it does (CSP headers, CSRF cookie, staging gate, security
      // logging) means anything for a request that is forwarded verbatim to PostHog.
      // The staging gate exclusion is deliberate, not incidental: a gated preview must
      // still be able to send analytics, which is how this proxy gets verified at all.
      //
      // `videos/` (the landing hero video) is skipped like `images/`: a browser fetches a
      // video in many byte-range requests, and every one would otherwise run this whole
      // middleware for a static file it has nothing to add to. The staging gate already
      // lets .mp4 through (STATIC_MEDIA_RE), so a gated preview loses nothing either.
      //
      // Next's prefetches are NOT left out here (they were, with `missing`, until 28 Nov 2026):
      // that skipped the staging gate too. The proxy gates them and stops (isNextPrefetch).
      source: "/((?!_next/static|_next/image|favicon.ico|images/|videos/|relay/).*)",
    },
  ],
};
