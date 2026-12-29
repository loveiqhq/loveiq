// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildLibidoBlueprintPage,
  MISSING,
  type LibidoReads,
} from "@features/admin/server/ap/libido-blueprint";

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

import ApLibidoBlueprint from "@features/admin/ui/ap/ApLibidoBlueprint";
import { activeKey, navHref, NAV } from "@features/admin/ui/ap/nav";

const TODAY = "2026-12-19";
const READS: LibidoReads = {
  steps: [
    { day: "2026-12-08", started: false, source: "google", campaign: "c1" },
    { day: "2026-12-08", started: true, source: "google", campaign: "c1" },
    { day: "2026-12-09", started: false, source: null, campaign: null },
  ],
  reached: { libido_part_1: 1, libido_report: 2, libido_paywall: 1 },
  surveys: [
    {
      day: "2026-12-08",
      unlockedAt: "2026-12-08T10:00:00Z",
      retake: false,
      newsletter: true,
      stateOfDesire: true,
      requests: ["novelty_guide"],
      heldBack: null,
      source: "google",
      campaign: "c1",
      wentToCheckout: true,
      paidCents: 699,
    },
    {
      day: "2026-12-09",
      unlockedAt: null,
      retake: true,
      newsletter: false,
      stateOfDesire: false,
      requests: [],
      heldBack: "too_expensive",
      source: null,
      campaign: null,
      wentToCheckout: false,
      paidCents: 0,
    },
  ],
  checkouts: [
    {
      report: "r-1",
      startDay: "2026-12-08",
      paidDay: "2026-12-08",
      status: "paid",
      option: "fair",
      paidCents: 699,
    },
  ],
};
const payload = (reads: LibidoReads | null = READS) =>
  buildLibidoBlueprintPage({
    reads,
    cookies: [
      {
        day: "2026-12-09",
        site: "appliedpsychometrics.org",
        first: 4,
        changes: 1,
        acceptAll: 1,
        rejectAll: 2,
        custom: 1,
        analytics: 2,
        advertisement: 0,
      },
    ],
    filters: parseFilters({ period: "custom", from: "2026-12-08", to: "2026-12-14" }, TODAY),
    today: TODAY,
    now: new Date("2026-12-19T09:00:00Z"),
  });

/** A table's rows under its header, as the reader sees them. */
const rowsOf = (name: string) =>
  within(screen.getByRole("table", { name }))
    .getAllByRole("row")
    .slice(1)
    .map((r) =>
      [...r.querySelectorAll('[role="rowheader"], [role="cell"]')].map((c) => c.textContent?.trim())
    );

afterEach(cleanup);

describe("the Libido Blueprint page", () => {
  it("draws its header, a filter bar where only the period applies, and twelve tiles with their info", () => {
    view.payload = payload();
    render(<ApLibidoBlueprint />);
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe(
      "Reports/Libido Blueprint"
    );
    expect(screen.getByRole("heading", { level: 1, name: "Libido Blueprint" })).toBeTruthy();
    expect(view.bar).toEqual({
      fixed: ["assessment", "funnel", "source", "device", "tier", "visitor"],
      fixedNote:
        "The Libido Blueprint is a product of its own, so only the period applies: its tables carry no funnel, source, device, tier or visitor.",
    });
    for (const label of [
      "Visits",
      "Surveys started",
      "Surveys finished",
      "Checkouts started",
      "Reports unlocked",
      "Unlock rate",
      "Revenue",
      "Average paid",
      "Refunds",
      "Newsletter opt-ins",
      "State of Desire ticks",
      "Retakes",
    ])
      expect(screen.getAllByRole("button", { name: `About ${label}` }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("50.0%").length).toBeGreaterThan(0);
    expect(screen.getByText("1 of 2 finished surveys")).toBeTruthy();
    expect(screen.getByText("from 1 payment")).toBeTruthy();
    // Section headings carry their own info.
    expect(screen.getByRole("button", { name: "About How far people get" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "About Where visits come from" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "About Price picks" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "About Requests from the report" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "About What held readers back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "About Cookie banner" })).toBeTruthy();
  });

  it("tables how far people get, where they come from, the price picks, the requests and the cookie answers", () => {
    view.payload = payload();
    render(<ApLibidoBlueprint />);
    const reach = rowsOf("Step");
    expect(reach).toHaveLength(15);
    expect(reach.slice(0, 3)).toEqual([
      ["Visits", "2", "—", "100.0%"],
      ["Surveys started", "1", "50.0%", "50.0%"],
      ["Part 1 of 6", "1", "100.0%", "50.0%"],
    ]);
    expect(reach.slice(-6)).toEqual([
      ["Surveys finished", "2", "—", "100.0%"],
      ["Free report opened", "2", "100.0%", "100.0%"],
      ["Paywall reached", "1", "50.0%", "50.0%"],
      ["Prices opened", "0", "0.0%", "0.0%"],
      ["Went to checkout", "1", "—", "50.0%"],
      ["Reports unlocked", "1", "100.0%", "50.0%"],
    ]);
    expect(rowsOf("Source / campaign")).toEqual([
      ["google / c1", "1", "1", "1", "100.0%", "1", "€6.99"],
      ["Direct", "1", "0", "1", "100.0%", "0", "€0.00"],
    ]);
    expect(rowsOf("Price pick")).toEqual([
      ["€6.99 (fair)", "1", "1", "€6.99"],
      ["€3.99 (tight399)", "0", "0", "€0.00"],
      ["€19.99 (support)", "0", "0", "€0.00"],
      ["Own amount (custom)", "0", "0", "€0.00"],
    ]);
    expect(rowsOf("Request")).toEqual([
      ["Retake reminder", "0"],
      ["Stress guide, notify me", "0"],
      ["Help finding a therapist", "0"],
      ["Novelty and Play guide, notify me", "1"],
    ]);
    expect(rowsOf("What held them back").filter(([, n]) => n !== "0")).toEqual([
      ["It was more than I wanted to pay", "1", "100.0%"],
    ]);
    expect(rowsOf("Answer")).toEqual([
      ["Answers", "4", "—"],
      ["Accept all", "1", "25.0%"],
      ["Reject all", "2", "50.0%"],
      ["Own choice", "1", "25.0%"],
      ["Analytics allowed", "2", "50.0%"],
      ["Later answers", "1", "—"],
    ]);
  });

  it("says the tables aren't on this database instead of drawing zeros", () => {
    view.payload = payload(null);
    render(<ApLibidoBlueprint />);
    expect(screen.getByText(MISSING)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "About Surveys finished" })).toBeNull();
  });
});

describe("the sidebar", () => {
  it("lists Libido Blueprint under Reports, after Meet bot, and lights it on its page", () => {
    const reports = NAV.find((g) => g.title === "Reports")!.items;
    expect(reports.map((x) => x.key)).toEqual([
      "focus",
      "emails",
      "optins",
      "meetbot",
      "libido",
      "promo",
    ]);
    const item = reports[4]!;
    expect(item).toMatchObject({
      label: "Libido Blueprint",
      href: "/admin/ap/libido-blueprint",
      level: 1,
    });
    expect(item.badge).toBeUndefined();
    expect(activeKey("/admin/ap/libido-blueprint")).toBe("libido");
    expect(activeKey("/admin/ap/libido-blueprint/")).toBe("libido");
    // A report page: the period travels with its link.
    expect(navHref(item, "?period=90d")).toBe("/admin/ap/libido-blueprint?period=90d");
  });
});
