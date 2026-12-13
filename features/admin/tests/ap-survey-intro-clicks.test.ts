/**
 * The intro's clicks from PostHog stop where the short guide began to take the intro's place
 * (Survey 2.0's switch-on, 28 Nov 2026, 18:01 Berlin): the guide has its own Skip Intro, Trust
 * Zone link and consent on the same page, and PostHog can't tell its visits from the intro's (on
 * 12 Dec 2026 the silhouette's share read 2.4% from 28 Nov to 11 Dec against 4.2% before).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const hogql = vi.hoisted(() => vi.fn());
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => hogql(...args),
}));
// The team's visits can't be read here: nobody is left out, and nothing fails.
vi.mock("@features/admin/server/supabase", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/supabase")>()),
  supabaseFetch: vi.fn(async () => ({ ok: false, status: 500, json: async () => [] })),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { parseFilters } from "@features/admin/server/ap/filters";
import { fetchSurveyIntroClicks } from "@features/admin/server/ap/posthog";
import { buildSurveyPage } from "@features/admin/server/ap/survey-page";

import { factsFixture } from "./ap-fixtures";

beforeEach(() => {
  hogql.mockReset();
  hogql.mockResolvedValue({ ok: true, cut: null, rows: [[100, 20, 60, 5, 3, 8, 55, 70, 31]] });
});

describe("the intro's clicks from PostHog", () => {
  it("are read up to the short guide's start, and say so", async () => {
    const r = await fetchSurveyIntroClicks("2026-11-20", "2026-12-11");
    expect(String(hogql.mock.calls[0]?.[0])).toContain(
      "timestamp < toDateTime('2026-11-28 17:01:45', 'UTC')"
    );
    expect(r).toMatchObject({ ok: true, value: { opened: 100, until: "28 Nov 2026, 18:01" } });
  });

  it("are read whole, with nothing to say, for a range that ends before it", async () => {
    const r = await fetchSurveyIntroClicks("2026-11-01", "2026-11-07");
    expect(String(hogql.mock.calls[0]?.[0])).toContain(
      "timestamp < toDateTime('2026-11-07 23:00:00', 'UTC')"
    );
    expect(r.ok && r.value.until).toBeUndefined();
  });

  it("are not read for a range from the guide's start on", async () => {
    const r = await fetchSurveyIntroClicks("2026-12-05", "2026-12-11");
    expect(hogql).not.toHaveBeenCalled();
    expect(r).toEqual({
      ok: false,
      error:
        "From 28 Nov 2026, 18:01 the short guide began to take the intro's place, and PostHog can't tell its clicks from the intro's: pick a range that starts before then.",
    });
  });
});

describe("the intro's tiles from PostHog", () => {
  it("say up to when they read it, and set no period beside a cut one", () => {
    // A range starting before our own records (17 Oct 2026): its tiles are PostHog's.
    const filters = parseFilters(
      { period: "custom", from: "2026-10-10", to: "2026-12-11" },
      "2026-12-12"
    );
    const clicks = {
      ...{ opened: 100, skipped: 20, agreed: 60, returned: 5, trust: 3, terms: 8 },
      ...{ answered: 55, reachedQ1: 70, silhouette: 31 },
    };
    const page = (until?: string) =>
      buildSurveyPage({
        facts: factsFixture({ from: filters.from, to: filters.to }),
        // A whole period before, all of it PostHog's: set beside the range's when that is whole too.
        previous: factsFixture({ from: "2026-08-25", to: "2026-10-09" }),
        benchmark: factsFixture(),
        benchmarkKind: "all",
        filters,
        today: "2026-12-12",
        now: new Date("2026-12-12T10:00:00Z"),
        questions: null,
        questionsError: null,
        introClicks: { ok: true, value: { ...clicks, ...(until ? { until } : {}) } },
        prevIntroClicks: { ok: true, value: clicks },
      }).intro.tiles;
    const cut = page("28 Nov 2026, 18:01");
    expect(cut.map((t) => t.note)).toEqual(Array(4).fill("PostHog's visits to 28 Nov 2026, 18:01"));
    expect(cut.map((t) => t.prev)).toEqual([null, null, null, null]);
    expect(cut[0]!.value).toBe(100);
    const whole = page();
    expect(whole.map((t) => t.note)).toEqual([undefined, undefined, undefined, undefined]);
    expect(whole.map((t) => t.prev)).toEqual([100, 0.6, 0.2, 1 - 0.7]);
  });
});
