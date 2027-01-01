// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The screen test draws a payload the builder made, without the network or the URL.
const screenData = vi.hoisted(() => ({ payload: null as unknown, exported: null as unknown }));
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
vi.mock("@features/admin/ui/ap/csv", () => ({
  exportTables: (_name: string, tables: unknown) => {
    screenData.exported = tables;
  },
}));

import type { Table } from "@features/admin/server/ap/common";
import { COOKIE_CONSENT_FROM, type CookieDay } from "@features/admin/server/ap/cookie-consent";
import { parseFilters, rangeLabel } from "@features/admin/server/ap/filters";
import { buildLanding, LANDING_TESTS } from "@features/admin/server/ap/landing";
import ApLanding from "@features/admin/ui/ap/ApLanding";

import { factsFixture } from "./ap-fixtures";

afterEach(cleanup);

/** The first run of the hero test (7 to 13 Oct), the running one outside it. */
function firstRun(over: Partial<Parameters<typeof buildLanding>[0]> = {}) {
  return buildLanding({
    facts: factsFixture({ from: "2026-10-07", to: "2026-10-13", visits: [], starts: [], subs: [] }),
    previous: null,
    filters: parseFilters({ period: "custom", from: "2026-10-07", to: "2026-10-13" }, "2026-10-14"),
    today: "2026-10-14",
    now: new Date("2026-10-14T10:00:00Z"),
    armEngagement: {},
    engagement: null,
    ...over,
  });
}

const name = (key: string) => LANDING_TESTS.find((t) => t.key === key)!.name;

describe("landing page tests table", () => {
  it("names each test one way, and lists no tests outside the range (removed 21 Oct 2026)", () => {
    screenData.payload = firstRun();
    render(createElement(ApLanding));
    const table = screen.getByRole("table", { name: "Landing tests and variants" });
    const shown = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) => within(r).getAllByRole("cell")[0]!.firstElementChild!.textContent);
    expect(shown).toEqual([name("hero-first-run"), name("hero-first-run")]);
    expect(screen.queryByText(/Not in this range/)).toBeNull();
  });

  it("writes test names at 14px semibold, and on a phone leaves part of Visits in view", () => {
    screenData.payload = firstRun();
    render(createElement(ApLanding));
    const table = screen.getByRole("table", { name: "Landing tests and variants" });
    const row = within(table).getAllByRole("row")[1]!;
    expect(within(row).getAllByRole("cell")[0]!.firstElementChild).toHaveClass(
      "text-sm",
      "font-semibold"
    );
    // The design's 200 and 90px for the test and its status, then its eight figures.
    expect(row.style.gridTemplateColumns).toBe(
      "minmax(200px, 2fr) minmax(90px, 0.8fr) repeat(8, minmax(84px, 1fr))"
    );
    expect(table.style.minWidth).toBe("1040px");
  });

  it("says why an arm's engagement is blank when PostHog could not be read", () => {
    const error = "PostHog could not be read just now. Try again in a minute.";
    screenData.payload = firstRun({
      armEngagement: { "hero-first-run": { ok: false, error } },
    });
    render(createElement(ApLanding));
    expect(
      screen.getByText(
        `${name("hero-first-run")}: bounce, median time, CTA clicks and scroll are blank. ${error}`
      )
    ).toHaveClass("text-ap-bad-ink");
    expect(screen.queryByText("PostHog saw too few visits")).toBeNull();
  });

  it("says why the versions that skip the page have no engagement: it isn't too few visits", () => {
    const arm = {
      arm: "lp_shown",
      sessions: 90,
      bounced: 45,
      cta: 20,
      leaves: 90,
      scroll: [80, 60, 40, 20] as [number, number, number, number],
      medianSeconds: 12,
      meanSeconds: 20,
      timed: 90,
      sqSeconds: 90 * 500,
    };
    const read = (shown: typeof arm) =>
      buildLanding({
        facts: factsFixture({
          from: "2027-01-06",
          to: "2027-01-07",
          visits: [],
          starts: [],
          subs: [],
        }),
        previous: null,
        filters: parseFilters(
          { period: "custom", from: "2027-01-06", to: "2027-01-07" },
          "2027-01-08"
        ),
        today: "2027-01-08",
        now: new Date("2027-01-08T10:00:00Z"),
        armEngagement: { skip: { ok: true, value: [shown] } },
        engagement: null,
      });
    const why = "The versions that skip the page have no figures: they go straight to the survey.";
    const tooFew = "A version shows no figures where PostHog saw too few of its visits (under 30).";
    screenData.payload = read(arm);
    render(createElement(ApLanding));
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(screen.queryByText(tooFew)).toBeNull();
    cleanup();
    // The version shown the page can still have too few.
    screenData.payload = read({ ...arm, sessions: 12 });
    render(createElement(ApLanding));
    expect(screen.getByText(tooFew)).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
    cleanup();
    // And a range without this test says neither.
    screenData.payload = firstRun({ armEngagement: {} });
    render(createElement(ApLanding));
    expect(screen.queryByText(why)).toBeNull();
  });
});

describe("the hero video block", () => {
  const block = () => document.getElementById("hero-video")!;

  it("says PostHog's failure in red, and from when the week is read", () => {
    const error = "PostHog could not be read just now. Try again in a minute.";
    // The first run's week ends on 13 Oct, the first whole day PostHog recorded who saw it.
    screenData.payload = firstRun({ video: { ok: false, error } });
    render(createElement(ApLanding));
    expect(within(block()).getByText(error)).toHaveClass("text-ap-bad-ink");
    expect(within(block()).queryByRole("table")).toBeNull();
    expect(block().textContent).toContain(
      "Read from 13 Oct 2026: PostHog records who saw the video from that day"
    );
  });

  it("says when it wasn't read, and asks for a range reaching 13 Oct before it", () => {
    screenData.payload = firstRun();
    render(createElement(ApLanding));
    expect(block().textContent).toContain(
      "PostHog’s video figures could not be read just now. Try again in a minute."
    );
    cleanup();
    screenData.payload = firstRun({
      facts: factsFixture({
        from: "2026-10-07",
        to: "2026-10-12",
        visits: [],
        starts: [],
        subs: [],
      }),
      filters: parseFilters(
        { period: "custom", from: "2026-10-07", to: "2026-10-12" },
        "2026-10-14"
      ),
    });
    render(createElement(ApLanding));
    expect(within(block()).queryByRole("table")).toBeNull();
    expect(block().textContent).toContain(
      "PostHog records who saw the video from 13 Oct 2026: pick a range reaching that day."
    );
    expect(block().textContent).not.toContain("could not be read");
  });
});

describe("the cookie banner section", () => {
  const card = () => document.getElementById("cookie-banner")!;
  const cookieDay = (day: string, over: Partial<CookieDay>): CookieDay => ({
    day,
    site: "loveiq.org",
    first: 0,
    changes: 0,
    acceptAll: 0,
    rejectAll: 0,
    custom: 0,
    analytics: 0,
    advertisement: 0,
    ...over,
  });
  /** Our own banner's first two days, 4 and 5 Dec 2026. */
  /** PostHog's people who saw the banner on those two days, and of them who answered and accepted. */
  const SEEN = {
    ok: true as const,
    value: [
      { day: "2026-12-04", shown: 8, answered: 3, accepted: 2 },
      { day: "2026-12-05", shown: 2, answered: 1, accepted: 0 },
    ],
  };
  const december = (cookies: CookieDay[] | null, funnel?: "free") =>
    buildLanding({
      facts: factsFixture({
        from: "2026-12-04",
        to: "2026-12-05",
        visits: [],
        starts: [],
        subs: [],
      }),
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-12-04", to: "2026-12-05", funnel },
        "2026-12-06"
      ),
      today: "2026-12-06",
      now: new Date("2026-12-06T10:00:00Z"),
      armEngagement: {},
      engagement: null,
      cookies,
      cookieReach: SEEN,
    });
  const TWO_DAYS = [
    cookieDay("2026-12-04", {
      first: 3,
      changes: 1,
      acceptAll: 2,
      rejectAll: 1,
      analytics: 2,
      advertisement: 2,
    }),
    cookieDay("2026-12-05", { first: 1, custom: 1, analytics: 1 }),
  ];

  it("shows the answers, each share with its count, a row per day and an info icon on every figure", () => {
    screenData.payload = december(TWO_DAYS);
    render(createElement(ApLanding));
    expect(within(card()).getByRole("heading", { name: "Cookie banner" })).toBeTruthy();
    // Analytics allowed: 3 of the 4 browsers' first answers.
    expect(within(card()).getByText("75.0%")).toBeTruthy();
    expect(within(card()).getByText("3 of 4 answers")).toBeTruthy();
    // Of the 10 people PostHog saw the banner come up for, 4 answered it and 2 accepted all.
    expect(within(card()).getByText("4 of 10 who saw it")).toBeTruthy();
    expect(within(card()).getByText("2 of 10 who saw it")).toBeTruthy();
    // Two tables, so neither scrolls on a laptop: PostHog's people who saw the banner, then the
    // answers our own log counts per browser (one 11-column table was cut at 1440px).
    const rowsOf = (table: HTMLElement) =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((r) => [
          within(r).getByRole("rowheader").textContent,
          ...within(r)
            .getAllByRole("cell")
            .map((c) => c.textContent),
        ]);
    const [reach, answers, ...more] = within(card()).getAllByRole("table");
    expect(more).toEqual([]);
    expect(rowsOf(reach!)).toEqual([
      ["4 Dec", "8", "37.5%", "25.0%"],
      ["5 Dec", "2", "50.0%", "0.0%"],
    ]);
    expect(rowsOf(answers!)).toEqual([
      ["4 Dec", "3", "66.7%", "33.3%", "0.0%", "66.7%", "66.7%", "1"],
      ["5 Dec", "1", "0.0%", "0.0%", "100.0%", "100.0%", "0.0%", "0"],
    ]);
    expect(
      within(answers!)
        .getAllByRole("columnheader")
        .map((h) => h.textContent)
        .at(-1)
    ).toBe("Later answers");
    // The section's title, its ten figures and the table's ten columns.
    const icons = within(card()).getAllByRole("button", { name: /^About / });
    expect(icons).toHaveLength(1 + 10 + 10);
    for (const i of icons) expect(i.getAttribute("title")).not.toBe("Not defined yet.");
  });

  it("exports its table as the section shows it", () => {
    screenData.payload = december(TWO_DAYS);
    render(createElement(ApLanding));
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const tables = screenData.exported as Array<{ name: string; table: Table }>;
    const cookies = tables.find((t) => t.name === "Cookie banner (loveiq.org)")!.table;
    expect(cookies.columns.map((c) => c.label)).toEqual([
      "Day",
      "Saw the banner",
      "Answered",
      "Accepted all",
      "Answers",
      "Accept all",
      "Reject all",
      "Own choice",
      "Analytics allowed",
      "Ads allowed",
      "Later answers",
    ]);
    expect(cookies.rows.map((r) => r.label)).toEqual(["4 Dec", "5 Dec"]);
  });

  it("dates its footnote from the day the code counts from, and says the Funnel filter doesn't reach it", () => {
    screenData.payload = december(TWO_DAYS, "free");
    render(createElement(ApLanding));
    expect(card().textContent).toContain(
      `Counted from ${rangeLabel(COOKIE_CONSENT_FROM, COOKIE_CONSENT_FROM)}, when our own banner replaced CookieYes`
    );
    expect(
      within(card()).getByText(
        "All traffic: its records carry no funnel, source, device, tier or visitor history, so the filters do not apply here."
      )
    ).toBeTruthy();
  });

  it("says in red when the answers couldn't be read, and asks for a range reaching 4 Dec 2026 before it", () => {
    screenData.payload = december(null);
    render(createElement(ApLanding));
    expect(
      within(card()).getByText(
        "The cookie banner’s answers could not be read just now. Try again in a minute."
      )
    ).toHaveClass("text-ap-bad-ink");
    expect(within(card()).queryByRole("table")).toBeNull();
    cleanup();
    screenData.payload = firstRun();
    render(createElement(ApLanding));
    expect(card().textContent).toContain(
      "Our own banner's answers start on 4 Dec 2026: pick a range reaching that day."
    );
    expect(card().textContent).not.toContain("could not be read");
    expect(within(card()).queryByRole("table")).toBeNull();
  });
});
