/**
 * AP-Analytics, Survey · the test of Survey 2.0's last questions (Mark's card "New Survey 2.0
 * iteration", 17 Dec 2026; switch survey_2_details): from the minute its switch goes on, every new
 * Survey 2.0 run gets version A (the email, the newsletter and the name, each on a screen of its
 * own) or version B (the name and email on one page, then the newsletter) in the place of today's
 * last page, drawn from its session id. Decided by the share of the runs that reached the last
 * questions that went on to finish, A against B. Before is read beside them: Survey 2.0's runs
 * with today's last page, from when it took its current form (TODAY_DETAILS_SINCE, 19 Dec 2026:
 * the page A and B replace; until then it also asked the country and postal code) to this test's
 * switch-on. Completion (from question 1) and newsletter yeses are read beside it.
 *
 * Each run counts in the version it was asked, read from its last questions (survey.ts
 * detailsVersion); one that left before them, in the version its session drew. Read from that
 * day to the range's last day, whatever the range's first, without the team.
 */
import { TODAY_DETAILS_SINCE } from "@features/survey/survey2/details";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";

import type { Table } from "./common";
import { rangeLabel, type ApFilters } from "./filters";
import { fmt } from "./format";
import { ratio } from "./metrics";
import {
  fetchSurveyQuestions,
  type DetailsTestCounts,
  type DetailsVersion,
  type SurveyQuestions,
} from "./survey";
import { berlinTime } from "./survey2-test";
import { proportionTest } from "./traffic";

/** The section's first day (Berlin): today's last page took its current form that evening. */
const PAGE_DAY = reportingDay(new Date(TODAY_DETAILS_SINCE));

/** The rows, as the page names them: Before first, then the versions. */
const VERSIONS: ReadonlyArray<{ key: DetailsVersion; name: string }> = [
  { key: "before", name: "Before · today's last page" },
  { key: "a", name: "Version A" },
  { key: "b", name: "Version B" },
];

/** The main number, as the verdict says it. */
const FINISHED = "of the runs that reached the last questions finished";

export interface DetailsReadout {
  /** "Running since 22 Dec 2026, 10:04", or "Not on yet". */
  status: string;
  /** Per version: the runs that reached the last questions, those that finished, the rate. */
  readout: Table | null;
  /** Why the readout is blank, or null. */
  readoutWhy: string | null;
  /** The readout in plain words: A against B, then Before. */
  verdict: string;
  /** Per version: completion from question 1 and the newsletter's yeses. */
  beside: Table | null;
}

/** What the section reads (readDetailsTest); unread questions are null, with why. */
export interface DetailsRead {
  questions: SurveyQuestions | null;
  error: string | null;
}

/**
 * The section's reads: Survey 2.0's runs from PAGE_DAY to the range's last day, whatever the
 * range's first, as Before counts from then. Null for a range ending sooner.
 */
export async function readDetailsTest(
  f: ApFilters,
  scope: Parameters<typeof fetchSurveyQuestions>[2]
): Promise<DetailsRead | null> {
  if (f.to < PAGE_DAY) return null;
  return fetchSurveyQuestions(PAGE_DAY, f.to, scope).then(
    (questions) => ({ questions, error: null }),
    (err: unknown) => {
      logger.warn({ err }, "AP survey: the last questions test's runs could not be read");
      return { questions: null, error: "The runs could not be read." };
    }
  );
}

/**
 * A test's switch in words, from its first switch-on and its switch-off (switchSpell): "Not on
 * yet", "Running since 22 Dec 2026, 10:04" or "Switched off … (on from …)".
 */
export function switchStatus(since: string | null, until: string | null): string {
  const at = (iso: string) => {
    const day = reportingDay(new Date(iso));
    return `${rangeLabel(day, day)}, ${berlinTime(Date.parse(iso))}`;
  };
  if (!since) return "Not on yet";
  return until ? `Switched off ${at(until)} (on from ${at(since)})` : `Running since ${at(since)}`;
}

/** How far a gap between two halves can be trusted, as the tests' verdicts say it. */
export function gapCall(t: ReturnType<typeof proportionTest>): string {
  if (t.confidence === null) return `${t.why}.`;
  return t.confidence >= 0.95
    ? "The gap is credible: 95% confidence or more."
    : "The gap could still be chance: under 95% confidence.";
}

/** A version's finishing rate ("50.0%"), and what it is of ("(1 of 2)"). */
const pctOf = (c: DetailsTestCounts) => fmt("pct", ratio(c.finished, c.reached));
const countOf = (c: DetailsTestCounts) =>
  `(${fmt("count", c.finished)} of ${fmt("count", c.reached)})`;
const rateOf = (c: DetailsTestCounts) => `${pctOf(c)} ${countOf(c)}`;

/** The readout in words: A against B and how far the gap can be trusted, then Before. */
function verdictOf(counts: Record<DetailsVersion, DetailsTestCounts>, on: boolean): string {
  const before = counts.before;
  if (!on)
    return `Not switched on yet: it counts from the minute its switch goes on. Before the test: ${pctOf(before)} ${FINISHED} ${countOf(before)}.`;
  const { a, b } = counts;
  const t = proportionTest(a.finished, a.reached, b.finished, b.reached);
  return `Version A: ${pctOf(a)} ${FINISHED} ${countOf(a)}. Version B: ${rateOf(b)}. ${gapCall(t)} Before the test: ${rateOf(before)}.`;
}

/**
 * The section over its reads (readDetailsTest), or null for a range ending before PAGE_DAY.
 * Until its switch goes on, only Before; once it went off, versions A and B stay, as it ran.
 */
export function buildDetailsTest(input: {
  questions: Pick<
    SurveyQuestions,
    "detailsTest" | "detailsSince" | "detailsUntil" | "blocked"
  > | null;
  questionsError: string | null;
  /** The range's first and last days. */
  from: string;
  to: string;
}): DetailsReadout | null {
  if (input.to < PAGE_DAY) return null;
  const q = input.questions;
  const since = q?.detailsSince ?? null;
  const status = switchStatus(since, q?.detailsUntil ?? null);
  const counts = q?.detailsTest ?? null;
  if (!counts)
    return {
      status,
      readout: null,
      readoutWhy: q
        ? "No Survey 2.0 runs by the end of this range."
        : (input.questionsError ?? "The questions could not be read."),
      verdict: "",
      beside: null,
    };
  const shown = since ? VERSIONS : VERSIONS.slice(0, 1);
  const before = counts.before;
  const readout: Table = {
    columns: [
      { label: "Last questions test", unit: "text" },
      { label: "Reached the last questions", unit: "count", info: "survey.detailsFinishing" },
      { label: "Finished", unit: "count", info: "survey.detailsFinishing" },
      { label: "Finishing rate", unit: "pct", info: "survey.detailsFinishing" },
      { label: "Lift vs before", unit: "pct", info: "traffic.lift" },
    ],
    rows: shown.map(({ key, name }) => {
      // eslint-disable-next-line security/detect-object-injection -- key is a closed union.
      const c = counts[key];
      return {
        label: name,
        values: [
          c.reached,
          c.finished,
          ratio(c.finished, c.reached),
          key === "before"
            ? null
            : proportionTest(before.finished, before.reached, c.finished, c.reached).lift,
        ],
      };
    }),
    ...(q?.blocked ? { note: `All traffic: ${q.blocked}` } : {}),
  };
  const beside: Table = {
    columns: [
      { label: "Read beside it", unit: "text" },
      { label: "Answered Q1", unit: "count", info: "survey.detailsCompletion" },
      { label: "Finished", unit: "count", info: "survey.detailsCompletion" },
      { label: "Completion", unit: "pct", info: "survey.detailsCompletion" },
      { label: "Newsletter yes", unit: "count", info: "survey.detailsOptIn" },
      { label: "Yes rate", unit: "pct", info: "survey.detailsOptIn" },
    ],
    rows: shown.map(({ key, name }) => {
      // eslint-disable-next-line security/detect-object-injection -- key is a closed union.
      const c = counts[key];
      return {
        label: name,
        values: [
          c.answered,
          c.finished,
          ratio(c.finished, c.answered),
          c.optedIn,
          ratio(c.optedIn, c.finished),
        ],
      };
    }),
  };
  return { status, readout, readoutWhy: null, verdict: verdictOf(counts, since !== null), beside };
}
