/**
 * One person's journey, assembled server-side.
 *
 * Answers "where did this person come from, which experiments were they in, and
 * what did they do" for a single submission, so the Slack notifications can say
 * something useful instead of a name and a question count.
 *
 * PRIVACY BOUNDARY — this module must never return survey answer content or
 * scoring detail. The survey collects Article 9 special-category data (sexual
 * health), and its output is bound for Slack, a US processor whose registered
 * data categories are recorded in docs/compliance/ROPA.md. Journey means pages,
 * arms, timings and money. This module carries NO archetype at all — the purchase
 * ping already sources the archetype name itself, and the privacy test asserts it
 * never arrives through here.
 *
 * Reliability note: `report_price_quote`, `survey_submission`, `personal_report` and
 * `payment` are written server-side, so their fields are always present.
 * `analytics_event` rows come from the reader's browser (no longer consent-gated
 * since 2026-09-18, features/analytics/client.ts), so its milestones are
 * best-effort and a missing one means "not recorded", not "did not happen".
 */

import { supabaseFetch } from "@features/admin/server/supabase";
import { isStaffEmail } from "@shared/env/staff-email";
import { isCrawler } from "@shared/http/bot-user-agent";
import logger from "@shared/observability/logger";
import { classifyTraffic, readGateRevealStamp, readStampedArms, type TrafficInfo } from "./traffic";
import type { GateArmStamp } from "@shared/experiments/gatePriceArm";
import type { InitialGiftArm } from "@shared/experiments/initialGiftArm";
import { PRICE_TEST_END_AT } from "@features/checkout/server/reportPurchase";
import { PAY_TO_START_JOURNEY, isPayToStartTracker } from "@features/pay-to-start/logic/journey";
import { offerDefinitionOf } from "@features/pay-to-start/logic/offer";
import { INITIAL_UNLOCK_GIFT } from "@features/report/logic/initialUnlockGate";
import { CHOOSE_PRICE_CUSTOM_MAX_CENTS } from "@features/report/logic/choosePrice";
import { CONSENT_TERMS_VERSION_SURVEY_2 } from "@features/survey/server/server";
import { TODAY_DETAILS_SINCE } from "@features/survey/survey2/details";
import {
  isDetailsQuestionsArm,
  type DetailsQuestionsArm,
} from "@shared/experiments/detailsQuestionsArm";

/**
 * `payment.metadata.source` on the free full report an unlock-feedback answer grants
 * (UNLOCK_FEEDBACK_SOURCE in features/unlock-feedback/server/grant.ts, which imports
 * fulfillment, which imports this file; journey.test.ts holds the two equal).
 */
const UNLOCK_FEEDBACK_SOURCE = "unlock_feedback";

/** A EUR 0 (or test) unlock: E07's gift, the feedback grant, a 100% code, or the team's own. */
export type FreeUnlock = "gift" | "feedback" | "chosen" | "code" | "test";

/**
 * What the price page's payment was: money, or one of the unlocks that took none. Never "gift" or
 * "feedback": those are ours to give, not the reader's to pay (`paywallPaymentOf`).
 */
export type PaywallPaymentKind = "money" | FreeUnlock;

/**
 * The price page's payment, for the rail's "Paywall paid [Amount]" (Marcus, #all-loveiq,
 * 9 Dec 2026): the amount even when it is EUR 0, and what kind of payment it was.
 */
export interface PaywallPayment {
  amount: number;
  currency: string;
  kind: PaywallPaymentKind;
}

/** The tour's own events: any of them means the reader met the Report Tutorial. */
const TUTORIAL_EVENTS = new Set(["tour_started", "tour_completed", "tour_skipped", "tour_left"]);

/** The tour's ends that pass it. `tour_left` is a reader gone midway. */
const TOUR_PASSED_EVENTS = new Set(["tour_completed", "tour_skipped"]);

export interface JourneyArms {
  /** Raw stored values — "white" | "white_prev" | "control" | null etc. Label via labels.ts. */
  landing: string | null;
  survey: string | null;
  pricing: string | null;
  paywall: string | null;
}

export interface SubmissionJourney {
  submissionId: number;
  firstName: string | null;
  /** Already masked (a***@example.com). The raw address never leaves this module. */
  emailMasked: string | null;
  /**
   * One of ours — `isStaffEmail`, the rule that sets `payment.is_test` — so the
   * message says "[internal]" rather than leaving the team to guess from a mask.
   */
  internal: boolean;
  arms: JourneyArms;
  traffic: TrafficInfo;
  /** Frozen on the quote at pricing time — "Desktop" | "iOS" | "Android". */
  device: string | null;
  /**
   * Pricing country tier, NOT an IP geolocation: it is derived from the visitor's
   * own answer to the country question (falling back to their profile), so it is
   * self-reported.
   */
  /**
   * The visitor's own country answer (falling back to their profile). This is
   * what a reader actually wants — `countryTier` is a pricing band derived from
   * it, and showing only the band put "tier_1" on screen where "Germany" was
   * already known. A Survey 2.0 run begun since 19 Dec 2026 was asked none: its answer is
   * the network's (countryLabel).
   */
  country: string | null;
  countryTier: string | null;
  timings: {
    /** Client-measured survey wall time. */
    durationMs: number | null;
    startedAt: string | null;
    completedAt: string | null;
    /** completedAt → purchasedAt, when they bought. */
    msToPurchase: number | null;
    /** checkoutStartedAt → purchasedAt: how long they hesitated on the Stripe page. */
    msCheckoutHesitation: number | null;
    /**
     * Measured time spent reading the report — see {@link measureReportDwellMs}.
     *
     * Was a floor off the furthest `report_engagement_*` milestone (1/5/10 min)
     * until 2026-09-18, which is why every message said "1+ min": 79% of readers
     * who record any milestone record only that first one. `report_session.ended_at`
     * is the obvious home for a real duration and is still never written (0 of
     * 11,230 rows), so this is measured from the event stream instead.
     *
     * Consent-gated, like every other `analytics_event` row: null means "not
     * recorded", never "they left immediately". Callers must render the
     * difference, because a reader who declined analytics looks identical to one
     * who bounced.
     */
    reportDwellMs: number | null;
    /**
     * Time in the report since the moment asked for (`buildSubmissionJourney`'s
     * `dwellSince`, a reactivation's return): see {@link measureReportDwellSinceMs}.
     * Absent unless asked for; null means not recorded, as above.
     */
    dwellSinceMs?: number | null;
    /**
     * When the reader last read before that moment: the newest minute of reading stamped before
     * it, active (`report_active_1min`) or, before that existed, on screen
     * (`report_engagement_1min`). Absent unless asked for; null when none was recorded.
     */
    lastReadAt?: string | null;
  };
  milestones: {
    reportViewedAt: string | null;
    /**
     * The first paywall the reader met: the price page's own stamp
     * (`personal_report.initial_gate_seen_at`) or view event, the quote's `paywall_reached_at`,
     * or `paywall_initiated`, whichever came first.
     */
    paywallInitiatedAt: string | null;
    checkoutStartedAt: string | null;
    purchasedAt: string | null;
    /**
     * When the reader met the Report Tutorial: the first of the tour's own events (started,
     * completed, skipped, left). Absent from journeys built before the rail had the step.
     */
    tutorialAt?: string | null;
    /** When the reader finished or skipped the tour, which the rail's "Report unlocked" asks for. */
    tourPassedAt?: string | null;
  };
  money: {
    plan: string | null;
    /** The price the reader was shown for the plan they bought, in major units. */
    amount: number | null;
    currency: string;
  } | null;
  /**
   * The purchase took no money: every succeeded payment was €0 (a 100% coupon) or
   * `is_test`. `purchased_at` is stamped for both, and 9 of the 12 messages that
   * had ever reached "Paid" by 2026-10-06 were exactly this. False unless a
   * payment row says so — a failed or empty lookup must never relabel a real sale.
   */
  noMoneyTaken: boolean;
  /** How many plan quotes exist — a rough proxy for paywall exposure. */
  quoteCount: number;
  /**
   * Paid before the survey (pay to start, /sexual-archetype): no landing arm and no
   * quote, and the purchase comes from its payment row. Absent means no.
   */
  payToStart?: boolean;
  /**
   * Which page they paid on, from that payment ("pre" is /sexual-archetype/initial; a row
   * from before the offers reads as the full one). Set only when a pay-to-start payment
   * claimed the survey: what makes it pay to start's in AP-Analytics too.
   */
  payToStartOffer?: "full" | "pre";
  /**
   * Stamped into the EUR 1.99 gate's cohort by the survey's own submit
   * (`personal_report.initial_gate_cohort_at` within GATE_STAMPED_AT_SUBMIT_MS of it): a free
   * survey whose report waits behind the EUR 1.99 page. Written before the survey replies,
   * so it is there at post time.
   */
  gateCohort?: boolean;
  /**
   * The reader's half of Mark's 50/50 of the EUR 1.99 page, off the survey's own stamp
   * (readGateRevealStamp): `reveal` meets his page with the Core Archetype, `control` today's
   * page; in the price test that replaced it, `choose` picks the price, `fixed` meets today's
   * page. Absent when nothing is stamped. Read from the row, so every edit of the message keeps it.
   */
  gateRevealArm?: GateArmStamp;
  /**
   * The E07 gift email's arm (`personal_report.initial_gift_arm`): `gift` was given the Core
   * Archetype free a day after the EUR 1.99 page stopped them, `holdout` was held out. Absent
   * until the cron draws it, and for anyone who paid first: they are in neither arm.
   */
  giftArm?: InitialGiftArm;
  /**
   * The money taken, one entry per succeeded payment above EUR 0 that is no test, oldest first,
   * with when it was paid (`payment_date_time`): a reactivation post places each against the visit.
   */
  paid?: Array<{ amount: number; currency: string; at?: string | null }>;
  /** The EUR 0 unlocks on the report, when nothing was paid, each kind once. */
  freeUnlocks?: FreeUnlock[];
  /**
   * The price page's payment (`metadata.plan` "initial"), else the earliest succeeded payment,
   * EUR 0 and tests included, an unlock we gave left out. Absent when nothing else succeeded.
   */
  paywallPayment?: PaywallPayment;
  /**
   * What a checkout was opened at, for a reader who has not paid: the price page's latest pay
   * click above EUR 0 (`initial_gate_cta_click`), else the checkout quote's price. Absent when
   * neither knows.
   */
  checkoutAmount?: { amount: number; currency: string };
  /**
   * The email links they came back through, oldest first: the link's `utm_campaign`, null
   * for a link that carries only `from=email` (the report-ready, purchase and invite emails).
   * `email_return` events from the report page, plus the unlock-feedback answer, whose page
   * is not the report.
   */
  emailReturns?: Array<{ campaign: string | null; at: string }>;
  /**
   * PostHog `$session_id` captured at submit, or null. Null is the ordinary case for
   * anything submitted before 2026-08-27, and for a visitor whose replay never ran
   * (no project token, ad blocker, sampled out) — so a reader must treat "no link"
   * as "no recording", not as an error.
   */
  recordingSessionId: string | null;
  /**
   * They ticked the State of Desire sheet's box ("Email me a 5€ off code"), off the row's
   * consent stamp, so every rebuild of the message keeps saying so. Absent means no.
   */
  stateOfDesireTicked?: boolean;
  /**
   * A Survey 2.0 run, off the terms version its submission recorded, so every rebuild of the
   * message counts its questions out of Survey 2.0's total. Absent means the classic survey.
   */
  survey2?: boolean;
  /**
   * The version of the test of Survey 2.0's last questions the run was asked
   * (survey_submission.details_arm): its count is out of that version's screens. Absent means
   * today's details page or the classic survey.
   */
  details?: DetailsQuestionsArm;
}

/**
 * How a message names the country: the reader's own answer, or, for a Survey 2.0 run begun since
 * its details page stopped asking it (TODAY_DETAILS_SINCE), the one its network gave.
 */
export function countryLabel(journey: Pick<SubmissionJourney, "survey2" | "timings">): string {
  const startedAt = journey.timings.startedAt;
  return journey.survey2 && startedAt && Date.parse(startedAt) >= Date.parse(TODAY_DETAILS_SINCE)
    ? "Country (from network)"
    : "Country (self-reported)";
}

interface SubmissionRow {
  id: number;
  session_id: string | null;
  start_date_time: string | null;
  created_date_time: string | null;
  status: string | null;
  duration_ms: number | null;
  utm_tracker: string | null;
  posthog_session_id: string | null;
  /** When the State of Desire box was ticked; absent on rows read before its migration. */
  state_of_desire_opt_in_at?: string | null;
  terms_version?: string | null;
  /** The version of the test of Survey 2.0's last questions the run was asked: a, b or null. */
  details_arm?: string | null;
  app_user: {
    email: string | null;
    first_name: string | null;
    user_profile: { location_primary: string | null } | null;
  } | null;
}

interface QuoteRow {
  plan: string | null;
  experiment_group: string | null;
  base_price_bucket: string | null;
  forced_paywall_arm: string | null;
  device_type: string | null;
  country_tier: string | null;
  current_price: number | string | null;
  currency: string | null;
  purchased_at: string | null;
  checkout_started_at: string | null;
  paywall_reached_at: string | null;
}

/** A succeeded payment, reduced to whether money changed hands. */
interface PaymentRow {
  amount: number | string | null;
  is_test: boolean | null;
  payment_date_time: string | null;
  currency: string | null;
  metadata: {
    journey?: unknown;
    plan?: unknown;
    offer?: unknown;
    gifted?: unknown;
    source?: unknown;
    priceOption?: unknown;
  } | null;
}

/** A report-page arrival from an email link (`email_return`, written by the report page). */
interface EmailReturnRow {
  event_time: string;
  metadata: { campaign?: unknown } | null;
}

interface AnalyticsRow {
  event_type: string;
  event_time: string;
}

/** The price page's pay click: the amount the reader chose, in cents. */
interface GateClickRow {
  metadata: { amount_cents?: unknown } | null;
}

/** The report's price-page stamps and the E07 arm. */
interface PersonalReportRow {
  initial_gate_cohort_at: string | null;
  initial_gift_arm?: string | null;
  initial_gate_seen_at?: string | null;
}

/** Server-side proof that the report was opened, via report_session. */
interface ReportSessionRow {
  started_at: string | null;
  ended_at: string | null;
  user_agent?: string | null;
}

/** Local copy of the masking rule so the raw address is never returned to callers. */
function mask(email: string | null | undefined): string | null {
  if (!email?.trim()) return null;
  // Index-based, not `^(.).+(@.+)$`: that pattern needs TWO characters before
  // the `@`, so `a@b.com` never matched and `.replace` handed the address back
  // verbatim — the helper returning exactly what it exists to withhold. 3 of
  // 1,961 live users have a one-character local part. Anything with no local
  // part or no `@` is never echoed at all.
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at < 1) return "***";
  return `${trimmed.slice(0, 1)}***${trimmed.slice(at)}`;
}

function toNumber(value: number | string | null): number | null {
  if (value === null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function msBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const a = new Date(from).getTime();
  const b = new Date(to).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const diff = b - a;
  // A negative interval means clock skew or an out-of-order write; report nothing
  // rather than a nonsense "-3 min".
  return diff >= 0 ? diff : null;
}

/**
 * A gap this long ends a sitting. Someone who opens the report at lunch and comes
 * back in the evening read it twice — summing the two sittings answers "how long
 * did they spend in there", where a bare last-minus-first would answer "8h".
 */
export const REPORT_IDLE_GAP_MS = 30 * 60_000;

/**
 * Below this, report nothing — but ONLY when no session was properly closed.
 *
 * Opening the report fires a burst of events inside a second or two — the
 * server-side `report_session` row, `locked_card_price_shown`, `report_viewed`.
 * Submission #2112 is the whole of one real reader's stream: opened at
 * 15:26:04.6, two events by 15:26:06.2, then silence. Measuring that span gives
 * "2s", which reads in #incoming-surveys as "bounced instantly" when all it
 * actually says is "the page loaded".
 *
 * One minute because that is where the instrumentation's own first heartbeat is:
 * anyone who stays a minute leaves a `report_engagement_1min` row, so at or above
 * a minute there is always purpose-built evidence, and below it there is only the
 * load burst.
 *
 * A CLOSED SESSION IS EXEMPT, since 2026-09-19. The beacon fires when the reader
 * actually leaves, so a short span stops being an artifact and becomes a fact:
 * #2130 spent 34 seconds and #2131 spent 18, both with closed sessions, and both
 * rendered an em dash that hid a real bounce. The floor exists to distrust a
 * measurement nobody took — not to throw away one we did.
 */
export const MIN_MEASURABLE_DWELL_MS = 60_000;

/**
 * The active time a milestone PROVES, in ms.
 *
 * A switch rather than a lookup object: `event_type` arrives from a database
 * row, and indexing an object with it is exactly the shape the
 * security/detect-object-injection rule exists to stop.
 */
function milestoneDwellMs(eventType: string): number | null {
  switch (eventType) {
    case "report_engagement_1min":
      return 60_000;
    case "report_engagement_5min":
      return 300_000;
    case "report_engagement_10min":
      return 600_000;
    default:
      return null;
  }
}

/**
 * Measured time in the report: the open, plus every later event the reader
 * produced, split into sittings on {@link REPORT_IDLE_GAP_MS} and summed — or
 * the furthest engagement milestone they crossed, whichever is larger.
 *
 * BOTH, because each sees something the other cannot. The stream sees a reader
 * who scrolls and clicks; the milestones see one who does neither, and they
 * carry a duration of their own rather than a timestamp — a `report_engagement_1min`
 * row asserts sixty seconds of ACTIVE time, which is not the same as sixty
 * seconds of wall clock. Submission #2108 is why: opened at 10:21:47, two events
 * by 10:21:49, then the one-minute milestone at 11:10:42, because the tab sat in
 * the background for 49 minutes and the timer only counts visible seconds. The
 * span alone calls that a two-second visit; the milestone calls it a minute, and
 * the milestone is right.
 *
 * `report_session.ended_at` is what stops this being a pure lower bound: it is
 * the moment they actually left, beaconed on the way out, so a reader who spends
 * four quiet minutes on the final chapter is no longer credited only up to their
 * last scroll. It still degrades to a lower bound whenever the beacon does not
 * arrive — a killed tab, a crashed browser, a blocked request — which is why
 * every other signal stays in the calculation rather than being replaced by it.
 *
 * Replaces the milestone floor ALONE, which is what made 79% of live messages
 * (160 of 202 carrying any milestone) read "1+ min" whatever the reader did.
 * Taking the larger of the two can never print less than the old line did.
 *
 * Anything under {@link MIN_MEASURABLE_DWELL_MS} becomes null, never "0s" or
 * "2s". One lone timestamp is evidence that they opened it and no evidence at
 * all about how long they stayed, and these events are consent-gated — so
 * absence has to keep meaning "not recorded".
 */
export function measureReportDwellMs(
  openedAt: string | null,
  events: Array<{ event_type: string; event_time: string | null | undefined }>,
  /**
   * This report's `report_session` rows. Server-written and NOT consent-gated,
   * so a CLOSED one is the only thing a reader who declined analytics
   * contributes at all.
   *
   * Only closed ones count, and they count as an INTERVAL rather than as two
   * loose points. An open session says a page was requested and nothing more:
   * submission #1921 carries 82 of them from one afternoon of QA, none closed,
   * chained 0–13 minutes apart, and treating each start as presence billed the
   * whole two hours as reading. The anchor already carries the first open,
   * which is the only thing those rows actually prove.
   */
  sessions: Array<{ started_at: string | null; ended_at: string | null }> = []
): number | null {
  const milestoneFloor = events.reduce<number>((furthest, e) => {
    const ms = milestoneDwellMs(e.event_type);
    return ms !== null && ms > furthest ? ms : furthest;
  }, 0);

  const open = openedAt ? new Date(openedAt).getTime() : Number.NaN;
  let span = 0;
  /** True once a session with a real close has contributed to the span. */
  let measured = false;
  if (Number.isFinite(open)) {
    // Anything stamped before the report opened belongs to the survey, not to
    // reading — including a clock-skewed row, which would otherwise start the
    // first sitting in the past and inflate every sitting after it.
    const points: Array<{ at: number; isClose: boolean }> = [{ at: open, isClose: false }];
    const push = (time: string | null | undefined, isClose: boolean) => {
      if (!time) return;
      const ms = new Date(time).getTime();
      if (Number.isFinite(ms) && ms >= open) points.push({ at: ms, isClose });
    };
    for (const event of events) push(event.event_time, false);
    for (const session of sessions) {
      if (!session.started_at || !session.ended_at) continue;
      if (new Date(session.ended_at).getTime() < new Date(session.started_at).getTime()) continue;
      push(session.started_at, false);
      push(session.ended_at, true);
      // Somebody watched this reader leave, so the span below is measured
      // rather than inferred — see MIN_MEASURABLE_DWELL_MS.
      measured = true;
    }
    // Ties: the close sorts last, so a session that opens and closes in the same
    // millisecond still ends its own sitting rather than the previous one.
    points.sort((a, b) => a.at - b.at || Number(a.isClose) - Number(b.isClose));

    let sittingStart = points[0]!.at;
    let previous = points[0]!;
    for (const point of points.slice(1)) {
      /**
       * A close ends the sitting outright, whatever the gap.
       *
       * This is the whole reason `ended_at` is worth writing. Without it the only
       * evidence of absence was a long silence, so someone who read for two
       * minutes, left, and came back ten minutes later was billed for all
       * fourteen — the 30-minute threshold never fired. We now KNOW they left,
       * so the gap after a close is never reading time.
       */
      if (previous.isClose || point.at - previous.at > REPORT_IDLE_GAP_MS) {
        span += previous.at - sittingStart;
        sittingStart = point.at;
      }
      previous = point;
    }
    span += previous.at - sittingStart;
  }

  const dwell = Math.max(span, milestoneFloor);
  if (measured) return dwell > 0 ? dwell : null;
  return dwell >= MIN_MEASURABLE_DWELL_MS ? dwell : null;
}

/**
 * The report route writes the visit's `report_session` row before its response, and the return
 * is stamped after it: a session begun this little before the return is the visit that came back.
 */
const RETURN_STAMP_SKEW_MS = 60_000;

/** The minutes of reading a reactivation's "Last read" counts (see `timings.lastReadAt`). */
const READ_MINUTES = new Set(["report_active_1min", "report_engagement_1min"]);

/** The newest minute of reading stamped before `since`, from events in time order; null if none. */
function lastReadBefore(since: string, events: AnalyticsRow[]): string | null {
  const before = Date.parse(since);
  let last: string | null = null;
  for (const e of events) {
    if (READ_MINUTES.has(e.event_type) && Date.parse(e.event_time) < before) last = e.event_time;
  }
  return last;
}

/**
 * Time in the report from a return on: a reactivation's "Report time spent"
 * (#report-reactivations), not the reader's lifetime total.
 *
 * Filtered first, because {@link measureReportDwellMs} drops only the POINTS before its
 * anchor. Its milestone floor reads every `report_engagement_*` row and any closed session
 * counts as measured, so a reader who read ten minutes on the day of the survey would
 * otherwise read "10 min" on the day they came back having read nothing.
 *
 * Anchored on the first report activity of the return, not on the return itself: a click in
 * an email or the unlock-feedback answer can come minutes before the report opens, and that
 * gap is no reading. The visit's own session counts though it began just before the return
 * was stamped (RETURN_STAMP_SKEW_MS). Null until the report shows any activity.
 */
export function measureReportDwellSinceMs(
  since: string,
  events: Array<{ event_type: string; event_time: string | null | undefined }>,
  sessions: Array<{ started_at: string | null; ended_at: string | null }> = []
): number | null {
  const from = Date.parse(since);
  if (!Number.isFinite(from)) return null;
  const ms = (time: string | null | undefined) => Date.parse(time ?? "");
  const firstActivity = Math.min(
    ...sessions.map((s) => ms(s.started_at)).filter((t) => t >= from - RETURN_STAMP_SKEW_MS),
    ...events.map((e) => ms(e.event_time)).filter((t) => t >= from)
  );
  if (!Number.isFinite(firstActivity)) return null;
  return measureReportDwellMs(
    new Date(firstActivity).toISOString(),
    events.filter((e) => ms(e.event_time) >= firstActivity),
    sessions.filter((s) => ms(s.ended_at) >= firstActivity)
  );
}

/**
 * The page a pay-to-start buyer paid on, from that payment, even after a later upgrade. A
 * row from before the offers (June) names none and reads as the full offer, as
 * `offerDefinitionOf` reads it everywhere else.
 */
function payToStartOfferOf(payments: PaymentRow[]): { payToStartOffer?: "full" | "pre" } {
  const meta = payments.find((p) => p.metadata?.journey === PAY_TO_START_JOURNEY)?.metadata;
  return meta ? { payToStartOffer: offerDefinitionOf(meta.offer).id } : {};
}

/**
 * AP-Analytics' rule for the EUR 1.99 page's funnel (STAMPED_AT_SUBMIT_MS in
 * features/admin/server/ap/pay-to-start.ts, held equal by slack-journey.test.ts): a cohort
 * stamp made by the survey's own submit, within the hour. The old-user campaign stamps
 * reports long after their survey; those readers came in through pay after the report.
 */
export const GATE_STAMPED_AT_SUBMIT_MS = 60 * 60_000;

/** A visit this long after the first is a return: AP's `first_t + INTERVAL 30 MINUTE`. */
export const EMAIL_RETURN_AFTER_MS = 30 * 60_000;

function stampedAtSubmit(submittedAt: string | null, stampedAt: string | null | undefined) {
  if (!submittedAt || !stampedAt) return false;
  const gap = Date.parse(stampedAt) - Date.parse(submittedAt);
  return gap >= -60_000 && gap < GATE_STAMPED_AT_SUBMIT_MS;
}

/** Money changed hands: not a test, and above EUR 0. The ledger's rule (`noMoneyTaken`). */
function tookMoney(p: PaymentRow): boolean {
  return !p.is_test && (toNumber(p.amount) ?? 0) > 0;
}

function freeUnlockOf(p: PaymentRow): FreeUnlock {
  if (p.is_test) return "test";
  if (p.metadata?.gifted === INITIAL_UNLOCK_GIFT) return "gift";
  if (p.metadata?.source === UNLOCK_FEEDBACK_SOURCE) return "feedback";
  // EUR 0 picked on the price test's "Choose your price" page (logic/choosePrice.ts).
  if (p.metadata?.priceOption === "free") return "chosen";
  return "code";
}

/** An unlock we gave by email: E07's gift, or the full report for the feedback answer. */
const givenByUs = (p: PaymentRow) =>
  p.metadata?.gifted === INITIAL_UNLOCK_GIFT || p.metadata?.source === UNLOCK_FEEDBACK_SOURCE;

/**
 * The price page's payment: the unlock it sells (`metadata.plan` "initial"), else the earliest
 * succeeded payment (`payments` come oldest first), which for a reader from before the price
 * page was the paywall they paid at. Never one we gave: the rail shows how far the reader got
 * (Mark, #all-loveiq, 23 Dec 2026). Undefined when nothing else succeeded.
 */
function paywallPaymentOf(payments: PaymentRow[]): PaywallPayment | undefined {
  const own = payments.filter((row) => !givenByUs(row));
  const p = own.find((row) => row.metadata?.plan === "initial") ?? own[0];
  if (!p) return undefined;
  return {
    amount: toNumber(p.amount) ?? 0,
    currency: (p.currency ?? "EUR").toUpperCase(),
    kind: tookMoney(p) ? "money" : freeUnlockOf(p),
  };
}

/**
 * What a checkout was opened at: the newest pay click above EUR 0 (a reader can choose EUR
 * 3.99, leave Stripe and then choose EUR 0), else the price of the quote a checkout started
 * on. Undefined when neither knows.
 */
function checkoutAmountOf(
  clicksNewestFirst: GateClickRow[],
  quotes: QuoteRow[]
): { amount: number; currency: string } | undefined {
  for (const click of clicksNewestFirst) {
    const cents = click.metadata?.amount_cents;
    if (
      typeof cents === "number" &&
      Number.isInteger(cents) &&
      cents > 0 &&
      // The browser's number: at most what Choose your price can charge.
      cents <= CHOOSE_PRICE_CUSTOM_MAX_CENTS
    ) {
      return { amount: cents / 100, currency: "EUR" };
    }
  }
  const quote = quotes.find((q) => q.checkout_started_at);
  const price = toNumber(quote?.current_price ?? null);
  return quote && price !== null && price > 0
    ? { amount: price, currency: (quote.currency ?? "EUR").toUpperCase() }
    : undefined;
}

async function fetchJson<T>(path: string, what: string, strict = false): Promise<T[]> {
  try {
    const res = await supabaseFetch(path);
    if (res.ok) return (await res.json()) as T[];
    // Deliberately warn, not error: logger.error mirrors to the ops Slack
    // channel in production, and a journey lookup failing is not an incident —
    // the notification just carries less detail.
    logger.warn({ status: res.status, what }, "journey: source fetch failed");
  } catch (err) {
    logger.warn({ err, what }, "journey: source fetch threw");
  }
  if (strict) throw new Error(`journey: ${what} could not be read`);
  return [];
}

/**
 * Assemble the journey. Never throws and never rejects — every source degrades to
 * absent, because a Slack notification must still go out if one table is slow.
 *
 * `dwellSince`: also measure the time in the report from that moment on, into
 * `timings.dwellSinceMs` (a reactivation's "Report time spent"), off the same rows.
 *
 * `strict`: throw when a source fails, for a card that may be drawn further back than it was.
 */
export async function buildSubmissionJourney(
  submissionId: number,
  options: { dwellSince?: string | null; strict?: boolean } = {}
): Promise<SubmissionJourney | null> {
  const read = <T>(path: string, what: string) => fetchJson<T>(path, what, options.strict);
  // Wave 1: everything keyed directly off the submission id, concurrently. The
  // existing admin timeline route does 13 of these sequentially; don't copy that.
  const [subs, quotes, eventsDesc, sessions, payments, reports, returns, gateClicks] =
    await Promise.all([
      read<SubmissionRow>(
        `/rest/v1/survey_submission?id=eq.${submissionId}` +
          `&select=id,session_id,start_date_time,created_date_time,status,duration_ms,utm_tracker,` +
          `posthog_session_id,state_of_desire_opt_in_at,terms_version,details_arm,` +
          `app_user!fk_survey_submission_user(email,first_name,user_profile(location_primary))`,
        "survey_submission"
      ),
      read<QuoteRow>(
        `/rest/v1/report_price_quote?survey_submission_id=eq.${submissionId}` +
          `&select=plan,experiment_group,base_price_bucket,forced_paywall_arm,device_type,country_tier,` +
          `current_price,currency,purchased_at,checkout_started_at,paywall_reached_at` +
          `&order=created_date_time.asc`,
        "report_price_quote"
      ),
      /**
       * Every event this reader produced AFTER the survey, newest first.
       *
       * Widened from the five named types it used to fetch, because the dwell is
       * now MEASURED from this stream rather than read off three milestone rows —
       * a scroll, a chapter open or a dismissed paywall all prove the reader was
       * still in there. `entity_type=neq.survey` drops the wizard events, which
       * fire before the report exists and can only ever sit before the anchor.
       *
       * NEWEST FIRST, then reversed below. PostgREST caps a response at 1,000 rows
       * and a Range header does not lift it, so an ascending order would silently
       * drop the TAIL on the one submission that carries 1,962 rows — and the tail
       * is the entire point: it is what says how long they stayed. Descending puts
       * any truncation on the oldest end, where the worst case is understating a
       * dwell we already document as a lower bound. 500 is ~44x the average
       * submission (11.4 non-survey rows) and well inside the cap.
       */
      read<AnalyticsRow>(
        `/rest/v1/analytics_event?survey_submission_id=eq.${submissionId}` +
          `&entity_type=neq.survey` +
          `&select=event_type,event_time&order=event_time.desc&limit=500`,
        "analytics_event"
      ),
      /**
       * The server-side record of the report being opened AND closed. `report_viewed`
       * in `analytics_event` sits behind the consent gate and misses 45% of real
       * opens (96 of 216 over 2026-08-25 → 09-05), which left `reportViewedAt`
       * null — and every timing derived from it blank — for readers who declined
       * analytics. The report route writes this row itself and its own comment
       * already calls it "the server-side truth here"; this is that truth reaching
       * the journey. Embedded filter, so one request rather than a lookup hop.
       *
       * ALL the sessions now, not just the first. `ended_at` is written by
       * /api/report-session-end on the way out, and it is the only record of when
       * a reader actually LEFT — every other signal is the last thing they
       * happened to click. Both boundaries feed the dwell below, which is also
       * what finally gives a consent-declining reader a measured time instead of
       * an em dash.
       *
       * ASCENDING, because [0] is the anchor and the anchor must be the reader's
       * FIRST open — every timing hangs off it. That puts any truncation on the
       * newest end, the opposite of the events query above, so the limit has to be
       * generous rather than tight: 500 leaves 5 of 1,974 reports truncated, and
       * all five are QA reload storms (the worst carries 2,356 sessions), where
       * understating a dwell costs nothing.
       */
      read<ReportSessionRow>(
        `/rest/v1/report_session?select=started_at,ended_at,user_agent,personal_report!inner(survey_submission_id)` +
          `&personal_report.survey_submission_id=eq.${submissionId}` +
          `&order=started_at.asc&limit=500`,
        "report_session"
      ),
      /**
       * The succeeded payments, test ones INCLUDED: this reads `is_test` to label a
       * test, never to sum revenue. Through personal_report because payment has no
       * submission id; the hint because `personal_report.payment_id` makes the
       * embed ambiguous.
       */
      read<PaymentRow>(
        `/rest/v1/payment?select=amount,is_test,payment_date_time,currency,metadata,` +
          `personal_report!fk_payment_personal_report!inner(survey_submission_id)` +
          `&personal_report.survey_submission_id=eq.${submissionId}&status=eq.succeeded` +
          `&order=payment_date_time.asc`,
        "payment"
      ),
      // The EUR 1.99 gate's cohort stamp, its own query as initialGateState.ts reads it.
      // The E07 gift email's arm rides along: drawn on the same row, a day later. So does the
      // stamp of the price page's first view (/api/report), the rail's server-side "Paywall hit".
      read<PersonalReportRow>(
        `/rest/v1/personal_report?survey_submission_id=eq.${submissionId}` +
          `&select=initial_gate_cohort_at,initial_gift_arm,initial_gate_seen_at&limit=1`,
        "personal_report"
      ),
      // Its own query, for the metadata the events query above leaves out of its 500 rows.
      read<EmailReturnRow>(
        `/rest/v1/analytics_event?survey_submission_id=eq.${submissionId}` +
          `&event_type=eq.email_return&select=event_time,metadata&order=event_time.asc&limit=50`,
        "email_return"
      ),
      // The price page's pay clicks, newest first, for what a checkout left unpaid was opened
      // at: the amount the reader chose is on the click alone until Stripe expires the session.
      read<GateClickRow>(
        `/rest/v1/analytics_event?survey_submission_id=eq.${submissionId}` +
          `&event_type=eq.initial_gate_cta_click&select=metadata&order=event_time.desc&limit=20`,
        "gate_click"
      ),
    ]);

  const sub = subs[0];
  if (!sub) return null;

  // Back to ascending. The query asks for newest-first only so that truncation
  // lands on the oldest end; everything below reads this as a timeline. Sorted
  // rather than reversed, so `firstOf` cannot be silently re-pointed at the last
  // row by a change to the query's `order`.
  const events = [...eventsDesc].sort((a, b) => a.event_time.localeCompare(b.event_time));
  // Google's ad bot opens report links days after the survey: not the reader's open or reading.
  const reportSessions = sessions.filter((s) => !isCrawler(s.user_agent));

  const stamped = readStampedArms(sub.utm_tracker);
  const gateRevealArm = readGateRevealStamp(sub.utm_tracker);
  const giftArm = readGiftArm(reports[0]?.initial_gift_arm);

  // Any quote carries the person's pricing arm and their resolved device/country —
  // they are frozen per reader, not per plan. Prefer a purchased quote so the
  // money fields describe what they actually bought.
  const purchased = quotes.find((q) => q.purchased_at) ?? null;
  const anyQuote = purchased ?? quotes[0] ?? null;

  const firstOf = (type: string) => events.find((e) => e.event_type === type)?.event_time ?? null;

  // Earliest of the two: whichever actually recorded the open first. The
  // consent-gated event is kept as a fallback rather than dropped, so a row
  // predating report_session still resolves.
  const reportViewedAt =
    [reportSessions[0]?.started_at ?? null, firstOf("report_viewed")]
      .filter((v): v is string => Boolean(v))
      .sort()[0] ?? null;
  const reportDwellMs = measureReportDwellMs(reportViewedAt, events, reportSessions);
  // The earliest paywall of any kind. The quote's stamp is written by POST /api/price the
  // first time the reader meets an offer (usually the first offer card scrolling into
  // view); the event fires only when the pop-up or a lock tap opens the paywall. The price
  // page that comes after the tour (everyone's since 9 Dec 2026) has a stamp of its own,
  // written the first time /api/report serves it, and a view event.
  const paywallInitiatedAt =
    [
      ...quotes.map((q) => q.paywall_reached_at),
      firstOf("paywall_initiated"),
      firstOf("initial_gate_viewed"),
      reports[0]?.initial_gate_seen_at ?? null,
    ]
      .filter((v): v is string => Boolean(v))
      .sort()[0] ?? null;
  const tutorialAt = events.find((e) => TUTORIAL_EVENTS.has(e.event_type))?.event_time ?? null;
  const tourPassedAt = events.find((e) => TOUR_PASSED_EVENTS.has(e.event_type))?.event_time ?? null;
  const checkoutStartedAt =
    purchased?.checkout_started_at ??
    quotes.find((q) => q.checkout_started_at)?.checkout_started_at ??
    null;
  /**
   * Pay to start: the purchase has no quote (it happened before the survey), so its
   * payment row stands in for one. Its date is the payment's, before the survey ended,
   * which leaves the timings to the purchase blank (msBetween refuses a negative gap).
   */
  const payToStartPayment = purchased
    ? null
    : (payments.find((p) => p.metadata?.journey === PAY_TO_START_JOURNEY) ?? null);
  const purchasedAt = purchased?.purchased_at ?? payToStartPayment?.payment_date_time ?? null;
  const ptsOffer = payToStartOfferOf(payments);

  // The ledger, not the quote: the EUR 1.99 unlock has no quote, and a later full report
  // adds a second payment the quote's price does not show.
  const paid = payments.filter(tookMoney).map((p) => ({
    amount: toNumber(p.amount) ?? 0,
    currency: (p.currency ?? "EUR").toUpperCase(),
    at: p.payment_date_time,
  }));
  const paywallPayment = paywallPaymentOf(payments);
  const checkoutAmount = checkoutAmountOf(gateClicks, quotes);
  // A return is a visit more than half an hour after the reader's first one, AP-Analytics'
  // rule for report returns (fetchReportReturns, features/admin/server/ap/posthog.ts). Every
  // report link we mail carries from=email, so a first open from the report-ready email is
  // an email arrival, and no return. The first visit is the earliest open or report-page
  // event, the gate's and the email_return itself among them.
  const firstSeen = [reportViewedAt, events[0]?.event_time ?? null]
    .filter((v): v is string => Boolean(v))
    .map((v) => Date.parse(v))
    .filter(Number.isFinite);
  const returnsFrom = firstSeen.length > 0 ? Math.min(...firstSeen) + EMAIL_RETURN_AFTER_MS : -1;
  const backByEmail = [
    ...returns.map((r) => ({
      campaign: typeof r.metadata?.campaign === "string" ? r.metadata.campaign : null,
      at: r.event_time,
    })),
    // The answer's grant: its page is /why, not the report, so it sends no email_return.
    ...payments
      .filter((p) => p.metadata?.source === UNLOCK_FEEDBACK_SOURCE && p.payment_date_time)
      .map((p) => ({ campaign: UNLOCK_FEEDBACK_SOURCE, at: p.payment_date_time! })),
  ]
    .filter((r) => Date.parse(r.at) > returnsFrom)
    .sort((a, b) => a.at.localeCompare(b.at));

  return {
    submissionId,
    firstName: sub.app_user?.first_name?.trim() || null,
    emailMasked: mask(sub.app_user?.email),
    internal: isStaffEmail(sub.app_user?.email),
    arms: {
      landing: stamped.landing,
      survey: stamped.survey,
      // experiment_group is the arm; base_price_bucket follows it since Pricing 2.0
      // but is the better fallback for legacy rows than nothing. None for a survey
      // finished after the test ended: the gate quotes those readers list A3.
      pricing: pricingArmWhileTested(
        sub.created_date_time,
        anyQuote?.experiment_group ?? anyQuote?.base_price_bucket ?? null
      ),
      paywall: anyQuote?.forced_paywall_arm ?? null,
    },
    traffic: classifyTraffic(sub.utm_tracker),
    device: anyQuote?.device_type ?? null,
    /**
     * Capped for the same reason `classifyTraffic` caps utm values at 100: this
     * string is interpolated straight into a Slack section, and a section is
     * clamped from the END at 2,900 characters — so an oversized value here
     * silently truncates whatever renders after it, which in the compact survey
     * layout is the progress rail.
     *
     * It is not hypothetical. `location_primary` is the visitor's own answer to
     * Q15001; the column is `text` with no length limit and no check constraint,
     * and `surveyAnswersSchema` accepts an array of 20 x 500 characters for any
     * key that has no selection cap — 10,000 characters, which the RPC writes
     * with a bare `#>> '{}'`. The longest real country name is 56.
     */
    country: sub.app_user?.user_profile?.location_primary?.trim().slice(0, 100) || null,
    countryTier: anyQuote?.country_tier ?? null,
    timings: {
      durationMs: toNumber(sub.duration_ms),
      startedAt: sub.start_date_time,
      completedAt: sub.created_date_time,
      msToPurchase: msBetween(sub.created_date_time, purchasedAt),
      msCheckoutHesitation: msBetween(checkoutStartedAt, purchasedAt),
      reportDwellMs,
      ...(options.dwellSince
        ? {
            dwellSinceMs: measureReportDwellSinceMs(options.dwellSince, events, reportSessions),
            lastReadAt: lastReadBefore(options.dwellSince, events),
          }
        : {}),
    },
    milestones: {
      reportViewedAt,
      paywallInitiatedAt,
      checkoutStartedAt,
      purchasedAt,
      tutorialAt,
      tourPassedAt,
    },
    money: purchased
      ? {
          plan: purchased.plan,
          amount: toNumber(purchased.current_price),
          currency: (purchased.currency ?? "EUR").toUpperCase(),
        }
      : payToStartPayment
        ? {
            plan:
              typeof payToStartPayment.metadata?.plan === "string"
                ? payToStartPayment.metadata.plan
                : null,
            amount: toNumber(payToStartPayment.amount),
            currency: (payToStartPayment.currency ?? "EUR").toUpperCase(),
          }
        : null,
    noMoneyTaken:
      payments.length > 0 && !payments.some((p) => (toNumber(p.amount) ?? 0) > 0 && !p.is_test),
    quoteCount: quotes.length,
    recordingSessionId: sub.posthog_session_id?.trim() || null,
    // Pay to start by its own records, its payment row, whatever the tracker says: none of
    // the four buyers on production on 5 Nov carried a tracker. The tracker's label still
    // marks a buyer whose payment has not settled into a row yet.
    ...(ptsOffer.payToStartOffer || isPayToStartTracker(sub.utm_tracker)
      ? { payToStart: true }
      : {}),
    ...ptsOffer,
    gateCohort: stampedAtSubmit(sub.created_date_time, reports[0]?.initial_gate_cohort_at),
    ...(gateRevealArm ? { gateRevealArm } : {}),
    ...(giftArm ? { giftArm } : {}),
    paid,
    freeUnlocks: paid.length > 0 ? [] : [...new Set(payments.map(freeUnlockOf))],
    ...(paywallPayment ? { paywallPayment } : {}),
    ...(checkoutAmount ? { checkoutAmount } : {}),
    emailReturns: backByEmail,
    ...(sub.state_of_desire_opt_in_at ? { stateOfDesireTicked: true } : {}),
    ...(sub.terms_version === CONSENT_TERMS_VERSION_SURVEY_2 ? { survey2: true } : {}),
    ...(isDetailsQuestionsArm(sub.details_arm) ? { details: sub.details_arm } : {}),
  };
}

/**
 * Build a journey for the PURCHASE notification without touching the database.
 *
 * The Stripe webhook already holds the pricing arm as a frozen snapshot of what the
 * buyer actually experienced (stamped onto the session at checkout creation), so
 * querying again here would add latency to the webhook path and tell us nothing
 * new. The landing arm comes from `utm_tracker` alone: the session's copy defaults
 * to "white" when the cookie was absent, which would report an arm the visitor may
 * never have been in.
 */
export function journeyFromPurchase(input: {
  submissionId: number;
  firstName: string | null;
  email: string | null;
  /** The payment's own `is_test` verdict, from the address that paid. */
  internal: boolean;
  utmTracker: string | null;
  experimentGroup: string | null;
  basePriceBucket: string | null;
  deviceType: string | null;
  countryTier: string | null;
  amount: number | null;
  currency: string | null;
  plan: string | null;
  purchasedAt?: string;
  /** When the survey was finished (`survey_submission.created_date_time`), for Pricing 3.0's end. */
  submittedAt?: string | null;
  /** The E07 gift email's arm off the report (`personal_report.initial_gift_arm`), when drawn. */
  giftArm?: string | null;
}): SubmissionJourney {
  const stamped = readStampedArms(input.utmTracker);
  const purchasedAt = input.purchasedAt ?? new Date().toISOString();
  // The survey's own stamp, as on #incoming-surveys: it is written only while Mark's 50/50
  // runs and never for a buyer who paid before the survey, so a stamp means they met a half.
  const gateRevealArm = readGateRevealStamp(input.utmTracker);
  const giftArm = readGiftArm(input.giftArm);
  const traffic = classifyTraffic(input.utmTracker);

  return {
    submissionId: input.submissionId,
    firstName: input.firstName?.trim() || null,
    emailMasked: mask(input.email),
    internal: input.internal,
    arms: {
      // utm_tracker only. The Stripe session's copy is no fallback: checkout-session
      // writes "white" when the buyer had no landing cookie, which is not an arm, and
      // with round 3 of the landing test live this row is on every purchase message.
      // No stamp reads "Not recorded", as on the survey message.
      landing: stamped.landing,
      survey: stamped.survey,
      pricing: pricingArmWhileTested(
        input.submittedAt,
        input.experimentGroup ?? input.basePriceBucket
      ),
      // The forced-paywall axis was removed on 2026-08-31 and nothing stamps it
      // any more. Historical purchases keep their arm on report_price_quote; the
      // Slack message never rendered this axis (see armFields).
      paywall: null,
    },
    traffic,
    device: input.deviceType,
    // The Stripe webhook carries no country — the session metadata never held
    // one — so this stays null rather than being guessed from the pricing tier.
    country: null,
    countryTier: input.countryTier,
    timings: {
      durationMs: null,
      startedAt: null,
      completedAt: null,
      msToPurchase: null,
      msCheckoutHesitation: null,
      // This builder never reads the database, so there is no event stream to
      // measure a dwell from. The purchase message does not render it.
      reportDwellMs: null,
    },
    milestones: {
      reportViewedAt: null,
      paywallInitiatedAt: null,
      checkoutStartedAt: null,
      purchasedAt,
      tutorialAt: null,
    },
    money: {
      plan: input.plan,
      amount: input.amount,
      currency: (input.currency ?? "EUR").toUpperCase(),
    },
    // An unknown amount is not evidence of a free one.
    noMoneyTaken: input.internal || input.amount === 0,
    // The payment this message announces, for the rail's "Paywall paid [Amount]". A staff
    // payment is a test; EUR 0 through Stripe can only be a 100% code.
    ...(typeof input.amount === "number"
      ? {
          paywallPayment: {
            amount: input.amount,
            currency: (input.currency ?? "EUR").toUpperCase(),
            kind: input.internal ? "test" : input.amount > 0 ? "money" : "code",
          } satisfies PaywallPayment,
        }
      : {}),
    quoteCount: 0,
    // This builder deliberately does not touch the database (it exists so the
    // purchase ping cannot be delayed by a read), so there is no session id to
    // offer. The purchase message therefore carries no replay link; the survey
    // message for the same person does.
    recordingSessionId: null,
    ...(gateRevealArm ? { gateCohort: true, gateRevealArm } : {}),
    ...(giftArm ? { giftArm } : {}),
    // A pay-to-start buyer buying again: the page they paid on stands in for the landing
    // page, as on #incoming-surveys. This builder reads no payment row, so the tracker's
    // label says pay to start and its first page says which offer.
    ...(isPayToStartTracker(input.utmTracker)
      ? {
          payToStart: true,
          ...(traffic.landingPath?.startsWith("/sexual-archetype/initial")
            ? { payToStartOffer: "pre" as const }
            : {}),
        }
      : {}),
  };
}

/**
 * The Pricing 3.0 arm, as a reader met it. The test ended when the EUR 1.99 gate went on
 * (PRICE_TEST_END_AT): every free survey finished since is quoted list A3 by the gate, so
 * "A3" after the end is today's price list, not an arm. Any other arm after the end is still
 * what the reader was shown (the pricing falls back to the hashed arm when the gate's stamp is
 * missing), so it stays. An unknown finish keeps the arm, as before.
 */
function pricingArmWhileTested(
  submittedAt: string | null | undefined,
  arm: string | null
): string | null {
  if (!arm || !submittedAt) return arm;
  const at = Date.parse(submittedAt);
  return Number.isFinite(at) && at >= Date.parse(PRICE_TEST_END_AT) && arm === "A3" ? null : arm;
}

/** E07's two arms only; anything else on the row is no arm. */
function readGiftArm(value: string | null | undefined): InitialGiftArm | null {
  return value === "gift" || value === "holdout" ? value : null;
}
