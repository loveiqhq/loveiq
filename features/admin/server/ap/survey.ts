/**
 * The survey's questions for AP-Analytics: who reached each one and who left there (the
 * people the Notion drop-off page counts, through the same get_survey_dropoff_runs), plus
 * time, going back and passing without an answer (ap_survey_steps).
 */
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import {
  EMAIL_QID,
  fetchDropoffRuns,
  segmentsOf,
  tallyRuns,
  type DropoffRun,
  type Segment,
} from "@features/admin/server/dropoff-report";
import { surveyQuestionNames } from "@features/admin/server/friction-metrics";
import { fetchAllRows, supabaseFetch } from "@features/admin/server/supabase";
import { TODAY_DETAILS_SINCE } from "@features/survey/survey2/details";
import { SURVEY_2_DETAILS_QID, SURVEY_2_ENDINGS } from "@features/survey/survey2/order";
import { orderAskedQuestions } from "@features/survey/ui/questionOrder";
import {
  assignDetailsQuestionsArm,
  type DetailsQuestionsArm,
} from "@shared/experiments/detailsQuestionsArm";
import { assignMicroRewardsArm, type MicroRewardsArm } from "@shared/experiments/microRewardsArm";
import {
  QUESTION_ORDER_TEST_END,
  QUESTION_ORDER_WINNER,
  questionOrderArmAt,
  SURVEY_2_ARM,
  SURVEY_2_TEST_END,
  SURVEY_2_TEST_START,
  type ClassicOrderArm,
  type QuestionOrderArm,
} from "@shared/experiments/questionOrderArm";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";
import { surveyQuestions } from "@/data/survey-data";

import { grainOf, rangeLabel, trendBuckets, windowOf, type ApFilters, type Grain } from "./filters";
import { switchSpell } from "./guide";
import { draftsKeptFrom, EVENTS_COMPLETE_FROM, ratio, STEP_DEVICE_FROM } from "./metrics";

export interface QuestionRow {
  id: string;
  /** Its number in today's order; 0 for a question no longer asked. */
  n: number;
  text: string;
  chapter: string;
  type: string;
  /**
   * The runs that got at least this far in their order: every question before the furthest a
   * run reached along it (furthestAlong) counts it, so no question has more than the one before.
   */
  reached: number;
  /**
   * The runs it was put to: those recorded on it and those it was in between for (a step lost
   * while the tab was in the background), not those begun before it was added. What its
   * drop-out rate is a share of.
   */
  shown: number;
  /** Shown it, all traffic: what skipped (all traffic, both orders) is a share of. */
  shownAll: number;
  exits: number;
  /** Exits over the runs it was shown to. */
  dropRate: number | null;
  medianMs: number | null;
  wentBack: number;
  skipped: number;
  /** Exits per point of the trend line (all traffic, this order), by the day of the last step. */
  exitsTrend: number[];
  /**
   * First asked during the range (ap_survey_steps' first_asked): the runs begun before passed it
   * unasked, so it was shown only to those begun after.
   */
  newInRange: boolean;
}

/**
 * The question funnel per order. The opening-order test (C13, #4): from 6 Oct 2026 (20:46 Berlin)
 * half of the new runs were asked five later questions first and four of the first ones much
 * later. Counted in one order, those runs reach question 6 without question 5, and the funnel
 * rises (21 Oct 2026 call). So each order has its own funnel: `rows` the survey's old order,
 * `test` the test's. The new order won: every run begun from QUESTION_ORDER_TEST_END (21 Nov
 * 2026) is asked it, so a range after that has its runs in `test`.
 */
export interface SurveyQuestions {
  /**
   * In the survey's old order: every run before the test, its control arm during it, and a
   * draft begun in that arm and resumed after the end.
   */
  rows: QuestionRow[];
  /** People who reached at least one question, in the survey's old order. */
  people: number;
  /** The test's new order, everyone's since the end, when the range has runs in it. */
  test: { rows: QuestionRow[]; people: number } | null;
  /**
   * Survey 2.0's screens (Mark's survey review, behind the `survey_2` switch), when the range has
   * runs asked them: its own order, wording and screens, so its own funnel.
   */
  survey2: { rows: QuestionRow[]; people: number } | null;
  /**
   * The Survey 2.0 test's Control (registry #14), when the range has 2.0 runs and starts by its last
   * day: the new order's runs begun from its switch-on (SURVEY_2_TEST_START) to its end
   * (SURVEY_2_TEST_END), buyers' runs left out. Outside those times every new run was asked one
   * version, in no test, so the new order's own funnel holds more.
   */
  survey2Control: { rows: QuestionRow[]; people: number } | null;
  /**
   * The same test's runs per half (Control the new order, Variant Survey 2.0), each in the half it
   * was asked: those that answered question 1 (went past it, or finished) and those that finished.
   * A run still answering, or whose last step falls after the range, isn't counted yet.
   */
  survey2Test: Record<"control" | "variant", Survey2TestCounts> | null;
  /**
   * The test of Survey 2.0's last questions (switch survey_2_details): each version's funnel, its
   * runs each in the version it was asked (detailsVersion), or null when the range has none.
   */
  detailsA: { rows: QuestionRow[]; people: number } | null;
  detailsB: { rows: QuestionRow[]; people: number } | null;
  /**
   * The micro-rewards test (switch survey_2_micro_rewards): the funnels of the runs with them, in
   * their own order (three questions later), one per version of the last questions, or null when
   * the range has none. Survey 2.0's and the versions' own funnels keep the runs without.
   */
  survey2Rewards: { rows: QuestionRow[]; people: number } | null;
  detailsARewards: { rows: QuestionRow[]; people: number } | null;
  detailsBRewards: { rows: QuestionRow[]; people: number } | null;
  /**
   * Per version, Before (Survey 2.0's runs with today's last page) and A and B: the runs that
   * answered question 1, reached the last questions, finished, and said yes to the newsletter. A
   * run still answering isn't counted yet. Null when the range has no Survey 2.0 run.
   */
  detailsTest: Record<DetailsVersion, DetailsTestCounts> | null;
  /**
   * When the test's switch first went on (switchSpell), kept once it is off, or null: never on, or
   * unread.
   */
  detailsSince: string | null;
  /** When it went off again, or null: on, or never on. */
  detailsUntil: string | null;
  /**
   * When the micro-rewards' switch first went on (switchSpell), kept once it is off, or null:
   * never on, or unread. The Sheets section lists them from that day.
   */
  rewardsSince: string | null;
  /** When it went off again, or null: on, or never on. */
  rewardsUntil: string | null;
  /** Each time it was off in between, [switch-off, switch-on again] (switchSpell); missing: none. */
  rewardsGaps?: Array<[string, string]>;
  /**
   * Per half of the micro-rewards test, its Survey 2.0 runs begun while the switch was on: those
   * that answered question 1, reached question 10 and finished. A run still answering isn't
   * counted yet. Null until the switch went on.
   */
  rewardsTest: Record<MicroRewardsArm, RewardsTestCounts> | null;
  /**
   * What each question's median time, went back and skipped are read over beyond a funnel's own
   * runs (ap_survey_steps reads them per version, never per run), or null. "both orders": the old
   * and new orders' funnels in a range with runs in both, as a step doesn't record which order a
   * run was asked; Survey 2.0's funnel and its test's Control always read their own. "all
   * versions": every funnel, from a reader that gives no versions (before 20261214220000).
   */
  pooled: "all versions" | "both orders" | null;
  segment: Segment;
  /** Why the filters could not be applied to the questions, if they could not. */
  blocked: string | null;
  /** What to know before reading the funnel over this range. */
  notes: string[];
  trendLabels: string[];
  /** What one point of the exits trend is: a day, a week or a month. */
  trendGrain: Grain;
}

/** A Survey 2.0 run's last questions: today's page (Before), or a version of the test of them. */
export type DetailsVersion = "before" | DetailsQuestionsArm;

/** One version of the test of the last questions: its runs, by how far they got. */
export interface DetailsTestCounts {
  answered: number;
  reached: number;
  finished: number;
  optedIn: number;
}

/** One half of the micro-rewards test: its runs, by how far they got. */
export interface RewardsTestCounts {
  answered: number;
  reached10: number;
  finished: number;
}

/** One half of the Survey 2.0 test: its runs that answered question 1, and of them those that finished. */
export interface Survey2TestCounts {
  answered: number;
  finished: number;
}

interface Steps {
  steps: Array<{
    q_id: string;
    went_back: number;
    skipped: number;
    median_ms: number | null;
    timed: number;
  }>;
  exits: Array<{ q_id: string; day: string; n: number }>;
  /** Our own finished test runs' sessions; absent from older readers. */
  staff?: string[];
  /** Runs begun once the order test was live: their first questions, in the order reached. */
  orders?: Array<{ s: string; q: string[] }>;
  /** Runs with steps in the range that began before it (a resumed draft): an earlier start. */
  earlier?: string[];
  /** When each question was first asked, by anyone (its first step or answer), by id. */
  first_asked?: Record<string, string>;
  /**
   * Every question's text as survey_question keeps it, retired ones too: a range reaching back
   * to when one was asked lists it by name, never by a bare id.
   */
  texts?: Record<string, string>;
  /**
   * Each question's time, went back and skipped per version (20261214220000): "survey2", "classic"
   * (both classic orders) and "control2" (the Survey 2.0 test's Control). Absent from an older
   * reader: then only `steps`, every version's together.
   */
  versions?: Array<{
    v: string;
    q_id: string;
    went_back: number;
    skipped: number;
    median_ms: number | null;
    timed: number;
  }>;
  /**
   * Pay to start's buyers' survey drafts (prepaid_report_access.survey_session_id): in no survey
   * test. Null when they couldn't be read; absent from a reader that doesn't say.
   */
  buyers?: string[] | null;
  /**
   * The runs that pressed Next on question 1 with an answer (a forward step on their first
   * screen), from the Survey 2.0 test's switch-on: they answered it even when no later step of
   * theirs was recorded. Null when they couldn't be read; absent from a reader that doesn't say.
   */
  answeredQ1?: string[] | null;
  /**
   * The runs with a completed submission, from the Survey 2.0 test's switch-on: finished, even
   * when the step that says so was lost (1 of the test's first 84 finishers). Null when they
   * couldn't be read; absent from a reader that doesn't say.
   */
  submitted?: string[] | null;
  /** Of `submitted`, the runs that said yes to the newsletter (marketing_opt_in). */
  optedIn?: string[] | null;
  /** When the switch of the test of Survey 2.0's last questions first went on (switchSpell), or null. */
  detailsSince?: string | null;
  /** When it went off again (switchSpell), or null: on, or never on. */
  detailsUntil?: string | null;
  /** When the micro-rewards' switch first went on (switchSpell), or null. */
  rewardsSince?: string | null;
  /** When it went off again (switchSpell), or null: on, or never on. */
  rewardsUntil?: string | null;
  /** Each time it was off in between, [switch-off, switch-on again] (switchSpell). */
  rewardsGaps?: Array<[string, string]> | null;
}

/** Version A's and B's own last screens: the newsletter question (16015) is both's. */
const A_OWN = SURVEY_2_ENDINGS.a.filter((q) => !SURVEY_2_ENDINGS.b.includes(q));
const B_OWN = SURVEY_2_ENDINGS.b.filter((q) => !SURVEY_2_ENDINGS.a.includes(q));

/**
 * A Survey 2.0 run's last questions: the version whose own screens it reached (B's page, A's email
 * or name), today's page (Before) when it reached that or began while the test's switch was off
 * (before `from`, its switch-on, null: never on; from `until`, its switch-off, null: still on),
 * else the version its session draws, as the survey dealt it.
 */
export function detailsVersion(
  r: Pick<DropoffRun, "sessionId" | "reached" | "startedAt">,
  from: number | null,
  until: number | null = null
): DetailsVersion {
  if (B_OWN.some((q) => r.reached.includes(q))) return "b";
  if (A_OWN.some((q) => r.reached.includes(q))) return "a";
  if (
    r.reached.includes(SURVEY_2_DETAILS_QID) ||
    from === null ||
    r.startedAt < from ||
    (until !== null && r.startedAt >= until)
  )
    return "before";
  return assignDetailsQuestionsArm(r.sessionId) ?? "before";
}

/** A switch's gaps (switchSpell) as times: each [switch-off, switch-on again]. */
export const gapTimes = (
  gaps: Array<[string, string]> | null | undefined
): Array<[number, number]> =>
  (gaps ?? []).map(([off, back]) => [Date.parse(off), Date.parse(back)]);

/**
 * Whether a switch was on at `t`: from `from`, its switch-on (null: never on), to `until`, its
 * switch-off (null: still on), but not in a gap, when it was off in between.
 */
export function switchedOnAt(
  t: number,
  from: number | null,
  until: number | null,
  gaps: ReadonlyArray<readonly [number, number]> = []
): boolean {
  if (from === null || t < from || (until !== null && t >= until)) return false;
  return !gaps.some(([off, back]) => t >= off && t < back);
}

/**
 * A Survey 2.0 run's half of the micro-rewards test: the half its session draws, as the survey
 * dealt it, when it began while the switch was on (switchedOnAt); else none.
 */
export function rewardsHalf(
  r: Pick<DropoffRun, "sessionId" | "startedAt">,
  from: number | null,
  until: number | null = null,
  gaps: ReadonlyArray<readonly [number, number]> = []
): MicroRewardsArm {
  if (!switchedOnAt(r.startedAt, from, until, gaps)) return "off";
  return assignMicroRewardsArm(r.sessionId) ?? "off";
}

/**
 * How many of `order`'s questions up to the furthest of `qs` were passed over, or null when `qs`
 * were not reached in that order. A step lost while a tab was in the background is one; a run of
 * the other order skips a dozen or more.
 */
function skipped(qs: string[], order: string[]): number | null {
  let last = -1;
  for (const q of qs) {
    const i = order.indexOf(q);
    if (i <= last) return null;
    last = i;
  }
  return last + 1 - qs.length;
}

/**
 * The order a run was asked in. A run with no entry began before the test (the survey's order)
 * or after its end (the new order). Otherwise the order its first questions follow with the
 * fewest passed over; when both fit as well (it left within the shared opening), the order a
 * fresh run begun then was given: the arm its session drew during the test, the new order
 * after it (questionOrderArmAt).
 *
 * Survey 2.0 when its screens fit the run better than either classic order. It opens on 10003 and
 * asks the name on its last screen, so a classic run (which opens on the name) never fits it, and
 * a 2.0 run fits it with nothing passed over. A tie stays classic.
 */
export function runOrder(
  sessionId: string,
  firstQuestions: Map<string, string[]>,
  orders: Record<ClassicOrderArm, string[]> & { survey2?: string[] },
  startedAt: number
): QuestionOrderArm {
  const qs = firstQuestions.get(sessionId);
  if (!qs)
    return startedAt >= Date.parse(QUESTION_ORDER_TEST_END) ? QUESTION_ORDER_WINNER : "control";
  const control = skipped(qs, orders.control);
  const variant = skipped(qs, orders.variant);
  const survey2 = orders.survey2 ? skipped(qs, orders.survey2) : null;
  const beats = (classic: number | null) => classic === null || survey2! < classic;
  if (survey2 !== null && beats(control) && beats(variant)) return SURVEY_2_ARM;
  if (variant === null && control !== null) return "control";
  if (control === null && variant !== null) return "variant";
  if (control !== null && variant !== null && control !== variant)
    return control < variant ? "control" : "variant";
  return questionOrderArmAt(sessionId, startedAt);
}

/**
 * What a range's question steps are read over beyond each funnel's own runs (SurveyQuestions.pooled):
 * with versions, only the classic orders share theirs; without, every order and version does.
 */
export function pooledOver(
  arms: ReadonlySet<QuestionOrderArm>,
  versioned: boolean
): SurveyQuestions["pooled"] {
  if (!versioned) return arms.size > 1 ? "all versions" : null;
  return arms.has("control") && arms.has("variant") ? "both orders" : null;
}

/**
 * The runs a classic order asked, Survey 2.0's left out: each placed by its own first questions, as
 * runOrder places a run here (get_survey_dropoff_runs keeps them in the order asked). The weekly
 * drop-off KPI counts by question id in today's classic order, and 2.0 asks many of the same ids in
 * its own order and words.
 */
export function classicRuns(runs: DropoffRun[]): DropoffRun[] {
  const ids = (arm: QuestionOrderArm) => askedQuestions(400, arm).map((q) => q.qId);
  const orders = { control: ids("control"), variant: ids("variant"), survey2: ids(SURVEY_2_ARM) };
  const from = Date.parse(SURVEY_2_TEST_START);
  // Nobody was asked 2.0 before its switch-on. A run's steps are the week's only: one resumed
  // across a Monday from part-way can read as 2.0's (ponytail: its first steps ever would settle it).
  return runs.filter(
    (r) =>
      r.startedAt < from ||
      runOrder(
        r.sessionId,
        new Map([[r.sessionId, r.reached.slice(0, 6)]]),
        orders,
        r.startedAt
      ) !== SURVEY_2_ARM
  );
}

/** The runs Survey 2.0 asked: every run classicRuns leaves out. */
export function survey2Runs(runs: DropoffRun[]): DropoffRun[] {
  const classic = new Set(classicRuns(runs));
  return runs.filter((r) => !classic.has(r));
}

/**
 * The questions' segment for the filter bar's state over a range from `from` (read on `today`),
 * or why there is none. A run's device is recorded from STEP_DEVICE_FROM, and an unfinished
 * run keeps its source only while its draft does (30 days): over a range reaching back past
 * either, the segment would hold only the runs that kept it, so it isn't read.
 */
export function questionSegment(
  f: Pick<ApFilters, "source" | "device" | "tier" | "assessment" | "visitor">,
  from: string,
  today: string
): {
  segment: Segment;
  blocked: string | null;
} {
  if (f.tier !== "all")
    return { segment: "All traffic", blocked: "Survey steps don't record the country tier." };
  if (f.visitor !== "all") {
    return {
      segment: "All traffic",
      blocked: "Survey steps can't be split into new and returning visitors.",
    };
  }
  if (f.source !== "all" && f.device !== "all") {
    return {
      segment: "All traffic",
      blocked: "Survey steps split by source or by device, not both at once.",
    };
  }
  if (f.source === "google_ads") {
    return from < draftsKeptFrom(today)
      ? {
          segment: "All traffic",
          blocked:
            "An unfinished run keeps its source only while its draft does (30 days): pick a range within the last 30 days to split it by source.",
        }
      : { segment: "Google Ads", blocked: null };
  }
  if (f.source !== "all") {
    return {
      segment: "All traffic",
      blocked: "Survey steps tell Google Ads apart from everything else, not finer sources.",
    };
  }
  if (f.device === "tablet") {
    return {
      segment: "All traffic",
      blocked: "Survey steps tell phones from computers here, not tablets.",
    };
  }
  if ((f.device === "phone" || f.device === "computer") && from < STEP_DEVICE_FROM) {
    return {
      segment: "All traffic",
      blocked: `Survey steps record the device from ${rangeLabel(STEP_DEVICE_FROM, STEP_DEVICE_FROM)}: pick a range from that day on.`,
    };
  }
  if (f.device === "phone") return { segment: "Phone", blocked: null };
  if (f.device === "computer") return { segment: "Computer", blocked: null };
  return { segment: "All traffic", blocked: null };
}

/** Why "Free survey" doesn't narrow the question funnel. */
export const FREE_FUNNEL_NOTE =
  "All funnels: we only know a survey was paid for in advance once it is finished, so the Funnel filter can't narrow the question funnel.";

/** A run whose last step is this recent is still on that question, not gone from it. */
export const IN_PROGRESS_MS = 30 * 60_000;

/** Runs begun before this (Berlin) were asked the email question first: it moved near the end on 16 Aug 2026. */
export const EMAIL_FIRST_UNTIL = Date.parse("2026-08-17T00:00:00+02:00");

/**
 * How far a run got along an order (`at`: each question's place in it): the furthest place of
 * the questions it was asked, and the first, where it began (a run recorded from part-way, as
 * steps were before cookies were accepted until 18 Sep 2026, still passed the questions before).
 * The email question asked first, by a run begun before EMAIL_FIRST_UNTIL, is left out: placed
 * on today's order, a run that left at question 2 would "reach" question 61. A later run whose
 * first step is the email question was recorded from part-way, as any other. Null when nothing
 * is left.
 */
export function furthestAlong(
  reached: readonly string[],
  at: ReadonlyMap<string, number>,
  startedAt: number
): { low: number; high: number } | null {
  let low = Infinity;
  let high = -1;
  for (const q of reached) {
    const i = at.get(q);
    if (i === undefined || (q === EMAIL_QID && high < 0 && startedAt < EMAIL_FIRST_UNTIL)) continue;
    low = Math.min(low, i);
    high = Math.max(high, i);
  }
  return high < 0 ? null : { low, high };
}

async function fetchSteps(from: string, to: string): Promise<Steps> {
  const { since, until } = windowOf({ from, to });
  const s2From = Math.max(since.getTime(), Date.parse(SURVEY_2_TEST_START));
  const [res, questions, buyers, answeredQ1, finishers, details, rewards] = await Promise.all([
    supabaseFetch("/rest/v1/rpc/ap_survey_steps", {
      method: "POST",
      body: JSON.stringify({ p_from: from, p_to: to }),
      timeoutMs: 30_000,
    }),
    // A name is a nicety: a failed read leaves retired questions by their id, not the page.
    supabaseFetch("/rest/v1/survey_question?select=frontend_qid,question&frontend_qid=not.is.null")
      .then((r) => {
        if (!r.ok) throw new Error(`survey_question ${r.status}`);
        return r.json() as Promise<Array<{ frontend_qid: string; question: string }>>;
      })
      .catch((err: unknown) => {
        logger.warn({ err }, "AP: the survey's question texts could not be read");
        return [];
      }),
    // The Survey 2.0 test leaves buyers out; unread, it is left out itself (null), not the page.
    fetchAllRows<{ survey_session_id: string }>(
      "/rest/v1/prepaid_report_access?paid_at=not.is.null&survey_session_id=not.is.null" +
        "&select=survey_session_id&order=id.asc"
    ).then(
      (rows) => rows?.map((r) => r.survey_session_id) ?? null,
      (err: unknown) => {
        logger.warn({ err }, "AP: pay to start's buyers could not be read");
        return null;
      }
    ),
    // Who answered question 1 for the Survey 2.0 test: pressed Next on their first screen with an
    // answer. Unread, the test is left out (null), not the page.
    s2From >= until.getTime()
      ? Promise.resolve([])
      : fetchAllRows<{ session_id: string }>(
          "/rest/v1/survey_behavior_event?direction=eq.forward&answered=is.true&question_index=eq.0" +
            `&created_at=gte.${encodeURIComponent(new Date(s2From).toISOString())}` +
            `&created_at=lt.${encodeURIComponent(until.toISOString())}` +
            "&select=session_id&order=id.asc"
        ).then(
          (rows) => rows?.map((r) => r.session_id) ?? null,
          (err: unknown) => {
            logger.warn({ err }, "AP: who answered question 1 could not be read");
            return null;
          }
        ),
    // Who finished, for the same test and the test of its last questions, and who said yes to the
    // newsletter: unread, a run is finished by its own steps.
    s2From >= until.getTime()
      ? Promise.resolve([])
      : fetchAllRows<{ session_id: string; marketing_opt_in: boolean | null }>(
          "/rest/v1/survey_submission?status=eq.completed&session_id=not.is.null" +
            `&created_date_time=gte.${encodeURIComponent(new Date(s2From).toISOString())}` +
            `&created_date_time=lt.${encodeURIComponent(until.toISOString())}` +
            "&select=session_id,marketing_opt_in&order=id.asc"
        ).catch((err: unknown) => {
          logger.warn({ err }, "AP: the Survey 2.0 test's finished runs could not be read");
          return null;
        }),
    // When the test of Survey 2.0's last questions was on (null: never, or unread).
    switchSpell("survey_2_details"),
    // And the micro-rewards' (survey_2_micro_rewards).
    switchSpell("survey_2_micro_rewards"),
  ]);
  if (!res.ok) throw new Error(`ap_survey_steps failed (${res.status})`);
  const raw = (await res.json()) as Partial<Steps> | null;
  if (!raw || !Array.isArray(raw.steps) || !Array.isArray(raw.exits))
    throw new Error("ap_survey_steps: unexpected shape");
  return {
    ...(raw as Steps),
    texts: Object.fromEntries(questions.map((q) => [q.frontend_qid, q.question])),
    buyers,
    answeredQ1,
    submitted: finishers && finishers.map((r) => r.session_id),
    optedIn:
      finishers && finishers.filter((r) => r.marketing_opt_in === true).map((r) => r.session_id),
    detailsSince: details?.since ?? null,
    detailsUntil: details?.until ?? null,
    rewardsSince: rewards?.since ?? null,
    rewardsUntil: rewards?.until ?? null,
    rewardsGaps: rewards?.gaps ?? [],
  };
}

export function buildSurveyQuestions(
  runs: Awaited<ReturnType<typeof fetchDropoffRuns>>,
  steps: Steps,
  from: string,
  to: string,
  segment: Segment,
  blocked: string | null,
  now = Date.now()
): SurveyQuestions {
  // Our own test runs are out, as everywhere on these pages, and so are runs begun before the
  // range (a draft resumed in it, a survey that ran past midnight into it): an earlier
  // period's starts, as ap_facts dates a start. Each question then counts the range's runs.
  const out = new Set([...(steps.staff ?? []), ...(steps.earlier ?? [])]);
  const kept = runs.filter(
    (r) => !out.has(r.sessionId) && reportingDay(new Date(r.startedAt)) >= from
  );
  const names = surveyQuestionNames(400);
  const meta = new Map(surveyQuestions.map((q) => [q.qId, q]));
  // Survey 2.0's own screens (the 16016 areas, the details page, version B's page of the test of
  // its last questions), which the data doesn't hold.
  for (const q of [
    ...orderAskedQuestions(surveyQuestions, SURVEY_2_ARM),
    ...orderAskedQuestions(surveyQuestions, SURVEY_2_ARM, "b"),
  ])
    if (!meta.has(q.qId)) meta.set(q.qId, q);
  const stepOf = new Map(steps.steps.map((s) => [s.q_id, s]));
  // Each version's own steps, when the reader gives them: a funnel reads its version's.
  const versionOf = (v: string) =>
    steps.versions
      ? new Map(steps.versions.filter((s) => s.v === v).map((s) => [s.q_id, s]))
      : stepOf;
  const points = trendBuckets(from, to);
  // When each question was first asked: one first asked after the range wasn't asked in it,
  // one first asked during it was asked only of the runs begun since.
  const firstAsked = new Map(
    Object.entries(steps.first_asked ?? {}).map(([q, at]) => [q, Date.parse(at)] as const)
  );
  const askedBy = (q: string, at: number) => !(firstAsked.get(q)! > at);
  const firstDay = (q: string) =>
    firstAsked.has(q) ? reportingDay(new Date(firstAsked.get(q)!)) : null;
  const asked = {
    control: askedQuestions(400, "control"),
    variant: askedQuestions(400, "variant"),
    survey2: askedQuestions(400, SURVEY_2_ARM),
  };
  // The test of Survey 2.0's last questions: each version's screens.
  const askedDetails: Record<DetailsQuestionsArm, typeof asked.survey2> = {
    a: askedQuestions(400, SURVEY_2_ARM, "a"),
    b: askedQuestions(400, SURVEY_2_ARM, "b"),
  };
  // The micro-rewards half's screens: today's last page's, or each version's.
  const askedWith: Record<DetailsVersion, typeof asked.survey2> = {
    before: askedQuestions(400, SURVEY_2_ARM, null, "on"),
    a: askedQuestions(400, SURVEY_2_ARM, "a", "on"),
    b: askedQuestions(400, SURVEY_2_ARM, "b", "on"),
  };
  const ids = {
    control: asked.control.map((q) => q.qId),
    variant: asked.variant.map((q) => q.qId),
    survey2: asked.survey2.map((q) => q.qId),
  };
  const firstQuestions = new Map((steps.orders ?? []).map((o) => [o.s, o.q]));
  const armOf = new Map(
    kept.map((r) => [r.sessionId, runOrder(r.sessionId, firstQuestions, ids, r.startedAt)])
  );
  // A run still on a question (a step in the last half hour) hasn't left it.
  const gone = (r: DropoffRun) =>
    !(r.lastAt !== null && r.lastAt !== undefined && now - r.lastAt < IN_PROGRESS_MS);
  let unplaced = 0;

  const funnel = (
    arm: QuestionOrderArm,
    /**
     * Only these of its runs: the Survey 2.0 test's (already counted in the order's own funnel), or
     * one version's of the test of Survey 2.0's last questions.
     */
    only?: (r: DropoffRun) => boolean,
    /** That version, whose screens the funnel's rows are. */
    details?: DetailsQuestionsArm,
    /** The half of the micro-rewards test: "on" asks in its own order. */
    half: MicroRewardsArm = "off"
  ): { rows: QuestionRow[]; people: number } => {
    // eslint-disable-next-line security/detect-object-injection -- both are closed unions.
    const without = details ? askedDetails[details] : asked[arm];
    const list = half === "on" ? askedWith[details ?? "before"] : without;
    // Questions first asked after the range weren't asked in it: not rows.
    const order = list.filter((q) => !(firstDay(q.qId)! > to));
    // Survey 2.0's rows read as 2.0 asks them (askedQuestions); the classic ones as the data has them.
    const asAsked = new Map(arm === SURVEY_2_ARM ? order.map((q) => [q.qId, q.name]) : []);
    const at = new Map(order.map((q, i) => [q.qId, i]));
    const runsOfArm = kept.filter((r) => armOf.get(r.sessionId) === arm && (!only || only(r)));
    // How far each run got along the order (furthestAlong): every question up to there was
    // passed (a step lost while the tab was in the background, an answer given on the landing
    // page's card, a question added after the run began). Each question counts the runs that
    // got at least that far, so none has more than the one before it (Marcus and Eman, 24 Oct
    // 2026). A question no longer asked keeps the runs recorded on it. A run leaves at its last
    // question when that is on its way along the order; one that never got to the order's
    // first questions (asked the email question first, then gone) is in no row.
    const along = new Map(
      runsOfArm.map((r) => [r.sessionId, furthestAlong(r.reached, at, r.startedAt)])
    );
    const known = new Set(list.map((q) => q.qId));
    const offOrder = (r: DropoffRun) => r.reached.filter((q) => !at.has(q) && !known.has(q));
    const exitOf = (r: DropoffRun): string | null => {
      if (!r.leftAt || !gone(r)) return null;
      const span = along.get(r.sessionId);
      const i = at.get(r.leftAt);
      if (i === undefined) return known.has(r.leftAt) ? null : r.leftAt;
      return span && i >= span.low && i <= span.high ? r.leftAt : null;
    };
    const passed = runsOfArm.map((r) => {
      const span = along.get(r.sessionId);
      const reached = new Set(offOrder(r));
      if (span) for (let i = 0; i <= span.high; i++) reached.add(order[i]!.qId);
      return { ...r, reached: [...reached], leftAt: exitOf(r) };
    });
    // The runs in no row (the email question asked first, and nothing else), in the segment shown;
    // once, in the order's own funnel.
    if (!only)
      unplaced += runsOfArm.filter(
        (r) => !along.get(r.sessionId) && !offOrder(r).length && segmentsOf(r).includes(segment)
      ).length;
    // What each run was put: the questions along its way from where it began to its furthest
    // (a step lost in the background is not a question it skipped), but not one first asked
    // after the run began. The rates of a question (drop-out, skipped) are over these runs.
    const shown = runsOfArm.map((r) => {
      const span = along.get(r.sessionId);
      const reached = new Set(offOrder(r));
      if (span)
        for (let i = span.low; i <= span.high; i++) {
          const q = order[i]!.qId;
          if (askedBy(q, r.startedAt) || r.reached.includes(q)) reached.add(q);
        }
      return { ...r, reached: [...reached], leftAt: exitOf(r) };
    });
    // The time, went back and skipped of this funnel's version: Survey 2.0's, the Survey 2.0
    // test's Control's (its runs, `only`), or the classic survey's.
    const own = versionOf(arm === SURVEY_2_ARM ? "survey2" : only ? "control2" : "classic");
    const tallies = tallyRuns(passed);
    const tally = tallies.get(segment) ?? { people: 0, byQuestion: new Map() };
    const shownTallies = tallyRuns(shown);
    const put = shownTallies.get(segment) ?? { people: 0, byQuestion: new Map() };
    const putAll = shownTallies.get("All traffic") ?? { people: 0, byQuestion: new Map() };
    // Exits per day: the same runs' exits (the segment's), on the day of their last step.
    const exitDays = new Map<string, string[]>();
    for (const r of passed)
      if (r.leftAt && r.lastAt && segmentsOf(r).includes(segment))
        exitDays.set(r.leftAt, [
          ...(exitDays.get(r.leftAt) ?? []),
          reportingDay(new Date(r.lastAt)),
        ]);
    const exitsTrend = (qId: string) =>
      points.map((b) => (exitDays.get(qId) ?? []).filter((d) => d >= b.from && d <= b.to).length);
    const extra = [...tally.byQuestion.keys()].filter((id) => !known.has(id)).sort();
    const rows: QuestionRow[] = [
      ...order.map((q) => ({ id: q.qId, n: q.n })),
      ...extra.map((id) => ({ id, n: 0 })),
    ]
      .map(({ id, n }) => {
        const t = tally.byQuestion.get(id) ?? { reached: 0, left: 0 };
        const shownTo = put.byQuestion.get(id)?.reached ?? 0;
        const s = own.get(id);
        const day = firstDay(id);
        return {
          id,
          n,
          text:
            asAsked.get(id) ?? names.get(id) ?? meta.get(id)?.question ?? steps.texts?.[id] ?? id,
          chapter: meta.get(id)?.chapter ?? "",
          type: meta.get(id)?.answerType ?? "",
          reached: t.reached,
          shown: shownTo,
          shownAll: putAll.byQuestion.get(id)?.reached ?? 0,
          exits: t.left,
          dropRate: ratio(t.left, shownTo),
          medianMs: s && s.timed > 0 && s.median_ms !== null ? Number(s.median_ms) : null,
          wentBack: s ? Number(s.went_back) : 0,
          skipped: s ? Number(s.skipped) : 0,
          exitsTrend: exitsTrend(id),
          newInRange: day !== null && day >= from && day <= to,
        };
      })
      .filter((r) => r.reached > 0 || r.n > 0);
    return { rows, people: tally.people };
  };

  const survey = funnel("control");
  const inTest = kept.some((r) => armOf.get(r.sessionId) === "variant");
  const test = inTest ? funnel("variant") : null;
  const in2 = kept.some((r) => armOf.get(r.sessionId) === SURVEY_2_ARM);
  // The test of Survey 2.0's last questions: each 2.0 run in the version it was asked. Survey 2.0's
  // own funnel keeps the runs with today's last page; each version has its own.
  const detailsFrom = steps.detailsSince ? Date.parse(steps.detailsSince) : null;
  const detailsTo = steps.detailsUntil ? Date.parse(steps.detailsUntil) : null;
  const runs2 = kept.filter((r) => armOf.get(r.sessionId) === SURVEY_2_ARM);
  const versionOfRun = new Map(
    runs2.map((r) => [r.sessionId, detailsVersion(r, detailsFrom, detailsTo)] as const)
  );
  // The micro-rewards test: each 2.0 run in the half its session drew while the switch was on.
  // Measured in today's order, a run with them would pass 01002 before it was asked it, so the
  // runs with them have funnels of their own, in their order, per version.
  const rewardsFrom = steps.rewardsSince ? Date.parse(steps.rewardsSince) : null;
  const rewardsTo = steps.rewardsUntil ? Date.parse(steps.rewardsUntil) : null;
  const rewardsGaps = gapTimes(steps.rewardsGaps);
  const cellOf = (r: DropoffRun) =>
    `${versionOfRun.get(r.sessionId)}:${rewardsHalf(r, rewardsFrom, rewardsTo, rewardsGaps)}`;
  const cells = new Set(runs2.map(cellOf));
  const funnel2 = (v: DetailsVersion, half: MicroRewardsArm) =>
    cells.has(`${v}:${half}`)
      ? funnel(
          SURVEY_2_ARM,
          v === "before" && cells.size === 1 ? undefined : (r) => cellOf(r) === `${v}:${half}`,
          v === "before" ? undefined : v,
          half
        )
      : null;
  const survey2 = funnel2("before", "off");
  const detailsA = funnel2("a", "off");
  const detailsB = funnel2("b", "off");
  // The Survey 2.0 test (registry #14): the runs begun from its switch-on to its end, each in the
  // half it was asked (its order, read from its questions, never the half its session drew),
  // buyers' runs left out (a buyer is in no survey test). Unread buyers leave the test out, never
  // in its Control. A range that starts after its end has none of its runs: no test, no note.
  const testFrom = Date.parse(SURVEY_2_TEST_START);
  const testUntil = Date.parse(SURVEY_2_TEST_END);
  const buyers = steps.buyers === null ? null : new Set(steps.buyers ?? []);
  const answeredQ1 = steps.answeredQ1 === null ? null : new Set(steps.answeredQ1 ?? []);
  const inTest2 = (r: DropoffRun) =>
    r.startedAt >= testFrom && r.startedAt < testUntil && !buyers?.has(r.sessionId);
  const submitted = new Set(steps.submitted ?? []);
  const { since, until: untilAt } = windowOf({ from, to });
  const until = untilAt.getTime();
  const reaches2 = in2 && since.getTime() < testUntil;
  const half = (arm: QuestionOrderArm): Survey2TestCounts => {
    // eslint-disable-next-line security/detect-object-injection -- arm is a closed union.
    const at = new Map(asked[arm].map((q, i) => [q.qId, i]));
    let answered = 0;
    let finished = 0;
    for (const r of kept) {
      if (armOf.get(r.sessionId) !== arm || !inTest2(r) || !segmentsOf(r).includes(segment))
        continue;
      // Finished (its survey submitted, even if the step that says so was lost), or gone from its
      // last step half an hour ago; one still on a question waits.
      const done = submitted.has(r.sessionId) || (r.leftAt === null && (r.lastAt ?? 0) < until);
      if (!done && !(r.leftAt !== null && gone(r))) continue;
      // Answered question 1: Next pressed on it, a later one reached (an answer on the landing
      // card passed it too), or finished.
      if (
        done ||
        answeredQ1?.has(r.sessionId) ||
        (furthestAlong(r.reached, at, r.startedAt)?.high ?? 0) >= 1
      )
        answered += 1;
      if (done) finished += 1;
    }
    return { answered, finished };
  };
  const test2 = reaches2 && buyers !== null && answeredQ1 !== null;
  // Per version of the test of Survey 2.0's last questions, by the Survey 2.0 test's rules: a run
  // finished or gone, never one still answering. It reached the last questions on any of its
  // version's last screens (a step lost in the background is not a screen skipped), or finished.
  const optedIn = new Set(steps.optedIn ?? []);
  // From today's last page's current form: Before is the page A and B replace (TODAY_DETAILS_SINCE),
  // and every run of A or B began later, at the switch-on or after.
  const pageFrom = Date.parse(TODAY_DETAILS_SINCE);
  const detailsCount = (v: DetailsVersion): DetailsTestCounts => {
    // eslint-disable-next-line security/detect-object-injection -- v is a closed union.
    const list = v === "before" ? asked.survey2 : askedDetails[v];
    const at = new Map(list.map((q, i) => [q.qId, i]));
    // eslint-disable-next-line security/detect-object-injection -- v is a closed union.
    const last = v === "before" ? [SURVEY_2_DETAILS_QID] : SURVEY_2_ENDINGS[v];
    const c: DetailsTestCounts = { answered: 0, reached: 0, finished: 0, optedIn: 0 };
    for (const r of kept) {
      if (versionOfRun.get(r.sessionId) !== v || r.startedAt < pageFrom) continue;
      if (!segmentsOf(r).includes(segment)) continue;
      const done = submitted.has(r.sessionId) || (r.leftAt === null && (r.lastAt ?? 0) < until);
      if (!done && !(r.leftAt !== null && gone(r))) continue;
      if (
        done ||
        answeredQ1?.has(r.sessionId) ||
        (furthestAlong(r.reached, at, r.startedAt)?.high ?? 0) >= 1
      )
        c.answered += 1;
      if (done || last.some((q) => r.reached.includes(q))) c.reached += 1;
      if (done) c.finished += 1;
      if (done && optedIn.has(r.sessionId)) c.optedIn += 1;
    }
    return c;
  };
  // The micro-rewards test, by the same rules: each Survey 2.0 run begun while its switch was on,
  // in the half its session drew, read along its own order (questions 1 to 10 are every order's).
  const alongOf = new Map<string, Map<string, number>>();
  const rewardsCount = (h: MicroRewardsArm): RewardsTestCounts => {
    const c: RewardsTestCounts = { answered: 0, reached10: 0, finished: 0 };
    for (const r of runs2) {
      if (!switchedOnAt(r.startedAt, rewardsFrom, rewardsTo, rewardsGaps)) continue;
      if (rewardsHalf(r, rewardsFrom, rewardsTo, rewardsGaps) !== h) continue;
      if (!segmentsOf(r).includes(segment)) continue;
      const done = submitted.has(r.sessionId) || (r.leftAt === null && (r.lastAt ?? 0) < until);
      if (!done && !(r.leftAt !== null && gone(r))) continue;
      const v = versionOfRun.get(r.sessionId)!;
      const cell = `${v}:${h}`;
      if (!alongOf.has(cell)) {
        // eslint-disable-next-line security/detect-object-injection -- v is a closed union.
        const list = h === "on" ? askedWith[v] : v === "before" ? asked.survey2 : askedDetails[v];
        alongOf.set(cell, new Map(list.map((q, i) => [q.qId, i])));
      }
      const high = furthestAlong(r.reached, alongOf.get(cell)!, r.startedAt)?.high ?? -1;
      if (done || answeredQ1?.has(r.sessionId) || high >= 1) c.answered += 1;
      if (done || high >= 9) c.reached10 += 1;
      if (done) c.finished += 1;
    }
    return c;
  };
  const notes: string[] = [];
  if (reaches2 && !test2)
    notes.push(
      "Who paid before the survey, or who answered question 1, could not be read just now, so the Survey 2.0 test is left out."
    );
  if (from < EVENTS_COMPLETE_FROM)
    notes.push(
      `Survey steps are recorded for everyone from ${rangeLabel(EVENTS_COMPLETE_FROM, EVENTS_COMPLETE_FROM)}; before, only for visitors who accepted cookies, so fewer runs reach the last question here than the Submissions tile counts.`
    );
  if (unplaced > 0)
    notes.push(
      `${unplaced.toLocaleString("en-US")} run${unplaced === 1 ? "" : "s"} answered only the email question, then left (it came first until 16 Aug 2026). ${unplaced === 1 ? "It counts" : "They count"} in the runs above the table but ${unplaced === 1 ? "sits" : "sit"} in no row, because that question now comes near the end.`
    );
  return {
    rows: survey.rows,
    people: survey.people,
    test,
    survey2,
    survey2Control: test2 ? funnel(QUESTION_ORDER_WINNER, inTest2) : null,
    survey2Test: test2
      ? { control: half(QUESTION_ORDER_WINNER), variant: half(SURVEY_2_ARM) }
      : null,
    detailsA,
    detailsB,
    survey2Rewards: funnel2("before", "on"),
    detailsARewards: funnel2("a", "on"),
    detailsBRewards: funnel2("b", "on"),
    detailsTest: versionOfRun.size
      ? { before: detailsCount("before"), a: detailsCount("a"), b: detailsCount("b") }
      : null,
    detailsSince: steps.detailsSince ?? null,
    detailsUntil: steps.detailsUntil ?? null,
    rewardsSince: steps.rewardsSince ?? null,
    rewardsUntil: steps.rewardsUntil ?? null,
    rewardsGaps: steps.rewardsGaps ?? [],
    rewardsTest: rewardsFrom === null ? null : { off: rewardsCount("off"), on: rewardsCount("on") },
    pooled: pooledOver(new Set(armOf.values()), Boolean(steps.versions)),
    segment,
    blocked,
    notes,
    trendLabels: points.map((b) => b.label),
    trendGrain: grainOf(from, to),
  };
}

const cache = new Map<string, { at: number; value: Promise<SurveyQuestions> }>();

/** The questions for a range and the filters' segment (cached for five minutes). */
export function fetchSurveyQuestions(
  from: string,
  to: string,
  f: Pick<ApFilters, "source" | "device" | "tier" | "assessment" | "visitor" | "funnel"> = {
    source: "all",
    device: "all",
    tier: "all",
    assessment: "all",
    visitor: "all",
  },
  now = Date.now()
): Promise<SurveyQuestions> {
  const { segment, blocked } = questionSegment(f, from, reportingDay(new Date(now)));
  const free = f.funnel === "free";
  const key = `${from}|${to}|${segment}|${blocked ?? ""}|${free}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < 5 * 60_000) return hit.value;
  const { since, until } = windowOf({ from, to });
  const value = Promise.all([fetchDropoffRuns(since, until), fetchSteps(from, to)]).then(
    ([runs, steps]) => {
      const q = buildSurveyQuestions(runs, steps, from, to, segment, blocked, now);
      // A run is known to be pay to start's only once its survey is finished and claimed.
      return free ? { ...q, notes: [FREE_FUNNEL_NOTE, ...q.notes] } : q;
    }
  );
  cache.set(key, { at: now, value });
  value.catch(() => cache.delete(key));
  if (cache.size > 50) cache.delete(cache.keys().next().value!);
  return value;
}
