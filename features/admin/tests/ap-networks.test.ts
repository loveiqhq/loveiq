import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTHOG_MAX_ROWS: 1000,
  POSTGREST_MAX_ROWS: 1000,
}));

import {
  buildNetworks,
  fetchVisitNetworks,
  type NetworkRead,
  type NetworkVisit,
} from "@features/admin/server/ap/networks";
import type { PostHogResult, SessionGroup } from "@features/admin/server/ap/posthog";

const FIRST = "2026-12-15";

const visit = (asn: number | null, country: string | null, over: Partial<NetworkVisit> = {}) =>
  ({
    day: "2026-12-16",
    src: null,
    med: null,
    ref: null,
    camp: null,
    arm: "white_card",
    asn,
    country,
    ...over,
  }) satisfies NetworkVisit;

const group = (sessions: number, over: Partial<SessionGroup> = {}): SessionGroup => ({
  bucket: "2026-12-16",
  src: null,
  med: null,
  ads: false,
  fb: false,
  ref: null,
  camp: null,
  term: null,
  sessions,
  ...over,
});

const ok = (groups: SessionGroup[]): PostHogResult<SessionGroup[]> => ({ ok: true, value: groups });

const build = (over: Partial<Parameters<typeof buildNetworks>[0]> = {}) =>
  buildNetworks({
    from: FIRST,
    to: "2026-12-21",
    blocked: null,
    read: { first: FIRST, visits: [] },
    sessions: ok([]),
    ...over,
  });

describe("AP Networks: what the visit log is asked for", () => {
  beforeEach(() => {
    mockSupabaseFetch.mockReset();
    mockFetchAllRows.mockReset();
  });

  it("finds the first day a visit carried a network, then reads the range's visits from it", async () => {
    mockSupabaseFetch.mockResolvedValueOnce({ ok: true, json: async () => [{ day: FIRST }] });
    mockFetchAllRows.mockResolvedValueOnce([
      {
        day: "2026-12-16",
        utm_source: null,
        utm_medium: null,
        referrer_host: "google.com",
        utm_campaign: null,
        landing_variant: "white_card",
        asn: 24940,
        country: "DE",
      },
    ]);
    const read = await fetchVisitNetworks("2026-12-01", "2026-12-21");
    expect(read).toEqual({
      first: FIRST,
      visits: [visit(24940, "DE", { ref: "google.com" })],
    });
    const first = String(mockSupabaseFetch.mock.calls[0]![0]);
    expect(first).toContain("/rest/v1/funnel_event?select=day&");
    expect(first).toContain("event_type=eq.unique_visitor");
    expect(first).toContain("asn=not.is.null");
    expect(first).toContain("order=day.asc&limit=1");
    const rows = String(mockFetchAllRows.mock.calls[0]![0]);
    // From the first day on: earlier visits have no network to read.
    expect(rows).toContain("day=gte.2026-12-15&day=lte.2026-12-21");
    expect(rows).toContain("event_type=eq.unique_visitor");
    expect(rows).toMatch(/select=[^&]*\basn\b/);
    expect(rows).toMatch(/select=[^&]*\bcountry\b/);
    expect(rows).toContain("order=day.asc,visitor_id.asc");
    // Never the throwaway visitor id.
    expect(rows).not.toMatch(/select=[^&]*visitor_id/);
  });

  it("reads no visits while none has a network, or for a range that ends before the first", async () => {
    mockSupabaseFetch.mockResolvedValueOnce({ ok: true, json: async () => [] });
    expect(await fetchVisitNetworks("2026-12-01", "2026-12-21")).toEqual({
      first: null,
      visits: [],
    });
    mockSupabaseFetch.mockResolvedValueOnce({ ok: true, json: async () => [{ day: FIRST }] });
    expect(await fetchVisitNetworks("2026-12-01", "2026-12-14")).toEqual({
      first: FIRST,
      visits: [],
    });
    expect(mockFetchAllRows).not.toHaveBeenCalled();
  });

  it("is null when the visit log can't be read, never an empty list", async () => {
    mockSupabaseFetch.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    expect(await fetchVisitNetworks("2026-12-15", "2026-12-21")).toBeNull();
    mockSupabaseFetch.mockResolvedValueOnce({ ok: true, json: async () => [{ day: FIRST }] });
    mockFetchAllRows.mockResolvedValueOnce(null);
    expect(await fetchVisitNetworks("2026-12-15", "2026-12-21")).toBeNull();
  });
});

describe("AP Networks: the section", () => {
  const read = (visits: NetworkVisit[]): NetworkRead => ({ first: FIRST, visits });

  it("ranks the networks by visits, names the large hosting ones and gives each its country", () => {
    const s = build({
      read: read([
        visit(132203, "SG"),
        visit(132203, "SG"),
        visit(132203, "CN"),
        visit(9146, "BA"),
        visit(9146, "BA"),
        visit(16509, "US"),
        visit(null, null),
      ]),
    });
    expect(s.blocked).toBeNull();
    const t = s.byNetwork.table!;
    expect(t.columns.map((c) => c.label)).toEqual(["Network", "Visits", "Share", "Country"]);
    expect(t.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["AS132203 · Tencent Cloud", 3, 3 / 7, "SG +1"],
      // A network we haven't named shows its number: here a home internet provider.
      ["AS9146", 2, 2 / 7, "BA"],
      ["AS16509 · Amazon (AWS)", 1, 1 / 7, "US"],
      ["No network recorded", 1, 1 / 7, null],
    ]);
    expect(s.kpis.visits).toBe(7);
  });

  it("keeps the twenty busiest networks and counts the rest in one row", () => {
    const many = Array.from({ length: 22 }, (_, i) => visit(64500 + i, "DE"));
    const s = build({ read: read([...many, visit(64500, "DE")]) });
    const rows = s.byNetwork.table!.rows;
    expect(rows).toHaveLength(21);
    expect(rows[0]!.label).toBe("AS64500");
    expect(rows[0]!.values[0]).toBe(2);
    expect(rows.at(-1)!.label).toBe("Other networks (2)");
    expect(rows.at(-1)!.values).toEqual([2, 2 / 23, null]);
  });

  it("counts visits as the page does: our probes, pay to start's and our redirects' left out", () => {
    const s = build({
      read: read([
        visit(24940, "DE"),
        visit(24940, "DE", { src: "prod-verification" }),
        visit(24940, "DE", { med: "probe" }),
        visit(24940, "DE", { arm: "pay_to_start" }),
        // A visit our own redirect domain referred (20261213003000): not a visit.
        visit(24940, "DE", { ref: "tryloveiq.com" }),
      ]),
    });
    expect(s.kpis.visits).toBe(1);
    expect(s.byNetwork.table!.rows.map((r) => r.values[0])).toEqual([1]);
  });

  it("sets PostHog's visits beside the visit log's over the same days, our probes left out", () => {
    const s = build({
      read: read([visit(24940, "DE"), visit(24940, "DE"), visit(9146, "BA")]),
      sessions: ok([
        group(1),
        group(1, { src: "google", med: "cpc" }),
        group(5, { src: "verify" }),
      ]),
    });
    expect(s.kpis).toEqual({ visits: 3, sessions: 2, perSession: 1.5 });
  });

  it("dates the measuring, and cuts a range that begins before it to the first day", () => {
    const whole = build({ read: read([visit(24940, "DE")]) });
    expect(whole.note).toContain("Measuring since 15 Dec 2026");
    const early = build({
      from: "2026-12-01",
      read: read([visit(24940, "DE", { day: "2026-12-15" })]),
      sessions: ok([group(4)]),
    });
    expect(early.note).toContain("Measuring since 15 Dec 2026");
    expect(early.kpis.visits).toBe(1);
    // PostHog's visits of the range can't be cut to the same days: none is set beside them.
    expect(early.kpis.sessions).toBeNull();
    expect(early.kpis.perSession).toBeNull();
    expect(early.note).toContain("pick a range from 15 Dec 2026 on");
  });

  it("says why PostHog is blank, and never reads a missing figure as 0", () => {
    const visits = read([visit(24940, "DE")]);
    expect(build({ read: visits, sessions: null }).note).toContain(
      "PostHog was not read for this range."
    );
    const failed = build({ read: visits, sessions: { ok: false, error: "PostHog is down." } });
    expect(failed.note).toContain("PostHog is down.");
    expect(failed.kpis).toEqual({ visits: 1, sessions: null, perSession: null });
    expect(build({ read: visits, sessions: ok([]) }).kpis.perSession).toBeNull();
  });

  it("says why the table is blank: unread, nothing measured yet, or a range before measuring", () => {
    expect(build({ read: null }).byNetwork.why).toBe("The visit log could not be read just now.");
    expect(build({ read: { first: null, visits: [] } }).byNetwork.why).toMatch(
      /^No visit has a network yet/
    );
    expect(
      build({ from: "2026-12-01", to: "2026-12-14", read: { first: FIRST, visits: [] } }).byNetwork
        .why
    ).toMatch(/from 15 Dec 2026: pick a range that reaches it\.$/);
    for (const s of [build({ read: null }), build({ read: { first: null, visits: [] } })]) {
      expect(s.byNetwork.table).toBeNull();
      expect(s.kpis).toEqual({ visits: null, sessions: null, perSession: null });
    }
  });

  it("is blank under a filter: the visit log keeps no source, device or tier to narrow by", () => {
    const s = build({ blocked: "This is of all traffic.", read: read([visit(24940, "DE")]) });
    expect(s.blocked).toBe("This is of all traffic.");
    expect(s.byNetwork.table).toBeNull();
  });
});
