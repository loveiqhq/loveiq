// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// The team's own PostHog visits (teamVisits), which every PostHog figure leaves out; unset, a
// read fails and leaves nobody out, as an unconfigured Supabase does.
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/admin/server/supabase")>()),
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));
// The screen test draws a payload the builder made, without the network or the URL.
const screenData = vi.hoisted(() => ({ payload: null as unknown }));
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

import { addDays } from "@features/admin/server/ap/days";
import { parseFilters } from "@features/admin/server/ap/filters";
import type { PtsPayload } from "@features/admin/server/ap/pay-to-start";
import {
  buildLanding,
  engagementWindows,
  HERO_VIDEO_SEEN_FROM,
  HERO_VIDEO_TAP_FROM,
  heroVideoWindow,
  LANDING_TESTS,
  PAY_TO_START_LAST_DAY,
  testLine,
  testWindow,
} from "@features/admin/server/ap/landing";
import {
  fetchHeroVideo,
  fetchLandingEngagement,
  fetchLandingTime,
  type HeroVideo,
  type LandingArmEngagement,
  type PostHogResult,
} from "@features/admin/server/ap/posthog";
import ApLanding from "@features/admin/ui/ap/ApLanding";
import { fields as LANDING_FIELDS } from "@features/admin/ui/ap/fields/landing";
import {
  LANDING_HERO_LAST_DAY,
  LANDING_HERO_RESTART_DAY,
  LANDING_HERO_VIDEO_LAUNCH_DAY,
  LANDING_PAIN_POINT_LAST_DAY,
  LANDING_PAIN_POINT_START_DAY,
  LANDING_PAIN_POINT_C_LAST_DAY,
  LANDING_PAIN_POINT_C_START_DAY,
  LANDING_TEST_ID,
  LANDING_TEST_START_DAY,
} from "@shared/experiments/landingVariant";

import { factsFixture, sub } from "./ap-fixtures";

/**
 * PostHog's engagement for one arm: `sessions` visits, `bounced` of them bounced, a tenth
 * clicked a call to action, everyone scrolled a quarter and half of them half way.
 */
const ph = (arm: string, sessions: number, bounced: number): LandingArmEngagement => {
  const mean = arm === "white_video" ? 9 : 8;
  return {
    arm,
    sessions,
    bounced,
    cta: Math.round(sessions / 10),
    leaves: sessions,
    scroll: [sessions, Math.round(sessions / 2), 0, 0],
    medianSeconds: 5,
    meanSeconds: mean,
    timed: sessions,
    sqSeconds: sessions * (100 + mean ** 2),
  };
};

/**
 * PostHog's hero video over 14-28 Oct 2026 as read live on 29 Oct (8 of the 364 who saw it
 * started it), with one failed start, which that range didn't have, to read its row.
 */
const video = (over: Partial<HeroVideo> = {}): HeroVideo => ({
  saw: 364,
  tapped: 0,
  started: 8,
  reached: [6, 3, 2],
  finished: 0,
  failed: 1,
  ...over,
});

/** Under the block while taps aren't recorded for all of the range's days (from 5 Nov 2026). */
const TAP_NOTE =
  "Tapped play is recorded from 5 Nov 2026, so here it counts fewer people than Started: Started, a tap whose film began, is the closest measure for the days before it.";

const test = (key: string) => LANDING_TESTS.find((t) => t.key === key)!;
const now = new Date("2026-10-13T12:00:00Z");

describe("landing test windows", () => {
  it("runs a live test to yesterday, or today in a range running through today, and clips every test to the range", () => {
    expect(testWindow(test("pain-point-c"), "2026-11-01", "2026-11-30", "2026-12-01")).toEqual({
      from: LANDING_PAIN_POINT_C_START_DAY,
      to: "2026-11-30",
    });
    // "Today" (or a range running through it) reads the test's visits of today too.
    expect(testWindow(test("pain-point-c"), "2026-12-01", "2026-12-01", "2026-12-01")).toEqual({
      from: "2026-12-01",
      to: "2026-12-01",
    });
    // B's test keeps its own days once C took its half, as an ended test does.
    expect(testWindow(test("pain-point"), "2026-11-01", "2026-11-30", "2026-12-01")).toEqual({
      from: LANDING_PAIN_POINT_START_DAY,
      to: LANDING_PAIN_POINT_LAST_DAY,
    });
    expect(testWindow(test("pain-point"), "2026-11-27", "2026-11-30", "2026-12-01")).toBeNull();
    // An ended test keeps its own days: clipped to the range, or none outside it.
    expect(testWindow(test("hero"), "2026-10-01", "2026-11-30", "2026-12-01")).toEqual({
      from: LANDING_HERO_RESTART_DAY,
      to: LANDING_HERO_LAST_DAY,
    });
    expect(testWindow(test("hero"), "2026-11-12", "2026-11-30", "2026-12-01")).toBeNull();
    expect(testWindow(test("hero-first-run"), "2026-10-10", "2026-10-31", "2026-11-01")).toEqual({
      from: "2026-10-10",
      to: "2026-10-13",
    });
    expect(testWindow(test("hero-first-run"), "2026-10-14", "2026-10-31", "2026-11-01")).toBeNull();
    expect(testWindow(test("hero-first-run"), "2026-09-01", "2026-10-31", "2026-11-01")).toEqual({
      from: LANDING_HERO_VIDEO_LAUNCH_DAY,
      to: "2026-10-13",
    });
  });

  it("reads PostHog per arm only for the tests since round 3", () => {
    const keys = engagementWindows("2026-08-01", "2026-11-30", "2026-12-01").map((w) => w.key);
    expect(keys).toEqual(["pain-point-c", "pain-point", "hero", "hero-first-run"]);
    expect(test("hero-first-run").from).toBe(LANDING_HERO_VIDEO_LAUNCH_DAY);
  });

  it("lists the running test first, then version C's, round 4's B, paused, then #6, the video kept", () => {
    expect(LANDING_TESTS.map((t) => [t.key, t.name, t.arms])).toEqual([
      ["skip", "LP skipped vs. pain-point page C", ["lp_shown", "lp_skipped", "lp_wizard_skipped"]],
      ["pain-point-c", "Pain-point page C vs. video page", ["video", "pain_point_c"]],
      ["pain-point", "Pain-point page vs. video page", ["video", "pain_point"]],
      ["hero", "Video page vs. question card", ["white_card", "white_video"]],
      [
        "hero-first-run",
        "Video page vs. question card · first run (7–13 Oct)",
        ["white_card", "white_video"],
      ],
    ]);
    // Mark's card "Skip the Landing Page": from its first whole day, read over four weeks.
    expect(test("skip")).toMatchObject({
      code: `#${LANDING_TEST_ID}`,
      from: LANDING_TEST_START_DAY,
      to: null,
      decision: "2027-02-03",
    });
    // Sync 24 Nov 2026: C takes B's half from its first whole day, B keeps the days it ran.
    // Sync 25 Nov 2026: a follow-up test gets its own number, stacked on #10, same control.
    // 21 Dec 2026: ended on its last whole day before the switch, with the new page kept.
    expect(test("pain-point-c")).toMatchObject({
      code: "#12",
      from: LANDING_PAIN_POINT_C_START_DAY,
      to: LANDING_PAIN_POINT_C_LAST_DAY,
      winner: "pain_point_c",
    });
    // B's last whole day: C went live early on 26 Nov (B had 7 visits that day), in neither test.
    expect(test("pain-point")).toMatchObject({
      code: "#10",
      from: "2026-11-18",
      to: "2026-11-25",
    });
    expect(test("pain-point").winner).toBeUndefined();
    // Registry #6 ran 14 Oct – 11 Nov 2026, and the 10 Nov sync kept the video.
    expect(test("hero")).toMatchObject({
      from: "2026-10-14",
      to: "2026-11-11",
      winner: "white_video",
    });
    expect(test("hero-first-run").to).toBe("2026-10-13");
  });

  it("shows queries that read each test by its own versions, as the page does", () => {
    const sql = Object.values(LANDING_FIELDS).map((f) => f.query.text.replace(/\s+/g, " "));
    const tests = sql.filter((q) => q.includes("test_runs AS"));
    const posthog = sql.filter((q) => q.includes("arrayJoin([if((run ="));
    expect(tests.length).toBeGreaterThan(0);
    expect(posthog.length).toBeGreaterThan(0);
    for (const t of [test("pain-point-c"), test("pain-point")]) {
      for (const q of tests)
        for (const arm of t.arms) expect(q).toContain(`('${t.code}', '${arm}', DATE '${t.from}'`);
      for (const q of posthog)
        expect(q).toContain(`run = '${t.code}' AND arm IN ('${t.arms[0]}', '${t.arms[1]}')`);
    }
    // The versions that skip the page have visits like any other, and nothing to read on a page
    // they don't open.
    const skip = test("skip");
    for (const q of tests)
      for (const arm of skip.arms)
        expect(q).toContain(`('${skip.code}', '${arm}', DATE '${skip.from}', (now()`);
    for (const q of posthog) {
      expect(q).toContain(`run = '${skip.code}' AND arm = 'lp_shown'`);
      expect(q).not.toMatch(/lp_(wizard_)?skipped/);
    }
  });

  it("reads the hero video from the first whole day PostHog recorded who saw it", () => {
    // cta_seen 'hero_video' is sent from 12 Oct 2026, 13:00 (Berlin); plays from 8 Oct.
    expect(HERO_VIDEO_SEEN_FROM).toBe("2026-10-13");
    expect(heroVideoWindow("2026-10-14", "2026-10-28")).toEqual({
      from: "2026-10-14",
      to: "2026-10-28",
    });
    expect(heroVideoWindow("2026-09-29", "2026-10-28")).toEqual({
      from: "2026-10-13",
      to: "2026-10-28",
    });
    expect(heroVideoWindow("2026-10-13", "2026-10-13")).toEqual({
      from: "2026-10-13",
      to: "2026-10-13",
    });
    expect(heroVideoWindow("2026-10-01", "2026-10-12")).toBeNull();
  });
});

describe("the hero video block", () => {
  const page = (from: string, to: string, read?: PostHogResult<HeroVideo> | null) =>
    buildLanding({
      facts: factsFixture({ from, to, visits: [], starts: [], subs: [], money: [] }),
      previous: null,
      filters: parseFilters({ period: "custom", from, to }, "2026-10-29"),
      today: "2026-10-29",
      now: new Date("2026-10-29T10:00:00Z"),
      armEngagement: {},
      engagement: null,
      video: read,
    });

  it("lists each step's people and their share of the people who saw the video", () => {
    const block = page("2026-10-14", "2026-10-28", { ok: true, value: video() }).heroVideo;
    expect(block.days).toEqual({ from: "2026-10-14", to: "2026-10-28" });
    const steps = block.steps?.ok ? block.steps.value : [];
    expect(steps.map((s) => [s.key, s.label, s.people])).toEqual([
      ["saw", "Saw the video", 364],
      ["tapped", "Tapped play", 0],
      ["started", "Started", 8],
      ["p25", "Reached 25%", 6],
      ["p50", "Reached 50%", 3],
      ["p75", "Reached 75%", 2],
      ["finished", "Finished", 0],
      ["failed", "Failed to start", 1],
    ]);
    // Every row a share of the people who saw it: 8 of 364 started it, the hand count's 2.2%.
    expect(steps.map((s) => s.share)).toEqual([
      1,
      0,
      8 / 364,
      6 / 364,
      3 / 364,
      2 / 364,
      0,
      1 / 364,
    ]);
    // Films started while no tap was recorded: taps came with a later release, as it says.
    expect(block.notes).toEqual([TAP_NOTE]);
    const tapped = page("2026-10-14", "2026-10-28", { ok: true, value: video({ tapped: 9 }) });
    expect(tapped.heroVideo.notes).toEqual([]);
  });

  it("reads from 13 Oct 2026 for a range starting earlier, and nothing for a range before it", () => {
    const early = page("2026-10-01", "2026-10-20", { ok: true, value: video({ tapped: 9 }) });
    expect(early.heroVideo.days).toEqual({ from: "2026-10-13", to: "2026-10-20" });
    expect(early.heroVideo.notes).toEqual([
      "Read from 13 Oct 2026: PostHog records who saw the video from that day, and a play before it would have no view to be a share of.",
    ]);
    expect(page("2026-10-01", "2026-10-12").heroVideo).toEqual({
      days: null,
      steps: null,
      notes: [
        "PostHog records who saw the video from 13 Oct 2026: pick a range reaching that day.",
      ],
    });
  });

  it("passes PostHog's failure on, and leaves every share blank when nobody saw it", () => {
    const failed = {
      ok: false as const,
      error: "PostHog could not be read just now. Try again in a minute.",
    };
    expect(page("2026-10-14", "2026-10-20", failed).heroVideo).toEqual({
      days: { from: "2026-10-14", to: "2026-10-20" },
      steps: failed,
      notes: [],
    });
    // Not read at all: no figures, and no error of PostHog's to show.
    expect(page("2026-10-14", "2026-10-20").heroVideo.steps).toBeNull();
    const nobody = page("2026-10-14", "2026-10-20", {
      ok: true,
      value: { saw: 0, tapped: 0, started: 0, reached: [0, 0, 0], finished: 0, failed: 0 },
    }).heroVideo.steps;
    expect(nobody?.ok && nobody.value.map((s) => s.share)).toEqual(Array(8).fill(null));
  });
});

describe("buildLanding", () => {
  const filters = parseFilters(
    { period: "custom", from: "2026-10-01", to: "2026-10-07" },
    "2026-10-13"
  );
  const armFacts = () =>
    factsFixture({
      visits: [
        { day: "2026-10-06", arm: "white_card", src: null, n: 50 },
        { day: "2026-10-07", arm: "white_card", src: null, n: 100 },
        { day: "2026-10-07", arm: "white_video", src: null, n: 120 },
        { day: "2026-10-07", arm: "white_card", src: "prod-verification", n: 7 },
        { day: "2026-10-07", arm: "unknown", src: null, n: 30 },
      ],
      starts: [
        {
          day: "2026-10-07",
          known: true,
          src: "google",
          med: "cpc",
          ads: true,
          arm: "white_card",
          device: "iOS",
          finished: true,
          camp: null,
          term: null,
          cq: null,
          email: true,
          n: 12,
        },
        {
          day: "2026-10-07",
          known: true,
          src: "prod-verification",
          med: null,
          ads: false,
          arm: "white_card",
          device: null,
          finished: true,
          camp: null,
          term: null,
          cq: null,
          email: true,
          n: 2,
        },
        {
          day: "2026-10-07",
          known: true,
          src: null,
          med: null,
          ads: false,
          arm: "white_video",
          device: null,
          finished: false,
          camp: null,
          term: null,
          cq: null,
          email: false,
          n: 18,
        },
      ],
      subs: [
        sub({
          id: 1,
          day: "2026-10-07",
          arm: "white_card",
          paidAt: "2026-10-08T00:00:00Z",
          sales: 1,
          revenue: 6.99,
          full: true,
        }),
        sub({
          id: 2,
          day: "2026-10-07",
          arm: "white_card",
          src: "prod-verification",
          med: null,
          ads: false,
        }),
        sub({ id: 3, day: "2026-10-06", arm: "white_card" }),
      ],
    });

  it("counts each arm's visits, starts and people inside the test's own days, without probes", () => {
    const p = buildLanding({
      facts: armFacts(),
      previous: null,
      filters,
      today: "2026-10-13",
      now,
      armEngagement: {},
      engagement: null,
    });
    const [a, b] = p.rows;
    expect(p.rows).toHaveLength(2);
    expect(a).toMatchObject({
      testKey: "hero-first-run",
      arm: "white_card",
      from: "2026-10-07",
      to: "2026-10-07",
      visits: 100,
      starts: 12,
      subs: 1,
      paid: 1,
      revenue: 6.99,
      status: "Ended",
      // The arm's days (7 Oct) are before the EUR 1.99 was on sale (23 Oct): no rate, never 0%.
      preCvr: null,
    });
    // A full unlock per visit, as the table's other rates are.
    expect(a?.fullCvr).toBeCloseTo(0.01);
    expect(b).toMatchObject({ arm: "white_video", visits: 120, starts: 18, subs: 0, fullCvr: 0 });
    expect(a?.startCvr).toBeCloseTo(0.12);
    expect(a).toMatchObject({ bounce: null, cta: null, scroll: null });
  });

  it("names round 4's versions as the page does, A the video page and B the pain-point page", () => {
    const p = buildLanding({
      facts: factsFixture({
        from: "2026-11-17",
        to: "2026-11-23",
        asOf: "2026-11-24",
        visits: [
          { day: "2026-11-18", arm: "video", src: null, n: 80 },
          { day: "2026-11-18", arm: "pain_point", src: null, n: 90 },
          // Round 3's arm B on a re-rolled browser's first page: in no row of #10.
          { day: "2026-11-18", arm: "white_video", src: null, n: 5 },
        ],
        starts: [],
        subs: [],
      }),
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-11-17", to: "2026-11-23" },
        "2026-11-24"
      ),
      today: "2026-11-24",
      now: new Date("2026-11-24T12:00:00Z"),
      armEngagement: {},
      engagement: null,
    });
    // B's test has a last day: paused on 26 Nov 2026 (the registry's word), not ended or called.
    expect(p.rows.map((r) => [r.testKey, r.label, r.status, r.visits])).toEqual([
      ["pain-point", "Control · Video page (V3)", "Paused", 80],
      ["pain-point", "Variant · Pain-point page (V4)", "Paused", 90],
    ]);
  });

  it("names version C's test as the page does, the video page its control and C its variant", () => {
    const p = buildLanding({
      facts: factsFixture({
        from: "2026-11-27",
        to: "2026-11-30",
        asOf: "2026-12-01",
        visits: [
          { day: "2026-11-27", arm: "video", src: null, n: 70 },
          { day: "2026-11-27", arm: "pain_point_c", src: null, n: 75 },
          // A browser still holding B's cookie from before the switch: in no row of C's test.
          { day: "2026-11-27", arm: "pain_point", src: null, n: 4 },
        ],
        starts: [],
        subs: [],
      }),
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-11-27", to: "2026-11-30" },
        "2026-12-01"
      ),
      today: "2026-12-01",
      now: new Date("2026-12-01T12:00:00Z"),
      armEngagement: {},
      engagement: null,
    });
    expect(p.rows.map((r) => [r.testKey, r.label, r.status, r.visits])).toEqual([
      ["pain-point-c", "Control · Video page (V3)", "Ended", 70],
      ["pain-point-c", "Variant · Pain-point page C (V4 C)", "Winner", 75],
    ]);
  });

  it("gives the versions that skip the page visits and finishers, and no page engagement", () => {
    const p = buildLanding({
      facts: factsFixture({
        from: "2027-01-05",
        to: "2027-01-12",
        asOf: "2027-01-13",
        visits: [
          // The evening the switch went on: before the first counted day, in no row.
          { day: "2027-01-05", arm: "lp_shown", src: null, n: 9 },
          { day: "2027-01-06", arm: "lp_shown", src: null, n: 100 },
          { day: "2027-01-06", arm: "lp_skipped", src: null, n: 104 },
          { day: "2027-01-06", arm: "lp_wizard_skipped", src: null, n: 98 },
          // The page outside the test (robots, the switch off): in no version.
          { day: "2027-01-06", arm: "pain_point_c", src: null, n: 7 },
        ],
        starts: [],
        subs: [
          sub({ id: 1, day: "2027-01-06", at: "2027-01-06T10:00:00Z", arm: "lp_shown" }),
          sub({ id: 2, day: "2027-01-06", at: "2027-01-06T10:00:00Z", arm: "lp_skipped" }),
          sub({ id: 3, day: "2027-01-07", at: "2027-01-07T10:00:00Z", arm: "lp_skipped" }),
          sub({ id: 4, day: "2027-01-07", at: "2027-01-07T10:00:00Z", arm: "lp_wizard_skipped" }),
        ],
      }),
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2027-01-05", to: "2027-01-12" },
        "2027-01-13"
      ),
      today: "2027-01-13",
      now: new Date("2027-01-13T12:00:00Z"),
      // People of those versions do open the page, coming back from the survey.
      armEngagement: {
        skip: {
          ok: true,
          value: [ph("lp_shown", 90, 45), ph("lp_skipped", 40, 1), ph("lp_wizard_skipped", 30, 1)],
        },
      },
      engagement: null,
    });
    expect(p.rows.map((r) => [r.testKey, r.label, r.status, r.visits, r.subs])).toEqual([
      ["skip", "Control · Pain-point page C (V4 C)", "Running", 100, 1],
      ["skip", "Variant · LP skipped", "Running", 104, 2],
      ["skip", "Variant · LP and wizard skipped", "Running", 98, 1],
    ]);
    expect(p.rows[0]).toMatchObject({ bounce: 0.5, phSessions: 90 });
    // One bounce in 40 would read as a page that loses nobody.
    for (const row of p.rows.slice(1))
      expect(row).toMatchObject({
        bounce: null,
        phSessions: null,
        medianSeconds: null,
        cta: null,
        scroll: null,
      });
    expect(p.tests).toEqual([
      `#${LANDING_TEST_ID} LP skipped vs. pain-point page C: Running since 6 Jan 2027; its decision is due 3 Feb 2027. A third of the people who arrive see the page, a third go straight to the survey and a third straight to its first question, past the wizard. Both versions that skip the page count as visits here before they're sent on, and have no bounce, time, CTA clicks or scroll: they haven't seen the page. In all three a start is a first question answered, not the survey opened.`,
    ]);
  });

  it("counts a pre-unlock per visit, as its other rates are, once the EUR 1.99 is on sale", () => {
    // The running test's days 24-30 Oct: 200 visits to version A, one finisher who paid
    // EUR 1.99 and then the full report, one who paid nothing, and E07's EUR 0 gift is none.
    const at = Date.parse("2026-10-25T12:00:00Z") / 1000;
    const facts = factsFixture({
      from: "2026-10-24",
      to: "2026-10-30",
      visits: [{ day: "2026-10-25", arm: "white_card", src: null, n: 200 }],
      starts: [],
      subs: [
        sub({
          id: 1,
          day: "2026-10-25",
          at: "2026-10-25T10:00:00Z",
          arm: "white_card",
          pays: [
            [at, 1.99, "initial"],
            [at + 60, 19.99, "full_report"],
          ],
        }),
        sub({ id: 2, day: "2026-10-25", at: "2026-10-25T11:00:00Z", arm: "white_card" }),
        sub({
          id: 3,
          day: "2026-10-26",
          at: "2026-10-26T11:00:00Z",
          arm: "white_card",
          pays: [[at, 0, "initial"]],
        }),
      ],
      money: [],
    });
    const p = buildLanding({
      facts,
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-10-24", to: "2026-10-30" },
        "2026-10-31"
      ),
      today: "2026-10-31",
      now: new Date("2026-10-31T10:00:00Z"),
      armEngagement: {},
      engagement: null,
    });
    const a = p.rows.find((r) => r.arm === "white_card")!;
    expect(a.preCvr).toBeCloseTo(1 / 200);
    // The tile: finished surveys pre-unlocked over all finished surveys.
    expect(p.tiles.find((t) => t.key === "pre-cvr")!.value).toBeCloseTo(1 / 3);
    // "Free survey" sells it only through the report's gate: off, and none sold, blank with why.
    const page = (subs: ReturnType<typeof sub>[], gateOn: boolean | null) =>
      buildLanding({
        facts: factsFixture({ ...facts, subs }),
        previous: null,
        filters: parseFilters(
          { period: "custom", from: "2026-10-24", to: "2026-10-30", funnel: "free" },
          "2026-10-31"
        ),
        today: "2026-10-31",
        now: new Date("2026-10-31T10:00:00Z"),
        armEngagement: {},
        engagement: null,
        gateOn,
      });
    const free = (subs: ReturnType<typeof sub>[], gateOn: boolean | null) =>
      page(subs, gateOn).tiles.find((t) => t.key === "pre-cvr")!;
    const none = [sub({ id: 2, day: "2026-10-25", at: "2026-10-25T11:00:00Z", arm: "white_card" })];
    const off = "Not sold in the free survey: the pre-unlock page is switched off.";
    expect(free(none, false)).toMatchObject({ value: null, blocked: off });
    expect(free(none, true).value).toBe(0);
    expect(free(facts.subs, false).value).toBeCloseTo(1 / 3);
    // The tests' arms likewise, and the page says why once.
    const offPage = page(none, false);
    expect(offPage.rows.find((r) => r.arm === "white_card")!.preCvr).toBeNull();
    expect(offPage.notes).toContain(off);
    expect(page(none, true).rows.find((r) => r.arm === "white_card")!.preCvr).toBe(0);
  });

  it("takes bounce, time, CTA clicks and scroll from PostHog where it saw 30 visits an arm", () => {
    const live = factsFixture({
      from: "2026-10-14",
      to: "2026-10-20",
      visits: [],
      starts: [],
      subs: [],
    });
    const f = parseFilters(
      { period: "custom", from: "2026-10-14", to: "2026-10-20" },
      "2026-10-21"
    );
    const arms = {
      ok: true as const,
      value: [ph("white_card", 200, 80), ph("white_video", 20, 5)],
    };
    const p = buildLanding({
      facts: live,
      previous: null,
      filters: f,
      today: "2026-10-21",
      now,
      armEngagement: { hero: arms },
      engagement: arms,
    });
    const card = p.rows.find((r) => r.arm === "white_card")!;
    expect(card).toMatchObject({ bounce: 0.4, cta: 0.1, scroll: [1, 0.5, 0, 0], meanSeconds: 8 });
    // 20 visits: too few to read.
    expect(p.rows.find((r) => r.arm === "white_video")).toMatchObject({
      bounce: null,
      cta: null,
      scroll: null,
    });
    // The average row: every landing visit the range had, both arms.
    expect(p.engagement).toMatchObject({ ok: true, value: { sessions: 220 } });
    expect(p.engagement && p.engagement.ok && p.engagement.value.bounce).toBeCloseTo(85 / 220);
  });

  it("says why an arm's engagement is blank when PostHog could not be read", () => {
    const failed = { ok: false as const, error: "PostHog could not be read just now." };
    const f = parseFilters(
      { period: "custom", from: "2026-10-14", to: "2026-10-20" },
      "2026-10-21"
    );
    const p = buildLanding({
      facts: factsFixture({ from: "2026-10-14", to: "2026-10-20" }),
      previous: null,
      filters: f,
      today: "2026-10-21",
      now,
      armEngagement: { hero: failed },
      engagement: failed,
    });
    expect(p.unread).toEqual([
      `Video page vs. question card: bounce, median time, CTA clicks and scroll are blank. ${failed.error}`,
    ]);
    expect(p.rows.every((r) => r.bounce === null && r.cta === null)).toBe(true);
  });

  it("writes the six headline figures over every visit, against the period before", () => {
    const facts = armFacts();
    const previous = factsFixture({
      from: "2026-09-24",
      to: "2026-09-30",
      visits: [{ day: "2026-09-25", arm: "white", src: null, n: 200 }],
      starts: [],
      subs: [sub({ id: 9, day: "2026-09-25", at: "2026-09-25T10:00:00Z" })],
      money: [],
    });
    const p = buildLanding({
      facts,
      previous,
      filters,
      today: "2026-10-13",
      now,
      armEngagement: {},
      engagement: null,
    });
    const tile = (key: string) => p.tiles.find((t) => t.key === key)!;
    expect(p.tiles.map((t) => t.label)).toEqual([
      "Survey start CVR",
      "Survey complete CVR",
      "Pre-unlock CVR",
      "Full-unlock CVR",
      "Revenue / visitor",
      "Revenue / survey complete",
    ]);
    // 300 visits (the probe's 7 out, every arm in), 30 starts (the probe's 2 out), 2 finishers.
    expect(tile("start-cvr").value).toBeCloseTo(30 / 300);
    expect(tile("complete-cvr").value).toBeCloseTo(2 / 30);
    // The range (1-7 Oct) is before the EUR 1.99 was on sale: blank with why, never 0%.
    expect(tile("pre-cvr")).toMatchObject({
      value: null,
      blocked:
        "Pre-unlock figures start on 23 Oct 2026, its first whole day on sale (from the evening before): pick a range from that day on.",
    });
    // The range's finishers who bought a full unlock (the fixture's first) over all of them.
    expect(tile("full-cvr").value).toBeCloseTo(1 / 2);
    expect(tile("rev-visit").value).toBeCloseTo(6.99 / 300);
    expect(tile("rev-sub")).toMatchObject({ value: 6.99 / 2, prev: 0 });
    // The week before had its visits but no starts: compared with 0%.
    expect(tile("start-cvr").prev).toBe(0);
    expect(p.compare).toEqual({
      from: "2026-09-24",
      to: "2026-09-30",
      label: "24 Sep – 30 Sep 2026",
    });
  });

  it("counts a full unlock against the people who finished in the range, not a sale in it", () => {
    const facts = armFacts();
    // A June finisher's full unlock paid in the range: a sale here, but not one of these people.
    facts.money.push({ ...facts.money[0]!, sid: 99, day: "2026-10-07", plan: "full_report" });
    const p = buildLanding({
      facts,
      previous: null,
      filters,
      today: "2026-10-13",
      now,
      armEngagement: {},
      engagement: null,
    });
    expect(p.tiles.find((t) => t.key === "full-cvr")!.value).toBeCloseTo(1 / 2);
  });

  it("leaves the start rates blank, with why, where starts aren't all recorded", () => {
    const f = parseFilters(
      { period: "custom", from: "2026-08-01", to: "2026-08-07" },
      "2026-10-13"
    );
    const p = buildLanding({
      facts: factsFixture({ from: "2026-08-01", to: "2026-08-07" }),
      previous: null,
      filters: f,
      today: "2026-10-13",
      now,
      armEngagement: {},
      engagement: null,
    });
    const why = "Survey starts before 18 Sep 2026 are incomplete once their drafts are cleared.";
    expect(p.tiles.find((t) => t.key === "start-cvr")!.blocked).toBe(why);
    expect(p.tiles.find((t) => t.key === "complete-cvr")!.blocked).toBe(why);
    expect(p.tiles.find((t) => t.key === "rev-visit")!.blocked).toBeNull();
  });

  it("shows pay to start's live pages under All funnels, and leaves them out, saying so, under Free survey or before launch", () => {
    const pts = {
      funnels: [
        {
          key: "full",
          label: "Pay to start · €29.99",
          live: true,
          steps: [
            { label: "Visits", n: 40 },
            { label: "Checkout started", n: 4 },
            { label: "Paid €29.99", n: 2 },
            // A 100% code's buyer finished too: no share of Paid.
            { label: "Survey finished", n: 2 },
          ],
          // One of the two paying buyers has finished the survey; both began it.
          paidFinished: 1,
          paidStarted: 2,
        },
      ],
      notes: [
        "No ad in this range lands on a pay-to-start page yet.",
        "2 visits to the pay-to-start pages came before the two pages were counted apart, so neither offer's visits include them.",
        "Pay after the report is paid after the survey, sometimes days later (the 72-hour email): its last few days here will still grow.",
      ],
    } as unknown as PtsPayload;
    const at = (funnel: string) =>
      buildLanding({
        facts: armFacts(),
        previous: null,
        filters: parseFilters(
          { period: "custom", from: "2026-10-01", to: "2026-10-07", funnel },
          "2026-10-13"
        ),
        today: "2026-10-13",
        now,
        armEngagement: {},
        engagement: null,
        pts,
      }).payFirst!;
    expect(at("all").rows).toEqual([
      expect.objectContaining({
        key: "full",
        visitors: 40,
        checkout: 4,
        paid: 2,
        p2c: 0.5,
        started: 2,
      }),
    ]);
    // Only the notes about the pages' own steps: not ads, nor the free survey's funnels.
    expect(at("all").notes).toEqual([
      "2 visits to the pay-to-start pages came before the two pages were counted apart, so neither offer's visits include them.",
    ]);
    // A paying buyer from before the start stamp who hasn't finished: blank, and why.
    (pts.funnels[0] as { paidStarted?: number | null }).paidStarted = null;
    expect(at("all").rows[0]!.started).toBeNull();
    expect(at("all").notes.at(-1)).toBe(
      "Started survey is recorded from 28 Oct 2026: a paying buyer before then who hasn't finished the survey can't be told apart from one who never started."
    );
    const free = at("free");
    expect(free.rows).toEqual([]);
    expect(free.notes.join(" ")).toMatch(/Free survey, which leaves pay to start out/);
    // A range ending before the pages went live: no row of zeros, but when they started.
    pts.funnels[0]!.live = false;
    const before = at("all");
    expect(before.rows).toEqual([]);
    expect(before.notes.join(" ")).toMatch(/went live on 22 Oct 2026/);
  });
});

describe("PostHog's landing readers", () => {
  // A block, not an arrow's value: a function returned from beforeEach is run as a teardown,
  // and mockReset() returns the mock.
  beforeEach(() => {
    mockHogql.mockReset();
    mockSupabaseFetch.mockReset();
  });
  const answer = (rows: unknown[][]) => ({ ok: true, cut: null, rows });
  const query = (has: string) =>
    String(mockHogql.mock.calls.map(([q]) => String(q)).find((q) => q.includes(has)));
  /** A query's words, its line breaks and indents read as single spaces. */
  const flat = (q: string) => q.replace(/\s+/g, " ");

  it("counts the hero video's people step by step, over the range's Berlin days", async () => {
    mockHogql.mockResolvedValue(answer([[364, 0, 8, 6, 3, 2, 0, 1]]));
    expect(await fetchHeroVideo("2026-10-14", "2026-10-28")).toEqual({ ok: true, value: video() });
    const q = flat(query("hero_video_play"));
    // Each step's own event: the views by the video's call to action, the quarters by their
    // percent, and the film's own failed starts only (the muted loop's were no tap's).
    expect(q).toContain(
      "event IN ('cta_seen', 'hero_video_tap', 'hero_video_play', 'hero_video_progress', 'hero_video_complete', 'hero_video_error')"
    );
    for (const step of [
      "uniqExactIf(person_id, event = 'cta_seen' AND properties.cta = 'hero_video') AS saw",
      "uniqExactIf(person_id, event = 'hero_video_tap') AS tapped",
      "uniqExactIf(person_id, event = 'hero_video_play') AS started",
      "uniqExactIf(person_id, event = 'hero_video_progress' AND properties.percent = 25) AS p25",
      "uniqExactIf(person_id, event = 'hero_video_progress' AND properties.percent = 50) AS p50",
      "uniqExactIf(person_id, event = 'hero_video_progress' AND properties.percent = 75) AS p75",
      "uniqExactIf(person_id, event = 'hero_video_complete') AS finished",
    ])
      expect(q).toContain(step);
    // A failed start only for people whose film never started in the range: one who tapped
    // again and saw it play started it (the label: "whose film never started").
    expect(q).toContain(
      "uniqExactIf(person_id, event = 'hero_video_error' AND properties.video = 'full' AND person_id NOT IN (SELECT person_id FROM events WHERE event = 'hero_video_play' AND properties.$host = 'www.loveiq.org' AND timestamp >= toDateTime('2026-10-13 22:00:00', 'UTC') AND timestamp < toDateTime('2026-10-28 23:00:00', 'UTC'))) AS failed"
    );
    // The live site, from the start of Berlin's 14 Oct to the end of the 28th (the clocks went
    // back on the 25th).
    expect(q).toContain("properties.$host = 'www.loveiq.org'");
    expect(q).toContain(
      "timestamp >= toDateTime('2026-10-13 22:00:00', 'UTC') AND timestamp < toDateTime('2026-10-28 23:00:00', 'UTC')"
    );
    // The video page's film only (#6's version B, #10's version A): the new page plays the
    // same film in a card of its own, which this block doesn't count.
    expect(q).toContain("properties.landing_variant IN ('white_video', 'video')");
    // One row, asked for as one.
    expect(mockHogql.mock.calls[0]![1]).toBe(1);
  });

  it("leaves out the team, and for good anyone who ever forced a version with ?variant=", async () => {
    const TEAM_VISIT = "0192f0aa-7777-7000-8000-000000000007";
    mockSupabaseFetch.mockImplementation(async (path: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        path.startsWith("/rest/v1/ap_team_user")
          ? [{ id: 7 }]
          : [{ posthog_session_id: TEAM_VISIT }],
    }));
    mockHogql.mockResolvedValue(answer([[10, 1, 1, 1, 0, 0, 0, 0]]));
    await fetchHeroVideo("2026-10-21", "2026-10-27");
    const q = flat(query("hero_video_play"));
    // The override re-stamps the version's cookie (proxy.ts), so its later visits are forced
    // with nothing in their address to tell: the person is out, not only the visit that had it.
    expect(q).toContain(
      "person_id NOT IN (SELECT person_id FROM events WHERE properties.$host = 'www.loveiq.org' AND timestamp >= toDateTime('2026-08-23 00:00:00', 'UTC') AND match(toString(properties.$current_url), '[?&]variant='))"
    );
    // The people behind the team's own finished surveys, as every PostHog figure leaves out.
    expect(q).toContain(
      `person_id NOT IN (SELECT person_id FROM events WHERE $session_id IN ('${TEAM_VISIT}') AND timestamp >= toDateTime('2026-08-23 00:00:00', 'UTC'))`
    );
  });

  it("says so when PostHog can't be read, rather than showing a row of zeros", async () => {
    mockHogql.mockResolvedValue({ ok: false, error: "boom" });
    expect(await fetchHeroVideo("2026-10-07", "2026-10-13")).toEqual({
      ok: false,
      error: "PostHog could not be read just now. Try again in a minute.",
    });
  });

  it("reads the average time beside the median, each view up to 30 minutes", async () => {
    mockHogql.mockImplementation(async (q: string) =>
      q.includes("$prev_pageview_max_scroll_percentage")
        ? answer([["white_card", 100, 80, 50, 20, 5, 41, 52.5, 98, 400_000]])
        : q.includes("countIf(event = 'cta_click')")
          ? answer([["white_card", 120, 40, 12]])
          : answer([[41, null]])
    );
    const arms = await fetchLandingEngagement("2026-09-01", "2026-09-07");
    expect(arms).toMatchObject({
      ok: true,
      value: [
        {
          arm: "white_card",
          sessions: 120,
          cta: 12,
          leaves: 100,
          scroll: [80, 50, 20, 5],
          medianSeconds: 41,
          meanSeconds: 52.5,
          timed: 98,
          sqSeconds: 400_000,
        },
      ],
    });
    expect(await fetchLandingTime("2026-09-01", "2026-09-07")).toEqual({
      ok: true,
      value: { median: 41, mean: null },
    });
    // A view without a duration stays out: PostHog's least(NULL, 1800) is 1800.
    const capped =
      "if(isNull(properties.$prev_pageview_duration), NULL, least(toFloat(properties.$prev_pageview_duration), 1800))";
    expect(query("$prev_pageview_max_scroll_percentage")).toContain(`avg(${capped})`);
    expect(query("SELECT quantile(0.5)")).toContain(`avg(${capped})`);
  });
});

describe("the landing page's screen", () => {
  afterEach(cleanup);
  const f = parseFilters({ period: "custom", from: "2026-10-14", to: "2026-10-20" }, "2026-10-21");
  const arms = { ok: true as const, value: [ph("white_card", 200, 80), ph("white_video", 60, 15)] };
  const payload = (over: Partial<Parameters<typeof buildLanding>[0]> = {}) =>
    buildLanding({
      facts: factsFixture({
        from: "2026-10-14",
        to: "2026-10-20",
        visits: [
          { day: "2026-10-15", arm: "white_card", src: null, n: 300 },
          { day: "2026-10-15", arm: "white_video", src: null, n: 280 },
        ],
        starts: [],
        subs: [sub({ id: 5, day: "2026-10-15", arm: "white_card" })],
        money: [],
      }),
      previous: null,
      filters: f,
      today: "2026-10-21",
      now,
      armEngagement: { hero: arms },
      engagement: arms,
      pageTime: { ok: true, value: { median: 30, mean: 44 } },
      ...over,
    });
  /** A cell's words as the eye reads them: what is there for a screen reader alone is left out. */
  const seen = (el: Element) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".sr-only").forEach((x) => x.remove());
    return copy.textContent!.trim();
  };

  it("draws the hero video: each step's people and its share of those who saw it", () => {
    screenData.payload = payload({ video: { ok: true, value: video() } });
    render(createElement(ApLanding));
    const block = document.getElementById("hero-video")!;
    expect(within(block).getByRole("heading", { name: "Hero video" })).toBeTruthy();
    const table = within(block).getByRole("table", { name: "Hero video, step by step" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent)
    ).toEqual(["Step", "People", "Of those who saw it"]);
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) => [...r.querySelectorAll('[role="rowheader"], [role="cell"]')].map(seen));
    expect(rows).toEqual([
      // The base of every share: its own is no figure.
      ["Saw the video", "364", ""],
      ["Tapped play", "0", "0.0%"],
      ["Started", "8", "2.2%"],
      ["Reached 25%", "6", "1.6%"],
      ["Reached 50%", "3", "0.8%"],
      ["Reached 75%", "2", "0.5%"],
      ["Finished", "0", "0.0%"],
      ["Failed to start", "1", "0.3%"],
    ]);
    // A screen reader hears what the row's read-out adds: of those whose film started.
    const quarter = within(table).getByRole("row", { name: /Reached 25%/ });
    expect(quarter.textContent).toContain("75.0% of those who started it");
    // No tap recorded while films started: said under the block.
    expect(block.textContent).toContain(TAP_NOTE);
    expect(document.body.textContent).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("draws the six tiles, the tests with both unlock columns, and engagement per page", () => {
    screenData.payload = payload();
    render(createElement(ApLanding));
    expect(screen.getAllByText("Survey start CVR").length).toBeGreaterThan(0);
    expect(screen.getByText("Revenue / survey complete")).toBeTruthy();
    const tests = screen.getByRole("table", { name: "Landing tests and variants" });
    const heads = within(tests)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(heads).toEqual([
      "Test · variant",
      "Status",
      "Visits",
      "Start CVR",
      "Submit CVR",
      "Pre-unlock CVR",
      "Full-unlock CVR",
      "€ / visit",
      "Bounce",
      "Median time",
    ]);
    const eng = screen.getByRole("table", { name: "Engagement per landing page" });
    expect(within(eng).getByText("Scroll depth reached")).toBeTruthy();
    expect(within(eng).getByText("All landing pages")).toBeTruthy();
    expect(within(eng).getByText("Every visit together · median time")).toBeTruthy();
    // The card's bounce 40%, the video's 25%; the average 95 of 260.
    expect(within(eng).getByText("40.0%")).toBeTruthy();
    expect(within(eng).getByText("36.5%")).toBeTruthy();
    // Gone in the design's update: the A/B compare, reviews and section time.
    expect(screen.queryByText("No test to compare")).toBeNull();
    expect(screen.queryByText("Reviews")).toBeNull();
    expect(screen.queryByText("Section time")).toBeNull();
    // The sidebar's "Assessment page" link lands on this table.
    expect(document.getElementById("assessment-page")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe("what the page says about each test, dated", () => {
  afterEach(cleanup);
  /** The page over 12 Nov – 11 Dec 2026 as read on 12 Dec: #12 running, #10 paused. */
  const decemberPage = (over: Partial<Parameters<typeof buildLanding>[0]> = {}) =>
    buildLanding({
      facts: factsFixture({
        from: "2026-11-12",
        to: "2026-12-11",
        asOf: "2026-12-12",
        visits: [
          { day: "2026-11-20", arm: "video", src: null, n: 100 },
          { day: "2026-11-20", arm: "pain_point", src: null, n: 100 },
          { day: "2026-11-28", arm: "video", src: null, n: 100 },
          { day: "2026-11-28", arm: "pain_point_c", src: null, n: 100 },
        ],
        starts: [
          ["2026-11-20", "video", 20],
          ["2026-11-20", "pain_point", 15],
          ["2026-11-28", "video", 10],
          ["2026-11-28", "pain_point_c", 10],
        ].map(([day, arm, n]) => ({
          day: day as string,
          known: true,
          src: null,
          med: null,
          ads: false,
          arm: arm as string,
          device: null,
          finished: false,
          camp: null,
          term: null,
          cq: null,
          email: false,
          n: n as number,
        })),
        subs: [],
        money: [],
      }),
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-11-12", to: "2026-12-11" },
        "2026-12-12"
      ),
      today: "2026-12-12",
      now: new Date("2026-12-12T10:00:00Z"),
      armEngagement: {},
      engagement: null,
      ...over,
    });

  it("names each test by its registry number, running since its first day or ended, dated", () => {
    const p = decemberPage();
    expect(p.tests).toEqual([
      "#12 Pain-point page C vs. video page: Ended 21 Dec 2026. On 21 Dec 2026 the new pain-point page was kept, ahead on finished surveys per visit but not proven, and it went to every visitor. Version C asks “I'm comfortable expressing what turns me on.” where B asked about satisfaction, moves the privacy line under the film, and has v2's sections: a pain-point carousel, four tiles, stat cards and animations.",
      "#10 Pain-point page vs. video page: Paused on 26 Nov 2026, not called. After the 24 Nov sync, version C of the pain-point page took B's half, with an easier question, the privacy line under the film and v2's sections.",
    ]);
    // The registry's own words: #12 ended with the new page kept, #10 is paused (never
    // "Ended", never called).
    expect(p.rows.map((r) => [r.testKey, r.status])).toEqual([
      ["pain-point-c", "Ended"],
      ["pain-point-c", "Winner"],
      ["pain-point", "Paused"],
      ["pain-point", "Paused"],
    ]);
    // A running test's line: on or before its decision date the decision is still due, after
    // it the decision was due (#12 as it ran, before 21 Dec 2026).
    const running = { ...test("pain-point-c"), to: null, decision: "2026-12-11" };
    expect(testLine(running, "2026-12-11")).toContain(
      "Running since 27 Nov 2026; its decision is due 11 Dec 2026."
    );
    expect(testLine(running, "2026-12-12")).toContain(
      "Running since 27 Nov 2026; its decision was due 11 Dec 2026."
    );
    expect(testLine(test("hero"), "2026-12-12")).toBe(
      "#6 Video page vs. question card: Ended 11 Nov 2026. The 10 Nov 2026 sync kept the video page, which became the control of the pain-point page tests (#10, #12)."
    );
    expect(testLine(test("hero-first-run"), "2026-12-12")).toMatch(
      /^#6 · run 1 Video page vs\. question card · first run \(7–13 Oct\): Ended 13 Oct 2026\. It ran again from 14 Oct 2026 as #6, when /
    );
  });

  it("writes every ended or paused test in the past tense, from its date", () => {
    for (const t of LANDING_TESTS.filter((x) => x.to !== null)) {
      expect(t.outcome, t.key).toMatch(
        /^(Ended \d{1,2} [A-Z][a-z]{2} 2026\. |Paused on \d{1,2} [A-Z][a-z]{2} 2026, )/
      );
      expect(t.outcome, t.key).not.toMatch(/\b(running|live|yet|day \d|watch|needed to call)\b/i);
    }
    // One test runs, the only one with a decision still to come.
    expect(LANDING_TESTS.filter((x) => x.to === null).map((x) => x.key)).toEqual(["skip"]);
    expect(LANDING_TESTS.filter((x) => x.decision).map((x) => x.key)).toEqual(["skip"]);
  });

  it("shows each test's line under the table, and a Paused pill and filter", () => {
    screenData.payload = decemberPage();
    render(createElement(ApLanding));
    const card = document.getElementById("tests")!;
    for (const line of (screenData.payload as { tests: string[] }).tests)
      expect(within(card).getByText(line)).toBeTruthy();
    const table = within(card).getByRole("table", { name: "Landing tests and variants" });
    expect(within(table).getAllByText("Paused")).toHaveLength(2);
    fireEvent.click(within(card).getByRole("button", { name: "Filter Status" }));
    const options = within(card)
      .getAllByRole("combobox")
      .flatMap((s) => [...s.querySelectorAll("option")].map((o) => o.textContent));
    expect(options).toContain("Paused");
  });

  it("shades each test's versions against each other, never against another test's days", () => {
    screenData.payload = decemberPage();
    render(createElement(ApLanding));
    const table = screen.getByRole("table", { name: "Landing tests and variants" });
    // Start CVR, the third figure: #12's two versions tie at 10%, #10's run 20% against 15%.
    const startCvr = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) => {
        const shade = within(r).getAllByRole("cell")[3]!.firstElementChild as HTMLElement;
        return [shade.textContent, shade.style.color];
      });
    expect(startCvr).toEqual([
      // A tie is no better or worse: plain ink, though another test's versions did better.
      ["10.0%", "rgb(22, 16, 33)"],
      ["10.0%", "rgb(22, 16, 33)"],
      ["20.0%", "rgb(31, 92, 66)"],
      ["15.0%", "rgb(166, 39, 0)"],
    ]);
  });

  it("lets a keyboard reach the tests table's scroller, and wraps names and headings in place", () => {
    screenData.payload = decemberPage();
    render(createElement(ApLanding));
    const region = screen.getByRole("region", {
      name: "Landing tests and variants, scrolls sideways",
    });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("overflow-x-auto");
    const table = within(region).getByRole("table", { name: "Landing tests and variants" });
    // A narrow column wraps its heading's icons under its words, never into the next column.
    for (const h of within(table).getAllByRole("columnheader")) expect(h).toHaveClass("flex-wrap");
    // The test's name wraps rather than being cut off ("Pain-point page C vs. vi…").
    const name = within(within(table).getAllByRole("row")[1]!).getAllByRole("cell")[0]!
      .firstElementChild!;
    expect(name.textContent).toBe("Pain-point page C vs. video page");
    expect(name).not.toHaveClass("truncate");
  });
});

describe("pay to start, retired on 27 Nov 2026", () => {
  afterEach(cleanup);
  const pts = {
    funnels: [
      {
        key: "full",
        label: "Pay to start · €29.99",
        live: true,
        steps: [
          { label: "Visits", n: 108 },
          { label: "Checkout started", n: 1 },
          { label: "Paid €29.99", n: 0 },
        ],
        paidFinished: 0,
        paidStarted: 0,
      },
      {
        key: "pre",
        label: "Pay to start · €1.99",
        live: true,
        steps: [
          { label: "Visits", n: 8 },
          { label: "Checkout started", n: 0 },
          { label: "Paid €1.99", n: 0 },
        ],
        paidFinished: 0,
        paidStarted: 0,
      },
    ],
    notes: ["Today is still running: its figures are so far, and the ads lag a few hours."],
  } as unknown as PtsPayload;
  const at = (from: string, to: string, today: string) =>
    buildLanding({
      facts: factsFixture({ from, to, visits: [], starts: [], subs: [], money: [] }),
      previous: null,
      filters: parseFilters({ period: "custom", from, to }, today),
      today,
      now: new Date(`${today}T10:00:00Z`),
      armEngagement: {},
      engagement: null,
      pts,
    });

  it("is history: shown for a range reaching back to its last day, left out after it", () => {
    expect(PAY_TO_START_LAST_DAY).toBe("2026-11-27");
    // 12 Nov – 11 Dec: its days up to 27 Nov are there to show.
    expect(at("2026-11-12", "2026-12-11", "2026-12-12").payFirst?.rows).toHaveLength(2);
    // Its last morning (switched off at 05:59 Berlin) still reaches it.
    expect(at(PAY_TO_START_LAST_DAY, "2026-12-11", "2026-12-12").payFirst).toBeTruthy();
    // From the day after, there is nothing of it: no section, never a table of zeros.
    expect(at("2026-11-28", "2026-12-11", "2026-12-12").payFirst).toBeUndefined();
    expect(at("2026-12-05", "2026-12-11", "2026-12-12").payFirst).toBeUndefined();
    // A range running through today still says nothing of a running funnel.
    expect(at("2026-11-20", "2026-12-12", "2026-12-12").payFirst?.notes).toEqual([]);
  });

  it("draws its pages under the retired title, past tense, never as a running funnel", () => {
    screenData.payload = at("2026-11-12", "2026-12-11", "2026-12-12");
    render(createElement(ApLanding));
    const section = document.getElementById("pay-first")!;
    expect(
      within(section).getByRole("heading", { name: "Pay to start (retired 27 Nov 2026)" })
    ).toBeTruthy();
    expect(section.textContent).toContain("Switched off on 27 Nov 2026");
    expect(section.textContent).toContain("the price was on screen from the first moment");
    // The better page's cell says so in words, as the footnote does: two pages, not funnels.
    expect(section.textContent).toContain("(the better of the two pages)");
    expect(section.textContent).not.toMatch(/running funnels|Pay to start page|pays first/);
    cleanup();
    screenData.payload = at("2026-12-05", "2026-12-11", "2026-12-12");
    render(createElement(ApLanding));
    expect(document.getElementById("pay-first")).toBeNull();
  });
});

describe("the landing cards' words", () => {
  it("compare the pre-unlock tile only where the period before was on sale throughout", () => {
    const facts = factsFixture({
      from: "2026-11-12",
      to: "2026-12-11",
      visits: [],
      starts: [],
      subs: [],
      money: [],
    });
    const p = buildLanding({
      facts,
      previous: factsFixture({ from: "2026-10-13", to: "2026-11-11", visits: [], subs: [] }),
      filters: parseFilters(
        { period: "custom", from: "2026-11-12", to: "2026-12-11" },
        "2026-12-12"
      ),
      today: "2026-12-12",
      now: new Date("2026-12-12T10:00:00Z"),
      armEngagement: {},
      engagement: null,
    });
    // The period before (13 Oct – 11 Nov) had it on sale from 23 Oct: 20 of its 30 days.
    expect(p.tiles.find((t) => t.key === "pre-cvr")!.note).toBe(
      "No comparison: on sale only from 23 Oct 2026"
    );
    // What sells it today: the pre-unlock page's Choose your price, never "the gate is off".
    const card = LANDING_FIELDS["landing.pre-cvr"]!;
    expect(card.caveat).toContain(
      "Choose your price (for half the readers from 26 Nov 2026, for everyone from 9 Dec 2026)"
    );
    expect(card.caveat).toContain("until pay to start was switched off on 27 Nov 2026");
    expect(card.caveat).not.toMatch(/pre-unlock page is switched off/);
    expect(`${card.what} ${LANDING_FIELDS["landing.arm-pre-cvr"]!.what}`).not.toContain(
      "€1.99 Initial plan"
    );
  });

  it("show every PostHog query with the range and the team left out, as the page runs it", () => {
    const hogql = Object.entries(LANDING_FIELDS).filter(([, f]) => f.query.lang === "HogQL");
    expect(hogql.length).toBeGreaterThan(0);
    for (const [k, f] of hogql) {
      expect(f.query.text, k).toContain("toDateTime(':from 00:00:00', 'Europe/Berlin')");
      expect(f.query.text, k).toContain(
        "toDateTime(':to 00:00:00', 'Europe/Berlin') + INTERVAL 1 DAY"
      );
      expect(f.query.text, k).toContain("$session_id IN :team_visits");
      expect(f.query.text, k).not.toMatch(/\{from\}|\{to\}/);
    }
  });

  it("date what they count from: taps from 5 Nov, the banner's reach from 20:20 on 4 Dec", () => {
    expect(HERO_VIDEO_TAP_FROM).toBe("2026-11-05");
    for (const k of ["landing.video-tapped", "landing.video-failed"])
      expect(LANDING_FIELDS[k]!.caveat, k).toMatch(
        /[Rr]ecorded from 5 Nov 2026, the release that added/
      );
    for (const k of ["landing.cookie-shown", "landing.cookie-answered", "landing.cookie-accepted"])
      expect(LANDING_FIELDS[k]!.caveat, k).toMatch(/^Recorded from 20:20 on 4 Dec 2026 \(Berlin\)/);
    expect(LANDING_FIELDS["landing.median-time"]!.caveat).toContain(
      "about 7 times the median from 12 Nov to 11 Dec 2026"
    );
    // A later answer may keep the same choice (the only one so far, 7 Dec 2026, did): not a change.
    expect(LANDING_FIELDS["landing.cookie-changes"]!.label).toBe("Later answers");
    expect(LANDING_FIELDS["landing.cookie-changes"]!.what).toContain(
      "whether the choice changed or stayed the same"
    );
  });

  it("call the hero video the video page's, the control of #10 and #12, never version B's", () => {
    screenData.payload = buildLanding({
      facts: factsFixture({
        from: "2026-11-27",
        to: "2026-12-11",
        visits: [],
        starts: [],
        subs: [],
        money: [],
      }),
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-11-27", to: "2026-12-11" },
        "2026-12-12"
      ),
      today: "2026-12-12",
      now: new Date("2026-12-12T10:00:00Z"),
      armEngagement: {},
      engagement: null,
      video: { ok: true, value: video({ tapped: 14, started: 12 }) },
    });
    render(createElement(ApLanding));
    const block = document.getElementById("hero-video")!;
    expect(block.textContent).toContain(
      "The presenter video in the video page's hero (#6's version B; the control, A, of #10 and #12)"
    );
    expect(block.textContent).not.toMatch(/Version B's/);
    expect(LANDING_FIELDS["landing.hero-video"]!.what).toContain("the control, A, of #10 and #12");
    cleanup();
  });
});

// Round 4's numbers check (13 Dec 2026): the #10 cards still counted 26 Nov 2026, a day the
// page reads in neither test (C took B's half early that morning).
describe("the landing cards' PostHog runs", () => {
  it("give each day the test the page reads it in, and 26 Nov 2026 none", () => {
    const pageRun = (day: string) =>
      LANDING_TESTS.find((t) => day >= t.from && day <= (t.to ?? "9999-12-31"))?.code.replace(
        " · ",
        " "
      ) ?? "";
    const cards = Object.entries(LANDING_FIELDS).filter(([, d]) =>
      /toDateTime\('\d{4}-\d{2}-\d{2}', 'Europe\/Berlin'\), '#10'/.test(d.query.text)
    );
    expect(cards.length).toBeGreaterThan(0);
    for (const [k, d] of cards) {
      const branches = [
        ...d.query.text.matchAll(
          />= toDateTime\('(\d{4}-\d{2}-\d{2})', 'Europe\/Berlin'\), '([^']*)'/g
        ),
      ].map(([, from, run]) => [from!, run!] as const);
      const cardRun = (day: string) => branches.find(([from]) => day >= from)?.[1] ?? "";
      for (let day = "2026-10-01"; day <= "2027-01-31"; day = addDays(day, 1))
        expect(cardRun(day), `${k} on ${day}`).toBe(pageRun(day));
      expect(cardRun("2026-11-26"), k).toBe("");
      // Between the tests everyone has the pain-point page: no test's days.
      expect(cardRun("2027-01-05"), k).toBe("");
    }
  });
});
