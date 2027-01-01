// @vitest-environment jsdom
/**
 * The status strip's state check (server/ap/state-check.ts): AP's pages against the registry and
 * the switches, so a state change with no code change (a switch turned off, a test ended, a
 * decision date passed) shows on every AP page instead of leaving AP quietly wrong.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const mockAdminFetch = vi.fn();
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (...args: unknown[]) => mockAdminFetch(...args),
}));
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: async () => ({ email: "mb@loveiq.org", role: "viewer" }),
}));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
  getClientIp: () => "127.0.0.1",
}));
const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));

import {
  fetchStaleLine,
  staleLine,
  SWITCHES,
  type RegistryRow,
  type SwitchRow,
} from "@features/admin/server/ap/state-check";
import { ApStatusProvider, StaleLine } from "@features/admin/ui/ap/status";
import { GET as statusGet } from "@/app/api/admin/ap/status/route";
import { EMAIL_SWITCHES } from "@features/email-journeys/logic/catalog";
import { FOLLOW_UPS } from "@features/libido-blueprint/logic/journey";
import { SERIES } from "@features/newsletter/logic/catalog";
import { LANDING_TEST_ID, LANDING_TEST_START_DAY } from "@shared/experiments/landingVariant";

const test = (
  id: number,
  name: string,
  status: string,
  start_date: string | null,
  decision_date: string | null,
  updated_at: string
): RegistryRow => ({ id, name, status, start_date, decision_date, updated_at });

/**
 * Production's registry on 12 Dec 2026, with the Survey 2.0 test as it was closed on 17 Dec and the
 * landing test (#12) closed as its end ships: the test AP reads as running, three ended, one paused.
 */
const REGISTRY: RegistryRow[] = [
  test(
    10,
    "New landing page: pain-point page vs video page (landing round 4)",
    "paused",
    "2026-11-18",
    "2026-11-26",
    "2026-11-26T09:49:55Z"
  ),
  test(
    12,
    "New pain-point page vs video page (landing round 4)",
    "completed",
    "2026-11-27",
    "2026-12-20",
    "2026-12-21T16:00:00Z"
  ),
  test(
    13,
    "Choose your price vs €1.99 on the pre-unlock page (gate price 50/50)",
    "completed",
    "2026-11-26",
    "2026-12-07",
    "2026-12-09T09:58:32Z"
  ),
  test(
    14,
    "Survey 2.0 vs today's survey (Mark's rework)",
    "completed",
    "2026-11-28",
    "2026-12-17",
    "2026-12-18T10:20:00Z"
  ),
  test(
    1015,
    "Choose your price: today's picker (€1.99 lowest) vs Marcus's €3.99 picker (€6.99 first)",
    "active",
    "2026-12-09",
    "2026-12-22",
    "2026-12-09T09:58:29Z"
  ),
];

/** Every switch as AP's pages assume it, beside two they don't read. */
const LIVE: SwitchRow[] = [
  ...SWITCHES.map(([key, on]) => ({ key, enabled: on, updated_at: "2026-11-18T07:57:50Z" })),
  { key: "crons_on_aws", enabled: false, updated_at: "2026-12-12T08:00:00Z" },
  { key: "chapter_nudge", enabled: true, updated_at: "2026-12-12T08:00:00Z" },
];

const turned = (key: string, enabled: boolean, updated_at: string): SwitchRow[] =>
  LIVE.map((s) => (s.key === key ? { key, enabled, updated_at } : s));

afterEach(cleanup);
beforeEach(() => {
  mockSupabaseFetch.mockReset();
  mockAdminFetch.mockReset();
});

describe("staleLine", () => {
  it("says nothing while the registry and the switches are as AP's pages read them", () => {
    expect(staleLine(REGISTRY, LIVE, "2026-12-11")).toBeNull();
  });

  it("names a test AP reads as running once its decision date has passed", () => {
    expect(staleLine(REGISTRY, LIVE, "2026-12-23")).toBe(
      "AP may be out of date: #1015 “Choose your price: today's picker (€1.99 lowest) vs Marcus's €3.99 picker (€6.99 first)” passed its decision date (22 Dec 2026)."
    );
  });

  it("names a test AP reads as running that the registry ended, and a running test AP doesn't read", () => {
    const registry = [
      ...REGISTRY.map((t) =>
        t.id === 1015 ? { ...t, status: "completed", updated_at: "2026-12-22T10:00:00Z" } : t
      ),
      test(16, "A new test", "active", "2026-12-20", "2027-01-10", "2026-12-19T12:00:00Z"),
    ];
    expect(staleLine(registry, LIVE, "2026-12-11")).toBe(
      "AP may be out of date: #1015 “Choose your price: today's picker (€1.99 lowest) vs Marcus's €3.99 picker (€6.99 first)” is completed in the registry (changed 22 Dec 2026); #16 “A new test” is running in the registry (from 20 Dec 2026), and AP doesn't read it."
    );
  });

  it("reads the landing test as ended: until the registry closes #12, the line says so", () => {
    const open = REGISTRY.map((t) => (t.id === 12 ? { ...t, status: "active" } : t));
    expect(staleLine(open, LIVE, "2026-12-11")).toBe(
      "AP may be out of date: #12 “New pain-point page vs video page (landing round 4)” is running in the registry (from 27 Nov 2026), and AP doesn't read it."
    );
  });

  it("reads the Survey 2.0 test as ended: a registry that still runs it is the one out of date", () => {
    const open = REGISTRY.map((t) => (t.id === 14 ? { ...t, status: "active" } : t));
    expect(staleLine(open, LIVE, "2026-12-11")).toBe(
      "AP may be out of date: #14 “Survey 2.0 vs today's survey (Mark's rework)” is running in the registry (from 28 Nov 2026), and AP doesn't read it."
    );
  });

  it("names a switch in the other state at its Berlin time, and switches turned together as one change", () => {
    let switches = turned("survey_2", false, "2026-12-15T09:21:00Z");
    switches = switches.map((s) =>
      s.key === "email_i1_v2" || s.key === "email_i2"
        ? { ...s, enabled: false, updated_at: "2026-12-16T12:00:00Z" }
        : s
    );
    switches = switches.map((s) =>
      s.key === "email_nl_4" ? { ...s, enabled: true, updated_at: "2026-12-17T09:00:00Z" } : s
    );
    expect(staleLine(REGISTRY, switches, "2026-12-11")).toBe(
      "AP may be out of date: Survey 2.0 was switched off (15 Dec 2026, 10:21); email I1, email I2 were switched off (16 Dec 2026, 13:00); newsletter email 4 was switched on (17 Dec 2026, 10:00)."
    );
  });

  it("reads the skip-the-landing-page test as on: switched off, the line says so", () => {
    const off = [{ key: "landing_skip_test", enabled: false, updated_at: "2027-01-20T09:00:00Z" }];
    expect(staleLine([], off, "2027-01-20")).toBe(
      "AP may be out of date: the skip-the-landing-page test was switched off (20 Jan 2027, 10:00)."
    );
  });

  it("says nothing of a planned test before its first day, and everything from that day on", () => {
    // Shipped off and still a draft in the registry: AP shows nothing of it yet, so nothing is out
    // of date. On its first day, still a draft and still off, both are.
    const name = "Skip the landing page";
    const draft = [
      test(LANDING_TEST_ID, name, "draft", "2027-01-06", "2027-02-03", "2026-12-29T21:29:36Z"),
    ];
    const off = [{ key: "landing_skip_test", enabled: false, updated_at: "2027-01-01T18:30:00Z" }];
    expect(staleLine(draft, off, "2027-01-05")).toBeNull();
    expect(staleLine(draft, off, LANDING_TEST_START_DAY)).toBe(
      "AP may be out of date: #1016 “Skip the landing page” is draft in the registry (changed 29 Dec 2026); the skip-the-landing-page test was switched off (1 Jan 2027, 19:30)."
    );
  });

  it("says nothing of a switch with no row or a test the registry lacks: neither has a date", () => {
    const switches = LIVE.filter((s) => s.key !== "pay_to_start_checkout");
    expect(
      staleLine(
        REGISTRY.filter((t) => t.id !== 1015),
        switches,
        "2026-12-11"
      )
    ).toBeNull();
  });

  it("states what AP assumes of every email's switch, so a new email's switch needs a word here", () => {
    const keys = new Set(SWITCHES.map(([key]) => key));
    const emails = [
      ...Object.values(EMAIL_SWITCHES),
      ...SERIES.map((e) => e.flag),
      ...Object.values(FOLLOW_UPS).map((e) => e.flag),
      "email_libido_sd",
    ];
    expect(emails.filter((key) => !keys.has(key))).toEqual([]);
  });
});

describe("fetchStaleLine", () => {
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

  it("reads the registry and the switches", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      ok(path.startsWith("/rest/v1/admin_experiment") ? REGISTRY : LIVE)
    );
    expect(await fetchStaleLine(new Date("2026-12-23T09:48:00Z"))).toContain(
      "#1015 “Choose your price: today's picker (€1.99 lowest) vs Marcus's €3.99 picker (€6.99 first)” passed its decision date"
    );
    expect(mockSupabaseFetch.mock.calls.map(([path]) => path)).toEqual([
      "/rest/v1/admin_experiment?select=id,name,status,start_date,decision_date,updated_at&order=id",
      "/rest/v1/system_flags?select=key,enabled,updated_at",
    ]);
  });

  it("shows nothing when either can't be read: never an error", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/system_flags")
        ? { ok: false, status: 500, json: async () => ({}) }
        : ok(REGISTRY)
    );
    expect(await fetchStaleLine(new Date("2026-12-12T09:48:00Z"))).toBeNull();
    mockSupabaseFetch.mockRejectedValue(new Error("timeout"));
    expect(await fetchStaleLine(new Date("2026-12-12T09:48:00Z"))).toBeNull();
  });
});

describe("the line on every AP page", () => {
  const status = (stale: string | null) => ({
    data: {
      email: "mb@loveiq.org",
      role: "viewer",
      database: { name: "Production", ok: true },
      ga4: { lastDay: "2026-12-11" },
      posthog: { ok: true, lastEvent: null },
      stale,
    },
    error: null,
  });

  it("shows the state check's line at the top of the page, and nothing while AP matches", () => {
    mockAdminFetch.mockReturnValue(status("AP may be out of date: Survey 2.0 was switched off."));
    const shell = () =>
      createElement(
        ApStatusProvider,
        null,
        createElement("main", null, createElement(StaleLine), "Page")
      );
    const { unmount } = render(shell());
    // Inside the page, not above the shell: there it pushed the sidebar's Sign out below the fold.
    expect(within(screen.getByRole("main")).getByRole("status").textContent).toBe(
      "AP may be out of date: Survey 2.0 was switched off."
    );
    unmount();
    mockAdminFetch.mockReturnValue(status(null));
    render(shell());
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("main").textContent).toBe("Page");
  });
});

describe("GET /api/admin/ap/status", () => {
  afterEach(() => vi.useRealTimers());

  it("returns the state check's line, and reads PostHog's freshness from the site's own pages", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T09:48:00Z"));
    mockSupabaseFetch.mockImplementation(async (path: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        path.startsWith("/rest/v1/admin_experiment")
          ? REGISTRY
          : path.startsWith("/rest/v1/system_flags")
            ? LIVE
            : [],
    }));
    mockHogql.mockResolvedValue({ ok: true, rows: [["2026-12-12T09:40:00Z"]] });
    const res = await statusGet(new Request("http://localhost/api/admin/ap/status"));
    const body = (await res.json()) as { stale: string | null };
    expect(body.stale).toBe(
      "AP may be out of date: #1015 “Choose your price: today's picker (€1.99 lowest) vs Marcus's €3.99 picker (€6.99 first)” passed its decision date (22 Dec 2026)."
    );
    // A teammate reading AP is not the site's tracking working.
    expect(String(mockHogql.mock.calls[0]![0])).toContain(
      "coalesce(properties.$pathname, '') NOT LIKE '/admin%'"
    );
  });
});
