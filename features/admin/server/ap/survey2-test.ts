/**
 * AP-Analytics, Survey · the Survey 2.0 test (registry #14; Mark, sync of 25 Nov 2026): while the
 * `survey_2` switch is on, half of the new runs get Survey 2.0 and half today's survey (the new
 * order, the question order test's winner). Decided by the share of the runs that answered question
 * 1 that went on to finish, per half, read from the switch-on (SURVEY_2_TEST_START) to the range's
 * last day, whatever the range's first. Read beside it: pre-unlock money per finisher and the share
 * who pay, crossed with the price tests (#13, then #1015), the marketing opt-in rate, the median
 * time and the expert-talk requests (17004 answered Yes).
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
  GATE_PICKER_COUNT_FROM_AT,
  GATE_PICKER_START_AT,
  type GatePickerArm,
  type GatePriceArm,
} from "@shared/experiments/gatePriceArm";
import { SURVEY_2_TEST_START } from "@shared/experiments/questionOrderArm";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import type { Table } from "./common";
import { fetchFactsFor, preBuysOf, type Facts, type SubFact } from "./facts";
import { rangeLabel, windowOf, type ApFilters } from "./filters";
import { fmt } from "./format";
import { GATE_PICKER_WHEN, PICKER_TEST, pickerArmOf, priceArmOf } from "./gate-price-test";
import { median, ratio } from "./metrics";
import { fetchSurveyQuestions, type Survey2TestCounts, type SurveyQuestions } from "./survey";
import { proportionTest } from "./traffic";

const TEST_FROM = Date.parse(SURVEY_2_TEST_START);
/** "22:24": a moment's Berlin time. */
const berlinTime = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);
/**
 * The Berlin day the switch went on: the readout's first day, whatever the range's, and a range
 * ending before it has no test to read.
 */
export const SURVEY_2_DAY = reportingDay(new Date(TEST_FROM));
/** Registry #14 runs (no decision date set): "#14 · Running since 28 Nov 2026, 18:01". */
const SINCE = `#14 · Running since ${rangeLabel(SURVEY_2_DAY, SURVEY_2_DAY)}, ${berlinTime(TEST_FROM)}`;
/** The registry's expected gain (#14: "+3 points finishing"): what the sample is sized for. */
const EXPECTED_RISE = 0.03;
const DAY_MS = 86_400_000;
/** When the picker test began (ms): the price test's halves count no payment from then on. */
const PICKER_START = Date.parse(GATE_PICKER_START_AT);
/**
 * When the picker test's readout counts from (ms): only readers who finished from then on are in
 * its halves, as on Payment (a reader who finished before it met its earlier pages).
 */
const PICKER_COUNT_FROM = Date.parse(GATE_PICKER_COUNT_FROM_AT);

/** The halves as the page names them; today's survey is the control. */
const HALVES = [
  { key: "control", name: "Control · today's survey", short: "Today's survey" },
  { key: "variant", name: "Variant · Survey 2.0", short: "Survey 2.0" },
] as const;

/**
 * The price tests' halves, as their stamps name them, each with its test's number: the price
 * test's (#13), until the picker test began, then the picker test's (#1015, Marcus, 7 Dec 2026),
 * named as Payment's sections name them.
 */
const PRICES: ReadonlyArray<{ arm: GatePriceArm | GatePickerArm; name: string; picker: boolean }> =
  [
    { arm: "fixed", name: "€1.99 page (#13)", picker: false },
    { arm: "choose", name: "Choose your price (#13)", picker: false },
    { arm: "choose_199", name: "€1.99 version (#1015)", picker: true },
    { arm: "choose_399", name: "€3.99 version (#1015)", picker: true },
  ];

/** A survey finished in the range: what places it in the test and what it chose. */
export interface Survey2Row {
  id: number;
  utm_tracker: string | null;
  terms_version: string | null;
  marketing_opt_in: boolean | null;
}

export interface Survey2Readout {
  /** "#14 · Running since 28 Nov 2026, 18:01 · counted to 11 Dec 2026". */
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
 * The surveys finished from the switch-on to the end of `to`, and the expert question's answer of
 * each Survey 2.0 one (only its option, never the phone number kept beside a Yes). Null parts
 * when unread; the page then says so.
 */
async function readSurvey2(
  from: string,
  to: string
): Promise<{ rows: Survey2Row[] | null; expert: Map<number, string> | null }> {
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

/** What the readout reads (readSurvey2Test); a part that couldn't be read is null. */
export interface Survey2Read {
  questions: SurveyQuestions | null;
  /** The facts from the switch-on's day, whose finishers the figures beside it are read over. */
  facts: Facts | null;
  rows: Survey2Row[] | null;
  expert: Map<number, string> | null;
}

/**
 * The readout's reads, from the switch-on's day to the range's last, whatever the range's first
 * day, as the registry reads a test from its start: read over a later start's days only, the last
 * 7 days called a gap the whole test didn't show (12 Dec 2026: 96% confidence against the test's
 * 90%). Null for a range that ends before the switch-on.
 */
export async function readSurvey2Test(
  f: ApFilters,
  scope: Parameters<typeof fetchSurveyQuestions>[2]
): Promise<Survey2Read | null> {
  if (f.to < SURVEY_2_DAY) return null;
  const unread = (what: string) => (err: unknown) => {
    logger.warn({ err }, `AP survey: the Survey 2.0 test's ${what} could not be read`);
    return null;
  };
  const [questions, facts, finishers] = await Promise.all([
    fetchSurveyQuestions(SURVEY_2_DAY, f.to, scope).catch(unread("runs")),
    fetchFactsFor(SURVEY_2_DAY, f.to, f).catch(unread("facts")),
    readSurvey2(SURVEY_2_DAY, f.to),
  ]);
  return { questions, facts, ...finishers };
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

/**
 * The readout and what it is read beside, over its reads (readSurvey2Test): from the switch-on's
 * day to the range's last day `to`.
 */
export function buildSurvey2Test(input: {
  questions: Pick<SurveyQuestions, "survey2" | "survey2Test" | "blocked"> | null;
  questionsError: string | null;
  /** The finishers from the switch-on's day under the page's filters (subsIn): the team and our probes are out. */
  subs: SubFact[];
  /** readSurvey2's rows; null when unread. */
  rows: Survey2Row[] | null;
  /** readSurvey2's expert answers, by survey; null when unread. */
  expert: ReadonlyMap<number, string> | null;
  /** peopleBlocked under the filters from the switch-on's day, or null. */
  blocked: string | null;
  to: string;
  now: number;
}): Survey2Readout | null {
  if (input.to < SURVEY_2_DAY) return null;
  const since = `${SINCE} · counted to ${rangeLabel(input.to, input.to)}`;
  const q = input.questions;
  const counts = q?.survey2Test ?? null;
  const readoutWhy = !q
    ? (input.questionsError ?? "The questions could not be read.")
    : counts
      ? null
      : q.survey2
        ? "Who paid before the survey, or who answered question 1, could not be read just now, so the test isn't read."
        : "No Survey 2.0 runs by the end of this range.";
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
    const to = Math.min(input.now, windowOf({ from: SURVEY_2_DAY, to: input.to }).until.getTime());
    verdict = verdictOf(c, v, t, TEST_FROM, to);
  }

  const guardsWhy =
    input.blocked ??
    (input.rows ? null : "Which survey each finisher took could not be read just now.");
  if (guardsWhy || !input.rows)
    return { since, readout, readoutWhy, verdict, guards: null, pre: null, guardsWhy };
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
      // Only Survey 2.0 asked the expert question (17004), until it was retired in December 2026:
      // the share is over the finishers who were asked.
      const asked =
        key === "variant" && expert ? xs.flatMap(([s]) => expert.get(s.id) ?? []) : null;
      const yes = asked && asked.filter(isExpertYes).length;
      return {
        label: name,
        values: [
          xs.length,
          ratio(xs.filter(([, r]) => r.marketing_opt_in === true).length, xs.length),
          median(xs.flatMap(([s]) => (s.durationMs && s.durationMs > 0 ? [s.durationMs] : []))),
          key === "control" ? "Not asked" : yes,
          asked && ratio(yes, asked.length),
        ],
      };
    }),
    ...(expert ? {} : { note: "The expert question's answers could not be read just now." }),
  };
  // The price test (#13) ran when the switch went on; the picker test's halves (#1015) once the
  // range reaches the day its count starts.
  const picking = input.to >= PICKER_TEST.from;
  const prices = PRICES.filter(({ picker }) => !picker || picking);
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
        // A picker half counts its readers from the release its count starts at, as Payment does.
        // eslint-disable-next-line security/detect-object-injection -- key is "control" or "variant".
        const xs = byHalf[key].filter(
          ([s, r]) =>
            (priceArmOf(r) ?? pickerArmOf(r)) === arm &&
            (!picker || Date.parse(s.at) >= PICKER_COUNT_FROM)
        );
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
    note: `#13, the €1.99 page against Choose your price, ended ${GATE_PICKER_WHEN} (Choose your price won): its rows count what was paid before then.${picking ? ` #1015, today's picker against the €3.99 one, counts readers who finished from ${rangeLabel(PICKER_TEST.from, PICKER_TEST.from)}, ${berlinTime(PICKER_COUNT_FROM)}.` : ""}`,
  };
  return { since, readout, readoutWhy, verdict, guards, pre, guardsWhy: null };
}
