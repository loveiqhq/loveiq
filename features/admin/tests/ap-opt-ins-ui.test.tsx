// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseFilters } from "@features/admin/server/ap/filters";
import { buildOptInsPage, type OptInReads } from "@features/admin/server/ap/opt-ins";

import { factsFixture, sub } from "./ap-fixtures";

const view = vi.hoisted(() => ({ payload: null as unknown, bar: null as unknown }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({ data: view.payload, loading: false, error: null, refetch: () => {} }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({
  default: (props: unknown) => {
    view.bar = props;
    return null;
  },
}));

import ApOptIns from "@features/admin/ui/ap/ApOptIns";
import { activeKey, navHref, NAV } from "@features/admin/ui/ap/nav";

const YES = "Yes, I'd like a free talk with an expert";
const fin = (id: number, day: string) => sub({ id, day, at: `${day}T10:00:00Z` });

function payload(
  from = "2026-05-01",
  to = "2026-12-12",
  previous: { facts: ReturnType<typeof factsFixture>; reads: OptInReads } | null = null
) {
  const subs = [
    fin(1, "2026-05-10"),
    fin(2, "2026-05-25"),
    fin(3, "2026-06-10"),
    fin(4, "2026-11-30"),
    fin(5, "2026-12-02"),
    fin(6, "2026-12-03"),
  ];
  return buildOptInsPage({
    facts: factsFixture({ from, to, subs }),
    previous: previous?.facts ?? null,
    reads: {
      email: new Set([2, 3, 5]),
      expert: new Map([
        [4, YES],
        [5, "No, thanks"],
      ]),
    },
    prevReads: previous?.reads ?? null,
    filters: parseFilters({ period: "custom", from, to }, "2026-12-13"),
    today: "2026-12-13",
    now: new Date("2026-12-13T09:00:00Z"),
  });
}

/** A table's rows as the reader sees them: each cell's text. */
const rowsOf = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .map((r) =>
      [...r.querySelectorAll('[role="columnheader"], [role="rowheader"], [role="cell"]')].map((c) =>
        c.textContent?.trim()
      )
    );

afterEach(cleanup);

describe("the User opt-ins page", () => {
  it("draws Marcus's board in its order and words", () => {
    view.payload = payload();
    const { container } = render(<ApOptIns />);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.textContent).toBe("Reports/User opt-ins");
    expect(screen.getByRole("heading", { level: 1, name: "User opt-ins" })).toBeTruthy();
    expect(
      screen.getByText(
        "How many people who finish the survey let us reach them again, per channel: email, a call and WhatsApp. The goal is a high share for each."
      )
    ).toBeTruthy();
    // The three cards, then the timeline, then the table.
    const cards = screen.getAllByRole("group", { name: /opt-ins$/ });
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Email opt-ins",
      "Call opt-ins",
      "WhatsApp opt-ins",
    ]);
    expect(cards.map((c) => within(c).getByTestId("tag").textContent)).toEqual([
      "Live",
      "No longer asked",
      "Not asked yet",
    ]);
    const headings = [...container.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings).toEqual(["Opt-in rate per survey submission", "Month by month"]);
    expect(
      screen.getByText(
        "Share of finished surveys each month that gave the opt-in. Call and WhatsApp lines start once they are collected."
      )
    ).toBeTruthy();
    const legend = screen.getByRole("list", { name: "Lines" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((li) => li.textContent)
    ).toEqual(["Email", "Call · no longer asked", "WhatsApp · not asked yet"]);
    // Every filter applies: the page reads finished surveys, as the other report pages do.
    expect(view.bar).toEqual({});
  });

  it("writes each card's share, its count and, for the call, how many were asked", () => {
    view.payload = payload();
    render(<ApOptIns />);
    const [email, call, whatsapp] = screen.getAllByRole("group", { name: /opt-ins$/ });
    expect(within(email!).getByText("60.0%")).toBeTruthy();
    expect(within(email!).getByText("3 of 5 finished surveys from 22 May 2026")).toBeTruthy();
    expect(within(call!).getByText("33.3%")).toBeTruthy();
    expect(within(call!).getByText("1 of 3 finished surveys from 29 Nov 2026")).toBeTruthy();
    expect(
      within(call!).getByText("Asked in Survey 2.0 only: 1 of the 2 asked said yes (50.0%)")
    ).toBeTruthy();
    expect(within(whatsapp!).getByText("—")).toBeTruthy();
    expect(within(whatsapp!).getByText("No survey or sign-up asks for it yet.")).toBeTruthy();
    for (const c of ["Email", "Call", "WhatsApp"])
      expect(screen.getAllByRole("button", { name: `About ${c}` }).length).toBeGreaterThan(0);
  });

  it("tables each month: finished surveys, then each channel's yeses and share, a dash before it was asked", () => {
    view.payload = payload();
    render(<ApOptIns />);
    const table = screen.getByRole("table", { name: "Month by month" });
    expect(rowsOf(table)).toEqual([
      ["Month", "Finished surveys", "Email opt-in", "Call opt-in", "WhatsApp opt-in"],
      ["May", "2", "1 · 100.0%", "—", "—"],
      ["Jun", "1", "1 · 100.0%", "—", "—"],
      ["Jul", "0", "—", "—", "—"],
      ["Aug", "0", "—", "—", "—"],
      ["Sep", "0", "—", "—", "—"],
      ["Oct", "0", "—", "—", "—"],
      ["Nov", "1", "0 · 0.0%", "1 · 100.0%", "—"],
      ["Dec (to 12th)", "2", "1 · 50.0%", "0 · 0.0%", "—"],
      ["Total", "6", "3 · 60.0%", "1 · 33.3%", "—"],
    ]);
  });

  it("names the table and the chart by the range's grain", () => {
    view.payload = payload("2026-11-01", "2026-12-12");
    render(<ApOptIns />);
    expect(screen.getByRole("heading", { level: 2, name: "Week by week" })).toBeTruthy();
    expect(screen.getByText(/^Share of finished surveys each week/)).toBeTruthy();
    cleanup();
    view.payload = payload("2026-11-29", "2026-12-12");
    render(<ApOptIns />);
    expect(screen.getByRole("table", { name: "Day by day" })).toBeTruthy();
  });

  it("reads the chart's points from the keyboard", () => {
    view.payload = payload();
    render(<ApOptIns />);
    expect(
      screen.getByRole("group", {
        name: "Opt-in rate per survey submission. Use the left and right arrow keys to read each point.",
      })
    ).toBeTruthy();
  });

  it("names the days each channel was asked, and that the team is left out", () => {
    view.payload = payload();
    render(<ApOptIns />);
    expect(
      screen.getByText(
        "Email: the survey's last question (16015), first asked on the evening of 21 May 2026, so it counts from 22 May 2026. Call: Survey 2.0's expert question (17004) took a phone number on a Yes. Survey 2.0 went live on the evening of 28 Nov 2026 for half of the new surveys (test #14) and no longer asks it, so it counts from 29 Nov 2026 to 18 Dec 2026. WhatsApp: not asked yet. Mira's sign-up asks for none of the three. The team and our own test runs are left out, as on every AP page."
      )
    ).toBeTruthy();
  });

  it("shows each card's change against the period before, in points", () => {
    view.payload = payload("2026-12-01", "2026-12-07", {
      facts: factsFixture({
        from: "2026-11-24",
        to: "2026-11-30",
        subs: [
          fin(11, "2026-11-25"),
          fin(12, "2026-11-26"),
          fin(13, "2026-11-27"),
          fin(14, "2026-11-28"),
        ],
      }),
      reads: { email: new Set([11]), expert: new Map() },
    });
    render(<ApOptIns />);
    const [email, call] = screen.getAllByRole("group", { name: /opt-ins$/ });
    const change = within(email!).getByText("+25.0 pt vs the period before");
    expect(change.className).toMatch(/text-ap-good/);
    expect(
      within(call!).getByText("No comparison: the period before starts before it was asked.")
    ).toBeTruthy();
  });

  it("says why instead of drawing, when the filters leave nothing to show", () => {
    view.payload = {
      ...payload(),
      blocked: "Assessment B has not launched yet: nothing to show.",
    };
    render(<ApOptIns />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByText("Assessment B has not launched yet: nothing to show.").length).toBe(
      2
    );
  });
});

// Marcus's board "Reports › User opt-ins" (8 Dec 2026), named so by Mark's artboard list of 9 Dec:
// Reports › Dashboard, Reports › Emails, Reports › User opt-ins.
describe("the sidebar", () => {
  it("lists User opt-ins under Reports, after Emails, and lights it on its page", () => {
    const reports = NAV.find((g) => g.title === "Reports")!.items;
    expect(reports.map((x) => x.key)).toEqual([
      "focus",
      "emails",
      "optins",
      "meetbot",
      "libido",
      "promo",
    ]);
    expect(reports[2]).toMatchObject({
      label: "User opt-ins",
      href: "/admin/ap/opt-ins",
      level: 1,
    });
    expect(reports[2]!.badge).toBeUndefined();
    expect(activeKey("/admin/ap/opt-ins")).toBe("optins");
    expect(activeKey("/admin/ap/opt-ins/")).toBe("optins");
    // A report page: the filters travel with its link.
    expect(navHref(reports[2]!, "?period=90d")).toBe("/admin/ap/opt-ins?period=90d");
  });
});
