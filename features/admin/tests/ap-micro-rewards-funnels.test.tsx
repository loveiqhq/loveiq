// @vitest-environment jsdom
/**
 * AP › Survey with Mark's micro-rewards (card "Six micro-rewards in survey"): a run with them is
 * asked 01002, 03010 and 09013 later (the 25th, 37th and 49th questions), so it is counted in a
 * funnel of its own order, one per version of the last questions, as pills in a "Micro-rewards
 * test" row. Survey 2.0's and the versions' pills keep the runs without, and say so. A run's half
 * is the one its session draws while the switch was on.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Table } from "@features/admin/server/ap/common";
import { parseFilters } from "@features/admin/server/ap/filters";
import type { SheetFigures, SurveySheetsByOrder } from "@features/admin/server/ap/posthog";
import { buildSurveyQuestions, rewardsHalf } from "@features/admin/server/ap/survey";
import { buildSurveyPage } from "@features/admin/server/ap/survey-page";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import { ORDER_NAMES, orderTests, pooledFor } from "@features/admin/ui/ap/surveyOrders";
import { assignDetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";
import { assignMicroRewardsArm } from "@shared/experiments/microRewardsArm";

import { CONSENT_TERMS_VERSION_SURVEY_2 } from "@features/survey/server/server";

import { factsFixture, sub } from "./ap-fixtures";

/** The micro-rewards' switch went on that morning (Berlin 10:00); the runs began an hour later. */
const ON = "2026-12-21T09:00:00Z";
const BEGAN = "2026-12-21T10:00:00Z";
const s2 = askedQuestions(400, "survey2").map((q) => q.qId);
const s2On = askedQuestions(400, "survey2", null, "on").map((q) => q.qId);

/** The first session ids that draw `half` (and `version` of the last questions, when given). */
function idsDrawing(half: "on" | "off", n: number, version?: "a" | "b"): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n; i++) {
    const id = `run-${i}`;
    if (
      assignMicroRewardsArm(id) === half &&
      (!version || assignDetailsQuestionsArm(id) === version)
    )
      out.push(id);
  }
  return out;
}
const [ON1, ON2] = idsDrawing("on", 2);
const [OFF1] = idsDrawing("off", 1);

const run = (sessionId: string, reached: string[], startedAt = BEGAN): DropoffRun => ({
  sessionId,
  startedAt: Date.parse(startedAt),
  reached,
  leftAt: null,
  source: "other",
  device: null,
});

type Spell = { since: string; until: string | null; gaps?: Array<[string, string]> } | null;
const questionsOf = (
  runs: DropoffRun[],
  rewards: Spell = { since: ON, until: null },
  details: Spell = null
) =>
  buildSurveyQuestions(
    runs,
    {
      steps: [],
      exits: [],
      orders: runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
      rewardsSince: rewards?.since ?? null,
      rewardsUntil: rewards?.until ?? null,
      rewardsGaps: rewards?.gaps ?? [],
      detailsSince: details?.since ?? null,
      detailsUntil: details?.until ?? null,
    },
    "2026-12-21",
    "2026-12-27",
    "All traffic",
    null
  );

describe("a Survey 2.0 run's half of the micro-rewards test", () => {
  const at = (iso: string) => ({ sessionId: ON1!, startedAt: Date.parse(iso) });
  it("is the half its session draws, from the switch-on to the switch-off", () => {
    const on = Date.parse(ON);
    const off = Date.parse("2026-12-24T12:00:00Z");
    expect(rewardsHalf(at(BEGAN), on)).toBe("on");
    expect(rewardsHalf({ sessionId: OFF1!, startedAt: Date.parse(BEGAN) }, on)).toBe("off");
    // Begun before the switch-on, after its switch-off, or with it never on: none.
    expect(rewardsHalf(at("2026-12-21T08:59:00Z"), on)).toBe("off");
    expect(rewardsHalf(at("2026-12-24T12:00:00Z"), on, off)).toBe("off");
    expect(rewardsHalf(at("2026-12-24T11:59:00Z"), on, off)).toBe("on");
    expect(rewardsHalf(at(BEGAN), null)).toBe("off");
  });

  it("is none for a run begun while the switch was off in between", () => {
    const on = Date.parse(ON);
    const gaps: Array<[number, number]> = [
      [Date.parse("2026-12-22T09:00:00Z"), Date.parse("2026-12-23T09:00:00Z")],
    ];
    expect(rewardsHalf(at("2026-12-22T12:00:00Z"), on, null, gaps)).toBe("off");
    // Before its switch-off, and from its switch-on again: the half its session draws.
    expect(rewardsHalf(at("2026-12-22T08:59:00Z"), on, null, gaps)).toBe("on");
    expect(rewardsHalf(at("2026-12-23T09:00:00Z"), on, null, gaps)).toBe("on");
  });
});

describe("the funnels with micro-rewards", () => {
  it("count each run in its half: the runs with them apart from Survey 2.0's", () => {
    const q = questionsOf([
      run(ON1!, s2On.slice(0, 30)),
      run(ON2!, s2On.slice(0, 12)),
      run(OFF1!, s2.slice(0, 20)),
    ]);
    expect(q.survey2Rewards?.people).toBe(2);
    expect(q.survey2?.people).toBe(1);
  });

  it("keep a run begun before the switch-on with Survey 2.0's, whatever it draws", () => {
    const q = questionsOf([run(ON1!, s2.slice(0, 20), "2026-12-21T08:00:00Z")]);
    expect(q.survey2Rewards).toBeNull();
    expect(q.survey2?.people).toBe(1);
  });

  it("keep a run begun while the switch was off in between with Survey 2.0's", () => {
    const q = questionsOf([run(ON1!, s2.slice(0, 20), "2026-12-22T12:00:00Z")], {
      since: ON,
      until: null,
      gaps: [["2026-12-22T09:00:00Z", "2026-12-23T09:00:00Z"]],
    });
    expect(q.survey2Rewards).toBeNull();
    expect(q.survey2?.people).toBe(1);
  });

  it("count a run in its own order: 01002 is the 25th question there, not the 11th", () => {
    const q = questionsOf([run(ON1!, s2On.slice(0, 20))]);
    const rows = q.survey2Rewards!.rows;
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect([row("01002").n, row("03010").n, row("09013").n]).toEqual([25, 37, 49]);
    // It stopped at the 20th question: it never met 01002, which today's order asks 11th.
    expect(row(s2On[19]!).reached).toBe(1);
    expect(row("01002").reached).toBe(0);
  });

  it("give each version of the last questions its own, with its last screens", () => {
    const [a] = idsDrawing("on", 1, "a");
    const [b] = idsDrawing("on", 1, "b");
    const q = questionsOf(
      [run(a!, s2On.slice(0, 30)), run(b!, s2On.slice(0, 30))],
      { since: ON, until: null },
      { since: ON, until: null }
    );
    expect([q.detailsARewards?.people, q.detailsBRewards?.people]).toEqual([1, 1]);
    expect([q.detailsA, q.detailsB, q.survey2Rewards]).toEqual([null, null, null]);
    const last = (f: { rows: Array<{ id: string; n: number }> }, k: number) =>
      f.rows
        .filter((r) => r.n > 0)
        .slice(-k)
        .map((r) => r.id);
    expect(last(q.detailsARewards!, 3)).toEqual(["00000", "16015", "00001"]);
    expect(last(q.detailsBRewards!, 2)).toEqual(["00011", "16015"]);
  });
});

describe("the order pills with micro-rewards", () => {
  const mixed = both();

  it("put the runs with them in a row of their own, and say the others are without", () => {
    const tests = orderTests(mixed, "2026-12-21");
    const micro = tests.find((t) => t.name === "Micro-rewards test")!;
    expect(micro.when).toBe("Running since 21 Dec 2026");
    expect(micro.options.map((o) => o.label)).toEqual(["With · Survey 2.0 · 1 runs"]);
    const s2Test = tests.find((t) => t.name === "Survey 2.0 test")!;
    expect(s2Test.options.map((o) => o.label)).toEqual(["Survey 2.0 · 1 runs"]);
    expect(s2Test.when).toMatch(/ · without micro-rewards$/);
  });

  it("are as before while the range has no run with them", () => {
    const tests = orderTests(questionsOf([run(OFF1!, s2.slice(0, 20))]), "2026-12-21");
    expect(tests.map((t) => t.name)).not.toContain("Micro-rewards test");
    expect(tests.find((t) => t.name === "Survey 2.0 test")!.when).not.toContain("micro-rewards");
  });

  it("say Survey 2.0's times are read with and without them together", () => {
    expect(pooledFor(mixed, "survey2Rewards")).toBe("with and without micro-rewards");
    expect(pooledFor(mixed, "survey2")).toBe("with and without micro-rewards");
    expect(pooledFor(questionsOf([run(OFF1!, s2.slice(0, 20))]), "survey2")).toBeNull();
    // Only runs with them: their own times, nothing pooled.
    const onlyWith = questionsOf([run(ON1!, s2On.slice(0, 30))]);
    expect(pooledFor(onlyWith, "survey2Rewards")).toBeNull();
  });
});

// The page: one run with micro-rewards and one without, the sheets read.
const fig = (saw: number): SheetFigures => ({
  saw,
  settled: saw,
  leftOpen: 0,
  closed: saw,
  medianMs: 3000,
  ticked: 0,
});
const byOrder: SurveySheetsByOrder = {
  survey: { bySheet: {}, all: fig(0) },
  test: { bySheet: {}, all: fig(0) },
  control2: { bySheet: {}, all: fig(0) },
  survey2: {
    bySheet: { science: fig(9), trustpilot: fig(12), microReward1: fig(5) },
    all: fig(21),
  },
};
const payload = buildSurveyPage({
  facts: factsFixture({ from: "2026-12-21", to: "2026-12-27" }),
  previous: null,
  benchmark: factsFixture(),
  benchmarkKind: "all",
  filters: parseFilters({ period: "custom", from: "2026-12-21", to: "2026-12-27" }, "2026-12-28"),
  today: "2026-12-28",
  now: new Date("2026-12-28T10:00:00Z"),
  questions: both(),
  questionsError: null,
  introClicks: null,
  sheetsOn: ["science", "trustpilot", "expert", "desire", "reportMap", "upsell"],
  sheetsSeen: { ok: true, value: byOrder },
  // The micro-rewards test's section reads the runs with the last questions test's, and the
  // finished surveys beside them: one finished with them and paid the pre-unlock.
  details: { questions: both(), error: null },
  micro: {
    facts: factsFixture({
      from: "2026-12-21",
      to: "2026-12-27",
      subs: [
        sub({
          id: 1,
          day: "2026-12-21",
          startAt: BEGAN,
          at: "2026-12-21T10:20:00Z",
          pays: [[Date.parse("2026-12-21T10:30:00Z") / 1000, 1.99, "initial"]],
        }),
      ],
    }),
    rows: [
      { id: 1, session_id: ON1!, terms_version: CONSENT_TERMS_VERSION_SURVEY_2, utm_tracker: null },
    ],
  },
});
function both() {
  return questionsOf([run(ON1!, s2On.slice(0, 30)), run(OFF1!, s2.slice(0, 20))]);
}

vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string) => ({
    data: url === "/api/admin/ap/survey" ? payload : null,
    loading: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));
const exported = vi.hoisted(() => ({ sections: [] as Array<{ name: string; table: Table }> }));
vi.mock("@features/admin/ui/ap/csv", () => ({
  exportTables: (_file: string, sections: Array<{ name: string; table: Table }>) => {
    exported.sections = sections;
  },
}));

import ApSurvey from "@features/admin/ui/ap/ApSurvey";

Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

const picker = () => within(screen.getByRole("group", { name: "Question order" }));
const funnel = () => screen.getByRole("table", { name: "Survey question funnel" });
const questionRows = () =>
  within(funnel())
    .getAllByRole("row")
    .slice(1)
    .filter((r) => !r.hasAttribute("data-sheet"));
const sheetRow = (id: string) => funnel().querySelector(`[role="row"][data-sheet="${id}"]`);

describe("the Survey page with micro-rewards", () => {
  it("shows a version with them in its own order, their six under their questions, no Science", () => {
    render(<ApSurvey />);
    fireEvent.click(picker().getByRole("button", { name: "With · Survey 2.0 · 1 runs" }));
    expect(questionRows()[24]!.textContent).toContain("01002");
    expect(sheetRow("microReward1")).not.toBeNull();
    expect(sheetRow("science")).toBeNull();
    // On the charts too.
    const pins = (id: string) =>
      document.querySelectorAll(`#time-drop [data-sheet="${id}"]`).length;
    expect(pins("microReward1")).toBeGreaterThan(0);
    expect(pins("science")).toBe(0);
    // The Sheets table says why the Science sheet has no place there.
    const sheets = within(screen.getByRole("table", { name: "Sheets between the questions" }));
    const science = sheets
      .getAllByRole("row")
      .find((r) => r.textContent!.includes("Science · responsive desire"))!;
    expect(science.textContent).toContain("Not in this order");
    expect(science.textContent).toContain(
      "Not shown with micro-rewards: Micro-Reward 3 shows 02004's answers instead."
    );
    // Whose figures they are: PostHog reads every Survey 2.0 run together.
    expect(document.getElementById("sheets")!.textContent).toContain(
      "All Survey 2.0 runs together, with and without micro-rewards"
    );
    // The times are both halves', and say so.
    expect(document.getElementById("time-drop")!.textContent).toContain(
      "a step doesn't record which half a run was in"
    );
  });

  it("keeps Survey 2.0's own pill without them: the Science sheet, none of the six", () => {
    render(<ApSurvey />);
    fireEvent.click(picker().getByRole("button", { name: "Survey 2.0 · 1 runs" }));
    expect(questionRows()[10]!.textContent).toContain("01002");
    expect(sheetRow("science")).not.toBeNull();
    expect(sheetRow("microReward1")).toBeNull();
    const sheets = within(screen.getByRole("table", { name: "Sheets between the questions" }));
    const first = sheets
      .getAllByRole("row")
      .find((r) => r.textContent!.includes("Micro-Reward 1"))!;
    expect(first.textContent).toContain(
      "Shown only to the runs with micro-rewards, picked in the Question funnel."
    );
  });

  it("shows the micro-rewards test's section, the target of its pills' link, in the CSV too", () => {
    render(<ApSurvey />);
    const section = document.getElementById("micro-rewards-test")!;
    expect(within(section).getByRole("heading", { name: "Micro-rewards test" })).toBeTruthy();
    expect(section.textContent).toContain("Running since 21 Dec 2026, 10:00");
    const pre = within(section).getByRole("table", { name: "Pre-unlock" });
    const withThem = within(pre)
      .getAllByRole("row")
      .find((r) => r.textContent!.includes("With micro-rewards"))!;
    expect(withThem.textContent).toContain("100.0%");
    expect(document.querySelector('a[href="#micro-rewards-test"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(exported.sections.map((s) => s.name)).toEqual(
      expect.arrayContaining([
        "Micro-rewards test",
        "Micro-rewards test · completion",
        "Micro-rewards test · pre-unlock",
      ])
    );
  });

  it("exports the funnel and the sheets with micro-rewards in the CSV", () => {
    render(<ApSurvey />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const names = exported.sections.map((s) => s.name);
    expect(names).toContain(`Questions · ${ORDER_NAMES.survey2Rewards}`);
    expect(names).toContain(`Sheets · ${ORDER_NAMES.survey2Rewards}`);
    const sheets = exported.sections.find(
      (s) => s.name === `Sheets · ${ORDER_NAMES.survey2Rewards}`
    )!.table;
    expect(sheets.rows.find((r) => r.label === "Micro-Reward 1 · 11003")?.values[0]).toBe(
      "On #2 · 11003"
    );
  });
});
