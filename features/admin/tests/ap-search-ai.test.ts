import { beforeEach, describe, expect, it, vi } from "vitest";

const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));
vi.mock("@features/admin/server/ap/team", () => ({ teamUserIds: async () => new Set<number>() }));
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTHOG_MAX_ROWS: 1000,
  POSTGREST_MAX_ROWS: 1000,
}));

import type { Table } from "@features/admin/server/ap/common";
import { AI_SOURCES, type StartFact } from "@features/admin/server/ap/facts";
import {
  buildGlossary,
  buildSearchAi,
  countedVisits,
  fetchRobotFetches,
  fetchVisitReferrals,
  gscQueries,
  REFERRER_FROM,
  REFERRER_WHOLE_FROM,
  type RobotFetch,
  type VisitReferral,
} from "@features/admin/server/ap/search-ai";
import { fetchGlossary } from "@features/admin/server/ap/posthog";
import { fields } from "@features/admin/ui/ap/fields/traffic";
import { aiRobotPath } from "@shared/http/ai-robot";

const visit = (over: Partial<VisitReferral> = {}): VisitReferral => ({
  day: "2026-12-05",
  src: null,
  med: null,
  ref: null,
  camp: null,
  arm: "white_card",
  ...over,
});

const start = (over: Partial<StartFact> = {}): StartFact => ({
  day: "2026-12-05",
  known: true,
  src: null,
  med: null,
  ads: false,
  ref: "chatgpt.com",
  arm: "white_card",
  device: "iOS",
  finished: false,
  camp: null,
  term: null,
  cq: null,
  email: false,
  n: 1,
  ...over,
});

describe("AP Search & AI: what the visit log is asked for", () => {
  beforeEach(() => mockFetchAllRows.mockReset());

  it("reads only visits with a referrer, an AI source or an ai_ campaign, in a fixed order", async () => {
    mockFetchAllRows.mockResolvedValueOnce([
      {
        day: "2026-12-05",
        utm_source: "chatgpt.com",
        utm_medium: null,
        referrer_host: null,
        utm_campaign: null,
        landing_variant: "white_card",
      },
    ]);
    const rows = await fetchVisitReferrals("2026-12-01", "2026-12-07", [
      "chatgpt.com",
      "claude.ai",
    ]);
    expect(rows).toEqual([visit({ src: "chatgpt.com" })]);
    const path = String(mockFetchAllRows.mock.calls[0]![0]);
    expect(path).toContain("/rest/v1/funnel_event?");
    expect(path).toContain("event_type=eq.unique_visitor");
    expect(path).toContain("day=gte.2026-12-01&day=lte.2026-12-07");
    expect(path).toContain(
      "or=(referrer_host.not.is.null,utm_source.in.(chatgpt.com,claude.ai),utm_campaign.like.ai_*)"
    );
    expect(path).toContain("order=day.asc,visitor_id.asc");
    // Only the visit rows' public columns are asked for: no visitor id.
    expect(path).not.toMatch(/select=[^&]*visitor_id/);
  });

  it("is null when the visit log can't be read, never an empty list", async () => {
    mockFetchAllRows.mockResolvedValueOnce(null);
    expect(await fetchVisitReferrals("2026-12-01", "2026-12-07", [...AI_SOURCES])).toBeNull();
  });

  it("reads robot fetches per day, robot and page, in a fixed order", async () => {
    mockFetchAllRows.mockResolvedValueOnce([]);
    expect(await fetchRobotFetches("2026-12-04", "2026-12-07")).toEqual([]);
    expect(String(mockFetchAllRows.mock.calls[0]![0])).toBe(
      "/rest/v1/ai_robot_fetch?select=day,robot,path,fetches&day=gte.2026-12-04&day=lte.2026-12-07&order=day.asc,robot.asc,path.asc"
    );
  });
});

describe("AP Search & AI: which visits count", () => {
  it("leaves out our own probes and pay to start's visits, and sorts the rest by where from", () => {
    const kinds = countedVisits(
      [
        visit({ src: "chatgpt.com" }),
        visit({ ref: "perplexity.ai" }),
        visit({ ref: "www.google.com" }),
        visit({ ref: "duckduckgo.com" }),
        // Google Ads' own tag is never organic search, whatever the referrer.
        visit({ src: "google", ref: "www.google.com" }),
        // A tagged visit's referrer is not read.
        visit({ src: "newsletter", ref: "chatgpt.com" }),
        visit({ src: "prod-verification", ref: "www.google.com" }),
        visit({ med: "probe", ref: "chatgpt.com" }),
        visit({ ref: "chatgpt.com", arm: "pay_to_start" }),
        visit({ ref: "chatgpt.com", day: "2026-12-01" }),
      ],
      "2026-12-04",
      "2026-12-07"
    ).map((v) => v.kind);
    expect(kinds).toEqual(["ai", "ai", "organic_search", "organic_search", "google_ads", "email"]);
  });
});

describe("AP Search & AI: the section", () => {
  const robots: RobotFetch[] = [
    { day: "2026-12-04", robot: "GPTBot", path: "/", fetches: 10 },
    { day: "2026-12-04", robot: "ClaudeBot", path: "/glossary/anxious-attachment", fetches: 4 },
    { day: "2026-12-08", robot: "GPTBot", path: "/glossary/anxious-attachment", fetches: 6 },
    // Before the counter began: never in the range's figures.
    { day: "2026-11-30", robot: "GPTBot", path: "/", fetches: 99 },
  ];
  const base = {
    from: "2026-12-04",
    to: "2026-12-10",
    blocked: null,
    referrals: [
      visit({ src: "chatgpt.com" }),
      visit({ ref: "chat.openai.com", day: "2026-12-06" }),
      visit({ ref: "www.google.com" }),
      visit({ ref: "www.google.com", day: "2026-12-06" }),
      visit({ ref: "www.bing.com" }),
      visit({ src: "prod-e2e-check", ref: "www.google.com" }),
    ],
    starts: [
      start({ n: 2 }),
      start({ ref: "www.google.com", src: null, n: 3, finished: true }),
      // The team's own probes are never counted.
      start({ src: "verify", ref: "www.google.com", n: 50 }),
    ],
    startsOf: (keep: (s: StartFact) => boolean) =>
      base.starts.filter(keep).reduce((n, s) => n + s.n, 0),
    startsWhy: null,
    landings: null,
    robots,
    queries: { why: "x" },
  };
  const rowsOf = (t: Table | null) => t?.rows.map((r) => [r.label, ...r.values]);

  it("counts visits, starts and finishes per search engine and AI host, as the rest of AP reads them", () => {
    const v = buildSearchAi({ ...base });
    // Starts: chatgpt's 2 (a start's src is empty and its referrer chatgpt.com). The probe is out.
    expect(rowsOf(v.visits.table)).toEqual([
      ["google.com · Search", 2, 3, 3],
      // Equal visits: search before AI, then by name.
      ["bing.com · Search", 1, 0, 0],
      ["chat.openai.com · AI", 1, 0, 0],
      ["chatgpt.com · AI", 1, 2, 0],
    ]);
    expect(v.visits.table!.note).toContain(
      "the visit log keeps the referring site from 10:57 on 4 Dec 2026"
    );
    expect(v.visits.table!.note).toContain("reads as Direct");
    expect(v.visits.table!.note).toContain("over the whole range");
    // Before 4 Dec no visit's referrer was kept: the note never sends the reader to an old channel.
    expect(v.visits.table!.note).not.toContain("old channel");
  });

  it("names the Google app on Android by name, not by its package's long id", () => {
    const v = buildSearchAi({
      ...base,
      referrals: [visit({ ref: "com.google.android.googlequicksearchbox" })],
      starts: [],
    });
    expect(rowsOf(v.visits.table)).toEqual([["Google app (Android) · Search", 1, 0, 0]]);
  });

  it("puts robot fetches in a week-by-week table, per page and per robot, and not into visits", () => {
    const v = buildSearchAi({ ...base });
    // Weeks of 30 Nov and 7 Dec; the fetch before 4 Dec is cut out.
    expect(v.robotPages.table!.columns.map((c) => c.label)).toEqual([
      "Page",
      "Week of 30 Nov",
      "Week of 7 Dec",
      "Total",
    ]);
    expect(rowsOf(v.robotPages.table)).toEqual([
      ["/", 10, 0, 10],
      ["/glossary/anxious-attachment", 4, 6, 10],
    ]);
    expect(rowsOf(v.robots.table)).toEqual([
      ["GPTBot", 10, 6, 16],
      ["ClaudeBot", 4, 0, 4],
    ]);
    // The tables keep 4 Dec's part day, and say so.
    expect(v.robotPages.table!.note).toContain(
      "Counted from 10:57 on 4 Dec 2026, so that day is a part day."
    );
    // The two rates are over whole days only, 5 to 10 Dec: 6 fetches and 2 AI visits in 6 days.
    expect(v.kpis.robotFetchesPerWeek).toBe(7);
    expect(v.kpis.aiVisitsPerWeek).toBe(2.3);
    expect(v.kpiNote).toBe(
      "Counted over 5 Dec to 10 Dec, the whole days since the counting began at 10:57 on 4 Dec 2026."
    );
    // No robot fetch is among the visits.
    expect(v.visits.table!.rows.some((r) => /bot/i.test(r.label))).toBe(false);
  });

  it("counts the KPIs over whole days from 5 Dec 2026 only, and says so", () => {
    const v = buildSearchAi({
      ...base,
      from: "2026-11-27",
      referrals: [...base.referrals, visit({ src: "chatgpt.com", day: "2026-11-30" })],
    });
    // The visit log and the robot counter began at 10:57 on 4 Dec 2026 (#841): a part day.
    expect(REFERRER_FROM).toBe("2026-12-04");
    expect(REFERRER_WHOLE_FROM).toBe("2026-12-05");
    // The 30 Nov visit is tagged, so the table shows it; the weekly figure is over 5 to 10 Dec.
    expect(v.visits.table!.rows.find((r) => r.label === "chatgpt.com · AI")!.values[0]).toBe(2);
    expect(v.kpis.aiVisitsPerWeek).toBe(2.3);
    expect(v.kpiNote).toContain("the whole days since the counting began at 10:57 on 4 Dec 2026");
    expect(v.robotPages.table!.note).toContain("Counted from 10:57 on 4 Dec 2026");
    // A range that ends before it has neither.
    const early = buildSearchAi({ ...base, from: "2026-11-20", to: "2026-11-30" });
    expect(early.kpis).toEqual({ aiVisitsPerWeek: null, robotFetchesPerWeek: null });
    expect(early.robotPages.why).toMatch(/counted from 10:57 on 4 Dec 2026/);
    expect(early.kpiNote).toMatch(/whole days from 5 Dec 2026/);
    // A range that ends on the part day shows its fetches, but no rate built on part of a day.
    const partDay = buildSearchAi({ ...base, from: "2026-12-01", to: "2026-12-04" });
    expect(rowsOf(partDay.robots.table)).toEqual([
      ["GPTBot", 10, 10],
      ["ClaudeBot", 4, 4],
    ]);
    expect(partDay.kpis).toEqual({ aiVisitsPerWeek: null, robotFetchesPerWeek: null });
    expect(partDay.kpiNote).toMatch(/pick a range that reaches 5 Dec\.$/);
    // A range of whole days says nothing about 4 Dec.
    const whole = buildSearchAi({ ...base, from: "2026-12-05" });
    expect(whole.kpiNote).toBe("Counted over 5 Dec to 10 Dec.");
    expect(whole.robotPages.table!.note).not.toContain("4 Dec");
    expect(whole.kpis.robotFetchesPerWeek).toBe(7);
  });

  it("is blank, with the reason, where a part can't be read", () => {
    const v = buildSearchAi({ ...base, referrals: null, robots: null });
    expect(v.visits).toEqual({ table: null, why: "The visit log could not be read just now." });
    expect(v.robotPages.why).toBe("AI-robot fetches could not be read just now.");
    expect(v.kpis).toEqual({ aiVisitsPerWeek: null, robotFetchesPerWeek: null });
    expect(v.landingsAi.why).toBe("PostHog was not read for this range.");
    expect(v.queries).toEqual({ table: null, why: "x" });
  });

  it("leaves the whole section blank under a narrowing filter", () => {
    const v = buildSearchAi({ ...base, blocked: "This is of all traffic." });
    expect(v.blocked).toBe("This is of all traffic.");
    expect(v.visits.table).toBeNull();
    expect(v.robotPages.table).toBeNull();
  });

  it("sorts PostHog's landing pages by kind, collapses a reader's page, and keeps the busiest ten", () => {
    const g = (over: object, path: string, sessions: number) => ({
      src: null,
      med: null,
      ads: false,
      fb: false,
      ref: null,
      path,
      sessions,
      ...over,
    });
    const v = buildSearchAi({
      ...base,
      landings: {
        ok: true,
        value: [
          g({ ref: "chatgpt.com" }, "/glossary/anxious-attachment", 5),
          g({ src: "chatgpt.com" }, "/glossary/anxious-attachment", 3),
          g({ ref: "perplexity.ai" }, "/report/abcSECRETtoken", 2),
          g({ ref: "www.google.com" }, "/", 7),
          g({ ref: "www.google.com" }, "/report/zzzSECRET", 1),
          // Google Ads and an email click are neither.
          g({ ads: true, src: "google", med: "cpc" }, "/", 40),
          g({ src: "newsletter" }, "/", 9),
        ],
      },
    });
    expect(rowsOf(v.landingsAi.table)).toEqual([
      ["/glossary/anxious-attachment", 8, 0.8],
      ["/report/*", 2, 0.2],
    ]);
    expect(rowsOf(v.landingsSearch.table)).toEqual([
      ["/", 7, 0.875],
      ["/report/*", 1, 0.125],
    ]);
    expect(JSON.stringify(v)).not.toContain("SECRET");
  });

  it("shows PostHog's failure as its reason", () => {
    const v = buildSearchAi({ ...base, landings: { ok: false, error: "PostHog down" } });
    expect(v.landingsAi.why).toBe("PostHog down");
  });

  it("lists Search Console's searches by clicks, position weighted by times shown", () => {
    const rows = gscQueries([
      { query: "sexual archetype test", clicks: 4, impressions: 100, position: 3 },
      { query: "sexual archetype test", clicks: 2, impressions: 300, position: 7 },
      { query: "love language", clicks: 9, impressions: 50, position: 1.5 },
      { query: "", clicks: 99, impressions: 1, position: 1 },
    ]);
    expect(rows).toEqual([
      { query: "sexual archetype test", clicks: 6, impressions: 400, position: 6 },
      { query: "love language", clicks: 9, impressions: 50, position: 1.5 },
    ]);
    const v = buildSearchAi({ ...base, queries: { rows } });
    expect(rowsOf(v.queries.table)).toEqual([
      ["love language", 9, 50, 1.5],
      ["sexual archetype test", 6, 400, 6],
    ]);
  });
});

describe("AP Glossary: what PostHog is asked", () => {
  it("counts each day's visits once, and never takes a visit with no page view for a term", async () => {
    mockHogql.mockImplementation(async (q: string) => ({
      ok: true,
      rows: /GROUP BY sid/.test(q)
        ? [["2026-12-05", "libido", 2, 1]]
        : /GROUP BY d, slug/.test(q)
          ? [["2026-12-05", "libido", 4, 3]]
          : [["2026-12-05", 9, 5]],
    }));
    const r = await fetchGlossary("2026-12-05", "2026-12-11");
    expect(r).toEqual({
      ok: true,
      value: {
        views: [{ day: "2026-12-05", slug: "libido", views: 4, visits: 3 }],
        days: [{ day: "2026-12-05", views: 9, visits: 5 }],
        firsts: [{ day: "2026-12-05", slug: "libido", visits: 2, started: 1 }],
      },
    });
    const queries = mockHogql.mock.calls.map((c) => String(c[0]));
    // A day's visits are its own distinct count, not the terms' visits added up.
    const days = queries.find((q) => /GROUP BY d\s/.test(q) && !/GROUP BY d, slug/.test(q))!;
    expect(days).toContain("uniqExact($session_id) AS visits");
    // A visit whose survey_started came with no page view has a NULL first page, which HogQL's
    // != keeps: it read as a term on 1 Jan 1970 (12 Dec 2026, 2 visits in Last 7 days).
    const firsts = queries.find((q) => /GROUP BY sid/.test(q))!;
    expect(firsts).toContain(
      "extract(coalesce(argMinIf(properties.$pathname, timestamp, event = '$pageview'), ''),"
    );
  });
});

describe("AP Glossary block", () => {
  const read = {
    ok: true as const,
    value: {
      views: [
        { day: "2026-12-05", slug: "anxious-attachment", views: 10, visits: 8 },
        { day: "2026-12-05", slug: "libido", views: 3, visits: 3 },
        { day: "2026-12-06", slug: "anxious-attachment", views: 5, visits: 4 },
      ],
      // Two of 5 Dec's visits read both terms: 11 visits by term, 9 visits.
      days: [
        { day: "2026-12-05", views: 13, visits: 9 },
        { day: "2026-12-06", views: 5, visits: 4 },
      ],
      firsts: [
        { day: "2026-12-05", slug: "anxious-attachment", visits: 6, started: 3 },
        { day: "2026-12-06", slug: "anxious-attachment", visits: 2, started: 0 },
        { day: "2026-12-06", slug: "libido", visits: 1, started: 1 },
      ],
    },
  };
  const rowsOf = (t: Table | null) => t?.rows.map((r) => [r.label, ...r.values]);

  it("counts views and visits per term and day, and the share of first-page visits that started the survey", () => {
    const g = buildGlossary({ blocked: null, read });
    expect(rowsOf(g.byTerm)).toEqual([
      ["anxious-attachment", 15, 12, 8, 3 / 8],
      ["libido", 3, 3, 1, 1],
    ]);
    expect(rowsOf(g.byDay)).toEqual([
      ["5 Dec", 13, 9, 6, 0.5],
      ["6 Dec", 5, 4, 3, 1 / 3],
    ]);
    expect(g.byDay!.note).toContain("a start on a later visit isn't counted");
  });

  it("says why, rather than showing zeros, when PostHog or the filters leave nothing", () => {
    expect(buildGlossary({ blocked: "filter", read }).byTerm).toBeNull();
    expect(buildGlossary({ blocked: null, read: null }).why).toBe(
      "PostHog was not read for this range."
    );
    expect(buildGlossary({ blocked: null, read: { ok: false, error: "down" } }).why).toBe("down");
    // A day with no first-page visit has no rate, never 0%.
    const none = buildGlossary({
      blocked: null,
      read: { ok: true, value: { views: read.value.views.slice(0, 1), days: [], firsts: [] } },
    });
    expect(none.byTerm!.rows[0]!.values[3]).toBeNull();
  });
});

describe("AP Search & AI: the info cards", () => {
  it("define every figure the new columns and headings name", () => {
    const keys = [
      "traffic.aiVisits",
      "traffic.searchAi",
      "traffic.aiVisitsWeek",
      "traffic.robotFetchesWeek",
      "traffic.saVisits",
      "traffic.saStarts",
      "traffic.saFinished",
      "traffic.saLanding",
      "traffic.saRobotFetches",
      "traffic.saQueryClicks",
      "traffic.glossary",
      "traffic.glossaryViews",
      "traffic.glossaryStart",
    ];
    for (const k of keys) expect(fields[k], k).toBeDefined();
  });

  it("say from which day the visit log keeps referrers and campaigns, and that ChatGPT reads as Direct", () => {
    const text = (k: string) => JSON.stringify(fields[k]);
    // From 10:57 on 4 Dec 2026 (#841), so the first whole day is 5 Dec.
    for (const k of ["traffic.searchAi", "traffic.aiVisits", "traffic.saVisits"]) {
      expect(text(k), k).toContain("10:57 on 4 Dec 2026");
      expect(text(k), k).not.toContain("old channel");
    }
    expect(text("traffic.aiVisits")).toContain("before 5 Dec 2026");
    for (const k of ["traffic.aiVisitsWeek", "traffic.robotFetchesWeek"]) {
      expect(text(k), k).toContain("whole days from 5 Dec 2026");
      expect(text(k), k).toContain("DATE '2026-12-05'");
    }
    expect(text("traffic.searchAi")).toContain("reads as Direct");
    expect(text("traffic.glossary")).toContain("PostHog");
    expect(text("traffic.robotFetchesWeek")).toContain("never counted as one");
  });

  it("date pay to start's retirement wherever the new cards name it", () => {
    // Their own words (the shared table notes are dated where they are written).
    const words = (k: string) => `${fields[k]!.what} ${fields[k]!.caveat ?? ""}`;
    const named = Object.keys(fields).filter(
      (k) => /^traffic\.(ai|sa|searchAi|robot|glossary)/.test(k) && /pay to start/i.test(words(k))
    );
    expect(named).toEqual(["traffic.aiVisits", "traffic.saVisits"]);
    for (const k of named) expect(words(k), k).toMatch(/retired (on )?27 Nov 2026/);
  });
});

// Round 4's numbers check (13 Dec 2026): the landing pages card mixed search and AI visits and
// wrote each report link apart; the starts and finished cards gave one total for every source.
describe("the Search & AI section's cards", () => {
  it("split the landing pages by kind and write a reader's page as its route, as the page does", () => {
    const text = fields["traffic.saLanding"]!.query.text;
    expect(text).toContain("LIMIT 10 BY kind");
    expect(text).toContain(
      "round(100 * visits / sum(visits) OVER (PARTITION BY kind), 1) AS share_pct"
    );
    // The page's rules, from the same names classifySource reads.
    expect(text).toContain(
      `src IN (${[...AI_SOURCES].map((n) => `'${n}'`).join(", ")}) OR match(ref,`
    );
    // A page as aiRobotPath writes it, from the card's own patterns.
    const prefix = /match\(path, '(\^\([^']+\))\$'\), path,/.exec(text)![1]!;
    const page = /match\(path, '(\^\/\[[^']+\$)'\) AND path NOT LIKE '%\.\.%'/.exec(text)![1]!;
    const route = (p: string) => {
      if (new RegExp(`${prefix}$`).test(p)) return p;
      const m = new RegExp(prefix).exec(p);
      if (m) return `${m[1]}/*`;
      return new RegExp(page).test(p) && !p.includes("..") && !p.includes("//") ? p : "(other)";
    };
    for (const p of [
      "/",
      "/report",
      "/report/rpt_abcdefghij0123456789",
      "/reports/x",
      "/survey/2",
      "/glossary/aftercare",
      "/a..b",
      "/a//b",
      "/%7E",
    ])
      expect(route(p), p).toBe(aiRobotPath(p));
  });

  it("count each search engine's and AI assistant's starts and finished surveys per site", () => {
    for (const k of ["traffic.saStarts", "traffic.saFinished"]) {
      const text = fields[k]!.query.text.replace(/\s+/g, " ");
      expect(text, k).toContain(
        "SELECT host, kind, count(*) AS survey_starts, count(*) FILTER (WHERE finished) AS finished"
      );
      expect(text, k).toContain("GROUP BY host, kind");
      expect(text, k).toContain("THEN 'Search' WHEN src IN (");
    }
  });
});
