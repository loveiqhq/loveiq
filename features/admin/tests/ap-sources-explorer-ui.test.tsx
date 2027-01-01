// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCatalog, schemaOf, type CatalogPayload } from "@features/admin/server/ap/catalog";
import type { ExplorerResult } from "@features/admin/server/ap/explorer-spec";

const col = (format: string, description = "") => ({ format, description });
const fk = (table: string) => col("bigint", `<fk table='${table}' column='id'/>`);

const CATALOG: CatalogPayload = {
  sources: [
    {
      key: "production",
      name: "Production",
      status: "Live",
      ok: true,
      description: "",
      fresh: "",
      tables: 4,
    },
    {
      key: "ads",
      name: "Google Ads",
      status: "No data",
      ok: false,
      description: "",
      fresh: "",
      tables: 1,
    },
  ],
  tables: buildCatalog(
    schemaOf({
      survey_submission: {
        properties: {
          id: col("bigint", "<pk/>"),
          user_id: fk("app_user"),
          survey_id: fk("survey"),
          status: col("text"),
          duration_ms: col("bigint"),
          created_date_time: col("timestamp with time zone"),
        },
      },
      funnel_event: {
        properties: {
          visitor_id: col("text", "<pk/>"),
          day: col("date", "<pk/>"),
          event_type: col("text", "<pk/>"),
        },
      },
      admin_audit_log: {
        properties: { id: col("bigint", "<pk/>"), created_at: col("timestamp with time zone") },
      },
      libido_blueprint_response: {
        properties: {
          id: col("uuid", "<pk/>"),
          created_at: col("timestamp with time zone"),
          answers: col("jsonb"),
        },
      },
      admin_submission_facts: {
        properties: {
          submission_id: col("bigint"),
          session_id: col("text"),
          email: col("text"),
          status: col("text"),
          duration_ms: col("bigint"),
          created_date_time: col("timestamp with time zone"),
          archetype: col("text"),
          gender: col("text"),
          country: col("text"),
          utm_source: col("text"),
          has_report: col("boolean"),
          has_payment: col("boolean"),
          was_resumed: col("boolean"),
        },
      },
    }),
    []
  ),
  generatedAt: "2026-10-14T10:00:00Z",
};

const DESIGN = [
  "submission_id",
  "created_date_time",
  "status",
  "duration_ms",
  "archetype",
  "country",
  "utm_source",
  "has_report",
  "has_payment",
];

const state = vi.hoisted(() => ({
  search: "",
  path: "/admin/ap/explorer",
  role: "admin" as string | null,
  result: null as unknown,
  explorerParams: [] as Array<Record<string, string> | undefined>,
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => state.path,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string, params?: Record<string, string>) => {
    if (url === "/api/admin/ap/explorer") state.explorerParams.push(params);
    const data =
      url === "/api/admin/ap/catalog"
        ? CATALOG
        : url === "/api/admin/ap/explorer"
          ? // The server's answer names the table it read.
            state.result && {
              table: `${params?.source}.${params?.table}`,
              ...(state.result as object),
            }
          : url === "/api/admin/ap/saved-filters"
            ? SAVED
            : ROWS;
    return { data, loading: false, error: null, refetch: () => {} };
  },
}));
vi.mock("@features/admin/ui/ap/status", () => ({
  useApStatus: () => ({ status: state.role ? STATUS : null, error: null }),
  useApRole: () => ({
    canEdit: state.role === "admin" || state.role === "editor",
    isAdmin: state.role === "admin",
  }),
}));
const SAVED = { saved: [] as unknown[] };
const ROWS = { rows: 3, newest: null };
const STATUS = {
  email: "mb@loveiq.org",
  role: "admin",
  database: { name: "Production", ok: true },
  ga4: { lastDay: null },
  posthog: { ok: true, lastEvent: null },
};

import ApExplorer from "@features/admin/ui/ap/ApExplorer";
import ApSources from "@features/admin/ui/ap/ApSources";

const result = (over: Partial<ExplorerResult> = {}): ExplorerResult => ({
  columns: DESIGN,
  rows: [
    {
      submission_id: 7341,
      created_date_time: "2026-10-12T08:53:00Z",
      status: "completed",
      duration_ms: 521_000,
      archetype: "Spark Seeker",
      country: "DE",
      utm_source: "google",
      has_report: true,
      has_payment: false,
    },
  ],
  total: 1,
  masked: true,
  sql: "SELECT 1",
  ...over,
});

beforeEach(() => {
  state.search = "";
  state.path = "/admin/ap/explorer";
  state.role = "admin";
  state.result = result();
  state.explorerParams = [];
  SAVED.saved = [];
  router.push.mockReset();
  router.replace.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the raw data explorer as drawn", () => {
  it("opens the submission facts on the design's nine columns, funnels on six, times as 8m 41s", () => {
    render(<ApExplorer />);
    expect(state.explorerParams.at(-1)).toMatchObject({
      table: "admin_submission_facts",
      cols: DESIGN.join(","),
    });
    const head = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(head).toEqual(DESIGN);
    const funnels = screen
      .getAllByRole("button", { name: /^Filter / })
      .map((b) => b.getAttribute("aria-label"));
    expect(funnels).toEqual(
      ["status", "archetype", "country", "utm_source", "has_report", "has_payment"].map(
        (c) => `Filter ${c}`
      )
    );
    // Every column still sorts.
    expect(screen.getAllByRole("button", { name: /^Sort by / })).toHaveLength(9);
    const cell = screen.getByText("8m 41s");
    expect(cell.getAttribute("title")).toBe("521000");
    // The id stays left, as the design's does; the time sits right.
    expect(screen.getByText("7341").className).not.toContain("text-right");
    expect(cell.className).toContain("text-right");
  });

  it("fits the nine columns at 1440px: a tight header puts its buttons under its name", () => {
    render(<ApExplorer />);
    // Kept to one line, the nine columns needed about 1,115px of the 1,068 there are at 1440px.
    const heads = screen.getAllByRole("columnheader");
    expect(heads).toHaveLength(9);
    for (const h of heads) expect(h).not.toHaveClass("whitespace-nowrap");
    // More columns still scroll sideways.
    expect(screen.getByRole("table").parentElement).toHaveClass("overflow-x-auto");
  });

  it("unfolds a cell too long to show, a JSON value one line per key", () => {
    const answers = {
      "AI.1":
        "Work got busier, my mother moved in with us, and since then we go to bed at different times",
      C6: ["medication", "sleep"],
      DS1: 3,
    };
    state.search = "table=libido_blueprint_response";
    state.result = result({
      columns: ["id", "answers"],
      rows: [
        { id: "r1", answers },
        { id: "r2", answers: { DS1: 0 } },
      ],
      total: 2,
    });
    const { rerender } = render(<ApExplorer />);
    const cell = screen.getByText(/^\{"AI\.1":"Work got busier.*…$/);
    expect(cell.tagName).toBe("SUMMARY");
    // Folded, the page holds only the short text, as before: 1,000 rows of the rest would weigh
    // it down, and end up in the recordings.
    expect(cell.parentElement!.textContent).toBe(cell.textContent);
    const unfold = () => {
      cell.parentElement!.setAttribute("open", "");
      fireEvent(cell.parentElement!, new Event("toggle"));
    };
    unfold();
    const lines = cell.parentElement!.textContent!.slice(cell.textContent!.length).split("\n");
    expect(lines.map((l) => l.trim())).toEqual([
      "{",
      '"AI.1": "Work got busier, my mother moved in with us, and since then we go to bed at different times",',
      '"C6": [',
      '"medication",',
      '"sleep"',
      "],",
      '"DS1": 3',
      "}",
    ]);
    // What fits stays as it was.
    expect(screen.getByText('{"DS1":0}').tagName).toBe("TD");

    // The next page's rows start folded: someone else's answer never stands open unasked. Its
    // query can read the same (PostHog's pages do).
    const other = { ...answers, "AI.1": `${answers["AI.1"]} and wake up at different times` };
    state.result = { ...(state.result as ExplorerResult), rows: [{ id: "r3", answers: other }] };
    rerender(<ApExplorer />);
    expect(screen.getByText("r3")).toBeInTheDocument();
    expect(screen.getByText(/^\{"AI\.1"/).closest("details")).not.toHaveAttribute("open");
  });

  // The privacy policy (7.4): recordings show no typed word and no name of the Libido Blueprint's,
  // and Clarity none of its answers. Both tools run on the admin too.
  it("keeps the Libido Blueprint's rows, filters and query out of screen recordings, and only those", () => {
    const shown = (table: string, columns: string[]) => {
      state.search = new URLSearchParams({ table, filters: '[["id","eq","r1"]]' }).toString();
      state.result = result({ columns, rows: [{ id: "r1" }], sql: "WHERE id = 'r1'" });
      render(<ApExplorer />);
      return [screen.getByRole("table"), screen.getByText("id = r1"), screen.getByText(/^WHERE/)];
    };
    for (const part of shown("survey_submission", ["id"]))
      expect(part.closest(".ph-no-capture, [data-clarity-mask]")).toBeNull();
    cleanup();
    for (const part of shown("libido_blueprint_response", ["id"])) {
      expect(part.closest(".ph-no-capture")).not.toBeNull();
      expect(part.closest('[data-clarity-mask="true"]')).not.toBeNull();
    }
    cleanup();
    // Another table picked while these rows are up: they and their query leave the page at once,
    // before it stops being one the recordings leave out.
    state.search = "table=survey_submission";
    state.result = {
      ...result({ columns: ["id"], rows: [{ id: "r1" }], sql: "WHERE id = 'r1'" }),
      table: "production.libido_blueprint_response",
    };
    render(<ApExplorer />);
    expect(screen.queryByText("r1")).toBeNull();
    expect(screen.queryByText(/^WHERE/)).toBeNull();
  });

  it("reads a table without a date range when that is picked", () => {
    render(<ApExplorer />);
    fireEvent.change(screen.getByLabelText("Date field"), { target: { value: "" } });
    const next = new URLSearchParams(router.replace.mock.lastCall![0].split("?")[1]);
    expect(next.get("date")).toBe("");
  });

  // PostHog, Clarity and Google read the page's address.
  it("never puts a filter on a personal field in the address: it ends with the unlock it needs", async () => {
    vi.useFakeTimers();
    const until = new Date(Date.now() + 900_000).toISOString();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ token: "t", until })))
    );
    const asked = () => JSON.parse(state.explorerParams.at(-1)!.filters ?? "[]") as string[][];
    const add = (field: string, value: string) => {
      fireEvent.click(screen.getByRole("button", { name: "+ Add filter" }));
      fireEvent.change(screen.getByLabelText("Filter field"), { target: { value: field } });
      fireEvent.change(screen.getByLabelText("Filter value"), { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
    };
    render(<ApExplorer />);
    fireEvent.click(screen.getByRole("button", { name: /^Unlock personal fields/ }));
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "They asked what we hold" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock and log" }));
    await act(() => vi.advanceTimersByTimeAsync(0));

    add("email", "anna@example.com");
    expect(asked()).toEqual([["email", "eq", "anna@example.com"]]);
    add("country", "DE");
    expect(new URLSearchParams(router.replace.mock.lastCall![0].split("?")[1]).get("filters")).toBe(
      '[["country","eq","DE"]]'
    );
    expect(router.replace.mock.calls.flat().join(" ")).not.toContain("anna");

    // A view can't keep it: the server gets the filter, so it can refuse the view.
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(vi.mocked(fetch).mock.lastCall![1]!.body).toContain("anna@example.com");

    fireEvent.click(screen.getByRole("button", { name: /^Remove filter email/ }));
    expect(asked()).toEqual([]);
    // It goes with every other filter when the table changes or a saved view opens.
    SAVED.saved = [
      { id: 1, name: "Germany", filters: { filters: '[["country","eq","DE"]]' }, mine: true },
    ];
    for (const leave of [
      () => fireEvent.change(screen.getByLabelText("Table"), { target: { value: "funnel_event" } }),
      () => fireEvent.change(screen.getByLabelText("Source"), { target: { value: "ads" } }),
      () => fireEvent.click(screen.getByRole("button", { name: /^Germany/ })),
    ]) {
      add("email", "anna@example.com");
      expect(asked()).toHaveLength(1);
      leave();
      expect(asked()).toEqual([]);
    }
    add("email", "anna@example.com");
    expect(asked()).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(900_000));
    expect(asked()).toEqual([]);
    vi.useRealTimers();
  });

  it("ends the quick ranges yesterday, This month too; on the 1st, this month is today", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const pick = (now: string, label: string) => {
        vi.setSystemTime(new Date(now));
        render(<ApExplorer />);
        fireEvent.click(screen.getByRole("button", { name: label }));
        cleanup();
        const url = new URL(String(router.replace.mock.calls.at(-1)![0]), "http://x");
        return [url.searchParams.get("from"), url.searchParams.get("to")];
      };
      // 14 Oct in Berlin.
      expect(pick("2026-10-14T10:00:00Z", "This month")).toEqual(["2026-10-01", "2026-10-13"]);
      expect(pick("2026-10-14T10:00:00Z", "7 days")).toEqual(["2026-10-07", "2026-10-13"]);
      // 1 Nov: no whole day of November yet.
      expect(pick("2026-11-01T10:00:00Z", "This month")).toEqual(["2026-11-01", "2026-11-01"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why a page is empty", () => {
    const empty = (search: string, over: Partial<ExplorerResult> = {}) => {
      state.search = search;
      state.result = result({ rows: [], total: 0, ...over });
      render(<ApExplorer />);
      const text = screen.getByRole("cell").textContent;
      cleanup();
      return text;
    };
    expect(empty("")).toBe("No rows in these dates.");
    expect(empty(`filters=${encodeURIComponent('[["status","eq","x"]]')}`)).toBe(
      "No rows for these filters in these dates."
    );
    expect(empty("date=")).toBe("This table has no rows.");
    expect(empty("page=3", { total: 24 })).toBe("No rows on this page: go back a page.");
    expect(
      empty("source=ads&table=campaign_daily", {
        columns: ["date"],
        synced: false,
        masked: false,
      })
    ).toBe("Not synced yet: Google Ads rows appear here after its first sync.");
  });
});

describe("Export CSV from the data sources page", () => {
  const download = () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ "content-disposition": 'attachment; filename="facts.csv"' }),
      blob: async () => new Blob(["a\n"]),
    }));
    vi.stubGlobal("fetch", fetchMock);
    // jsdom has no blob links and does not navigate: the download stops at the click.
    for (const name of ["createObjectURL", "revokeObjectURL"])
      Object.defineProperty(URL, name, { value: () => "blob:x", configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    return fetchMock;
  };

  it("opens the table in the explorer and runs its own export there, once", async () => {
    state.path = "/admin/ap/sources";
    render(<ApSources />);
    expect(screen.queryByRole("button", { name: /Export field list/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(router.push).toHaveBeenCalledWith(
      "/admin/ap/explorer?source=production&table=survey_submission&export=1"
    );
    cleanup();

    const fetchMock = download();
    state.path = "/admin/ap/explorer";
    state.search = "source=production&table=survey_submission&export=1";
    const { rerender } = render(<ApExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]), "http://x");
    expect(url.pathname).toBe("/api/admin/ap/explorer");
    expect(url.searchParams.get("format")).toBe("csv");
    expect(url.searchParams.get("table")).toBe("survey_submission");
    // Off the address, so a reload does not export again; and not twice on a re-render.
    expect(router.replace).toHaveBeenCalledWith(
      "/admin/ap/explorer?source=production&table=survey_submission",
      { scroll: false }
    );
    rerender(<ApExplorer />);
    await screen.findByText("Exported facts.csv. Exports are logged.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits for the role before it exports or refuses", async () => {
    const fetchMock = download();
    state.role = null;
    state.search = "source=production&table=survey_submission&export=1";
    const { rerender } = render(<ApExplorer />);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    // No notice either way: not "admins only" while the role is still unknown.
    expect(screen.queryByRole("status")).toBeNull();
    state.role = "admin";
    rerender(<ApExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("is for admins: shown as such on both pages, and nothing is fetched", async () => {
    state.role = "editor";
    state.path = "/admin/ap/sources";
    render(<ApSources />);
    const button = screen.getByRole("button", { name: /Export CSV/ });
    expect(button).toBeDisabled();
    expect(button.textContent).toBe("Export CSV · Admins only");
    cleanup();

    const fetchMock = download();
    state.path = "/admin/ap/explorer";
    state.search = "source=production&table=survey_submission&export=1";
    render(<ApExplorer />);
    await screen.findByText("Export CSV: admins only.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the data sources page as drawn", () => {
  it("lists the joins a table's own fields make, and drops the chip when there are none", () => {
    state.path = "/admin/ap/sources";
    render(<ApSources />);
    expect(screen.getByText("Joins").parentElement!.textContent).toBe("Joins app_user, survey");

    cleanup();
    state.search = "table=funnel_event";
    render(<ApSources />);
    expect(screen.queryByText("Joins")).toBeNull();
    expect(screen.getByText("Key").parentElement!.textContent).toBe(
      "Key visitor_id + day + event_type"
    );
  });

  it("names the tables it leaves out, Mira's among them", () => {
    state.path = "/admin/ap/sources";
    render(<ApSources />);
    // What isListed leaves out: the brain, Mira, the plumbing, the deletion log, and the licensed
    // questionnaire wording.
    // Every Mira table, not only her chats and labels; the switches named.
    expect(screen.getByText(/Not listed:/).textContent).toContain(
      "Not listed: the company brain’s own index, Mira’s tables (her numbers are on the Mira pages), the switches (system_flags), job plumbing (cron runs, rate limits, Slack), the log of deletion requests and the Libido Blueprint’s licensed questionnaire wording."
    );
  });

  it("lists the design's tables first, and keeps a closed table's buttons off", () => {
    state.path = "/admin/ap/sources";
    render(<ApSources />);
    const tables = within(screen.getByRole("navigation", { name: "Tables" }))
      .getAllByRole("button")
      .map((b) => b.getAttribute("title"));
    expect(tables).toEqual([
      "survey_submission",
      "funnel_event",
      "libido_blueprint_response",
      "admin_audit_log",
      "admin_submission_facts",
    ]);
    cleanup();
    state.search = "table=admin_audit_log";
    render(<ApSources />);
    expect(screen.queryByRole("link", { name: "Open raw data" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Export CSV/ })).toBeNull();
  });
});

// Round 4, 13 Dec 2026: the survey's "Sheets in the survey" card linked to system_flags, which the
// catalog leaves out; the explorer opened admin_submission_facts and the catalog survey_submission,
// without a word. Each now says it can't, and what it shows instead.
describe("a link to a table the catalog doesn't list", () => {
  it("says so in the explorer, and what it shows instead", () => {
    state.search = "source=production&table=system_flags";
    render(<ApExplorer />);
    expect(screen.getByText(/system_flags isn’t in the catalog/).textContent).toBe(
      "system_flags isn’t in the catalog, so the explorer can’t open it. It shows admin_submission_facts instead."
    );
  });

  it("says so on the data sources page, and what it shows instead", () => {
    state.path = "/admin/ap/sources";
    state.search = "source=production&table=system_flags";
    render(<ApSources />);
    expect(screen.getByText(/system_flags isn’t in the catalog/).textContent).toBe(
      "system_flags isn’t in the catalog. It shows survey_submission instead."
    );
  });

  it("says nothing for a table it has", () => {
    state.search = "source=production&table=funnel_event";
    render(<ApExplorer />);
    expect(screen.queryByText(/isn’t in the catalog/)).toBeNull();
  });
});
