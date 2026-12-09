/**
 * AP-Analytics, Survey · the Survey 2.0 test (registry #14; Mark, sync of 25 Nov 2026): while the
 * `survey_2` switch is on, half of the new runs get Survey 2.0 and half today's survey (the new
 * order, the question order test's winner). Decided by the share of the runs that answered question
 * 1 that went on to finish, per half, counted from the switch-on (SURVEY_2_TEST_START). Read beside
 * it: pre-unlock money per finisher and the share who pay, crossed with the price test (#13), the
 * marketing opt-in rate, the median time and the expert-talk requests (17004 answered Yes).
 *
 * Each half is the version a run was actually asked, never the half its session id drew: a run's
 * order from its questions (survey.ts runOrder) for the runs, Survey 2.0's consent stamp
 * (terms_version) for the finishers. The survey's route stamps question_order_arm only into a
 * tracker that already exists, so most runs carry none. The team and pay to start's buyers are out.
 */
import { peoplePerArm } from "@features/admin/server/dropoff-report";
import { isPayToStartTracker } from "@features/pay-to-start/logic/journey";
import { CONSENT_TERMS_VERSION_SURVEY_2 } from "@features/survey/server/server";
import { EXPERT_QID, isExpertYes } from "@features/survey/survey2/expert";
import {
  GATE_PICKER_START_AT,
  type GatePickerArm,
  type GatePriceArm,
} from "@shared/experiments/gatePriceArm";
import { SURVEY_2_TEST_START } from "@shared/experiments/questionOrderArm";
import logger from "@shared/observability/logger";
import { reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import type { Table } from "./common";
import { preBuysOf, type SubFact } from "./facts";
import { rangeLabel, windowOf } from "./filters";
import { fmt } from "./format";
import { GATE_PICKER_FROM, pickerArmOf, priceArmOf } from "./gate-price-test";
import { median, ratio } from "./metrics";
import type { Survey2TestCounts, SurveyQuestions } from "./survey";
import { liveSince, proportionTest } from "./traffic";

const TEST_FROM = Date.parse(SURVEY_2_TEST_START);
/** The Berlin day the switch went on: a range ending before it has no test to read. */
const TEST_DAY = reportingDay(new Date(TEST_FROM));
const SINCE = liveSince(
  TEST_DAY,
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
  }).format(TEST_FROM)
);
/** The registry's expected gain (#14: "+3 points finishing"): what the sample is sized for. */
const EXPECTED_RISE = 0.03;
const DAY_MS = 86_400_000;
/** When the picker test began (ms): the price test's halves count no payment from then on. */
const PICKER_START = Date.parse(GATE_PICKER_START_AT);

/** The halves as the page names them; today's survey is the control. */
const HALVES = [
  { key: "control", name: "Control · today's survey", short: "Today's survey" },
  { key: "variant", name: "Variant · Survey 2.0", short: "Survey 2.0" },
] as const;

/**
 * The price tests' halves, as their stamps name them: the price test's (#13), until the picker
 * test began, then the picker test's (Marcus, 7 Dec 2026), named as its section names them.
 */
const PRICES: ReadonlyArray<{ arm: GatePriceArm | GatePickerArm; name: string; picker: boolean }> =
  [
    { arm: "fixed", name: "€1.99", picker: false },
    { arm: "choose", name: "choose your price", picker: false },
    { arm: "choose_199", name: "€1.99 version", picker: true },
    { arm: "choose_399", name: "€3.99 version", picker: true },
  ];

/** A survey finished in the range: what places it in the test and what it chose. */
export interface Survey2Row {
  id: number;
  utm_tracker: string | null;
  terms_version: string | null;
  marketing_opt_in: boolean | null;
}

export interface Survey2Readout {
  /** "Since 28 Nov 2026, 18:01 · live". */
  since: string;
  /** Per half: the runs that answered question 1, those that finished, the rate and the test. */
  readout: Table | null;
  /** Why the readout is blank, or null. */
  readoutWhy: string | null;
  /** The readout in plain words, with the sample a 3-point rise needs. */
  verdict: string;
  /** Per half: finishers, opt-in rate, median time and expert-talk requests. */
  guards: Table | null;
  /** Per half and price-test half: free finishers, who paid and what, per finisher. */
  pre: Table | null;
  /** Why the guardrails are blank, or null. */
  guardsWhy: string | null;
}

/**
 * The surveys finished in the range from the switch-on on, and the expert question's answer of
 * each Survey 2.0 one (only its option, never the phone number kept beside a Yes). Null parts
 * when unread; the page then says so.
 */
export async function readSurvey2(
  from: string,
  to: string
): Promise<{ rows: Survey2Row[] | null; expert: Map<number, string> | null }> {
  if (to < TEST_DAY) return { rows: [], expert: new Map() };
  try {
    const { since, until } = windowOf({ from, to });
    const start = new Date(Math.max(since.getTime(), TEST_FROM)).toISOString();
    const rows = await fetchAllRows<Survey2Row>(
      "/rest/v1/survey_submission?status=eq.completed" +
        `&created_date_time=gte.${encodeURIComponent(start)}` +
        `&created_date_time=lt.${encodeURIComponent(until.toISOString())}` +
        "&select=id,utm_tracker,terms_version,marketing_opt_in&order=id.asc"
    );
    const ids = (rows ?? [])
      .filter((r) => r.terms_version === CONSENT_TERMS_VERSION_SURVEY_2)
      .map((r) => r.id);
    if (!rows || !ids.length) return { rows, expert: rows && new Map() };
    const answers = await fetchAllRows<{
      survey_submission_id: number;
      answer_option: { option_text: string | null } | null;
    }>(
      `/rest/v1/survey_submission_answer?survey_submission_id=gte.${Math.min(...ids)}` +
        `&survey_submission_id=lte.${Math.max(...ids)}&survey_question.frontend_qid=eq.${EXPERT_QID}` +
        "&select=survey_submission_id,survey_question!inner(frontend_qid)," +
        "answer_option!fk_ssa_answer_option(option_text)&order=id.asc"
    );
    return {
      rows,
      expert:
        answers &&
        new Map(answers.map((a) => [a.survey_submission_id, a.answer_option?.option_text ?? ""])),
    };
  } catch (err) {
    logger.warn({ err }, "AP survey: the Survey 2.0 test's finishers could not be read");
    return { rows: null, expert: null };
  }
}

/** The readout in words: both rates, whether the gap can be called, and the sample still needed. */
function verdictOf(
  c: Survey2TestCounts,
  v: Survey2TestCounts,
  t: ReturnType<typeof proportionTest>,
  from: number,
  to: number
): string {
  if (c.answered + v.answered === 0) return "No runs in the test yet.";
  const of = (h: Survey2TestCounts) => `${fmt("count", h.finished)} of ${fmt("count", h.answered)}`;
  const rate = (h: Survey2TestCounts) => fmt("pct", ratio(h.finished, h.answered));
  const lead = `Survey 2.0: ${rate(v)} of the runs that answered question 1 finished (${of(v)}). Today's survey: ${rate(c)} (${of(c)}).`;
  const call =
    t.confidence === null
      ? `${t.why}.`
      : t.confidence >= 0.95
        ? "The gap is credible: 95% confidence or more."
        : "No clear winner yet: the gap could still be chance.";
  const base = ratio(c.finished, c.answered);
  if (base === null || base + EXPECTED_RISE >= 1) return `${lead} ${call}`;
  const need = peoplePerArm(base, base + EXPECTED_RISE);
  const have = Math.min(c.answered, v.answered);
  const size = `To tell a 3-point rise from chance takes about ${fmt("count", need)} runs per half (95% confidence, 80% power).`;
  if (have >= need) return `${lead} ${call} ${size} Both halves have them.`;
  // A day at least, so an hour of runs is not projected as a pace.
  const perDay = have / Math.max((to - from) / DAY_MS, 1);
  const days = perDay > 0 ? Math.ceil((need - have) / perDay) : Infinity;
  const day = days <= 365 ? reportingDay(new Date(to + days * DAY_MS)) : null;
  const when = day
    ? `around ${rangeLabel(day, day)} at this pace`
    : "more than a year away at this pace";
  return `${lead} ${call} ${size} The smaller half has ${fmt("count", have)}: ${when}.`;
}

export function buildSurvey2Test(input: {
  questions: Pick<SurveyQuestions, "survey2" | "survey2Test" | "blocked"> | null;
  questionsError: string | null;
  /** The page's finishers under its filters (subsIn): the team and our probes are out. */
  subs: SubFact[];
  /** readSurvey2's rows; null when unread. */
  rows: Survey2Row[] | null;
  /** readSurvey2's expert answers, by survey; null when unread. */
  expert: ReadonlyMap<number, string> | null;
  /** peopleBlocked under the filters, or null. */
  blocked: string | null;
  from: string;
  to: string;
  now: number;
}): Survey2Readout | null {
  if (input.to < TEST_DAY) return null;
  const q = input.questions;
  const counts = q?.survey2Test ?? null;
  const readoutWhy = !q
    ? (input.questionsError ?? "The questions could not be read.")
    : counts
      ? null
      : q.survey2
        ? "Who paid before the survey, or who answered question 1, could not be read just now, so the test isn't read."
        : "No Survey 2.0 runs in this range yet.";
  let readout: Table | null = null;
  let verdict = "";
  if (counts) {
    const { control: c, variant: v } = counts;
    const t = proportionTest(c.finished, c.answered, v.finished, v.answered);
    readout = {
      columns: [
        { label: "Survey 2.0 test", unit: "text" },
        { label: "Answered Q1", unit: "count", info: "survey.s2Finishing" },
        { label: "Finished", unit: "count", info: "survey.s2Finishing" },
        { label: "Finishing rate", unit: "pct", info: "survey.s2Finishing" },
        { label: "Lift vs control", unit: "pct", info: "traffic.lift" },
        { label: "Chance to beat", unit: "pct", info: "traffic.chance" },
        { label: "Confidence", unit: "pct", info: "traffic.confidence" },
      ],
      rows: [
        {
          label: HALVES[0].name,
          values: [c.answered, c.finished, ratio(c.finished, c.answered), null, null, null],
        },
        {
          label: HALVES[1].name,
          values: [
            v.answered,
            v.finished,
            ratio(v.finished, v.answered),
            t.lift,
            t.chance,
            t.confidence,
          ],
        },
      ],
      ...(q?.blocked ? { note: `All traffic: ${q.blocked}` } : {}),
    };
    const from = Math.max(TEST_FROM, reportingDayStart(input.from).getTime());
    const to = Math.min(input.now, windowOf(input).until.getTime());
    verdict = verdictOf(c, v, t, from, to);
  }

  const guardsWhy =
    input.blocked ??
    (input.rows ? null : "Which survey each finisher took could not be read just now.");
  if (guardsWhy || !input.rows)
    return { since: SINCE, readout, readoutWhy, verdict, guards: null, pre: null, guardsWhy };
  // The finishers whose run began from the switch-on, each in the version it was asked (its
  // consent stamp); buyers out, and a survey whose stamp failed, as its version can't be read.
  const rowOf = new Map(input.rows.map((r) => [r.id, r]));
  const byHalf = {
    control: [] as Array<[SubFact, Survey2Row]>,
    variant: [] as Array<[SubFact, Survey2Row]>,
  };
  for (const s of input.subs) {
    const r = rowOf.get(s.id);
    if (!r?.terms_version || s.pts || isPayToStartTracker(r.utm_tracker)) continue;
    if (!(Date.parse(s.startAt ?? "") >= TEST_FROM)) continue;
    byHalf[r.terms_version === CONSENT_TERMS_VERSION_SURVEY_2 ? "variant" : "control"].push([s, r]);
  }
  const expert = input.expert;
  const guards: Table = {
    columns: [
      { label: "Guardrails", unit: "text" },
      { label: "Finishers", unit: "count", info: "survey.s2Finishers" },
      { label: "Opt-in rate", unit: "pct", info: "survey.s2OptIn" },
      { label: "Median time", unit: "mmss", info: "survey.s2Minutes" },
      { label: "Expert talks", unit: "count", info: "survey.s2Expert" },
      { label: "Expert talk share", unit: "pct", info: "survey.s2Expert" },
    ],
    rows: HALVES.map(({ key, name }) => {
      // eslint-disable-next-line security/detect-object-injection -- key is "control" or "variant".
      const xs = byHalf[key];
      // Only Survey 2.0 asks the expert question (17004).
      const yes =
        key === "variant" && expert
          ? xs.filter(([s]) => isExpertYes(expert.get(s.id))).length
          : null;
      return {
        label: name,
        values: [
          xs.length,
          ratio(xs.filter(([, r]) => r.marketing_opt_in === true).length, xs.length),
          median(xs.flatMap(([s]) => (s.durationMs && s.durationMs > 0 ? [s.durationMs] : []))),
          key === "control" ? "Not asked" : yes,
          key === "control" ? null : ratio(yes, xs.length),
        ],
      };
    }),
    ...(expert ? {} : { note: "The expert question's answers could not be read just now." }),
  };
  // Each price test's halves in a range that reaches it: the price test's up to the day the
  // picker test began, the picker test's from that day.
  const prices = PRICES.filter(({ picker }) =>
    picker ? input.to >= GATE_PICKER_FROM : input.from <= GATE_PICKER_FROM
  );
  const pre: Table = {
    columns: [
      { label: "Half · price", unit: "text" },
      { label: "Free finishers", unit: "count", info: "survey.s2Pre" },
      { label: "Paid", unit: "count", info: "survey.s2Pre" },
      { label: "Pay rate", unit: "pct", info: "survey.s2Pre" },
      { label: "Pre-unlock € per finisher", unit: "eur", digits: 2, info: "survey.s2Pre" },
    ],
    rows: HALVES.flatMap(({ key, short }) =>
      prices.map(({ arm, name: price, picker }) => {
        // eslint-disable-next-line security/detect-object-injection -- key is "control" or "variant".
        const xs = byHalf[key].filter(([, r]) => (priceArmOf(r) ?? pickerArmOf(r)) === arm);
        // What each paid first for the pre-unlock (the price test's rule): EUR 0 is no sale. The
        // price test's halves stop at the picker test's start, as its own section does: from then
        // on they met a picker.
        const firsts = xs
          .flatMap(([s]) => preBuysOf(s).slice(0, 1))
          .filter(([at]) => picker || at * 1000 < PICKER_START);
        const revenue = firsts.reduce((n, [, amount]) => n + amount, 0);
        return {
          label: `${short} · ${price}`,
          values: [
            xs.length,
            firsts.length,
            ratio(firsts.length, xs.length),
            ratio(revenue, xs.length),
          ],
        };
      })
    ),
  };
  return { since: SINCE, readout, readoutWhy, verdict, guards, pre, guardsWhy: null };
}
