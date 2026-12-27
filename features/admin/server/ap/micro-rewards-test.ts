/**
 * AP-Analytics, Survey · the micro-rewards test (Mark's card "Six micro-rewards in survey", 17 Dec
 * 2026; switch survey_2_micro_rewards): from the minute its switch goes on, half of the new Survey
 * 2.0 runs see how others answered six of its questions, drawn from the session id apart from the
 * test of the last questions (shared/experiments/microRewardsArm.ts). Decided by the share of the
 * runs that answered question 1 that reached question 10, with against without: Mark's board puts
 * micro-rewards 1 and 2 before the survey's biggest early drop, at question 3. Completion and the
 * paid pre-unlock rate (the card's report unlock, 9.7% → 15%) are read beside it.
 *
 * A run counts in the half its session drew when it began while the switch was on (survey.ts
 * rewardsHalf); a finished survey, by its run's session. Read from Survey 2.0's switch-on's day
 * (the runs, with the last questions test's) or the switch-on (the finished surveys) to the
 * range's last day, whatever the range's first, without the team.
 */
import { isPayToStartTracker } from "@features/pay-to-start/logic/journey";
import { CONSENT_TERMS_VERSION_SURVEY_2 } from "@features/survey/server/server";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import type { Table } from "./common";
import { gapCall, switchStatus } from "./details-test";
import { fetchFactsFor, preBuysOf, type Facts, type SubFact } from "./facts";
import { windowOf, type ApFilters } from "./filters";
import { fmt } from "./format";
import { switchSpell } from "./guide";
import { ratio } from "./metrics";
import {
  gapTimes,
  rewardsHalf,
  switchedOnAt,
  type RewardsTestCounts,
  type SurveyQuestions,
} from "./survey";
import { SURVEY_2_DAY } from "./survey2-test";
import { proportionTest } from "./traffic";

const WITHOUT = "Without micro-rewards";
const WITH = "With micro-rewards";

/** The main number, as the verdict says it. */
const REACHED = "of the runs that answered question 1 reached question 10";

/** A survey finished while the test could run: what places it. */
export interface RewardsRow {
  id: number;
  session_id: string | null;
  terms_version: string | null;
  utm_tracker: string | null;
}

/** What the section reads beside the runs (readMicroRewardsTest); an unread part is null. */
export interface MicroRewardsRead {
  facts: Facts | null;
  rows: RewardsRow[] | null;
}

export interface MicroRewardsReadout {
  /** "Running since 22 Dec 2026, 10:04", "Not on yet", or that it couldn't be read. */
  status: string;
  /** Per half: the runs that answered question 1, those that reached question 10, the rate, the test. */
  readout: Table | null;
  /** Why the readout is blank, or null. */
  readoutWhy: string | null;
  /** The readout in plain words: with against without, and how far the gap can be trusted. */
  verdict: string;
  /** Per half: completion from question 1. */
  beside: Table | null;
  /** Per half: the finished surveys, and how many of them paid the pre-unlock. */
  pre: Table | null;
  /** Why the pre-unlock table is blank while the readout isn't, or null. */
  preWhy: string | null;
}

/**
 * The finished surveys from the switch's first switch-on to the end of the range's last day, and
 * their facts (who paid the pre-unlock). Null, reading nothing more, for a range ending before
 * Survey 2.0 or before the switch went on, or a switch that never went on.
 */
export async function readMicroRewardsTest(f: ApFilters): Promise<MicroRewardsRead | null> {
  if (f.to < SURVEY_2_DAY) return null;
  const spell = await switchSpell("survey_2_micro_rewards");
  if (!spell) return null;
  const day = reportingDay(new Date(spell.since));
  if (f.to < day) return null;
  const { until } = windowOf({ from: day, to: f.to });
  const unread = (what: string) => (err: unknown) => {
    logger.warn({ err }, `AP survey: the micro-rewards test's ${what} could not be read`);
    return null;
  };
  const [facts, rows] = await Promise.all([
    fetchFactsFor(day, f.to, f).catch(unread("facts")),
    fetchAllRows<RewardsRow>(
      "/rest/v1/survey_submission?status=eq.completed" +
        `&created_date_time=gte.${encodeURIComponent(spell.since)}` +
        `&created_date_time=lt.${encodeURIComponent(until.toISOString())}` +
        "&select=id,session_id,terms_version,utm_tracker&order=id.asc"
    ).catch(unread("finished surveys")),
  ]);
  return { facts, rows };
}

/** A half's rate ("50.0%"), and what it is of ("(1 of 2)"). */
const pctOf = (c: RewardsTestCounts) => fmt("pct", ratio(c.reached10, c.answered));
const countOf = (c: RewardsTestCounts) =>
  `(${fmt("count", c.reached10)} of ${fmt("count", c.answered)})`;

/**
 * Each half's finished Survey 2.0 surveys whose run began while the switch was on, placed by the
 * run's session, and how many paid the pre-unlock (AP's paid pre-unlock rate: €0 is no sale). Pay
 * to start's buyers took the classic survey, so they are out.
 */
function preOf(
  subs: SubFact[] | null,
  rows: RewardsRow[] | null,
  since: string,
  until: string | null,
  gaps: Array<[string, string]> | undefined
): Pick<MicroRewardsReadout, "pre" | "preWhy"> {
  if (!subs) return { pre: null, preWhy: "The finished surveys could not be read just now." };
  if (!rows)
    return {
      pre: null,
      preWhy: "Which half each finished survey was in could not be read just now.",
    };
  const from = Date.parse(since);
  const to = until ? Date.parse(until) : null;
  const offTimes = gapTimes(gaps);
  const rowOf = new Map(rows.map((r) => [r.id, r]));
  const withThem: SubFact[] = [];
  const without: SubFact[] = [];
  for (const s of subs) {
    const r = rowOf.get(s.id);
    if (r?.terms_version !== CONSENT_TERMS_VERSION_SURVEY_2) continue;
    if (s.pts || isPayToStartTracker(r.utm_tracker)) continue;
    const startedAt = Date.parse(s.startAt ?? "");
    if (!switchedOnAt(startedAt, from, to, offTimes)) continue;
    const half = rewardsHalf({ sessionId: r.session_id ?? "", startedAt }, from, to, offTimes);
    (half === "on" ? withThem : without).push(s);
  }
  const row = (label: string, xs: SubFact[]) => {
    const paid = xs.filter((s) => preBuysOf(s).length > 0).length;
    return { label, values: [xs.length, paid, ratio(paid, xs.length)] };
  };
  return {
    pre: {
      columns: [
        { label: "Pre-unlock", unit: "text" },
        { label: "Finished surveys", unit: "count", info: "survey.rewardsPreUnlock" },
        { label: "Paid pre-unlock", unit: "count", info: "survey.rewardsPreUnlock" },
        { label: "Paid pre-unlock rate", unit: "pct", info: "survey.rewardsPreUnlock" },
      ],
      rows: [row(WITHOUT, without), row(WITH, withThem)],
    },
    preWhy: null,
  };
}

/**
 * The section over the runs (the last questions test's read, which carries this switch's spell)
 * and its own reads (readMicroRewardsTest), or null for a range ending before Survey 2.0. Once its
 * switch went off, both halves stay, as it ran.
 */
export function buildMicroRewardsTest(input: {
  questions: Pick<
    SurveyQuestions,
    "rewardsTest" | "rewardsSince" | "rewardsUntil" | "rewardsGaps" | "blocked"
  > | null;
  questionsError: string | null;
  /** The finished surveys from the switch-on's day under the page's filters (subsIn); null when unread. */
  subs: SubFact[] | null;
  /** readMicroRewardsTest's rows; null when unread. */
  rows: RewardsRow[] | null;
  /** The range's first and last days. */
  from: string;
  to: string;
}): MicroRewardsReadout | null {
  if (input.to < SURVEY_2_DAY) return null;
  const q = input.questions;
  const blank = { readout: null, verdict: "", beside: null, pre: null, preWhy: null };
  if (!q)
    return {
      status: "Couldn't be read just now",
      ...blank,
      readoutWhy: input.questionsError ?? "The runs could not be read.",
    };
  const status = switchStatus(q.rewardsSince, q.rewardsUntil);
  const counts = q.rewardsTest;
  if (!q.rewardsSince || !counts)
    return {
      status,
      ...blank,
      readoutWhy: "Not switched on yet: it counts from the minute its switch goes on.",
    };
  if (input.to < reportingDay(new Date(q.rewardsSince)))
    return { status, ...blank, readoutWhy: "The range ends before its switch went on." };
  const t = proportionTest(
    counts.off.reached10,
    counts.off.answered,
    counts.on.reached10,
    counts.on.answered
  );
  const halves = [
    { label: WITHOUT, c: counts.off, vs: [null, null, null] },
    { label: WITH, c: counts.on, vs: [t.lift, t.chance, t.confidence] },
  ];
  const readout: Table = {
    columns: [
      { label: "Micro-rewards test", unit: "text" },
      { label: "Answered Q1", unit: "count", info: "survey.rewardsReach" },
      { label: "Reached Q10", unit: "count", info: "survey.rewardsReach" },
      { label: "Q10 rate", unit: "pct", info: "survey.rewardsReach" },
      { label: "Lift vs without", unit: "pct", info: "traffic.lift" },
      { label: "Chance to beat", unit: "pct", info: "traffic.chance" },
      { label: "Confidence", unit: "pct", info: "traffic.confidence" },
    ],
    rows: halves.map(({ label, c, vs }) => ({
      label,
      values: [c.answered, c.reached10, ratio(c.reached10, c.answered), ...vs],
    })),
    ...(q.blocked ? { note: `All traffic: ${q.blocked}` } : {}),
  };
  const beside: Table = {
    columns: [
      { label: "Read beside it", unit: "text" },
      { label: "Answered Q1", unit: "count", info: "survey.rewardsCompletion" },
      { label: "Finished", unit: "count", info: "survey.rewardsCompletion" },
      { label: "Completion", unit: "pct", info: "survey.rewardsCompletion" },
    ],
    rows: halves.map(({ label, c }) => ({
      label,
      values: [c.answered, c.finished, ratio(c.finished, c.answered)],
    })),
  };
  const { off, on } = counts;
  return {
    status,
    readout,
    readoutWhy: null,
    verdict: `${WITH}: ${pctOf(on)} ${REACHED} ${countOf(on)}. Without: ${pctOf(off)} ${countOf(off)}. ${gapCall(t)}`,
    beside,
    ...preOf(input.subs, input.rows, q.rewardsSince, q.rewardsUntil, q.rewardsGaps),
  };
}
