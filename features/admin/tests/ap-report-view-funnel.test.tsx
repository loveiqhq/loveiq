// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
const screenData = vi.hoisted(() => ({ payload: null as unknown }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({
    data: screenData.payload,
    loading: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));
const exported = vi.hoisted(() => ({
  names: [] as string[],
  sections: [] as Array<{ name: string; table: Table }>,
}));
vi.mock("@features/admin/ui/ap/csv", () => ({
  exportTables: (_file: string, sections: Array<{ name: string; table: Table }>) => {
    exported.names = sections.map((s) => s.name);
    exported.sections = sections;
  },
}));

import type { Table } from "@features/admin/server/ap/common";
import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildReportPage,
  buildViewSteps,
  viewCounts,
  viewKind,
  type ReaderReturn,
  type ReportExtras,
} from "@features/admin/server/ap/report-page";
import ApReport from "@features/admin/ui/ap/ApReport";
import { FIELDS } from "@features/admin/ui/ap/fields";

import { factsFixture, sub } from "./ap-fixtures";

const TODAY = "2026-11-30";
const now = new Date("2026-11-30T10:00:00Z");
const filters = parseFilters({ period: "custom", from: "2026-11-18", to: "2026-11-24" }, TODAY);
const extras: ReportExtras = {
  wizard: [],
  map_steppers: [],
  chapters: [],
  paywall_clicks: [],
  chapter_stats: [],
  chapter_readers: 0,
  chapter_depth: [],
  chapter_stats_from: null,
  wizard_skips: [],
  wizard_skips_from: null,
  issues: [],
  feedback: [],
  votes_total: 0,
  emails: [],
  email_events_from: null,
  email_opens_from: null,
};

/** Finished on 2 Nov 2026 (Berlin), the report first opened as given. */
const fin = (id: number, over: Parameters<typeof sub>[0] = {}) =>
  sub({
    id,
    day: "2026-11-18",
    at: "2026-11-18T10:00:00Z",
    openedAt: "2026-11-18T10:05:00Z",
    visits: 1,
    ...over,
  });
const LATER = "2026-11-20T09:00:00Z";
const PAID = "2026-11-18T10:03:00Z";

const subs = [
  fin(1, { paidAt: PAID }), // paid at the paywall, opened the same day: right after
  fin(2, { openedAt: LATER, paidAt: "2026-11-20T09:30:00Z" }), // gift email, then paid
  fin(3, { openedAt: LATER }), // an old "Why didn't you unlock?" email: none of the four
  fin(4, { openedAt: LATER }), // the report-ready email first, a 72h reminder later
  fin(5, { openedAt: LATER }), // "What your Core Archetype opens"
  fin(6, { openedAt: LATER }), // opened later, but never saw the €1.99 page
  fin(7, { openedAt: null, visits: 0 }), // saw the page, never opened
  fin(8), // opened the same day without paying
];
const seen = new Set([1, 2, 3, 4, 5, 7]);
const ret = (sid: number, via: string | null, at = "2026-11-20T08:59:00Z"): ReaderReturn => ({
  sid,
  at,
  source: "email",
  via,
});
const rows = [
  ret(2, "initial_gift"),
  ret(3, "unlock_feedback"),
  ret(4, "report_ready", "2026-11-19T08:00:00Z"),
  ret(4, "72h_no_unlock"),
  ret(5, "what_199_opens"),
];

describe("the Report view funnel", () => {
  it("places each finished survey once, under the first way its report was viewed", () => {
    const kinds = subs.map((s) => viewKind(s, seen));
    expect(kinds).toEqual([
      "right_after",
      "reactivation",
      "reactivation",
      "reactivation",
      "reactivation",
      "never",
      "never",
      "never",
    ]);
    // No session at all is no view, even for a reader who paid.
    expect(viewKind(fin(9, { visits: 0, paidAt: PAID }), seen)).toBe("never");
  });

  it("counts a €0 choice read the same day as viewed right after, and tells it from paying", () => {
    // Chose €0 on the pre-unlock page ("Are you sure?") and read straight away.
    const free = fin(11, { gifted: true });
    const withFree = new Set([...seen, 11]);
    expect(viewKind(free, withFree)).toBe("right_after");
    // E07's €0 gift comes a day later at the earliest: a first view then is reactivation.
    expect(viewKind(fin(12, { gifted: true, openedAt: LATER }), new Set([12]))).toBe(
      "reactivation"
    );
    const c = viewCounts([...subs, free], withFree, rows, true);
    expect(c).toMatchObject({ finished: 9, after: 2, afterPaid: 1, react: 4, never: 3 });
    // Right after splits paid / chose €0, as reactivation splits paid / not paid.
    expect(buildViewSteps(c).find((s) => s.key === "after")).toMatchObject({
      count: 2,
      share: 2 / 9,
      paid: 1,
    });
  });

  it("counts the steps, splits reactivation paid / not paid and by email", () => {
    const c = viewCounts(subs, seen, rows, true);
    expect(c).toMatchObject({
      finished: 8,
      wizard: 8,
      paywall: 6,
      after: 1,
      react: 4,
      reactPaid: 1,
      never: 3,
    });
    // The four emails a reader the pre-unlock page stopped is sent (I1 to I4), in that order.
    expect(Object.fromEntries(c.byEmail!)).toEqual({
      report_ready: { n: 1, paid: 0 },
      what_199_opens: { n: 1, paid: 0 },
      initial_gift: { n: 1, paid: 1 },
      gift_unopened: { n: 0, paid: 0 },
    });
    // Finished before the €1.99 page went on (27 Oct, 15:38 Berlin): not in the base, the same
    // day's earlier finishers neither (4 of 8 that day on production never met the page).
    expect(
      viewCounts([fin(10, { day: "2026-10-20", at: "2026-10-20T10:00:00Z" })], seen, rows, true)
        .finished
    ).toBe(0);
    const day27 = [
      fin(11, { day: "2026-10-27", at: "2026-10-27T14:37:59Z" }),
      fin(12, { day: "2026-10-27", at: "2026-10-27T14:38:00Z" }),
    ];
    expect(viewCounts(day27, seen, rows, true).finished).toBe(1);
    // The emails are not recorded for the range: no per-email counts, the totals stay.
    const blind = viewCounts(subs, seen, rows, false);
    expect(blind.byEmail).toBeNull();
    expect(blind.react).toBe(4);
  });

  const build = (over: Partial<Parameters<typeof buildReportPage>[0]> = {}) => {
    const facts = factsFixture({ from: "2026-11-18", to: "2026-11-24", subs });
    return buildReportPage({
      facts,
      previous: null,
      benchmark: facts,
      extras,
      returns: null,
      filters,
      today: TODAY,
      now,
      gateSeen: seen,
      pings: rows,
      ...over,
    });
  };

  it("builds the three tiles, the steps and the Report view rate from the same counts", () => {
    const p = build();
    const v = p.viewFunnel;
    expect(v.blocked).toBeNull();
    expect(v.tiles.map((t) => [t.key, t.label, t.value])).toEqual([
      ["vf_saw", "Saw the report", 5 / 8],
      ["vf_after", "Right after the survey", 1 / 8],
      ["vf_react", "Only through reactivation", 4 / 8],
    ]);
    expect(v.tiles[2]!.parts).toEqual({ num: 4, den: 8 });
    expect(v.tiles.every((t) => t.foot === "")).toBe(true);
    // Named as the page is: the pre-unlock page, not a paywall; the report's wizard as its table.
    expect(v.steps.slice(0, 3).map((s) => s.label)).toEqual([
      "Survey submitted",
      "Report wizard",
      "Met the pre-unlock page",
    ]);
    expect(v.steps.map((s) => [s.key, s.count, s.paid])).toEqual([
      ["submitted", 8, null],
      ["wizard", 8, null],
      ["paywall", 6, null],
      ["after", 1, 1],
      ["react", 4, 1],
      ["react_report_ready", 1, 0],
      ["react_what_199_opens", 1, 0],
      ["react_initial_gift", 1, 1],
      ["react_gift_unopened", 0, 0],
      ["never", 3, null],
    ]);
    // The top card replaces Avg. read time, and is the funnel's "Saw the report".
    expect(p.tiles.find((t) => t.key === "read")).toBeUndefined();
    const view = p.tiles.find((t) => t.key === "view")!;
    expect(view).toMatchObject({ label: "Report view rate", value: 5 / 8, unit: "pct" });
    expect(p.tiles.map((t) => t.key).slice(0, 3)).toEqual(["opened", "view", "median"]);
    // A weekly trend line like the other cards.
    expect(view.spark.length).toBeGreaterThan(0);
  });

  it("blanks the email rows, not the totals, when the emails are not recorded or not read", () => {
    const rowsOf = (p: ReturnType<typeof build>) => p.viewFunnel.steps.filter((s) => s.level === 1);
    // A range starting before 18 Nov 2026: reader_return holds nothing for it.
    const early = subs.map((s) => ({ ...s, day: "2026-11-12", at: "2026-11-12T10:00:00Z" }));
    const p = build({
      filters: parseFilters({ period: "custom", from: "2026-11-11", to: "2026-11-17" }, TODAY),
      facts: factsFixture({ from: "2026-11-11", to: "2026-11-17", subs: early }),
      pings: [],
    });
    expect(p.viewFunnel.emailsRecorded).toBe(false);
    expect(rowsOf(p)).toHaveLength(4);
    expect(rowsOf(p).every((s) => s.count === null && s.share === null)).toBe(true);
    // The totals stay (the shifted survey day makes the first reader's open a later one too).
    expect(p.viewFunnel.steps.find((s) => s.key === "react")!.count).toBe(5);
    // The came-back rows could not be read: the same, the range itself is recorded.
    const unread = build({ pings: null });
    expect(unread.viewFunnel.emailsRecorded).toBe(true);
    expect(rowsOf(unread).every((s) => s.count === null)).toBe(true);
  });

  it("says why it is blank: before the page went on, or the viewers could not be read", () => {
    const early = parseFilters({ period: "custom", from: "2026-10-01", to: "2026-10-07" }, TODAY);
    const p = build({
      filters: early,
      facts: factsFixture({ from: "2026-10-01", to: "2026-10-07" }),
    });
    expect(p.viewFunnel.blocked).toBe("Counted from 27 Oct 2026");
    expect(p.viewFunnel.steps.every((s) => s.count === null)).toBe(true);
    expect(p.tiles.find((t) => t.key === "view")!.blocked).toBe("Counted from 27 Oct 2026");
    const unread = build({ gateSeen: null });
    expect(unread.viewFunnel.blocked).toMatch(/could not be read/);
    expect(unread.viewFunnel.blocked).toContain("pre-unlock page");
  });

  it("says on its tiles that a range starting earlier is counted from 27 Oct 2026", () => {
    const p = build({
      filters: parseFilters({ period: "custom", from: "2026-10-20", to: "2026-11-24" }, TODAY),
      facts: factsFixture({ from: "2026-10-20", to: "2026-11-24", subs }),
    });
    const view = p.tiles.find((t) => t.key === "view")!;
    expect(view).toMatchObject({ value: 5 / 8, blocked: null, note: "Counted from 27 Oct 2026" });
    for (const t of p.viewFunnel.tiles) expect(t.note, t.key).toBe("Counted from 27 Oct 2026");
    // A range from that day on has nothing to say there: its change shows.
    expect(build().tiles.find((t) => t.key === "view")!.note).toBeUndefined();
  });

  it("compares with the period before, read at the same age", () => {
    const prev = factsFixture({
      from: "2026-11-11",
      to: "2026-11-17",
      subs: [
        sub({
          id: 50,
          day: "2026-11-12",
          at: "2026-11-12T10:00:00Z",
          openedAt: "2026-11-12T10:05:00Z",
          visits: 1,
          paidAt: "2026-11-12T10:03:00Z",
        }),
        sub({ id: 51, day: "2026-11-13", at: "2026-11-13T10:00:00Z", openedAt: null, visits: 0 }),
      ],
    });
    const p = build({ previous: prev, gateSeen: new Set([...seen, 50, 51]) });
    expect(p.tiles.find((t) => t.key === "view")!.prev).toBe(0.5);
    expect(p.viewFunnel.tiles[1]!.prev).toBe(0.5);
  });

  describe("on screen", () => {
    afterEach(() => cleanup());

    it("is the first section, with two-decimal shares, a legend and no grey subtext", () => {
      screenData.payload = build();
      render(createElement(ApReport));
      const nav = within(screen.getByRole("navigation", { name: "Report sections" }));
      expect(nav.getAllByRole("link")[0]!.textContent).toBe("Report view funnel");
      const section = document.getElementById("view-funnel")!;
      expect(section.nextElementSibling).toBe(document.getElementById("wizard"));
      const text = section.textContent!;
      // Tiles and steps, to two decimals.
      for (const share of ["62.50%", "12.50%", "50.00%", "37.50%", "100.00%"]) {
        expect(text).toContain(share);
      }
      // Reactivation's bar splits paid / not paid; counts are on hover.
      const hover = [...section.querySelectorAll("[title]")].map((e) => e.getAttribute("title"));
      expect(hover).toEqual(
        expect.arrayContaining(["1 paid", "0 chose €0", "1 paid", "3 not paid", "0 not paid"])
      );
      for (const word of [
        "Steps before the report",
        "Viewed right after the survey, paid",
        "Viewed right after the survey, chose €0",
        "Viewed via reactivation, then paid",
        "Viewed via reactivation, not paid",
        "Never viewed",
        // The emails by the names AP › Emails gives them.
        "Survey done · your report is ready",
        "What your Core Archetype opens",
        "Your Core Archetype, unlocked as a gift",
        "Your gift is still unopened",
      ]) {
        expect(text).toContain(word);
      }
      // Off, or never sent to these readers: no row.
      for (const gone of ["Promotional emails", "Why didn’t you unlock?", "72 hours"]) {
        expect(text).not.toContain(gone);
      }
      // The old grey lines are not there.
      expect(text).not.toMatch(/Finished surveys|Saw the €1.99 page|finished surveys$/);
      // The wizard's slide names carry no purpose line any more.
      expect(
        screen.queryByText(/Thanks the reader; shows the research behind the report/)
      ).toBeNull();
      // The campaigns block is gone from Returns, and from the CSV.
      expect(screen.queryByText("Email campaigns that bring readers back")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      expect(exported.names).toContain("Report view funnel");
      expect(exported.names).not.toContain("Email campaigns");
    });

    // Round 4, 13 Dec 2026: the funnel's table had no column for the step's name, so every figure
    // sat one column left of its heading ("Survey submitted, 28100, 1": 281 read as a share).
    it("exports each table with a heading over every cell, the funnel's counts as counts", async () => {
      screenData.payload = build();
      render(createElement(ApReport));
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      const { tablesToCsv } = await vi.importActual<typeof import("@features/admin/ui/ap/csv")>(
        "@features/admin/ui/ap/csv"
      );
      // A CSV line's cells, quotes and all.
      const cells = (line: string) => {
        const out: string[] = [];
        let cur = "";
        let quoted = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i]!;
          if (quoted && ch === '"' && line[i + 1] === '"') ((cur += '"'), i++);
          else if (ch === '"') quoted = !quoted;
          else if (ch === "," && !quoted) (out.push(cur), (cur = ""));
          else cur += ch;
        }
        return [...out, cur];
      };
      expect(exported.sections.length).toBeGreaterThan(5);
      for (const s of exported.sections) {
        const [, head, ...rows] = tablesToCsv([s]).split("\n").filter(Boolean);
        for (const row of rows)
          expect(cells(row).length, `${s.name}: ${row}`).toBe(cells(head!).length);
      }
      const funnel = exported.sections.find((s) => s.name === "Report view funnel")!;
      const lines = tablesToCsv([funnel]).split("\n");
      expect(cells(lines[1]!)).toEqual([
        "Step",
        "Finished surveys",
        "Share of finished surveys (%)",
        "Of them, paid (over €0)",
      ]);
      const first = build().viewFunnel.steps[0]!;
      expect(cells(lines[2]!)).toEqual([
        first.label,
        String(first.count),
        String(Math.round(first.share! * 10000) / 100),
        String(first.paid ?? ""),
      ]);
    });

    it("keeps every bar on one width: an email's row is indented in its name, not in its bar", () => {
      screenData.payload = build();
      render(createElement(ApReport));
      const rows = [...document.querySelectorAll<HTMLElement>("#view-funnel .grid.items-center")];
      expect(rows.length).toBe(build().viewFunnel.steps.length);
      // One grid for every row, whose name column can give way on a phone (390px).
      expect(new Set(rows.map((r) => r.style.gridTemplateColumns)).size).toBe(1);
      expect(rows[0]!.style.gridTemplateColumns).toContain("min(");
      expect(rows.every((r) => r.style.paddingLeft === "")).toBe(true);
    });

    it("has an info card for every figure it draws", () => {
      screenData.payload = build();
      render(createElement(ApReport));
      for (const k of [
        "report.view",
        "report.vf-saw",
        "report.vf-after",
        "report.vf-react",
        ...build().viewFunnel.steps.map((s) => `report.vf-step-${s.key}`),
      ]) {
        expect(FIELDS[k], k).toBeDefined();
      }
    });
  });
});
