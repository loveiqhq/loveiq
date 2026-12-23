import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("@shared/http/google-oauth", () => ({
  getGoogleAccessToken: vi.fn(async () => "test-access-token"),
  isGoogleConfigured: () => true,
  googleCredentialShape: () => "test",
  googleScopeHint: () => null,
  GA4_SCOPE: "ga4",
  SEARCH_CONSOLE_SCOPE: "gsc",
}));

vi.mock("@features/admin/server/supabase", () => ({
  // Never swept, so the real shouldSweep says a sweep is due.
  supabaseFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })),
}));

type Row = {
  source: string;
  source_id: string;
  title: string;
  body: string;
  meta: Record<string, unknown>;
};
let written: Row[] = [];
const syncSource = vi.fn(async (_source: string, rows: Row[], _opts?: { sweep?: boolean }) => {
  written = rows;
  return { rows: rows.length, swept: 0 };
});
vi.mock("@features/brain/server/ingest/upsert", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  recordSweep: vi.fn(async () => undefined),
  syncSource: (...a: Parameters<typeof syncSource>) => syncSource(...a),
}));
const swept = { sweep: true };
const notSwept = { sweep: false };

/** One GA4 row: dimension values, then metric values. */
const r = (dims: string[], metrics: number[]) => ({
  dimensionValues: dims.map((value) => ({ value })),
  metricValues: metrics.map((n) => ({ value: String(n) })),
});

let failSearch = false;
let failLinkClicks = false;
/** novutalent.com's GA4 property answers 500, as it would before the service account had access. */
let failNovutalent = false;
let truncateDays = false;
let truncateQueries = false;
/** The run's clock, as the cron passes it: flipped once a full page of queries is served. */
let outOfTime = false;

/** Answers each report by the dimensions it asks for, like GA4 and Search Console do. */
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: vi.fn(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as {
      dimensions: Array<{ name: string } | string>;
      dimensionFilter?: { filter?: { stringFilter?: { value?: string } } };
    };
    const dims = body.dimensions.map((d) => (typeof d === "string" ? d : d.name)).join(",");
    const novutalent =
      String(url).includes("properties/563588616") ||
      String(url).includes(encodeURIComponent("https://novutalent.com/"));
    const ok = (json: unknown) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => json,
      text: async () => "",
    });
    const bad = {
      ok: false,
      status: 500,
      headers: new Headers(),
      json: async () => ({}),
      text: async () => "boom",
    };
    if (novutalent) {
      if (failNovutalent && !String(url).includes("searchconsole")) return bad;
      if (String(url).includes("searchconsole")) {
        if (failSearch) return bad;
        return ok({
          rows:
            dims === "date"
              ? [{ keys: ["2026-11-11"], clicks: 0, impressions: 4, position: 9 }]
              : [{ keys: ["2026-11-11", "novutalent"], clicks: 0, impressions: 4 }],
        });
      }
      const leads = body.dimensionFilter?.filter?.stringFilter?.value === "generate_lead";
      const nrows: Record<string, unknown[]> = {
        date: leads
          ? [r(["20261111"], [2])]
          : [r(["20261110"], [3, 2, 2, 5, 2]), r(["20261111"], [4, 3, 1, 6, 3])],
        isoYearIsoWeek: [r(["202646"], [7, 4, 3, 11, 5])],
        yearMonth: [r(["202611"], [7, 4, 3, 11, 5])],
        "date,sessionDefaultChannelGroup": [
          r(["20261110", "Direct"], [3]),
          r(["20261111", "Referral"], [4]),
        ],
        "yearMonth,pagePath": [r(["202611", "/"], [10]), r(["202611", "/privacy"], [1])],
        "yearMonth,linkDomain": [r(["202611", "appliedpsychometrics.org"], [1])],
      };
      const found = nrows[dims] ?? [];
      return ok({ rows: found, rowCount: found.length });
    }
    if (String(url).includes("searchconsole")) {
      if (failSearch) return bad;
      // A full page, so queryGsc asks for another, which the run's clock then refuses.
      if (truncateQueries && dims === "date,query") {
        outOfTime = true;
        return ok({
          rows: Array.from({ length: 5000 }, () => ({
            keys: ["2026-10-02", "x"],
            clicks: 0,
            impressions: 1,
          })),
        });
      }
      return ok({
        rows:
          dims === "date"
            ? [
                { keys: ["2026-09-29"], clicks: 0, impressions: 0, position: 0 },
                { keys: ["2026-10-02"], clicks: 1, impressions: 20, position: 4 },
              ]
            : [
                { keys: ["2026-10-02", "applied psychometrics"], clicks: 1, impressions: 15 },
                { keys: ["2026-10-02", "psychometric screening"], clicks: 0, impressions: 5 },
              ],
      });
    }
    const rows: Record<string, unknown[]> = {
      date: [r(["20261001"], [9, 5, 5, 11, 4]), r(["20261002"], [7, 4, 2, 6, 3])],
      isoYearIsoWeek: [r(["202640"], [16, 7, 7, 17, 7])],
      yearMonth: [r(["202610"], [16, 7, 7, 17, 7])],
      "date,sessionDefaultChannelGroup": [
        r(["20261001", "Direct"], [6]),
        r(["20261001", "Referral"], [3]),
        r(["20261002", "Direct"], [7]),
      ],
      "yearMonth,pagePath": [r(["202610", "/"], [14]), r(["202610", "/imprint"], [3])],
      "yearMonth,linkDomain": [
        r(["202610", "loveiq.org"], [2]),
        r(["202610", "www.datenschutz-berlin.de"], [1]),
      ],
    };
    if (dims === "yearMonth,linkDomain" && failLinkClicks) return bad;
    // More rows than any page returns, so the report pages until its ceiling and stops short.
    if (dims === "date" && truncateDays) return ok({ rows: [rows.date![0]], rowCount: 1000 });
    const found = rows[dims] ?? [];
    return ok({ rows: found, rowCount: found.length });
  }),
}));

import { ingestCorporateSite } from "@features/brain/server/ingest/corporate";

const STAMP = "2026-10-04T03:00:00.000Z";
/** After novutalent.com's launch, for its own rows. */
const STAMP_NOV = "2026-11-12T03:00:00.000Z";
const byId = (id: string) => written.find((w) => w.source_id === id);

describe("the corporate website's traffic and searches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    written = [];
    failSearch = false;
    failLinkClicks = false;
    failNovutalent = false;
    truncateDays = false;
    truncateQueries = false;
    outOfTime = false;
  });

  it("writes everything under `corporate`, never ga4 or gsc, so neither sweep deletes the other", async () => {
    const result = await ingestCorporateSite(STAMP);
    expect(result).toMatchObject({ source: "corporate", rows: written.length });
    expect(new Set(written.map((w) => w.source))).toEqual(new Set(["corporate"]));
    // appliedpsychometrics.org keeps the ids it had before novutalent.com joined.
    const ap = written.filter((w) => !w.source_id.startsWith("novutalent.com/"));
    const novu = written.filter((w) => w.source_id.startsWith("novutalent.com/"));
    expect(ap.length).toBeGreaterThan(0);
    expect(novu.length).toBeGreaterThan(0);
    expect(ap.every((w) => w.meta.site === "appliedpsychometrics.org")).toBe(true);
    expect(novu.every((w) => w.meta.site === "novutalent.com")).toBe(true);
    expect(syncSource).toHaveBeenCalledWith("corporate", written, swept);
  });

  it("says whose site it is and that only consenting visitors are counted", async () => {
    await ingestCorporateSite(STAMP);
    const day = byId("ga4-day:2026-10-01");
    expect(day?.title).toBe("appliedpsychometrics.org website traffic — Thursday 1 October 2026");
    expect(day?.body).toContain("not LoveIQ");
    expect(day?.body).toContain("accepted analytics cookies");
    expect(day?.body).toContain("Sessions: 9 · Users: 5");
    expect(day?.body).toContain("Sessions by channel: Direct 6, Referral 3");
  });

  it("takes weekly and monthly users from GA4's own counts, not a sum of daily users", async () => {
    await ingestCorporateSite(STAMP);
    // Daily users are 5 + 4 = 9; the week's unique users are 7.
    expect(byId("ga4-week:2026-W40")?.body).toContain("Sessions: 16 · Users: 7");
    expect(byId("ga4-week:2026-W40")?.body).toContain("Direct 13, Referral 3");
    const month = byId("ga4-month:2026-10");
    expect(month?.body).toContain("Users: 7");
    expect(month?.body).toContain("October 2026 (2026-10), so far");
    expect(month?.body).toContain("Most-viewed pages: / 14 views, /imprint 3 views");
    // Every outside site is listed, LoveIQ first when it leads: the privacy page links out too.
    expect(month?.body).toContain(
      "Clicks out to other websites: loveiq.org 2, www.datenschutz-berlin.de 1"
    );
  });

  it("writes Search Console rows with their queries, and skips days with no impressions", async () => {
    await ingestCorporateSite(STAMP);
    expect(byId("gsc-day:2026-09-29")).toBeUndefined();
    const day = byId("gsc-day:2026-10-02");
    expect(day?.body).toContain("Google search clicks: 1 · Impressions: 20");
    expect(day?.body).toContain("Average position: 4.0");
    expect(day?.body).toContain("applied psychometrics 15, psychometric screening 5");
    expect(byId("gsc-month:2026-10")?.title).toBe(
      "appliedpsychometrics.org Google searches — October 2026"
    );
  });

  it("keeps the traffic and skips the sweep when Search Console fails, then reports it", async () => {
    failSearch = true;
    await expect(ingestCorporateSite(STAMP)).rejects.toThrow();
    expect(byId("ga4-day:2026-10-01")).toBeDefined();
    expect(written.some((w) => w.source_id.startsWith("gsc-"))).toBe(false);
    expect(syncSource).toHaveBeenCalledWith("corporate", written, notSwept);
  });

  it("keeps last night's traffic rows when a traffic report stopped before its last page", async () => {
    truncateDays = true;
    const result = await ingestCorporateSite(STAMP);
    expect(result).toMatchObject({
      source: "corporate",
      complete: false,
      sweepBlocked: true,
      swept: 0,
    });
    expect(syncSource).toHaveBeenCalledWith("corporate", written, notSwept);
    // Written from a partial report, these would overwrite complete rows from an earlier run.
    expect(written.some((w) => w.source_id.startsWith("ga4-"))).toBe(false);
    expect(byId("gsc-day:2026-10-02")).toBeDefined();
  });

  it("keeps last night's search rows when a search report stopped before its last page", async () => {
    truncateQueries = true;
    const result = await ingestCorporateSite(STAMP, () => outOfTime);
    expect(result).toMatchObject({ complete: false, sweepBlocked: true, swept: 0 });
    expect(syncSource).toHaveBeenCalledWith("corporate", written, notSwept);
    expect(written.some((w) => w.source_id.startsWith("gsc-"))).toBe(false);
    expect(byId("ga4-day:2026-10-01")).toBeDefined();
  });

  it("keeps last night's month rows when the click report could not be read", async () => {
    failLinkClicks = true;
    const result = await ingestCorporateSite(STAMP);
    // Not rewritten without the clicks, and not reported as zero clicks either.
    expect(byId("ga4-month:2026-10")).toBeUndefined();
    expect(byId("ga4-day:2026-10-01")).toBeDefined();
    expect(byId("ga4-week:2026-W40")).toBeDefined();
    expect(result).toMatchObject({ complete: false, sweepBlocked: true });
    expect(syncSource).toHaveBeenCalledWith("corporate", written, notSwept);
  });

  it("writes novutalent.com's traffic, leads and searches under ids of its own", async () => {
    await ingestCorporateSite(STAMP_NOV);
    const day = byId("novutalent.com/ga4-day:2026-11-11");
    expect(day?.title).toBe("novutalent.com website traffic — Wednesday 11 November 2026");
    expect(day?.body).toContain("recruiting brand of Applied Psychometrics");
    expect(day?.body).toContain("not LoveIQ");
    expect(day?.body).toContain("Sessions: 4 · Users: 3");
    expect(day?.body).toContain(
      "Leads (briefs sent from the form, and clicks on an email link to hr@novutalent.com): 2"
    );
    expect(day?.body).toContain("accepted analytics cookies");
    // No lead that day is a zero, not a missing line.
    expect(byId("novutalent.com/ga4-day:2026-11-10")?.body).toContain(
      "Leads (briefs sent from the form, and clicks on an email link to hr@novutalent.com): 0"
    );
    expect(byId("novutalent.com/ga4-week:2026-W46")?.body).toContain(
      "Leads (briefs sent from the form, and clicks on an email link to hr@novutalent.com): 2"
    );
    const month = byId("novutalent.com/ga4-month:2026-11");
    expect(month?.body).toContain("Most-viewed pages: / 10 views, /privacy 1 view");
    expect(month?.body).toContain(
      "Leads (briefs sent from the form, and clicks on an email link to hr@novutalent.com): 2"
    );
    const search = byId("novutalent.com/gsc-day:2026-11-11");
    expect(search?.title).toBe("novutalent.com Google searches — Wednesday 11 November 2026");
    expect(search?.body).toContain("Impressions: 4");
    expect(search?.body).toContain("Top search queries by impressions: novutalent 4");
    // A site without a lead event gets no lead line.
    expect(byId("ga4-day:2026-10-01")?.body).not.toContain("Leads");
  });

  it("still writes appliedpsychometrics.org when novutalent.com cannot be read, and holds the sweep", async () => {
    failNovutalent = true;
    await expect(ingestCorporateSite(STAMP_NOV)).rejects.toThrow();
    expect(byId("ga4-day:2026-10-01")).toBeDefined();
    expect(written.some((w) => w.source_id.startsWith("novutalent.com/"))).toBe(false);
    // Without the sweep, last night's novutalent.com rows survive.
    expect(syncSource).toHaveBeenCalledWith("corporate", written, notSwept);
  });
});
