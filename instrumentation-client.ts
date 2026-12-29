import posthog from "posthog-js";
import { config as zodConfig } from "zod";
import {
  CONSENT_CHANGE_EVENT,
  analyticsAllowed,
  clearDeclinedCookies,
  followOtherTabs,
  recordingAllowed,
  reportReader,
  startCompanyTrackers,
  storedConsent,
  whenAnalyticsAllowed,
} from "@shared/consent/browser";
import { onCompanySite } from "@shared/env/company-site";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";
import { POSTHOG_PROXY_PATH, POSTHOG_UI_HOST } from "@shared/analytics/posthog-proxy";
import { scrollState } from "@shared/ui/body-scroll-lock";
import { isProbeRequest } from "@shared/http/probe-cookie";
import { isLandingVariant, LANDING_VARIANT_COOKIE } from "@shared/experiments/landingVariant";
import { readCookie } from "@shared/observability/cookie";

// zod 4 probes `new Function` when it builds its first object schema, to compile a faster parse.
// Our CSP has no 'unsafe-eval', so Firefox logged the probe as a blocked eval on AP's Survey and
// Coach studio (round 4, 13 Dec 2026). Jitless skips the probe and that fast path only: every
// schema accepts and rejects exactly what it did. Here, so it is set before any schema is built.
zodConfig({ jitless: true });

const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

/**
 * Which environment produced the event: "production" | "staging" | "development".
 *
 * Production is delegated to `isProductionSite()` so the two gates can never
 * disagree about what production is — that helper is also what decides whether GA4
 * / Google Ads / Clarity load at all. Only the staging-vs-laptop split is local,
 * because that helper answers one bit and this needs three values.
 */
function resolveDeployEnv(): "production" | "staging" | "development" {
  if (isProductionSite()) return "production";
  if (process.env.NODE_ENV !== "production") return "development";
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "").toLowerCase();
  if (siteUrl.includes("staging.") || siteUrl.includes(".vercel.app")) return "staging";
  return "development";
}

/**
 * The landing A/B arm, from the cookie proxy.ts sets, so it rides on every event from the
 * session's first `$pageview` on. `setLandingVariant` registers it too, but from the
 * landing page's mount effect, which runs after that first event: a first visit's landing
 * pageview carried no arm, and a returning visitor's carried an earlier round's. No valid
 * cookie, no arm, which is the rule the server's own stamps follow (stampArm.ts).
 */
function registerLandingArm(ph: {
  register: (properties: Record<string, string>) => void;
  unregister: (property: string) => void;
}): void {
  const arm = readCookie(LANDING_VARIANT_COOKIE);
  if (isLandingVariant(arm)) ph.register({ landing_variant: arm });
  else ph.unregister("landing_variant");
}

if (!projectToken || !host) {
  if (process.env.NODE_ENV !== "production") {
    const missingVariable = !projectToken
      ? "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN"
      : "NEXT_PUBLIC_POSTHOG_HOST";
    console.error(
      `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`
    );
  }
} else if (isProbeRequest(document.cookie)) {
  // One of our own probes (scripts/probes/staging-cookie.mjs), not a visitor: it stays out
  // of every PostHog count and replay. track() still runs, and posthog.capture is a no-op.
} else {
  whenAnalyticsAllowed(() => startPostHog(projectToken), recordingAllowed);
}

followOtherTabs();

// On the company's site Google Analytics and Clarity wait for the visitor's yes to cookies. On
// loveiq.org app/layout.tsx loads them with the page.
if (onCompanySite(location.hostname) && isProductionSite())
  whenAnalyticsAllowed(startCompanyTrackers);

function startPostHog(token: string): void {
  // Recorded without a yes to cookies (recordingAllowed), PostHog keeps nothing on the device.
  const keep = analyticsAllowed();
  const reader = keep ? undefined : reportReader();
  // An entry whose yes has run out would make its visitor and this report's reader one person.
  if (!keep) clearDeclinedCookies(storedConsent().categories);
  posthog.init(token, {
    /**
     * Our own origin, not PostHog's. `next.config.js` rewrites it straight through.
     *
     * Ad blockers match analytics on HOSTNAME, so a request to `eu.i.posthog.com` is
     * dropped before it leaves the browser for every visitor running one — and they are
     * invisible in the data precisely because the request never happened. A same-origin
     * path does not match those lists.
     *
     * `host` is still required above and still used, for `ui_host` — an empty
     * NEXT_PUBLIC_POSTHOG_HOST remains a misconfiguration worth shouting about, because
     * the server-side purchase send reads the same variable.
     */
    api_host: POSTHOG_PROXY_PATH,
    /**
     * Without this, posthog-js derives the app URL from `api_host` and every "view in
     * PostHog" link — in toolbar, in session replay, in the browser extension — would
     * point at loveiq.org/relay and 404.
     */
    ui_host: POSTHOG_UI_HOST,
    defaults: "2026-01-30",
    capture_exceptions: true,
    debug: process.env.NODE_ENV === "development",
    /**
     * Do not ship the surveys bundle. PostHog loads `surveys.js` (26 KiB, measured in
     * a PageSpeed run on 2026-08-28 as part of 560 KiB of unused JavaScript on the
     * landing page) whether or not the product is in use — and it is not:
     * `surveys_opt_in` and `survey_config` are both null on project 244778, and the
     * only survey this company runs is its own, at /survey. Nothing to render, so
     * nothing to download.
     *
     * Safe to flip back by deleting this line if PostHog Surveys is ever adopted.
     */
    disable_surveys: true,
    // PostHog's own defaults. Here, they win over the project's settings, because the privacy policy
    // says that typed words stay out of the Libido Blueprint's recordings (§7.4): neither a field nor
    // a request to our own server shows them.
    session_recording: {
      maskAllInputs: true,
      recordBody: false,
      // Nor what the admin's explorer looks up: its requests carry the filters (a reader's email, say)
      // and the unlock token in their address. The rest of the address stays (DPIA §8.9).
      maskCapturedNetworkRequestFn: (request) => ({
        ...request,
        name: request.name?.replace(/\/api\/admin\/.*/, (address) =>
          address.replace(/([?&](?:filters|unlock)=)[^&]*/g, "$1[masked]")
        ),
      }),
    },
    ...(onCompanySite(location.hostname) && {
      // The company's own pages start PostHog themselves, in this project, with a cookie for their one
      // address (analytics.js in its repo). The same here, so a visitor keeps one id from page to test.
      cross_subdomain_cookie: false,
      // We use none, and before_send can't stop these requests once the yes is taken back: they'd go on
      // every five minutes, with the visitor's id and email.
      advanced_disable_feature_flags: true,
      ...(!keep && {
        disable_persistence: true,
        bootstrap: { distinctID: reader, isIdentifiedID: true },
      }),
    }),
    /**
     * `deploy_env` as a super property, so it rides on every subsequent event.
     *
     * PostHog stays switched ON off production — unlike GA4 / Google Ads / Clarity,
     * which app/layout.tsx now refuses to load there — because it is the tool used
     * to debug staging and local dev, and turning it off would remove the only
     * replay and error trail those environments have. So the traffic is labelled
     * rather than excluded, and "deploy_env = production" is one filter away.
     * Measured before this: 35,671 production events against 66 from localhost:3000
     * over 30 days and nothing at all from staging — labelling, not a big cleanup.
     *
     * Registered in `loaded` rather than after `init()` on purpose. posthog-js runs
     * this callback and THEN captures the session's first `$pageview`, so doing it
     * here is what stops that first event — the one every session has — from being
     * the single event with no environment on it.
     *
     * Super properties attach to events, not to the person record: filtering
     * PERSONS by environment is not what this gives you.
     */
    loaded: (ph) => {
      ph.register({ deploy_env: resolveDeployEnv() });
      registerLandingArm(ph);
    },
    /**
     * A `$dead_swipe` says a swipe moved nothing, never why; `scrollState()` says
     * whether we had frozen the page, the reader was zoomed in, or at the end.
     * Wrapped so a failure to describe the page can never drop the event itself.
     *
     * And on the company's site nothing but the test's recording (recordTest) leaves without a yes to
     * cookies, however late it is taken back and in whichever tab.
     */
    before_send: (event) => {
      if (!recordingAllowed()) return null;
      if (event?.event === "$dead_swipe") {
        try {
          Object.assign(event.properties, scrollState());
        } catch {
          // The event without its context is still worth having.
        }
      }
      return event;
    },
  });
  if (onCompanySite(location.hostname))
    window.addEventListener(CONSENT_CHANGE_EVENT, () =>
      posthog.set_config({
        // Without a yes nothing is stored. A report's `reader` never is: someone else may have opened
        // the link.
        disable_persistence: !analyticsAllowed() || Boolean(reader),
        // Stopped, not only held back: the next recording has to begin with the whole page.
        disable_session_recording: !recordingAllowed(),
      })
    );
}
