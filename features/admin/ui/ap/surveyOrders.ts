import { rangeLabel } from "@features/admin/server/ap/filters";
import { fmt } from "@features/admin/server/ap/format";
import type { SurveySheetsByOrder } from "@features/admin/server/ap/posthog";
import type { QuestionRow, SurveyQuestions } from "@features/admin/server/ap/survey";
import {
  QUESTION_ORDER_TEST_END,
  SURVEY_2_TEST_END,
  SURVEY_2_TEST_START,
} from "@shared/experiments/questionOrderArm";
import { reportingDay } from "@shared/time/reporting-day";

/**
 * Which question order the Survey page's funnel and charts count in: the survey's old order, the
 * opening-order test's new one (C13, everyone's from its end until Survey 2.0's), Survey 2.0's
 * screens (Mark's survey review, everyone's since its test ended), the new order's runs during
 * the Survey 2.0 test: that test's Control (survey.ts `survey2Control`), or a version of the test
 * of Survey 2.0's last questions (survey.ts `detailsA`, `detailsB`).
 */
export type SurveyOrder = "survey" | "test" | "survey2" | "control2" | "detailsA" | "detailsB";

/** Whether an order is Survey 2.0's screens: its own, or a version of its last questions'. */
export const isSurvey2Order = (o: SurveyOrder): boolean =>
  o === "survey2" || o === "detailsA" || o === "detailsB";

/** How the page names an order. */
export const ORDER_NAMES: Record<SurveyOrder, string> = {
  survey: "Old order",
  test: "New order (C13)",
  survey2: "Survey 2.0",
  control2: "New order (Survey 2.0 test)",
  detailsA: "Version A",
  detailsB: "Version B",
};

/** How a sentence names an order ("Runs in the old order"). */
export const ORDER_IN_WORDS: Record<SurveyOrder, string> = {
  survey: "the old order",
  test: "the new order (C13)",
  survey2: ORDER_NAMES.survey2,
  control2: "the new order, from Survey 2.0's switch-on",
  detailsA: "version A of the last questions",
  detailsB: "version B of the last questions",
};

/**
 * Whose sheet figures an order shows. PostHog's events carry no survey session to draw a version
 * from, so it can't tell which version of Survey 2.0's last questions a run had if it left before
 * them: a version shows every Survey 2.0 run's figures.
 */
export const sheetsOrder = (order: SurveyOrder): keyof SurveySheetsByOrder =>
  order === "detailsA" || order === "detailsB" ? "survey2" : order;

/** The Sheets section's line on whose runs it counts, when the range has more than one order. */
export function sheetsRunsWords(order: SurveyOrder, q: SurveyQuestions | null): string | undefined {
  if (isSurvey2Order(order) && (q?.detailsA || q?.detailsB))
    return "All Survey 2.0 runs together, whichever last questions they got: PostHog can't tell the version of a run that left before them.";
  if (q && !hasOrderChoice(q)) return undefined;
  return `Runs in ${ORDER_IN_WORDS[order]}${q ? ", as picked in the Question funnel" : ""}.`;
}

/** The orders the range has runs in, beyond the old one: a choice to offer only then. */
export const hasOrderChoice = (q: SurveyQuestions | null): boolean =>
  Boolean(q?.test || q?.survey2 || q?.detailsA || q?.detailsB);

/** The order's funnel, the old order's when the range has no runs in the one asked for. */
export function orderFunnel(
  q: SurveyQuestions | null,
  order: SurveyOrder
): { rows: QuestionRow[]; people: number } | null {
  if (!q) return null;
  const picked =
    order === "test"
      ? q.test
      : order === "survey2"
        ? q.survey2
        : order === "control2"
          ? q.survey2Control
          : order === "detailsA"
            ? q.detailsA
            : order === "detailsB"
              ? q.detailsB
              : null;
  return picked ?? q;
}

/** How a test's pill names an order. */
const HALF_NAMES: Record<SurveyOrder, string> = {
  survey: "Old order",
  test: "New order",
  survey2: "Survey 2.0",
  control2: "New order",
  detailsA: "Version A",
  detailsB: "Version B",
};

/** The Berlin day the question order test (#4) ended: a range from the next day had nobody in it. */
export const ORDER_TEST_END_DAY = reportingDay(new Date(QUESTION_ORDER_TEST_END));
/** The Berlin day the Survey 2.0 test (#14) began. */
export const SURVEY_2_DAY = reportingDay(new Date(SURVEY_2_TEST_START));
/** The Berlin day it ended, Survey 2.0 the winner: a range from the next day had nobody in it. */
export const SURVEY_2_LAST_DAY = reportingDay(new Date(SURVEY_2_TEST_END));

/** One test of the survey's order: its name, when it ran, and a pill per half it has runs in. */
export interface OrderTest {
  name: string;
  when: string;
  options: Array<{ value: SurveyOrder; label: string }>;
  /** Where its readout is, when the page has one. */
  readout?: string;
}

/**
 * The order tests, stacked as Mark set them out (sync, 25 Nov 2026): the question order test
 * (#4, C13: Control the old order, Variant the new one; ended 21 Nov 2026, the new order won), and
 * once the range has Survey 2.0 runs, the Survey 2.0 test (#14) on top of it, whose Control is the
 * first test's Variant (the new order) and whose Variant is Survey 2.0 (ended when Survey 2.0 won,
 * SURVEY_2_TEST_END). Each pill carries how many runs were asked that order. The Survey 2.0 test
 * counts from its switch-on to its end, so its Control is the new order's runs begun then (buyers
 * out), a funnel of its own. In a range from the day after a test ended (`from`), nobody was in
 * it: its pills are just the orders, the old one only while a draft begun in it is resumed, and no
 * readout. On top, once the range has its runs, the test of Survey 2.0's last questions: a pill
 * per version, Survey 2.0's own pill keeping the runs with today's last page. A test with no pill
 * isn't listed.
 */
export function orderTests(q: SurveyQuestions, from: string): OrderTest[] {
  const inC13 = from <= ORDER_TEST_END_DAY;
  const inS2 = from <= SURVEY_2_LAST_DAY;
  const pill = (h: "Control" | "Variant" | null, value: SurveyOrder, people: number) => ({
    value,
    label: `${h ? `${h} · ` : ""}${HALF_NAMES[value]} · ${fmt("count", people)} runs`,
  });
  const tests: OrderTest[] = [
    {
      name: "Question order test",
      when: `#4 · Ended ${rangeLabel(ORDER_TEST_END_DAY, ORDER_TEST_END_DAY)}: the new order won`,
      options: [
        ...(inC13 || q.people > 0 ? [pill(inC13 ? "Control" : null, "survey", q.people)] : []),
        ...(q.test ? [pill(inC13 ? "Variant" : null, "test", q.test.people)] : []),
      ],
    },
  ];
  if (q.survey2)
    tests.push({
      name: "Survey 2.0 test",
      when: `#14 · Ended ${rangeLabel(SURVEY_2_LAST_DAY, SURVEY_2_LAST_DAY)}: Survey 2.0 won`,
      options: [
        ...(inS2 && q.survey2Control ? [pill("Control", "control2", q.survey2Control.people)] : []),
        pill(inS2 ? "Variant" : null, "survey2", q.survey2.people),
      ],
      ...(inS2 ? { readout: "#survey2-test" } : {}),
    });
  if (q.detailsA || q.detailsB) {
    const day = (iso: string | null) => (iso ? reportingDay(new Date(iso)) : null);
    const on = day(q.detailsSince);
    const off = day(q.detailsUntil);
    tests.push({
      name: "Last questions test",
      when: off
        ? `Switched off ${rangeLabel(off, off)}`
        : on
          ? `Running since ${rangeLabel(on, on)}`
          : "Switched off",
      options: [
        ...(q.detailsA ? [pill(null, "detailsA", q.detailsA.people)] : []),
        ...(q.detailsB ? [pill(null, "detailsB", q.detailsB.people)] : []),
      ],
      readout: "#details-test",
    });
  }
  return tests.filter((t) => t.options.length > 0);
}

/**
 * What the picked funnel's time, went back and skipped are read over beyond its own runs, or null
 * (SurveyQuestions.pooled): "both orders" holds for the old and new orders' funnels only.
 */
export function pooledFor(q: SurveyQuestions | null, order: SurveyOrder): string | null {
  if (!q?.pooled) return null;
  return q.pooled === "both orders" && (isSurvey2Order(order) || order === "control2")
    ? null
    : q.pooled;
}

/** The funnels whose runs the picked funnel's Skipped counts: their runs it was put to are its base. */
export function skipFunnels(
  q: SurveyQuestions,
  order: SurveyOrder
): Array<{ rows: QuestionRow[] } | null> {
  if (q.pooled === "all versions") return [q, q.test, q.survey2, q.detailsA, q.detailsB];
  // Survey 2.0's skips are read over all its runs, today's last page's and each version's.
  if (isSurvey2Order(order)) return [q.survey2, q.detailsA, q.detailsB];
  if (order === "control2") return [q.survey2Control];
  return [q, q.test];
}

/** The orders the pills offer, for a range from `from`: a pick no longer offered falls back. */
export const offeredOrders = (q: SurveyQuestions | null, from: string): SurveyOrder[] =>
  q ? orderTests(q, from).flatMap((t) => t.options.map((o) => o.value)) : [];
