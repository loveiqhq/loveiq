import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: vi.fn(),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  cookieBanner,
  fetchCookieConsent,
  parseCookieConsent,
  type CookieDay,
} from "@features/admin/server/ap/cookie-consent";

/**
 * Our own cookie banner, in CookieYes's place since 4 Dec 2026: the Landing page's Cookie banner
 * section, read from ap_cookie_consent (20261204020000), one row per Berlin day and site.
 */
const day = (d: string, over: Partial<CookieDay> = {}): CookieDay => ({
  day: d,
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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the cookie banner's answers, as ap_cookie_consent sends them", () => {
  it("reads each day and site with its counts", () => {
    expect(
      parseCookieConsent([
        {
          day: "2026-12-04",
          site: "loveiq.org",
          first: 12,
          changes: 1,
          acceptAll: 7,
          rejectAll: 3,
          custom: 2,
          analytics: 8,
          advertisement: 7,
        },
      ])
    ).toEqual([
      day("2026-12-04", {
        first: 12,
        changes: 1,
        acceptAll: 7,
        rejectAll: 3,
        custom: 2,
        analytics: 8,
        advertisement: 7,
      }),
    ]);
  });

  it("reads nothing from what isn't a list, skips what isn't a row, and a missing count as 0", () => {
    expect(parseCookieConsent(null)).toEqual([]);
    expect(parseCookieConsent({ day: "2026-12-04" })).toEqual([]);
    expect(
      parseCookieConsent([null, "x", { day: "2026-12-05", site: "loveiq.org", first: "3" }])
    ).toEqual([day("2026-12-05", { first: 3 })]);
  });

  it("asks for the range's Berlin days", async () => {
    mockSupabaseFetch.mockResolvedValue(
      json([{ day: "2026-12-04", site: "loveiq.org", first: 2 }])
    );
    expect(await fetchCookieConsent("2026-12-04", "2026-12-10")).toEqual([
      day("2026-12-04", { first: 2 }),
    ]);
    expect(mockSupabaseFetch).toHaveBeenCalledWith(
      "/rest/v1/rpc/ap_cookie_consent",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ p_from: "2026-12-04", p_to: "2026-12-10" }),
      })
    );
  });

  it("gives null, never an empty list, when they can't be read", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(json({ message: "no function" }, 404));
    expect(await fetchCookieConsent("2026-12-04", "2026-12-10")).toBeNull();
    mockSupabaseFetch.mockRejectedValueOnce(new Error("timeout"));
    expect(await fetchCookieConsent("2026-12-04", "2026-12-10")).toBeNull();
  });
});

describe("the Cookie banner section", () => {
  it("counts loveiq.org's first answers, each choice and what they allowed as shares of them, and the later answers apart", () => {
    const c = cookieBanner(
      [
        day("2026-12-04", {
          first: 10,
          changes: 2,
          acceptAll: 6,
          rejectAll: 3,
          custom: 1,
          analytics: 7,
          advertisement: 6,
        }),
        day("2026-12-05", {
          first: 10,
          acceptAll: 4,
          rejectAll: 5,
          custom: 1,
          analytics: 4,
          advertisement: 4,
        }),
        // novutalent.com's own banner writes to the same log: not LoveIQ's visitors.
        day("2026-12-05", {
          site: "novutalent.com",
          first: 50,
          acceptAll: 50,
          analytics: 50,
          advertisement: 50,
        }),
      ],
      "2026-12-04",
      "2026-12-05"
    );
    expect(c.read).toBe(true);
    expect(c.stats.map((s) => [s.label, s.value])).toEqual([
      ["Answers", 20],
      ["Accept all", 0.5],
      ["Reject all", 0.4],
      ["Own choice", 0.1],
      ["Analytics allowed", 0.55],
      ["Ads allowed", 0.5],
      // Saved again in Cookie settings: a change, or the same choice again (7 Dec 2026's only one).
      ["Later answers", 2],
    ]);
    expect(c.stats.map((s) => s.note)).toEqual([
      "one per browser",
      "10 of 20 answers",
      "8 of 20 answers",
      "2 of 20 answers",
      "11 of 20 answers",
      "10 of 20 answers",
      "in Cookie settings",
    ]);
  });

  it("gives no share, never 0%, when nobody answered", () => {
    const c = cookieBanner([], "2026-12-04", "2026-12-05");
    expect(c.stats.map((s) => s.value)).toEqual([0, null, null, null, null, null, 0]);
  });

  it("lists each day of a range up to two weeks from 4 Dec 2026, a day nobody answered as 0", () => {
    const c = cookieBanner(
      [
        day("2026-12-05", {
          first: 4,
          changes: 1,
          acceptAll: 1,
          rejectAll: 3,
          analytics: 1,
          advertisement: 1,
        }),
      ],
      "2026-12-01",
      "2026-12-06"
    );
    expect(c.days).toEqual({ from: "2026-12-04", to: "2026-12-06" });
    expect(c.table.columns.map((x) => x.label)).toEqual([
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
    expect(c.table.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["4 Dec", null, null, null, 0, null, null, null, null, null, 0],
      ["5 Dec", null, null, null, 4, 0.25, 0.75, 0, 0.25, 0.25, 1],
      ["6 Dec", null, null, null, 0, null, null, null, null, null, 0],
    ]);
  });

  it("goes by week over a longer range, as AP's charts do", () => {
    const c = cookieBanner(
      [
        day("2026-12-04", { first: 2, acceptAll: 2, analytics: 2, advertisement: 2 }),
        day("2026-12-08", { first: 2, rejectAll: 2 }),
        day("2026-12-09", { first: 2, rejectAll: 1, custom: 1, analytics: 1 }),
      ],
      "2026-12-04",
      "2026-12-31"
    );
    expect(c.table.columns[0]!.label).toBe("Week");
    expect(c.table.rows.map((r) => [r.label, r.values[3], r.values[4], r.values[5]])).toEqual([
      ["30 Nov", 2, 1, 0],
      ["7 Dec", 4, 0, 0.75],
      ["14 Dec", 0, null, null],
      ["21 Dec", 0, null, null],
      ["28 Dec", 0, null, null],
    ]);
  });

  it("of the people who saw the banner (PostHog), the shares who answered it and accepted all, per day too", () => {
    const c = cookieBanner(
      [day("2026-12-04", { first: 5, acceptAll: 4, rejectAll: 1 })],
      "2026-12-04",
      "2026-12-05",
      {
        ok: true,
        value: [
          { day: "2026-12-04", shown: 10, answered: 6, accepted: 4 },
          { day: "2026-12-05", shown: 10, answered: 2, accepted: 1 },
        ],
      }
    );
    expect(c.reach.map((s) => [s.label, s.value, s.note])).toEqual([
      ["Saw the banner", 20, "people, in PostHog"],
      ["Answered", 0.4, "8 of 20 who saw it"],
      ["Accepted all", 0.25, "5 of 20 who saw it"],
    ]);
    expect(c.table.rows.map((r) => [r.label, ...r.values.slice(0, 3)])).toEqual([
      ["4 Dec", 10, 0.6, 0.4],
      ["5 Dec", 10, 0.2, 0.1],
    ]);
    expect(c.notes).toEqual([]);
  });

  it("leaves the reach blank and says why when PostHog can't be read, the answers still shown", () => {
    const c = cookieBanner(
      [day("2026-12-04", { first: 2, acceptAll: 2 })],
      "2026-12-04",
      "2026-12-04",
      {
        ok: false,
        error: "PostHog could not be read just now. Try again in a minute.",
      }
    );
    expect(c.reach.every((s) => s.value === null && s.note === undefined)).toBe(true);
    expect(c.stats[0]!.value).toBe(2);
    expect(c.notes).toEqual([
      "Saw the banner, Answered and Accepted all come from PostHog: PostHog could not be read just now. Try again in a minute.",
    ]);
  });

  it("reads nothing before 4 Dec 2026, and asks for a range reaching it", () => {
    const c = cookieBanner(null, "2026-11-01", "2026-12-03");
    expect(c.days).toBeNull();
    expect(c.stats.every((s) => s.value === null)).toBe(true);
    expect(c.table.rows).toEqual([]);
    expect(c.notes).toEqual([
      "Our own banner's answers start on 4 Dec 2026: pick a range reaching that day.",
    ]);
  });

  it("leaves every figure blank, not zero, when the answers couldn't be read", () => {
    const c = cookieBanner(null, "2026-12-04", "2026-12-10");
    expect(c.days).toEqual({ from: "2026-12-04", to: "2026-12-10" });
    expect(c.read).toBe(false);
    expect(c.stats.every((s) => s.value === null && s.note === undefined)).toBe(true);
    expect(c.table.rows).toEqual([]);
    expect(c.notes).toEqual([]);
  });
});
