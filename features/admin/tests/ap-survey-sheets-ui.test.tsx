// @vitest-environment jsdom
/**
 * AP › Survey against Mark's Survey copy board (17–18 Nov 2026): the Sheets section above the
 * demographics, each sheet's row between its questions in the funnel (survey order only), the
 * funnel sorted by two columns, and the Question dropdown in Question detail.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Table } from "@features/admin/server/ap/common";
import { parseFilters } from "@features/admin/server/ap/filters";
import type { SurveySheetsByOrder, SurveySheetsSeen } from "@features/admin/server/ap/posthog";
import { buildSurveyQuestions, type QuestionRow } from "@features/admin/server/ap/survey";
import { buildSurveyPage } from "@features/admin/server/ap/survey-page";
import { AP_SHEET_IDS } from "@features/admin/server/ap/posthog";
import { sheetsShown, sheetStatus } from "@features/admin/ui/ap/sheets";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";

import { factsFixture } from "./ap-fixtures";

const run = (sessionId: string, startedAt: string, reached: string[]): DropoffRun => ({
  sessionId,
  startedAt: Date.parse(startedAt),
  reached,
  leftAt: null,
  source: "other",
  device: null,
});
const oldOrder = askedQuestions(400, "control").map((q) => q.qId);
const newOrder = askedQuestions(400, "variant").map((q) => q.qId);

const questions = buildSurveyQuestions(
  [
    run("o1", "2026-11-16T10:00:00Z", oldOrder),
    run("n1", "2026-11-18T11:00:00Z", newOrder),
    run("n2", "2026-11-19T12:00:00Z", newOrder.slice(0, 40)),
  ],
  {
    steps: [
      { q_id: "02004", went_back: 0, skipped: 0, median_ms: 9000, timed: 2 },
      { q_id: "03008", went_back: 0, skipped: 0, median_ms: 4000, timed: 2 },
    ],
    exits: [],
    first_asked: {},
    orders: [
      { s: "n1", q: newOrder.slice(0, 6) },
      { s: "n2", q: newOrder.slice(0, 6) },
    ],
  },
  "2026-11-16",
  "2026-11-21",
  "All traffic",
  null
);

const fig = (saw: number, leftOpen: number, medianMs: number, ticked = 0) => ({
  saw,
  settled: saw,
  leftOpen,
  closed: saw - leftOpen,
  medianMs,
  ticked,
});
const seen: SurveySheetsSeen = {
  bySheet: {
    science: fig(87, 1, 4967),
    trustpilot: fig(76, 1, 3499),
    expert: fig(23, 0, 2701),
    halfway: fig(40, 3, 5679),
    desire: fig(36, 0, 3405, 1),
    reportMap: fig(49, 2, 4874),
    // The premium survey upsell: 18 of 120 picked premium and pressed Next.
    upsell: fig(120, 6, 9100, 18),
    missOut: fig(20, 0, 2840, 2),
  },
  all: fig(331, 7, 4129, 3),
};

/** The old order's runs met fewer sheets, and never the expert's. */
const byOrder: SurveySheetsByOrder = {
  test: seen,
  survey: {
    bySheet: { science: fig(41, 0, 5049), halfway: fig(29, 2, 4832), missOut: fig(21, 0, 2088, 3) },
    all: fig(91, 2, 4900, 3),
  },
};

const page = (
  to: string,
  sheetsSeen: Parameters<typeof buildSurveyPage>[0]["sheetsSeen"] = { ok: true, value: byOrder },
  over: Partial<Parameters<typeof buildSurveyPage>[0]> = {}
) =>
  buildSurveyPage({
    facts: factsFixture({ from: "2026-11-16", to }),
    previous: null,
    benchmark: factsFixture(),
    benchmarkKind: "all",
    filters: parseFilters({ period: "custom", from: "2026-11-16", to }, "2026-11-22"),
    today: "2026-11-22",
    now: new Date("2026-11-22T10:00:00Z"),
    questions,
    questionsError: null,
    introClicks: null,
    sheetsOn: ["science", "trustpilot", "expert", "halfway", "desire", "reportMap"],
    sheetsSeen,
    ...over,
  });
const payload = page("2026-11-21");

const view: {
  payload: typeof payload;
  /** What the answers call holds: the hook keeps the last answers while the next load. */
  answers: AnswerSplit | null;
  answersLoading: boolean;
  answersError: string | null;
} = { payload, answers: null, answersLoading: false, answersError: null };
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string) => ({
    data:
      url === "/api/admin/ap/survey"
        ? view.payload
        : url === "/api/admin/ap/survey/answers"
          ? view.answers
          : null,
    loading: url === "/api/admin/ap/survey/answers" ? view.answersLoading : false,
    error: url === "/api/admin/ap/survey/answers" ? view.answersError : null,
    refetch: () => {},
  }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));
// The CSV's tables as the page hands them over, without a download.
const exported = vi.hoisted(() => ({ sections: [] as Array<{ name: string; table: Table }> }));
vi.mock("@features/admin/ui/ap/csv", () => ({
  exportTables: (_file: string, sections: Array<{ name: string; table: Table }>) => {
    exported.sections = sections;
  },
}));

import type { AnswerSplit } from "@features/admin/server/ap/answers";
import ApSurvey, { FUNNEL_SORT, sortFunnel } from "@features/admin/ui/ap/ApSurvey";

Element.prototype.scrollIntoView = vi.fn();
afterEach(() => {
  cleanup();
  exported.sections = [];
  view.payload = payload;
  view.answers = null;
  view.answersLoading = false;
  view.answersError = null;
});

const funnel = () => screen.getByRole("table", { name: "Survey question funnel" });
const funnelRows = () => within(funnel()).getAllByRole("row").slice(1);
const sheetRow = (id: string) => funnelRows().find((r) => r.getAttribute("data-sheet") === id);
const neighbours = (id: string) => {
  const rows = funnelRows();
  const i = rows.findIndex((r) => r.getAttribute("data-sheet") === id);
  return { before: rows[i - 1]!.textContent!, after: rows[i + 1]?.textContent ?? "" };
};
const sheetsTable = () => screen.getByRole("table", { name: "Sheets between the questions" });
const sheetsRow = (name: string) =>
  within(sheetsTable())
    .getAllByRole("row")
    .find((r) => r.textContent!.includes(name))!;
const banner = () => screen.queryByText(/Sheets show only in survey order\./);

describe("the Sheets section (Mark, 17 Nov 2026)", () => {
  it("sits above the core demographics, a row per sheet with its figures", () => {
    render(<ApSurvey />);
    const sheets = document.getElementById("sheets")!;
    const demo = document.getElementById("demographics")!;
    expect(sheets.compareDocumentPosition(demo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(sheetsTable()).getAllByRole("row")).toHaveLength(8);
    const halfway = within(sheetsRow("Halfway · profile filling in")).getAllByRole("cell");
    // Where it sits in the new order (the page opens on it): after 11003, its number in that order.
    expect(halfway[0]!.textContent).toContain(`After #${newOrder.indexOf("11003") + 1}`);
    expect(halfway[0]!.textContent).toContain("11003");
    expect(halfway[1]!.textContent).toBe("40");
    // 3 of 40 left with it open: over 5%, red as a question's drop-out is.
    expect(halfway[2]!.textContent).toBe("7.5%");
    expect(halfway[2]!.className).toContain("text-ap-bad");
    expect(halfway[3]!.textContent).toBe("6 s");
    expect(halfway[4]!.textContent).toBe("—");
    // Sheet 4 is out of the survey since 26 Nov 2026 (#789, Mark's ask of 25 Nov): its figures stay, marked as such.
    expect(sheetsRow("Halfway · profile filling in").textContent).toContain("Taken out on 26 Nov");
    expect(sheetsRow("Science · responsive desire").textContent).not.toContain("Taken out");
    const desire = within(sheetsRow("State of Desire report promo")).getAllByRole("cell");
    expect(desire[4]!.textContent).toBe("2.8%1 click");
    const expert = within(sheetsRow("Expert quote")).getAllByRole("cell");
    expect(expert[0]!.textContent).toContain(`Before #${newOrder.indexOf("01005") + 1}`);
    // Row 7: the opt-in's miss-out sheet, after the last question, with its Yes as conversion.
    const missOut = within(sheetsRow("Opt-in · Sure you want to miss out?")).getAllByRole("cell");
    expect(missOut[0]!.textContent).toContain(`After #${newOrder.length}`);
    expect(missOut[0]!.textContent).toContain("16015");
    expect(missOut[1]!.textContent).toBe("20");
    expect(missOut[3]!.textContent).toBe("3 s");
    expect(missOut[4]!.textContent).toBe("10.0%2 clicks");
  });

  it("shows the four tiles: sheets on, and every sheet's bounce, time and conversion", () => {
    render(<ApSurvey />);
    const sheets = within(document.getElementById("sheets")!);
    const tile = (label: string) => sheets.getAllByText(label)[0]!.closest("div")!.textContent!;
    // Six: the halfway sheet's switch is on here, but it was taken out, so no run meets it.
    expect(tile("Sheets in the survey")).toContain("6");
    expect(tile("Bounce rate")).toContain("2.1%");
    expect(tile("Median time")).toContain("4 s");
    // Both sheets with something to tap: 1 tick of 36 and 2 Yeses of 20.
    expect(tile("Conversion")).toContain("5.4%");
    expect(tile("Conversion")).toContain("3 clicks");
  });

  it("says when the range is before the sheets, and keeps them off the funnel and charts", () => {
    view.payload = page("2026-11-15");
    render(<ApSurvey />);
    expect(screen.getByText(/The first sheet went live on 16 Nov 2026/)).toBeTruthy();
    expect(funnelRows().some((r) => r.hasAttribute("data-sheet"))).toBe(false);
    expect(document.querySelector("[data-sheet]")).toBeNull();
  });

  it("says PostHog couldn't be read, with blanks rather than noughts in the funnel", () => {
    view.payload = page("2026-11-21", {
      ok: false,
      error: "PostHog could not be read just now. Try again in a minute.",
    });
    render(<ApSurvey />);
    expect(
      within(document.getElementById("sheets")!).getByText(/PostHog could not be read/)
    ).toBeTruthy();
    expect(within(sheetRow("halfway")!).getAllByRole("cell")[1]!.textContent).toBe("—");
  });
});

describe("the sheets in the question funnel", () => {
  it("puts each sheet's row between its questions, in survey order", () => {
    render(<ApSurvey />);
    expect(neighbours("science").before).toContain("02004");
    expect(neighbours("trustpilot").before).toContain("03008");
    expect(neighbours("halfway").before).toContain("11003");
    expect(neighbours("desire").before).toContain("16005");
    expect(neighbours("reportMap").before).toContain("16017");
    // The miss-out sheet: after the opt-in, the funnel's last row.
    expect(neighbours("missOut").before).toContain("16015");
    expect(neighbours("missOut").after).toBe("");
    expect(sheetRow("missOut")!.textContent).toContain("Conversion 10.0%");
    // The expert's opens on arriving at 01005: its row comes right before it.
    expect(neighbours("expert").after).toContain("01005");
    const cells = within(sheetRow("halfway")!).getAllByRole("cell");
    expect(cells[1]!.textContent).toBe("40");
    expect(cells[5]!.textContent).toBe("3");
    expect(cells[6]!.textContent).toBe("7.5%");
    expect(within(sheetRow("halfway")!).getByRole("link").getAttribute("href")).toBe("#sheets");
    expect(sheetRow("desire")!.textContent).toContain("Conversion 2.8%");
  });

  it("leaves the expert's out of the old order, which asks its question too early", () => {
    render(<ApSurvey />);
    fireEvent.click(
      within(screen.getByRole("group", { name: "Question order" })).getByRole("button", {
        name: /^Control · Old order/,
      })
    );
    expect(sheetRow("expert")).toBeUndefined();
    expect(neighbours("science").before).toContain("02004");
    // The old order's own runs: its figures, not the new order's.
    expect(within(sheetRow("science")!).getAllByRole("cell")[1]!.textContent).toBe("41");
    expect(within(sheetRow("halfway")!).getAllByRole("cell")[5]!.textContent).toBe("2");
    expect(
      within(sheetsRow("Halfway · profile filling in")).getAllByRole("cell")[1]!.textContent
    ).toBe("29");
    // A sheet nobody in this order met reads 0, not a blank.
    expect(within(sheetRow("desire")!).getAllByRole("cell")[1]!.textContent).toBe("0");
  });

  it("pins the sheets on both charts", () => {
    render(<ApSurvey />);
    const charts = document.getElementById("time-drop")!;
    const pins = [...charts.querySelectorAll("[data-sheet]")].map((p) =>
      p.getAttribute("data-sheet")
    );
    expect(pins).toEqual([
      ...["science", "trustpilot", "expert", "halfway", "desire", "reportMap", "missOut"],
      ...["science", "trustpilot", "expert", "halfway", "desire", "reportMap", "missOut"],
    ]);
    // Mark's board: the section says where the sheets are, and the key names them as between
    // questions (the expert's opens before its question, so not "after").
    expect(charts.textContent).toContain(
      "with the numbered sheets where they sit between questions."
    );
    expect(within(charts).getAllByText("Sheet, between questions")).toHaveLength(2);
  });

  it("says nothing about sheets on the charts for a range before them", () => {
    view.payload = page("2026-11-15");
    render(<ApSurvey />);
    const charts = document.getElementById("time-drop")!;
    expect(charts.textContent).not.toContain("numbered sheets");
    expect(within(charts).queryByText("Sheet, between questions")).toBeNull();
  });
});

describe("the sheets where the figures around them can't follow (review, 21 Nov 2026)", () => {
  it("keeps the sheets out of a funnel narrowed by a filter, and says where they are", () => {
    view.payload = page("2026-11-21", undefined, {
      questions: { ...questions, segment: "Phones" },
    });
    render(<ApSurvey />);
    expect(funnelRows().some((r) => r.hasAttribute("data-sheet"))).toBe(false);
    expect(document.querySelector("#time-drop [data-sheet]")).toBeNull();
    expect(
      screen.getByText(
        /The sheets show between the questions with all traffic only: they are read from PostHog, while the filters narrow the survey runs in our database\./
      )
    ).toBeTruthy();
    // The Sheets section still has them.
    expect(within(sheetsTable()).getAllByRole("row")).toHaveLength(8);
  });

  it("says which order's runs the Sheets section counts, and follows the funnel's pick", () => {
    render(<ApSurvey />);
    const sheets = document.getElementById("sheets")!;
    expect(sheets.textContent).toContain(
      "Runs in the new order (C13), as picked in the Question funnel."
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Question order" })).getByRole("button", {
        name: /Old order/,
      })
    );
    expect(document.getElementById("sheets")!.textContent).toContain(
      "Runs in the old order, as picked in the Question funnel."
    );
  });

  it("says why the Sheets section counts all traffic under a filter (the true reason)", () => {
    view.payload = page("2026-11-21", undefined, {
      filters: parseFilters(
        { period: "custom", from: "2026-11-16", to: "2026-11-21", device: "phone" },
        "2026-11-22"
      ),
    });
    render(<ApSurvey />);
    const sheets = document.getElementById("sheets")!;
    expect(sheets.textContent).toContain(
      "The sheets count all traffic whatever the filters: they are read from PostHog, while the filters narrow the survey runs in our database."
    );
    expect(sheets.textContent).not.toContain("carry no source or device");
  });

  it("says from when a sheet is counted, for a range that starts before the sheets", () => {
    view.payload = page("2026-11-21", undefined, {
      filters: parseFilters(
        { period: "custom", from: "2026-11-01", to: "2026-11-21" },
        "2026-11-22"
      ),
      facts: factsFixture({ from: "2026-11-01", to: "2026-11-21" }),
    });
    render(<ApSurvey />);
    // Each sheet from its own first day: the miss-out sheet 16 Nov, the expert's 18 Nov.
    expect(within(sheetRow("halfway")!).getByText("Counted from 17 Nov 2026")).toBeTruthy();
    expect(within(sheetRow("expert")!).getByText("Counted from 18 Nov 2026")).toBeTruthy();
    expect(within(sheetRow("missOut")!).getByText("Counted from 16 Nov 2026")).toBeTruthy();
  });

  it("without the questions, reads the order the range opens on and places nothing", () => {
    view.payload = page("2026-11-21", undefined, {
      questions: null,
      questionsError: "The questions could not be read.",
    });
    render(<ApSurvey />);
    const halfway = within(sheetsRow("Halfway · profile filling in")).getAllByRole("cell");
    // The new order's figures (the range reaches the test's end), not the old order's.
    expect(halfway[1]!.textContent).toBe("40");
    expect(halfway[0]!.textContent).toBe("—");
    expect(document.getElementById("sheets")!.textContent).not.toContain("it never opens");
    // It names the order, but no "as picked" with no order toggle on the funnel.
    const said = document.getElementById("sheets")!.textContent!;
    expect(said).toContain("Runs in the new order (C13).");
    expect(said).not.toContain("as picked in the Question funnel");
    // The CSV's one Sheets table is the same order's, with nowhere to place a sheet.
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const names = exported.sections.map((s) => s.name).filter((n) => n.startsWith("Sheets"));
    expect(names).toEqual(["Sheets · new order (C13)"]);
    const csvHalfway = exported.sections.find((s) => s.name === names[0])!.table.rows[3]!;
    expect(csvHalfway.values.slice(0, 2)).toEqual([null, 40]);
  });
});

describe("sorting the funnel by two columns (Mark, 17 Nov 2026)", () => {
  it("clicks a column first, another second; the first again goes back to survey order", () => {
    render(<ApSurvey />);
    const head = within(funnelRows()[0]!.parentElement!.firstElementChild as HTMLElement);
    fireEvent.click(head.getByRole("button", { name: "Sort by Drop-out rate" }));
    expect(banner()!.parentElement!.textContent).toContain("Sorted by Drop-out rate.");
    expect(funnelRows().some((r) => r.hasAttribute("data-sheet"))).toBe(false);
    fireEvent.click(head.getByRole("button", { name: "Sort by Median time (all versions)" }));
    expect(banner()!.parentElement!.textContent).toContain(
      "Sorted by Median time, then Drop-out rate."
    );
    expect(
      head.getByRole("button", { name: "Sort by Median time (all versions), now sort 1" })
    ).toBeTruthy();
    expect(head.getByRole("button", { name: "Sort by Drop-out rate, now sort 2" })).toBeTruthy();
    // The slowest question first: 02004's 9 s, then 03008's 4 s.
    expect(funnelRows()[0]!.textContent).toContain("02004");
    expect(funnelRows()[1]!.textContent).toContain("03008");
    fireEvent.click(
      head.getByRole("button", { name: "Sort by Median time (all versions), now sort 1" })
    );
    expect(banner()).toBeNull();
    expect(sheetRow("science")).toBeTruthy();
  });

  it("sorts with the two dropdowns, and Back to survey order resets them", () => {
    render(<ApSurvey />);
    const sortBy = screen.getByRole("combobox", { name: "Sort by" }) as HTMLSelectElement;
    const thenBy = screen.getByRole("combobox", { name: "Then by" }) as HTMLSelectElement;
    expect(thenBy.disabled).toBe(true);
    fireEvent.change(sortBy, { target: { value: "exits" } });
    fireEvent.change(thenBy, { target: { value: "time" } });
    expect(banner()!.parentElement!.textContent).toContain("Sorted by Exits, then Median time.");
    // The first sort is never offered again as the second.
    expect([...thenBy.options].map((o) => o.value)).not.toContain("exits");
    fireEvent.click(screen.getByRole("button", { name: "Back to survey order" }));
    expect(sortBy.value).toBe("order");
    expect(thenBy.value).toBe("none");
    expect(banner()).toBeNull();
  });

  it("orders by the first key, the second on a tie, then survey order; blanks last", () => {
    const step = (n: number, drop: number | null, time: number | null, ofPrev: number | null) => ({
      r: { n } as QuestionRow,
      text: `q${n}`,
      reached: 100 - n,
      ofStart: null,
      ofPrev,
      exits: 0,
      drop,
      time,
    });
    // Median times in ms, as the funnel carries them.
    const steps = [
      step(1, 0, 3000, 1),
      step(2, 0.1, 1000, 0.9),
      step(3, 0, 9000, 0.95),
      step(4, null, 5000, null),
      step(5, 0, 9000, 1),
    ];
    const order = (s: typeof steps) => s.map((x) => x.r.n);
    expect(order(sortFunnel(steps, null, null))).toEqual([1, 2, 3, 4, 5]);
    expect(order(sortFunnel(steps, "drop", "time"))).toEqual([2, 3, 5, 1, 4]);
    expect(order(sortFunnel(steps, "drop", null))).toEqual([2, 1, 3, 5, 4]);
    // % of prev.: lowest first.
    expect(order(sortFunnel(steps, "ofPrev", null))).toEqual([2, 3, 1, 5, 4]);
    expect(FUNNEL_SORT.ofPrev.option).toBe("% of prev., lowest first");
  });

  it("never ties a rate that reads differently: <0.1% sits above 0.0%, >99.9% below 100.0%", () => {
    const step = (n: number, drop: number, ofPrev: number, time: number) => ({
      r: { n } as QuestionRow,
      text: `q${n}`,
      reached: 100,
      ofStart: null,
      ofPrev,
      exits: 0,
      drop,
      time,
    });
    const order = (s: ReturnType<typeof step>[]) => s.map((x) => x.r.n);
    // 1 exit of 2,500 reads "<0.1%": above a true "0.0%" whatever the second key says.
    const drops = [step(1, 0, 1, 30000), step(2, 1 / 2500, 1, 1000)];
    expect(order(sortFunnel(drops, "drop", "time"))).toEqual([2, 1]);
    // % of prev., lowest first: ">99.9%" comes before "100.0%".
    const prev = [step(1, 0, 1, 0), step(2, 0, 2499 / 2500, 0)];
    expect(order(sortFunnel(prev, "ofPrev", null))).toEqual([2, 1]);
  });

  it("treats rows that read the same as tied, so the second key decides (review, 22 Nov 2026)", () => {
    const step = (n: number, drop: number, time: number) => ({
      r: { n } as QuestionRow,
      text: `q${n}`,
      reached: 100,
      ofStart: null,
      ofPrev: null,
      exits: 0,
      drop,
      time,
    });
    // 4/77 and 3/58 both read "5.2%"; 2.4 s and 2.6 s read "2 s" and "3 s".
    const steps = [step(1, 4 / 77, 2000), step(2, 3 / 58, 30000), step(3, 0.06, 1000)];
    const order = (s: typeof steps) => s.map((x) => x.r.n);
    expect(order(sortFunnel(steps, "drop", "time"))).toEqual([3, 2, 1]);
    // A tenth of a percent apart is not a tie.
    const apart = [step(1, 0.053, 2000), step(2, 0.052, 30000)];
    expect(order(sortFunnel(apart, "drop", "time"))).toEqual([1, 2]);
    // Times to the second: 2.4 s and 2.6 s differ as shown (2 s, 3 s).
    expect(order(sortFunnel([step(1, 0, 2400), step(2, 0, 2600)], "time", null))).toEqual([2, 1]);
  });
});

describe("the Question dropdown in Question detail (Mark, 16–17 Nov 2026)", () => {
  it("lists the questions by chapter and opens the one picked", () => {
    render(<ApSurvey />);
    const pick = screen.getByRole("combobox", { name: "Question" }) as HTMLSelectElement;
    const groups = [...pick.querySelectorAll("optgroup")].map((g) => g.label);
    expect(groups[0]).toBe("Name");
    expect(groups).toContain("Desire & arousal");
    pick.focus();
    fireEvent.change(pick, { target: { value: "03008" } });
    const detail = document.getElementById("question-detail")!;
    expect(detail.textContent).toContain("Survey · Question detail · 03008");
    // The same control, still focused: arrowing through the list keeps the keyboard on it.
    const now = screen.getByRole("combobox", { name: "Question" }) as HTMLSelectElement;
    expect(now).toBe(pick);
    expect(document.activeElement).toBe(pick);
    expect(now.value).toBe("03008");
  });

  it("never shows the last question's answers under a newly picked one while its own load", () => {
    view.answers = {
      qid: "01002",
      question: "Right now, I feel satisfied with my sex life.",
      type: "scale",
      multiple: false,
      segments: [{ name: "All submissions", n: 12 }],
      hidden: [],
      answers: [{ label: "7 · Completely true", shares: [0.5] }],
      gap: null,
      respondents: 12,
      finished: 12,
    };
    render(<ApSurvey />);
    const pick = screen.getByRole("combobox", { name: "Question" }) as HTMLSelectElement;
    fireEvent.change(pick, { target: { value: "01002" } });
    expect(document.getElementById("question-detail")!.textContent).toContain(
      "7 · Completely true"
    );
    // The next question is picked; the hook still holds 01002's answers while 03008's load.
    view.answersLoading = true;
    fireEvent.change(pick, { target: { value: "03008" } });
    const detail = document.getElementById("question-detail")!;
    expect(detail.textContent).not.toContain("7 · Completely true");
    expect(detail.textContent).toContain("Loading the answers…");
  });

  it("never shows the last question's load error while the next question's answers load", () => {
    view.answersError = "timed out";
    render(<ApSurvey />);
    const pick = screen.getByRole("combobox", { name: "Question" }) as HTMLSelectElement;
    expect(document.getElementById("question-detail")!.textContent).toContain(
      "Could not load the answers: timed out"
    );
    view.answersLoading = true;
    fireEvent.change(pick, { target: { value: "03008" } });
    const detail = document.getElementById("question-detail")!.textContent!;
    expect(detail).not.toContain("Could not load the answers");
    expect(detail).toContain("Loading the answers…");
  });

  it("starts a newly picked question unsplit", () => {
    render(<ApSurvey />);
    const split = screen.getByRole("combobox", { name: /Compare answers by/ }) as HTMLSelectElement;
    fireEvent.change(split, { target: { value: "device" } });
    expect(split.value).toBe("device");
    fireEvent.change(screen.getByRole("combobox", { name: "Question" }), {
      target: { value: "03008" },
    });
    expect(
      (screen.getByRole("combobox", { name: /Compare answers by/ }) as HTMLSelectElement).value
    ).toBe("none");
  });
});

describe("the CSV (every table on the page is in it)", () => {
  const exportCsv = () => {
    render(<ApSurvey />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  };
  const csvTable = (name: string) => exported.sections.find((s) => s.name === name)?.table;

  it("carries the Sheets table for each order, with the section's figures", () => {
    exportCsv();
    const fresh = csvTable("Sheets · new order (C13)")!;
    expect(fresh.columns.map((c) => c.label)).toEqual([
      "Sheet",
      "Where it sits",
      "Saw it",
      "Bounce rate",
      "Median time",
      "Conversion",
      "Clicks",
    ]);
    expect(fresh.rows.map((r) => r.label)).toEqual([
      "1 · Science · responsive desire",
      "2 · Trustpilot testimonial",
      "3 · Expert quote",
      "4 · Halfway · profile filling in (taken out on 26 Nov 2026)",
      "5 · State of Desire report promo",
      "6 · How to read your report",
      // Still 8: the numbers are fixed, so a range before the upsell (7) leaves a gap.
      "8 · Opt-in · Sure you want to miss out?",
      "All sheets",
    ]);
    expect(fresh.rows[3]!.values).toEqual([
      `After #${newOrder.indexOf("11003") + 1} · 11003`,
      40,
      3 / 40,
      5679,
      null,
      null,
    ]);
    // Only the State of Desire sheet has something to tap: its conversion and clicks.
    expect(fresh.rows[4]!.values.slice(4)).toEqual([1 / 36, 1]);
    expect(fresh.rows[6]!.values).toEqual([
      `After #${newOrder.length} · 16015`,
      20,
      0,
      2840,
      2 / 20,
      2,
    ]);
    // The tiles: every sheet together.
    expect(fresh.rows[7]).toEqual({
      label: "All sheets",
      // The Conversion tile too: 1 tick of 36 and 2 Yeses of 20.
      values: [null, 331, 7 / 331, 4129, 3 / 56, 3],
    });
    expect(fresh.rows[2]!.values[0]).toBe(`Before #${newOrder.indexOf("01005") + 1} · 01005`);

    const old = csvTable("Sheets · old order")!;
    expect(old.rows[6]!.values.slice(1)).toEqual([21, 0, 2088, 3 / 21, 3]);
    // The old order asks 01005 too early for the expert's sheet, and its runs never met it.
    expect(old.rows[2]!.values).toEqual(["Not in this order", 0, null, null, null, null]);
    expect(old.rows[3]!.values.slice(0, 4)).toEqual([
      `After #${oldOrder.indexOf("11003") + 1} · 11003`,
      29,
      2 / 29,
      4832,
    ]);
  });

  it("leaves the sheets out when there are none to give", () => {
    const exportedTables = () => exported.sections.map((s) => s.name);
    view.payload = page("2026-11-15");
    exportCsv();
    expect(exportedTables()).toContain("Intro wizard");
    expect(exportedTables().some((n) => n.startsWith("Sheets"))).toBe(false);
    cleanup();
    exported.sections = [];
    view.payload = page("2026-11-21", { ok: false, error: "PostHog could not be read." });
    exportCsv();
    expect(exportedTables()).toContain("Intro wizard");
    expect(exportedTables().some((n) => n.startsWith("Sheets"))).toBe(false);
  });

  it("marks a sheet whose switch is off now, as the section does", () => {
    view.payload = page("2026-11-21", undefined, {
      sheetsOn: ["science", "trustpilot", "expert", "halfway", "reportMap"],
    });
    exportCsv();
    const labels = csvTable("Sheets · new order (C13)")!.rows.map((r) => r.label);
    expect(labels[4]).toBe("5 · State of Desire report promo (switched off now)");
    expect(labels[0]).toBe("1 · Science · responsive desire");
  });
});

describe("the sheets that open for nobody now (Eman's audit, 12 Dec 2026)", () => {
  // As on production once the report map is "How to read your report" (#973): it opens for every
  // reader who chooses a price, which is every reader since 9 Dec 2026.
  const on = ["science", "trustpilot", "expert", "desire", "reportMap", "missOut"] as const;
  const range = (from: string, to: string, sheetsOn: readonly string[] | null = on) =>
    ({ range: { from, to }, sheets: { on: sheetsOn } }) as unknown as Parameters<
      typeof sheetsShown
    >[0];

  it("draws each only in a range that reaches its days", () => {
    const shownIn = (r: Parameters<typeof sheetsShown>[0]) => AP_SHEET_IDS.filter(sheetsShown(r));
    // The week the halfway sheet was taken out in: every sheet but the upsell, which came later,
    // and the micro-rewards, whose switch never went on here.
    expect(shownIn(range("2026-11-20", "2026-11-26"))).toEqual(
      AP_SHEET_IDS.filter((id) => id !== "upsell" && !id.startsWith("microReward"))
    );
    // After the halfway sheet's last day: every sheet but it.
    expect(shownIn(range("2026-12-05", "2026-12-11"))).not.toContain("halfway");
    expect(shownIn(range("2026-12-05", "2026-12-11"))).toContain("reportMap");
    expect(shownIn(range("2026-12-12", "2026-12-12"))).toEqual([
      "science",
      "trustpilot",
      "expert",
      "desire",
      "reportMap",
      "missOut",
    ]);
    // The report map's pause (from 9 Dec 2026 until its redesign) was no last day: switched off,
    // it shows in any range, as every switched-off sheet does.
    const off = on.filter((id) => id !== "reportMap");
    expect(shownIn(range("2026-12-12", "2026-12-12", off))).toContain("reportMap");
    // A range before a sheet's first day has none of it.
    expect(shownIn(range("2026-11-01", "2026-11-16"))).toEqual(["missOut"]);
    // The premium survey upsell from its first day (switched on 17 Dec 2026), never before it.
    expect(shownIn(range("2026-12-16", "2026-12-16"))).not.toContain("upsell");
    expect(shownIn(range("2026-12-17", "2026-12-17"))).toContain("upsell");
  });

  it("says why one doesn't open now: taken out, or switched off", () => {
    expect(sheetStatus("halfway", [...on])).toBe("Taken out on 26 Nov 2026");
    // The report map opens again: no line. Switched off, it says so, not "Shown to nobody since".
    expect(sheetStatus("reportMap", [...on])).toBeNull();
    expect(sheetStatus("reportMap", ["science"])).toBe("Switched off now");
    expect(sheetStatus("desire", ["science"])).toBe("Switched off now");
    expect(sheetStatus("science", [...on])).toBeNull();
    // Unreadable switches: only what is known for sure.
    expect(sheetStatus("reportMap", null)).toBeNull();
    expect(sheetStatus("desire", null)).toBeNull();
  });

  it("keeps a sheet a range doesn't reach off the funnel, the charts and the Sheets table", () => {
    const december = buildSurveyPage({
      facts: factsFixture({ from: "2026-12-05", to: "2026-12-11" }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      // A week the report map still opened in (to 9 Dec), well after the halfway sheet's last day.
      filters: parseFilters(
        { period: "custom", from: "2026-12-05", to: "2026-12-11" },
        "2026-12-12"
      ),
      today: "2026-12-12",
      now: new Date("2026-12-12T10:00:00Z"),
      questions,
      questionsError: null,
      introClicks: null,
      // As production's switches read once #973 is live: the report map's needs Choose your price's.
      sheetsOn: ["science", "trustpilot", "expert", "desire", "reportMap"],
      sheetsSeen: { ok: true, value: byOrder },
    });
    view.payload = december;
    render(<ApSurvey />);
    expect(sheetRow("halfway")).toBeUndefined();
    expect(sheetRow("reportMap")).toBeTruthy();
    const names = within(sheetsTable())
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.textContent!);
    expect(names.some((t) => t.includes("Halfway"))).toBe(false);
    // It opens again: no line under it.
    const map = names.find((t) => t.includes("How to read your report"));
    expect(map).toBeTruthy();
    expect(map).not.toContain("Shown to nobody");
    expect(map).not.toMatch(/switched off/i);
    expect(document.querySelector('#time-drop [data-sheet="halfway"]')).toBeNull();
  });
});

describe("the premium survey upsell, sheet 7, from its first day (17 Dec 2026)", () => {
  // A week after it went live: the halfway sheet is long gone, the report map opens for readers
  // who choose their price, and the upsell's switch is on.
  const afterGoLive = () =>
    buildSurveyPage({
      facts: factsFixture({ from: "2026-12-17", to: "2026-12-22" }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      filters: parseFilters(
        { period: "custom", from: "2026-12-17", to: "2026-12-22" },
        "2026-12-23"
      ),
      today: "2026-12-23",
      now: new Date("2026-12-23T10:00:00Z"),
      questions,
      questionsError: null,
      introClicks: null,
      sheetsOn: ["science", "trustpilot", "expert", "desire", "reportMap", "upsell"],
      sheetsSeen: { ok: true, value: byOrder },
    });

  it("draws its row after question 31, with its click-through as conversion", () => {
    view.payload = afterGoLive();
    render(<ApSurvey />);
    const upsell = within(sheetsRow("Premium survey upsell")).getAllByRole("cell");
    expect(upsell[0]!.textContent).toContain("After #31");
    expect(upsell[0]!.textContent).toContain("11001");
    expect(upsell[1]!.textContent).toBe("120");
    // 6 of 120 left the survey with it open.
    expect(upsell[2]!.textContent).toBe("5.0%");
    // 18 of 120 picked premium and pressed Next.
    expect(upsell[4]!.textContent).toBe("15.0%18 clicks");
  });

  it("sits between question 31 and the next in the funnel, and on both charts", () => {
    view.payload = afterGoLive();
    render(<ApSurvey />);
    expect(neighbours("upsell").before).toContain("11001");
    expect(neighbours("upsell").after).toContain("11002");
    expect(sheetRow("upsell")!.textContent).toContain("Conversion 15.0%");
    const pins = [...document.querySelectorAll("#time-drop [data-sheet]")].map((p) =>
      p.getAttribute("data-sheet")
    );
    const inOrder = ["science", "trustpilot", "expert", "upsell", "desire", "reportMap", "missOut"];
    expect(pins).toEqual([...inOrder, ...inOrder]);
  });

  it("counts among the sheets on, and keeps its picks out of the Conversion tile", () => {
    view.payload = afterGoLive();
    render(<ApSurvey />);
    const sheets = within(document.getElementById("sheets")!);
    const tile = (label: string) => sheets.getAllByText(label)[0]!.closest("div")!.textContent!;
    // Six switches on, the upsell's among them, and the miss-out sheet, which has none.
    expect(tile("Sheets in the survey")).toContain("7");
    // Still the State of Desire tick and the miss-out sheet's Yeses: 3 of 56.
    expect(tile("Conversion")).toContain("5.4%");
    expect(tile("Conversion")).toContain("3 clicks");
  });

  it("is in the CSV, in each order", () => {
    view.payload = afterGoLive();
    render(<ApSurvey />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const upsellRow = (table: string) =>
      exported.sections
        .find((s) => s.name === table)!
        .table.rows.find((r) => r.label === "7 · Premium survey upsell")!;
    expect(upsellRow("Sheets · new order (C13)").values).toEqual([
      "After #31 · 11001",
      120,
      6 / 120,
      9100,
      18 / 120,
      18,
    ]);
    // The old order asks 11001 one question earlier; its runs here never met the upsell.
    expect(upsellRow("Sheets · old order").values).toEqual([
      `After #${oldOrder.indexOf("11001") + 1} · 11001`,
      0,
      null,
      null,
      null,
      0,
    ]);
  });
});
