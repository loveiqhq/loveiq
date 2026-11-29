import { describe, expect, it } from "vitest";
import {
  WATCH_LIST_MAX,
  buildFrictionWatchList,
  buildReportSignals,
  buildSurveySignals,
  type FrictionQuestion,
  type FrictionSnapshot,
  type ReportFrictionSnapshot,
} from "@features/admin/server/friction-metrics";

function q(over: Partial<FrictionQuestion> & { question_index: number }): FrictionQuestion {
  return {
    q_id: `q${over.question_index}`,
    visits: 100,
    abandons: 1,
    backs: 1,
    skipped: 0,
    median_ms: 9000,
    timed: 100,
    ...over,
  };
}

const snap = (
  questions: FrictionQuestion[],
  over: Partial<FrictionSnapshot> = {}
): FrictionSnapshot => ({
  questions,
  total_rows: questions.reduce((n, x) => n + x.visits, 0),
  total_timed: questions.reduce((n, x) => n + x.timed, 0),
  median_ms: 9000,
  ...over,
});

const end = (q_id: string, sessions: number, quits: number) => ({ q_id, sessions, quits });

const find = (sigs: ReturnType<typeof buildSurveySignals>, label: string) =>
  sigs.find((s) => s.label === label);

describe("buildSurveySignals", () => {
  it("names the worst drop-off question, not just the rate", () => {
    // A number with no subject is not actionable. "21%" is a statistic;
    // "Q58 — What is your email?" is a decision.
    const sigs = buildSurveySignals(
      snap([q({ question_index: 0 })], {
        by_question: [end("q0", 100, 2), end("q57", 100, 21)],
      }),
      new Map([["q57", "What is your email?"]]),
      new Map([["q57", 58]])
    );
    const drop = find(sigs, "Where sessions end");
    expect(drop?.value).toBe("21%");
    expect(drop?.where).toBe("Q58 — What is your email?");
    expect(drop?.status).toBe("watch");
  });

  it("picks the question with the MOST endings, not the highest rate", () => {
    // 3 of 20 is 15% but three people; 40 of 400 is 10% and forty. The line says
    // where sessions end, so it names the question where most of them do.
    const drop = find(
      buildSurveySignals(
        snap([q({ question_index: 0 })], {
          by_question: [end("thin", 20, 3), end("busy", 400, 40)],
        })
      ),
      "Where sessions end"
    );
    expect(drop?.where).toContain("busy");
    expect(drop?.value).toBe("10%");
    expect(drop?.n).toBe(400);
  });

  it("takes its share from get_survey_friction's by_question, never from screen positions", () => {
    // The old rule read abandon EVENTS per screen position (a tab switch sends
    // one) and labelled the position by its most common question, so two orders
    // sharing a position blended. Here position 5 has 50 abandon events and
    // by_question says only 4 of 100 people ended on that question.
    const sigs = buildSurveySignals(
      snap([q({ question_index: 5, q_id: "q5", visits: 100, abandons: 50 })], {
        by_question: [end("q5", 100, 4)],
      })
    );
    expect(find(sigs, "Where sessions end")?.value).toBe("4%");
  });

  it("says nothing about where sessions end when by_question is missing", () => {
    const sigs = buildSurveySignals(snap([q({ question_index: 0, abandons: 60 })]));
    expect(find(sigs, "Where sessions end")).toBeUndefined();
  });

  it("ignores questions too thin to carry a rate", () => {
    // 1 of 3 people leaving is 33% and means nothing. Ranking on it would put
    // a near-empty question at the top of the board every quiet week.
    const sigs = buildSurveySignals(
      snap([q({ question_index: 0 })], {
        by_question: [end("q0", 3, 3), end("q1", 200, 10)],
      }),
      new Map(),
      new Map([["q1", 2]])
    );
    expect(find(sigs, "Where sessions end")?.where).toBe("Q2");
  });

  it("reports hesitation relative to a typical question, not in raw seconds", () => {
    // 26s means nothing on its own; 2.9x the typical question is the finding.
    const sigs = buildSurveySignals(
      snap([q({ question_index: 0 }), q({ question_index: 47, median_ms: 26000 })], {
        median_ms: 9000,
      })
    );
    const hes = find(sigs, "Answer hesitation");
    expect(hes?.value).toContain("2.9x");
    expect(hes?.status).toBe("watch");
  });

  it("calls a normal question quiet rather than inventing a trend", () => {
    // Most of these will be unremarkable most weeks. A board that flags
    // everything is a board nobody reads.
    const sigs = buildSurveySignals(snap([q({ question_index: 0 }), q({ question_index: 1 })]));
    expect(sigs.every((s) => s.status !== "watch")).toBe(true);
  });

  it("returns nothing at all rather than zeroes when there is no data", () => {
    expect(buildSurveySignals(snap([]))).toEqual([]);
    expect(buildSurveySignals(snap([q({ question_index: 0 })], { total_rows: 0 }))).toEqual([]);
  });

  it("no longer emits the rows removed on 2026-09-19", () => {
    /**
     * Four survey rows were removed because each was wrong, duplicated or
     * un-actionable. This is the guard that they stay removed — asserted on a
     * fixture built to TRIGGER every one of them, so it cannot pass by having
     * nothing to find:
     *
     *   Skipped questions        printed 0.0% every day while the behaviour
     *                            table carried 3.85% unanswered rows — the
     *                            column is not counting what the label said.
     *   Drop-off, late vs early  a pp difference whose sign flips on noise.
     *   Back after a long pause  ranked on the same `backs` column as "Went
     *                            back a step", so both named the same question
     *                            with the same percentage.
     *   Engagement pace          people answer later questions faster in every
     *                            survey ever run.
     */
    const early = [0, 1, 2].map((i) => q({ question_index: i, abandons: 1 }));
    const late = [6, 7, 8].map((i) =>
      // Slow AND with people going back: what the surprise proxy ranked on.
      q({ question_index: i, abandons: 10, median_ms: 90_000, backs: 30, skipped: 5 })
    );
    const sigs = buildSurveySignals(
      snap([...early, ...late], { by_question: [end("q6", 100, 10)] })
    );

    for (const gone of [
      "Skipped questions",
      "Drop-off, late vs early",
      "Back after a long pause",
      "Engagement pace",
    ]) {
      expect(find(sigs, gone), `${gone} was removed`).toBeUndefined();
    }
    // And the rows that earn their place are still there.
    expect(find(sigs, "Where sessions end")).toBeDefined();
    expect(find(sigs, "Went back a step")).toBeDefined();
  });
});

function reportSnap(over: Partial<ReportFrictionSnapshot> = {}): ReportFrictionSnapshot {
  return {
    viewers: 290,
    tried_locked: 32,
    read_to_end: 64,
    paywall_opened: 35,
    paywall_closed: 121,
    checkout: 15,
    dwell_median_ms: 2456,
    dwell_n: 153,
    escape_routes: [
      { source: "close_button", n: 151 },
      { source: "escape", n: 2 },
    ],
    top_locked_section: "map",
    scrolled_before_paywall: 7,
    reopened_pricing: 14,
    saw_a_price: 135,
    total_rows: 3784,
    ...over,
  };
}

const findR = (sigs: ReturnType<typeof buildReportSignals>, label: string) =>
  sigs.find((s) => s.label === label);

describe("buildReportSignals", () => {
  it("never divides dismissals by opens", () => {
    // The scroll paywall opens ITSELF without emitting paywall_initiated, so
    // there are 121 dismissals against 35 opens. An "escape rate" would print
    // 346% and be nonsense. How people leave is answerable; how many is not.
    const sigs = buildReportSignals(reportSnap());
    const escape = findR(sigs, "Paywall escape");
    expect(escape?.value).toBe("99%");
    expect(escape?.where).toBe("via close button");
    expect(JSON.stringify(sigs)).not.toMatch(/[1-9]\d\d+%/);
  });

  it("calls a 2.5s median what it is", () => {
    // Marcus's own framing: immediate rejection vs genuine consideration.
    expect(findR(buildReportSignals(reportSnap()), "Paywall dwell (median)")?.where).toBe(
      "immediate rejection"
    );
    expect(
      findR(buildReportSignals(reportSnap({ dwell_median_ms: 20_000 })), "Paywall dwell (median)")
        ?.where
    ).toBe("genuine consideration");
  });

  it("flags that most people meet the paywall before seeing the report", () => {
    const v = findR(buildReportSignals(reportSnap()), "Saw half before paywall");
    expect(v?.value).toBe("20%");
    expect(v?.status).toBe("watch");
  });

  it("names the section people actually try to open", () => {
    // Excluding staff changed this answer from typical_beliefs to map, which is
    // why it is worth printing rather than just the rate.
    expect(findR(buildReportSignals(reportSnap()), "Tried a locked section")?.where).toBe(
      "most tried: map"
    );
  });

  it("says nothing at all when nobody viewed a report", () => {
    expect(buildReportSignals(reportSnap({ viewers: 0 }))).toEqual([]);
  });

  it("omits the paywall rows rather than printing zeroes for them", () => {
    const sigs = buildReportSignals(
      reportSnap({ paywall_opened: 0, dwell_n: 0, escape_routes: [], saw_a_price: 0 })
    );
    expect(findR(sigs, "Paywall dwell (median)")).toBeUndefined();
    expect(findR(sigs, "Saw half before paywall")).toBeUndefined();
    expect(findR(sigs, "Reopened pricing")).toBeUndefined();
    // The report-side rows still stand on their own.
    expect(findR(sigs, "Reached the report end")).toBeDefined();
  });
});

describe("buildFrictionWatchList", () => {
  /**
   * The daily message names what needs a look, in words, and counts the rest.
   * It used to print the whole scoreboard as an 11-row monospace table, most of
   * it "normal" every day. Mark, 2026-09-21: "Not easy to consume at all."
   */
  const names = new Map([
    ["q57", "What is your email?"],
    ["q47", "Which changes would actually help?"],
  ]);
  const signals = () => [
    ...buildSurveySignals(
      snap(
        [
          q({ question_index: 0 }),
          q({ question_index: 47, median_ms: 40_000, backs: 30 }),
          q({ question_index: 57, abandons: 40 }),
        ],
        { median_ms: 9000, by_question: [end("q0", 100, 2), end("q57", 100, 40)] }
      ),
      names,
      new Map([
        ["q47", 48],
        ["q57", 58],
      ])
    ),
    ...buildReportSignals(reportSnap()),
  ];

  it("lists only the signals that need a look, one plain sentence each", () => {
    const all = signals();
    const watch = all.filter((s) => s.status === "watch");
    // Enough flagged and enough quiet that both halves of the rule are exercised.
    expect(watch.length).toBeGreaterThan(1);
    expect(all.length - watch.length).toBeGreaterThan(1);

    const text = buildFrictionWatchList({ signals: all, rowsRead: 0 }, 30);
    const lines = text.split("\n");
    expect(lines[0]).toBe("*Where people get stuck*");
    const bullets = lines.filter((l) => l.startsWith("• "));
    expect(bullets).toHaveLength(Math.min(watch.length, WATCH_LIST_MAX));
    for (const s of watch.slice(0, WATCH_LIST_MAX)) expect(text).toContain(s.sentence!);
    // The quiet ones are counted, not listed.
    for (const s of all.filter((x) => x.status !== "watch")) {
      expect(text).not.toContain(s.label);
    }
    expect(text).toContain(`_The other ${all.length - watch.length} signals look normal._`);
    // Words, not a table.
    expect(text).not.toContain("```");
    expect(text).not.toContain("—");
  });

  it("names the question in words, not just its number", () => {
    const text = buildFrictionWatchList({ signals: signals(), rowsRead: 0 }, 30);
    // Of the sessions that reach the question, which is what the rate divides by.
    expect(text).toContain("40% of sessions that reach Q58 (What is your email?) end there.");
    expect(text).toContain(
      "People take 40.0s on Q48 (Which changes would actually help?), 4.4x the usual time."
    );
  });

  it("says so in one line when nothing stands out", () => {
    const quiet = signals().map((s) => ({ ...s, status: "quiet" as const }));
    expect(buildFrictionWatchList({ signals: quiet, rowsRead: 0 }, 30)).toBe(
      "*Where people get stuck*\nNothing stands out in the last 30 days."
    );
  });

  it("counts what it cannot fit instead of growing into a table again", () => {
    const many = Array.from({ length: WATCH_LIST_MAX + 3 }, (_, i) => ({
      label: `Signal ${i}`,
      group: "Survey" as const,
      value: "1%",
      n: 100,
      status: "watch" as const,
      sentence: `Sentence ${i}.`,
    }));
    const text = buildFrictionWatchList({ signals: many, rowsRead: 0 }, 30);
    expect(text.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(WATCH_LIST_MAX);
    // Flagged but cut are not "normal": they are counted as still needing a look.
    expect(text).toContain("_3 more need a look._");
    expect(text).not.toContain("look normal");
  });
});
