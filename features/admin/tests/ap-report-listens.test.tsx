// @vitest-environment jsdom
// "Listen to your report" on the Report page: who listened to each chapter, and to its end.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchAllRows: vi.fn(),
  supabaseFetch: vi.fn(),
  exportTables: vi.fn(),
  payload: null as unknown,
}));
vi.mock("@features/admin/server/supabase", () => ({
  POSTGREST_MAX_ROWS: 1000,
  fetchAllRows: mocks.fetchAllRows,
  supabaseFetch: mocks.supabaseFetch,
}));
vi.mock("@features/admin/ui/ap/csv", () => ({ exportTables: mocks.exportTables }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({ data: mocks.payload, loading: false, error: null, refetch: () => {} }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildReportPage,
  fetchListens,
  type ReportExtras,
} from "@features/admin/server/ap/report-page";
import { clearTeamCache } from "@features/admin/server/ap/team";
import ApReport from "@features/admin/ui/ap/ApReport";
import { FIELDS } from "@features/admin/ui/ap/fields";

import { factsFixture } from "./ap-fixtures";

const TODAY = "2026-10-13";
const RANGE = { from: "2026-10-01", to: "2026-10-07" };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  clearTeamCache();
});

describe("the chapters listened to", () => {
  const event = (type: string, section: string, reader: number, user: number | null = null) => ({
    event_type: `report_listen_${type}`,
    section,
    survey_submission_id: reader,
    survey_submission: { user_id: user },
  });

  it("are read by the range's Berlin days: a reader once a chapter, the team's left out", async () => {
    mocks.supabaseFetch.mockResolvedValue({ ok: true, json: async () => [{ id: 7 }] });
    mocks.fetchAllRows.mockResolvedValue([
      event("started", "core_archetype", 1),
      event("started", "core_archetype", 1),
      event("finished", "core_archetype", 1),
      event("started", "core_archetype", 2, 3),
      event("started", "core_archetype", 4, 7),
      // Begun the evening before the range, heard to its end in it.
      event("finished", "summary", 5),
    ]);
    expect(await fetchListens(RANGE.from, RANGE.to)).toEqual(
      new Map([
        ["core_archetype", { readers: 2, finished: 1 }],
        ["summary", { readers: 1, finished: 1 }],
      ])
    );
    const asked = new URL(String(mocks.fetchAllRows.mock.calls[0]![0]), "http://db");
    expect(asked.pathname).toBe("/rest/v1/analytics_event");
    expect(asked.searchParams.get("event_type")).toBe(
      "in.(report_listen_started,report_listen_finished)"
    );
    expect(asked.searchParams.getAll("event_time")).toEqual([
      "gte.2026-09-30T22:00:00.000Z",
      "lt.2026-10-07T22:00:00.000Z",
    ]);
  });

  it("are not taken for none when they cannot be read", async () => {
    mocks.supabaseFetch.mockResolvedValue({ ok: true, json: async () => [] });
    mocks.fetchAllRows.mockResolvedValue(null);
    await expect(fetchListens(RANGE.from, RANGE.to)).rejects.toThrow("analytics_event");
  });
});

describe("the Report page's Chapters", () => {
  const facts = factsFixture();
  const show = (listens: Awaited<ReturnType<typeof fetchListens>> | null) => {
    cleanup();
    mocks.payload = buildReportPage({
      facts,
      previous: null,
      benchmark: facts,
      extras: {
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
      } satisfies ReportExtras,
      returns: null,
      listens,
      filters: parseFilters({ period: "custom", ...RANGE }, TODAY),
      today: TODAY,
      now: new Date(`${TODAY}T10:00:00Z`),
    });
    render(createElement(ApReport));
    return within(document.getElementById("chapters")!);
  };

  it("say who listened to which, in the report's order", () => {
    const chapters = show(
      new Map([
        ["summary", { readers: 12, finished: 7 }],
        ["core_archetype", { readers: 1, finished: 0 }],
        // Not a chapter: a browser can send any name.
        ["made_up", { readers: 3, finished: 3 }],
      ])
    );
    expect(chapters.getByText(/^Listen to your report/).textContent).toMatch(
      /Heard in this range: Core Archetype by 1 reader \(0 to the end\), Summary of your archetype by 12 readers \(7 to the end\)\.$/
    );
    expect(
      chapters.getByRole("button", { name: "About Listen to your report" })
    ).toBeInTheDocument();
    expect(FIELDS["report.chapter_listened"]!.query.text).toContain("report_listen_finished");
  });

  it("say when nobody did, and when it could not be read", () => {
    expect(show(new Map()).getByText(/^Listen to your report/)).toHaveTextContent(
      "Nobody listened to a chapter in this range."
    );
    expect(show(null).getByText(/^Listen to your report/)).toHaveTextContent(
      "The chapters listened to could not be read just now. Try again in a minute."
    );
  });

  it("carry both counts into the CSV, blank when they could not be read", () => {
    const counts = () => {
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      type Table = {
        columns: Array<{ label: string }>;
        rows: Array<{ label: string; values: unknown[] }>;
      };
      const tables = mocks.exportTables.mock.calls.at(-1)!.flat() as unknown[];
      const { table } = (tables as Array<{ name?: string; table: Table }>).find(
        (t) => t?.name === "Chapters"
      )!;
      const row = table.rows.find((r) => r.label.endsWith("(summary)"))!;
      return ["Listened to it (readers)", "Listened to the end (readers)"].map(
        (label) => row.values[table.columns.findIndex((c) => c.label === label) - 1]
      );
    };
    show(new Map([["summary", { readers: 12, finished: 7 }]]));
    expect(counts()).toEqual([12, 7]);
    show(new Map());
    expect(counts()).toEqual([0, 0]);
    show(null);
    expect(counts()).toEqual([null, null]);
  });
});
