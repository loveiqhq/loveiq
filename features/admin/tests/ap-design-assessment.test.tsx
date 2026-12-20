// @vitest-environment jsdom
// The Assessment A dashboard as Marcus's design and the 21 Oct 2026 call have it: the header
// names the preset, the tiles' notes, the renamed figures, and an info card on every figure.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildDashboard, rangeText } from "@features/admin/server/ap/assessment";
import { head } from "@features/admin/server/ap/common";
import type { QuoteFact } from "@features/admin/server/ap/facts";
import { parseFilters } from "@features/admin/server/ap/filters";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { SURVEY_2_TOTAL_QUESTIONS } from "@features/survey/server/utils";

import { factsFixture, sub } from "./ap-fixtures";

const TODAY = "2026-10-13";
const now = new Date("2026-10-13T10:00:00Z");
const filters = parseFilters({ period: "custom", from: "2026-10-01", to: "2026-10-07" }, TODAY);
const facts = factsFixture();
/** Ad spend recorded for every day of both weeks: €40 and €60 in the range. */
const ad = {
  byDay: new Map([
    ["2026-09-26", 50.4],
    ["2026-10-02", 40],
    ["2026-10-03", 60],
  ]),
  from: "2026-04-24",
  to: "2026-10-12",
};
/** The week before, from 18 Sep on (its starts complete), with one sale of its own. */
const lastWeek = factsFixture({
  from: "2026-09-24",
  to: "2026-09-30",
  visits: [{ day: "2026-09-25", arm: "white_card", src: null, n: 150 }],
  starts: [],
  subs: [sub({ id: 31, day: "2026-09-25", at: "2026-09-25T10:00:00Z" })],
  money: [{ ...facts.money[0]!, sid: 31, day: "2026-09-25", amount: 25 }],
});
/** An earlier week whose unfinished starts were only partly kept (before 18 Sep 2026). */
const early = factsFixture({ from: "2026-09-10", to: "2026-09-16", money: [] });

const dashboard = (over: Partial<Parameters<typeof buildDashboard>[0]> = {}) =>
  buildDashboard({
    facts,
    previous: lastWeek,
    ad,
    filters,
    today: TODAY,
    now,
    newReturning: null,
    ...over,
  });
const tile = (d: ReturnType<typeof dashboard>, key: string) => d.tiles.find((t) => t.key === key)!;

describe("the header's range", () => {
  const text = (q: Record<string, string>, today = "2026-10-21") => {
    const f = parseFilters(q, today);
    return rangeText(f, head(f, today, new Date(`${today}T10:00:00Z`)).compare);
  };

  it("names the preset, as drawn, and gives dates only for a custom range", () => {
    expect(text({ period: "30d" })).toBe("last 30 days vs previous 30");
    expect(text({ period: "7d" })).toBe("last 7 days vs previous 7");
    expect(text({ period: "90d" })).toBe("last 90 days vs previous 90");
    expect(text({ period: "today" })).toBe("today");
    expect(text({ period: "custom", from: "2026-10-01", to: "2026-10-07" })).toBe(
      "1 Oct – 7 Oct 2026 vs 24 Sep – 30 Sep 2026"
    );
  });

  it("says no 'vs' where nothing is compared", () => {
    // Last 12 months starts where the records do: its comparison is before them.
    expect(text({ period: "12m" })).toBe("last 12 months");
    expect(text({ period: "12m" }, "2027-06-01")).toBe("last 12 months vs previous 12 months");
    // A custom range running to today is not compared.
    expect(text({ period: "custom", from: "2026-10-14", to: "2026-10-21" })).toBe(
      "14 Oct – 21 Oct 2026"
    );
  });

  it("travels with the payload", () => {
    expect(dashboard().rangeText).toBe("1 Oct – 7 Oct 2026 vs 24 Sep – 30 Sep 2026");
  });
});

describe("the header", () => {
  it("counts everyone's survey: Survey 2.0's questions since it won its test", () => {
    expect(dashboard().questions).toBe(SURVEY_2_TOTAL_QUESTIONS);
  });
});

describe("the tiles", () => {
  it("call revenue over submissions what it is", () => {
    expect(tile(dashboard(), "rev-sub").label).toBe("€ rev. per survey submission");
    expect(tile(dashboard(), "complete-cvr").label).toBe("Survey submission CVR");
  });

  it("CAC: the earlier figure in whole euros, no spend, and the line named as drawn", () => {
    const cac = tile(dashboard(), "cac");
    // €100 over one payer now; €50.40 over one the week before.
    expect(cac).toMatchObject({ value: 100, prev: 50.4, foot: "vs €50" });
    expect(cac.foot).not.toMatch(/spend/);
    expect(cac.trend).toMatch(/ · line: € per submission$/);
    // With no comparison, it says what the figure is.
    expect(tile(dashboard({ previous: null }), "cac").foot).toBe(
      "Google Ads spend ÷ paying customers"
    );
  });

  it("start CVR says in grey why there is no comparison, never a bare change", () => {
    const blanked = tile(dashboard({ previous: early }), "start-cvr");
    expect(blanked.prev).toBeNull();
    expect(blanked.foot).toBe("No comparison: earlier starts incomplete · 14 starts");
    // Against a week whose starts are whole, the change stands and the note is the count.
    const compared = tile(dashboard(), "start-cvr");
    expect(compared.prev).not.toBeNull();
    expect(compared.foot).toBe("14 starts");
  });

  it("each have an info card, with this range's figures and the weekly line's tile", () => {
    const d = dashboard();
    expect(d.tiles.map((t) => t.info)).toEqual([
      "assessment.visits",
      "assessment.start-cvr",
      "assessment.submission-cvr",
      "assessment.pay-cvr",
      "assessment.rev-visit",
      "assessment.rev-sub",
      "assessment.revenue",
      "assessment.aov",
      "assessment.cac",
      "assessment.open-rate",
    ]);
    for (const t of d.tiles) expect(FIELDS[t.info], t.info).toBeDefined();
    // A rate shows its parts as the page prints them; a count, just its value.
    expect(tile(d, "start-cvr").worked).toEqual({ num: "14", den: "220", value: "6.4%" });
    expect(tile(d, "cac").worked).toEqual({ num: "€100.00", den: "1", value: "€100" });
    expect(tile(d, "visits").worked).toEqual({ value: "220" });
    // A blank figure has none.
    const tablets = dashboard({ filters: { ...filters, device: "tablet" } });
    expect(tile(tablets, "pay-cvr").worked).toBeUndefined();
  });
});

describe("the journey, scorecard and sources", () => {
  it("give every figure an info card; the KPIs nothing measures have none", () => {
    const d = dashboard();
    expect(d.journey.map((j) => j.info ?? null)).toEqual([
      "assessment.step-visits",
      null,
      "assessment.step-start",
      "assessment.step-submitted",
      "assessment.step-gate",
      "assessment.step-paid-gate",
      "assessment.step-opened",
      "assessment.step-paywall",
      "assessment.step-full",
    ]);
    expect(d.journey[2]!.worked).toEqual({ value: "14" });
    const measured = d.scorecard.filter((r) => r.value !== null);
    expect(measured.length).toBeGreaterThan(5);
    for (const r of measured) expect(FIELDS[r.info ?? ""], r.label).toBeDefined();
    for (const r of d.scorecard.filter((x) =>
      /Patient Hub|Cross-sell|Intervention|NPS/.test(x.label)
    ))
      expect(r.info).toBeUndefined();
    expect(d.scorecard.find((r) => r.label === "ROAS")!.worked).toEqual({
      num: "€6.99",
      den: "€100.00",
      value: "0.07",
    });
    expect(d.sources.columns.slice(1).map((c) => c.info)).toEqual([
      "assessment.src-visitors",
      "assessment.src-share",
      "assessment.src-subs",
      "assessment.src-cvr",
      "assessment.src-per-visit",
    ]);
  });
});

// From 27 Oct 2026 a finisher meets the pre-unlock page before their report: most pay there,
// and its view is no report open (production, 12 Nov – 11 Dec 2026: 312 of 332 saw it, 30 of the
// 31 payers paid on it, 1 bought the full report).
describe("the journey around the pre-unlock page", () => {
  const TODAY_NOV = "2026-11-12";
  const nov = parseFilters({ period: "custom", from: "2026-11-02", to: "2026-11-08" }, TODAY_NOV);
  const paid = (amount: number, plan: string): [number, number, string] => [
    Date.parse("2026-11-03T12:00:00Z") / 1000,
    amount,
    plan,
  ];
  const finisher = (id: number, day: string, over: Parameters<typeof sub>[0] = {}) =>
    sub({ id, day, at: `${day}T10:00:00Z`, openedAt: null, ...over });
  const novFacts = factsFixture({
    from: "2026-11-02",
    to: "2026-11-08",
    asOf: TODAY_NOV,
    visits: [{ day: "2026-11-02", arm: "video", src: null, n: 400 }],
    starts: [],
    subs: [
      // Saw the page and paid on it, then read and met the report's paywall.
      finisher(1, "2026-11-03", {
        paidAt: "2026-11-03T12:00:00Z",
        pays: [paid(1.99, "initial")],
        openedAt: "2026-11-03T12:00:00Z",
        paywallAt: "2026-11-03T12:05:00Z",
      }),
      // Saw it and left.
      finisher(2, "2026-11-03"),
      // Saw it, came in with the gift (no sale) and bought the full report.
      finisher(3, "2026-11-04", {
        paidAt: "2026-11-05T12:00:00Z",
        pays: [paid(29.99, "full_report")],
        full: true,
        openedAt: "2026-11-04T12:00:00Z",
        paywallAt: "2026-11-04T12:05:00Z",
      }),
      // Bought on pay to start's page before the survey: never met the page.
      finisher(4, "2026-11-04", {
        pts: true,
        paidAt: "2026-11-01T12:00:00Z",
        pays: [paid(1.99, "initial")],
        openedAt: "2026-11-04T12:00:00Z",
      }),
    ],
    money: [],
  });
  const journey = (over: Partial<Parameters<typeof buildDashboard>[0]> = {}) =>
    dashboard({
      facts: novFacts,
      previous: null,
      filters: nov,
      today: TODAY_NOV,
      now: new Date(`${TODAY_NOV}T10:00:00Z`),
      gateSeen: new Set([1, 2, 3]),
      ...over,
    });
  const step = (d: ReturnType<typeof dashboard>, n: number) => d.journey.find((j) => j.n === n)!;

  it("counts who saw the page and who paid on it, apart from the full report", () => {
    const d = journey();
    expect(d.journey.map((j) => j.label)).toEqual([
      "Site visits",
      "Assessment page",
      "Survey start",
      "Submitted",
      "Saw the pre-unlock page",
      "Paid on the pre-unlock page",
      "Report opened",
      "Paywall reached",
      "Bought the full report",
    ]);
    expect(step(d, 5)).toMatchObject({ value: 3, step: "75.0% of submits" });
    // Of the three who saw it, one paid on it: not the pay-to-start buyer, not the €0 gift.
    expect(step(d, 6)).toMatchObject({ value: 1, step: "33.3% of those who saw it" });
    // Every payer reached the paywall; one of the three bought the full report there.
    expect(step(d, 8)).toMatchObject({ value: 3 });
    expect(step(d, 9)).toMatchObject({ value: 1, step: "33.3% of paywall" });
    // The payers are counted on the Payment page, never this page's own price table.
    for (const n of [5, 6, 9]) expect(step(d, n).href).toBe("payment#payment-types");
    // A buyer on pay to start's page is in neither paid step: the note says so.
    expect(d.journeyNote).toBe(
      "One finisher paid only on Pay to start's page (retired 27 Nov 2026), before the survey, so neither step 6 nor step 9 counts them."
    );
  });

  it("says the page's viewers couldn't be read, and still counts the payments made on it", () => {
    const d = journey({ gateSeen: null });
    expect(step(d, 5)).toMatchObject({ value: null, step: "couldn't be read just now" });
    expect(step(d, 6)).toMatchObject({ value: 1, step: "— of those who saw it" });
  });

  it("is blank before the page went on, and a range reaching back takes its share from 27 Oct", () => {
    const early = dashboard();
    expect(step(early, 5)).toMatchObject({ value: null, step: "on from 27 Oct 2026" });
    expect(step(early, 6)).toMatchObject({ value: null, step: "on from 27 Oct 2026" });
    const span = parseFilters(
      { period: "custom", from: "2026-10-20", to: "2026-11-08" },
      TODAY_NOV
    );
    const d = journey({
      filters: span,
      facts: {
        ...novFacts,
        from: "2026-10-20",
        subs: [...novFacts.subs, finisher(5, "2026-10-21")],
      },
    });
    expect(step(d, 5)).toMatchObject({ value: 3, step: "75.0% of submits from 27 Oct" });
  });

  it("calls the first step what it counts: visits to every page, the Traffic page's", () => {
    expect(step(journey(), 1)).toMatchObject({
      label: "Site visits",
      value: 400,
      step: "every page · each browser once a day",
      href: "traffic",
    });
  });
});

describe("the cards since the pre-unlock page", () => {
  const sqlOnly = (q: string) => q.replace(/--.*$/gm, "");

  it("no longer call the open rate a health check, nor a payment the free report's sale", () => {
    const open = FIELDS["assessment.open-rate"]!;
    expect(`${open.what} ${open.caveat}`).not.toMatch(/health check|Nearly everyone/);
    expect(open.what).toMatch(/pre-unlock page/);
    const pay = FIELDS["assessment.pay-cvr"]!;
    expect(pay.what).not.toMatch(/free report sells/);
    expect(pay.caveat).toMatch(/the Payment page's Payment CVR counts people/);
  });

  it("say where a finisher's tier comes from: their quote, else their survey's country", () => {
    const subs = FIELDS["assessment.submission-cvr"]!.tables.find(
      (t) => t.table === "survey_submission"
    )!;
    expect(subs.filters).not.toMatch(/Device and tier/);
    expect(subs.filters).toMatch(
      /Tier: through their price quote, else the country they gave in the survey\./
    );
  });

  // 12 Dec 2026, last 30 days: the cards gave 115 opened and 100 at the paywall against the
  // page's 76 and 61, as Google's ad crawler's paywall stamps counted (parseFacts drops them).
  it("count a paywall seen only with a sign of a reader, as the page does", () => {
    for (const k of [
      "assessment.open-rate",
      "assessment.step-opened",
      "assessment.step-paywall",
      "assessment.score-virality",
    ]) {
      const q = sqlOnly(FIELDS[k]!.query.text).replace(/\s+/g, " ");
      expect(q, k).toContain(
        "clicked or checkout or (seen and (visited or paid or finished_at < timestamptz '2026-09-18 00:00 Europe/Berlin')) as at_paywall"
      );
      expect(q, k).not.toContain("q.paywall_reached_at is not null or q.checkout_started_at");
    }
  });

  it("give the prices table a query a read-only account can run", () => {
    // get_price_list_changes() is the service role's alone: its price lists are written in.
    const q = sqlOnly(FIELDS["assessment.price"]!.query.text);
    expect(q).not.toContain("get_price_list_changes");
    expect(q).toContain("from lists l");
  });
});

describe("the registry", () => {
  const ROOT = join(__dirname, "..");
  const page = ["ui/ap/ApDashboard.tsx", "server/ap/assessment.ts"]
    .map((f) => readFileSync(join(ROOT, f), "utf8"))
    .join("\n");
  const used = new Set([...page.matchAll(/["'`](assessment\.[a-z0-9-]+)["'`]/g)].map((m) => m[1]!));
  const defined = Object.keys(FIELDS).filter((k) => k.startsWith("assessment."));

  it("defines every field the page names, and nothing the page doesn't", () => {
    expect([...used].filter((k) => !FIELDS[k])).toEqual([]);
    expect(defined.filter((k) => !used.has(k))).toEqual([]);
  });

  it("says average or median and what it counts, and reads the period in every query", () => {
    for (const k of defined) {
      const d = FIELDS[k]!;
      expect(d.stat, k).toMatch(/^(Count|Sum|Share|Ratio|Average|Median|Price)/);
      expect(d.per, k).toMatch(/^per /);
      expect(d.query.text, k).toMatch(/:from\b/);
      expect(d.query.text, k).toMatch(/:to\b/);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The screen.

const screenData = vi.hoisted(() => ({ byUrl: {} as Record<string, unknown> }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string) => ({
    data: screenData.byUrl[url] ?? null,
    loading: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", async () => {
  const { parseFilters: parse } = await import("@features/admin/server/ap/filters");
  return {
    useApFilters: () => ({
      filters: parse({}, "2026-10-13"),
      today: "2026-10-13",
      update: () => {},
      reset: () => {},
      apply: () => {},
      params: {},
      query: "",
    }),
  };
});
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));

import ApDashboard from "@features/admin/ui/ap/ApDashboard";

afterEach(cleanup);

const quote = (plan: string, price: number): QuoteFact => ({
  plan,
  price,
  priceArm: "B",
  device: "iOS",
  tier: "tier_1",
  quoted: 10,
  paywall: 5,
  checkouts: 3,
  sales: 1,
  revenue: price,
  src: "google",
  med: "cpc",
  ads: true,
  fb: false,
  ref: null,
});

describe("the dashboard screen", () => {
  const show = () => {
    screenData.byUrl = {
      "/api/admin/ap/assessment": dashboard({
        facts: factsFixture({ quotes: [quote("full_report", 29)] }),
        newReturning: {
          ok: true,
          value: {
            new: { visitors: 90, started: 20, completed: 9 },
            returning: { visitors: 10, started: 3, completed: 1 },
          },
        },
        visitorGroups: { ok: true, value: new Map() },
      }),
    };
    return render(<ApDashboard />);
  };
  const about = (name: string) => screen.getAllByRole("button", { name: `About ${name}` });

  it("writes the range as the header names it", () => {
    show();
    expect(
      screen.getByText(/· 14 archetypes · 1 Oct – 7 Oct 2026 vs 24 Sep – 30 Sep 2026\.$/)
    ).toBeTruthy();
  });

  it("puts a defined info icon on the tiles, journey steps, scorecard and table columns", () => {
    const { container } = show();
    for (const name of [
      "Survey start CVR",
      "€ rev. per survey submission",
      "CAC (paid)",
      "Site visits",
      "Saw the pre-unlock page",
      "Paid on the pre-unlock page",
      "Bought the full report",
      "Completion CVR",
      "ROAS",
      "Submissions",
      "Quoted",
      "Price",
    ])
      expect(about(name).length, name).toBeGreaterThan(0);
    // Visitors: the tile and the Sources column, each with its own card.
    expect(about("Visitors")).toHaveLength(2);
    const icons = screen.getAllByRole("button", { name: /^About / });
    expect(icons.filter((b) => b.getAttribute("title") === "Not defined yet.")).toEqual([]);
    // A button never sits inside a link: the journey's boxes keep their link around the label.
    expect(container.querySelectorAll("a button")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Survey start" }).getAttribute("href")).toBe(
      "/admin/ap/assessment-a/survey"
    );
  });

  it("names the Performance chart as the tile does, with info icons on both charts", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Performance" }));
    // The tile's label and the chart's title.
    expect(screen.getAllByText("Survey submission CVR", { selector: "span" })).toHaveLength(2);
    expect(screen.queryByText("Survey complete CVR")).toBeNull();
    expect(about("Survey submission CVR").length).toBe(2);
    expect(about("€ revenue per visit")).toHaveLength(1);
  });

  it("links each journey step to its report, the paid ones to the Payment page", () => {
    show();
    for (const name of ["Paid on the pre-unlock page", "Bought the full report"])
      expect(screen.getByRole("link", { name }).getAttribute("href"), name).toBe(
        "/admin/ap/assessment-a/payment#payment-types"
      );
    expect(screen.getByRole("link", { name: "Site visits" }).getAttribute("href")).toBe(
      "/admin/ap/assessment-a/traffic"
    );
    expect(screen.getByText(/each % says of what$/)).toBeTruthy();
    expect(screen.getByText(/^Steps 4 to 9 follow the people who submitted/)).toBeTruthy();
  });

  it("names the price table for the full report and sends the pre-unlock page's sales to Payment", () => {
    show();
    expect(screen.getByRole("heading", { name: "Full report prices" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Payment › Payment types" }).getAttribute("href")).toBe(
      "/admin/ap/assessment-a/payment#payment-types"
    );
  });

  it("keeps each price column as wide as its heading and its buttons, so none spills on a phone", () => {
    show();
    const table = screen.getByRole("table", { name: "Full report prices" });
    const head = within(table).getAllByRole("row")[0]!.getAttribute("style") ?? "";
    const least = [...head.matchAll(/minmax\((\d+)px/g)].map((m) => Number(m[1]));
    // Price: its word (5 capitals at 8.2px), the info icon (18px and a 4px gap), its filter and
    // sort buttons (24px and a 4px gap each), inside the 14px sides: the sort icon sat on
    // "Quoted" at 390px when its column was 114px.
    expect(least[1]).toBeGreaterThanOrEqual(Math.ceil(5 * 8.2) + 22 + 2 * 28 + 28);
    // Payment CVR: "Payment" over "CVR", with the info icon and the sort button beside them.
    expect(least[5]).toBeGreaterThanOrEqual(Math.ceil(7 * 8.2) + 22 + 28 + 28);
  });

  it("gives New & return's figures their cards", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "New & return" }));
    // Each card is named as the page names its figure.
    expect(about("New visitors")).toHaveLength(1);
    expect(about("Returning visitors")).toHaveLength(1);
    expect(about("Survey CVR").length).toBeGreaterThanOrEqual(2);
    expect(about("€ / visit").length).toBeGreaterThanOrEqual(2);
  });
});

describe("the browser tab", () => {
  it("is titled as the design's board", async () => {
    const { metadata } = await import("@/app/admin/ap/assessment-a/page");
    expect(metadata.title).toBe("AP-Analytics · Assessment A dashboard");
  });
});
