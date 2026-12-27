// @vitest-environment jsdom
/**
 * AP › Survey › Sheets with Mark's six micro-rewards (card "Six micro-rewards in survey"): their
 * statistics send the sheets' events under their own ids, so the Sheets section lists them after
 * the miss-out sheet, from their switch's first switch-on, without a sheet number, and keeps them
 * out of its tiles.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Table } from "@features/admin/server/ap/common";
import { parseFilters } from "@features/admin/server/ap/filters";
import type { SheetFigures, SurveySheetsByOrder } from "@features/admin/server/ap/posthog";
import { buildSurveyQuestions } from "@features/admin/server/ap/survey";
import { buildSurveyPage } from "@features/admin/server/ap/survey-page";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import { SHEET_NAMES, sheetCountedFrom, sheetNumber } from "@features/admin/ui/ap/sheets";
import { ORDER_NAMES } from "@features/admin/ui/ap/surveyOrders";
import { sheetTipRows } from "@features/admin/ui/ap/SurveyTimeDrop";
import { MICRO_REWARDS } from "@features/survey/survey2/microRewards";
import { assignMicroRewardsArm } from "@shared/experiments/microRewardsArm";

import { factsFixture } from "./ap-fixtures";

/** The micro-rewards half's order: they sit in the funnels of the runs with them. */
const s2 = askedQuestions(400, "survey2", null, "on").map((q) => q.qId);
/** The micro-rewards' switch went on that morning (Berlin 10:00). */
const ON = "2026-12-21T09:00:00Z";
/** Two sessions that draw the half with micro-rewards. */
const [S1, S2] = Array.from({ length: 40 }, (_, i) => `s${i}`).filter(
  (id) => assignMicroRewardsArm(id) === "on"
);

const run = (sessionId: string, reached: string[]): DropoffRun => ({
  sessionId,
  startedAt: Date.parse("2026-12-21T10:00:00Z"),
  reached,
  leftAt: null,
  source: "other",
  device: null,
});
const questionsOf = (spell: { since: string; until: string | null } | null) =>
  buildSurveyQuestions(
    [run(S1!, s2.slice(0, 30)), run(S2!, s2.slice(0, 12))],
    {
      steps: [],
      exits: [],
      orders: [
        { s: S1!, q: s2.slice(0, 6) },
        { s: S2!, q: s2.slice(0, 6) },
      ],
      rewardsSince: spell?.since ?? null,
      rewardsUntil: spell?.until ?? null,
    },
    "2026-12-21",
    "2026-12-27",
    "All traffic",
    null
  );

const fig = (saw: number, leftOpen: number, medianMs: number, ticked = 0): SheetFigures => ({
  saw,
  settled: saw,
  leftOpen,
  closed: saw - leftOpen,
  medianMs,
  ticked,
});
const none = { bySheet: {}, all: fig(0, 0, 0) };
const byOrder: SurveySheetsByOrder = {
  survey: none,
  test: none,
  control2: none,
  survey2: {
    bySheet: {
      trustpilot: fig(40, 1, 3000),
      expert: fig(20, 0, 2500),
      missOut: fig(10, 0, 2000, 1),
      microReward1: fig(50, 2, 4100),
      microReward2: fig(45, 1, 4300),
    },
    // Mark's sheets together: the micro-rewards are read apart (fetchSurveySheets).
    all: fig(70, 1, 2900, 1),
  },
};

const page = (
  from: string,
  to: string,
  spell: { since: string; until: string | null } | null = { since: ON, until: null }
) =>
  buildSurveyPage({
    facts: factsFixture({ from, to }),
    previous: null,
    benchmark: factsFixture(),
    benchmarkKind: "all",
    filters: parseFilters({ period: "custom", from, to }, "2026-12-28"),
    today: "2026-12-28",
    now: new Date("2026-12-28T10:00:00Z"),
    questions: questionsOf(spell),
    questionsError: null,
    introClicks: null,
    sheetsOn: ["science", "trustpilot", "expert", "desire", "reportMap", "upsell"],
    sheetsSeen: { ok: true, value: byOrder },
  });

const view = { payload: page("2026-12-21", "2026-12-27") };
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string) => ({
    data: url === "/api/admin/ap/survey" ? view.payload : null,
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
afterEach(() => {
  cleanup();
  exported.sections = [];
  view.payload = page("2026-12-21", "2026-12-27");
});

const NAMES = MICRO_REWARDS.map((r, i) => `Micro-Reward ${i + 1} · ${r.qId}`);
const sheetsRows = () =>
  within(screen.getByRole("table", { name: "Sheets between the questions" }))
    .getAllByRole("row")
    .slice(1);
const heads = () => sheetsRows().map((r) => within(r).getByRole("rowheader").textContent);
const sheetsRow = (name: string) => sheetsRows().find((r) => r.textContent!.includes(name))!;

describe("the micro-rewards in the Sheets section", () => {
  it("are named for their questions, numbered as on Mark's plan board, with no sheet number", () => {
    expect(MICRO_REWARDS.map((r) => SHEET_NAMES[r.apId].name)).toEqual(NAMES);
    for (const r of MICRO_REWARDS) {
      expect(sheetNumber(r.apId)).toBeNull();
      // Nothing to tap: the Conversion stays blank.
      expect(SHEET_NAMES[r.apId].tap).toBeUndefined();
    }
    expect(sheetNumber("missOut")).toBe(8);
  });

  it("lists the six after the miss-out sheet, each with no number in front", () => {
    render(<ApSurvey />);
    const names = heads();
    expect(names.slice(-7)).toEqual(["8Opt-in · Sure you want to miss out?", ...NAMES]);
  });

  it("places them on their questions and reads their figures, with no conversion", () => {
    render(<ApSurvey />);
    const first = within(sheetsRow(NAMES[0]!)).getAllByRole("cell");
    expect(first[0]!.textContent).toContain("On #2");
    expect(first[0]!.textContent).toContain("11003");
    expect(first[1]!.textContent).toBe("50");
    expect(first[2]!.textContent).toBe("4.0%");
    expect(first[4]!.textContent).toBe("—");
    const second = within(sheetsRow(NAMES[1]!)).getAllByRole("cell");
    expect(second[0]!.textContent).toContain("On #4");
    expect(second[0]!.textContent).toContain("11001");
    // Nobody met one yet: noughts, as any sheet.
    expect(within(sheetsRow(NAMES[5]!)).getAllByRole("cell")[1]!.textContent).toBe("0");
    // In the question funnel, under its question: named, never numbered or called a sheet.
    const inFunnel = document.querySelector('[role="row"][data-sheet="microReward1"]')!;
    expect(inFunnel.textContent).toContain("Micro-Reward 1 · 11003");
    expect(inFunnel.textContent).toContain("Shown on #2");
    expect(inFunnel.textContent).not.toContain("Sheet");
  });

  it("are named in a question's card on the charts, with no number", () => {
    const spot = { id: "microReward1" as const, n: null, after: 1, q: 1, where: "On #2" };
    expect(sheetTipRows(spot, fig(50, 2, 4100))[0]!.label).toBe("Then Micro-Reward 1 · 11003");
    expect(sheetTipRows(spot, undefined, false)[0]!.label).toBe("Then Micro-Reward 1 · 11003");
  });

  it("keeps them out of the tiles: the sheets on count Mark's sheets only", () => {
    render(<ApSurvey />);
    const sheets = within(document.getElementById("sheets")!);
    const tile = (label: string) => sheets.getAllByText(label)[0]!.closest("div")!.textContent!;
    // Six switches and the miss-out sheet: 7, not 13.
    expect(tile("Sheets in the survey")).toContain("7");
    expect(tile("Sheets in the survey")).not.toContain("13");
  });

  it("lists none before their switch went on, nor while it never did", () => {
    view.payload = page("2026-12-14", "2026-12-20");
    render(<ApSurvey />);
    expect(heads().some((t) => t!.startsWith("Micro-Reward"))).toBe(false);
    // Nor in the question funnel or on the charts.
    expect(document.querySelector('[data-sheet^="microReward"]')).toBeNull();
    cleanup();
    view.payload = page("2026-12-21", "2026-12-27", null);
    render(<ApSurvey />);
    expect(heads().some((t) => t!.startsWith("Micro-Reward"))).toBe(false);
    expect(document.querySelector('[data-sheet^="microReward"]')).toBeNull();
  });

  it("says when their switch is off, and lists none in a range after it", () => {
    const off = { since: ON, until: "2026-12-24T12:00:00Z" };
    view.payload = page("2026-12-21", "2026-12-27", off);
    render(<ApSurvey />);
    expect(sheetsRow(NAMES[0]!).textContent).toContain("Switched off now");
    cleanup();
    view.payload = page("2026-12-25", "2026-12-27", off);
    render(<ApSurvey />);
    expect(heads().some((t) => t!.startsWith("Micro-Reward"))).toBe(false);
  });

  it("are in the CSV with their names alone, and no conversion", () => {
    render(<ApSurvey />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const table = (name: string) => exported.sections.find((s) => s.name === name)!.table;
    const row = table(`Sheets · ${ORDER_NAMES.survey2Rewards}`).rows.find(
      (r) => r.label === NAMES[0]
    );
    expect(row?.values).toEqual(["On #2 · 11003", 50, 2 / 50, 4100, null, null]);
    // The classic survey has none.
    const classic = table("Sheets · old order").rows.find((r) => r.label === NAMES[0]);
    expect(classic?.values).toEqual(["Not in this order", 0, null, null, null, null]);
  });
});

describe("the micro-rewards in the page's data", () => {
  it("counts them as on while their switch is on, from its first switch-on's day", () => {
    const on = page("2026-12-21", "2026-12-27");
    expect(on.sheets.on).toEqual([
      "science",
      "trustpilot",
      "expert",
      "desire",
      "reportMap",
      "upsell",
      "missOut",
      ...MICRO_REWARDS.map((r) => r.apId),
    ]);
    expect(on.sheets.microRewards).toEqual({ from: "2026-12-21", to: null });
    const off = page("2026-12-21", "2026-12-27", { since: ON, until: "2026-12-24T23:30:00Z" });
    expect(off.sheets.on).not.toContain("microReward1");
    // Berlin days: 23:30 UTC is the next day there.
    expect(off.sheets.microRewards).toEqual({ from: "2026-12-21", to: "2026-12-25" });
    expect(page("2026-12-21", "2026-12-27", null).sheets.microRewards).toBeNull();
  });

  it("says from when they are counted, for a range that starts before their switch-on", () => {
    const data = page("2026-12-14", "2026-12-27");
    expect(sheetCountedFrom("microReward1", data)).toBe("21 Dec 2026");
    expect(sheetCountedFrom("microReward1", page("2026-12-21", "2026-12-27"))).toBeNull();
    // Mark's sheets keep their own first days.
    expect(sheetCountedFrom("upsell", page("2026-12-14", "2026-12-27"))).toBe("17 Dec 2026");
  });
});
