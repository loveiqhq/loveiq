// @vitest-environment jsdom
/**
 * AP › Survey › the micro-rewards test (switch survey_2_micro_rewards; Mark's card "Six
 * micro-rewards in survey"): Survey 2.0's runs begun while the switch was on, each in the half its
 * session draws. Decided on reaching question 10 among the runs that answered question 1, with
 * against without; completion and the paid pre-unlock rate (the card's report unlock) beside it.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildMicroRewardsTest,
  type RewardsRow,
} from "@features/admin/server/ap/micro-rewards-test";
import { SWITCHES } from "@features/admin/server/ap/state-check";
import { buildSurveyQuestions } from "@features/admin/server/ap/survey";
import { proportionTest } from "@features/admin/server/ap/traffic";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import { FIELDS } from "@features/admin/ui/ap/fields";
import MicroRewardsTest, { microRewardsCsvTables } from "@features/admin/ui/ap/MicroRewardsTest";
import { CONSENT_TERMS_VERSION_SURVEY_2 } from "@features/survey/server/server";
import { SURVEY_2_ENDINGS, SURVEY_2_ORDER } from "@features/survey/survey2/order";
import { assignMicroRewardsArm } from "@shared/experiments/microRewardsArm";

import { sub } from "./ap-fixtures";

/** The minute its switch went on (Berlin 10:00, 22 Dec 2026). */
const SINCE = "2026-12-22T09:00:00.000Z";
const ON = Date.parse(SINCE);
const HOUR = 3_600_000;
const NOW = ON + 30 * HOUR;
const FROM = "2026-12-21";
const TO = "2026-12-23";
/** The minute it went off again (Berlin 13:00). */
const OFF = new Date(ON + 3 * HOUR).toISOString();
/** Switched on again two hours after the switch-off. */
const AGAIN = new Date(ON + 5 * HOUR).toISOString();
const today = askedQuestions(400, "survey2").map((q) => q.qId);
const withThem = askedQuestions(400, "survey2", null, "on").map((q) => q.qId);

/** The first session ids that draw `half`. */
function idsDrawing(half: "on" | "off", n: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n; i++)
    if (assignMicroRewardsArm(`run-${i}`) === half) out.push(`run-${i}`);
  return out;
}
const [W1, W2, W3, W4, W5, W6, W7, W8] = idsDrawing("on", 8);
const [N1, N2, N3, N4, N5, N6] = idsDrawing("off", 6);

/** A run begun an hour after the switch-on, its steps in the order asked, gone from its last one. */
const run = (sessionId: string, reached: string[], over: Partial<DropoffRun> = {}): DropoffRun => {
  const startedAt = over.startedAt ?? ON + HOUR;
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
  run(W1!, withThem, done),
  // Left on its 12th question: it reached the 10th.
  run(W2!, withThem.slice(0, 12)),
  // Left on the 9th: one short of question 10.
  run(W3!, withThem.slice(0, 9)),
  // Left on the 10th.
  run(N1!, today.slice(0, 10)),
  // Left on question 1 without answering it.
  run(N2!, today.slice(0, 1)),
  run(N3!, today, done),
  // Begun before the switch-on: in neither half, whatever its session draws.
  run(W4!, today, { ...done, startedAt: ON - 2 * HOUR }),
  // Still answering (a step five minutes ago): not counted yet.
  run(W6!, withThem.slice(0, 12), { startedAt: NOW - HOUR, lastAt: NOW - 5 * 60_000 }),
];

const questionsWith = (
  rewardsSince: string | null,
  rewardsUntil: string | null = null,
  runs: DropoffRun[] = RUNS,
  segment: Parameters<typeof buildSurveyQuestions>[4] = "All traffic",
  rewardsGaps: Array<[string, string]> = []
) =>
  buildSurveyQuestions(
    runs,
    {
      steps: [],
      exits: [],
      orders: runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
      buyers: [],
      answeredQ1: [],
      submitted: [W1!, N3!, W4!],
      rewardsSince,
      rewardsUntil,
      rewardsGaps,
    },
    FROM,
    TO,
    segment,
    null,
    NOW
  );

describe("the micro-rewards test's runs", () => {
  it("counts each half's runs begun while the switch was on, by how far they got", () => {
    expect(questionsWith(SINCE).rewardsTest).toEqual({
      off: { answered: 2, reached10: 2, finished: 1 },
      on: { answered: 3, reached10: 2, finished: 1 },
    });
  });

  it("counts none until the switch went on", () => {
    expect(questionsWith(null).rewardsTest).toBeNull();
  });

  it("leaves out a run begun after the switch went off", () => {
    const late = run(W5!, withThem, { ...done, startedAt: ON + 4 * HOUR });
    expect(questionsWith(SINCE, OFF, [...RUNS, late]).rewardsTest).toEqual({
      off: { answered: 2, reached10: 2, finished: 1 },
      on: { answered: 3, reached10: 2, finished: 1 },
    });
  });

  it("leaves out a run begun while the switch was off in between", () => {
    const gap = run(W5!, withThem, { ...done, startedAt: ON + 4 * HOUR });
    expect(
      questionsWith(SINCE, null, [...RUNS, gap], "All traffic", [[OFF, AGAIN]]).rewardsTest
    ).toEqual({
      off: { answered: 2, reached10: 2, finished: 1 },
      on: { answered: 3, reached10: 2, finished: 1 },
    });
  });

  it("counts only the runs of the segment the page shows", () => {
    const ad = run(N4!, today, { ...done, source: "google_ads" });
    expect(questionsWith(SINCE, null, [...RUNS, ad], "Google Ads").rewardsTest).toEqual({
      off: { answered: 1, reached10: 1, finished: 1 },
      on: { answered: 0, reached10: 0, finished: 0 },
    });
  });

  it("reads each run along its own order, and counts a finished run as past question 10", () => {
    const q = questionsWith(SINCE, null, [
      // Its steps from question 10 on were lost but version A's email screen: past question 10.
      run(N5!, [...today.slice(0, 9), SURVEY_2_ENDINGS.a[0]!]),
      // Finished with only its first steps recorded.
      run(N6!, today.slice(0, 3), done),
    ]);
    expect(q.rewardsTest!.off).toEqual({ answered: 2, reached10: 2, finished: 1 });
  });
});

// The finished surveys: each in the half its session drew, when its run began while the switch
// was on and it was a Survey 2.0 survey.
const at = (ms: number) => new Date(ms).toISOString();
const paid = (amount: number): Array<[number, number, string | null]> => [
  [Math.round((ON + 3 * HOUR) / 1000), amount, "initial"],
];
const SUBS = [
  sub({
    id: 1,
    startAt: at(ON + HOUR),
    at: at(ON + 2 * HOUR),
    day: "2026-12-22",
    pays: paid(1.99),
  }),
  sub({ id: 2, startAt: at(ON + HOUR), at: at(ON + 2 * HOUR), day: "2026-12-22" }),
  // Began before the switch-on.
  sub({
    id: 3,
    startAt: at(ON - 2 * HOUR),
    at: at(ON + HOUR),
    day: "2026-12-22",
    pays: paid(1.99),
  }),
  // The classic survey (pay to start's buyers).
  sub({
    id: 4,
    startAt: at(ON + HOUR),
    at: at(ON + 2 * HOUR),
    day: "2026-12-22",
    pays: paid(1.99),
  }),
  // Chose €0: not paid.
  sub({ id: 5, startAt: at(ON + HOUR), at: at(ON + 2 * HOUR), day: "2026-12-22", pays: paid(0) }),
  // Pay to start's buyers, by their survey's mark or by its tracker: the classic survey's.
  sub({
    id: 6,
    startAt: at(ON + HOUR),
    at: at(ON + 2 * HOUR),
    day: "2026-12-22",
    pays: paid(1.99),
    pts: true,
  }),
  sub({
    id: 7,
    startAt: at(ON + HOUR),
    at: at(ON + 2 * HOUR),
    day: "2026-12-22",
    pays: paid(1.99),
  }),
];
const ROWS: RewardsRow[] = [
  { id: 1, session_id: W1!, terms_version: CONSENT_TERMS_VERSION_SURVEY_2, utm_tracker: null },
  { id: 2, session_id: N3!, terms_version: CONSENT_TERMS_VERSION_SURVEY_2, utm_tracker: null },
  { id: 3, session_id: W4!, terms_version: CONSENT_TERMS_VERSION_SURVEY_2, utm_tracker: null },
  { id: 4, session_id: W2!, terms_version: "2026-10-14", utm_tracker: null },
  { id: 5, session_id: W3!, terms_version: CONSENT_TERMS_VERSION_SURVEY_2, utm_tracker: null },
  { id: 6, session_id: W7!, terms_version: CONSENT_TERMS_VERSION_SURVEY_2, utm_tracker: null },
  {
    id: 7,
    session_id: W8!,
    terms_version: CONSENT_TERMS_VERSION_SURVEY_2,
    utm_tracker: JSON.stringify({ journey: "pay_to_start" }),
  },
];

const section = (
  since: string | null = SINCE,
  until: string | null = null,
  over: Partial<Parameters<typeof buildMicroRewardsTest>[0]> = {}
) =>
  buildMicroRewardsTest({
    questions: questionsWith(since, until),
    questionsError: null,
    subs: SUBS,
    rows: ROWS,
    from: FROM,
    to: TO,
    ...over,
  });

describe("the micro-rewards test's section", () => {
  it("reads with against without on reaching question 10", () => {
    const t = section()!;
    expect(t.status).toBe("Running since 22 Dec 2026, 10:00");
    expect(t.readout!.rows.map((r) => r.label)).toEqual([
      "Without micro-rewards",
      "With micro-rewards",
    ]);
    // Answered question 1, reached question 10, the rate; then the test against Without.
    const test = proportionTest(2, 2, 2, 3);
    expect(t.readout!.rows[0]!.values).toEqual([2, 2, 1, null, null, null]);
    expect(t.readout!.rows[1]!.values).toEqual([
      3,
      2,
      2 / 3,
      test.lift,
      test.chance,
      test.confidence,
    ]);
    expect(t.verdict).toBe(
      "With micro-rewards: 66.7% of the runs that answered question 1 reached question 10 (2 of 3). Without: 100.0% (2 of 2). Too few to call."
    );
  });

  it("reads completion beside it", () => {
    const t = section()!;
    expect(t.beside!.columns.map((c) => c.label)).toEqual([
      "Read beside it",
      "Answered Q1",
      "Finished",
      "Completion",
    ]);
    expect(t.beside!.rows.map((r) => r.values)).toEqual([
      [2, 1, 0.5],
      [3, 1, 1 / 3],
    ]);
  });

  it("reads the paid pre-unlock rate of each half's finished surveys", () => {
    const t = section()!;
    expect(t.pre!.columns.map((c) => c.label)).toEqual([
      "Pre-unlock",
      "Finished surveys",
      "Paid pre-unlock",
      "Paid pre-unlock rate",
    ]);
    // Without: survey 2. With: surveys 1 (paid) and 5 (chose €0). Survey 3 began before the
    // switch-on and survey 4 was the classic survey.
    expect(t.pre!.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Without micro-rewards", 1, 0, 0],
      ["With micro-rewards", 2, 1, 0.5],
    ]);
  });

  it("leaves out a survey begun while its switch was off in between", () => {
    const gap = sub({
      id: 8,
      startAt: at(ON + 4 * HOUR),
      at: at(ON + 5 * HOUR),
      day: "2026-12-22",
    });
    const t = section(SINCE, null, {
      questions: questionsWith(SINCE, null, RUNS, "All traffic", [[OFF, AGAIN]]),
      subs: [...SUBS, gap],
      rows: [
        ...ROWS,
        {
          id: 8,
          session_id: N1!,
          terms_version: CONSENT_TERMS_VERSION_SURVEY_2,
          utm_tracker: null,
        },
      ],
    })!;
    expect(t.pre!.rows.map((r) => r.values[0])).toEqual([1, 2]);
  });

  it("keeps both halves once its switch goes off, and says when", () => {
    // A survey begun after the switch-off is in neither half.
    const late = sub({
      id: 8,
      startAt: at(ON + 4 * HOUR),
      at: at(ON + 5 * HOUR),
      day: "2026-12-22",
    });
    const t = section(SINCE, OFF, {
      subs: [...SUBS, late],
      rows: [
        ...ROWS,
        {
          id: 8,
          session_id: N1!,
          terms_version: CONSENT_TERMS_VERSION_SURVEY_2,
          utm_tracker: null,
        },
      ],
    })!;
    expect(t.status).toBe("Switched off 22 Dec 2026, 13:00 (on from 22 Dec 2026, 10:00)");
    expect(t.readout!.rows).toHaveLength(2);
    expect(t.pre!.rows.map((r) => r.values[0])).toEqual([1, 2]);
  });

  it("says so for a range that ends before its switch went on", () => {
    const t = section(SINCE, null, { to: "2026-12-21" })!;
    expect(t.status).toBe("Running since 22 Dec 2026, 10:00");
    expect([t.readout, t.beside, t.pre]).toEqual([null, null, null]);
    expect(t.readoutWhy).toBe("The range ends before its switch went on.");
  });

  it("says it isn't on yet until its switch goes on, with nothing to read", () => {
    const t = section(null)!;
    expect(t.status).toBe("Not on yet");
    expect([t.readout, t.beside, t.pre]).toEqual([null, null, null]);
    expect(t.readoutWhy).toBe("Not switched on yet: it counts from the minute its switch goes on.");
  });

  it("says why when a read failed, and is left out before Survey 2.0", () => {
    const blind = section(SINCE, null, {
      questions: null,
      questionsError: "The runs could not be read.",
    })!;
    expect(blind.status).toBe("Couldn't be read just now");
    expect([blind.readout, blind.beside, blind.pre]).toEqual([null, null, null]);
    expect(blind.readoutWhy).toBe("The runs could not be read.");
    const unplaced = section(SINCE, null, { rows: null })!;
    expect(unplaced.readout).not.toBeNull();
    expect(unplaced.pre).toBeNull();
    expect(unplaced.preWhy).toBe(
      "Which half each finished survey was in could not be read just now."
    );
    expect(section(SINCE, null, { subs: null })!.preWhy).toBe(
      "The finished surveys could not be read just now."
    );
    expect(section(SINCE, null, { from: "2026-11-01", to: "2026-11-20" })).toBeNull();
  });
});

describe("the micro-rewards test on the page", () => {
  afterEach(cleanup);

  it("is a section the order pills link to, its tables in the CSV", () => {
    const t = section()!;
    render(<MicroRewardsTest t={t} />);
    expect(document.getElementById("micro-rewards-test")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Micro-rewards test" })).toBeTruthy();
    const readout = within(screen.getByRole("table", { name: "Micro-rewards test" }));
    expect(readout.getByText("With micro-rewards")).toBeTruthy();
    expect(screen.getByText(t.verdict)).toBeTruthy();
    expect(screen.getByRole("table", { name: "Read beside it" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Pre-unlock" })).toBeTruthy();
    cleanup();
    render(<MicroRewardsTest t={section(SINCE, null, { rows: null })!} />);
    expect(
      screen.getByText("Which half each finished survey was in could not be read just now.")
    ).toBeTruthy();
    expect(microRewardsCsvTables(t).map((s) => s.name)).toEqual([
      "Micro-rewards test",
      "Micro-rewards test · completion",
      "Micro-rewards test · pre-unlock",
    ]);
  });

  it("explains each number with its query, which draws the half in SQL", () => {
    for (const k of [
      "survey.rewardsReach",
      "survey.rewardsCompletion",
      "survey.rewardsPreUnlock",
    ]) {
      const text = FIELDS[k]!.query.text;
      expect(text, k).toContain("micro_rewards_arm(");
      expect(text, k).toContain("'survey_2_micro_rewards'");
    }
  });

  // The queries count "reached question 10" as any question past Survey 2.0's first nine.
  it("asks the same first ten questions in every order, as the queries assume", () => {
    const first = SURVEY_2_ORDER.slice(0, 10);
    for (const details of [null, "a", "b"] as const)
      for (const rewards of ["off", "on"] as const)
        expect(
          askedQuestions(400, "survey2", details, rewards)
            .slice(0, 10)
            .map((q) => q.qId),
          `${details}:${rewards}`
        ).toEqual(first);
  });

  it("is listed among the switches AP assumes, on since 25 Dec 2026", () => {
    expect(SWITCHES.find(([key]) => key === "survey_2_micro_rewards")?.[1]).toBe(true);
  });
});
