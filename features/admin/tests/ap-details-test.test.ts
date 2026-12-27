/**
 * The test of Survey 2.0's last questions in AP-Analytics (switch survey_2_details; Mark's card
 * "New Survey 2.0 iteration", 17 Dec 2026): each Survey 2.0 run in the version it was asked, read
 * from its questions, a run that left before them by its session's draw from the switch-on minute;
 * a funnel per version; its section, Before against versions A and B.
 */
import { describe, expect, it } from "vitest";

import { buildDetailsTest } from "@features/admin/server/ap/details-test";
import { buildSurveyQuestions } from "@features/admin/server/ap/survey";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions, weeklyQuestions } from "@features/admin/server/dropoff-weekly";
import { assignDetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";
import { surveyQuestionNames } from "@features/admin/server/friction-metrics";
import { MISS_OUT_SHEET } from "@features/admin/server/ap/sheet-days";
import { sheetSpots } from "@features/admin/ui/ap/sheets";
import { TODAY_DETAILS_SINCE } from "@features/survey/survey2/details";
import {
  hasOrderChoice,
  offeredOrders,
  orderFunnel,
  orderTests,
  sheetsOrder,
  sheetsRunsWords,
  skipFunnels,
} from "@features/admin/ui/ap/surveyOrders";

/** The minute its switch went on (Berlin 10:00, 22 Dec 2026). */
const SINCE = "2026-12-22T09:00:00.000Z";
const ON = Date.parse(SINCE);
const HOUR = 3_600_000;
const NOW = ON + 30 * HOUR;
const FROM = "2026-12-21";
const TO = "2026-12-23";
/** Session ids whose draw is known: 1 draws version A, 3 version B. */
const session = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
/** The minute its switch went off again (Berlin 13:00, 22 Dec 2026). */
const OFF = new Date(ON + 3 * HOUR).toISOString();
const today = askedQuestions(400, "survey2").map((q) => q.qId);
const versionA = askedQuestions(400, "survey2", "a").map((q) => q.qId);
const versionB = askedQuestions(400, "survey2", "b").map((q) => q.qId);
/** The questions every version asks before its last ones. */
const shared = today.slice(0, -1);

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
const before = { startedAt: ON - 2 * HOUR };

const RUNS = [
  run("before-done", today, { ...done, ...before }),
  // Left on today's last page.
  run("before-reached", today, before),
  run("before-left", shared.slice(0, 5), before),
  run("a-done", versionA, done),
  // Left on version A's email question, its first last question.
  run("a-reached", versionA.slice(0, -2)),
  // Left long before the last questions: in the version its session draws.
  run(session(1), shared.slice(0, 3)),
  run("b-done", versionB, done),
  // Left on the newsletter question, after version B's page.
  run("b-on-opt-in", versionB),
  run(session(3), shared.slice(0, 3)),
];

const questionsWith = (
  detailsSince: string | null,
  detailsUntil: string | null = null,
  runs: DropoffRun[] = RUNS
) =>
  buildSurveyQuestions(
    runs,
    {
      steps: [],
      exits: [],
      orders: runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
      buyers: [],
      answeredQ1: [],
      submitted: ["before-done", "a-done", "b-done"],
      optedIn: ["a-done"],
      detailsSince,
      detailsUntil,
    },
    FROM,
    TO,
    "All traffic",
    null,
    NOW
  );

describe("the runs of the test of Survey 2.0's last questions", () => {
  const q = questionsWith(SINCE);

  it("gives each version its own funnel, ending on its own last questions", () => {
    expect(q.detailsA!.people).toBe(3);
    expect(q.detailsB!.people).toBe(3);
    expect(q.detailsA!.rows.slice(-3).map((r) => r.id)).toEqual(["00000", "16015", "00001"]);
    expect(q.detailsB!.rows.slice(-2).map((r) => r.id)).toEqual(["00011", "16015"]);
    // Version A's email question: reached by two runs, one left there.
    const email = q.detailsA!.rows.find((r) => r.id === "00000")!;
    expect([email.reached, email.exits]).toEqual([2, 1]);
  });

  it("leaves Survey 2.0's own funnel the runs begun before the switch-on, on today's last page", () => {
    expect(q.survey2!.people).toBe(3);
    expect(q.survey2!.rows.at(-1)!.id).toBe("00010");
    expect(q.survey2!.rows.map((r) => r.id)).not.toContain("00011");
  });

  it("counts per version who answered question 1, reached the last questions, finished and said yes", () => {
    expect(q.detailsTest).toEqual({
      before: { answered: 3, reached: 2, finished: 1, optedIn: 0 },
      a: { answered: 3, reached: 2, finished: 1, optedIn: 1 },
      b: { answered: 3, reached: 2, finished: 1, optedIn: 0 },
    });
    expect(q.detailsSince).toBe(SINCE);
  });

  // Before is the page versions A and B replace: today's last page as #1057 left it (19 Dec 2026,
  // 21:10 Berlin). Until then it also asked the country and postal code.
  it("counts in Before only the runs begun since today's last page took its current form", () => {
    const page = Date.parse(TODAY_DETAILS_SINCE);
    const runs = [
      run("old-page", today, { ...done, startedAt: page - 60_000 }),
      run("this-page", today, { ...done, startedAt: page }),
    ];
    const read = buildSurveyQuestions(
      runs,
      {
        steps: [],
        exits: [],
        orders: runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
        buyers: [],
        answeredQ1: [],
        submitted: ["old-page", "this-page"],
        optedIn: [],
        detailsSince: null,
      },
      "2026-12-19",
      "2026-12-20",
      "All traffic",
      null,
      page + 30 * HOUR
    );
    expect(read.detailsTest!.before).toEqual({ answered: 1, reached: 1, finished: 1, optedIn: 0 });
    // Survey 2.0's own funnel still counts both: it is the range's, not the test's.
    expect(read.survey2!.people).toBe(2);
  });

  it("places a run by its last questions even with the switch off, and an early leaver in Before", () => {
    const off = questionsWith(null);
    expect([off.detailsA!.people, off.detailsB!.people, off.survey2!.people]).toEqual([2, 2, 5]);
    expect(off.detailsTest!.before.answered).toBe(5);
    expect(off.detailsSince).toBeNull();
  });

  it("keeps the test's runs in their versions once its switch is off; one begun after is Before", () => {
    // Left early, begun after the switch-off: today's last page was ahead of it, whatever it draws.
    const drawsA = Array.from({ length: 40 }, (_, i) => session(i + 10)).find(
      (id) => assignDetailsQuestionsArm(id) === "a"
    )!;
    const late = run(drawsA, shared.slice(0, 3), { startedAt: ON + 4 * HOUR });
    const off = questionsWith(SINCE, OFF, [...RUNS, late]);
    expect(off.detailsTest).toEqual({
      before: { answered: 4, reached: 2, finished: 1, optedIn: 0 },
      a: { answered: 3, reached: 2, finished: 1, optedIn: 1 },
      b: { answered: 3, reached: 2, finished: 1, optedIn: 0 },
    });
    expect([off.detailsSince, off.detailsUntil]).toEqual([SINCE, OFF]);
  });

  it("has no version funnels in a range none of its runs reached", () => {
    const old = buildSurveyQuestions(
      RUNS.slice(0, 3),
      {
        steps: [],
        exits: [],
        orders: RUNS.slice(0, 3).map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
        submitted: ["before-done"],
        detailsSince: null,
      },
      FROM,
      TO,
      "All traffic",
      null,
      NOW
    );
    expect([old.detailsA, old.detailsB]).toEqual([null, null]);
    expect(old.survey2!.people).toBe(3);
  });
});

describe("the question order pills with the test of the last questions", () => {
  const q = questionsWith(SINCE);

  it("stacks a pill per version on the closed tests, linked to the test's section", () => {
    expect(orderTests(q, FROM).at(-1)).toEqual({
      name: "Last questions test",
      when: "Running since 22 Dec 2026",
      options: [
        { value: "detailsA", label: "Version A · 3 runs" },
        { value: "detailsB", label: "Version B · 3 runs" },
      ],
      readout: "#details-test",
    });
    expect(offeredOrders(q, FROM)).toEqual(
      expect.arrayContaining(["survey2", "detailsA", "detailsB"])
    );
    expect(hasOrderChoice({ ...q, test: null, survey2: null })).toBe(true);
  });

  it("says since when the test is switched off once it is", () => {
    expect(orderTests(questionsWith(SINCE, OFF), FROM).at(-1)!.when).toBe(
      "Switched off 22 Dec 2026"
    );
  });

  // Skipped is read per version, and every Survey 2.0 run is the "survey2" version's: its base is
  // every Survey 2.0 run the question was put to.
  it("shows the version picked and counts its skips over every Survey 2.0 run", () => {
    expect(orderFunnel(q, "detailsA")).toBe(q.detailsA);
    expect(orderFunnel(q, "detailsB")).toBe(q.detailsB);
    // With the funnels of the runs with micro-rewards: none in this range.
    const all = [q.survey2, q.detailsA, q.detailsB, null, null, null];
    expect(skipFunnels(q, "detailsB")).toEqual(all);
    expect(skipFunnels(q, "survey2")).toEqual(all);
  });

  it("places the miss-out sheet after the newsletter question in both versions", () => {
    const missOut = (rows: typeof q.survey2.rows, order: "detailsA" | "detailsB" | "survey2") =>
      sheetSpots(rows, order).find((s) => s.id === MISS_OUT_SHEET)!.where;
    expect(missOut(q.detailsA!.rows, "detailsA")).toBe("After #62");
    expect(missOut(q.detailsB!.rows, "detailsB")).toBe("After #62");
    expect(missOut(q.survey2!.rows, "survey2")).toBe("On #61");
  });

  it("shows every Survey 2.0 run's sheet figures under the versions, and says so", () => {
    // PostHog's events carry no survey session, so a run that left early has no version there.
    const orders = ["survey", "test", "survey2", "control2", "detailsA", "detailsB"] as const;
    expect(orders.map(sheetsOrder)).toEqual([
      "survey",
      "test",
      "survey2",
      "control2",
      "survey2",
      "survey2",
    ]);
    const together =
      "All Survey 2.0 runs together, whichever last questions they got: PostHog can't tell the version of a run that left before them.";
    expect(sheetsRunsWords("detailsA", q)).toBe(together);
    expect(sheetsRunsWords("survey2", q)).toBe(together);
    expect(sheetsRunsWords("test", q)).toBe(
      "Runs in the new order (C13), as picked in the Question funnel."
    );
    expect(sheetsRunsWords("survey2", null)).toBe("Runs in Survey 2.0.");
  });

  it("places the other sheets at Survey 2.0's own spots in both versions", () => {
    const others = (rows: typeof q.survey2.rows, order: "detailsA" | "detailsB" | "survey2") =>
      sheetSpots(rows, order)
        .filter((s) => s.id !== MISS_OUT_SHEET)
        .map((s) => `${s.id} ${s.where}`);
    expect(others(q.detailsA!.rows, "detailsA")).toEqual(others(q.survey2!.rows, "survey2"));
    expect(others(q.detailsB!.rows, "detailsB")).toEqual(others(q.survey2!.rows, "survey2"));
  });

  it("names version B's page among the survey's questions", () => {
    expect(surveyQuestionNames(400).get("00011")).toBe(versionNameOfB());
  });
});

/** Version B's page as Survey 2.0 asks it. */
function versionNameOfB(): string {
  return askedQuestions(400, "survey2", "b").find((x) => x.qId === "00011")!.name;
}

describe("the test's section", () => {
  const section = (detailsSince: string | null, to = TO, detailsUntil: string | null = null) =>
    buildDetailsTest({
      questions: questionsWith(detailsSince, detailsUntil),
      questionsError: null,
      from: FROM,
      to,
    });

  it("reads Before, version A and version B on the runs that reached the last questions", () => {
    const t = section(SINCE)!;
    expect(t.status).toBe("Running since 22 Dec 2026, 10:00");
    expect(t.readout!.rows.map((r) => r.label)).toEqual([
      "Before · today's last page",
      "Version A",
      "Version B",
    ]);
    // Reached the last questions, finished, the rate, its lift on Before.
    expect(t.readout!.rows[1]!.values).toEqual([2, 1, 0.5, 0]);
    expect(t.verdict).toBe(
      "Version A: 50.0% of the runs that reached the last questions finished (1 of 2). Version B: 50.0% (1 of 2). Too few to call. Before the test: 50.0% (1 of 2)."
    );
  });

  it("reads completion and newsletter yeses beside it", () => {
    const t = section(SINCE)!;
    expect(t.beside!.columns.map((c) => c.label)).toEqual([
      "Read beside it",
      "Answered Q1",
      "Finished",
      "Completion",
      "Newsletter yes",
      "Yes rate",
    ]);
    expect(t.beside!.rows[1]!.values).toEqual([3, 1, 1 / 3, 1, 1]);
  });

  it("keeps Before, A and B once its switch goes off, and says when it went off", () => {
    const t = section(SINCE, TO, OFF)!;
    expect(t.status).toBe("Switched off 22 Dec 2026, 13:00 (on from 22 Dec 2026, 10:00)");
    expect(t.readout!.rows.map((r) => r.label)).toEqual([
      "Before · today's last page",
      "Version A",
      "Version B",
    ]);
    expect(t.verdict).toMatch(/^Version A: 50\.0% of the runs that reached the last questions/);
  });

  it("shows only Before until its switch goes on", () => {
    const t = section(null)!;
    expect(t.status).toBe("Not on yet");
    expect(t.readout!.rows.map((r) => r.label)).toEqual(["Before · today's last page"]);
    expect(t.verdict).toBe(
      "Not switched on yet: it counts from the minute its switch goes on. Before the test: 50.0% of the runs that reached the last questions finished (1 of 2)."
    );
  });

  it("says why when the runs could not be read, and is left out before today's last page", () => {
    const blind = buildDetailsTest({
      questions: null,
      questionsError: "The questions could not be read.",
      from: FROM,
      to: TO,
    })!;
    expect(blind.readout).toBeNull();
    expect(blind.readoutWhy).toBe("The questions could not be read.");
    expect(
      buildDetailsTest({
        questions: null,
        questionsError: null,
        from: "2026-11-01",
        to: "2026-11-20",
      })
    ).toBeNull();
    // Nor in a range that ends before today's last page took its current form (19 Dec 2026).
    expect(
      buildDetailsTest({
        questions: null,
        questionsError: null,
        from: "2026-12-01",
        to: "2026-12-18",
      })
    ).toBeNull();
  });
});

describe("the weekly drop-off pages with the test of the last questions", () => {
  const last = (arm: "survey2" | "variant") =>
    weeklyQuestions(400, arm)
      .slice(-5)
      .map((q) => `${q.n} ${q.qId} ${q.name.split(" · ")[0]}`);

  it("lists each version's last screens after today's last page, numbered as each asks them", () => {
    expect(last("survey2")).toEqual([
      expect.stringMatching(/^61 00010 /),
      "61 00000 A",
      "61 00011 B",
      "62 16015 A and B",
      "63 00001 A",
    ]);
    expect(weeklyQuestions(400, "survey2").find((q) => q.qId === "00011")!.name).toBe(
      `B · ${versionNameOfB()}`
    );
  });

  it("leaves the classic survey's weeks as they were", () => {
    expect(weeklyQuestions(400, "variant")).toEqual(askedQuestions(400, "variant"));
  });
});
