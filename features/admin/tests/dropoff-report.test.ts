import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabase = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...a: unknown[]) => mockSupabase(...a),
}));

import {
  allTrafficEnds,
  buildDropoffRows,
  buildHeadline,
  EMAIL_QID,
  MAX_WORSE_LINES,
  fetchDropoffRuns,
  isWorseThanUsual,
  peoplePerArm,
  poissonAtLeast,
  readout,
  readSurveyTests,
  segmentsOf,
  SURVEY_TESTS,
  tallyRuns,
  twoProportionP,
  weekRange,
  type DropoffRun,
  type DropoffRow,
} from "@features/admin/server/dropoff-report";
import {
  addDays,
  askedQuestions,
  DROPOFF_FLOOR,
  dropoffWeeks,
  shortDate,
  SURVEY_2_WEEK,
} from "@features/admin/server/dropoff-weekly";
import { HIDDEN_QIDS } from "@features/survey/questionFlags";
import { orderAskedQuestions } from "@features/survey/ui/questionOrder";
import {
  assignEmailQuestionArm,
  EMAIL_QUESTION_TEST_END,
} from "@shared/experiments/emailQuestionArm";
import {
  assignQuestionOrderArm,
  QUESTION_ORDER_TEST_END,
  SURVEY_2_ARM,
  SURVEY_2_TEST_END,
} from "@shared/experiments/questionOrderArm";
import { reportingDay } from "@shared/time/reporting-day";
import { surveyQuestions } from "@/data/survey-data";

const [ORDER_TEST, EMAIL_TEST] = SURVEY_TESTS;
const AFTER_BOTH = Date.parse("2026-10-09T10:00:00Z");
const BEFORE_BOTH = Date.parse("2026-10-01T10:00:00Z");

/** A session id whose two derived arms are the ones asked for. */
function sessionWith(order: "control" | "variant", email: "control" | "anonymous"): string {
  for (let i = 0; i < 10_000; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    if (assignQuestionOrderArm(id) === order && assignEmailQuestionArm(id) === email) return id;
  }
  throw new Error("no such session id");
}

const run = (over: Partial<DropoffRun>): DropoffRun => ({
  sessionId: sessionWith("control", "control"),
  startedAt: AFTER_BOTH,
  reached: ["00001"],
  leftAt: null,
  source: "google_ads",
  device: null,
  ...over,
});

describe("fetchDropoffRuns", () => {
  beforeEach(() => mockSupabase.mockReset());

  it("reads get_survey_dropoff_runs for exactly the window asked", async () => {
    mockSupabase.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          session_id: "s1",
          started_at: "2026-10-09T10:00:00+00:00",
          reached: ["00001", "01002"],
          left_at: "01002",
          source: "other",
          last_at: "2026-10-09T10:01:30+00:00",
        },
      ],
    });
    const since = new Date("2026-10-04T22:00:00Z");
    const until = new Date("2026-10-11T22:00:00Z");
    const runs = await fetchDropoffRuns(since, until);
    expect(runs).toEqual([
      {
        sessionId: "s1",
        startedAt: Date.parse("2026-10-09T10:00:00Z"),
        reached: ["00001", "01002"],
        leftAt: "01002",
        lastAt: Date.parse("2026-10-09T10:01:30Z"),
        source: "other",
        device: null,
      },
    ]);
    const [path, init] = mockSupabase.mock.calls[0] as [string, { body: string }];
    expect(path).toBe("/rest/v1/rpc/get_survey_dropoff_runs");
    expect(JSON.parse(init.body)).toEqual({
      since_ts: since.toISOString(),
      until_ts: until.toISOString(),
    });
  });

  it("throws instead of returning a week of nobody", async () => {
    mockSupabase.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    await expect(fetchDropoffRuns(new Date(), new Date())).rejects.toThrow("500");
    mockSupabase.mockResolvedValue({ ok: true, json: async () => ({ runs: [] }) });
    await expect(fetchDropoffRuns(new Date(), new Date())).rejects.toThrow("not a list");
    mockSupabase.mockResolvedValue({
      ok: true,
      json: async () => [
        { session_id: "s1", started_at: "x", reached: [], left_at: null, source: "other" },
      ],
    });
    await expect(fetchDropoffRuns(new Date(), new Date())).rejects.toThrow("unexpected shape");
    mockSupabase.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          session_id: "s1",
          started_at: "2026-10-09T10:00:00Z",
          reached: [],
          left_at: null,
          source: "paid",
        },
      ],
    });
    await expect(fetchDropoffRuns(new Date(), new Date())).rejects.toThrow("unexpected shape");
  });

  it("reads the device, and refuses one it does not know", async () => {
    const raw = (device: unknown) => ({
      ok: true,
      json: async () => [
        {
          session_id: "s1",
          started_at: "2026-10-12T10:00:00Z",
          reached: ["00001"],
          left_at: null,
          source: "other",
          device,
        },
      ],
    });
    for (const device of ["iOS", "Android", "Desktop", null]) {
      mockSupabase.mockResolvedValue(raw(device));
      expect((await fetchDropoffRuns(new Date(), new Date()))[0]!.device).toBe(device);
    }
    mockSupabase.mockResolvedValue(raw("Tablet"));
    await expect(fetchDropoffRuns(new Date(), new Date())).rejects.toThrow("unexpected shape");
  });
});

describe("segmentsOf", () => {
  it("puts iPhone and Android in Phone, Desktop in Computer, and an unknown device in neither", () => {
    const at = (device: DropoffRun["device"]) =>
      segmentsOf(run({ device, startedAt: BEFORE_BOTH }));
    expect(at("iOS")).toEqual(["All traffic", "Google Ads", "Phone"]);
    expect(at("Android")).toEqual(["All traffic", "Google Ads", "Phone"]);
    expect(at("Desktop")).toEqual(["All traffic", "Google Ads", "Computer"]);
    expect(at(null)).toEqual(["All traffic", "Google Ads"]);
  });

  it("puts everyone in all traffic and their source", () => {
    expect(segmentsOf(run({ source: "google_ads", startedAt: BEFORE_BOTH }))).toEqual([
      "All traffic",
      "Google Ads",
    ]);
    expect(segmentsOf(run({ source: "other", startedAt: BEFORE_BOTH }))).toEqual([
      "All traffic",
      "Other sources",
    ]);
    expect(segmentsOf(run({ source: "unknown", startedAt: BEFORE_BOTH }))).toEqual([
      "All traffic",
      "Unknown source",
    ]);
  });

  it("splits by a test only for runs begun after its launch, by the arm the session id draws", () => {
    const id = sessionWith("variant", "anonymous");
    expect(segmentsOf(run({ sessionId: id }))).toEqual([
      "All traffic",
      "Google Ads",
      "Opening order: new",
      "Email question: anonymous",
    ]);
    // Between the two launches: only the opening order test.
    expect(segmentsOf(run({ sessionId: id, startedAt: EMAIL_TEST!.launch - 1 }))).toEqual([
      "All traffic",
      "Google Ads",
      "Opening order: new",
    ]);
    expect(segmentsOf(run({ sessionId: id, startedAt: ORDER_TEST!.launch }))).toContain(
      "Opening order: new"
    );
    // The email test ended: a run begun from its end saw the anonymous version, whatever
    // its session id drew, so it is in neither of its segments. One begun just before is.
    expect(EMAIL_TEST!.end).toBe(Date.parse(EMAIL_QUESTION_TEST_END));
    const control = sessionWith("variant", "control");
    expect(segmentsOf(run({ sessionId: control, startedAt: EMAIL_TEST!.end! }))).toEqual([
      "All traffic",
      "Google Ads",
      "Opening order: new",
    ]);
    expect(segmentsOf(run({ sessionId: control, startedAt: EMAIL_TEST!.end! - 1 }))).toContain(
      "Email question: current"
    );
    // The opening order test ended too: a run begun from its end was asked the new order,
    // whatever its session id drew, so it is in neither of its segments. One begun just
    // before is.
    expect(ORDER_TEST!.end).toBe(Date.parse(QUESTION_ORDER_TEST_END));
    expect(segmentsOf(run({ sessionId: control, startedAt: ORDER_TEST!.end! }))).toEqual([
      "All traffic",
      "Google Ads",
    ]);
    expect(segmentsOf(run({ sessionId: control, startedAt: ORDER_TEST!.end! - 1 }))).toContain(
      "Opening order: new"
    );
    const other = sessionWith("control", "control");
    expect(segmentsOf(run({ sessionId: other }))).toEqual([
      "All traffic",
      "Google Ads",
      "Opening order: current",
      "Email question: current",
    ]);
  });
});

describe("tallyRuns and allTrafficEnds", () => {
  it("counts people, who reached each question and who left there, per segment", () => {
    const t = tallyRuns([
      run({ reached: ["00001", "01002"], leftAt: "01002" }),
      run({ reached: ["00001"], leftAt: "00001", source: "other" }),
      run({ reached: ["00001", "01002"], leftAt: null }),
    ]);
    const all = t.get("All traffic")!;
    expect(all.people).toBe(3);
    expect(all.byQuestion.get("00001")).toEqual({ reached: 3, left: 1 });
    expect(all.byQuestion.get("01002")).toEqual({ reached: 2, left: 1 });
    expect(t.get("Google Ads")!.people).toBe(2);
    expect(t.get("Other sources")!.byQuestion.get("00001")).toEqual({ reached: 1, left: 1 });
    expect(allTrafficEnds(t).get("01002")).toEqual({ sessions: 2, quits: 1 });
  });
});

describe("statistics", () => {
  it("poissonAtLeast", () => {
    expect(poissonAtLeast(0, 3)).toBe(1);
    expect(poissonAtLeast(1, 1)).toBeCloseTo(1 - Math.exp(-1), 10);
    expect(poissonAtLeast(4, 0.8)).toBeCloseTo(0.00908, 4);
    // Past lambda ~745, exp(-lambda) is 0 in floating point; the tail must still be right.
    expect(poissonAtLeast(800, 800)).toBeGreaterThan(0.49);
    expect(poissonAtLeast(800, 800)).toBeLessThan(0.53);
    expect(poissonAtLeast(900, 800)).toBeLessThan(0.001);
    expect(poissonAtLeast(700, 800)).toBeGreaterThan(0.99);
  });

  it("twoProportionP", () => {
    expect(twoProportionP(10, 100, 10, 100)).toBeCloseTo(1, 6);
    // 12% against 8% with 880 a side: the size the yardstick asks for, clearly apart.
    expect(twoProportionP(106, 880, 70, 880)).toBeCloseTo(0.0042, 3);
    expect(twoProportionP(5, 40, 4, 40)).toBeGreaterThan(0.5);
    expect(twoProportionP(0, 0, 3, 10)).toBe(1);
  });

  it("peoplePerArm matches the textbook figure for 12% against 8%", () => {
    expect(peoplePerArm(0.12, 0.08)).toBeGreaterThanOrEqual(880);
    expect(peoplePerArm(0.12, 0.08)).toBeLessThanOrEqual(885);
  });
});

describe("isWorseThanUsual", () => {
  it("flags a real jump: double, 3 points up, and not chance", () => {
    // 32 of 277 (11.6%) against a usual 4.8%: the week of 28 Sep at question 1.
    expect(isWorseThanUsual(32, 277, 0.048)).toBe(true);
    // The same at a traffic where the usual count passes 745 (0.4 x 2,000 = 800).
    expect(isWorseThanUsual(1700, 2000, 0.4)).toBe(true);
  });

  it("does not flag small numbers, small rises or what chance explains", () => {
    expect(isWorseThanUsual(5, 211, 0)).toBe(false); // 0% to 2.4%: under 3 points
    expect(isWorseThanUsual(2, 25, 0.01)).toBe(false); // fewer than 3 left
    expect(isWorseThanUsual(5, DROPOFF_FLOOR - 1, 0.01)).toBe(false); // under the floor
    expect(isWorseThanUsual(30, 277, 0.06)).toBe(false); // 10.8% is not double 6%
    expect(isWorseThanUsual(9, 277, null)).toBe(false); // no usual yet
    // Double and 3 points up, but 3 of 40 against 2% is still within chance.
    expect(isWorseThanUsual(3, 40, 0.02)).toBe(false);
  });
});

describe("buildDropoffRows", () => {
  // A Tuesday: three complete weeks, then Monday 12 Oct counted as the week in progress.
  const weeks = dropoffWeeks(new Date("2026-10-13T08:30:00Z"));
  const asked = orderAskedQuestions(surveyQuestions, "control").filter(
    (q) => !HIDDEN_QIDS.has(q.qId)
  );
  const people = (n: number, over: Partial<DropoffRun>) =>
    Array.from({ length: n }, () => run(over));
  const tallies = [
    // 21 Sep and 28 Sep: question 1 reached by 100, 5 left there each week.
    tallyRuns([
      ...people(95, { startedAt: BEFORE_BOTH }),
      ...people(5, { leftAt: "00001", startedAt: BEFORE_BOTH }),
    ]),
    tallyRuns([
      ...people(95, { startedAt: BEFORE_BOTH }),
      ...people(5, { leftAt: "00001", startedAt: BEFORE_BOTH }),
    ]),
    // 5 Oct: 30 of 100 left there, a jump.
    tallyRuns([...people(70, {}), ...people(30, { leftAt: "00001" })]),
    // 12 Oct so far: 10 people.
    tallyRuns(people(10, { reached: ["00001", "00000"] })),
  ];
  const rows = buildDropoffRows(weeks, tallies, "2026-10-13");
  const row = (week: string, segment: string, qId: string) =>
    rows.find((r) => r.week === week && r.segment === segment && r.qId === qId);

  it("has one row per week, segment and question that someone in it reached", () => {
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(rows.every((r) => r.reached > 0)).toBe(true);
    expect(row("2026-09-21", "All traffic", "00001")).toBeDefined();
    expect(row("2026-09-21", "All traffic", "01002")).toBeUndefined(); // nobody reached it
    expect(row("2026-09-21", "Opening order: current", "00001")).toBeUndefined(); // before launch
    expect(row("2026-10-05", "Opening order: current", "00001")).toBeDefined();
  });

  it("names and numbers each question as the survey asks it today", () => {
    const r = row("2026-09-21", "All traffic", "00001")!;
    const n = asked.findIndex((q) => q.qId === "00001") + 1;
    expect(r.n).toBe(n);
    expect(r.question).toBe(`${String(n).padStart(2, "0")} · ${r.name}`);
    expect(r.key).toBe("2026-09-21 · All traffic · 00001");
  });

  it("counts a week in progress up to yesterday and complete weeks as 7 days", () => {
    expect(row("2026-10-12", "All traffic", "00001")!.days).toBe(1);
    expect(row("2026-10-05", "All traffic", "00001")!.days).toBe(7);
  });

  it("gives the drop-off, the share of everyone, and the usual of the weeks before", () => {
    const r = row("2026-10-05", "All traffic", "00001")!;
    expect(r.rate).toBe(0.3);
    expect(r.ofEveryone).toBe(0.3);
    expect(r.usual).toBe(0.05); // 10 of 200, the two weeks before pooled
    expect(row("2026-09-21", "All traffic", "00001")!.usual).toBeNull(); // nothing before it
    expect(r.flag).toBe("Worse than usual");
  });

  it("leaves the rate blank under the floor but still counts the people", () => {
    const r = row("2026-10-12", "All traffic", "00000")!;
    expect(r.reached).toBe(10);
    expect(r.rate).toBeNull();
    expect(r.flag).toBe("Normal");
  });

  it("writes only the weeks from showFrom, with the usual still taken from the weeks before", () => {
    const shownOnly = buildDropoffRows(weeks, tallies, "2026-10-13", 2);
    expect(new Set(shownOnly.map((r) => r.week))).toEqual(new Set(["2026-10-05", "2026-10-12"]));
    const r = shownOnly.find(
      (x) => x.week === "2026-10-05" && x.segment === "All traffic" && x.qId === "00001"
    )!;
    expect(r.usual).toBe(0.05); // from 21 and 28 Sep, which are read but not written
  });

  it("marks the three highest drop-offs of each week and segment", () => {
    const qs = askedQuestions(60)
      .slice(0, 5)
      .map((q) => q.qId);
    const week = tallyRuns([
      ...qs.flatMap((qId, i) => [
        ...people(40 - i * 5, { reached: qs }),
        ...people(i + 1, { reached: qs, leftAt: qId }),
      ]),
    ]);
    const top = buildDropoffRows(weeks.slice(0, 1), [week], "2026-10-13").filter(
      (r) => r.segment === "All traffic" && r.flag === "Top 3 of the week"
    );
    expect(top.map((r) => r.qId).sort()).toEqual(qs.slice(2).sort());
  });
});

describe("buildDropoffRows across the week Survey 2.0 became everyone's survey", () => {
  // The Tuesday after: two weeks of the classic survey, then Survey 2.0's own week, complete.
  const weeks = dropoffWeeks(new Date(`${addDays(SURVEY_2_WEEK, 8)}T08:30:00Z`), 3);
  const before = addDays(SURVEY_2_WEEK, -7);
  const people = (n: number, over: Partial<DropoffRun>) =>
    Array.from({ length: n }, () => run(over));
  const week = (qId: string, left: number) =>
    tallyRuns([
      ...people(100 - left, { reached: [qId] }),
      ...people(left, { reached: [qId], leftAt: qId }),
    ]);
  // The classic survey: 5 of 100 leave at the name question every week.
  const classic = weeks.map(() => week("00001", 5));
  // Survey 2.0 (its test half, then everyone): 10 of 100 leave at 10003, then 40 in its own week.
  const survey2 = weeks.map((w) => week("10003", reportingDay(w.since) >= SURVEY_2_WEEK ? 40 : 10));
  const today = addDays(SURVEY_2_WEEK, 8);
  const rows = buildDropoffRows(weeks, classic, today, 0, survey2);
  const row = (wk: string, qId: string) =>
    rows.find((r) => r.week === wk && r.segment === "All traffic" && r.qId === qId);

  it("counts the classic survey before that week and Survey 2.0 from it", () => {
    expect(row(before, "00001")?.reached).toBe(100);
    expect(row(before, "10003")).toBeUndefined(); // Survey 2.0 in its test: left out
    expect(row(SURVEY_2_WEEK, "10003")?.reached).toBe(100);
    expect(row(SURVEY_2_WEEK, "00001")).toBeUndefined(); // the classic survey: left out
  });

  it("numbers and names Survey 2.0's questions as it asks them", () => {
    const first = askedQuestions(60, SURVEY_2_ARM)[0]!;
    expect(first.qId).toBe("10003");
    expect(row(SURVEY_2_WEEK, "10003")).toMatchObject({
      n: 1,
      name: first.name,
      question: `01 · ${first.name}`,
    });
    const classicN = askedQuestions(60).findIndex((q) => q.qId === "00001") + 1;
    expect(row(before, "00001")?.n).toBe(classicN);
  });

  it("lists each version's last screens once someone reached them, named with their version", () => {
    // The test of Survey 2.0's last questions: version B's page, its first last screen.
    const withB = weeks.map((w) =>
      reportingDay(w.since) >= SURVEY_2_WEEK ? week("00011", 3) : week("10003", 10)
    );
    const b = buildDropoffRows(weeks, classic, today, 0, withB).find(
      (r) => r.week === SURVEY_2_WEEK && r.segment === "All traffic" && r.qId === "00011"
    );
    expect(b).toMatchObject({ n: 61, reached: 100, left: 3 });
    expect(b!.name).toMatch(/^B · /);
  });

  it("takes the usual from the same survey's weeks before", () => {
    const r = row(SURVEY_2_WEEK, "10003")!;
    expect(r.rate).toBe(0.4);
    expect(r.usual).toBe(0.1); // Survey 2.0's 30 of 300, never the classic survey's
    expect(r.flag).toBe("Worse than usual");
  });

  it("says from which week it counts Survey 2.0, and how many had the other version", () => {
    const ended = reportingDay(new Date(SURVEY_2_TEST_END));
    const counted = weeks.map((w, i) =>
      reportingDay(w.since) >= SURVEY_2_WEEK ? survey2[i]! : classic[i]!
    );
    const line = (survey2Count?: number) =>
      buildHeadline({
        rows,
        weeks,
        tallies: counted,
        tests: [],
        today,
        marker: "m",
        survey2: survey2Count,
      })
        .map((l) => l.map((s) => s.text).join(""))
        .find((l) => l.startsWith("Survey 2.0"));
    const from =
      `Survey 2.0 from the week of ${shortDate(SURVEY_2_WEEK)}: everyone has got it since ` +
      `${shortDate(ended)} ${ended.slice(0, 4)}. From that week the table counts Survey 2.0, in its ` +
      "own order and words, and before it the classic survey; the picture shows Survey 2.0's " +
      "questions in every week.";
    expect(line(75)).toBe(
      `${from} Left out of the table: 75 people who had the other version in their week.`
    );
    expect(line(0)).toBe(from);
    // Its last full week is Survey 2.0's.
    expect(
      buildHeadline({ rows, weeks, tallies: counted, tests: [], today, marker: "m" })
        .map((l) => l.map((s) => s.text).join(""))
        .join("\n")
    ).toContain("Q1 ");
  });
});

describe("readSurveyTests", () => {
  const control = sessionWith("control", "control");
  const variant = sessionWith("variant", "anonymous");

  it("reads each test only from runs begun after its launch, per derived arm", () => {
    const opening = (arm: "control" | "variant") =>
      orderAskedQuestions(surveyQuestions, arm).filter((q) => !HIDDEN_QIDS.has(q.qId));
    const lateInVariantOnly = opening("control")
      .slice(0, 8)
      .map((q) => q.qId)
      .find(
        (qId) =>
          !opening("variant")
            .slice(0, 8)
            .some((q) => q.qId === qId)
      )!;
    const runs = [
      run({ sessionId: control, reached: [EMAIL_QID], leftAt: EMAIL_QID }),
      run({ sessionId: control, reached: [EMAIL_QID] }),
      run({ sessionId: variant, reached: [EMAIL_QID] }),
      run({ sessionId: control, leftAt: "00001" }),
      // In the variant this question is not in the opening, so leaving there is not counted.
      run({ sessionId: variant, leftAt: lateInVariantOnly }),
      // Before both launches: in neither test.
      run({ sessionId: variant, startedAt: BEFORE_BOTH, reached: [EMAIL_QID], leftAt: EMAIL_QID }),
      // After the email test ended: in the opening order test only.
      run({
        sessionId: control,
        startedAt: EMAIL_TEST!.end!,
        reached: [EMAIL_QID],
        leftAt: EMAIL_QID,
      }),
      // After the opening order test ended too: in neither.
      run({ sessionId: control, startedAt: ORDER_TEST!.end!, leftAt: "00001" }),
    ];
    const [email, order] = readSurveyTests(runs, "2026-11-05");
    expect(email!.arms).toEqual([
      { label: "the previous question", people: 2, left: 1 },
      { label: "the anonymous one", people: 1, left: 0 },
    ]);
    expect(order!.arms).toEqual([
      { label: "the current order", people: 4, left: 1 },
      { label: "the new order", people: 2, left: 0 },
    ]);
    expect(email!.since).toBe("8 Oct");
    expect(order!.since).toBe("6 Oct");
    expect(email!.needed).toBeNull(); // too few in control to size it
    // Both ended, and say so.
    expect([email!.until, email!.outcome]).toEqual([
      "4 Nov",
      "the team chose the anonymous one, which everyone gets now",
    ]);
    expect([order!.until, order!.outcome]).toEqual([
      "21 Nov",
      "the team chose the new order, which everyone gets now",
    ]);
    expect(order!.enoughBy).toBeNull();
  });

  it("gives an ended test no day to reach its size by, however short of it", () => {
    const many = (sessionId: string, n: number, left: number) =>
      Array.from({ length: n }, (_, i) =>
        run({ sessionId, reached: [EMAIL_QID], leftAt: i < left ? EMAIL_QID : null })
      );
    const t = readSurveyTests(
      [...many(control, 100, 12), ...many(variant, 100, 6)],
      "2026-11-05"
    )[0]!;
    expect(t.needed).toBeGreaterThan(100);
    expect(t.enoughBy).toBeNull();
  });

  /**
   * Both survey tests have ended, so the pacing a running test gets is read from the opening
   * order test as it was while it ran: no end yet, and its arms' counts given directly.
   */
  const RUNNING = { ...ORDER_TEST!, end: null, outcome: null };
  const arms = (
    current: [people: number, left: number],
    next: [people: number, left: number]
  ): Parameters<typeof readout>[2] => [
    { label: "the current order", people: current[0], left: current[1] },
    { label: "the new order", people: next[0], left: next[1] },
  ];

  it("paces a test from its launch minute, not from the start of that day", () => {
    // The opening order test launched 6 Oct at 18:18 UTC; to 12 Oct 00:00 Berlin is 5.16
    // days, not 6.
    const t = readout(RUNNING, "in the opening", arms([337, 40], [337, 30]), "2026-10-12");
    const elapsed = (Date.parse("2026-10-11T22:00:00Z") - ORDER_TEST!.launch) / 86_400_000;
    const days =
      (Date.parse(`${t.enoughBy}T12:00:00Z`) - Date.parse("2026-10-12T12:00:00Z")) / 86_400_000;
    expect(days).toBe(Math.ceil((t.needed! - 337) / (337 / elapsed)));
    // Counting the launch day whole would have said later.
    expect(days).toBeLessThan(Math.ceil((t.needed! - 337) / (337 / 6)));
  });

  it("sizes the test and says when it can be called, then calls it", () => {
    const early = readout(RUNNING, "in the opening", arms([100, 12], [100, 6]), "2026-10-12");
    expect(early.needed).toBeGreaterThan(100);
    expect(early.enoughBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(early.clearDifference).toBeNull();
    const done = readout(RUNNING, "in the opening", arms([1000, 120], [1000, 60]), "2026-10-12");
    expect(done.clearDifference).toBe(true);
    const flat = readout(RUNNING, "in the opening", arms([1000, 120], [1000, 118]), "2026-10-12");
    expect(flat.clearDifference).toBe(false);
  });
});

describe("buildHeadline", () => {
  const weeks = dropoffWeeks(new Date("2026-10-12T08:30:00Z"));
  const tallies = weeks.map(() =>
    tallyRuns([
      ...Array.from({ length: 80 }, () => run({ startedAt: BEFORE_BOTH })),
      ...Array.from({ length: 20 }, () => run({ leftAt: "00001", startedAt: BEFORE_BOTH })),
    ])
  );
  const rows = buildDropoffRows(weeks, tallies, "2026-10-12");
  const text = (lines: ReturnType<typeof buildHeadline>) =>
    lines.map((l) => l.map((s) => s.text).join("")).join("\n");

  it("leads with last full week, names where people left, and carries the marker", () => {
    const lines = buildHeadline({
      rows,
      weeks,
      tallies,
      tests: [],
      today: "2026-10-12",
      marker: "kpi-dropoff job",
    });
    const t = text(lines);
    expect(t).toContain(
      "Last full week, 5 to 11 Oct: 100 people were in the survey and 20 of them left before the end (20.0%)."
    );
    expect(t).toContain("Q1 What is your name?");
    expect(t).toContain("20.0% (20 of the 100 who reached it)");
    expect(t).toContain("kpi-dropoff job");
    expect(t).not.toContain("Worse than usual");
    expect(t).not.toContain("—");
  });

  it("compares phone and computer, last full week first, then the week so far", () => {
    const devices = (phones: number, computers: number) =>
      tallyRuns([
        ...Array.from({ length: phones }, (_, i) =>
          run({ device: "iOS", leftAt: i < phones / 2 ? "00001" : null, startedAt: BEFORE_BOTH })
        ),
        ...Array.from({ length: computers }, (_, i) =>
          run({ device: "Desktop", leftAt: i < 5 ? "00001" : null, startedAt: BEFORE_BOTH })
        ),
      ]);
    const line = (ts: typeof tallies, w = weeks) =>
      text(
        buildHeadline({ rows, weeks: w, tallies: ts, tests: [], today: "2026-10-12", marker: "m" })
      )
        .split("\n")
        .find((l) => l.startsWith("Phone and computer"));

    // Week of 5 Oct has both: 30 phones (15 left), 25 computers (5 left).
    const withDevices = tallies.map((t, i) => (i === tallies.length - 1 ? devices(30, 25) : t));
    expect(line(withDevices)).toBe(
      "Phone and computer, last full week: 50.0% left before the end on a phone (15 of 30), 20.0% on a computer (5 of 25)."
    );
    // Too few computers: no line rather than a number on 19 people.
    expect(line(tallies.map((t, i) => (i === tallies.length - 1 ? devices(30, 19) : t)))).toBe(
      undefined
    );
    // A Tuesday: nothing in the last full week yet, so the week so far.
    const tuesday = dropoffWeeks(new Date("2026-10-13T08:30:00Z"));
    const soFar = [...tallies, devices(40, 20)];
    expect(line(soFar, tuesday)).toBe(
      "Phone and computer, this week so far: 50.0% left before the end on a phone (20 of 40), 25.0% on a computer (5 of 20)."
    );
  });

  it("lists a question that got worse than usual", () => {
    const worse = rows.map((r): DropoffRow =>
      r.week === "2026-10-05" && r.segment === "All traffic" && r.qId === "00001"
        ? { ...r, flag: "Worse than usual", usual: 0.05 }
        : r
    );
    const t = text(
      buildHeadline({ rows: worse, weeks, tallies, tests: [], today: "2026-10-12", marker: "m" })
    );
    expect(t).toContain("Worse than usual:");
    expect(t).toContain("against a usual 5.0% (week of 5 Oct)");
  });

  it("states each test plainly and never calls one early", () => {
    const base = {
      name: "Email question test",
      since: "8 Oct",
      until: null,
      outcome: null,
      measure: "at the email question",
      arms: [
        { label: "the current question", people: 90, left: 9 },
        { label: "the anonymous one", people: 88, left: 6 },
      ] as [
        { label: string; people: number; left: number },
        { label: string; people: number; left: number },
      ],
    };
    const t = text(
      buildHeadline({
        rows,
        weeks,
        tallies,
        tests: [{ ...base, needed: 880, enoughBy: "2026-11-20", clearDifference: null }],
        today: "2026-10-12",
        marker: "m",
      })
    );
    expect(t).toContain(
      "Email question test, since 8 Oct: 10.0% left at the email question with the current question (9 of 90), 6.8% with the anonymous one (6 of 88)."
    );
    expect(t).toContain("Too early to call");
    expect(t).toContain("about 880 people per version, around 20 Nov at this pace.");
    const called = text(
      buildHeadline({
        rows,
        weeks,
        tallies,
        tests: [{ ...base, needed: 80, enoughBy: null, clearDifference: true }],
        today: "2026-10-12",
        marker: "m",
      })
    );
    expect(called).toContain("A clear difference, not chance.");
    const ended = text(
      buildHeadline({
        rows,
        weeks,
        tallies,
        tests: [
          {
            ...base,
            until: "4 Nov",
            outcome: "the team chose the anonymous one, which everyone gets now",
            needed: 880,
            enoughBy: null,
            clearDifference: null,
          },
        ],
        today: "2026-11-05",
        marker: "m",
      })
    );
    expect(ended).toContain(
      "Email question test, 8 Oct to 4 Nov: 10.0% left at the email question with the current question (9 of 90), 6.8% with the anonymous one (6 of 88). Ended: the team chose the anonymous one, which everyone gets now."
    );
    expect(ended).not.toContain("Too early to call");
    expect(ended).not.toContain("since 8 Oct");
  });

  it("names at most a handful of worse-than-usual questions and counts the rest", () => {
    const base = rows.find((r) => r.segment === "All traffic" && r.week === "2026-10-05")!;
    const many = Array.from({ length: MAX_WORSE_LINES + 3 }, (_, i): DropoffRow => ({
      ...base,
      key: `${base.key}-${i}`,
      n: i + 1,
      rate: 0.5 - i / 100,
      flag: "Worse than usual",
      usual: 0.05,
    }));
    const lines = buildHeadline({
      rows: [...rows, ...many],
      weeks,
      tallies,
      tests: [],
      today: "2026-10-12",
      marker: "m",
    });
    expect(text(lines)).toContain("and 3 more, orange in the table below");
    expect(text(lines).split("against a usual").length - 1).toBe(MAX_WORSE_LINES);
    // Notion takes at most 100 pieces of text in one callout, line breaks included.
    expect(lines.flat().length + lines.length - 1).toBeLessThan(100);
  });

  it("says Survey 2.0's people are left out, and where its drop-off is, only when it had some", () => {
    const line = (survey2?: number) =>
      text(
        buildHeadline({
          rows,
          weeks,
          tallies,
          tests: [],
          today: "2026-10-12",
          marker: "m",
          survey2,
        })
      )
        .split("\n")
        .find((l) => l.startsWith("Survey 2.0"));
    expect(line(42)).toBe(
      "Survey 2.0 is left out of this page: 42 people in these weeks. It asks the questions in its own order and words, so its drop-off is on AP-Analytics › Survey."
    );
    expect(line(0)).toBeUndefined();
    expect(line()).toBeUndefined();
  });

  it("formats week ranges across months", () => {
    expect(weekRange("2026-10-05")).toBe("5 to 11 Oct");
    expect(weekRange("2026-09-28")).toBe("28 Sep to 4 Oct");
  });
});
