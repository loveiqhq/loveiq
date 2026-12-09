/**
 * The Survey 2.0 test (registry #14) in AP-Analytics: counted from its switch-on, in the halves
 * the runs were actually asked (their order, read from their questions), buyers and the team out.
 */
import { describe, expect, it } from "vitest";

import { buildSurveyQuestions, classicRuns } from "@features/admin/server/ap/survey";
import { buildSurvey2Test, type Survey2Row } from "@features/admin/server/ap/survey2-test";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import { fields } from "@features/admin/ui/ap/fields/survey";
import { CONSENT_TERMS_VERSION_SURVEY_2 } from "@features/survey/server/server";
import { addDays } from "@features/admin/server/ap/days";
import { GATE_PICKER_START_AT } from "@shared/experiments/gatePriceArm";
import { SURVEY_2_TEST_START } from "@shared/experiments/questionOrderArm";
import { reportingDay } from "@shared/time/reporting-day";

import { sub } from "./ap-fixtures";

const START = Date.parse(SURVEY_2_TEST_START);
const HOUR = 3_600_000;
const NOW = START + 6 * HOUR;
const ids = (arm: "variant" | "survey2") => askedQuestions(400, arm).map((q) => q.qId);
const newOrder = ids("variant");
const s2 = ids("survey2");

/** A run begun an hour after the switch-on, its steps in the order asked, gone from its last one. */
const run = (sessionId: string, reached: string[], over: Partial<DropoffRun> = {}): DropoffRun => {
  const startedAt = over.startedAt ?? START + HOUR;
  return {
    sessionId,
    startedAt,
    reached,
    leftAt: reached.at(-1)!,
    lastAt: startedAt + 10 * 60_000,
    source: "other",
    device: null,
    ...over,
  };
};
const done = { leftAt: null };

const RUNS = [
  run("n-before", newOrder.slice(0, 3), { startedAt: START - HOUR }),
  run("n-done", newOrder, done),
  run("n-left-q1", newOrder.slice(0, 1)),
  // Pressed Next on question 1, its next step never recorded: it answered question 1 all the same.
  run("n-next-q1", newOrder.slice(0, 1)),
  run("n-left-q5", newOrder.slice(0, 5)),
  // Still on question 4: neither finished nor gone yet.
  run("n-answering", newOrder.slice(0, 4), { lastAt: NOW - 5 * 60_000 }),
  // Paid before the survey (pay to start): in no survey test.
  run("n-buyer", newOrder, done),
  run("s-done", s2, done),
  run("s-left", s2.slice(0, 2)),
  // Question 1 (10003) answered on the landing page's card: the run opens on question 2.
  run("s-card", s2.slice(1, 3)),
  run("s-next-q1", s2.slice(0, 1)),
];
const steps = (buyers: string[] | null, answeredQ1: string[] | null) => ({
  steps: [],
  exits: [],
  orders: RUNS.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
  buyers,
  answeredQ1,
});
const questionsWith = (
  buyers: string[] | null,
  answeredQ1: string[] | null = ["n-next-q1", "s-next-q1"]
) =>
  buildSurveyQuestions(
    RUNS,
    steps(buyers, answeredQ1),
    "2026-11-28",
    "2026-11-29",
    "All traffic",
    null,
    NOW
  );

describe("the Survey 2.0 test's runs", () => {
  const q = questionsWith(["n-buyer"]);

  it("counts its Control from the switch-on, buyers out, while the new order's funnel keeps every run", () => {
    expect(q.test!.people).toBe(7);
    expect(q.survey2Control!.people).toBe(5);
    expect(q.survey2Control!.rows[0]!.id).toBe("00001");
    expect(q.survey2!.people).toBe(4);
  });

  it("counts per half the runs that answered question 1 and those that finished, none still answering", () => {
    // A run that pressed Next on question 1 answered it, even with no later step recorded; one
    // that only reached it (n-left-q1) did not.
    expect(q.survey2Test).toEqual({
      control: { answered: 3, finished: 1 },
      variant: { answered: 4, finished: 1 },
    });
  });

  it("leaves the test out, and says why, while who answered question 1 can't be read", () => {
    const blind = questionsWith(["n-buyer"], null);
    expect(blind.survey2Control).toBeNull();
    expect(blind.survey2Test).toBeNull();
    expect(blind.notes.join(" ")).toMatch(/answered question 1, could not be read/);
  });

  it("leaves the test out, and says why, while the buyers can't be read", () => {
    const blind = questionsWith(null);
    expect(blind.survey2Control).toBeNull();
    expect(blind.survey2Test).toBeNull();
    expect(blind.notes.join(" ")).toMatch(
      /paid before the survey, or who answered question 1, could not be read/
    );
    // The funnels themselves still read.
    expect(blind.survey2!.people).toBe(4);
  });
});

describe("the weekly drop-off KPI's runs", () => {
  it("keeps a draft begun before the switch-on classic, whatever its steps in the week fit", () => {
    // Seen on 28 Nov 2026: a draft begun the day before, back at question 14020, which 2.0 asks
    // four places sooner than the new order. Nobody was asked Survey 2.0 before its switch-on.
    const resumed = run("resumed", ["14020"], { startedAt: START - 27 * HOUR });
    expect(classicRuns([resumed])).toEqual([resumed]);
  });

  it("keeps only the runs a classic order asked, by their own first questions", () => {
    expect(classicRuns(RUNS).map((r) => r.sessionId)).toEqual([
      "n-before",
      "n-done",
      "n-left-q1",
      "n-next-q1",
      "n-left-q5",
      "n-answering",
      "n-buyer",
    ]);
  });
});

// ---- The page's block: the readout, and what to read beside it.

const AFTER = new Date(START + HOUR).toISOString();
const BEFORE = new Date(START - HOUR).toISOString();
const PAID = Math.floor((START + 2 * HOUR) / 1000);
const finisher = (id: number, over: Partial<ReturnType<typeof sub>> = {}) =>
  sub({ id, day: "2026-11-28", at: AFTER, startAt: AFTER, ...over });
const TODAY = "2026-06-04";
const V2 = "2026-11-23";
const priced = (arm: string) => JSON.stringify({ gate_reveal_arm: arm });
const row = (id: number, terms: string | null, over: Partial<Survey2Row> = {}): Survey2Row => ({
  id,
  utm_tracker: null,
  terms_version: terms,
  marketing_opt_in: false,
  ...over,
});
const SUBS = [
  finisher(1, { durationMs: 600_000, pays: [[PAID, 1.99, "initial"]] }),
  finisher(2, { durationMs: 900_000, pays: [[PAID, 6.99, "initial"]] }),
  finisher(3, { durationMs: 1_200_000 }),
  // Begun before the switch-on: in no test.
  finisher(4, { startAt: BEFORE, pays: [[PAID, 1.99, "initial"]] }),
  // Bought before the survey (pay to start).
  finisher(5, { pts: true }),
  finisher(6, { durationMs: 300_000 }),
  finisher(7, {
    durationMs: 420_000,
    pays: [
      [PAID, 19.99, "initial"],
      [PAID + 60, 29.99, "full_report"],
    ],
  }),
  finisher(8, { durationMs: null }),
  // No consent stamp: its version can't be read.
  finisher(9),
  // Pay to start's tracker.
  finisher(10),
];
const ROWS = [
  row(1, TODAY, { marketing_opt_in: true, utm_tracker: priced("fixed") }),
  row(2, TODAY, { utm_tracker: priced("choose") }),
  row(3, TODAY, { utm_tracker: priced("choose") }),
  row(4, TODAY, { utm_tracker: priced("fixed") }),
  row(5, TODAY, { utm_tracker: priced("fixed") }),
  row(6, V2, { marketing_opt_in: true, utm_tracker: priced("fixed") }),
  row(7, V2, { marketing_opt_in: true, utm_tracker: priced("choose") }),
  row(8, V2),
  row(9, null),
  row(10, TODAY, { utm_tracker: JSON.stringify({ journey: "pay_to_start" }) }),
];
const EXPERT = new Map([
  [6, "Yes, I'd like a free talk with an expert"],
  [7, "No, thanks"],
  [8, "Maybe later, after I've read my report"],
]);
const counts = (c: [number, number], v: [number, number]) => ({
  control: { answered: c[0], finished: c[1] },
  variant: { answered: v[0], finished: v[1] },
});
const blockOf = (over: Partial<Parameters<typeof buildSurvey2Test>[0]> = {}) =>
  buildSurvey2Test({
    questions: {
      survey2: { rows: [], people: 400 },
      survey2Test: counts([400, 260], [400, 300]),
      blocked: null,
    },
    questionsError: null,
    subs: SUBS,
    rows: ROWS,
    expert: EXPERT,
    blocked: null,
    from: "2026-11-28",
    to: "2026-12-02",
    // Four days after the switch-on.
    now: START + 96 * HOUR,
    ...over,
  });

describe("the Survey 2.0 test's readout", () => {
  const b = blockOf()!;

  it("reads each half's runs that answered question 1, those that finished, and Survey 2.0 against today's", () => {
    expect(b.since).toBe("Since 28 Nov 2026, 18:01 · live");
    expect(b.readout!.rows.map((r) => [r.label, ...r.values.slice(0, 3)])).toEqual([
      ["Control · today's survey", 400, 260, 0.65],
      ["Variant · Survey 2.0", 400, 300, 0.75],
    ]);
    expect(b.readout!.rows[0]!.values.slice(3)).toEqual([null, null, null]);
    const [lift, chance, confidence] = b.readout!.rows[1]!.values.slice(3) as number[];
    // 75% against 65%: a 15.4% lift, z = 3.09 on 400 runs a half.
    expect(lift).toBeCloseTo(0.1538, 4);
    expect(chance).toBeGreaterThan(0.998);
    expect(confidence).toBeGreaterThan(0.997);
  });

  it("says in plain words how far it can be trusted and how many runs a 3-point rise needs", () => {
    expect(b.verdict).toBe(
      "Survey 2.0: 75.0% of the runs that answered question 1 finished (300 of 400). Today's survey: 65.0% (260 of 400). The gap is credible: 95% confidence or more. To tell a 3-point rise from chance takes about 3,885 runs per half (95% confidence, 80% power). The smaller half has 400: around 6 Jan 2027 at this pace."
    );
  });

  it("calls nothing on a handful of runs", () => {
    const few = blockOf({
      questions: {
        survey2: { rows: [], people: 12 },
        survey2Test: counts([10, 5], [12, 8]),
        blocked: null,
      },
    })!;
    expect(few.readout!.rows[1]!.values.slice(4)).toEqual([null, null]);
    expect(few.verdict).toContain("Today's survey: 50.0% (5 of 10). Too few to call.");
  });

  it("says why it is blank, and is not there before the switch-on", () => {
    expect(blockOf({ to: "2026-11-27" })).toBeNull();
    expect(
      blockOf({ questions: null, questionsError: "The questions could not be read." })!.readoutWhy
    ).toBe("The questions could not be read.");
    expect(
      blockOf({ questions: { survey2: null, survey2Test: null, blocked: null } })!.readoutWhy
    ).toBe("No Survey 2.0 runs in this range yet.");
    expect(
      blockOf({
        questions: { survey2: { rows: [], people: 3 }, survey2Test: null, blocked: null },
      })!.readoutWhy
    ).toMatch(/paid before the survey, or who answered question 1, could not be read/);
  });
});

describe("what the Survey 2.0 test is read beside", () => {
  const b = blockOf()!;

  it("splits the finishers begun from the switch-on by the version they were asked, buyers out", () => {
    expect(b.guards!.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Control · today's survey", 3, 1 / 3, 900_000, "Not asked", null],
      ["Variant · Survey 2.0", 3, 2 / 3, 360_000, 1, 1 / 3],
    ]);
  });

  it("crosses the pre-unlock with the price test's halves: what each paid first, per finisher", () => {
    expect(b.pre!.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Today's survey · €1.99", 1, 1, 1, 1.99],
      ["Today's survey · choose your price", 2, 1, 0.5, 3.495],
      ["Survey 2.0 · €1.99", 1, 0, 0, 0],
      ["Survey 2.0 · choose your price", 1, 1, 1, 19.99],
    ]);
  });

  // Marcus, 7 Dec 2026: the picker test's halves are read here too, each test's halves only in
  // a range that reaches it (the price test ended when the picker test began).
  it("crosses the pre-unlock with the picker test's halves in a range that reaches it", () => {
    const pickerDay = reportingDay(new Date(Date.parse(GATE_PICKER_START_AT)));
    const rows = ROWS.map((r) =>
      r.id === 2
        ? { ...r, utm_tracker: priced("choose_399") }
        : r.id === 6
          ? { ...r, utm_tracker: priced("choose_199") }
          : r
    );
    expect(blockOf({ rows, to: pickerDay })!.pre!.rows.map((r) => r.label)).toEqual([
      "Today's survey · €1.99",
      "Today's survey · choose your price",
      "Today's survey · €1.99 version",
      "Today's survey · €3.99 version",
      "Survey 2.0 · €1.99",
      "Survey 2.0 · choose your price",
      "Survey 2.0 · €1.99 version",
      "Survey 2.0 · €3.99 version",
    ]);
    // The price test's halves count no payment from the picker test's start, as its section.
    const START_MS = Date.parse(GATE_PICKER_START_AT);
    const paidLate = SUBS.map((s) =>
      s.id === 1 ? { ...s, pays: [[Math.floor(START_MS / 1000) + 60, 1.99, "initial"]] } : s
    ) as typeof SUBS;
    const reached = blockOf({ subs: paidLate, to: pickerDay })!.pre!.rows;
    expect(reached.find((r) => r.label === "Today's survey · €1.99")!.values).toEqual([1, 0, 0, 0]);
    const after = addDays(pickerDay, 1);
    const later = blockOf({ rows, from: after, to: after })!;
    expect(later.pre!.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Today's survey · €1.99 version", 0, 0, null, null],
      ["Today's survey · €3.99 version", 1, 1, 1, 6.99],
      ["Survey 2.0 · €1.99 version", 1, 0, 0, 0],
      ["Survey 2.0 · €3.99 version", 0, 0, null, null],
    ]);
  });

  it("gives every figure an info card", () => {
    for (const t of [b.readout!, b.guards!, b.pre!])
      for (const c of t.columns.slice(1)) expect(c.info, c.label).toMatch(/^(survey|traffic)\./);
  });

  it("says why it is blank under a filter the finishers can't follow, or an unread table", () => {
    expect(blockOf({ blocked: "Tablets are told apart from 17 Oct 2026." })!.guardsWhy).toBe(
      "Tablets are told apart from 17 Oct 2026."
    );
    expect(blockOf({ rows: null })!.guardsWhy).toBe(
      "Which survey each finisher took could not be read just now."
    );
    const noExpert = blockOf({ expert: null })!;
    expect(noExpert.guards!.rows[1]!.values.slice(3)).toEqual([null, null]);
    expect(noExpert.guards!.note).toBe("The expert question's answers could not be read just now.");
  });
});

describe("the Survey 2.0 test's info cards", () => {
  it("place a finisher by Survey 2.0's own consent stamp, and a run from the switch-on, as the page does", () => {
    for (const k of [
      "survey.s2Finishers",
      "survey.s2OptIn",
      "survey.s2Minutes",
      "survey.s2Expert",
      "survey.s2Pre",
    ]) {
      const sql = fields[k]!.query.text;
      expect(sql, k).toContain(`s.terms_version = '${CONSENT_TERMS_VERSION_SURVEY_2}'`);
      expect(sql, k).toContain(`s.start_date_time >= TIMESTAMPTZ '${SURVEY_2_TEST_START}'`);
    }
    // Both price tests' halves, as the page reads them.
    expect(fields["survey.s2Pre"]!.query.text).toContain(
      "f.tag->>'gate_reveal_arm' IN ('fixed', 'choose', 'choose_199', 'choose_399')"
    );
    // The price test's halves stop at the picker test's start, as the page counts them.
    expect(fields["survey.s2Pre"]!.query.text).toContain(
      `OR fp.paid_at < '${GATE_PICKER_START_AT}')`
    );
    const finishing = fields["survey.s2Finishing"]!.query.text;
    expect(finishing).toContain(`a.started_at >= TIMESTAMPTZ '${SURVEY_2_TEST_START}'`);
    // Answered question 1 as the page counts it: Next pressed on it counts, as a later step does.
    expect(finishing).toContain(
      "count(*) FILTER (WHERE finished OR next_q1 OR hi >= 2) AS answered_q1"
    );
    expect(finishing).toMatch(
      /q1\.direction = 'forward' AND q1\.answered\s+AND q1\.question_index = 0/
    );
  });
});
