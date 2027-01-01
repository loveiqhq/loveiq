import type { ReportLayout } from "./reportLayout";
import posthog, { type CaptureOptions } from "posthog-js";
import type { PayToStartWizard } from "@features/pay-to-start/logic/journey";
import type { OptInSheetDismissVia, OptInSheetOutcome } from "@features/survey/optInSheet";
import type { SurveySheetCloseVia, SurveySheetId } from "@features/survey/surveySheets";
import type { EchoCloseVia, MicroRewardApId } from "@features/survey/survey2/microRewards";
import type { ChoosePriceOption } from "@features/report/logic/choosePrice";
import type { PricingExperimentGroup } from "@features/pricing/logic/reportPricing";
import type {
  TourAudience,
  TourReplaySource,
  TourSkipSource,
  TourStepId,
  TourStopSummary,
  TourTrigger,
} from "@features/report/logic/guidedTour";
import { getCsrfToken } from "@shared/http/csrf-client";
import { storedConsent } from "@shared/consent/browser";
import { __resetFunnelVisitorForTests, funnelVisitorId } from "./funnelVisitor";
import { getSessionId } from "@features/survey/ui/hooks/surveySession";
import { onCompanySite } from "@shared/env/company-site";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";
import {
  LANDING_VARIANT_COOKIE,
  isLandingVariant,
  type LandingVariant,
} from "@shared/experiments/landingVariant";
import {
  EMAIL_QUESTION_ARM_KEY,
  type EmailQuestionArm,
} from "@shared/experiments/emailQuestionArm";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";
import { gaSessionId } from "@features/analytics/ga-session-id";
import { isPosthogSessionId } from "@features/analytics/posthog-session-id";

type GTag = {
  (command: "event", eventName: string, params?: Record<string, unknown>): void;
  // `set user_properties` registers a user-scoped property so every subsequent
  // GA4 event is segmentable by it in Explorations (e.g. the forced-paywall arm).
  (command: "set", target: "user_properties", params: Record<string, unknown>): void;
};
type ConsentCategory = "analytics" | "advertisement" | "functional";

const GOOGLE_ADS_TAG_ID = "AW-18068690553";
const GOOGLE_ADS_PURCHASE_LABEL = ["guQ3CPHxh5cc", "EPms6adD"].join("");
const GOOGLE_ADS_PURCHASE_SEND_TO = `${GOOGLE_ADS_TAG_ID}/${GOOGLE_ADS_PURCHASE_LABEL}`;

// GA4 web stream measurement ID (mirrors app/layout.tsx). The GA4 session cookie
// is `_ga_<id-without-G->`, so `G-QTYY69L46N` → `_ga_QTYY69L46N`.
const GA4_MEASUREMENT_ID = "G-QTYY69L46N";
const GA4_SESSION_COOKIE = `_ga_${GA4_MEASUREMENT_ID.replace(/^G-/, "")}`;

declare global {
  interface Window {
    gtag?: GTag;
    dataLayer?: Array<Record<string, unknown>>;
    /** Set by gtag.js per destination once it has initialised. */
    google_tag_manager?: Record<string, unknown>;
    __loveiqGtagBootstrapped?: boolean;
    __loveiqReportSubmissionId?: number | null;
    /** Survey white A/B arm for the current survey session. */
    __loveiqSurveyVariant?: "white" | "dark" | null;
    /** Dev-only: tracks event_types we've already warned about for missing context. */
    __loveiqPersistSkipWarned?: Set<string>;
    /**
     * Set only by a persona walk's own browser (scripts/walkers/walk.ts). A visitor's page
     * never has it, so for them `track()` is unchanged.
     */
    __loveiqEventTap?: (name: string, params: Record<string, unknown>) => void;
  }
}

const PERSISTED_EVENTS = new Set([
  // Original 8 — funnel + engagement timers
  "report_viewed",
  "paywall_view",
  "paywall_initiated",
  "price_shown",
  "begin_checkout",
  "paywall_unlocked",
  "report_engagement_1min",
  "report_engagement_5min",
  "report_engagement_10min",
  // Report-page intent + dismiss events (Phase B.1)
  "report_chapter_menu_opened",
  "paywall_dismissed",
  "scroll_paywall_dismissed",
  "lock_icon_clicked",
  "sticky_unlock_clicked",
  "report_share_opened",
  "refer_friend_opened",
  "chapter_feedback_submitted",
  // Survey + wizard funnel slot (Phase B.2)
  "wizard_slide_advanced",
  // The wizard's report map stepping through its deep dives (30.09)
  "wizard_map_step",
  "survey_confirmation_cta_clicked",
  // Invite (Phase B.4)
  "invite_modal_dismissed",
  // Checkout return (Phase B.5)
  "checkout_return_viewed",
  "checkout_retry_clicked",
  "checkout_abandoned_return",
  // UX quality signals (Phase D)
  "scroll_depth_25",
  "scroll_depth_50",
  "scroll_depth_75",
  "scroll_depth_100",
  "rage_click",
  // Forced-paywall A/B experiment (Phase E)
  "experiment_exposure",
  "scroll_paywall_shown",
  "experiment_card_flipped",
  // Locked-chapter-card paywall surface (inline price)
  "locked_card_price_shown",
  // Per-chapter reading and the wizard's Skip Intro (14.10)
  "report_chapter_stats",
  "wizard_skipped",
  // The report's guided tour: a first run's start and how it ended, and each replay
  "tour_started",
  "tour_completed",
  "tour_skipped",
  "tour_left",
  "tour_replayed",
  // The EUR 1.99 pre-unlock gate (features/report/ui/gate): seen, its two buttons, its way out,
  // and the browser's or phone's own Back on it
  "initial_gate_viewed",
  "initial_gate_cta_click",
  "initial_gate_back",
  "initial_gate_browser_back",
  // Its own amount that can't be charged, its "Are you sure?" sheet's prices and how the sheet
  // went, and a checkout it could not open
  "initial_gate_amount_invalid",
  "initial_gate_zero_sheet_price",
  "initial_gate_zero_sheet_opened",
  "initial_gate_zero_sheet_closed",
  "initial_gate_checkout_failed",
  // The paygate's exit pages (features/report/ui/gate/exit): seen, the reason, the sentence,
  // Unlock pressed, and left
  "paygate_exit_viewed",
  "paygate_exit_reason",
  "paygate_exit_note",
  "paygate_exit_cta_click",
  "paygate_exit_leave",
  // The report opened from an email's link (from=email / utm_source=email): a return
  "email_return",
  // A minute on the report with input in the last 30 s (a real read): #report-reactivations
  // waits for it
  "report_active_1min",
]);

/**
 * Set on /report page load. Lets the persistence layer attach the submission
 * id (FK target on analytics_event) without every call site repeating it.
 */
export const setReportSubmissionContext = (submissionId: number | null | undefined) => {
  if (typeof window === "undefined") return;
  window.__loveiqReportSubmissionId = submissionId ?? null;
};

/**
 * Set on the survey engine once the survey white-A/B arm is known. Every
 * persisted analytics event then auto-carries
 * `survey_variant`, so survey completion-by-arm is a single GROUP BY. Register a
 * user-scoped GA4 custom dimension `survey_variant` to surface it in GA4 reports.
 */
export const setSurveyVariant = (variant: "white" | "dark" | null) => {
  if (typeof window === "undefined") return;
  window.__loveiqSurveyVariant = variant;
  if (variant) posthog.register({ survey_variant: variant });
  if (variant && isProductionSite()) {
    gtagSend("set", "user_properties", { survey_variant: variant });
  }
};

/**
 * Writes the event to OUR OWN `analytics_event` table, and nowhere else.
 *
 * NOT CONSENT-GATED since 2026-09-18, on Marcus and Mark's call. This is a
 * first-party POST to our own server: it sets no cookie, reads nothing off the
 * device, and sends nothing to a third party, so it is not the category the
 * cookie banner governs. The banner's answer still decides GA4, Google Ads,
 * Meta and TikTok — every one of those gates is untouched, and `track()` above
 * holds the dataLayer push behind its own check, so nothing here can reach
 * Google. It is the same posture the site already takes for Microsoft Clarity
 * ("loaded on all visits", disclosed in the privacy policy) and PostHog.
 *
 * What the gate was costing: 107 of the 406 people who opened a report over 30
 * days — 26.4% — produced no durable row at all, so the funnel could not see
 * them past the server-side open. An earlier note on the queue this replaced
 * measured the same wound from the other side: 331 events reached PostHog while
 * writing ZERO rows for five weeks, which made the funnel read as though 39% of
 * readers never saw a price when 89% did.
 *
 * The pre-consent holding queue went with the gate. It existed to replay events
 * fired while the banner was still covering the page; with nothing to wait for,
 * a two-minute poll that dropped whatever the visitor never answered is strictly
 * worse than writing the row when it happens.
 */
const persistAnalyticsEvent = (
  eventType: string,
  metadata: Record<string, unknown> | undefined,
  durationMs?: number
) => {
  if (typeof window === "undefined") return;
  if (!PERSISTED_EVENTS.has(eventType)) return;

  const submissionId = window.__loveiqReportSubmissionId ?? null;
  // No submission context = nothing to persist (the timeline keys off
  // submission_id). The event still went to GA4; only durable storage is
  // skipped. In dev, emit a console.warn ONCE per event_type so missing
  // wiring is visible during QA without spamming the console (UX-signal
  // events on /landing legitimately have no context).
  if (!submissionId) {
    if (process.env.NODE_ENV === "development") {
      const warned = (window.__loveiqPersistSkipWarned ??= new Set<string>());
      if (!warned.has(eventType)) {
        warned.add(eventType);
        console.warn(
          `[analytics] Skipped persistence for "${eventType}" — no submission context. ` +
            `Call setReportSubmissionContext() before firing persisted events.`
        );
      }
    }
    return;
  }

  const csrf = getCsrfToken();
  if (!csrf) return;

  // Auto-stamp the experiment arms onto every persisted event so the whole
  // funnel is attributable without per-call wiring. The survey arm comes from a
  // window global; the white-landing variant is read straight from its cookie
  // (source of truth, readable on every page). Caller keys win over both.
  const surveyVariant = window.__loveiqSurveyVariant ?? null;
  const landingVariant = getLandingVariant();
  const mergedMetadata = {
    ...(surveyVariant ? { survey_variant: surveyVariant } : {}),
    ...(landingVariant ? { landing_variant: landingVariant } : {}),
    ...metadata,
  };

  const url = "/api/analytics-event";
  const headerBody = {
    event_type: eventType,
    submission_id: submissionId,
    metadata: mergedMetadata,
    duration_ms: durationMs,
  };

  // Prefer sendBeacon when available — it survives page navigations. Beacon
  // can't set custom headers, so we encode CSRF in the body too; the route
  // accepts either header- or body-supplied tokens.
  //
  // The JSON goes as a string (text/plain), never a Blob: Playwright's WebKit
  // empties a Blob beacon sent as the page hides whenever a request route is
  // set, which every persona walk and many e2e specs do (400 "refused a body
  // that does not parse" on every walk since 19.10). Real Safari, Chrome and
  // Firefox deliver both alike (measured 04.11); the routes read `request.json()`,
  // which ignores the content type.
  if (navigator.sendBeacon) {
    if (navigator.sendBeacon(url, JSON.stringify({ ...headerBody, _csrf: csrf }))) return;
  }

  fetch(url, {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      "x-csrf-token": csrf,
    },
    body: JSON.stringify(headerBody),
  }).catch(() => {
    /* non-blocking — durable storage is best effort */
  });
};

const getCookieValue = (name: string) => {
  if (typeof document === "undefined") return null;

  const cookie = document.cookie.split("; ").find((row) => row.startsWith(`${name}=`));
  if (!cookie) return null;

  return decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
};

/**
 * Every gtag call goes through here, held back until gtag.js is actually running.
 *
 * `window.gtag` stays a dataLayer pusher for the whole life of the page — that is
 * the designed snippet, and gtag.js drains the queue rather than replacing the
 * function. The theory is therefore that an early call is merely delivered late.
 * Measured on production 2026-08-28, that is NOT what happens: an event pushed
 * during hydration never reaches GA4 at all, while the identical call once gtag.js
 * has loaded sends immediately. `landing_page_view` and `experiment_exposure` fire
 * from the landing page's mount effect and had therefore never once been recorded —
 * 0 in GA4 every day for nine days, against ~100 sessions landing on `/` a day.
 *
 * Hoisting `gtag('config', …)` out of lazyOnload (same day) was a real fix and a
 * prerequisite — before it, config landed at dataLayer index 13, behind the events —
 * but it only narrowed the loss to a race, and the race is still lost: post-deploy
 * hours show web_vitals arriving and landing_page_view still at 0.
 *
 * So: buffer, then replay once `google_tag_manager["G-QTYY69L46N"]` exists, the
 * marker gtag.js sets per destination when it initialises. Order is preserved —
 * a `set user_properties` replayed after its event would not decorate it.
 */
/**
 * The two call shapes `GTag` accepts, as a tuple union.
 *
 * NOT `Parameters<GTag>` — on an overloaded type that resolves to the LAST overload
 * only, so it typechecked `set` and rejected every `event` call.
 */
type GtagCall =
  ["event", string, Record<string, unknown>?] | ["set", "user_properties", Record<string, unknown>];

/** Applies a queued tuple to gtag. The cast is needed because TypeScript cannot
 *  resolve an overload from a spread of a union tuple; the runtime shim takes
 *  anything, and `GtagCall` is what constrains the call sites. */
const applyGtag = (call: GtagCall) => {
  (window.gtag as unknown as ((...a: unknown[]) => void) | undefined)?.(...call);
};

/** Pending calls, or `null` once drained — after which calls go straight through. */
let gtagQueue: GtagCall[] | null = [];
let flushTimer: ReturnType<typeof setInterval> | null = null;
let flushAttempts = 0;

/** ~10s of retries. If gtag.js never arrives (ad blocker, blocked by consent, the
 *  script 404s) the queue is dropped rather than grown forever. */
const FLUSH_INTERVAL_MS = 250;
const FLUSH_MAX_ATTEMPTS = 40;
const QUEUE_LIMIT = 50;

const gtagIsLive = () =>
  typeof window !== "undefined" && !!window.google_tag_manager?.[GA4_MEASUREMENT_ID];

const stopFlushing = () => {
  if (flushTimer !== null) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
};

/** Drains the queue if gtag.js is live. Returns true once it has drained. */
const flushGtagQueue = (): boolean => {
  if (gtagQueue === null) return true;
  if (!gtagIsLive()) return false;

  const pending = gtagQueue;
  // Cleared BEFORE replaying: gtag is synchronous, so a re-entrant call must go
  // direct rather than land back in a queue that is mid-drain.
  gtagQueue = null;
  stopFlushing();
  for (const call of pending) applyGtag(call);
  return true;
};

const scheduleFlush = () => {
  if (flushTimer !== null || gtagQueue === null) return;
  flushAttempts = 0;
  flushTimer = setInterval(() => {
    flushAttempts += 1;
    if (flushGtagQueue()) return;
    if (flushAttempts >= FLUSH_MAX_ATTEMPTS) {
      gtagQueue = [];
      stopFlushing();
    }
  }, FLUSH_INTERVAL_MS);
};

/**
 * Call gtag, or queue it until gtag.js is live. Use this rather than
 * `gtagSend(...)` anywhere in this file: a direct call during hydration is
 * silently dropped.
 */
const gtagSend = (...args: GtagCall) => {
  if (typeof window === "undefined") return;
  if (gtagQueue === null) {
    applyGtag(args);
    return;
  }
  if (gtagQueue.length < QUEUE_LIMIT) gtagQueue.push(args);
  if (!flushGtagQueue()) scheduleFlush();
};

/**
 * Resolves once nothing waits in the gtag queue (sent, or dropped when gtag.js never
 * came), or after `maxMs`. The queue lives in this page's memory and a full-page
 * navigation throws it away, so a page that leaves right after a purchase waits on this
 * first, or Google Ads never hears of the sale.
 */
export const gtagQueueSettled = (maxMs: number): Promise<void> =>
  new Promise((resolve) => {
    const deadline = Date.now() + maxMs;
    const check = () => {
      if (!gtagQueue?.length || Date.now() >= deadline) resolve();
      else setTimeout(check, FLUSH_INTERVAL_MS);
    };
    check();
  });

/** The visitor allows this cookie category: the cookie banner's answer (shared/consent/consent.ts). */
export const hasConsent = (category: ConsentCategory) =>
  typeof document !== "undefined" && storedConsent().categories[category];

/**
 * Reads the GA4 `client_id` + `session_id` from the first-party GA cookies, plus
 * the current analytics-consent state, so the server can replay a purchase via
 * the GA4 Measurement Protocol with correct attribution (see
 * `features/analytics/server/ga4.ts`). Returns null ids when GA hasn't set the
 * cookies (e.g. analytics consent was declined, so no `_ga` cookie exists) — the
 * server then skips the send, keeping server-side tracking consent-compliant.
 *
 *   `_ga`                = "GA1.1.<clientId-hi>.<clientId-lo>"  → client_id = last two segments
 *   `_ga_<measurement>`  = "GS1.1.<sessionId>.<...>" or, since 2025, "GS2.1.s<sessionId>$o…" → `gaSessionId`
 */
export const getGaMeasurementContext = (): {
  clientId: string | null;
  sessionId: string | null;
  consent: boolean;
} => {
  const consent = hasConsent("analytics");

  const ga = getCookieValue("_ga");
  const gaParts = ga ? ga.split(".") : [];
  const clientId =
    gaParts.length >= 4 ? `${gaParts[gaParts.length - 2]}.${gaParts[gaParts.length - 1]}` : null;

  const sessionId = gaSessionId(getCookieValue(GA4_SESSION_COOKIE));

  return { clientId, sessionId, consent };
};

/**
 * White-landing A/B arm for the current visitor, read from the assignment
 * cookie minted by `proxy.ts`. Returns null when absent (the visitor never hit
 * `/`, e.g. arrived straight at /report from an email) so events are stamped
 * only for the real experiment population. No consent gate: the cookie is a
 * no-PII functional cookie, and reading it just classifies an already-allowed
 * analytics event — it never sets anything.
 */
const getLandingVariant = (): LandingVariant | null => {
  // Guarded by the shared type guard, not a literal list: this restated the two
  // round-1 arms, so a round-2 `white_prev` cookie read as null and every durable
  // event for that arm shipped without its variant stamp.
  const v = getCookieValue(LANDING_VARIANT_COOKIE);
  return isLandingVariant(v) ? v : null;
};

/**
 * Mirror the white-landing arm into GA4 as a user-scoped property so every GA4
 * event is segmentable by it in Explorations (no per-event wiring). Sent on
 * every visit like all GA4 traffic, cookieless without consent. Call once on landing-page mount. NOTE: register a
 * custom dimension "landing_variant" (user-scoped) in GA4 Admin → Custom
 * definitions to surface it in reports (one-time config, not code).
 */
export const setLandingVariant = (variant: LandingVariant | null) => {
  if (typeof window === "undefined") return;
  if (variant) posthog.register({ landing_variant: variant });
  if (variant && isProductionSite()) {
    gtagSend("set", "user_properties", { landing_variant: variant });
  }
};

/**
 * The email question test's arm (`survey-email-anonymous`), set the first time the
 * email question shows. PostHog carries it on every later event and GA4 takes it as a
 * user property (cookieless without consent, like all GA4 traffic; register a user-scoped custom
 * dimension `contact_question_arm` to see it in GA4 reports). Same key as the server's
 * utm_tracker stamp, so every source groups by one name.
 */
export const setEmailQuestionArm = (arm: EmailQuestionArm) => {
  if (typeof window === "undefined") return;
  posthog.register({ [EMAIL_QUESTION_ARM_KEY]: arm });
  if (isProductionSite()) {
    gtagSend("set", "user_properties", { [EMAIL_QUESTION_ARM_KEY]: arm });
  }
};

/** The picker the reader met, as a PostHog super property (setGatePickerArm). */
const GATE_PICKER_ARM_KEY = "gate_picker_arm";

/**
 * The picker test's half (shared/experiments/gatePriceArm.ts), set as the gate opens on a picker:
 * PostHog carries it on every later event, autocapture's taps on the tiles, the buttons, the
 * checkout and the exit page included. Its own key, not the survey's `gate_reveal_arm` stamp
 * the server's purchase events carry: a reader stamped before the picker test (`fixed`, say)
 * meets a picker all the same, so the two can differ. The EUR 1.99 page (`null`) drops it, so
 * an earlier page's half rides on no later event.
 */
export const setGatePickerArm = (arm: GatePickerArm | null) => {
  if (typeof window === "undefined") return;
  if (arm) posthog.register({ [GATE_PICKER_ARM_KEY]: arm });
  else posthog.unregister(GATE_PICKER_ARM_KEY);
};

export const track = (
  name: string,
  params?: Record<string, unknown>,
  /** Sent to PostHog only, never to GA4 or the dataLayer (an answer, say). */
  postHogOnly?: Record<string, unknown>,
  /** PostHog's own capture options (a beacon, say), passed on only when given. */
  options?: CaptureOptions
) => {
  if (typeof window === "undefined") return;
  // PostHog gets every event, and deliberately BEFORE the two GA4 gates below.
  // PostHog is not consent-gated on this site (same owner decision as Microsoft
  // Clarity — see app/layout.tsx) and does not depend on the GA bootstrap flag,
  // so gating it on either would silently drop the entire custom-event funnel
  // for visitors who declined analytics while PostHog autocapture kept
  // recording them. Placed here rather than at the ~33 call sites so a new
  // trackX() helper is mirrored automatically and can never be forgotten.
  //
  // A persona walk listens on the same call, so the behaviour signals it checks are
  // measured from exactly what PostHog is sent (features/ux-signals). Guarded: a listener
  // must never be able to stop the event reaching PostHog.
  const toPostHog = postHogOnly ? { ...params, ...postHogOnly } : params;
  try {
    window.__loveiqEventTap?.(name, toPostHog ?? {});
  } catch {
    // The walk loses one event; the visitor loses nothing.
  }
  if (options) posthog.capture(name, toPostHog, options);
  else posthog.capture(name, toPostHog);

  /**
   * Production gate is BUILD-TIME, not the `__loveiqAnalyticsEnabled` window flag
   * this used to read. That flag is set by the `ga-init` script in app/layout.tsx,
   * which runs `strategy="lazyOnload"` — i.e. at window load — while most of these
   * events fire from a mount effect long before it. So the guard silently threw the
   * event away, and it threw away the dataLayer push with it, which is the one path
   * that queues perfectly well before the tag loads.
   *
   * Measured on production 2026-08-28, GA4 against our own analytics_event table over
   * the same window. Events that fire EARLY barely arrived; events that fire after a
   * click or a timer arrived fully:
   *
   *     price_shown            1,172 rows -> 4 in GA4
   *     scroll_paywall_shown     512      -> 4
   *     experiment_exposure    1,337      -> 94
   *     wizard_slide_advanced  2,474      -> 65
   *     ---
   *     report_viewed            880      -> 1,230
   *     begin_checkout           107      -> 159
   *     report_engagement_1min   302      -> 430
   *
   * Confirmed in a real browser rather than inferred: on a fully consented landing
   * page load, `window.dataLayer` held nine entries and not one of them was ours.
   * `landing_page_view` never fired at all.
   *
   * `isProductionSite()` is inlined at build time, so it carries no race.
   */
  if (!isProductionSite()) return;

  // Google's own tag gets every event, whatever the banner says (owner decision, 15 Oct
  // 2026: measure everyone). For a visitor who declined, the banner's "denied" consent
  // signal makes it a cookieless ping (Google Consent Mode): no cookie, no identifier,
  // and Google models those visitors. Safe before gtag.js has loaded: the shim in
  // layout.tsx makes `gtag` a dataLayer pusher from `afterInteractive`, and dataLayer is
  // an ordinary array that gtag.js drains on load.
  gtagSend("event", name, params);
  // The tag manager's own tags (any ad pixel in the container) only with consent: they set
  // their own cookies and have no cookieless mode, so the event is pushed for them only then.
  if (!hasConsent("analytics")) return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event: name, ...params });
};

/**
 * Landing page view — top of the funnel per the Tracking & Pricing CSV.
 * GA4-only: there's no submission yet, so durable persistence to
 * `analytics_event` (which keys off survey_submission_id) is intentionally
 * skipped. Counts on GA4 alone for pre-submission funnel reporting.
 */
export const trackLandingPageView = () => {
  track("landing_page_view");
};

const sentFunnelEvents = new Set<string>();
/**
 * Durable top-of-funnel ping to `funnel_event` (keyed by visitor_id + day, NOT a
 * survey_submission): the survey intro's cards and their Back and Skip, and the Libido Blueprint's
 * steps (into its own table), for every visitor (funnelVisitorId). Without a CSRF token it does
 * nothing and a later call can still send.
 * PK (visitor_id, day, event_type) dedupes server-side, so each event is sent once per page
 * and UTC day (the route's day): a card seen again after Back would only spend the route's
 * rate limit, and a tab still open the next day records that day too.
 * `tags`: the ad's tags in the page's address, for a step that is its own product's visit; or whom
 * it counts and on which day, where the server says (a Libido Blueprint report, reportCounter).
 */
export const pingFunnelEvent = (
  event: string,
  tags?: Partial<
    Record<"utm_source" | "utm_medium" | "utm_campaign" | "visitor_id" | "day", string>
  >
) => {
  const once = `${event}|${new Date().toISOString().slice(0, 10)}`;
  if (typeof window === "undefined" || sentFunnelEvents.has(once)) return;
  const visitorId = funnelVisitorId();
  const csrf = getCsrfToken();
  if (!csrf) return;
  sentFunnelEvents.add(once);
  const url = "/api/funnel-event";
  const payload = JSON.stringify({
    event,
    visitor_id: visitorId,
    ...tags,
    _csrf: csrf,
  });
  // Beacon survives the page navigation to Stripe; header-CSRF fallback otherwise.
  // A string, not a Blob, as persistAnalyticsEvent's.
  if (navigator.sendBeacon) {
    if (navigator.sendBeacon(url, payload)) return;
  }
  fetch(url, {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
    body: payload,
  }).catch(() => {
    /* best-effort */
  });
};

/** For tests: forget what this page has sent. */
export const __resetFunnelPingsForTests = () => {
  sentFunnelEvents.clear();
  __resetFunnelVisitorForTests();
};

export const trackStartSurvey = (
  location:
    | "nav"
    | "hero"
    | "report_section"
    | "footer"
    | "archetype-teaser"
    | "vocab"
    | "find_out"
    | "result_teaser"
    | "sticky"
    // The new landing page's (round 4's pain_point) own buttons.
    | "pain_points"
    | "words",
  /**
   * Set only for question 1's card (hero or closing), whose Continue shares its `location`
   * with the button beside it ("hero", "footer"). Without it the two read as one CTA.
   */
  element?: "question_card"
) => {
  track("cta_click", { cta: "start_survey", location, ...(element ? { element } : {}) });
};

export const trackSurveyStart = () => {
  track("survey_started");
};

export const trackSurveyAnswer = (qId: string, chapter: string) => {
  track("survey_answer", { question_id: qId, chapter });
};

export const trackSurveyProgress = (
  questionId: string,
  questionIndex: number,
  totalQuestions: number
) => {
  const progress_pct = totalQuestions > 0 ? Math.round((questionIndex / totalQuestions) * 100) : 0;
  track("survey_progress", {
    question_id: questionId,
    question_index: questionIndex,
    progress_pct,
  });
};

export const trackSurveyComplete = (durationMs: number, totalQuestions?: number) => {
  track("survey_completed", {
    duration_ms: durationMs,
    completion_time_seconds: Math.round(durationMs / 1000),
    ...(typeof totalQuestions === "number" ? { total_questions: totalQuestions } : {}),
  });
};

export const trackReportViewed = (
  reportType: "essentials" | "full_report" | "core" | "all_reports" | "locked",
  archetype?: string | null,
  layout?: ReportLayout | null
) => {
  const params = {
    report_type: reportType,
    ...(archetype ? { archetype } : {}),
    ...(layout ? { report_layout: layout } : {}),
  };
  track("report_viewed", params);
  persistAnalyticsEvent("report_viewed", params);
};

export interface PaywallPlanItem {
  plan: "essentials" | "full_report" | "core" | "all_reports";
  price: number;
  currency: string;
}

export const trackPaywallView = (items: PaywallPlanItem[]) => {
  if (!items.length) return;
  // items.length > 0 checked above.
  const params = { currency: items[0]!.currency, items };
  track("paywall_view", params);
  persistAnalyticsEvent("paywall_view", params);
};

/**
 * Source of a user-initiated paywall surface — what the user clicked to land
 * on the pricing screen. Kept narrow on purpose; expand only when the report
 * grows new CTAs that route to checkout. Forced/auto-mount paths (scroll
 * trigger, 24h ladder auto-open) MUST NOT call trackPaywallInitiated — that's
 * the founder's "forced" vs "initiated" distinction.
 */
export type PaywallInitiatedSource =
  "lock_click" | "archetype_unlock" | "offer_link" | "archetype_breakdown_footer";

export interface PaywallInitiatedParams {
  source: PaywallInitiatedSource;
  /** Optional: which section the user clicked (lock_click source only). */
  section_id?: string;
  /** Optional: which archetype is being upgraded. */
  archetype?: string | null;
  /** Optional: required plan tier for the locked section. */
  plan_needed?: "essentials" | "full_report" | "core" | "all_reports";
}

/**
 * `unlock_click` — the one canonical "they tried to unlock" event.
 *
 * Marketing asked for `unlock_click` + `begin_checkout` so the drop-off between
 * reading the report and paying is visible, and so both can be fed to Google Ads as
 * secondary signals. `begin_checkout` already existed; this did not — the intent
 * moment was split across three differently-named events (`paywall_initiated`,
 * `lock_icon_clicked`, `sticky_unlock_clicked`), which is exactly the shape you
 * cannot build a single Google Ads conversion action from.
 *
 * Not a replacement: the three granular events keep firing and keep their durable
 * rows, because the admin funnel and the digest's leak scoring already read them.
 * This is one extra GA4/PostHog event carrying `surface`, so the same click is one
 * countable step for Ads and still fully attributable internally.
 *
 * Deliberately NOT persisted to `analytics_event`. Every path that fires it already
 * writes a durable row under its granular name, so persisting would duplicate rows
 * and double-count the step in the internal funnel.
 *
 * Fired from inside `trackPaywallInitiated` and `trackStickyUnlockClicked` rather
 * than at the call sites: those two functions are the funnels every unlock CTA
 * already routes through (all three ReportPage lock paths call the first, the sticky
 * bar calls the second), so a new CTA added later cannot forget it. They never
 * co-occur on one click, so nothing double-fires.
 *
 * One inherited caveat, worth knowing before this is used as an Ads conversion:
 * `source: "offer_link"` is not a click on this page at all — it is a click made in
 * a nurture email, reported by a mount effect when the reader lands on
 * `?offer=1`. Because it is a mount effect, RELOADING that URL fires it again. That
 * is pre-existing `paywall_initiated` behaviour, unchanged here; `unlock_click`
 * simply inherits it, so a small over-count on that one surface is expected. The
 * `surface` param is what lets it be excluded if that matters.
 */
export type UnlockClickSurface = PaywallInitiatedSource | "sticky_bar";

const trackUnlockClick = (surface: UnlockClickSurface, extra?: Record<string, unknown>): void => {
  track("unlock_click", { surface, ...extra });
};

/**
 * Fires when a user takes a deliberate action that surfaces the paywall:
 * clicking a locked section, clicking the unlock CTA in PremiumOverlay, or
 * opening the report via an `?offer=1` email link. Replaces `paywall_view`
 * as the digest's "did the user actually want the paywall?" signal.
 *
 * Why not just keep paywall_view: that event also fires on auto-mount paths
 * (the chapter-reach scroll trigger, the 24h+ ladder auto-open), so the count
 * conflates intent with passive exposure. Founder confirmed the
 * digest should track INITIATED intent only.
 *
 * No items[] payload here — we want a clean count of intent moments, not
 * per-plan attribution. Per-plan breakdown lives in the price_shown event.
 */
export const trackPaywallInitiated = (params: PaywallInitiatedParams) => {
  // Spread into a plain record so the type lines up with track()'s
  // Record<string, unknown> signature without forcing every other callsite
  // to widen its argument types.
  const payload: Record<string, unknown> = { ...params };
  track("paywall_initiated", payload);
  persistAnalyticsEvent("paywall_initiated", payload);
  // Canonical cross-surface unlock signal — see trackUnlockClick.
  trackUnlockClick(params.source, {
    ...(params.section_id ? { section_id: params.section_id } : {}),
    ...(params.archetype ? { archetype: params.archetype } : {}),
    ...(params.plan_needed ? { plan_needed: params.plan_needed } : {}),
  });
};

export interface PriceShownParams {
  plan: "essentials" | "full_report" | "core" | "all_reports";
  /**
   * Final EUR amount the user sees — post-multipliers, post-ladder, normalized, and
   * What was actually on screen — the charged price, the same number the Stripe
   * line item uses.
   */
  price: number;
  /** ISO currency code, e.g. "EUR". */
  currency: string;
  /**
   * Elasticity bucket. Expected to be "A" | "B" | "C" but typed as `string`
   * because legacy quotes (pre-2026-04 migration) may carry codes like
   * "full_center". Downstream analytics treats unknown values as "other".
   */
  bucket: string;
  /** Full pricing cluster ID, e.g. "B-US-iOS-google-engaged". */
  pricing_cluster_id: string;
  /** Discount ladder step: 0 = initial, 1–4 = ladder. */
  discount_step: number;
  /**
   * The quote's pricing arm: "A3" | "B3" since Pricing 3.0; "A" | "B" on a quote from
   * the concluded 2.x test (see PricingExperimentGroup).
   */
  experiment_group?: PricingExperimentGroup;
  /** MSRP anchor (struck-out reference price). */
  msrp?: number;
  /** Initial price before ladder discount. */
  initial_price?: number;
  /**
   * The credit taken off `price`: on All 14, what the reader already paid for single
   * reports (`applyUpgradeCredit`); on the full report, the initial unlock's EUR 10
   * (`applyInitialCredit`, `credit_kind: "initial"`). Absent when nothing was credited, so
   * per-arm price analysis can leave credited prices out.
   */
  upgrade_credit?: number;
  /** "initial" when `upgrade_credit` is the initial unlock's; absent for All 14's. */
  credit_kind?: "initial";
}

/**
 * Fires once per (plan, pricing_cluster_id) the first time a quote is rendered
 * to the user — typically when `ReportPricingModal` paints. Powers the
 * "Price Shown" column in the user-tracking funnel + per-cluster CVR analysis.
 * Callers must dedupe (a useRef set is fine) so a modal re-open doesn't
 * double-count.
 */
export const trackPriceShown = (params: PriceShownParams) => {
  const payload = params as unknown as Record<string, unknown>;
  track("price_shown", payload);
  persistAnalyticsEvent("price_shown", payload);
};

/**
 * GA4's recommended ecommerce `begin_checkout`.
 *
 * `value` and `items[]` are not decoration: GA4 reads the amount from `value`, and
 * this event sent only `price`. So every begin_checkout arrived in GA4 — and from
 * there in Google Ads, where marketing wants it as a secondary conversion signal —
 * counted but worth nothing, and GA4's ecommerce reports stayed empty for the step
 * just before purchase. `price` is kept alongside it because the admin submission
 * timeline renders `metadata.price`, and the durable row deliberately keeps its
 * original three keys (and the pre-unlock gate's pick, when it has one): `items[]` in
 * Postgres would be duplicated bloat, so the ecommerce shape goes to GA4/PostHog only.
 */
export const trackBeginCheckout = (
  // `initial`: the EUR 1.99 Core Archetype from the pre-unlock gate.
  plan: "essentials" | "full_report" | "core" | "all_reports" | "initial",
  price: number | null,
  currency: string | null,
  /** The pre-unlock gate's pick (`initial`): its option on a picker, and its price in cents. */
  pick?: InitialGatePick
) => {
  // `price` is nullable, and that is the point. Every call site used to read
  //     const quote = quotes?.[plan];
  //     if (quote) trackBeginCheckout(...)
  //     onUnlock(plan)            // ← ran regardless
  // so a click whose plan was missing from the client-side quote map sent the buyer
  // to Stripe and recorded nothing. Measured: GA4 begin_checkout fell 137 (Jul) to
  // 22 (Aug) and our own analytics_event fell ~78 to 10, in the same week pricing 2.0
  // split one plan into three — while price_shown DOUBLED and payments held steady.
  // Both pipelines agreeing ruled out a persistence bug; the guard was the cause.
  // An unpriced checkout start is still a checkout start, so the event always fires
  // and only the monetary fields drop out.
  const priced = typeof price === "number" && Number.isFinite(price);
  const cur = currency ?? "EUR";
  const params = {
    ...(priced ? { plan, price, currency: cur } : { plan, currency: cur }),
    ...pick,
  };
  track("begin_checkout", {
    ...params,
    ...(priced
      ? { value: price, items: [{ item_id: plan, item_name: plan, price, quantity: 1 }] }
      : {}),
  });
  persistAnalyticsEvent("begin_checkout", params);
};

/**
 * Report 3.0 has locked chapters but shows no price on them, so it says only that: the
 * marker the "CTA visibility" signal needs to know a visit had something locked to see.
 * GA4/PostHog only; nothing reads it from analytics_event.
 */
export const trackLockedChaptersShown = () => {
  track("locked_chapters_shown", { surface: "v4" });
};

/**
 * Fires once per report the first time a LOCKED CHAPTER CARD renders a live
 * price (the `PremiumOverlay` surface — distinct from the
 * pricing modal's `price_shown`). Lets the funnel measure the inline card as
 * its own price-exposure surface, tagged `surface: "locked_chapter_card"`.
 * Caller dedupes to one fire per report load.
 */
export const trackLockedCardPriceShown = (params: PriceShownParams) => {
  const payload = {
    ...params,
    surface: "locked_chapter_card",
  } as unknown as Record<string, unknown>;
  track("locked_card_price_shown", payload);
  persistAnalyticsEvent("locked_card_price_shown", payload);
};

/**
 * Persists the "paywall unlocked" event when a checkout return page confirms
 * a successful purchase. Mirrors `trackReportPurchase` (GA4 dataLayer) but
 * lands in `analytics_event` so the admin submission funnel can show the
 * conversion as a durable timestamp.
 *
 * Idempotency: callers gate on the same `transaction_id` localStorage key as
 * `trackReportPurchase`, so a refresh of the return page doesn't double-write.
 */
/**
 * The EUR 1.99 pre-unlock gate (features/report/ui/gate), drawn in place of the report for a
 * reader it stops. Persisted, so the funnel has the gate's "paywall reached" from the page's
 * side; the server stamps its own (personal_report.initial_gate_seen_at).
 */
export const trackInitialGateViewed = (params: { submission_id: number | null }) => {
  track("initial_gate_viewed", params);
  persistAnalyticsEvent("initial_gate_viewed", params);
};

/**
 * One of the EUR 1.99 buttons: the gate's price card or sticky bar, or (from 28.10) the same
 * two on the gate's exit page, `exit_card` / `exit_sticky`, so AP's "Pressed Unlock" keeps
 * every press and can tell where it came from; (from the picker test) the two buttons of the
 * "Are you sure?" sheet, `zero_sheet`, so its sales are told from the card's; and (from 9 Dec
 * 2026) a picker's exit page's "Unlock for €0", `exit_zero`, which opens that sheet on the gate.
 */
export type InitialGateCtaPlace =
  "card" | "sticky" | "exit_card" | "exit_sticky" | "zero_sheet" | "exit_zero";

/**
 * A press's pick on "Choose your price" (features/report/logic/choosePrice.ts): its option (a
 * tile, `custom` for an own amount, `free`) and what it charges in cents. The EUR 1.99 page
 * sends its price only.
 */
export type InitialGatePick = {
  price_option?: ChoosePriceOption;
  amount_cents?: number;
};

export const trackInitialGateCta = (params: { place: InitialGateCtaPlace } & InitialGatePick) => {
  track("initial_gate_cta_click", params);
  persistAnalyticsEvent("initial_gate_cta_click", params);
};

/** Why an own amount can't be charged: nothing typed, no amount, or outside its limits. */
export type InitialGateAmountInvalidReason = "empty" | "unreadable" | "below_min" | "above_max";

/** Unlock pressed with an own amount that can't be charged: nothing sent, its field focused. */
export const trackInitialGateAmountInvalid = (params: {
  place: InitialGateCtaPlace;
  reason: InitialGateAmountInvalidReason;
}) => {
  track("initial_gate_amount_invalid", params);
  persistAnalyticsEvent("initial_gate_amount_invalid", params);
};

/** A price tapped in the "Are you sure?" sheet (GateZeroConfirm): picked, not yet sent. */
export const trackInitialGateZeroSheetPrice = (params: InitialGatePick) => {
  track("initial_gate_zero_sheet_price", params);
  persistAnalyticsEvent("initial_gate_zero_sheet_price", params);
};

/**
 * How the "Are you sure?" sheet closed: its handle, the page behind it, Escape, or a phone's or a
 * browser's Back. Once per open. Its two buttons are no close: the sheet stays up through the
 * redirect, a failure or a Back from Stripe, so each is only the press it is
 * (`initial_gate_cta_click`, `zero_sheet`).
 */
export type InitialGateZeroSheetVia = "handle" | "backdrop" | "escape" | "browser_back";

/**
 * "Are you sure?" shown, with what opened it: a button by its place, or I1's "Open it for €0"
 * link (`link`), which opens it as the page opens and is no press, so no other event counts it.
 */
export const trackInitialGateZeroSheetOpened = (params: { from: InitialGateCtaPlace | "link" }) => {
  track("initial_gate_zero_sheet_opened", params);
  persistAnalyticsEvent("initial_gate_zero_sheet_opened", params);
};

export const trackInitialGateZeroSheetClosed = (params: { via: InitialGateZeroSheetVia }) => {
  track("initial_gate_zero_sheet_closed", params);
  persistAnalyticsEvent("initial_gate_zero_sheet_closed", params);
};

/**
 * Why a checkout the gate started did not open: the server refused it (`http_error`, with its
 * `status`), checkout is off, no address came back, or the server could not be reached.
 */
export type InitialGateCheckoutFailReason =
  "http_error" | "checkout_disabled" | "no_url" | "unreachable";

export const trackInitialGateCheckoutFailed = (
  params: {
    place: InitialGateCtaPlace;
    reason: InitialGateCheckoutFailReason;
    status?: number;
  } & InitialGatePick
) => {
  track("initial_gate_checkout_failed", params);
  persistAnalyticsEvent("initial_gate_checkout_failed", params);
};

/** Set by a way out of the gate, read once by the landing page (consumeLeftInitialGate). */
const LEFT_INITIAL_GATE_KEY = "liq_left_initial_gate";

/**
 * A reader the EUR 1.99 gate stopped is on their way to the landing page: the gate's own way
 * out did this until 28.10 (on staging, its exit page's "Maybe later" from 28.10 to 30.10). Since
 * 30.10 nothing on the gate's loop leads there, so nothing calls this; the landing page still
 * neither counts a visit nor registers a landing arm for a reader it finds marked.
 */
export const markLeftInitialGate = () => {
  try {
    window.sessionStorage.setItem(LEFT_INITIAL_GATE_KEY, "1");
  } catch {
    // Storage blocked: the landing page then counts this reader as a visit, as before.
  }
};

/**
 * The report opened from one of our emails' links: `from=email`, which every report link we
 * mail carries, or `utm_source=email`. `campaign` is the link's `utm_campaign`, which every
 * customer email sets (shared/emails/email-link.ts, the 72h email's stage), null for a link
 * without one. Persisted: the #incoming-surveys message names it under "Came back by email".
 */
export const emailReturnOf = (params: {
  get(name: string): string | null;
}): { campaign: string | null } | null => {
  if (params.get("from") !== "email" && params.get("utm_source") !== "email") return null;
  const campaign = params.get("utm_campaign");
  // The route stores only a utm-shaped campaign: any other is sent as none, so the
  // return is still counted (an untagged email link) rather than refused.
  return { campaign: campaign && /^[A-Za-z0-9_.-]{1,64}$/.test(campaign) ? campaign : null };
};

export const trackEmailReturn = (params: { campaign: string | null }) => {
  track("email_return", params);
  persistAnalyticsEvent("email_return", params);
};

/**
 * The gate's way out, "Not ready to unlock yet" (sync 26.10; the back arrow before it, under
 * the same event name so the series runs on). `to` is where it leads: the landing page ("/")
 * until 28.10, the gate's exit page (`exit_page`) since. Persisted, so a later payment can be
 * set against it.
 */
export const trackInitialGateBack = (params: { to: string }) => {
  track("initial_gate_back", params);
  persistAnalyticsEvent("initial_gate_back", params);
  if (params.to === "/") markLeftInitialGate();
};

/**
 * The browser's or phone's own Back on the EUR 1.99 gate (a desktop's Back, an iPhone's swipe,
 * Android's back), from 04.11. It opens the gate's exit page, as "Not ready to unlock yet" does
 * (gate/useGateBack.ts), so `to` is "exit_page". Its own event, beside that press
 * (`initial_gate_back`), so AP can count both ways out. Once a page. Persisted. The reader stays
 * on the report, so nothing is marked for the landing page.
 */
export const trackInitialGateBrowserBack = (params: { to: string }) => {
  track("initial_gate_browser_back", params);
  persistAnalyticsEvent("initial_gate_browser_back", params);
};

/**
 * The paygate's exit pages (features/report/ui/gate/exit; Marcus's "Paygate exit pages",
 * 28.10): `pre` opens from the EUR 1.99 gate's "Not ready to unlock yet", `full` from the plan
 * picker's for a EUR 1.99 holder. All persisted: AP's Payment page reads them.
 */
export type PaygateExitStage = "pre" | "full";

export const trackPaygateExitViewed = (params: { stage: PaygateExitStage }) => {
  track("paygate_exit_viewed", params);
  persistAnalyticsEvent("paygate_exit_viewed", params);
};

/**
 * A reason tapped: its code, its place in the order this reader was shown (1-based), and
 * whether it replaced an earlier tap on the same page. The order itself (codes, comma-joined)
 * is stored and goes to PostHog, not to GA4, which cuts a parameter at 100 characters.
 */
export const trackPaygateExitReason = (params: {
  stage: PaygateExitStage;
  reason: string;
  position: number;
  order: ReadonlyArray<string>;
  changed: boolean;
}) => {
  const { order, ...rest } = params;
  const shown = order.join(",");
  track("paygate_exit_reason", rest, { order: shown });
  persistAnalyticsEvent("paygate_exit_reason", { ...rest, order: shown });
};

/**
 * "Something else", in the reader's own words. The words go to our own table only, under
 * `answer_text`, which the team export and Jarvis mask: PostHog and GA4 get the length.
 */
export const trackPaygateExitNote = (params: { stage: PaygateExitStage; text: string }) => {
  track("paygate_exit_note", { stage: params.stage, length: params.text.length });
  persistAnalyticsEvent("paygate_exit_note", {
    stage: params.stage,
    length: params.text.length,
    answer_text: params.text,
  });
};

/** Unlock pressed on an exit page: the offer card's button or the sticky bar's. */
export const trackPaygateExitCta = (params: {
  stage: PaygateExitStage;
  place: "card" | "sticky";
}) => {
  track("paygate_exit_cta_click", params);
  persistAnalyticsEvent("paygate_exit_cta_click", params);
};

/**
 * Left an exit page: its back arrow (`back`), "Maybe later" (`maybe_later`: back to the EUR 1.99
 * page since 30.10, as the arrow), "Back to my open chapters" (`chapters`), or the browser's or
 * phone's own Back (`browser_back`, a swipe or Android's back, from 03.11).
 */
export type PaygateExitLeaveVia = "back" | "maybe_later" | "chapters" | "browser_back";

export const trackPaygateExitLeave = (params: {
  stage: PaygateExitStage;
  via: PaygateExitLeaveVia;
}) => {
  track("paygate_exit_leave", params);
  persistAnalyticsEvent("paygate_exit_leave", params);
};

/**
 * Whether this landing view is a reader the EUR 1.99 gate sent back by "Not ready to unlock
 * yet": someone who has finished the survey, so not a landing visit and no landing arm to
 * register. Read once.
 */
export const consumeLeftInitialGate = (): boolean => {
  try {
    const left = window.sessionStorage.getItem(LEFT_INITIAL_GATE_KEY) === "1";
    if (left) window.sessionStorage.removeItem(LEFT_INITIAL_GATE_KEY);
    return left;
  } catch {
    return false;
  }
};

export const trackPaywallUnlocked = (
  plan: "essentials" | "full_report" | "core" | "all_reports" | "initial",
  priceEur: number,
  currency: string,
  transactionId: string
) => {
  const params = { plan, price: priceEur, currency, transaction_id: transactionId };
  track("paywall_unlocked", params);
  persistAnalyticsEvent("paywall_unlocked", params);
};

export type ReportEngagementThreshold = 60 | 300 | 600;
export type ReportEngagementType = "essentials" | "full_report" | "core" | "all_reports" | "locked";

export const trackReportEngagement = (
  thresholdSeconds: ReportEngagementThreshold,
  reportType: ReportEngagementType,
  archetype: string | null,
  scrollDepthPct: number
) => {
  const minutes = thresholdSeconds / 60;
  const eventName = `report_engagement_${minutes}min`;
  const params = {
    engagement_seconds: thresholdSeconds,
    report_type: reportType,
    ...(archetype ? { archetype } : {}),
    scroll_depth_pct: scrollDepthPct,
  };
  track(eventName, params);
  persistAnalyticsEvent(eventName, params, thresholdSeconds * 1000);
};

/**
 * The email a report page was opened from, in one word, as the server's return rows write it
 * (features/attribution/server/return-ping.ts): the link's campaign, "email" for one of our
 * links that names none, null for any other link.
 */
export const pageEmailVia = (search: string): string | null => {
  const emailReturn = emailReturnOf(new URLSearchParams(search));
  return emailReturn ? (emailReturn.campaign ?? "email") : null;
};

/**
 * The PostHog session this page is recorded in, or null. `get_session_id()` throws when PostHog
 * never started (no project token, an ad blocker), as at the survey's submit (useSubmitSurvey).
 */
function recordedSessionId(): string | null {
  try {
    const id: unknown = posthog.get_session_id();
    return isPosthogSessionId(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * A minute of active reading: on screen, with a touch, click, wheel or key press in the last 30
 * seconds (useReportEngagementTimers). Our own table only, no GA4 or PostHog event:
 * #report-reactivations posts a returning reader once it arrives
 * (features/attribution/server/reactivation-post.ts), with the recording of this visit when
 * PostHog records it (`session`).
 */
export const trackReportActiveMinute = (reportType: ReportEngagementType, via: string | null) => {
  const session = recordedSessionId();
  persistAnalyticsEvent(
    "report_active_1min",
    { active_seconds: 60, report_type: reportType, via, ...(session ? { session } : {}) },
    60_000
  );
};

/** The survey's Pause (back since Marcus's review of 20.10): where, and how far in. */
export const trackSurveyPause = (qId: string, progress: number) => {
  track("survey_pause", { question_id: qId, progress_pct: progress });
};

export const trackSurveyInvite = (method: string = "email") => {
  track("survey_invite", { method });
};

/* ------------------------------------------------------------------ */
/*  Report Purchase — infrastructure for future Stripe integration    */
/* ------------------------------------------------------------------ */

export interface ReportPurchaseParams {
  /** Revenue amount (required for GA4 monetisation reports). */
  value: number;
  /** ISO currency code, e.g. "EUR" (required for GA4 revenue reports). */
  currency: string;
  /** Unique order/transaction ID for deduplication. */
  transaction_id: string;
  /** Plan / product display name for GA4 ecommerce items[0].item_name. */
  item_name?: string;
  /** Full pricing cluster ID, e.g. "B-US-iOS-google-engaged". */
  pricing_cluster_id?: string;
  /** Elasticity test bucket (A/B/C). */
  base_price_bucket?: string;
  /** A/B experiment group: "A" (static) or "B" (dynamic). */
  experiment_group?: string;
  /** Discount ladder step: 0 = initial, 1–4 = ladder. */
  discount_step?: number;
  /** Country multiplier tier (1–5 or "default"). */
  country_tier?: string;
  /** "iOS" | "Android" | "Desktop". */
  device_type?: string;
  /** Channel that drove the session (utm_source value). */
  traffic_source?: string;
  /** Engagement score 0–80. */
  engagement_score?: number;
  /** Behavioral investment signal bucket. */
  behavioral_bucket?: string;
  /** Original price before discounts. */
  initial_price?: number;
  /** The promo code redeemed at Stripe, and what it took off. */
  promotion_code?: string;
  coupon_percent_off?: number;
  discount_amount?: number;
  /** A staff payer, by the rule that sets `payment.is_test` (checkout-session-status). */
  isTest?: boolean;
  /** "pay_to_start" for a purchase made before the survey; absent for the report's own. */
  journey?: string;
}

export const trackReportPurchase = (params: ReportPurchaseParams) => {
  if (typeof window === "undefined") return;
  if (!isProductionSite()) return;
  /**
   * A `purchase` in the dataLayer becomes a GA4 purchase and then a Google Ads
   * conversion the bidding algorithm optimises on, so one that carried no money
   * must never be pushed. Measured 2026-09-09: 34 of these landed on a single
   * day with `value: 0` — device-matrix test purchases redeemed with a 100%-off
   * code — telling Ads there were 34 sales worth nothing.
   *
   * Two guards, as on the server sibling (`sendGa4PurchaseEvent`): `isTest`
   * catches a staff purchase at any price, and value catches a comp by anyone.
   */
  if (params.isTest) return;
  if (!(params.value > 0)) return;

  // A buyer who declined cookies: only the ad conversion, a cookieless ping Google Ads models.
  // GA4 gets this purchase from the server (sendGa4PurchaseEvent). GA4 keeps one purchase per
  // transaction_id, and when the browser sent a cookieless copy too, GA4 kept that one, which
  // no report shows: 7 of 12 such sales from 15 Oct to 4 Dec never appeared.
  if (!hasConsent("analytics")) {
    trackGoogleAdsPurchaseConversion(params);
    return;
  }

  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    event: "purchase",
    transaction_id: params.transaction_id,
    value: params.value,
    currency: params.currency,
    items: [
      {
        item_name: params.item_name || "LoveIQ Report",
        price: params.value,
        quantity: 1,
      },
    ],
    pricing_cluster_id: params.pricing_cluster_id,
    base_price_bucket: params.base_price_bucket,
    experiment_group: params.experiment_group,
    discount_step: params.discount_step,
    country_tier: params.country_tier,
    device_type: params.device_type,
    traffic_source: params.traffic_source,
    engagement_score: params.engagement_score,
    behavioral_bucket: params.behavioral_bucket,
    initial_price: params.initial_price,
    promotion_code: params.promotion_code,
    coupon_percent_off: params.coupon_percent_off,
    discount_amount: params.discount_amount,
    ...(params.journey ? { journey: params.journey } : {}),
  });

  trackGoogleAdsPurchaseConversion(params);
};

export const trackGoogleAdsPurchaseConversion = (params: ReportPurchaseParams) => {
  if (typeof window === "undefined") return;
  if (!isProductionSite()) return;
  // Every buyer (owner decision, 15 Oct 2026): without advertising consent the banner's
  // denied signal makes it a cookieless conversion ping that Google Ads models. Not on the
  // company's site, which uses no advertising tools.
  if (onCompanySite(location.hostname)) return;

  gtagSend("event", "conversion", {
    send_to: GOOGLE_ADS_PURCHASE_SEND_TO,
    value: typeof params.value === "number" ? params.value : 1.0,
    // `currency` is required and always supplied: getPurchaseAnalytics() in
    // app/api/stripe/checkout-session-status/route.ts returns null unless Stripe
    // gave one. The old `|| "MXN"` fallback was unreachable, but it sat in the
    // path that reports conversion VALUE to Google Ads — where a wrong currency
    // silently rescales every bid target — so it is not a default worth keeping.
    currency: params.currency,
    transaction_id: params.transaction_id || "",
  });
};

/* ============================================================ */
/*  Phase B.1 — Report-page funnel events                       */
/* ============================================================ */

export const trackReportChapterMenuOpened = (params: {
  archetype?: string | null;
  active_section_id?: string | null;
}) => {
  const payload = {
    ...(params.active_section_id ? { active_section_id: params.active_section_id } : {}),
    ...(params.archetype ? { archetype: params.archetype } : {}),
  };
  track("report_chapter_menu_opened", payload);
  persistAnalyticsEvent("report_chapter_menu_opened", payload);
};

/**
 * How the plan picker was closed. `not_ready`: its "Not ready to unlock yet", which a EUR 1.99
 * holder gets in place of the × (28.10), and which opens the full report's exit page.
 */
export type PaywallDismissSource =
  "backdrop" | "close_button" | "escape" | "browser_back" | "not_ready";

export const trackPaywallDismissed = (params: {
  source: PaywallDismissSource;
  view_duration_ms: number;
  archetype?: string | null;
}) => {
  const payload = {
    source: params.source,
    view_duration_ms: Math.max(0, Math.round(params.view_duration_ms)),
    ...(params.archetype ? { archetype: params.archetype } : {}),
  };
  track("paywall_dismissed", payload);
  persistAnalyticsEvent("paywall_dismissed", payload, payload.view_duration_ms);
};

export const trackScrollPaywallDismissed = (params: {
  source: PaywallDismissSource | "scroll_modal_close";
  view_duration_ms: number;
  scroll_depth_pct?: number;
}) => {
  const payload = {
    source: params.source,
    view_duration_ms: Math.max(0, Math.round(params.view_duration_ms)),
    ...(typeof params.scroll_depth_pct === "number"
      ? { scroll_depth_pct: params.scroll_depth_pct }
      : {}),
  };
  track("scroll_paywall_dismissed", payload);
  persistAnalyticsEvent("scroll_paywall_dismissed", payload, payload.view_duration_ms);
};

/**
 * The report's guided tour (features/report/logic/guidedTour.ts). Figma's spec card
 * (1755:1276) names the events: started, each stop viewed, back, skipped, completed and
 * replayed; `tour_left` is the reader leaving the page with the tour still up. Every one
 * goes to PostHog. Only a FIRST run's start and end are stored against the submission,
 * with each replay: the route stores at most 20 events a minute per submission, shared
 * with `begin_checkout`, and a reader clicking through five stops would spend a quarter of
 * that on step views. So the stored end carries the run itself instead: whose tour it was
 * (`audience`) and, per stop reached, its time and its Back presses (`stops`), which is
 * what the AP Report page's tour table is counted from. `stops` goes to PostHog and our
 * own table only: GA4 takes flat parameters.
 */
export const trackTourStarted = (params: {
  trigger: TourTrigger;
  audience: TourAudience;
  steps: number;
}) => {
  const payload = { trigger: params.trigger, audience: params.audience, steps: params.steps };
  track("tour_started", payload);
  if (params.trigger === "auto") persistAnalyticsEvent("tour_started", payload);
};

/** A run's stops as they are sent: whole milliseconds, never below zero. */
const tourStops = (stops: TourStopSummary[]) =>
  stops.map((s) => ({ id: s.id, ms: Math.max(0, Math.round(s.ms)), back: s.back }));

export const trackTourStepViewed = (params: {
  trigger: TourTrigger;
  n: number;
  id: TourStepId;
  steps: number;
}) => {
  track("tour_step_viewed", {
    trigger: params.trigger,
    n: params.n,
    id: params.id,
    steps: params.steps,
  });
};

export const trackTourBack = (params: { trigger: TourTrigger; to: number; steps: number }) => {
  track("tour_back", { trigger: params.trigger, to: params.to, steps: params.steps });
};

export const trackTourSkipped = (params: {
  trigger: TourTrigger;
  audience: TourAudience;
  at: number;
  id: TourStepId;
  steps: number;
  source: TourSkipSource;
  duration_ms: number;
  stops: TourStopSummary[];
}) => {
  const payload = {
    trigger: params.trigger,
    audience: params.audience,
    at: params.at,
    id: params.id,
    steps: params.steps,
    source: params.source,
    duration_ms: Math.max(0, Math.round(params.duration_ms)),
  };
  const stops = tourStops(params.stops);
  track("tour_skipped", payload, { stops });
  if (params.trigger === "auto") {
    persistAnalyticsEvent("tour_skipped", { ...payload, stops }, payload.duration_ms);
  }
};

export const trackTourCompleted = (params: {
  trigger: TourTrigger;
  audience: TourAudience;
  steps: number;
  duration_ms: number;
  stops: TourStopSummary[];
}) => {
  const payload = {
    trigger: params.trigger,
    audience: params.audience,
    steps: params.steps,
    duration_ms: Math.max(0, Math.round(params.duration_ms)),
  };
  const stops = tourStops(params.stops);
  track("tour_completed", payload, { stops });
  if (params.trigger === "auto") {
    persistAnalyticsEvent("tour_completed", { ...payload, stops }, payload.duration_ms);
  }
};

/**
 * The page went for good with the tour still up, at stop `at` (V4GuidedTour says when). A
 * beacon both ways: PostHog's queue and an ordinary request may not outlive the page.
 */
export const trackTourLeft = (params: {
  trigger: TourTrigger;
  audience: TourAudience;
  at: number;
  id: TourStepId;
  steps: number;
  duration_ms: number;
  stops: TourStopSummary[];
}) => {
  const payload = {
    trigger: params.trigger,
    audience: params.audience,
    at: params.at,
    id: params.id,
    steps: params.steps,
    duration_ms: Math.max(0, Math.round(params.duration_ms)),
  };
  const stops = tourStops(params.stops);
  track("tour_left", payload, { stops }, { transport: "sendBeacon" });
  if (params.trigger === "auto") {
    persistAnalyticsEvent("tour_left", { ...payload, stops }, payload.duration_ms);
  }
};

/** "Replay the Tour" tapped in the chapter menu. The run it starts logs its own events. */
export const trackTourReplayed = (params: { source: TourReplaySource }) => {
  const payload = { source: params.source };
  track("tour_replayed", payload);
  persistAnalyticsEvent("tour_replayed", payload);
};

/**
 * A/B experiment exposure — fired once per surface when a user is bucketed into
 * an arm. The canonical "entered arm X on surface Y" record (the per-arm
 * denominator). Persisted to `analytics_event` so the experiment is analyzable
 * in the DB, not just GA4.
 */
export const trackExperimentExposure = (params: {
  experiment: string;
  variant: string;
  surface?: string;
}) => {
  const payload = {
    experiment: params.experiment,
    variant: params.variant,
    ...(params.surface ? { surface: params.surface } : {}),
  };
  track("experiment_exposure", payload);
  persistAnalyticsEvent("experiment_exposure", payload);
};

/**
 * The scroll pricing modal became visible. Captures modal impressions.
 */
export const trackScrollPaywallShown = (params: { surface?: string } = {}) => {
  const payload = params.surface ? { surface: params.surface } : {};
  track("scroll_paywall_shown", payload);
  persistAnalyticsEvent("scroll_paywall_shown", payload);
};

/**
 * The flip card was flipped. `to` = which face is now showing.
 */
export const trackExperimentCardFlipped = (params: { to: "pricing" | "archetype" }) => {
  const payload = { to: params.to };
  track("experiment_card_flipped", payload);
  persistAnalyticsEvent("experiment_card_flipped", payload);
};

export const trackLockIconClicked = (params: {
  section_id: string;
  archetype?: string | null;
  plan_needed: "essentials" | "full_report" | "core" | "all_reports";
}) => {
  const payload = {
    section_id: params.section_id,
    plan_needed: params.plan_needed,
    ...(params.archetype ? { archetype: params.archetype } : {}),
  };
  track("lock_icon_clicked", payload);
  persistAnalyticsEvent("lock_icon_clicked", payload);
};

export const trackStickyUnlockClicked = (params: {
  variant: "mobile" | "desktop";
  archetype?: string | null;
  /** The bar said "€10.00 credit applied" (a EUR 1.99 holder's credit) over its button. */
  creditKind?: "initial";
}) => {
  const payload = {
    variant: params.variant,
    ...(params.archetype ? { archetype: params.archetype } : {}),
    ...(params.creditKind ? { credit_kind: params.creditKind } : {}),
  };
  track("sticky_unlock_clicked", payload);
  persistAnalyticsEvent("sticky_unlock_clicked", payload);
  // The sticky bar is the one unlock CTA that never reaches trackPaywallInitiated —
  // hence its own call. It opens the plans since 09.10 (it used to go straight to
  // checkout), but calling that too would count this one tap twice. See
  // trackUnlockClick for why these are the only two places.
  trackUnlockClick("sticky_bar", payload);
};

/** `email`: the share window opened by the full-report email's "Share my report" (`?share=1`). */
export const trackReportShareOpened = (params: {
  source: "sidebar" | "drawer" | "modal" | "email";
}) => {
  const payload = { source: params.source };
  track("report_share_opened", payload);
  persistAnalyticsEvent("report_share_opened", payload);
};

export const trackReferFriendOpened = (params: { source: "sidebar" | "drawer" | "modal" }) => {
  const payload = { source: params.source };
  track("refer_friend_opened", payload);
  persistAnalyticsEvent("refer_friend_opened", payload);
};

export const trackSectionNavigated = (params: {
  section_id: string;
  source: "desktop_sidebar" | "mobile_drawer";
}) => {
  // GA4-only — would 50× the analytics_event row count if persisted.
  track("section_navigated", params);
};

export const trackChapterFeedbackSubmitted = (params: {
  section_id: string;
  feedback: "up" | "down";
  issue?: string;
  has_comment: boolean;
  /**
   * Since 01.10 the thumb stores the rating on its own ("rating"); Send adds the
   * optional message to the same row ("message").
   */
  step?: "rating" | "message";
}) => {
  const payload = {
    section_id: params.section_id,
    feedback: params.feedback,
    has_comment: params.has_comment,
    ...(params.issue ? { issue: params.issue } : {}),
    ...(params.step ? { step: params.step } : {}),
  };
  track("chapter_feedback_submitted", payload);
  persistAnalyticsEvent("chapter_feedback_submitted", payload);
};

/* ============================================================ */
/*  Phase B.2 — Survey funnel events (GA4-only + persisted)     */
/* ============================================================ */

/** One of the question's two guidance rows opened or closed ("info" | "why"). */
export const trackSurveyGuidanceExpanded = (params: {
  question_id: string;
  section: "info" | "why";
  expanded: boolean;
}) => track("survey_guidance_expanded", params);

export const trackSurveyFormError = (params: {
  question_id: string;
  error_kind: "required" | "too_short" | "invalid_email" | "out_of_range" | string;
}) => track("survey_form_error", params);

/**
 * A sheet opened or closed, kept in our own survey_sheet_event as well (Eman, 17 Dec 2026: every
 * click is stored in our tables, not only PostHog), under the survey's session id, as the survey's
 * own tracking keeps each question (app/api/survey-sheet-event). A string beacon, as
 * pingFunnelEvent's, so a close the page leaves on still arrives; the route stores nothing for our
 * own probes. Called after track(), and never in its way: a lost row costs the reader nothing.
 */
const persistSurveySheetEvent = (row: {
  sheet: SurveySheetId | MicroRewardApId | "missOut";
  question_id: string;
  event: "shown" | "closed";
  via?: string;
  outcome?: OptInSheetOutcome;
  ticked?: boolean;
  ms_open?: number;
}) => {
  try {
    if (typeof window === "undefined") return;
    const csrf = getCsrfToken();
    const sessionId = getSessionId();
    if (!csrf || !sessionId) return;
    const url = "/api/survey-sheet-event";
    const payload = JSON.stringify({ ...row, session_id: sessionId, _csrf: csrf });
    if (navigator.sendBeacon) {
      if (navigator.sendBeacon(url, payload)) return;
    }
    fetch(url, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
      body: payload,
    }).catch(() => {
      /* best-effort */
    });
  } catch {
    // The row is lost; the reader and PostHog lose nothing.
  }
};

/**
 * The consent page of the version of "Skip the landing page" with no wizard (Mark, 30 Dec 2026),
 * which comes once the survey has asked the name: shown, and agreed to. A reader shown it who
 * doesn't agree left with every question answered. PostHog and GA4 only: AP's consent card
 * (`consent_view`) is the page between the wizard and the questions.
 */
export const trackLateConsent = (step: "shown" | "agreed") => {
  track(`survey_late_consent_${step}`);
};

/**
 * The marketing opt-in's "Sure you want to miss out?" sheet opened: the reader answered
 * No on the last question (16015) and moved on (features/survey/optInSheet.ts). Once per
 * run. PostHog and GA4, and our own survey_sheet_event as `missOut` (persistSurveySheetEvent).
 */
export const trackOptInSheetShown = () => {
  optInSheetOpenedAt = Date.now();
  track("survey_optin_sheet_shown", { question_id: "16015" });
  persistSurveySheetEvent({ sheet: "missOut", question_id: "16015", event: "shown" });
};

/**
 * When the miss-out sheet opened on this page, for how long it stayed open (`ms_open`, as the
 * sheets between questions send). The sheet never stays open across a reload, so a close always
 * follows its own opening here (AP-Analytics, 25 Nov 2026: timing from the two events' times
 * could pair a person's show in one run with a close in another).
 */
let optInSheetOpenedAt: number | null = null;

/**
 * How the sheet closed: "yes" (the reader opted in after all), "not_now" (the No stands)
 * or "dismissed" (closed without a choice: `via` says how), and how long it was open. The
 * outcome is the reader's marketing choice, so it goes to PostHog only, like an answer
 * (trackLandingCardAnswer); GA4 sees only that the sheet closed. Our own survey_sheet_event
 * keeps all of it, as it keeps the answers.
 */
export const trackOptInSheetClosed = ({
  outcome,
  via,
}: {
  outcome: OptInSheetOutcome;
  via?: OptInSheetDismissVia | "back";
}) => {
  const msOpen = optInSheetOpenedAt === null ? null : Date.now() - optInSheetOpenedAt;
  optInSheetOpenedAt = null;
  track(
    "survey_optin_sheet_closed",
    { question_id: "16015" },
    { outcome, ...(via ? { via } : {}), ...(msOpen === null ? {} : { ms_open: msOpen }) }
  );
  persistSurveySheetEvent({
    sheet: "missOut",
    question_id: "16015",
    event: "closed",
    outcome,
    ...(via ? { via } : {}),
    ...(msOpen === null ? {} : { ms_open: msOpen }),
  });
};

/**
 * A sheet between questions opened (features/survey/surveySheets.ts): which one, over which
 * question. Once per run each. PostHog and GA4, and our own survey_sheet_event under the
 * survey's session (persistSurveySheetEvent). AP measures the sheets through its question funnel,
 * before and after each switch goes on. Mark's six micro-rewards send it too, under their own ids
 * (microReward1-6, features/survey/survey2/microRewards.ts): the statistics shown over a question.
 */
export const trackSurveySheetShown = (params: {
  sheet: SurveySheetId | MicroRewardApId;
  question_id: string;
}) => {
  track("survey_sheet_shown", params);
  persistSurveySheetEvent({ ...params, event: "shown" });
};

/**
 * How it closed: `via` (Keep going, the scrim, Esc, a swipe, Back, a full screen's Previous),
 * how long it was open, and `ticked`: for the State of Desire sheet whether its box was ticked,
 * for the premium survey upsell whether premium was picked when Next was pressed (its
 * click-through; nothing is sold). Those go to PostHog, not GA4, which sees only that it closed;
 * our own survey_sheet_event keeps all of it. A micro-reward's statistics close the same way,
 * `via` "timer" when their 4 seconds ran out (EchoCloseVia).
 */
export const trackSurveySheetClosed = (
  params: { sheet: SurveySheetId | MicroRewardApId; question_id: string },
  detail: { via: SurveySheetCloseVia | EchoCloseVia; ms_open: number; ticked?: boolean }
) => {
  track("survey_sheet_closed", params, detail);
  persistSurveySheetEvent({ ...params, ...detail, event: "closed" });
};

export const trackWizardSlideAdvanced = (params: {
  from_slide: number;
  to_slide: number;
  direction: "next" | "previous";
  /** Only on a pay-to-start wizard (four of the six slides, or five); absent means the six. */
  wizard_variant?: PayToStartWizard;
}) => {
  track("wizard_slide_advanced", params);
  persistAnalyticsEvent("wizard_slide_advanced", params);
};

/**
 * The wizard's report map (slide 2) moving between its overview (step 0) and its four
 * deep-dive tiles (steps 1-4). Its own event so wizard_slide_advanced keeps meaning
 * "the wizard moved to another slide", 0-5, as the digests read it.
 */
export const trackWizardMapStep = (params: {
  from_step: number;
  to_step: number;
  control: "next" | "previous" | "continue" | "back";
}) => {
  track("wizard_map_step", params);
  persistAnalyticsEvent("wizard_map_step", params);
};

/**
 * The wizard's Skip Intro, from the slide (0-5) it was pressed on, and on the map (slide
 * 2) from which of its steps. Its own event: wizard_slide_advanced means "moved to slide
 * 0-5" to the digests, and a skip goes to no slide.
 */
export const trackWizardSkipped = (params: {
  from_slide: number;
  map_step?: number;
  /** Only on a pay-to-start wizard; absent means the six. */
  wizard_variant?: PayToStartWizard;
}) => {
  track("wizard_skipped", params);
  persistAnalyticsEvent("wizard_skipped", params);
};

/**
 * Reading per report chapter, saved by chapterStats.ts. To our own table only, never GA4
 * or PostHog: these rows describe someone reading a report about their sex life.
 */
export const persistReportChapterStats = (metadata: {
  archetype?: string;
  report_layout?: ReportLayout;
  chapters: Record<string, Record<string, number>>;
}) => persistAnalyticsEvent("report_chapter_stats", metadata);

export const trackSurveyConfirmationCtaClicked = (params: {
  cta: "view_report" | "back" | string;
}) => {
  track("survey_confirmation_cta_clicked", params);
  persistAnalyticsEvent("survey_confirmation_cta_clicked", params);
};

/* ============================================================ */
/*  Phase B.3 — Landing page events (GA4-only)                  */
/* ============================================================ */

export const trackFaqExpanded = (params: { question_index: number; question_text_hash: string }) =>
  track("faq_expanded", params);

/**
 * The presenter video: the video page's hero (round 4's arm `video`, round 3's `white_video`)
 * and the new page's film card (`pain_point`). The arm is not a
 * param: it rides on every event as the `landing_variant` super-property, so these
 * say only what the video did. A tap on play is counted at once (`hero_video_tap`, the
 * click-through, since 29.10); a play when frames start, so a start that fails is an
 * error below rather than a play. `replay` separates a second watch from a first.
 */
export const trackHeroVideoTap = (params: { replay: boolean }) => track("hero_video_tap", params);

export const trackHeroVideoPlay = (params: { replay: boolean }) => track("hero_video_play", params);

/**
 * A film that would not start after a tap: `reason` is the rejected play()'s error name,
 * `media-error-<code>`, `paused-before-playing`, `timeout`, or `abandoned` (below).
 * Without it a broken file or codec reads in PostHog as visitors not tapping. `video` is
 * always `full` since the silent loop went (29.10), kept so old and new events read alike.
 */
export const trackHeroVideoError = (params: { video: "full"; reason: string }) =>
  track("hero_video_error", params);

/**
 * A start still waiting for its first frame when the visitor left: the error above with
 * reason `abandoned`. A beacon, because it is sent as the page goes, after PostHog has
 * emptied its own queue.
 */
export const trackHeroVideoAbandoned = () =>
  track("hero_video_error", { video: "full", reason: "abandoned" }, undefined, {
    transport: "sendBeacon",
  });

export const trackHeroVideoProgress = (params: { percent: 25 | 50 | 75; replay: boolean }) =>
  track("hero_video_progress", params);

export const trackHeroVideoComplete = (params: { replay: boolean }) =>
  track("hero_video_complete", params);

export const trackHeroVideoPaused = (params: { current_time_sec: number }) =>
  track("hero_video_paused", params);

export const trackHeroVideoResumed = (params: { current_time_sec: number }) =>
  track("hero_video_resumed", params);

export const trackTestimonialAdvanced = (params: {
  from_index: number;
  to_index: number;
  direction: "next" | "previous";
}) => track("testimonial_advanced", params);

export const trackLandingSectionViewed = (params: { section_id: string }) =>
  track("landing_section_viewed", params);

export const trackFooterLinkClicked = (params: { href: string; label: string }) =>
  track("footer_link_clicked", params);

/* ============================================================ */
/*  Phase B.4 — Invite / share events                           */
/* ============================================================ */

export const trackInviteModalDismissed = (params: {
  shared_methods: string[];
  view_duration_ms: number;
}) => {
  const payload = {
    shared_methods: params.shared_methods,
    view_duration_ms: Math.max(0, Math.round(params.view_duration_ms)),
  };
  track("invite_modal_dismissed", payload);
  persistAnalyticsEvent("invite_modal_dismissed", payload, payload.view_duration_ms);
};

export const trackInviteLinkCopied = (params: { source: "social" | "card" | string }) =>
  track("invite_link_copied", params);

/* ============================================================ */
/*  Phase B.5 — Checkout return events                          */
/* ============================================================ */

export const trackCheckoutReturnViewed = (params: {
  status: "success" | "failed" | "pending";
  plan?: string;
}) => {
  track("checkout_return_viewed", params);
  persistAnalyticsEvent("checkout_return_viewed", params);
};

export const trackCheckoutRetryClicked = (params: { failure_reason?: string }) => {
  track("checkout_retry_clicked", params);
  persistAnalyticsEvent("checkout_retry_clicked", params);
};

export const trackCheckoutAbandonedReturn = (params: { failure_reason?: string }) => {
  track("checkout_abandoned_return", params);
  persistAnalyticsEvent("checkout_abandoned_return", params);
};

/* ============================================================ */
/*  Phase D — UX quality signals (used by uxSignals.ts)         */
/* ============================================================ */

export const trackScrollDepth = (
  bucket: 25 | 50 | 75 | 100,
  params: { pathname: string; max_scroll_pct: number }
) => {
  const eventName = `scroll_depth_${bucket}` as const;
  track(eventName, params);
  persistAnalyticsEvent(eventName, params);
};

export const trackRageClick = (params: {
  pathname: string;
  target_selector: string;
  click_count: number;
  window_ms: number;
  /** Set when the tap was inside a locked paywall surface (`data-paywall-locked`). */
  paywall_locked?: string;
}) => {
  // Every recording with a `rage_click` is watched by an AI reviewer, a Google model
  // (features/ux-review/server/scanners.ts). The Libido Blueprint's recordings show its answers,
  // so there the click has a name of its own.
  track(onCompanySite(location.hostname) ? "libido_blueprint_rage_click" : "rage_click", params);
  persistAnalyticsEvent("rage_click", params);
};

export const trackDeadClick = (params: {
  pathname: string;
  target_selector: string;
  /**
   * Which of the two things this was. `disabled_control` is a control that
   * looks live and does nothing; `non_interactive` is a tap on prose or a
   * container, which is 95% of the volume and mostly just reading.
   */
  reason?: "disabled_control" | "non_interactive";
  /**
   * How many times this selector had been dead-tapped in this pageview when the
   * event fired. 1 on the first, 3 on the repeat — the signal that separates a
   * reader who kept trying from a thumb resting on a paragraph.
   */
  repeat_count?: number;
  /** Set when the tap was inside a locked paywall surface (`data-paywall-locked`). */
  paywall_locked?: string;
}) => track("dead_click", params);

/**
 * What `cta_seen` names: a locked report chapter's unlock offer, the landing hero's media
 * in each arm of the landing test (the presenter video or question 1), or the landing's
 * sticky bar sliding in. The arm is not a param: it rides on `landing_variant`. Since the
 * slimmed report (16.10) Part II has two offers of its own, counted apart so
 * `locked_chapter` still means a chapter's: the Summary's gate card and the archetype
 * card's dimension lock.
 */
export type CtaSeen =
  | "locked_chapter"
  | "summary_gate"
  | "archetype_card_lock"
  | "hero_video"
  | "hero_card"
  | "sticky_bar";

/**
 * A call to action came into view: half of it inside the viewport, the first time on this
 * page (features/analytics/useCtaSeen.ts). PostHog only. `locked_card_price_shown` cannot
 * answer "did they see it": it fires when a locked report loads, wherever the card sits.
 * On the landing it is the denominator for "of the people who saw it": since the condensed
 * phone hero (2026-10-14) the media is on most phones' first screen, not all, and a visitor
 * can leave before it renders, so a page view still does not mean it was seen.
 */
export const trackCtaSeen = (params: { cta: CtaSeen }) => track("cta_seen", params);

/**
 * The cookie banner came up (shared/ui/consent/ConsentBanner.tsx): once per page load while the
 * visitor hasn't answered. With consent_banner_answer it gives the banner's reach in
 * AP-Analytics (Landing page, Cookie banner): of the people who saw it, how many answered it and
 * how many chose Accept all, both halves counted in PostHog.
 */
export const trackConsentBannerShown = () => track("consent_banner_shown");

/** An answer to the cookie banner or its settings, as the consent log stores it (`choice`). */
export const trackConsentAnswer = (choice: "accept_all" | "reject_all" | "custom") =>
  track("consent_banner_answer", { choice });

/**
 * A tap on question 1's scale on a landing card (hero or closing), including a change of
 * mind. Without it a visitor who answers on the card and leaves is invisible: the answer is
 * only saved to the browser until the survey starts. `value` is the point picked (1-7), sent
 * to PostHog only, by owner decision (DPIA §6, 2026-10-13): question 1 rates the reader's sex
 * life, special-category data, which GA4 is not given. `changed`: a pick was already there
 * (an earlier tap, or a saved draft). `question`: the survey question the card asks, sent
 * with the value to PostHog only, since 26 Nov 2026, when the pain-point page's version C
 * began asking Q10003 where every other card asks Q01002: without it, a value would not
 * say which question it answers.
 */
export const trackLandingCardAnswer = ({
  value,
  question,
  ...params
}: {
  location: "hero" | "footer";
  changed: boolean;
  value: number;
  question: string;
}) => track("landing_card_answer", params, { value, question });

/**
 * The landing pages' sections, top to bottom (`data-landing-section` on each root): the
 * video page's, then the new page's own (round 4's pain_point), which also reuses
 * archetypes, testimonials, foundation, faq, closing_cta and footer.
 */
export type LandingSection =
  | "trust_strip"
  | "discover"
  | "vocab"
  | "find_out"
  | "wow_stats"
  | "result_teaser"
  | "archetypes"
  | "testimonials"
  | "foundation"
  | "faq"
  | "closing_cta"
  | "footer"
  | "trust_band"
  | "how_it_works"
  | "pain_points"
  | "promise"
  | "words"
  | "stats";

/**
 * How far down the landing a visitor got, section by section: once per section per page,
 * when part of it reaches the top half of the screen or all of it is on screen, or it was
 * scrolled past before the page's script ran (LandingSectionsSeen). The hero has none:
 * every landing_page_view starts there.
 */
export const trackSectionSeen = (params: { section: LandingSection }) =>
  track("section_seen", params);

/**
 * How long a landing section was in view (LandingSectionsSeen): at least half of it on screen,
 * or across the middle of the screen, while the tab showed. `visible_ms` is only the time not
 * sent before, so a page's events add up to its time. A beacon, because it is often sent as
 * the page goes, after PostHog has emptied its own queue.
 */
export const trackSectionTime = (params: {
  section: LandingSection | "hero";
  visible_ms: number;
}) => track("section_time", params, undefined, { transport: "sendBeacon" });

export const trackTabHidden = (params: { pathname: string; visible_ms: number }) =>
  track("tab_hidden", params);

export const trackTabVisible = (params: { pathname: string; hidden_ms: number }) =>
  track("tab_visible", params);
