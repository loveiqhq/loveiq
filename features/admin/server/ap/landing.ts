/**
 * The landing page of AP-Analytics (Marcus's "Landing page & assessment page" artboard, as
 * updated on 16 Oct 2026): six headline figures against the period before, every landing test
 * arm by arm from our own visit log and the people each arm brought, and each version's
 * engagement from PostHog, the presenter video's step by step, and what visitors answer on our
 * own cookie banner (cookie-consent.ts). For Assessment A the landing page is its assessment page.
 */
import { addDays } from "./days";
import {
  LANDING_HERO_LAST_DAY,
  LANDING_HERO_RESTART_DAY,
  LANDING_HERO_VIDEO_LAUNCH_DAY,
  LANDING_PAIN_POINT_LAST_DAY,
  LANDING_PAIN_POINT_START_DAY,
  LANDING_PAIN_POINT_C_LAST_DAY,
  LANDING_PAIN_POINT_C_START_DAY,
  LANDING_TEST_ID,
  LANDING_TEST_START_DAY,
  skipsLandingPage,
} from "@shared/experiments/landingVariant";

import {
  classifySource,
  PAY_TO_START_FROM,
  PRE_ON_SALE_FROM,
  preBuysOf,
  type Facts,
} from "./facts";
import { comparisonRange, rangeLabel, trendBuckets, type ApFilters } from "./filters";
import {
  ageMatched,
  armStartsComplete,
  comparableStarts,
  ratio,
  sameAge,
  startsComplete,
  subsIn,
  totals,
  type Scope,
} from "./metrics";
import { freePreBlocked, head, type PageHead, type Tile } from "./common";
import { cookieBanner, type CookieBanner, type CookieDay } from "./cookie-consent";
import { SURVEY_STARTED_FROM, type PtsPayload } from "./pay-to-start";
import {
  POSTHOG_FROM,
  type HeroVideo,
  type LandingArmEngagement,
  type LandingTime,
  type CookieReachDay,
  type PostHogResult,
} from "./posthog";

export interface LandingTest {
  key: string;
  /**
   * The one name every line uses (both tables, the Traffic page's landing rows and tests): the
   * pages it compares, so a reader tells the tests apart by what they test (Marcus's card "lets
   * improve naming of LP", 19 Nov 2026). The registry number leads its line under the table.
   */
  name: string;
  /** Its registry number ("#12"), as every AP page names a test. */
  code: string;
  from: string;
  /** Last day, or null while it runs. */
  to: string | null;
  /** The registry's "paused": not called, its half handed to a newer version. */
  paused?: true;
  /** A running test's decision date in the registry (admin_experiment.decision_date). */
  decision?: string;
  /** The arm that was kept, once ended. */
  winner?: string;
  /** What became of an ended or paused test: past tense, from its end date. */
  outcome?: string;
  /** What the test changes, where its name can't say it. */
  note?: string;
  /** The control, then its variant or variants. */
  arms: [string, string, ...string[]];
}

/** A Berlin day as AP writes it: "26 Nov 2026". */
const day = (d: string) => rangeLabel(d, d);

/**
 * The landing tests this page shows, newest first (shared/experiments/landingVariant.ts), each
 * named by the pages it compares, new page first, under the number the registry gives it at
 * its release. The rebuild test (V1 vs V2, Aug–Sep 2026) was taken off the page on the 21 Oct
 * 2026 call. #10 is round 4, Marcus's new page against the video page. #12 is its version C
 * (sync 24 Nov 2026: Q10003, the privacy line under the film, v2's sections) against the same
 * video page, in B's place: a new test stacked on #10, with the same control (sync 25 Nov 2026:
 * a follow-up test gets a name of its own, its control and its variant), so B's days stay
 * #10's and C is read from its own first day. The running one is Mark's card "Skip the Landing
 * Page": its control is the page #12 kept. One variant has no page at all, and the other no survey
 * wizard either (Mark, 30 Dec 2026).
 */
export const LANDING_TESTS: LandingTest[] = [
  {
    key: "skip",
    name: "LP skipped vs. pain-point page C",
    code: `#${LANDING_TEST_ID}`,
    from: LANDING_TEST_START_DAY,
    to: null,
    decision: "2027-02-03",
    note: "A third of the people who arrive see the page, a third go straight to the survey and a third straight to its first question, past the wizard. Both versions that skip the page count as visits here before they're sent on, and have no bounce, time, CTA clicks or scroll: they haven't seen the page. In all three a start is a first question answered, not the survey opened.",
    arms: ["lp_shown", "lp_skipped", "lp_wizard_skipped"],
  },
  {
    key: "pain-point-c",
    name: "Pain-point page C vs. video page",
    code: "#12",
    from: LANDING_PAIN_POINT_C_START_DAY,
    to: LANDING_PAIN_POINT_C_LAST_DAY,
    winner: "pain_point_c",
    outcome: `Ended ${day(LANDING_PAIN_POINT_C_LAST_DAY)}. On 21 Dec 2026 the new pain-point page was kept, ahead on finished surveys per visit but not proven, and it went to every visitor.`,
    note: "Version C asks “I'm comfortable expressing what turns me on.” where B asked about satisfaction, moves the privacy line under the film, and has v2's sections: a pain-point carousel, four tiles, stat cards and animations.",
    arms: ["video", "pain_point_c"],
  },
  {
    key: "pain-point",
    name: "Pain-point page vs. video page",
    code: "#10",
    from: LANDING_PAIN_POINT_START_DAY,
    to: LANDING_PAIN_POINT_LAST_DAY,
    paused: true,
    // The day B stopped (C went live at 01:10 Berlin), written out: not the readouts' last day.
    outcome:
      "Paused on 26 Nov 2026, not called. After the 24 Nov sync, version C of the pain-point page took B's half, with an easier question, the privacy line under the film and v2's sections.",
    arms: ["video", "pain_point"],
  },
  {
    key: "hero",
    name: "Video page vs. question card",
    code: "#6",
    from: LANDING_HERO_RESTART_DAY,
    to: LANDING_HERO_LAST_DAY,
    winner: "white_video",
    outcome: `Ended ${day(LANDING_HERO_LAST_DAY)}. The 10 Nov 2026 sync kept the video page, which became the control of the pain-point page tests (#10, #12).`,
    arms: ["white_card", "white_video"],
  },
  {
    key: "hero-first-run",
    name: "Video page vs. question card · first run (7–13 Oct)",
    code: "#6 · run 1",
    from: LANDING_HERO_VIDEO_LAUNCH_DAY,
    to: addDays(LANDING_HERO_RESTART_DAY, -1),
    outcome: `Ended ${day(addDays(LANDING_HERO_RESTART_DAY, -1))}. It ran again from ${day(LANDING_HERO_RESTART_DAY)} as #6, when the video or question 1 moved onto a phone's first screen and both versions took the new copy.`,
    arms: ["white_card", "white_video"],
  },
];

/**
 * Each tested version's one name across AP-Analytics (this page and the Traffic page): what the
 * page is, then its version number as Slack's labels number it (attribution/server/labels.ts,
 * "Landing Page V3 (Video in Hero)"). The video page is V3 in every test: #6's version B and
 * the control (A) of #10 and #12 are the same page, so they carry the same name (Marcus, 19 Nov
 * 2026: the presenter video and the video page read as two pages). In #10, B is Marcus's
 * pain-point page, in #12 its version C; in #6, A had question 1 in the hero (the question card)
 * and B the video. The running test's control sees #12's version C, so it has that page's name;
 * LP skipped has the name Mark's card gives it, and the third version says what else it skips.
 */
export const LANDING_ARM_NAMES: ReadonlyMap<string, string> = new Map([
  ["lp_shown", "Pain-point page C (V4 C)"],
  ["lp_skipped", "LP skipped"],
  ["lp_wizard_skipped", "LP and wizard skipped"],
  ["video", "Video page (V3)"],
  ["pain_point", "Pain-point page (V4)"],
  ["pain_point_c", "Pain-point page C (V4 C)"],
  ["white_card", "Question card (V2)"],
  ["white_video", "Video page (V3)"],
]);

/**
 * PostHog's arm tag is read from the first page view of a visit only since round 3 (#540,
 * 7 Oct 2026); before, a returning browser could carry an earlier round's arm.
 */
export const POSTHOG_ARMS_FROM = LANDING_HERO_VIDEO_LAUNCH_DAY;

/**
 * A test's days inside a range, or null when none are. A running test ends yesterday, or today
 * when the range itself runs through today ("Today", or a custom range ending today).
 */
export function testWindow(
  test: LandingTest,
  from: string,
  to: string,
  today: string
): { from: string; to: string } | null {
  const start = test.from > from ? test.from : from;
  const last = test.to ?? (to >= today ? today : addDays(today, -1));
  const end = last < to ? last : to;
  return start > end ? null : { from: start, to: end };
}

/**
 * The first whole (Berlin) day PostHog recorded who saw the hero video: cta_seen 'hero_video' is
 * sent from 12 Oct 2026, 13:00, the film's plays from 8 Oct. The video block reads from here,
 * as a play before it would have no view to be a share of.
 */
export const HERO_VIDEO_SEEN_FROM = "2026-10-13";

/**
 * The first day PostHog recorded a tap on play (hero_video_tap: 5 Nov 2026, 17:11 Berlin). A range
 * reaching back before it counts fewer taps than films started.
 */
export const HERO_VIDEO_TAP_FROM = "2026-11-05";

/** The range's days the hero video block reads: from HERO_VIDEO_SEEN_FROM on, or none. */
export function heroVideoWindow(from: string, to: string): { from: string; to: string } | null {
  const start = from > HERO_VIDEO_SEEN_FROM ? from : HERO_VIDEO_SEEN_FROM;
  return start > to ? null : { from: start, to };
}

/**
 * A test's line under the tests table: its number and name, then its state, dated: running since
 * its first day (with its decision date), or what became of it.
 */
export function testLine(t: LandingTest, today: string): string {
  const due = t.decision
    ? `; its decision ${t.decision < today ? "was" : "is"} due ${day(t.decision)}`
    : "";
  const state = t.to === null ? `Running since ${day(t.from)}${due}.` : t.outcome;
  return [`${t.code} ${t.name}: ${state}`, t.note].filter(Boolean).join(" ");
}

/** The windows to read PostHog's per-arm engagement for: tests it tags reliably. */
export function engagementWindows(
  from: string,
  to: string,
  today: string
): Array<{ key: string; from: string; to: string }> {
  return LANDING_TESTS.flatMap((t) => {
    const w = t.from >= POSTHOG_ARMS_FROM ? testWindow(t, from, to, today) : null;
    return w ? [{ key: t.key, ...w }] : [];
  });
}

export type ArmStatus = "Running" | "Winner" | "Ended" | "Paused";

export interface ArmRow {
  testKey: string;
  test: string;
  /** "Control · Question card (V2)": the arm's part in its test, then its page. */
  label: string;
  arm: string;
  status: ArmStatus;
  from: string;
  to: string;
  visits: number;
  starts: number | null;
  subs: number;
  paid: number;
  revenue: number;
  /** Sum of squared revenue per paying reader, for the spread of revenue per visit. */
  revenueSq: number;
  startCvr: number | null;
  submitCvr: number | null;
  /** Anyone who paid, per visit (the export keeps it). */
  paymentCvr: number | null;
  /** Pre-unlocks (the Initial plan) per visit: null while it isn't on sale. */
  preCvr: number | null;
  /** Full unlocks (Full, Full All, Core) per visit. */
  fullCvr: number | null;
  perVisit: number | null;
  /** PostHog, by its own arm tag; null where it cannot be read per arm. */
  phSessions: number | null;
  phBounced: number | null;
  bounce: number | null;
  medianSeconds: number | null;
  /** Average seconds on the page, each view up to 30 minutes. */
  meanSeconds: number | null;
  /** The views behind that average and the sum of their squared seconds. */
  phTimed: number | null;
  phTimeSq: number | null;
  /** Visits that clicked a call to action, and scrolled 25/50/75/100% before leaving. */
  cta: number | null;
  scroll: Array<number | null> | null;
}

export interface LandingEngagement {
  sessions: number;
  bounce: number | null;
  cta: number | null;
  medianSeconds: number | null;
  meanSeconds: number | null;
  scroll: Array<{ label: string; share: number | null }>;
}

export type VideoStepKey =
  "saw" | "tapped" | "started" | "p25" | "p50" | "p75" | "finished" | "failed";

/** One row of the hero video block: a step's people, and their share of those who saw it. */
export interface VideoStep {
  key: VideoStepKey;
  label: string;
  people: number;
  /** Of the people who saw the video; null when nobody did. */
  share: number | null;
}

/** The video page's presenter video (its hero), step by step, from PostHog. */
export interface HeroVideoBlock {
  /** The days read: the range's own, from HERO_VIDEO_SEEN_FROM on; null when none are. */
  days: { from: string; to: string } | null;
  /** Each step, PostHog's failure, or null when it wasn't read. */
  steps: PostHogResult<VideoStep[]> | null;
  /** What the figures can't see in this range, said under them. */
  notes: string[];
}

/** What the headline figures divide, for their info cards ("990 ÷ 10,086 = 9.8%"). */
export interface LandingCounts {
  visits: number | null;
  starts: number | null;
  subs: number;
  /** The range's finishers who bought a full unlock, so far. */
  fullBuyers: number;
  /** Sales paid in the range, EUR. */
  revenue: number;
}

export interface LandingPayload extends PageHead {
  /** The six headline figures, against the period before (all traffic). */
  tiles: Tile[];
  counts: LandingCounts;
  rows: ArmRow[];
  /** Each test in the rows, one line: its number and name, then its state, dated. */
  tests: string[];
  /** Why a test's bounce and time are blank: its PostHog read failed. */
  unread: string[];
  /** Every landing visit in the range together: the engagement table's last row. */
  engagement: PostHogResult<LandingEngagement> | null;
  /**
   * Pay to start's two pages, step by step (payToStartFor), for a range starting by
   * PAY_TO_START_LAST_DAY; null when they could not be read, and left out for a range starting
   * later: the section is history, never a retired funnel at zero.
   */
  payFirst?: { rows: PayFirstRow[]; notes: string[] } | null;
  /** The presenter video, step by step: how many of those who saw it tapped play, and on. */
  heroVideo: HeroVideoBlock;
  /** What loveiq.org's visitors answer on our own cookie banner, from 4 Dec 2026. */
  cookieBanner: CookieBanner;
}

/**
 * Pay to start's last day: its switch (pay_to_start_checkout) went off on 27 Nov 2026 at 05:59
 * Berlin, and its pages have sent visitors to the survey since.
 */
export const PAY_TO_START_LAST_DAY = "2026-11-27";

/** One pay-to-start page, step by step. */
export interface PayFirstRow {
  key: "full" | "pre";
  /** "/sexual-archetype · €29.99". */
  name: string;
  /** "Pay to start · full". */
  sub: string;
  visitors: number | null;
  checkout: number;
  paid: number;
  /** Paid ÷ visitors. */
  v2p: number | null;
  /** Of the paying buyers ("Paid"), the share who then finished the survey. */
  p2c: number | null;
  /** Paying buyers who started the survey; null where it can't be told (paidStarted). */
  started: number | null;
}

/** payToStartFor's notes about what this table doesn't show: ads, the free survey, today. */
const NOT_PAY_FIRST = [
  /^No ad in this range/,
  /^Pay after the report/,
  /page after the survey was on/,
  /the free survey's visits/,
  /^Today is still running/,
];

/** The two pay-to-start pages, from their funnels (payToStartFor). */
function payFirstRows(pts: PtsPayload): PayFirstRow[] {
  return (["full", "pre"] as const).flatMap((key): PayFirstRow[] => {
    const x = pts.funnels.find((f) => f.key === key);
    if (!x || !x.live) return [];
    const step = (pick: (label: string) => boolean) => x.steps.find((s) => pick(s.label))?.n ?? 0;
    const visitors = x.steps.find((s) => s.label === "Visits")?.n ?? null;
    const paid = step((l) => l.startsWith("Paid"));
    return [
      {
        key,
        name: `${key === "full" ? "/sexual-archetype" : "/sexual-archetype/initial"} · ${x.label.replace("Pay to start · ", "")}`,
        sub: key === "full" ? "Pay to start · full" : "Pay to start · €1.99 pre",
        visitors,
        checkout: step((l) => l === "Checkout started"),
        paid,
        v2p: visitors ? paid / visitors : null,
        p2c: paid > 0 && x.paidFinished !== undefined ? x.paidFinished / paid : null,
        started: x.paidStarted ?? null,
      },
    ];
  });
}

/** Under this many PostHog visits (or timed views) in an arm, its bounce and time are noise. */
const PH_MIN = 30;

function armRow(
  facts: Facts,
  test: LandingTest,
  w: { from: string; to: string },
  arm: string,
  role: "Control" | "Variant",
  today: string,
  ph: LandingArmEngagement | undefined,
  /** "Free survey": pay to start's finishers and their starts are out, as on every page. */
  free = false,
  /** The free survey sold no EUR 1.99 (its gate off): the pre-unlock rate is blank, never 0%. */
  preOff = false
): ArmRow {
  const inWindow = (d: string) => d >= w.from && d <= w.to;
  const inFunnel = (x: { pts?: boolean }) => !(free && x.pts);
  // Our own probes are never counted, here as on every page (classifySource "test").
  const visits = facts.visits
    .filter(
      (v) =>
        v.arm === arm &&
        inWindow(v.day) &&
        classifySource({ src: v.src, med: null, ads: false }) !== "test"
    )
    .reduce((n, v) => n + v.n, 0);
  const complete = armStartsComplete(w.from, today);
  const starts = facts.starts
    .filter(
      (s) =>
        s.arm === arm &&
        inWindow(s.day) &&
        !(s.known && classifySource(s) === "test") &&
        inFunnel(s)
    )
    .reduce((n, s) => n + s.n, 0);
  const subs = facts.subs.filter(
    (s) => s.arm === arm && inWindow(s.day) && classifySource(s) !== "test" && inFunnel(s)
  );
  const payers = subs.filter((s) => s.paidAt);
  const revenue = Math.round(payers.reduce((n, s) => n + s.revenue, 0) * 100) / 100;
  const phOk = ph !== undefined && ph.sessions >= PH_MIN;
  return {
    testKey: test.key,
    test: test.name,
    label: `${role} · ${LANDING_ARM_NAMES.get(arm) ?? arm}`,
    arm,
    status:
      test.to === null
        ? "Running"
        : test.paused
          ? "Paused"
          : test.winner === arm
            ? "Winner"
            : "Ended",
    from: w.from,
    to: w.to,
    visits,
    starts: complete ? starts : null,
    subs: subs.length,
    paid: payers.length,
    revenue,
    revenueSq: payers.reduce((n, s) => n + s.revenue * s.revenue, 0),
    startCvr: complete ? ratio(starts, visits) : null,
    submitCvr: ratio(subs.length, visits),
    paymentCvr: ratio(payers.length, visits),
    // Pre-unlocks (the Initial plan) per visit, as the other rates; blank over a window that
    // reaches back before it was on sale (nobody could, so the rate would read low).
    preCvr:
      w.from >= PRE_ON_SALE_FROM && !preOff
        ? ratio(subs.filter((s) => preBuysOf(s).length > 0).length, visits)
        : null,
    fullCvr: ratio(subs.filter((s) => s.full).length, visits),
    perVisit: ratio(revenue, visits),
    phSessions: phOk ? ph.sessions : null,
    phBounced: phOk ? ph.bounced : null,
    bounce: phOk ? ratio(ph.bounced, ph.sessions) : null,
    medianSeconds: phOk ? ph.medianSeconds : null,
    meanSeconds: phOk ? ph.meanSeconds : null,
    phTimed: phOk ? ph.timed : null,
    phTimeSq: phOk ? ph.sqSeconds : null,
    cta: phOk ? ratio(ph.cta, ph.sessions) : null,
    scroll: phOk ? ph.scroll.map((n) => ratio(n, ph.leaves)) : null,
  };
}

function pageEngagement(
  all: LandingArmEngagement[],
  time: PostHogResult<LandingTime> | null
): LandingEngagement {
  const sessions = all.reduce((n, e) => n + e.sessions, 0);
  const leaves = all.reduce((n, e) => n + e.leaves, 0);
  const scroll = [0, 1, 2, 3].map((i) => all.reduce((n, e) => n + e.scroll[i]!, 0));
  return {
    sessions,
    bounce: ratio(
      all.reduce((n, e) => n + e.bounced, 0),
      sessions
    ),
    cta: ratio(
      all.reduce((n, e) => n + e.cta, 0),
      sessions
    ),
    // Medians do not add up across versions: the page's own, read for every visit at once.
    medianSeconds: time && time.ok ? time.value.median : null,
    meanSeconds: time && time.ok ? time.value.mean : null,
    scroll: ["25%", "50%", "75%", "100%"].map((label, i) => ({
      label,
      share: ratio(scroll[i]!, leaves),
    })),
  };
}

/** The video block's rows, in its order: a watch's steps, then the starts that failed. */
const VIDEO_STEPS: Array<{ key: VideoStepKey; label: string; of: (v: HeroVideo) => number }> = [
  { key: "saw", label: "Saw the video", of: (v) => v.saw },
  { key: "tapped", label: "Tapped play", of: (v) => v.tapped },
  { key: "started", label: "Started", of: (v) => v.started },
  { key: "p25", label: "Reached 25%", of: (v) => v.reached[0] },
  { key: "p50", label: "Reached 50%", of: (v) => v.reached[1] },
  { key: "p75", label: "Reached 75%", of: (v) => v.reached[2] },
  { key: "finished", label: "Finished", of: (v) => v.finished },
  { key: "failed", label: "Failed to start", of: (v) => v.failed },
];

/**
 * The presenter video's block over the range: each step's people and their share of the people
 * who saw it, read from HERO_VIDEO_SEEN_FROM on, with what the figures can't see.
 */
function heroVideoBlock(
  from: string,
  to: string,
  read: PostHogResult<HeroVideo> | null
): HeroVideoBlock {
  const first = rangeLabel(HERO_VIDEO_SEEN_FROM, HERO_VIDEO_SEEN_FROM);
  const days = heroVideoWindow(from, to);
  if (!days)
    return {
      days: null,
      steps: null,
      notes: [`PostHog records who saw the video from ${first}: pick a range reaching that day.`],
    };
  const notes =
    days.from === from
      ? []
      : [
          `Read from ${first}: PostHog records who saw the video from that day, and a play before it would have no view to be a share of.`,
        ];
  if (!read || !read.ok) return { days, steps: read, notes };
  const v = read.value;
  // A start comes after a tap, so fewer taps than starts means days before taps were recorded.
  if (v.tapped < v.started)
    notes.push(
      `Tapped play is recorded from ${day(HERO_VIDEO_TAP_FROM)}, so here it counts fewer people than Started: Started, a tap whose film began, is the closest measure for the days before it.`
    );
  return {
    days,
    steps: {
      ok: true,
      value: VIDEO_STEPS.map((s) => ({
        key: s.key,
        label: s.label,
        people: s.of(v),
        share: ratio(s.of(v), v.saw),
      })),
    },
    notes,
  };
}

export function buildLanding(input: {
  facts: Facts;
  /** The period before, for the headline figures; null when there is none. */
  previous: Facts | null;
  filters: ApFilters;
  today: string;
  now: Date;
  /** Per test key (engagementWindows), PostHog's engagement by arm. */
  armEngagement: Record<string, PostHogResult<LandingArmEngagement[]>>;
  engagement: PostHogResult<LandingArmEngagement[]> | null;
  /** The page's time on page over the range, every version together. */
  pageTime?: PostHogResult<LandingTime> | null;
  /** Pay to start's figures for the range (payToStartFor); null when not read. */
  pts?: PtsPayload | null;
  /** The report's EUR 1.99 gate now, read under "Free survey" only; null when it couldn't be. */
  gateOn?: boolean | null;
  /** PostHog's hero video over heroVideoWindow's days; null (or left out) when not read. */
  video?: PostHogResult<HeroVideo> | null;
  /** ap_cookie_consent's days over cookieWindow's; null (or left out) when they couldn't be read. */
  cookies?: CookieDay[] | null;
  /** PostHog's people who saw the cookie banner over cookieWindow's days; null when not read. */
  cookieReach?: PostHogResult<CookieReachDay[]> | null;
}): LandingPayload {
  const { facts, previous, filters: f, today, now } = input;
  const rows: ArmRow[] = [];
  const tests: string[] = [];
  const unread: string[] = [];
  // "Free survey" sells the EUR 1.99 only through the report's gate: with it off and none sold,
  // the arms' pre-unlock rate is blank with why, as the tile's is.
  const preFreeWhy =
    f.funnel === "free"
      ? freePreBlocked(
          input.gateOn,
          subsIn(facts, {
            assessment: "a",
            source: "all",
            device: "all",
            tier: "all",
            visitor: "all",
            funnel: "free",
          }).some((s) => preBuysOf(s).length > 0)
        )
      : null;
  for (const test of LANDING_TESTS) {
    const w = testWindow(test, facts.from, facts.to, today);
    if (!w) continue;
    const ph = input.armEngagement[test.key];
    const byArm = new Map(ph && ph.ok ? ph.value.map((e) => [e.arm, e]) : []);
    rows.push(
      ...test.arms.map((arm, i) =>
        armRow(
          facts,
          test,
          w,
          arm,
          i === 0 ? "Control" : "Variant",
          today,
          // These open the page only on the way back from the survey, never as a page to stay on.
          skipsLandingPage(arm) ? undefined : byArm.get(arm),
          f.funnel === "free",
          preFreeWhy !== null
        )
      )
    );
    tests.push(testLine(test, today));
    // A failed read is not a small sample: the table says which it was.
    if (ph && !ph.ok)
      unread.push(
        `${test.name}: bounce, median time, CTA clicks and scroll are blank. ${ph.error}`
      );
  }

  // The page reads every visit (the visit log has no source, device, tier or visitor
  // history): its notes must not describe filters a shared link carried in from another page.
  const all: ApFilters = { ...f, source: "all", device: "all", tier: "all", visitor: "all" };
  const pageHead = head(all, today, now);
  const notes = [...pageHead.notes];
  // The tile and the tests' Pre-unlock CVR are blank: said once, for both.
  if (preFreeWhy) notes.push(preFreeWhy);
  if (facts.from < POSTHOG_FROM)
    notes.push(
      `Bounce, time, CTA clicks and scroll come from PostHog, which starts on ${rangeLabel(POSTHOG_FROM, POSTHOG_FROM)}.`
    );

  return {
    ...pageHead,
    ...landingTiles(facts, previous, all, today, now, input.gateOn),
    notes,
    rows,
    tests,
    unread,
    engagement:
      input.engagement === null
        ? null
        : input.engagement.ok
          ? { ok: true, value: pageEngagement(input.engagement.value, input.pageTime ?? null) }
          : input.engagement,
    // Pay to start is history: a range starting after its last day has no section. Free survey
    // leaves it out, here as on every page: its pages aren't the free funnel.
    payFirst:
      facts.from > PAY_TO_START_LAST_DAY
        ? undefined
        : f.funnel === "free"
          ? {
              rows: [],
              notes: [
                "The Funnel filter is on Free survey, which leaves pay to start out: pick All funnels to see its pages.",
              ],
            }
          : input.pts
            ? {
                rows: payFirstRows(input.pts),
                // Before its pages went live, when they did is all there is to say; then
                // payToStartFor's notes about the pages, and why a blank Started survey is blank.
                notes: input.pts.funnels.some(
                  (x) => x.key !== "after" && x.key !== "gate" && !x.live
                )
                  ? [
                      `Pay to start's pages went live on ${rangeLabel(PAY_TO_START_FROM, PAY_TO_START_FROM)}: pick a range reaching that day.`,
                    ]
                  : [
                      ...input.pts.notes.filter((x) => !NOT_PAY_FIRST.some((re) => re.test(x))),
                      ...(payFirstRows(input.pts).some((r) => r.started === null)
                        ? [
                            `Started survey is recorded from ${rangeLabel(SURVEY_STARTED_FROM, SURVEY_STARTED_FROM)}: a paying buyer before then who hasn't finished the survey can't be told apart from one who never started.`,
                          ]
                        : []),
                    ],
              }
            : null,
    heroVideo: heroVideoBlock(facts.from, facts.to, input.video ?? null),
    cookieBanner: cookieBanner(input.cookies, facts.from, facts.to, input.cookieReach),
  };
}

/**
 * The design's six figures over every visit, against the period before: survey start and
 * completion, pre-unlock and full-unlock purchases per finished survey, and revenue per
 * visitor (per visit: the visit log counts a browser once a day) and per finished survey.
 * Starts that aren't all recorded leave their rates blank.
 */
function landingTiles(
  facts: Facts,
  previous: Facts | null,
  f: ApFilters,
  today: string,
  now: Date,
  /** The report's EUR 1.99 gate now (under "Free survey" only). */
  gateOn?: boolean | null
): { tiles: Tile[]; counts: LandingCounts } {
  const scope: Scope = {
    assessment: "a",
    source: "all",
    device: "all",
    tier: "all",
    visitor: "all",
    funnel: f.funnel ?? "all",
  };
  const t = totals(facts, scope);
  const p = comparableStarts(
    previous ? totals(previous, scope) : null,
    facts.from,
    previous?.from ?? null,
    today
  );
  const startsWhy = startsComplete(facts.from, today)
    ? null
    : "Survey starts before 18 Sep 2026 are incomplete once their drafts are cleared.";
  // The finishers who bought a full unlock so far: the same people as the submissions they are
  // a share of. The earlier period is read at the same age, as every "so far" rate is.
  const fullBuyers = (x: Facts, from = x.from, to = x.to) =>
    subsIn(x, scope, from, to).filter((s) => s.full).length;
  // And those who pre-unlocked (EUR 1.99) so far, the same way.
  const preBuyers = (x: Facts, from = x.from, to = x.to) =>
    subsIn(x, scope, from, to).filter((s) => preBuysOf(s).length > 0).length;
  // "Free survey" sells the EUR 1.99 only through the report's gate: with it off and none sold,
  // blank with why, never 0%.
  const preWhy = f.funnel === "free" ? freePreBlocked(gateOn, preBuyers(facts) > 0) : null;
  const prevAged = previous ? ageMatched(previous, sameAge(facts, previous, now)) : null;
  const points = trendBuckets(facts.from, facts.to);
  const spark = (pick: (from: string, to: string) => number | null) =>
    points.map((b) => pick(b.from, b.to));
  const startsOk = (from: string) => startsComplete(from, today);
  // A tile with nothing to compare with says why, in grey where the change would stand (the
  // Survey page's words), never a bare dash. `gap`: what the period before is missing.
  const noCmp = (prev: number | null, gap: string | null = null): string | undefined =>
    prev !== null
      ? undefined
      : !comparisonRange(f)
        ? "No comparison while today runs"
        : `No comparison: ${!p ? "the period before is before LoveIQ's records" : (gap ?? "nothing in the period before")}`;
  const startsGap = p?.starts === null ? "earlier starts incomplete" : null;
  const visitsGap = p?.visits === null ? "earlier visits not counted" : null;
  const tile = (
    key: string,
    label: string,
    unit: Tile["unit"],
    value: number | null,
    prev: number | null,
    sparkline: Array<number | null>,
    blocked: string | null = null,
    note?: string
  ): Tile => ({
    key,
    label,
    unit,
    value,
    prev,
    goodWhen: "up",
    spark: sparkline,
    foot: "",
    blocked,
    trend: "",
    ...(note !== undefined && !blocked ? { note } : {}),
  });
  const full = fullBuyers(facts);
  const prevFull = prevAged && p ? fullBuyers(prevAged) : null;
  // Nobody could pre-unlock before it was on sale: an earlier period has no rate to compare.
  const prevPre = prevAged && p && previous!.from >= PRE_ON_SALE_FROM ? preBuyers(prevAged) : null;
  const prevStart = p ? ratio(p.starts, p.visits) : null;
  const prevComplete = p ? ratio(p.subs, p.starts) : null;
  const prevFullCvr = p && prevFull !== null ? ratio(prevFull, p.subs) : null;
  const prevPreCvr = p && prevPre !== null ? ratio(prevPre, p.subs) : null;
  const prevPerVisit = p ? ratio(p.revenue, p.visits) : null;
  const prevPerSub = p ? ratio(p.revenue, p.subs) : null;
  const tiles = [
    tile(
      "start-cvr",
      "Survey start CVR",
      "pct",
      ratio(t.starts, t.visits),
      prevStart,
      spark((from, to) => {
        const x = totals(facts, scope, from, to);
        return startsOk(from) ? ratio(x.starts, x.visits) : null;
      }),
      startsWhy,
      noCmp(prevStart, startsGap ?? visitsGap)
    ),
    tile(
      "complete-cvr",
      "Survey complete CVR",
      "pct",
      ratio(t.subs, t.starts),
      prevComplete,
      spark((from, to) => {
        const x = totals(facts, scope, from, to);
        return startsOk(from) ? ratio(x.subs, x.starts) : null;
      }),
      startsWhy,
      noCmp(prevComplete, startsGap)
    ),
    tile(
      "pre-cvr",
      "Pre-unlock CVR",
      "pct",
      facts.from < PRE_ON_SALE_FROM || preWhy ? null : ratio(preBuyers(facts), t.subs),
      preWhy ? null : prevPreCvr,
      preWhy
        ? []
        : spark((from, to) =>
            from < PRE_ON_SALE_FROM
              ? null
              : ratio(preBuyers(facts, from, to), totals(facts, scope, from, to).subs)
          ),
      facts.from < PRE_ON_SALE_FROM
        ? `Pre-unlock figures start on ${day(PRE_ON_SALE_FROM)}, its first whole day on sale (from the evening before): pick a range from that day on.`
        : preWhy,
      // The period before reaches back to days it wasn't on sale: its rate would read low.
      noCmp(
        prevPreCvr,
        p && previous!.from < PRE_ON_SALE_FROM ? `on sale only from ${day(PRE_ON_SALE_FROM)}` : null
      )
    ),
    tile(
      "full-cvr",
      "Full-unlock CVR",
      "pct",
      ratio(full, t.subs),
      prevFullCvr,
      spark((from, to) => ratio(fullBuyers(facts, from, to), totals(facts, scope, from, to).subs)),
      null,
      noCmp(prevFullCvr)
    ),
    tile(
      "rev-visit",
      "Revenue / visitor",
      "eur3",
      ratio(t.revenue, t.visits),
      prevPerVisit,
      spark((from, to) => {
        const x = totals(facts, scope, from, to);
        return ratio(x.revenue, x.visits);
      }),
      null,
      noCmp(prevPerVisit, visitsGap)
    ),
    tile(
      "rev-sub",
      "Revenue / survey complete",
      "eur3",
      ratio(t.revenue, t.subs),
      prevPerSub,
      spark((from, to) => {
        const x = totals(facts, scope, from, to);
        return ratio(x.revenue, x.subs);
      }),
      null,
      noCmp(prevPerSub)
    ),
  ];
  return {
    tiles,
    counts: {
      visits: t.visits,
      starts: t.starts,
      subs: t.subs,
      fullBuyers: full,
      revenue: t.revenue,
    },
  };
}
