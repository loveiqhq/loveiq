/**
 * AP › Survey's sheets (Mark's Survey copy board, 17–18 Nov 2026): what PostHog's sheet events
 * give per sheet, where each sheet sits in an order's funnel, and the pins on the charts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: vi.fn(),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
vi.mock("@features/admin/server/ap/team", () => ({
  teamUserIds: () => Promise.resolve(new Set([7])),
}));

import { AP_SHEET_IDS, fetchSurveySheets } from "@features/admin/server/ap/posthog";
import type { QuestionRow } from "@features/admin/server/ap/survey";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import {
  sheetBounce,
  sheetConversion,
  sheetSpots,
  tapConversion,
} from "@features/admin/ui/ap/sheets";
import { shouldOfferOptInSheet } from "@features/survey/optInSheet";
import {
  sheetAfterQuestion,
  sheetBeforeQuestion,
  SURVEY_SHEET_IDS,
  type SurveySheetId,
} from "@features/survey/surveySheets";
import { sheetTipRows, timeDropChart } from "@features/admin/ui/ap/SurveyTimeDrop";
import { SURVEY_2_TEST_END } from "@shared/experiments/questionOrderArm";

const TEAM_VISIT = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

beforeEach(() => {
  mockSupabaseFetch.mockResolvedValue(
    new Response(JSON.stringify([{ posthog_session_id: TEAM_VISIT }]), { status: 200 })
  );
});
afterEach(() => vi.clearAllMocks());

/** A funnel row as the page has it: only the id, its place and its figures matter here. */
const rowsOf = (ids: string[]): QuestionRow[] =>
  ids.map(
    (id, i) =>
      ({
        id,
        n: i + 1,
        text: `Question ${id}`,
        type: "single",
        reached: 100 - i,
        exits: 1,
        dropRate: 0.01,
        medianMs: 5000,
        shown: 100,
        shownAll: 100,
        skipped: 0,
        newInRange: false,
        exitsTrend: [],
      }) as unknown as QuestionRow
  );
const newOrder = askedQuestions(400, "variant").map((q) => q.qId);
const oldOrder = askedQuestions(400, "control").map((q) => q.qId);

describe("what PostHog saw of the sheets", () => {
  it("reads each sheet per question order and all of them together, leaving the team out", async () => {
    mockHogql.mockResolvedValue({
      ok: true,
      cut: false,
      rows: [
        ["test", "halfway", 34, 34, 0, 34, 6327, 0],
        ["survey", "halfway", 29, 29, 2, 27, 4832, 0],
        ["test", "desire", 18, 18, 0, 18, 3495, 1],
        // The opt-in's miss-out sheet, read from its own events.
        ["test", "missOut", 12, 12, 0, 12, 2840, 2],
        // Nobody closed it yet: no time, not a NaN.
        ["test", "reportMap", 2, 0, 0, 0, Number.NaN, 0],
        // Not a sheet of ours, or a run whose order is unknown: ignored.
        ["test", "mystery", 9, 9, 9, 0, null, 0],
        ["", "science", 5, 5, 0, 5, 3000, 0],
        ["test", "", 54, 52, 0, 52, 4100, 1],
        ["survey", "", 29, 29, 2, 27, 4832, 0],
      ],
    });
    const r = await fetchSurveySheets("2026-11-17", "2026-11-21");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.test.bySheet.halfway).toEqual({
      saw: 34,
      settled: 34,
      leftOpen: 0,
      closed: 34,
      medianMs: 6327,
      ticked: 0,
    });
    expect(r.value.survey.bySheet.halfway?.leftOpen).toBe(2);
    expect(r.value.test.bySheet.reportMap?.medianMs).toBeNull();
    expect(Object.keys(r.value.test.bySheet).sort()).toEqual([
      "desire",
      "halfway",
      "missOut",
      "reportMap",
    ]);
    expect(r.value.test.bySheet.missOut).toEqual({
      saw: 12,
      settled: 12,
      leftOpen: 0,
      closed: 12,
      medianMs: 2840,
      ticked: 2,
    });
    expect(Object.keys(r.value.survey.bySheet)).toEqual(["halfway"]);
    expect(r.value.test.all.saw).toBe(54);
    expect(r.value.survey.all.saw).toBe(29);
    // The first read of a run also asks which visits opened AP-Analytics (the team): skip it.
    const [query, cap] = mockHogql.mock.calls.find(([q]) => !String(q).includes("/admin/ap%"))!;
    // Runs begun in the range (a person's first survey event, 30 days back), Berlin days; the
    // sheets' closes read a day past it; the team's people left out of both.
    expect(query).toContain("toDateTime('2026-11-16 23:00:00', 'UTC') - INTERVAL 30 DAY");
    expect(query).toContain(
      "HAVING began >= toDateTime('2026-11-16 23:00:00', 'UTC') AND began < toDateTime('2026-11-21 23:00:00', 'UTC')"
    );
    expect(query).toContain("toDateTime('2026-11-21 23:00:00', 'UTC') + INTERVAL 1 DAY");
    expect(query.match(new RegExp(`\\$session_id IN \\('${TEAM_VISIT}'\\)`, "g"))).toHaveLength(2);
    // A run's order: 03011 before 01005 is the new order.
    expect(query).toContain("properties.question_id = '03011'");
    expect(query).toContain("properties.question_id = '01005'");
    expect(query).toMatch(/SELECT \* FROM \(\s+SELECT run_order, sheet/);
    // Its own LIMIT is the cap (the next test: every id in every order stays under it).
    expect(query).toMatch(new RegExp(`LIMIT ${cap}$`));
    // Someone who answered on after the sheet opened (a reload drops the open sheet, no close is
    // sent) never counts as left with it open; the tick is read however PostHog types it.
    // Finishing goes on too: the miss-out sheet opens on the last question.
    expect(query).toContain(
      "runs.last_answer > per.shown_at OR runs.completed > per.shown_at AS went_on"
    );
    expect(query).toContain("event IN ('survey_started', 'survey_answer', 'survey_completed')");
    // The miss-out sheet, line by line: its own events counted as the six's are, its Yes as its
    // tap, its time open its ms_open (sent from 25 Nov 2026), else the time between its events.
    const line = (text: string) => expect(query.replace(/\s+/g, " ")).toContain(text);
    line(
      "if(startsWith(event, 'survey_optin_sheet'), 'missOut', toString(properties.sheet)) AS sheet,"
    );
    line(
      "countIf(event IN ('survey_sheet_shown', 'survey_optin_sheet_shown')) AS shows, minIf(timestamp, event IN ('survey_sheet_shown', 'survey_optin_sheet_shown')) AS shown_at, countIf(event IN ('survey_sheet_closed', 'survey_optin_sheet_closed')) AS closes, maxIf(toFloat(properties.ms_open), event IN ('survey_sheet_closed', 'survey_optin_sheet_closed')) AS ms_open, minIf(timestamp, event = 'survey_optin_sheet_closed') AS optin_closed_at, maxIf(if(toString(properties.ticked) = 'true' OR toString(properties.outcome) = 'yes', 1, 0), event IN ('survey_sheet_closed', 'survey_optin_sheet_closed')) AS ticked"
    );
    line(
      "WHERE event IN ('survey_sheet_shown', 'survey_sheet_closed', 'survey_optin_sheet_shown', 'survey_optin_sheet_closed')"
    );
    line(
      "if(per.sheet = 'missOut' AND per.ms_open IS NULL, toFloat(dateDiff('millisecond', per.shown_at, per.optin_closed_at)), per.ms_open) AS ms,"
    );
    expect(query).toContain(
      "countIf(closes = 0 AND NOT went_on AND shown_at < now() - INTERVAL 30 MINUTE) AS left_open"
    );
    expect(query).toContain(
      "countIf(closes > 0 OR went_on OR shown_at < now() - INTERVAL 30 MINUTE) AS settled"
    );
    expect(query).toContain("toString(properties.ticked) = 'true'");
  });

  it("reads the micro-rewards apart: their own rows, never in every sheet together", async () => {
    mockHogql.mockResolvedValue({
      ok: true,
      cut: false,
      rows: [
        ["survey2", "microReward1", 50, 50, 2, 48, 4100, 0],
        ["survey2", "trustpilot", 40, 40, 1, 39, 3000, 0],
        ["survey2", "", 40, 40, 1, 39, 3000, 0],
      ],
    });
    const r = await fetchSurveySheets("2026-12-21", "2026-12-27");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.survey2.bySheet.microReward1).toEqual({
      saw: 50,
      settled: 50,
      leftOpen: 2,
      closed: 48,
      medianMs: 4100,
      ticked: 0,
    });
    expect(r.value.survey2.all.saw).toBe(40);
    const [query, cap] = mockHogql.mock.calls.find(([q]) => !String(q).includes("/admin/ap%"))!;
    const flat = String(query).replace(/\s+/g, " ");
    // Flagged in the runs' rows by a column of its own: an alias would lose to the outer SELECT's
    // '' AS sheet in WHERE (HogQL reads a SELECT alias before the column).
    expect(flat).toContain(
      "per.sheet IN ('microReward1', 'microReward2', 'microReward3', 'microReward4', 'microReward5', 'microReward6') AS reward"
    );
    // Both "every sheet" rows leave them out; each sheet's own rows keep them.
    expect(flat.match(/AND NOT reward/g)).toHaveLength(2);
    expect(flat).toContain(
      "FROM seen WHERE run_order != '' AND NOT reward GROUP BY run_order UNION ALL"
    );
    expect(flat).toMatch(/SELECT 'control2', '' AS sheet, .* AND NOT reward \)/);
    expect(flat).toContain("FROM seen WHERE run_order != '' GROUP BY run_order, sheet");
    // Every id in every order, and a row for all of them each: under the cap, so never cut.
    expect(cap).toBeGreaterThan(Object.keys(r.value).length * (AP_SHEET_IDS.length + 1));
  });

  it("passes PostHog's failure on plainly, and never a cut answer", async () => {
    mockHogql.mockResolvedValueOnce({ ok: false, error: "HTTP 500 ..." });
    const failed = await fetchSurveySheets("2026-11-01", "2026-11-02");
    expect(failed).toEqual({
      ok: false,
      error: "PostHog could not be read just now. Try again in a minute.",
    });
    mockHogql.mockResolvedValueOnce({ ok: true, cut: true, rows: [] });
    const cut = await fetchSurveySheets("2026-11-03", "2026-11-04");
    expect(cut.ok).toBe(false);
  });

  it("reads the bounce over the settled and the conversion over everyone it opened for", () => {
    const f = { saw: 40, settled: 38, leftOpen: 2, closed: 36, medianMs: 3000, ticked: 4 };
    expect(sheetBounce(f)).toBeCloseTo(2 / 38);
    expect(sheetConversion(f)).toBeCloseTo(4 / 40);
    expect(sheetBounce({ ...f, settled: 0 })).toBeNull();
    expect(sheetBounce(undefined)).toBeNull();
    expect(sheetConversion(undefined)).toBeNull();
  });

  it("reads the Conversion tile over the State of Desire and miss-out sheets", () => {
    const fig = (saw: number, ticked: number) => ({
      saw,
      settled: saw,
      leftOpen: 0,
      closed: saw,
      medianMs: 3000,
      ticked,
    });
    // The halfway sheet has nothing to tap: its people don't count. The upsell's picks are its
    // own row's conversion, kept out of the tile (`ownRate`).
    expect(
      tapConversion({
        desire: fig(36, 1),
        missOut: fig(20, 2),
        halfway: fig(40, 0),
        upsell: fig(50, 10),
      })
    ).toEqual({ rate: 3 / 56, taps: 3 });
    expect(sheetConversion(fig(50, 10))).toBeCloseTo(10 / 50);
    expect(tapConversion({ desire: fig(36, 1) })).toEqual({ rate: 1 / 36, taps: 1 });
    expect(tapConversion({})).toEqual({ rate: null, taps: 0 });
    expect(tapConversion(undefined)).toEqual({ rate: null, taps: 0 });
  });
});

describe("where the sheets sit", () => {
  it("follows the survey's own placements in the new order", () => {
    const spots = new Map(sheetSpots(rowsOf(newOrder)).map((s) => [s.id, s]));
    const at = (id: string) => newOrder.indexOf(id);
    expect(spots.get("science")).toMatchObject({
      n: 1,
      after: at("02004"),
      where: `After #${at("02004") + 1}`,
    });
    expect(spots.get("trustpilot")).toMatchObject({ n: 2, after: at("03008") });
    // The expert's opens on arriving at 01005: between the question before it and 01005.
    expect(spots.get("expert")).toMatchObject({
      n: 3,
      after: at("01005") - 1,
      q: at("01005"),
      where: `Before #${at("01005") + 1}`,
    });
    expect(spots.get("halfway")).toMatchObject({ n: 4, after: at("11003") });
    expect(spots.get("desire")).toMatchObject({ n: 5, after: at("16005") });
    // Three questions left: after the fourth from the end (16017 in today's survey).
    expect(spots.get("reportMap")).toMatchObject({ n: 6, after: newOrder.length - 4 });
    expect(newOrder[newOrder.length - 4]).toBe("16017");
    // The premium survey upsell (Mark's card, 9 Dec 2026): halfway, after question 31.
    expect(spots.get("upsell")).toMatchObject({ n: 7, after: at("11001"), where: "After #31" });
    // The miss-out sheet: after the opt-in, the last question.
    expect(spots.get("missOut")).toMatchObject({
      n: 8,
      after: newOrder.length - 1,
      where: `After #${newOrder.length}`,
    });
  });

  it("places the miss-out sheet after the opt-in, wherever it stands", () => {
    // The survey opens it on leaving 16015 with a No (SurveyEngine): the classic orders' last
    // question, and version A's and B's next to last (the test of Survey 2.0's last questions).
    expect(newOrder.at(-1)).toBe("16015");
    expect(oldOrder.at(-1)).toBe("16015");
    const notLast = [...newOrder.slice(0, -2), "16015", newOrder.at(-2)!];
    const spot = sheetSpots(rowsOf(notLast)).find((s) => s.id === "missOut")!;
    expect(spot.where).toBe(`After #${notLast.length - 1}`);
  });

  it("gives the expert's no place in the old order, which asks its question third", () => {
    const ids = sheetSpots(rowsOf(oldOrder)).map((s) => s.id);
    expect(oldOrder.indexOf("01005")).toBeLessThan(10);
    expect(ids).toEqual([
      "science",
      "trustpilot",
      "halfway",
      "desire",
      "reportMap",
      "upsell",
      "missOut",
    ]);
  });

  it("counts only the questions asked now", () => {
    const rows = rowsOf(newOrder);
    // A question no longer asked (n = 0) has no place: the sheets keep theirs.
    const withGone = [...rows, { ...rows[0]!, id: "99999", n: 0 }];
    expect(sheetSpots(withGone)).toEqual(sheetSpots(rows));
    expect(sheetSpots([])).toEqual([]);
  });
});

describe("where the sheets sit, against the survey's own runtime", () => {
  it("puts every sheet where the survey opens it, in both orders", () => {
    for (const order of [newOrder, oldOrder]) {
      const ctx = { enabled: SURVEY_SHEET_IDS, shown: new Set<SurveySheetId>(), payToStart: false };
      // What the survey opens: moving on from question i (after), or arriving at it (before),
      // each sheet once, as SurveyEngine asks it.
      const opened: Array<[SurveySheetId | "missOut", number]> = [];
      const shown = new Set<SurveySheetId>();
      for (let i = 0; i < order.length; i++) {
        const before = sheetBeforeQuestion(order[i], i, { ...ctx, shown });
        if (before) {
          shown.add(before);
          opened.push([before, i - 1]);
        }
        const after = sheetAfterQuestion(order[i], i, order.length, { ...ctx, shown });
        if (after) {
          shown.add(after);
          opened.push([after, i]);
        }
        // The miss-out sheet: a No on the last question, as SurveyEngine's last-question move asks.
        if (i === order.length - 1 && shouldOfferOptInSheet(order[i], "No", false))
          opened.push(["missOut", i]);
      }
      const spots = sheetSpots(rowsOf(order)).map((s) => [s.id, s.after]);
      expect(spots.sort()).toEqual(opened.sort());
    }
  });
});

describe("the pins on the charts", () => {
  it("pins a sheet after its question only when asked to", () => {
    const rows = rowsOf(newOrder);
    expect(timeDropChart(rows).cols.every((c) => c.sheets.length === 0)).toBe(true);
    const chart = timeDropChart(rows, { sheets: true });
    const pinned = chart.cols.flatMap((c) => c.sheets.map((s) => [c.row.id, s.id]));
    expect(pinned).toEqual([
      ["02004", "science"],
      ["03008", "trustpilot"],
      [newOrder[newOrder.indexOf("01005") - 1], "expert"],
      ["11001", "upsell"],
      ["11003", "halfway"],
      ["16005", "desire"],
      ["16017", "reportMap"],
      ["16015", "missOut"],
    ]);
  });

  it("reads a sheet's figures in its question's card, blank when PostHog can't be read", () => {
    const spot = sheetSpots(rowsOf(newOrder)).find((s) => s.id === "desire")!;
    const f = { saw: 36, settled: 36, leftOpen: 0, closed: 36, medianMs: 3405, ticked: 1 };
    expect(sheetTipRows(spot, f).map((r) => [r.label, r.value])).toEqual([
      ["Then sheet 5 · State of Desire report promo", "36 saw it"],
      ["Bounce rate", "0.0%"],
      ["Median time open", "3 s"],
      ["Conversion", "2.8% · 1 click"],
    ]);
    const halfway = sheetSpots(rowsOf(newOrder)).find((s) => s.id === "halfway")!;
    expect(sheetTipRows(halfway, undefined).map((r) => r.label)).not.toContain("Conversion");
    expect(sheetTipRows(spot, f, false)).toEqual([
      expect.objectContaining({ value: "—", muted: true }),
    ]);
    // The miss-out sheet has its Yes to tap: its conversion shows too.
    const missOut = sheetSpots(rowsOf(newOrder)).find((s) => s.id === "missOut")!;
    const m = { saw: 20, settled: 20, leftOpen: 0, closed: 20, medianMs: 2840, ticked: 2 };
    expect(sheetTipRows(missOut, m).map((r) => [r.label, r.value])).toEqual([
      ["Then sheet 8 · Opt-in · Sure you want to miss out?", "20 saw it"],
      ["Bounce rate", "0.0%"],
      ["Median time open", "3 s"],
      ["Conversion", "10.0% · 2 clicks"],
    ]);
    // The upsell's click-through: premium picked when Next was pressed, over everyone it opened for.
    const upsell = sheetSpots(rowsOf(newOrder)).find((s) => s.id === "upsell")!;
    const u = { saw: 120, settled: 118, leftOpen: 6, closed: 112, medianMs: 9100, ticked: 18 };
    expect(sheetTipRows(upsell, u).map((r) => [r.label, r.value])).toEqual([
      ["Then sheet 7 · Premium survey upsell", "120 saw it"],
      ["Bounce rate", "5.1%"],
      ["Median time open", "9 s"],
      ["Conversion", "15.0% · 18 clicks"],
    ]);
  });
});

/**
 * Survey 2.0 (behind the `survey_2` switch) meets the same six sheets at Mark's own spots
 * (survey2Placement) and has its own runs: its first answer is 10003, and it never sends the
 * name question's id (its details page answers as 00010), which every classic run answers first.
 */
describe("the sheets in Survey 2.0's runs", () => {
  const survey2 = askedQuestions(400, "survey2").map((q) => q.qId);

  it("reads Survey 2.0's runs apart, by their opening", async () => {
    mockHogql.mockResolvedValue({
      ok: true,
      cut: false,
      rows: [
        ["survey2", "halfway", 12, 12, 1, 11, 5100, 0],
        ["survey2", "", 20, 19, 1, 18, 4000, 0],
        ["test", "halfway", 34, 34, 0, 34, 6327, 0],
      ],
    });
    const r = await fetchSurveySheets("2026-11-24", "2026-11-30");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.survey2.bySheet.halfway?.saw).toBe(12);
    expect(r.value.survey2.all.saw).toBe(20);
    expect(r.value.test.bySheet.halfway?.saw).toBe(34);
    expect(r.value.survey.all.saw).toBe(0);
    const [query] = mockHogql.mock.calls[0]!;
    // 2.0's first answer: 10003, or 11003 when the landing page's version C (#783) answered
    // 10003 and the survey skipped it. A classic run answers the name (00001) before either.
    expect(query).toContain("properties.question_id IN ('10003', '11003')");
    expect(query).toContain("properties.question_id = '00001'");
    // Tested before the classic orders: a 2.0 run also answers 03011 before 01005.
    expect(query.indexOf("'survey2'")).toBeLessThan(query.indexOf("'test'"));
  });

  it("reads the Survey 2.0 test's Control apart: the new order's runs begun from its switch-on to its end", async () => {
    mockHogql.mockResolvedValue({
      ok: true,
      cut: false,
      rows: [
        ["test", "halfway", 34, 34, 0, 34, 6327, 0],
        ["control2", "halfway", 9, 9, 0, 9, 6100, 0],
        ["control2", "", 15, 15, 0, 15, 5000, 0],
      ],
    });
    const r = await fetchSurveySheets("2026-11-28", "2026-11-30");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.control2.bySheet.halfway?.saw).toBe(9);
    expect(r.value.control2.all.saw).toBe(15);
    expect(r.value.test.bySheet.halfway?.saw).toBe(34);
    const [query] = mockHogql.mock.calls[0]!;
    expect(query.replace(/\s+/g, " ")).toContain(
      `FROM seen WHERE run_order = 'test' AND began >= toDateTime('2026-11-28 17:01:45', 'UTC') AND began < toDateTime('${SURVEY_2_TEST_END.slice(0, 19).replace("T", " ")}', 'UTC')`
    );
    // HogQL reads a SELECT alias in WHERE before the column: `'control2' AS run_order` made
    // `run_order = 'test'` false for every row, so the Control's sheets read 0 (live, 28 Nov 2026).
    expect(query).not.toMatch(/'control2' AS run_order/);
  });

  it("puts each sheet at Mark's 2.0 spot in 2.0's funnel", () => {
    const after = (id: SurveySheetId) =>
      survey2[sheetSpots(rowsOf(survey2), "survey2").find((s) => s.id === id)!.after];
    expect(SURVEY_SHEET_IDS.map(after)).toEqual([
      "02004",
      "03013",
      "03012",
      "14021",
      "16005",
      "17002",
      // The upsell, where the halfway sheet was until it was taken out (25 Nov 2026).
      "14021",
    ]);
    // The classic funnels keep their own spots.
    expect(sheetSpots(rowsOf(newOrder))).toEqual(sheetSpots(rowsOf(newOrder), "test"));
  });

  it("pins 2.0's sheets on its charts", () => {
    const chart = timeDropChart(rowsOf(survey2), { sheets: true, order: "survey2" });
    const pinned = chart.cols.flatMap((c) => c.sheets.map((s) => [c.row.id, s.id]));
    // In 2.0's screen order: Trustpilot (after screen 5) comes before Science (screen 13). No
    // micro-reward: those are the other half's.
    expect(pinned).toEqual([
      ["03013", "trustpilot"],
      ["02004", "science"],
      ["03012", "expert"],
      // Both at screen 31: halfway until 25 Nov 2026, the upsell from its switch-on.
      ["14021", "halfway"],
      ["14021", "upsell"],
      ["16005", "desire"],
      ["17002", "reportMap"],
      // The opt-in's miss-out sheet opens on the details page, 2.0's last screen.
      ["00010", "missOut"],
    ]);
  });

  it("pins the micro-rewards, and no Science sheet, on the charts of the runs with them", () => {
    const withThem = askedQuestions(400, "survey2", null, "on").map((q) => q.qId);
    const chart = timeDropChart(rowsOf(withThem), { sheets: true, order: "survey2Rewards" });
    const pinned = chart.cols.flatMap((c) => c.sheets.map((s) => [c.row.id, s.id]));
    const micro = (id: string | undefined) => id!.startsWith("microReward");
    // On their own questions, in that half's order: 02004 (12th) before 01002 (25th).
    expect(pinned.filter(([, id]) => micro(id))).toEqual([
      ["11003", "microReward1"],
      ["11001", "microReward2"],
      ["02004", "microReward3"],
      ["01002", "microReward4"],
      ["03010", "microReward5"],
      ["09013", "microReward6"],
    ]);
    // Mark's sheets on the same questions as without, Science left out.
    expect(pinned.filter(([, id]) => !micro(id))).toEqual([
      ["03013", "trustpilot"],
      ["03012", "expert"],
      ["14021", "halfway"],
      ["14021", "upsell"],
      ["16005", "desire"],
      ["17002", "reportMap"],
      ["00010", "missOut"],
    ]);
  });
});
