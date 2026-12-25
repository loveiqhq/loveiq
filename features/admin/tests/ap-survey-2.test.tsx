// @vitest-environment jsdom
/**
 * Survey 2.0 (Mark's survey review, everyone's survey since its test ended) in AP-Analytics: a
 * third question order with its own funnel. Its runs are told by their first questions, as C13's
 * were: 2.0 opens on 10003 and asks the name on its last screen, so no classic run fits it.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Table } from "@features/admin/server/ap/common";
import { addDays } from "@features/admin/server/ap/days";
import { parseFilters, rangeLabel } from "@features/admin/server/ap/filters";
import { buildSurveyQuestions, runOrder } from "@features/admin/server/ap/survey";
import { buildSurveyPage } from "@features/admin/server/ap/survey-page";
import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { fields } from "@features/admin/ui/ap/fields/survey";
import { chapterBand } from "@features/admin/ui/ap/SurveyTimeDrop";
import { DETAILS_ANSWER_QIDS } from "@features/survey/survey2/order";
import { QUESTION_ORDER_TEST_END, SURVEY_2_TEST_END } from "@shared/experiments/questionOrderArm";
import { reportingDay } from "@shared/time/reporting-day";

import { factsFixture } from "./ap-fixtures";

const ids = (arm: "control" | "variant" | "survey2") => askedQuestions(400, arm).map((q) => q.qId);
const orders = { control: ids("control"), variant: ids("variant"), survey2: ids("survey2") };
/** The Survey 2.0 test's last day, and how it is headed. */
const LAST_DAY = reportingDay(new Date(SURVEY_2_TEST_END));
const ENDED = `#14 · Ended ${rangeLabel(LAST_DAY, LAST_DAY)}: Survey 2.0 won`;
// After the Survey 2.0 switch-on (28 Nov 2026, 17:01:45 UTC); BEFORE_SWITCH a new-order run before it.
const AFTER = "2026-11-28T18:00:00Z";
const BEFORE_SWITCH = "2026-11-24T10:00:00Z";

const run = (sessionId: string, reached: string[], startedAt = AFTER): DropoffRun => ({
  sessionId,
  startedAt: Date.parse(startedAt),
  reached,
  leftAt: null,
  source: "other",
  device: null,
});

describe("a run's order, with Survey 2.0", () => {
  it("puts a run whose first questions follow 2.0's screens on Survey 2.0", () => {
    const first = new Map([
      ["s2", orders.survey2.slice(0, 6)],
      ["s2-left-early", ["10003"]],
      // Landing version C (#783) answers 10003 on the landing page: the run opens on 11003.
      ["s2-landing-c", orders.survey2.slice(1, 4)],
      ["v", ["00001", "01002", "03011", "10005"]],
      ["c", ["00001", "01002", "01005", "01006"]],
    ]);
    const after = Date.parse(AFTER);
    expect(orders.survey2.slice(0, 2)).toEqual(["10003", "11003"]);
    expect(runOrder("s2", first, orders, after)).toBe("survey2");
    expect(runOrder("s2-left-early", first, orders, after)).toBe("survey2");
    expect(runOrder("s2-landing-c", first, orders, after)).toBe("survey2");
    // Classic runs open on the name question, which 2.0 asks on its details page: never 2.0.
    expect(runOrder("v", first, orders, after)).toBe("variant");
    expect(runOrder("c", first, orders, after)).toBe("control");
    expect(runOrder("none", first, orders, Date.parse(QUESTION_ORDER_TEST_END))).toBe("variant");
  });
});

describe("Survey 2.0's own funnel", () => {
  const s2 = orders.survey2;
  const q = buildSurveyQuestions(
    [run("s1", s2.slice(0, 6)), run("s2", s2.slice(0, 3)), run("v1", orders.variant.slice(0, 6))],
    {
      steps: [],
      exits: [],
      orders: [
        { s: "s1", q: s2.slice(0, 6) },
        { s: "s2", q: s2.slice(0, 3) },
        { s: "v1", q: orders.variant.slice(0, 6) },
      ],
    },
    "2026-11-23",
    "2026-11-29",
    "All traffic",
    null
  );

  it("counts 2.0's runs along its 61 screens, apart from the classic runs", () => {
    expect(q.survey2).not.toBeNull();
    expect(q.survey2!.people).toBe(2);
    expect(q.survey2!.rows.map((r) => r.id)).toEqual(s2);
    expect(q.survey2!.rows).toHaveLength(61);
    expect(q.survey2!.rows.slice(0, 6).map((r) => r.reached)).toEqual([2, 2, 2, 1, 1, 1]);
    expect(q.test!.people).toBe(1);
  });

  it("names 2.0's own screens, and reads its questions in Mark's words", () => {
    const row = (id: string) => q.survey2!.rows.find((r) => r.id === id)!;
    expect(row("00010")).toMatchObject({
      text: "Last step to your report to become a more intelligent lover",
      chapter: "Your details",
      n: 61,
    });
    expect(row("16016a").text).toBe(
      "Beyond sex, which areas would you most like to understand about yourself?"
    );
    expect(row("02002").text).toBe("I usually need touch or closeness before I feel desire.");
    // The classic funnel keeps today's words.
    expect(q.test!.rows.find((r) => r.id === "02002")!.text).not.toBe(row("02002").text);
  });

  it("has no Survey 2.0 funnel while the range has no 2.0 runs", () => {
    const classic = buildSurveyQuestions(
      [run("v1", orders.variant.slice(0, 6))],
      { steps: [], exits: [], orders: [{ s: "v1", q: orders.variant.slice(0, 6) }] },
      "2026-11-23",
      "2026-11-29",
      "All traffic",
      null
    );
    expect(classic.survey2).toBeNull();
  });
});

describe("the charts' chapter groups", () => {
  it("groups 2.0's details page as the reader's details and its closing questions as feedback", () => {
    expect(chapterBand("00010")).toBe("Your details");
    expect(["17001", "17002", "17003"].map(chapterBand)).toEqual([
      "Feedback",
      "Feedback",
      "Feedback",
    ]);
    expect(chapterBand("16016a")).toBe(chapterBand("16016"));
  });
});

describe("the documented queries", () => {
  const sql = fields["survey.funnel"]!.query!.text;
  const literal = (arm: string) =>
    [
      ...(new RegExp(`\\('${arm}', ARRAY\\[([^\\]]+)\\]\\)`).exec(sql)?.[1] ?? "").matchAll(
        /'([^']+)'/g
      ),
    ].map((m) => m[1]);

  it("hold every order the survey asks, exactly as the code asks it", () => {
    expect(literal("control")).toEqual(orders.control);
    expect(literal("variant")).toEqual(orders.variant);
    expect(literal("survey2")).toEqual(orders.survey2);
  });

  it("tell a 2.0 run by the same rule as the page", () => {
    expect(sql).toMatch(/LEFT JOIN fit s ON s\.session_id = r\.session_id AND s\.arm = 'survey2'/);
    expect(sql).toMatch(/THEN 'survey2'/);
    // The sheets' card as fetchSurveySheets: 2.0 opens on 10003, or 11003 after the landing card.
    expect(fields["survey.sheets"]!.query!.text).toContain(
      "properties.question_id IN ('10003', '11003')) AS at_s2"
    );
  });

  it("open on the order the page opens on", () => {
    expect(sql).toContain(
      `(CASE WHEN :to::date >= DATE '${LAST_DAY}' THEN 'survey2' WHEN :to::date >= DATE '2026-11-21' THEN 'variant' ELSE 'control' END)`
    );
  });

  it("say both tests ended, and that there are three orders and versions", () => {
    const words = Object.values(fields)
      .flatMap((f) => [f.what, f.caveat ?? "", f.formula.num, f.formula.den ?? ""])
      .join(" ");
    expect(words).not.toMatch(/both question orders|Since 6 Oct 2026 half of the new runs are/);
    expect(words).not.toMatch(/while its (switch is on|test \(#14\) runs)|today's survey/i);
    expect(fields["survey.order"]!.what).toContain(`ended on ${rangeLabel(LAST_DAY, LAST_DAY)}`);
    // Nor any other page's: the opt-ins' call was asked by half of the surveys only during the test.
    for (const [key, f] of Object.entries(FIELDS))
      expect(`${f.what} ${f.caveat ?? ""}`, key).not.toContain("while its test (#14) runs");
    expect(fields["survey.funnel"]!.caveat).toContain(
      "From 6 Oct to 21 Nov 2026 half of the new runs were asked"
    );
    expect(fields["survey.firstStep"]!.what).toContain("10003 in Survey 2.0");
    expect(fields["survey.lastStep"]!.caveat).toContain(
      "in Survey 2.0 it is the details page (00010)"
    );
  });
});

// The page over days inside the Survey 2.0 test: the classic order it opens on, and Survey 2.0's
// funnel one pill away.
const pageQuestions = buildSurveyQuestions(
  [
    run("s1", orders.survey2.slice(0, 6)),
    run("s2", orders.survey2.slice(0, 3)),
    run("v1", orders.variant.slice(0, 6)),
    run("v0", orders.variant.slice(0, 6), BEFORE_SWITCH),
  ],
  {
    steps: [],
    exits: [],
    orders: [
      { s: "s1", q: orders.survey2.slice(0, 6) },
      { s: "s2", q: orders.survey2.slice(0, 3) },
      { s: "v1", q: orders.variant.slice(0, 6) },
      { s: "v0", q: orders.variant.slice(0, 6) },
    ],
  },
  "2026-11-23",
  "2026-11-29",
  "All traffic",
  null
);
const payload = buildSurveyPage({
  facts: factsFixture({ from: "2026-11-23", to: "2026-11-29" }),
  previous: null,
  benchmark: factsFixture(),
  benchmarkKind: "all",
  filters: parseFilters({ period: "custom", from: "2026-11-23", to: "2026-11-29" }, "2026-11-30"),
  today: "2026-11-30",
  now: new Date("2026-11-30T10:00:00Z"),
  questions: pageQuestions,
  questionsError: null,
  introClicks: null,
  // The Survey 2.0 test's own reads, from its switch-on's day (here the same runs).
  survey2: {
    questions: pageQuestions,
    facts: factsFixture({ from: "2026-11-28", to: "2026-11-29" }),
    rows: [],
    expert: new Map(),
  },
});

const view = { payload };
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
  view.payload = payload;
});

const funnelOrder = () => within(screen.getByRole("group", { name: "Question order" }));
const funnelRows = () =>
  within(screen.getByRole("table", { name: "Survey question funnel" }))
    .getAllByRole("row")
    .slice(1);

describe("the Survey page with Survey 2.0 runs", () => {
  it("opens on the classic order and shows Survey 2.0's funnel on its pill", () => {
    render(<ApSurvey />);
    const classic = funnelOrder().getByRole("button", { name: "New order · 2 runs" });
    const s2 = funnelOrder().getByRole("button", { name: "Variant · Survey 2.0 · 2 runs" });
    expect(classic).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(s2);
    expect(s2).toHaveAttribute("aria-pressed", "true");
    expect(funnelRows()[0]!.textContent).toContain("10003");
    expect(funnelRows()[1]!.textContent).toContain("11003");
    // The charts above follow the same pick.
    expect(
      within(screen.getByRole("group", { name: "Question order for these charts" })).getByRole(
        "button",
        { name: "Variant · Survey 2.0 · 2 runs" }
      )
    ).toHaveAttribute("aria-pressed", "true");
  });

  // Mark, sync of 25 Nov 2026: a new test stacked on the old one, its Control that test's Variant;
  // the Survey 2.0 test counts from its switch-on, so its Control is the new order's runs since.
  // A range after the question order test ended had nobody in it: no Control or Variant there,
  // and no pill for the old order, which no run of the range was asked.
  it("stacks the two tests: the second's Control is the new order's runs from its switch-on", () => {
    render(<ApSurvey />);
    const order = funnelOrder();
    const c13 = within(order.getByRole("group", { name: "Question order test" }));
    const s2Test = within(order.getByRole("group", { name: "Survey 2.0 test" }));
    expect(c13.getAllByRole("button").map((b) => b.textContent)).toEqual(["New order · 2 runs"]);
    expect(s2Test.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Control · New order · 1 runs",
      "Variant · Survey 2.0 · 2 runs",
    ]);
    const text = screen.getByRole("group", { name: "Question order" }).textContent;
    expect(text).toContain("Question order test · #4 · Ended 21 Nov 2026: the new order won");
    expect(text).toContain(`Survey 2.0 test · ${ENDED}`);
    // Two funnels now: the test's Control leaves out the run begun before the switch-on.
    fireEvent.click(s2Test.getByRole("button", { name: "Variant · Survey 2.0 · 2 runs" }));
    const control = s2Test.getByRole("button", { name: "Control · New order · 1 runs" });
    fireEvent.click(control);
    expect(control).toHaveAttribute("aria-pressed", "true");
    expect(c13.getByRole("button", { name: "New order · 2 runs" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(funnelRows()[0]!.textContent).not.toContain("10003");
    // The test's row leads to its readout.
    expect(order.getByRole("link", { name: "See its readout" })).toHaveAttribute(
      "href",
      "#survey2-test"
    );
  });

  it("reads the Survey 2.0 test in its own section, each half against the other", () => {
    render(<ApSurvey />);
    const card = within(screen.getByRole("region", { name: "Survey 2.0 test" }));
    expect(card.getByText(`${ENDED} · counted to 29 Nov 2026`)).toBeInTheDocument();
    const rows = within(card.getByRole("table", { name: "Survey 2.0 test" })).getAllByRole("row");
    expect(rows.slice(1).map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
      "Control · classic survey",
      "Variant · Survey 2.0",
    ]);
  });

  it("puts the ended test under the questions and the sheets, never ahead of them", () => {
    render(<ApSurvey />);
    const readout = document.getElementById("survey2-test")!;
    for (const id of ["time-drop", "funnel", "sheets"])
      expect(
        document.getElementById(id)!.compareDocumentPosition(readout) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        id
      ).toBeTruthy();
    expect(
      readout.compareDocumentPosition(document.getElementById("demographics")!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("says each question's time, went back and skipped are every version's together", () => {
    render(<ApSurvey />);
    const head = within(screen.getByRole("table", { name: "Survey question funnel" })).getAllByRole(
      "row"
    )[0]!;
    expect(
      within(head).getByRole("button", { name: "Sort by Median time (all versions)" })
    ).toBeTruthy();
    expect(
      screen.getByText(/^Every order and version together, whichever is picked/)
    ).toBeInTheDocument();
    const detail = within(document.getElementById("question-detail")!);
    expect(detail.getByText(/went back from it · all versions$/)).toBeInTheDocument();
    expect(detail.getByText(/passed without an answer · all versions$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const s2 = exported.sections.find((s) => s.name === "Questions · Survey 2.0")!;
    expect(s2.table.columns.map((c) => c.label)).toEqual(
      expect.arrayContaining(["Median time (all versions)", "Went back (all versions)"])
    );
  });

  it("reads each version's own time, went back and skipped once the reader gives them", () => {
    // 20261214220000: Survey 2.0 and its test's Control read their own steps, not every version's.
    const step = (v: string, q_id: string, median_ms: number, skipped: number) => ({
      v,
      q_id,
      went_back: 1,
      skipped,
      median_ms,
      timed: 4,
    });
    const versioned = buildSurveyQuestions(
      [
        run("s1", orders.survey2.slice(0, 6)),
        run("s2", orders.survey2.slice(0, 3)),
        run("v1", orders.variant.slice(0, 6)),
        run("v0", orders.variant.slice(0, 6), BEFORE_SWITCH),
      ],
      {
        steps: [{ q_id: "10003", went_back: 3, skipped: 2, median_ms: 8000, timed: 12 }],
        exits: [],
        orders: [
          { s: "s1", q: orders.survey2.slice(0, 6) },
          { s: "s2", q: orders.survey2.slice(0, 3) },
          { s: "v1", q: orders.variant.slice(0, 6) },
          { s: "v0", q: orders.variant.slice(0, 6) },
        ],
        versions: [
          step("survey2", "10003", 12000, 2),
          step("classic", "10003", 6000, 0),
          step("control2", "10003", 9000, 0),
        ],
      },
      "2026-11-23",
      "2026-11-29",
      "All traffic",
      null
    );
    const at = (rows: Array<{ id: string; medianMs: number | null }>) =>
      rows.find((r) => r.id === "10003")!.medianMs;
    expect(at(versioned.survey2!.rows)).toBe(12000);
    expect(at(versioned.survey2Control!.rows)).toBe(9000);
    expect(at(versioned.test!.rows)).toBe(6000);
    expect(versioned.pooled).toBeNull();

    view.payload = { ...payload, questions: versioned };
    render(<ApSurvey />);
    const head = () =>
      within(screen.getByRole("table", { name: "Survey question funnel" })).getAllByRole("row")[0]!;
    expect(within(head()).getByRole("button", { name: "Sort by Median time" })).toBeTruthy();
    fireEvent.click(funnelOrder().getByRole("button", { name: "Variant · Survey 2.0 · 2 runs" }));
    const detail = within(document.getElementById("question-detail")!);
    fireEvent.change(detail.getByLabelText("Question"), { target: { value: "10003" } });
    expect(detail.getByText("12 s")).toBeInTheDocument();
    // Skipped is a share of the runs of its own version it was put to: 2 of Survey 2.0's 2.
    expect(detail.getByText(/^2 passed without an answer$/)).toBeInTheDocument();
    expect(detail.getByText("100.0%")).toBeInTheDocument();
    fireEvent.click(funnelOrder().getByRole("button", { name: "Control · New order · 1 runs" }));
    expect(detail.getByText("9 s")).toBeInTheDocument();
    expect(screen.queryByText(/all versions/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    for (const name of ["Questions · Survey 2.0", "Questions · New order (Survey 2.0 test)"])
      expect(
        exported.sections.find((s) => s.name === name)!.table.columns.map((c) => c.label)
      ).toEqual(expect.arrayContaining(["Median time", "Went back"]));
  });

  it("falls back to the range's own orders when a pill picked before is gone", () => {
    // A week the question order test reached: the old order has its pill there.
    const c = orders.control.slice(0, 6);
    const v = orders.variant.slice(0, 6);
    const during = "2026-11-17T10:00:00Z";
    view.payload = buildSurveyPage({
      facts: factsFixture({ from: "2026-11-16", to: "2026-11-22" }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      filters: parseFilters(
        { period: "custom", from: "2026-11-16", to: "2026-11-22" },
        "2026-11-23"
      ),
      today: "2026-11-23",
      now: new Date("2026-11-23T10:00:00Z"),
      questions: buildSurveyQuestions(
        [run("c1", c, during), run("v1", v, during)],
        {
          steps: [],
          exits: [],
          orders: [
            { s: "c1", q: c },
            { s: "v1", q: v },
          ],
        },
        "2026-11-16",
        "2026-11-22",
        "All traffic",
        null
      ),
      questionsError: null,
      introClicks: null,
    });
    const { rerender } = render(<ApSurvey />);
    const old = funnelOrder().getByRole("button", { name: "Control · Old order · 1 runs" });
    fireEvent.click(old);
    expect(old).toHaveAttribute("aria-pressed", "true");
    // The week after Survey 2.0's switch-on: no run of it was asked the old order.
    view.payload = payload;
    rerender(<ApSurvey />);
    expect(funnelOrder().queryByRole("button", { name: /Old order/ })).toBeNull();
    expect(funnelOrder().getByRole("button", { name: "New order · 2 runs" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("says where the answers of 2.0's areas screen and details page are, never a failed load", () => {
    render(<ApSurvey />);
    fireEvent.click(funnelOrder().getByRole("button", { name: "Variant · Survey 2.0 · 2 runs" }));
    const pick = screen.getByRole("combobox", { name: "Question" });
    fireEvent.change(pick, { target: { value: "16016a" } });
    const detail = within(document.getElementById("question-detail")!);
    expect(
      detail.getByText(/^Survey 2.0's areas screen keeps no answer of its own/)
    ).toBeInTheDocument();
    expect(detail.queryByText(/Could not load the answers/)).toBeNull();
    fireEvent.change(pick, { target: { value: "00010" } });
    const note = detail.getByText(/^Survey 2.0's details page keeps its answers/).textContent!;
    for (const id of DETAILS_ANSWER_QIDS) expect(note).toContain(id);
    expect(detail.queryByText(/This is an open question/)).toBeNull();
    // Nor is the areas screen offered as the other question to split by.
    fireEvent.change(pick, { target: { value: "10003" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Compare answers by" }), {
      target: { value: "question" },
    });
    const others = within(screen.getByRole("combobox", { name: "Other question" }))
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(others).not.toContain("16016a");
    expect(others).not.toContain("00010");
  });

  it("exports Survey 2.0's funnel as its own table", () => {
    render(<ApSurvey />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(exported.sections.map((s) => s.name)).toEqual(
      expect.arrayContaining([
        "Questions · Survey 2.0",
        "Questions · New order (Survey 2.0 test)",
        "Survey 2.0 test",
      ])
    );
  });
});

describe("the Survey page with only Survey 2.0 runs", () => {
  it("opens on Survey 2.0's funnel, never on an order the range has no runs in", () => {
    // As staging with the switch on.
    view.payload = buildSurveyPage({
      facts: factsFixture({ from: "2026-11-23", to: "2026-11-29" }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      filters: parseFilters(
        { period: "custom", from: "2026-11-23", to: "2026-11-29" },
        "2026-11-30"
      ),
      today: "2026-11-30",
      now: new Date("2026-11-30T10:00:00Z"),
      questions: buildSurveyQuestions(
        [run("s1", orders.survey2.slice(0, 6)), run("s2", orders.survey2.slice(0, 3))],
        {
          steps: [],
          exits: [],
          orders: [
            { s: "s1", q: orders.survey2.slice(0, 6) },
            { s: "s2", q: orders.survey2.slice(0, 3) },
          ],
        },
        "2026-11-23",
        "2026-11-29",
        "All traffic",
        null
      ),
      questionsError: null,
      introClicks: null,
    });
    render(<ApSurvey />);
    expect(
      funnelOrder().getByRole("button", { name: "Variant · Survey 2.0 · 2 runs" })
    ).toHaveAttribute("aria-pressed", "true");
    expect(funnelRows()[0]!.textContent).toContain("10003");
  });
});

describe("the Survey page once Survey 2.0 is everyone's survey", () => {
  const pageOver = (
    from: string,
    to: string,
    runs: DropoffRun[]
  ): ReturnType<typeof buildSurveyPage> =>
    buildSurveyPage({
      facts: factsFixture({ from, to }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      filters: parseFilters({ period: "custom", from, to }, addDays(to, 1)),
      today: addDays(to, 1),
      now: new Date(`${addDays(to, 1)}T10:00:00Z`),
      questions: buildSurveyQuestions(
        runs,
        {
          steps: [],
          exits: [],
          orders: runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
        },
        from,
        to,
        "All traffic",
        null
      ),
      questionsError: null,
      introClicks: null,
    });
  const inTest = `${addDays(LAST_DAY, -2)}T10:00:00Z`;

  it("opens on Survey 2.0 for a range that reaches the test's last day, the classic order a pill away", () => {
    view.payload = pageOver(addDays(LAST_DAY, -6), LAST_DAY, [
      run("s1", orders.survey2.slice(0, 6), inTest),
      run("v1", orders.variant.slice(0, 6), inTest),
    ]);
    render(<ApSurvey />);
    expect(
      funnelOrder().getByRole("button", { name: "Variant · Survey 2.0 · 1 runs" })
    ).toHaveAttribute("aria-pressed", "true");
    expect(funnelRows()[0]!.textContent).toContain("10003");
    expect(funnelOrder().getByRole("button", { name: "New order · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("opens on the classic order for a range that ends the day before", () => {
    view.payload = pageOver(addDays(LAST_DAY, -7), addDays(LAST_DAY, -1), [
      run("s1", orders.survey2.slice(0, 6), inTest),
      run("v1", orders.variant.slice(0, 6), inTest),
    ]);
    render(<ApSurvey />);
    expect(funnelOrder().getByRole("button", { name: "New order · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("has one pill and no test section in a range after it", () => {
    const from = addDays(LAST_DAY, 1);
    view.payload = pageOver(from, addDays(from, 6), [
      run("s1", orders.survey2.slice(0, 6), `${addDays(from, 1)}T10:00:00Z`),
    ]);
    render(<ApSurvey />);
    const pills = funnelOrder().getAllByRole("button");
    expect(pills.map((p) => p.textContent)).toEqual(["Survey 2.0 · 1 runs"]);
    expect(pills[0]).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("region", { name: "Survey 2.0 test" })).toBeNull();
    expect(screen.queryByRole("link", { name: "See its readout" })).toBeNull();
  });
});

describe("the Survey page once the test of Survey 2.0's last questions is on", () => {
  // Its switch went on at 10:00 Berlin, 22 Dec 2026; the range runs from the day before.
  const since = "2026-12-22T09:00:00.000Z";
  const versionA = askedQuestions(400, "survey2", "a").map((q) => q.qId);
  const versionB = askedQuestions(400, "survey2", "b").map((q) => q.qId);
  const runs = [
    run("s1", orders.survey2, "2026-12-21T10:00:00Z"),
    run("a1", versionA, "2026-12-22T11:00:00Z"),
    run("b1", versionB, "2026-12-22T12:00:00Z"),
  ];
  const questionsOf = (detailsUntil: string | null) =>
    buildSurveyQuestions(
      runs,
      {
        steps: [],
        exits: [],
        orders: runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
        detailsSince: since,
        detailsUntil,
      },
      "2026-12-21",
      "2026-12-23",
      "All traffic",
      null
    );
  const page = (questions = questionsOf(null)) =>
    buildSurveyPage({
      facts: factsFixture({ from: "2026-12-21", to: "2026-12-23" }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      filters: parseFilters(
        { period: "custom", from: "2026-12-21", to: "2026-12-23" },
        "2026-12-24"
      ),
      today: "2026-12-24",
      now: new Date("2026-12-24T10:00:00Z"),
      questions,
      questionsError: null,
      introClicks: null,
      details: { questions, error: null },
    });

  it("opens on version A, with Survey 2.0 and version B a pill away", () => {
    view.payload = page();
    render(<ApSurvey />);
    expect(funnelOrder().getByRole("button", { name: "Version A · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(funnelOrder().getByRole("button", { name: "Version B · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(funnelOrder().getByRole("button", { name: "Survey 2.0 · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(funnelRows().at(-1)!.textContent).toContain("00001");
  });

  it("opens on Survey 2.0 again once the test's switch went off within the range", () => {
    // Off at 14:00 Berlin, 22 Dec: on the range's last day every new run got today's last page.
    view.payload = page(questionsOf("2026-12-22T13:00:00.000Z"));
    render(<ApSurvey />);
    expect(funnelOrder().getByRole("button", { name: "Survey 2.0 · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(funnelOrder().getByRole("button", { name: "Version A · 1 runs" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("reads the test in its own section, Before, A and B, with its verdict", () => {
    view.payload = page();
    render(<ApSurvey />);
    const section = screen.getByRole("region", { name: "Last questions test" });
    expect(within(section).getByText("Running since 22 Dec 2026, 10:00")).toBeTruthy();
    const [readout] = within(section).getAllByRole("table");
    const labels = within(readout!)
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.firstElementChild!.textContent);
    expect(labels).toEqual(["Before · today's last page", "Version A", "Version B"]);
    expect(within(section).getByText(/^Version A: 100\.0% of the runs that reached/)).toBeTruthy();
  });
});
