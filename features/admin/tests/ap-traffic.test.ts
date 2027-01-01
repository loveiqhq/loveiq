import { describe, expect, it } from "vitest";

import type { AdsResult } from "@features/admin/server/ap/ads";
import type { Table } from "@features/admin/server/ap/common";
import type { StartFact } from "@features/admin/server/ap/facts";
import type { SessionGroup } from "@features/admin/server/ap/posthog";
import { parseFilters } from "@features/admin/server/ap/filters";
import { addDays, shortDate } from "@features/admin/server/ap/days";
import { buildTraffic, EMAIL_TEST_LAST_DAY } from "@features/admin/server/ap/traffic";
import { fields } from "@features/admin/ui/ap/fields/traffic";
import { buyerIndex } from "@features/admin/ui/ap/traffic-view";
import { EMAIL_QUESTION_TEST_END } from "@shared/experiments/emailQuestionArm";
import {
  LANDING_PAIN_POINT_LAST_DAY,
  LANDING_PAIN_POINT_START_DAY,
  LANDING_PAIN_POINT_C_LAST_DAY,
  LANDING_PAIN_POINT_C_START_DAY,
  LANDING_TEST_ID,
  LANDING_TEST_START_DAY,
} from "@shared/experiments/landingVariant";
import { reportingDay } from "@shared/time/reporting-day";

import { factsFixture, sub } from "./ap-fixtures";

const TODAY = "2026-10-13";
const now = new Date("2026-10-13T10:00:00Z");
const filters = parseFilters({ period: "custom", from: "2026-10-01", to: "2026-10-07" }, TODAY);

/** GA4's spend, clicks and impressions for the week: €100 over 50 clicks. */
const ad = {
  byDay: new Map([
    ["2026-10-02", 40],
    ["2026-10-03", 60],
  ]),
  clicksByDay: new Map([
    ["2026-10-02", 20],
    ["2026-10-03", 30],
  ]),
  impressionsByDay: new Map([["2026-10-02", 900]]),
  from: "2026-04-24",
  to: TODAY,
};

/** The Ads API's split of the same week: one campaign, one keyword under it. */
const ads: AdsResult = {
  ok: true,
  value: {
    campaigns: [
      { key: "price_time_test", name: "Price + Time Test", cost: 70, clicks: 35, impressions: 600 },
      { key: "performance_max", name: "Performance Max", cost: 30, clicks: 15, impressions: 300 },
    ],
    keywords: [
      {
        key: "love test",
        name: "love test",
        campaign: "price_time_test",
        cost: 20,
        clicks: 10,
        impressions: 100,
      },
    ],
  },
};

const start = (over: Partial<StartFact>): StartFact => ({
  day: "2026-10-02",
  known: true,
  src: "google",
  med: "cpc",
  ads: true,
  arm: "white_card",
  device: "iOS",
  finished: false,
  camp: "price_time_test",
  term: "love test",
  cq: null,
  email: false,
  n: 1,
  ...over,
});

const facts = factsFixture({
  starts: [
    start({ n: 3 }),
    // The same tags on an Instagram visit: not a Google Ads start.
    start({ src: "ig", med: "social", ads: false, n: 5 }),
  ],
  subs: [
    sub({ id: 1, camp: "price_time_test", term: "love test", paidAt: "2026-10-02T12:00:00Z" }),
    sub({ id: 2, camp: "price_time_test", term: "love test", device: "Desktop" }),
    sub({ id: 3, camp: "performance_max" }),
    sub({
      id: 4,
      src: "ig",
      med: "social",
      ads: false,
      camp: "price_time_test",
      term: "love test",
    }),
  ],
});

const traffic = (over: Partial<Parameters<typeof buildTraffic>[0]> = {}) =>
  buildTraffic({
    facts,
    previous: null,
    ad,
    filters,
    today: TODAY,
    now,
    sessions: null,
    audience: null,
    ads,
    ...over,
  });

describe("Traffic page builder", () => {
  it("campaign and search-term rows: the Ads API's cost beside Google Ads finishers only", () => {
    const p = traffic();
    const row = (table: "campaign" | "keyword", key: string) =>
      p.breakdowns[table].rows.find((r) => r.key === key)!;
    expect(row("campaign", "price_time_test").counts).toMatchObject({
      spend: 70,
      clicks: 35,
      impressions: 600,
      completes: 2,
      payers: 1,
    });
    expect(row("campaign", "performance_max").counts).toMatchObject({ spend: 30, completes: 1 });
    // The keyword's starts are Google Ads starts only: the Instagram ones with its tags are not.
    expect(row("keyword", "price_time_test|love test").counts).toMatchObject({
      spend: 20,
      clicks: 10,
      starts: 3,
      completes: 2,
    });
    expect(p.quality.dots.map((d) => [d.name, d.payers, d.clickToPaid])).toEqual([
      ["Price + Time Test", 1, 1 / 35],
      ["Performance Max", 0, 0],
    ]);
    expect(p.quality.why).toBeNull();
  });

  // Marcus, 15 Oct: each keyword's ad as searchers see it, with what its clicks brought.
  it("ads as searchers see them: the keyword's row with its ad, by spend; why when blank", () => {
    const preview = {
      headlines: ["Am I Normal?", "Take The Test", "LoveIQ"],
      descriptions: ["Discover your sexual archetype."],
      display: "www.loveiq.org/Test",
    };
    const withAd: AdsResult = {
      ok: true,
      value: { ...ads.value!, keywords: [{ ...ads.value!.keywords[0]!, ad: preview }] },
    } as AdsResult;
    const p = traffic({ ads: withAd });
    expect(p.adsSeen.why).toBeNull();
    expect(p.adsSeen.rows).toEqual([
      expect.objectContaining({
        key: "price_time_test|love test",
        keyword: "love test",
        campaign: "Price + Time Test",
        ad: preview,
      }),
    ]);
    // The Performance table's own counts for the keyword: its spend, finishers and payers.
    expect(p.adsSeen.rows[0]!.counts).toMatchObject({ spend: 20, completes: 2, payers: 1 });
    // The keyword's ad group has no search ad: no card, and why.
    const none = traffic({
      ads: {
        ok: true,
        value: { ...ads.value!, keywords: [{ ...ads.value!.keywords[0]!, ad: null }] },
      } as AdsResult,
    });
    expect(none.adsSeen).toEqual({
      rows: [],
      why: "No keyword with a search ad had clicks or finishers in this range.",
    });
    // The search ads weren't read (no ad at all): say so, never "none".
    expect(traffic().adsSeen.why).toBe("Google Ads' search ads could not be read just now.");
    // Another source's filter: Google Ads' keywords don't apply.
    expect(
      traffic({ ads: withAd, filters: { ...filters, source: "organic_search" } }).adsSeen.rows
    ).toEqual([]);
  });

  it("totals: the Google Ads rows added up, and everyone for device, tier and visitor type", () => {
    const p = traffic();
    // Both campaigns: €70 + €30, 35 + 15 clicks; the three Google Ads finishers.
    // Its starts are every Google Ads start (a finisher with no campaign tag included), not the
    // rows' starts added up.
    expect(p.breakdowns.campaign.total).toMatchObject({
      name: "All campaigns",
      counts: { spend: 100, clicks: 50, impressions: 900, completes: 3, payers: 1, starts: 3 },
    });
    // One keyword row only: no total row.
    expect(p.breakdowns.keyword.total).toBeNull();
    for (const [k, name] of [
      ["device", "All devices"],
      ["tier", "All country tiers"],
      ["visitor", "All visitor types"],
    ] as const) {
      expect(p.breakdowns[k].total).toMatchObject({ name, counts: { completes: 4 } });
    }
    // The live assessment only.
    expect(p.breakdowns.assessment.rows.map((r) => r.name)).toEqual(["Assessment A"]);
  });

  it("under a filter ad spend can't follow, leaves the Ads API's figures out and says why", () => {
    const why =
      "Ad spend isn't split by device in these figures: Google's own split is on Traffic, under Performance › Device, with no device filter on.";
    const p = traffic({ filters: { ...filters, device: "phone" } });
    for (const table of ["campaign", "keyword"] as const) {
      for (const r of p.breakdowns[table].rows) {
        expect(r.counts).toMatchObject({ spend: null, clicks: null, impressions: null });
      }
      expect(p.breakdowns[table].notes).toContain(`Spend, clicks and impressions: ${why}`);
    }
    // Only phone finishers: the desktop one is out.
    const camp = p.breakdowns.campaign.rows.find((r) => r.key === "price_time_test")!;
    expect(camp.counts.completes).toBe(1);
    // No dots of all-traffic cost against phone payers.
    expect(p.quality).toEqual({ dots: [], why, note: null });
    expect(p.tiles.blocked.spend).toBe(why);
  });

  it("under another source's filter, Google Ads' figures don't apply", () => {
    const p = traffic({ filters: { ...filters, source: "organic_search" } });
    expect(p.quality.why).toBe("Google Ads' figures don't apply under this source filter.");
    expect(p.quality.dots).toEqual([]);
  });

  it("starts per row follow every filter, or are blank when they can't", () => {
    // Starts don't record the tier: every row's starts are blank, not all tiers' starts.
    const tier = traffic({ filters: { ...filters, tier: "tier_1" } });
    for (const table of ["channel", "campaign", "keyword"] as const) {
      for (const r of tier.breakdowns[table].rows) expect(r.counts.starts).toBeNull();
    }
  });

  it("ad spend that covers part of the range is never shown as the whole", () => {
    // GA4 begins on 3 Oct: the week's spend is partial.
    const late = { ...ad, from: "2026-10-03" };
    const p = traffic({ ad: late });
    expect(p.tiles.now.spend).toBeNull();
    expect(p.tiles.blocked.spend).toBe(
      "Ad spend is recorded from 3 Oct 2026: pick a range from that day on."
    );
    expect(p.breakdowns.channel.total!.counts.spend).toBeNull();
    expect(p.breakdowns.channel.notes).toContain(
      "Ad spend is recorded from 3 Oct 2026: pick a range from that day on."
    );
  });

  it("under another source's filter, Google's clicks and impressions are not shown", () => {
    const p = traffic({ filters: { ...filters, source: "organic_search" } });
    expect(p.tiles.now).toMatchObject({ clicks: null, impressions: null });
    expect(p.breakdowns.channel.total!.counts).toMatchObject({ clicks: null, impressions: null });
  });

  it("the landing test's visitor figures are blank under a filter visits can't follow", () => {
    const p = traffic({
      filters: { ...filters, from: "2026-10-14", to: "2026-10-14", device: "phone" },
      facts: factsFixture({ from: "2026-10-14", to: "2026-10-14" }),
      today: "2026-10-16",
    });
    const hero = p.experiments.arms.filter((a) => a.test === "Video page vs. question card");
    for (const a of hero)
      expect(a).toMatchObject({ visitors: null, startCvr: null, revPerVisitor: null });
    expect(hero[1]!.why).toBe("Visits don't record the device.");
  });

  it("reads version C's test from its first day, the video page its control, C its variant", () => {
    const p = traffic({
      filters: parseFilters(
        { period: "custom", from: "2026-11-27", to: "2026-11-28" },
        "2026-11-29"
      ),
      facts: factsFixture({
        from: "2026-11-27",
        to: "2026-11-28",
        asOf: "2026-11-29",
        visits: [
          { day: "2026-11-27", arm: "video", src: null, n: 30 },
          { day: "2026-11-27", arm: "pain_point_c", src: null, n: 35 },
          // A browser that kept B's cookie past the switch: in neither of C's arms.
          { day: "2026-11-27", arm: "pain_point", src: null, n: 3 },
        ],
        starts: [],
        subs: [],
      }),
      today: "2026-11-29",
    });
    const c = p.experiments.arms.filter((a) => a.test === "Pain-point page C vs. video page");
    expect(c.map((a) => [a.arm, a.control, a.visitors, a.note, a.ended ?? false])).toEqual([
      // Ended on 21 Dec 2026 with the new page kept: read over its own days, as #6 is.
      [
        "Video page (V3)",
        true,
        30,
        "#12 · Ended 21 Dec 2026: the new pain-point page stayed, not a proven result",
        true,
      ],
      [
        "Pain-point page C (V4 C)",
        false,
        35,
        "#12 · Ended 21 Dec 2026: the new pain-point page stayed, not a proven result",
        true,
      ],
    ]);
    // B's test (#10) ended before these days, the others long before: a range that misses a
    // test doesn't list it.
    expect(p.experiments.arms.map((a) => a.test)).toEqual([
      "Pain-point page C vs. video page",
      "Pain-point page C vs. video page",
    ]);
  });

  it("reads round 4's test from its first day, the video page its control, and says it was paused", () => {
    const p = traffic({
      filters: parseFilters(
        { period: "custom", from: "2026-11-18", to: "2026-11-19" },
        "2026-11-20"
      ),
      facts: factsFixture({
        from: "2026-11-18",
        to: "2026-11-19",
        asOf: "2026-11-20",
        visits: [
          { day: "2026-11-18", arm: "video", src: null, n: 40 },
          { day: "2026-11-18", arm: "pain_point", src: null, n: 50 },
          // A re-rolled browser's round-3 stamp: in neither of #10's arms.
          { day: "2026-11-18", arm: "white_video", src: null, n: 9 },
        ],
        starts: [],
        subs: [],
      }),
      today: "2026-11-20",
    });
    // B was paused on 26 Nov 2026 for version C, not called: its test reads its own days (to its
    // last whole day, the 25th), as ended, and says the day it was paused.
    expect(LANDING_PAIN_POINT_LAST_DAY).toBe("2026-11-25");
    const paused = "#10 · Paused 26 Nov 2026, not called: version C took its half";
    const t = p.experiments.arms.filter((a) => a.test === "Pain-point page vs. video page");
    expect(t.map((a) => [a.arm, a.control, a.visitors, a.note, a.ended ?? false])).toEqual([
      ["Video page (V3)", true, 40, paused, true],
      ["Pain-point page (V4)", false, 50, paused, true],
    ]);
    // #6 ended on 11 Nov 2026: these days miss it, so it isn't listed.
    expect(p.experiments.arms.some((a) => a.test === "Video page vs. question card")).toBe(false);
  });

  it("decides the pain-point page tests by finished surveys per visit, as the registry does", () => {
    // Sync 19 Nov 2026: #10, and #12 after it, are decided by finished surveys per visit. Here
    // the video page has more starts and C more finishers: the finishers decide.
    const finisher = (id: number, arm: string) =>
      sub({ id, day: "2026-11-27", at: "2026-11-27T10:00:00Z", arm });
    const p = traffic({
      filters: parseFilters(
        { period: "custom", from: "2026-11-27", to: "2026-11-28" },
        "2026-11-29"
      ),
      facts: factsFixture({
        from: "2026-11-27",
        to: "2026-11-28",
        asOf: "2026-11-29",
        visits: [
          { day: "2026-11-27", arm: "video", src: null, n: 100 },
          { day: "2026-11-27", arm: "pain_point_c", src: null, n: 100 },
        ],
        starts: [
          start({ day: "2026-11-27", arm: "video", n: 40 }),
          start({ day: "2026-11-27", arm: "pain_point_c", n: 30 }),
        ],
        subs: [
          ...Array.from({ length: 10 }, (_, i) => finisher(i + 1, "video")),
          ...Array.from({ length: 20 }, (_, i) => finisher(i + 11, "pain_point_c")),
        ],
      }),
      today: "2026-11-29",
    });
    const c = p.experiments.arms.find(
      (a) => a.test === "Pain-point page C vs. video page" && !a.control
    )!;
    expect(c.metric).toBe("Finished surveys per visit (20 of 100)");
    // 20% against 10%, where starts per visit would have read 30% against 40%.
    expect(c.lift).toBeCloseTo(1);
  });

  it("reads the running test by finished surveys per visit, the landing page its control", () => {
    const finisher = (id: number, arm: string) =>
      sub({ id, day: "2027-01-06", at: "2027-01-06T10:00:00Z", arm });
    const p = traffic({
      filters: parseFilters(
        { period: "custom", from: "2027-01-05", to: "2027-01-07" },
        "2027-01-08"
      ),
      facts: factsFixture({
        from: "2027-01-05",
        to: "2027-01-07",
        asOf: "2027-01-08",
        visits: [
          // Counted from its first whole day: not the evening the switch went on.
          { day: "2027-01-05", arm: "lp_skipped", src: null, n: 50 },
          { day: "2027-01-06", arm: "lp_shown", src: null, n: 100 },
          { day: "2027-01-06", arm: "lp_skipped", src: null, n: 100 },
          { day: "2027-01-06", arm: "lp_wizard_skipped", src: null, n: 100 },
        ],
        starts: [
          start({ day: "2027-01-06", arm: "lp_shown", n: 22 }),
          start({ day: "2027-01-06", arm: "lp_skipped", n: 60 }),
          start({ day: "2027-01-06", arm: "lp_wizard_skipped", n: 70 }),
        ],
        subs: [
          ...Array.from({ length: 20 }, (_, i) => finisher(i + 1, "lp_shown")),
          ...Array.from({ length: 10 }, (_, i) => finisher(i + 21, "lp_skipped")),
          ...Array.from({ length: 30 }, (_, i) => finisher(i + 31, "lp_wizard_skipped")),
        ],
      }),
      today: "2027-01-08",
    });
    const note = `#${LANDING_TEST_ID} · Running since 6 Jan 2027`;
    expect(
      p.experiments.arms.map((a) => [
        a.test,
        a.arm,
        a.control,
        a.visitors,
        a.note,
        a.ended ?? false,
      ])
    ).toEqual([
      ["LP skipped vs. pain-point page C", "Pain-point page C (V4 C)", true, 100, note, false],
      ["LP skipped vs. pain-point page C", "LP skipped", false, 100, note, false],
      ["LP skipped vs. pain-point page C", "LP and wizard skipped", false, 100, note, false],
    ]);
    const [, skipped, wizardSkipped] = p.experiments.arms;
    expect(skipped!.metric).toBe("Finished surveys per visit (10 of 100)");
    // Skipping the page opens far more surveys and finishes half as many: the finishers decide.
    expect(skipped!.lift).toBeCloseTo(-0.5);
    // The third version is read against the control too, never against LP skipped: 30% to 20%.
    expect(wizardSkipped!.metric).toBe("Finished surveys per visit (30 of 100)");
    expect(wizardSkipped!.lift).toBeCloseTo(0.5);
  });

  it("still decides #6 by survey starts per visit, its own metric", () => {
    const p = traffic({
      filters: parseFilters(
        { period: "custom", from: "2026-10-20", to: "2026-10-21" },
        "2026-10-23"
      ),
      facts: factsFixture({
        from: "2026-10-20",
        to: "2026-10-21",
        asOf: "2026-10-23",
        visits: [
          { day: "2026-10-20", arm: "white_card", src: null, n: 100 },
          { day: "2026-10-20", arm: "white_video", src: null, n: 100 },
        ],
        starts: [
          start({ day: "2026-10-20", arm: "white_card", n: 30 }),
          start({ day: "2026-10-20", arm: "white_video", n: 40 }),
        ],
        subs: [],
      }),
      today: "2026-10-23",
    });
    const video = p.experiments.arms.find(
      (a) => a.test === "Video page vs. question card" && !a.control
    )!;
    expect(video.metric).toBe("Start CVR");
    expect(video.lift).toBeCloseTo(1 / 3); // 40% against 30%
    expect(video.note).toBe("#6 · Ended 11 Nov 2026: the video page stayed, not a proven result");
  });

  it("says why #6 has no lift once its starts are gone, and still counts its days' finishers", () => {
    // Today, a range over its days: a start keeps its version only 30 days, the visits and the
    // finishers for good.
    const today = "2026-12-12";
    const p = traffic({
      today,
      now: new Date("2026-12-12T10:00:00Z"),
      filters: parseFilters({ period: "custom", from: "2026-10-20", to: "2026-10-21" }, today),
      facts: factsFixture({
        from: "2026-10-20",
        to: "2026-10-21",
        asOf: today,
        visits: [
          { day: "2026-10-20", arm: "white_card", src: null, n: 100 },
          { day: "2026-10-20", arm: "white_video", src: null, n: 100 },
        ],
        starts: [],
        subs: [sub({ id: 1, day: "2026-10-20", at: "2026-10-20T10:00:00Z", arm: "white_video" })],
      }),
    });
    const hero = p.experiments.arms.filter((a) => a.test === "Video page vs. question card");
    expect(hero.map((a) => [a.visitors, a.submissions, a.startCvr, a.lift, a.ended])).toEqual([
      [100, 0, null, null, true],
      [100, 1, null, null, true],
    ]);
    expect(hero[1]!.why).toBe("Decided by survey starts per version, which are kept only 30 days");
  });

  it("reads every landing test by its version in its query, and decides each as the page does", () => {
    // Version C's name was missing from these lists, so the query read its test as a price test.
    const flat = (key: string) => fields[key]!.query.text.replace(/\s+/g, " ");
    const landing =
      "'LP skipped vs. pain-point page C', 'Pain-point page C vs. video page', 'Pain-point page vs. video page', 'Video page vs. question card'";
    for (const key of ["traffic.expVisitors", "traffic.lift"]) {
      expect(flat(key)).toContain(
        `WHEN w.test IN (${landing}) THEN f.j->>'landing_variant' = w.arm`
      );
      expect(flat(key)).toContain(
        `WHERE w.test IN (${landing}) AND fe.event_type = 'unique_visitor'`
      );
    }
    expect(flat("traffic.lift")).toContain(
      "CASE WHEN test IN ('LP skipped vs. pain-point page C', 'Pain-point page C vs. video page', 'Pain-point page vs. video page') THEN submissions WHEN test = 'Video page vs. question card' THEN starts"
    );
    expect(flat("traffic.lift")).toContain(`CASE WHEN test IN (${landing}) THEN visitors`);
    // And each test's rows name its own versions: C's variant is pain_point_c, not B's value.
    expect(flat("traffic.lift")).toContain(
      `('LP skipped vs. pain-point page C', 'lp_shown', true, DATE '${LANDING_TEST_START_DAY}', NULL::date), ('LP skipped vs. pain-point page C', 'lp_skipped', false, DATE '${LANDING_TEST_START_DAY}', NULL), ('LP skipped vs. pain-point page C', 'lp_wizard_skipped', false, DATE '${LANDING_TEST_START_DAY}', NULL)`
    );
    // With two variants in a test, its name alone no longer says which row is whose.
    expect(flat("traffic.lift")).toContain("SELECT test, arm, ka, na, kb, nb");
    expect(flat("traffic.lift")).toContain(
      `('Pain-point page C vs. video page', 'video', true, DATE '${LANDING_PAIN_POINT_C_START_DAY}', DATE '${LANDING_PAIN_POINT_C_LAST_DAY}'), ('Pain-point page C vs. video page', 'pain_point_c', false,`
    );
    expect(flat("traffic.lift")).toContain(
      `('Pain-point page vs. video page', 'pain_point', false, DATE '${LANDING_PAIN_POINT_START_DAY}', DATE '${LANDING_PAIN_POINT_LAST_DAY}')`
    );
  });

  it("reads Pricing 3.0 over its own days, without readers who paid before the survey (pay to start)", () => {
    const today = "2026-10-29";
    const w = parseFilters({ period: "custom", from: "2026-10-09", to: "2026-10-28" }, today);
    const paid = { paidAt: "2026-10-10T11:00:00Z", sales: 1, revenue: 29.99, plan: "full_report" };
    const p = traffic({
      filters: w,
      today,
      facts: factsFixture({
        from: "2026-10-09",
        to: "2026-10-28",
        // Finished after the test's restart (8 Oct 17:23), as its readers must be.
        subs: [
          sub({
            id: 1,
            day: "2026-10-10",
            at: "2026-10-10T10:40:00Z",
            priceArm: "A3",
            ...paid,
            checkoutAt: "2026-10-10T10:50:00Z",
          }),
          sub({ id: 2, day: "2026-10-10", at: "2026-10-10T10:40:00Z", priceArm: "A3" }),
          // Bought before the survey (pay to start, its A3 pin): no arm's price decided that sale.
          sub({
            id: 3,
            day: "2026-10-10",
            at: "2026-10-10T10:40:00Z",
            priceArm: "A3",
            ...paid,
            checkoutAt: null,
            pts: true,
          }),
          sub({ id: 4, day: "2026-10-10", at: "2026-10-10T10:40:00Z", priceArm: "B3" }),
          // Finished after the pre-unlock page went on (27 Oct 2026, 14:38 UTC), quoted A3 by
          // its pin: in no test, though the range goes on.
          sub({ id: 5, day: "2026-10-27", at: "2026-10-27T15:00:00Z", priceArm: "A3" }),
        ],
      }),
    });
    const price = p.experiments.arms.filter((a) => a.test === "Pricing 3.0");
    expect(price[0]).toMatchObject({ submissions: 2, paymentCvr: 0.5, revPerSub: 14.995 });
    // Ended without a winner: no lift on its money per finished survey, and nothing "live".
    const note = "#5 · Ended 27 Oct 2026 without a winner";
    expect(price.map((a) => [a.note, a.ended, a.lift, a.confidence, a.why])).toEqual([
      [note, true, null, null, null],
      [note, true, null, null, "Decided on money per finished survey: too few sales to call"],
    ]);
    expect(price[1]!.metric).toBe("Money per finished survey");
    // A range after it doesn't list it, however many readers are quoted A3 now.
    const later = "2026-12-12";
    const after = traffic({
      today: later,
      filters: parseFilters({ period: "custom", from: "2026-11-12", to: "2026-12-11" }, later),
      facts: factsFixture({
        from: "2026-11-12",
        to: "2026-12-11",
        asOf: later,
        subs: [sub({ id: 6, day: "2026-11-20", at: "2026-11-20T10:00:00Z", priceArm: "A3" })],
      }),
    });
    expect(after.experiments.arms.some((a) => a.test === "Pricing 3.0")).toBe(false);
  });

  it("keeps the readers who paid on the pre-unlock page in the tests, and leaves pay to start's out", () => {
    // Production, #12 over 27 Nov – 11 Dec 2026: version C's 6 payers all paid on the
    // pre-unlock page, which opens no report checkout, and the tests dropped them: C read 0 of
    // 79 finishers paid where 6 of 85 had.
    const gate = {
      paidAt: "2026-11-28T11:00:00Z",
      sales: 1,
      revenue: 1.99,
      plan: "initial",
      checkoutAt: null,
    };
    const finisher = (id: number, arm: string, over: Parameters<typeof sub>[0] = {}) =>
      sub({ id, day: "2026-11-28", at: "2026-11-28T10:00:00Z", arm, ...over });
    const p = traffic({
      today: "2026-11-29",
      filters: parseFilters(
        { period: "custom", from: "2026-11-27", to: "2026-11-28" },
        "2026-11-29"
      ),
      facts: factsFixture({
        from: "2026-11-27",
        to: "2026-11-28",
        asOf: "2026-11-29",
        visits: [
          { day: "2026-11-27", arm: "video", src: null, n: 100 },
          { day: "2026-11-27", arm: "pain_point_c", src: null, n: 100 },
        ],
        starts: [],
        subs: [
          finisher(1, "pain_point_c", gate),
          finisher(2, "pain_point_c"),
          finisher(3, "video", { ...gate, revenue: 6.99 }),
          // Bought before the survey (pay to start): out of the test, sale and all.
          finisher(4, "video", {
            paidAt: "2026-11-27T09:00:00Z",
            sales: 1,
            revenue: 29.99,
            plan: "full_report",
            checkoutAt: null,
            pts: true,
          }),
        ],
      }),
    });
    const c = p.experiments.arms.filter((a) => a.test === "Pain-point page C vs. video page");
    expect(c.map((a) => [a.arm, a.submissions, a.paymentCvr, a.revPerSub])).toEqual([
      ["Video page (V3)", 1, 1, 6.99],
      ["Pain-point page C (V4 C)", 2, 0.5, 0.995],
    ]);
    // The finished surveys per visit that decide it count them too.
    expect(c[1]!.metric).toBe("Finished surveys per visit (2 of 100)");
  });

  it("reads the email question test only up to its last day, and says it ended", () => {
    // A range across the end (1 to 5 Nov 2026). From 4 Nov every free run is asked, and
    // stamped, the anonymous version, so those days must not count for that arm.
    const today = "2026-11-06";
    const at = { today, now: new Date("2026-11-06T10:00:00Z") };
    const st = (day: string, cq: string, finished: boolean, n: number) =>
      start({ day, cq, email: true, finished, n });
    const p = traffic({
      ...at,
      filters: parseFilters({ period: "custom", from: "2026-11-01", to: "2026-11-05" }, today),
      facts: factsFixture({
        from: "2026-11-01",
        to: "2026-11-05",
        asOf: today,
        starts: [
          st("2026-11-02", "control", true, 8),
          st("2026-11-02", "control", false, 2),
          st("2026-11-03", "anonymous", true, 9),
          st("2026-11-03", "anonymous", false, 1),
          st("2026-11-04", "anonymous", false, 50),
          st("2026-11-05", "anonymous", true, 40),
        ],
        subs: [
          sub({ id: 1, day: "2026-11-03", at: "2026-11-03T10:00:00Z", cq: "anonymous" }),
          sub({ id: 2, day: "2026-11-05", at: "2026-11-05T10:00:00Z", cq: "anonymous" }),
        ],
      }),
    });
    const email = p.experiments.arms.filter((a) => a.test === "Email question");
    expect(email.map((a) => [a.arm, a.metric, a.submissions])).toEqual([
      ["Previous question", "Finished after the email question (8 of 10)", 0],
      ["Anonymous email", "Finished after the email question (9 of 10)", 1],
    ]);
    expect(email[0]!.note).toBe("#7 · Ended 4 Nov 2026: the anonymous question for everyone");
    // Its confidence is final, as #6's is; the running tests' isn't.
    expect(email.map((a) => a.ended)).toEqual([true, true]);
    expect(
      p.experiments.arms
        .filter((a) => a.test !== "Email question")
        .map((a) => [a.test, a.ended ?? false])
    ).toEqual([
      // #6 runs into these days; Pricing 3.0 ended before them, #10 and #12 began after.
      ["Video page vs. question card", true],
      ["Video page vs. question card", true],
    ]);
    // A range wholly after the end doesn't list it.
    const after = traffic({
      ...at,
      filters: parseFilters({ period: "custom", from: "2026-11-04", to: "2026-11-05" }, today),
      facts: factsFixture({ from: "2026-11-04", to: "2026-11-05", asOf: today }),
    });
    expect(after.experiments.arms.some((a) => a.test === "Email question")).toBe(false);
  });

  it("gives the email question test its final read once its starts are gone", () => {
    // Today, over its days: a run keeps its arm only 30 days, so the registry's final read
    // stands in for the figure that decided it.
    const today = "2026-12-12";
    const p = traffic({
      today,
      now: new Date("2026-12-12T10:00:00Z"),
      filters: parseFilters({ period: "custom", from: "2026-10-09", to: "2026-11-03" }, today),
      facts: factsFixture({
        from: "2026-10-09",
        to: "2026-11-03",
        asOf: today,
        starts: [],
        subs: [sub({ id: 1, day: "2026-10-20", at: "2026-10-20T10:00:00Z", cq: "anonymous" })],
      }),
    });
    const email = p.experiments.arms.filter((a) => a.test === "Email question");
    // In the table's own cells, as a live read would be (its long sentence in the confidence
    // cell made each row about 190px tall at 1440px).
    expect(email.map((a) => [a.submissions, a.metric, a.ended])).toEqual([
      [0, "Finished after the email question (107 of 123)", true],
      [1, "Finished after the email question (115 of 125)", true],
    ]);
    expect(email[1]!.lift).toBeCloseTo(0.92 / (107 / 123) - 1, 6);
    expect(email[1]!.confidence).toBeCloseTo(0.8, 2);
    expect(email[1]!.why).toBeNull();
    expect(email[0]!.note).toBe(
      "#7 · Ended 4 Nov 2026: the anonymous question for everyone · final read of the runs begun 9 Oct – 3 Nov 2026 (a run's arm is kept 30 days)"
    );
  });

  it("says why there are no tests over today alone", () => {
    const p = traffic({
      filters: parseFilters({ period: "today" }, TODAY),
      facts: factsFixture({ from: TODAY, to: TODAY }),
    });
    expect(p.experiments.arms).toEqual([]);
    expect(p.experiments.why).toBe(
      "The tests are read by whole days, to yesterday: pick a range that reaches yesterday."
    );
  });

  it("reads Pricing 3.0 in its query over its own days, with no lift, and lists only the tests a range reaches", () => {
    const flat = (key: string) => fields[key]!.query.text.replace(/\s+/g, " ");
    for (const key of ["traffic.expSubmissions", "traffic.lift"]) {
      expect(flat(key)).toContain(
        "('Pricing 3.0', 'A3', true, DATE '2026-10-08', DATE '2026-10-27'), ('Pricing 3.0', 'B3', false, DATE '2026-10-08', DATE '2026-10-27')"
      );
      expect(flat(key)).toContain(
        "f.created_date_time >= timestamptz '2026-10-08 15:23:00+00' AND f.created_date_time < timestamptz '2026-10-27 14:38:00+00'"
      );
      expect(flat(key)).toContain("WHERE from_day <= to_day");
    }
    expect(flat("traffic.lift")).toContain("WHERE test <> 'Pricing 3.0'");
    expect(flat("traffic.lift")).not.toContain("THEN payers");
    // A pair with nobody in it reads blank, not a division by zero.
    expect(flat("traffic.lift")).toContain("nullif(a.n + b.n, 0)");
  });

  it("writes the pre-unlock cards as the page reads today: the pre-unlock page is on, and readers choose", () => {
    for (const key of ["traffic.preRate", "traffic.costPerPre"]) {
      const card = `${fields[key]!.what} ${fields[key]!.caveat}`;
      expect(card).not.toMatch(/switched off/);
      expect(card).toMatch(/Choose your price/);
      expect(card).toMatch(/retired 27 Nov 2026/);
    }
  });

  it("ends the email test on the last whole day before the switch, here and in its query", () => {
    expect(EMAIL_TEST_LAST_DAY).toBe(addDays(reportingDay(new Date(EMAIL_QUESTION_TEST_END)), -1));
    for (const key of ["traffic.expSubmissions", "traffic.lift"]) {
      const text = fields[key]!.query.text;
      for (const arm of ["'control', true", "'anonymous', false"]) {
        expect(text).toContain(
          `('Email question', ${arm}, DATE '2026-10-09', DATE '${EMAIL_TEST_LAST_DAY}')`
        );
      }
      expect(text).toContain("coalesce(last_day, :to::date)) AS to_day");
    }
  });

  it("marks pay to start's campaigns and keeps their keywords out of the buyer index", () => {
    // Pay to start's campaigns sent their clicks to its own pages, where people paid before the
    // survey: read as a free-survey keyword they were all "Curiosity", and they pulled the
    // average down for every other keyword.
    const pts = "29_99_full_report_new_campaign";
    const p = traffic({
      ads: {
        ok: true,
        value: {
          campaigns: [
            ...(ads.ok ? ads.value.campaigns : []),
            {
              key: pts,
              name: "29.99 Full Report New Campaign",
              cost: 40,
              clicks: 10,
              impressions: 90,
            },
          ],
          keywords: [
            ...(ads.ok ? ads.value.keywords : []),
            {
              key: "sexual personality test",
              name: "sexual personality test",
              campaign: pts,
              cost: 40,
              clicks: 10,
              impressions: 90,
              ad: { headlines: ["Know Yourself"], descriptions: [], display: "www.loveiq.org" },
            },
          ],
        },
      },
    });
    // Its ad as searchers saw it carries the same mark as its keyword and campaign rows.
    expect(p.adsSeen.rows.map((r) => [r.keyword, r.campaign])).toEqual([
      ["sexual personality test", "29.99 Full Report New Campaign · pay to start, retired"],
    ]);
    expect(p.breakdowns.campaign.notes).toContain(
      "29.99 Full Report New Campaign: pay to start's campaigns (retired on 27 Nov 2026). Their ads led to its own pages, where people paid before the survey, so their clicks count no finishers here."
    );
    const rows = p.intent.keyword.rows;
    expect(rows.map((r) => [r.name, r.sub, r.payToStart ?? false])).toEqual([
      ["sexual personality test", "29.99 Full Report New Campaign · pay to start, retired", true],
      ["love test", "Price + Time Test", false],
    ]);
    // love test: 1 payer of 10 clicks, the average of the free survey's keywords alone.
    expect(buyerIndex(rows)).toEqual([null, 1]);
    expect(p.quality.dots.map((d) => d.name)).toContain(
      "29.99 Full Report New Campaign · pay to start, retired"
    );
    expect(p.intent.keyword.why).toBe(
      "Pay to start's campaigns (retired on 27 Nov 2026) sent their clicks to its own pages, where people paid before the survey: their keywords get no buyer index, and the average leaves them out."
    );
  });

  it("puts a finisher with no country tier in a row of their own, and says what it holds", () => {
    // Every finisher has a tier from their price quote, else their survey's country (facts.ts):
    // only one with neither is left without.
    const p = traffic({
      facts: factsFixture({
        subs: [
          sub({ id: 1, tier: "tier_1", country: "United States" }),
          sub({ id: 2, tier: null, country: null }),
        ],
      }),
    });
    const none = p.breakdowns.tier.rows.find((r) => r.key === "none")!;
    expect([none.name, none.sub, none.counts.completes]).toEqual([
      "Not recorded",
      "No country tier (no price quote and no country given)",
      1,
    ]);
    expect(p.breakdowns.tier.notes).toContain(
      "Not recorded: finishers with no country tier (no price quote, and no country given in the survey)."
    );
    expect(p.breakdowns.tier.notes.join(" ")).not.toMatch(/finished before/);
  });

  it("says exactly why survey starts are blank", () => {
    expect(traffic().tiles.blocked.starts).toBeNull();
    expect(traffic({ filters: { ...filters, tier: "tier_1" } }).tiles.blocked.starts).toBe(
      "Survey starts don't record the country tier."
    );
    const early = parseFilters({ period: "custom", from: "2026-09-01", to: "2026-09-07" }, TODAY);
    expect(
      traffic({ facts: factsFixture({ from: "2026-09-01", to: "2026-09-07" }), filters: early })
        .tiles.blocked.starts
    ).toBe("Survey starts before 18 Sep 2026 are incomplete once their drafts are cleared.");
  });

  it("the headline counts: spend, clicks, finishers and payers of the range", () => {
    const t = traffic().tiles.now;
    expect(t).toMatchObject({
      spend: 100,
      clicks: 50,
      impressions: 900,
      completes: 4,
      payers: 1,
    });
  });

  it("visitors: Google Ads' counted by the visit log, the untagged split, devices split per source", () => {
    const tag = { med: null, fb: false, ref: null } as const;
    const withLog = factsFixture({
      ...facts,
      visits: [
        // The visit log keeps the link's utm_source: Google Ads' template tags every click.
        { day: "2026-10-02", arm: "white_card", src: "google", n: 50 },
        { day: "2026-10-02", arm: "white_card", src: null, n: 100 },
        { day: "2026-10-03", arm: "white_card", src: "prod-verification", n: 5 },
      ],
      subs: [
        ...facts.subs,
        // Finished before sources were recorded, untagged: its own row, never Direct.
        sub({ id: 9, src: null, med: null, ads: false, srcKnown: false, camp: null, term: null }),
      ],
    });
    const g = (over: Record<string, unknown>, sessions: number) => ({
      bucket: "2026-10-02",
      src: null,
      ads: false,
      camp: null,
      term: null,
      sessions,
      ...tag,
      ...over,
    });
    const sessions = {
      ok: true as const,
      value: [
        // PostHog sees nearly every Google Ads visit: its split of them names the campaigns.
        g({ src: "google", med: "cpc", ads: true, camp: "price_time_test" }, 30),
        g({ src: "google", med: "cpc", ads: true, camp: "performance_max" }, 10),
        // The untagged it saw: 20 direct, 5 from a search engine.
        g({}, 20),
        g({ ref: "www.google.com" }, 5),
      ],
    };
    const v = (dim: "device", value: string, over: Record<string, unknown>, n: number) => ({
      dim,
      value,
      src: null,
      ads: false,
      sessions: n,
      ...tag,
      ...over,
    });
    const google = { src: "google", med: "cpc", ads: true };
    const audience = {
      ok: true as const,
      value: [
        v("device", "Mobile", google, 30),
        v("device", "Desktop", google, 10),
        v("device", "Mobile", {}, 5),
        v("device", "Desktop", {}, 15),
        v("device", "Mobile", { ref: "www.google.com" }, 5),
      ],
    };
    const p = traffic({ facts: withLog, sessions, audience });
    const row = (k: keyof typeof p.breakdowns, key: string) =>
      p.breakdowns[k].rows.find((r) => r.key === key)!;
    // 50 counted, never PostHog's 62% share of all its visits (40 of 65) times 150.
    expect(row("channel", "google_ads").counts.visitors).toBe(50);
    expect(row("campaign", "price_time_test").counts.visitors).toBe(38);
    // The 100 untagged: direct 4 in 5, organic search 1 in 5. Organic and Direct rates are
    // blank before 17 Oct (our own records tell them apart only from then), so read the split.
    expect(p.attribution).toMatchObject({ unattributed: { n: 80, of: 150 } });
    // Each source's visitors by its own devices: Google Ads 3 in 4 mobile, Direct 1 in 4,
    // organic all: 37.5 + 20 + 20 mobile, not 62% of 150.
    expect(row("device", "phone").counts.visitors).toBe(78);
    expect(row("device", "computer").counts.visitors).toBe(73);
    expect(row("channel", "unknown")).toMatchObject({
      name: "Not recorded",
      counts: { completes: 1 },
    });
  });

  it("visitors: Google Ads' count needs no PostHog, its campaigns add up, tablets aren't divided", () => {
    const tag = { med: null, fb: false, ref: null } as const;
    const withLog = factsFixture({
      ...facts,
      visits: [
        { day: "2026-10-02", arm: "white_card", src: "google", n: 50 },
        { day: "2026-10-02", arm: "white_card", src: null, n: 100 },
      ],
      subs: [...facts.subs, sub({ id: 7, device: "Tablet" })],
    });
    const g = (over: Record<string, unknown>, sessions: number) => ({
      bucket: "2026-10-02",
      src: "google",
      med: "cpc",
      ads: true,
      camp: null,
      term: null,
      sessions,
      ...tag,
      ...over,
    });
    const sessions = {
      ok: true as const,
      value: [
        g({ camp: "price_time_test" }, 30),
        g({ camp: "performance_max" }, 8),
        // An old campaign's link, still clicked: no Ads line and no finisher, but visitors.
        g({ camp: "loveiq_problem_awareness" }, 2),
        g({ src: null, med: null, ads: false }, 20),
      ],
    };
    const row = (p: ReturnType<typeof traffic>, k: keyof typeof p.breakdowns, key: string) =>
      p.breakdowns[k].rows.find((r) => r.key === key);
    const p = traffic({ facts: withLog, sessions });
    // Every campaign tag PostHog saw has its row, so the rows add up to Google Ads' 50.
    // 50 × 2/40 = 2.5: whole visitors that add up, so 2 here and 38 for 37.5, never 51 of 50.
    expect(row(p, "campaign", "loveiq_problem_awareness")!.counts.visitors).toBe(2);
    expect(row(p, "campaign", "price_time_test")!.counts.visitors).toBe(38);
    expect(p.breakdowns.campaign.rows.reduce((a, r) => a + (r.counts.visitors ?? 0), 0)).toBe(
      p.breakdowns.campaign.total!.counts.visitors
    );
    // PostHog calls an iPad a desktop: the survey's tablets are never divided by its tablets.
    expect(row(p, "device", "tablet")!.counts.visitors).toBeNull();
    expect(row(p, "device", "tablet")!.sub).toBe(
      "PostHog counts iPads as Desktop, so tablet visitors aren't counted"
    );
    // PostHog unread: Google Ads' visitors are still the visit log's count, the rest blank.
    const unread = traffic({ facts: withLog, sessions: null });
    expect(row(unread, "channel", "google_ads")!.counts.visitors).toBe(50);
    expect(row(unread, "channel", "direct")!.counts.visitors).toBeNull();
    // Under the Google Ads filter: its row alone, counted, and its campaigns split.
    const ga = traffic({
      facts: withLog,
      sessions,
      filters: parseFilters(
        { period: "custom", from: "2026-10-01", to: "2026-10-07", source: "google_ads" },
        TODAY
      ),
    });
    expect(ga.breakdowns.channel.rows.map((r) => [r.key, r.counts.visitors])).toEqual([
      ["google_ads", 50],
    ]);
    expect(row(ga, "campaign", "price_time_test")!.counts.visitors).toBe(38);
  });

  it("says what the channel trend's points are, and how its visitors are split", () => {
    const withLog = factsFixture({
      ...facts,
      visits: [{ day: "2026-10-02", arm: "white_card", src: null, n: 100 }],
    });
    const sessions = {
      ok: true as const,
      value: [
        {
          bucket: "2026-10-02",
          src: null,
          med: null,
          ads: false,
          camp: null,
          term: null,
          sessions: 20,
          fb: false,
          ref: null,
        },
      ],
    };
    const p = traffic({ facts: withLog, sessions });
    expect(p.trend.caption).toBe("Daily · 1 Oct – 7 Oct");
    // Each day's stack is split by that day's own PostHog visits, Performance by the range's.
    expect(p.trend.note).toContain(
      "Visitors: each day's untagged visits are split by PostHog's own visits of that day, so a channel's days needn't add up to its row in Performance by channel, which splits the whole range's at once."
    );
    // No visitors drawn, no word about their split.
    expect(traffic({ facts: withLog, sessions: null }).trend.note ?? "").not.toContain("Visitors:");
    // A month's range draws its whole weeks only, and says so (12 Nov – 11 Dec 2026).
    const today = "2026-12-12";
    const month = traffic({
      today,
      filters: parseFilters({ period: "custom", from: "2026-11-12", to: "2026-12-11" }, today),
      facts: factsFixture({ from: "2026-11-12", to: "2026-12-11", asOf: today }),
    });
    expect(month.trend.points.map((b) => b.from)).toEqual([
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
    expect(month.trend.caption).toBe("Weekly · 16 Nov – 6 Dec · partial weeks left out");
  });

  it("a filter the records can't follow blanks every table about people, never zeros", () => {
    // New or returning before finished surveys kept their PostHog visit (28 Aug 2026).
    const early = factsFixture({ ...facts, from: "2026-08-01", to: "2026-08-07" });
    const p = traffic({
      facts: early,
      filters: parseFilters(
        { period: "custom", from: "2026-08-01", to: "2026-08-07", visitor: "new" },
        TODAY
      ),
    });
    const why = p.tiles.blocked.people!;
    expect(why).toMatch(/^New and returning are told apart from 28 Aug 2026/);
    for (const k of [
      "channel",
      "campaign",
      "keyword",
      "landing",
      "device",
      "tier",
      "visitor",
    ] as const)
      expect(p.breakdowns[k].blocked).toBe(why);
    expect(p.trend.submissionsWhy).toBe(why);
    expect(p.experiments).toMatchObject({ arms: [], why });
    expect(p.quality).toMatchObject({ dots: [], why });
    expect(p.audience.dims.filter((d) => d.kind === "survey").every((d) => d.blocked === why)).toBe(
      true
    );
  });

  it("keywords: a link's utm_term is the keyword only from 27 Aug 2026 (before, the ad group's name)", () => {
    const may = factsFixture({
      ...facts,
      from: "2026-08-20",
      to: "2026-08-30",
      subs: [
        sub({ id: 1, day: "2026-08-21", camp: "loveiq_problem_awareness", term: "am i normal" }),
        sub({ id: 2, day: "2026-08-28", camp: "price_time_test", term: "love test" }),
      ],
    });
    const p = traffic({
      facts: may,
      filters: parseFilters({ period: "custom", from: "2026-08-20", to: "2026-08-30" }, TODAY),
    });
    const names = p.breakdowns.keyword.rows.map((r) => r.name);
    expect(names).toContain("love test");
    expect(names).not.toContain("am i normal");
    expect(p.breakdowns.keyword.notes.join(" ")).toMatch(
      /The links pass the keyword from 27 Aug 2026/
    );
  });

  it("cohorts: revenue within N days of a person's first finished survey, among those old enough", () => {
    const first = "2026-07-01T10:00:00Z";
    const cohortFacts = factsFixture({
      from: "2026-07-01",
      to: "2026-07-07",
      subs: [
        sub({
          id: 1,
          day: "2026-07-01",
          at: first,
          userFirstAt: first,
          userPays: [
            // Within the first day, then within the first week.
            { at: "2026-07-01T12:00:00Z", amount: 9.99, plan: "full_report", refunded: false },
            { at: "2026-07-05T12:00:00Z", amount: 19.99, plan: "all_reports", refunded: false },
            // Refunded: never counted as revenue.
            { at: "2026-07-02T12:00:00Z", amount: 4.99, plan: "essentials", refunded: true },
          ],
        }),
      ],
    });
    const p = traffic({
      facts: cohortFacts,
      filters: parseFilters({ period: "custom", from: "2026-07-01", to: "2026-07-07" }, TODAY),
    });
    const google = p.cohorts.rows.find((r) => r.source === "Google Ads")!;
    // 13 Oct is 104 days on: old enough for every column.
    expect(google.rev).toEqual([9.99, 29.98, 29.98, 29.98]);
    expect(google.eligible).toEqual([1, 1, 1, 1]);
    expect(google.refund).toBeCloseTo(1 / 3);
    expect(google.crossSell).toBe(1);
  });

  it("under Free survey with the pre-unlock page off and none sold, blanks the pre-unlock columns, with why", () => {
    const subsFacts = factsFixture({
      from: "2026-10-24",
      to: "2026-10-30",
      subs: [sub({ id: 1, day: "2026-10-25", at: "2026-10-25T10:00:00Z" })],
    });
    const at = (gateOn: boolean | null) =>
      traffic({
        facts: subsFacts,
        filters: parseFilters(
          { period: "custom", from: "2026-10-24", to: "2026-10-30", funnel: "free" },
          TODAY
        ),
        gateOn,
      });
    const off = at(false);
    const why = "Not sold in the free survey: the pre-unlock page is switched off.";
    for (const t of Object.values(off.breakdowns)) {
      for (const r of t.rows) expect(r.counts.prePayers).toBeNull();
      expect(t.notes).toContain(why);
    }
    // With the gate on, the free survey's 0 is a real 0.
    const on = at(true);
    expect(
      Object.values(on.breakdowns).some((t) => t.rows.some((r) => r.counts.prePayers === 0))
    ).toBe(true);
  });

  it("cohorts under Free survey: a person's sale on a pay-to-start survey is not the free funnel's", () => {
    const first = "2026-07-01T10:00:00Z";
    const facts = factsFixture({
      from: "2026-07-01",
      to: "2026-07-07",
      subs: [
        sub({
          id: 1,
          day: "2026-07-01",
          at: first,
          userFirstAt: first,
          userPays: [
            { at: "2026-07-01T12:00:00Z", amount: 9.99, plan: "full_report", refunded: false },
            // Bought on a later survey they paid for before taking it.
            {
              at: "2026-07-03T12:00:00Z",
              amount: 29.99,
              plan: "full_report",
              refunded: false,
              pts: true,
            },
          ],
        }),
      ],
    });
    const rev = (funnel: string) =>
      traffic({
        facts,
        filters: parseFilters(
          { period: "custom", from: "2026-07-01", to: "2026-07-07", funnel },
          TODAY
        ),
      }).cohorts.rows.find((r) => r.source === "Google Ads")!.rev;
    expect(rev("all")).toEqual([9.99, 39.98, 39.98, 39.98]);
    expect(rev("free")).toEqual([9.99, 9.99, 9.99, 9.99]);
  });
});

describe("the ChatGPT gap of 7 to 14 Oct 2026", () => {
  const LATER = "2026-11-25";
  const notesFor = (from: string, to: string) =>
    traffic({
      filters: parseFilters({ period: "custom", from, to }, LATER),
      today: LATER,
      now: new Date("2026-11-25T10:00:00Z"),
    }).notes;
  const namesGap = (notes: string[]) =>
    notes.some((n) => n.includes("ChatGPT's links carried no tag from 7 to 14 Oct 2026"));

  it("is named on a range that covers any of its days, its first and last included", () => {
    expect(namesGap(notesFor("2026-10-01", "2026-10-07"))).toBe(true);
    expect(namesGap(notesFor("2026-10-14", "2026-10-20"))).toBe(true);
  });

  it("is named on a range from its last day up to today, which has no comparison", () => {
    expect(namesGap(notesFor("2026-10-14", LATER))).toBe(true);
  });

  it("is named when only the comparison period covers it", () => {
    // 15 to 21 Oct is compared with the 7 days before: 8 to 14 Oct.
    expect(namesGap(notesFor("2026-10-15", "2026-10-21"))).toBe(true);
  });

  it("is not named when neither the range nor its comparison touches it", () => {
    // 22 to 28 Oct is compared with 15 to 21 Oct, which starts the day after the gap.
    expect(namesGap(notesFor("2026-10-22", "2026-10-28"))).toBe(false);
  });
});

describe("AI influencers (Seedlane's pilot): the pilot's KPI table", () => {
  const ig = { src: "instagram", med: "social", ads: false };
  const links = [
    {
      code: "k3x9p2a",
      influencer: "nora",
      platform: "instagram",
      placement: "bio",
      clicks: 40,
      created_at: "2026-09-30T10:00:00Z",
    },
    {
      code: "m4n5p6q",
      influencer: "nora",
      platform: "tiktok",
      placement: "dm",
      clicks: 10,
      created_at: "2026-10-02T10:00:00Z",
    },
    {
      code: "z9y8x7w",
      influencer: "mila",
      platform: "instagram",
      placement: "comment",
      clicks: 5,
      created_at: "2026-10-03T10:00:00Z",
    },
    // Made the night after the range's last Berlin day: none of its clicks can be the range's.
    {
      code: "late2bc",
      influencer: "jonas",
      platform: "instagram",
      placement: "bio",
      clicks: 7,
      created_at: "2026-10-07T22:30:00Z",
    },
  ];
  const aiFacts = factsFixture({
    subs: [
      ...facts.subs,
      sub({
        id: 21,
        ...ig,
        camp: "ai_nora",
        term: "k3x9p2a",
        paidAt: "2026-10-02T12:00:00Z",
        sales: 2,
        revenue: 31.98,
      }),
      sub({ id: 22, ...ig, camp: "ai_nora", term: "k3x9p2a" }),
      // A long tagged link: no code, so no placement. The campaign is read in any case.
      sub({ id: 23, ...ig, camp: "AI_Nora", term: null }),
      sub({
        id: 24,
        ...ig,
        camp: "ai_mila",
        term: "z9y8x7w",
        paidAt: "2026-10-03T12:00:00Z",
        sales: 1,
        revenue: 1.99,
      }),
    ],
  });
  // Each click with its day, the team's left out (short_link_click), recorded from before the range.
  const clicks = {
    from: "2026-09-29T09:00:00Z",
    byCode: new Map([
      ["k3x9p2a", 3],
      ["m4n5p6q", 1],
      ["z9y8x7w", 2],
    ]),
  };
  const view = (over: Partial<Parameters<typeof buildTraffic>[0]> = {}) =>
    traffic({ facts: aiFacts, shortLinks: links, influencerClicks: clicks, ...over }).influencers;
  const rowsOf = (t: Table) => t.rows.map((r) => [r.label, ...r.values]);

  it("one row per influencer, and one per influencer, platform and placement", () => {
    const v = view();
    expect(v.byInfluencer.columns.map((c) => c.label)).toEqual([
      "Influencer",
      "Short-link clicks",
      "All-time clicks",
      "Visitors",
      "Counted visits",
      "Survey starts",
      "Completes",
      "Payments",
      "Revenue",
    ]);
    // The range's clicks, all-time clicks, visitors (PostHog wasn't read: blank), starts,
    // completes, payments, revenue.
    expect(rowsOf(v.byInfluencer)).toEqual([
      ["Mila", 2, 5, null, null, 0, 1, 1, 1.99],
      ["Nora", 4, 50, null, null, 0, 3, 2, 31.98],
    ]);
    // A long link has no click count of its own: blank, never 0.
    expect(rowsOf(v.byPlacement)).toEqual([
      ["Mila · Instagram · Comment", 2, 5, null, 0, 1, 1, 1.99],
      ["Nora · Instagram · Bio", 3, 40, null, 0, 2, 2, 31.98],
      ["Nora · Instagram · Other link", null, null, null, 0, 1, 0, 0],
      ["Nora · TikTok · DM", 1, 10, null, 0, 0, 0, 0],
    ]);
    expect(v.empty).toBe(false);
    expect(v.blocked).toBeNull();
  });

  it("starts by the start's own tags; visitors as each platform's counted visits split by PostHog", () => {
    const busy = factsFixture({
      ...aiFacts,
      visits: [
        ...aiFacts.visits,
        { day: "2026-10-02", arm: "white_card", src: "instagram", n: 20 },
        { day: "2026-10-03", arm: "white_card", src: "TikTok", n: 3 },
      ],
      starts: [
        ...aiFacts.starts,
        start({ ...ig, camp: "ai_nora", term: "k3x9p2a", n: 6 }),
        start({ ...ig, camp: "ai_mila", term: "z9y8x7w", n: 2 }),
      ],
    });
    const g = (over: Partial<SessionGroup>, sessions: number): SessionGroup => ({
      bucket: "2026-10-02",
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
    const sessions = {
      ok: true as const,
      value: [
        g({ ...ig, camp: "ai_nora", term: "k3x9p2a" }, 6),
        g({ ...ig, camp: "ai_mila", term: "z9y8x7w" }, 2),
        // Instagram visits that came another way share the platform's count.
        g({ ...ig }, 2),
        g({ src: "tiktok", med: "social", camp: "ai_nora", term: "m4n5p6q" }, 1),
      ],
    };
    const v = view({ facts: busy, sessions });
    // Instagram: 20 counted, which PostHog's 10 split 6 : 2 : 2. TikTok: 3, all Nora's DM.
    expect(rowsOf(v.byInfluencer)).toEqual([
      ["Mila", 2, 5, 4, null, 2, 1, 1, 1.99],
      ["Nora", 4, 50, 15, null, 6, 3, 2, 31.98],
    ]);
    expect(
      rowsOf(v.byPlacement).map(([label, , , visitors, starts]) => [label, visitors, starts])
    ).toEqual([
      ["Mila · Instagram · Comment", 4, 2],
      ["Nora · Instagram · Bio", 12, 6],
      ["Nora · Instagram · Other link", 0, 0],
      ["Nora · TikTok · DM", 3, 0],
    ]);
    expect(v.byInfluencer.sample).toBe(true);
    expect(v.byPlacement.sample).toBe(true);
  });

  it("leaves visitors and starts blank, and says why, when they can't be read", () => {
    const v = view();
    expect(v.byInfluencer.sample).toBe(false);
    expect(v.byInfluencer.note).toContain("Visitors: PostHog was not read for this range.");
    // 25 Nov: the drafts of 1 to 7 Oct are gone, and with them the starts' tags.
    const late = view({ today: "2026-11-25", now: new Date("2026-11-25T10:00:00Z") });
    expect(late.byInfluencer.rows.map((r) => r.values[4])).toEqual([null, null]);
    expect(late.byInfluencer.note).toContain(
      "Survey starts: an unfinished start keeps its source only while its draft does (30 days)"
    );
  });

  it("says the first links' set-up clicks are in the counts", () => {
    // 11 of PostHog's first 14 influencer visits came on each link's own day, within minutes of
    // its making (12 Dec 2026): the links tried out, not followers.
    for (const t of [view().byInfluencer, view().byPlacement])
      expect(t.note).toContain(
        "Set-up clicks: each of the first four links (made 20–24 Nov 2026) was opened two to four times on the day it was made, as it was set up and tried out."
      );
  });

  it("shows the costs only once spend is recorded, never as zeros", () => {
    // None recorded: no cost columns at all, and the note says so.
    const none = view({ influencerSpend: [] });
    expect(none.byInfluencer.columns.map((c) => c.label)).not.toContain("Spend");
    expect(none.byInfluencer.note).toContain(
      "No spend is recorded for the influencers in this range, so there are no cost columns."
    );
    const spent = view({
      influencerSpend: [
        { day: "2026-10-02", influencer: "nora", eur: 60 },
        { day: "2026-10-05", influencer: "nora", eur: 40 },
        // An influencer with a fee and no traffic yet still gets a row.
        { day: "2026-10-04", influencer: "elena", eur: 30 },
      ],
    });
    expect(spent.byInfluencer.columns.map((c) => c.label).slice(-3)).toEqual([
      "Spend",
      "Cost / complete",
      "Cost / payment",
    ]);
    // Nora: €100 over 3 completes and 2 payments. Mila has none recorded: blank, not €0.
    expect(rowsOf(spent.byInfluencer)).toEqual([
      ["Elena", 0, 0, null, null, 0, 0, 0, 0, 30, null, null],
      ["Mila", 2, 5, null, null, 0, 1, 1, 1.99, null, null, null],
      ["Nora", 4, 50, null, null, 0, 3, 2, 31.98, 100, 100 / 3, 50],
    ]);
    // A fee can't be split by platform or placement: no cost columns there.
    expect(spent.byPlacement.columns).toHaveLength(8);
    // Spend that couldn't be read hides the columns and says so.
    const unread = view({ influencerSpend: null });
    expect(unread.byInfluencer.columns).toHaveLength(9);
    expect(unread.byInfluencer.note).toContain("Spend could not be read just now");
  });

  it("under a narrowing filter, leaves out the clicks and the spend: they are of all traffic", () => {
    const phone = view({
      filters: { ...filters, device: "phone" },
      influencerSpend: [{ day: "2026-10-02", influencer: "nora", eur: 100 }],
    });
    expect(phone.byInfluencer.rows.map((r) => r.values.slice(0, 2))).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(phone.byInfluencer.columns.map((c) => c.label)).not.toContain("Spend");
    expect(phone.byInfluencer.note).toContain(
      "Short-link clicks, in the range and all-time, and spend are of all an influencer's traffic, so a source, device, tier or visitor filter leaves them out."
    );
    // The links that couldn't be read: blank clicks, and why.
    const unread = view({ shortLinks: null });
    expect(unread.byInfluencer.rows.map((r) => r.values.slice(0, 2))).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(unread.byInfluencer.note).toContain("Short-link clicks could not be read just now.");
  });

  it("says there is no influencer traffic yet rather than a table of zeros", () => {
    expect(traffic({ shortLinks: [] }).influencers.empty).toBe(true);
    // Links that couldn't be read may hold clicks: never "none yet" then.
    expect(traffic({ shortLinks: null }).influencers.empty).toBe(false);
    // A link nobody has clicked yet is still no traffic.
    expect(traffic({ shortLinks: [{ ...links[0]!, clicks: 0 }] }).influencers).toMatchObject({
      empty: true,
      byInfluencer: { rows: [{ label: "Nora", values: [null, 0, null, null, 0, 0, 0, 0] }] },
    });
  });

  it("counts the range's clicks on their own days, and every click so far as all-time", () => {
    // Before, a link's running count stood for any range: 14 clicks on "Yesterday" though none
    // came that day (production, 14 Dec 2026).
    const v = view();
    expect(v.byInfluencer.rows.map((r) => [r.label, r.values[0], r.values[1]])).toEqual([
      ["Mila", 2, 5],
      ["Nora", 4, 50],
    ]);
    expect(v.byInfluencer.note).toContain(
      "Short-link clicks: the range's clicks, each on its own day, a teammate's browser's left out. All-time clicks: every click so far on the links made by the range's last day, a teammate's included."
    );
    // Recorded from 1 Oct, 18:00: 1 Oct is partly unrecorded, so the range must start on 2 Oct.
    const late = view({ influencerClicks: { ...clicks, from: "2026-10-01T16:00:00Z" } });
    expect(late.byInfluencer.rows.map((r) => [r.values[0], r.values[1]])).toEqual([
      [null, 5],
      [null, 50],
    ]);
    expect(late.byInfluencer.note).toContain(
      "Short-link clicks: each click is kept with its day from 2 Oct 2026 on, so a range starting earlier leaves them blank."
    );
    // Not read (before the change reached the database too): blank, and why; all-time stays.
    const unread = view({ influencerClicks: null });
    expect(unread.byInfluencer.rows.map((r) => [r.values[0], r.values[1]])).toEqual([
      [null, 5],
      [null, 50],
    ]);
    expect(unread.byInfluencer.note).toContain(
      "Short-link clicks by day could not be read just now."
    );
    // Every link made after the recording began: whole for any range.
    expect(
      view({ influencerClicks: { ...clicks, from: null } }).byInfluencer.rows[0]!.values[0]
    ).toBe(2);
  });

  it("is blank, with why, under a filter the records can't follow over the range", () => {
    expect(view({ filters: { ...filters, device: "tablet" } }).blocked).toMatch(
      /^Tablets are told apart from /
    );
  });
});

describe("Traffic page: counted influencer visits, Search & AI and the glossary", () => {
  const dec = parseFilters(
    { period: "custom", from: "2026-12-05", to: "2026-12-11" },
    "2026-12-12"
  );
  const decFacts = factsFixture({
    from: "2026-12-05",
    to: "2026-12-11",
    asOf: "2026-12-12",
    visits: [],
    starts: [],
    subs: [],
  });
  const v = (over: Record<string, unknown> = {}) => ({
    day: "2026-12-05",
    src: null,
    med: null,
    ref: null,
    camp: null,
    arm: "white_card",
    ...over,
  });
  const visitLog = [
    v({ src: "instagram", camp: "ai_nora" }),
    v({ src: "instagram", camp: "AI_Nora" }),
    v({ src: "tiktok", camp: "ai_mila" }),
    // Not an influencer ("like ai_*" lets _ stand for a letter), a probe, pay to start's.
    v({ src: "instagram", camp: "aixyz" }),
    v({ src: "verify", camp: "ai_nora" }),
    v({ src: "instagram", camp: "ai_nora", arm: "pay_to_start" }),
    v({ ref: "www.google.com" }),
    v({ src: "chatgpt.com" }),
  ];
  const dtraffic = (over: Partial<Parameters<typeof buildTraffic>[0]> = {}) =>
    traffic({
      facts: decFacts,
      filters: dec,
      today: "2026-12-12",
      now: new Date("2026-12-12T10:00:00Z"),
      visitLog,
      shortLinks: [],
      ...over,
    });
  const counted = (p: ReturnType<typeof dtraffic>) =>
    p.influencers.byInfluencer.rows.map((r) => [r.label, r.values[3]]);

  it("counts an influencer's visits from the visit log's campaign, complete from 5 Dec 2026", () => {
    const p = dtraffic();
    expect(p.influencers.byInfluencer.columns[4]!.label).toBe("Counted visits");
    expect(counted(p)).toEqual([
      ["Mila", 1],
      ["Nora", 2],
    ]);
    expect(p.influencers.byInfluencer.note).toContain(
      "The log keeps the campaign from 10:57 on 4 Dec 2026, so a range starting before 5 Dec 2026 leaves it blank"
    );
  });

  it("leaves them blank for a range that starts before a whole day of the campaign kept", () => {
    // 4 Dec 2026 is a part day: the log began keeping the campaign at 10:57.
    const p = dtraffic({
      filters: parseFilters(
        { period: "custom", from: "2026-12-04", to: "2026-12-11" },
        "2026-12-12"
      ),
      facts: { ...decFacts, from: "2026-12-04" },
      // Two influencers with a link each, so each has a row.
      shortLinks: ["nora", "mila"].map((influencer, i) => ({
        code: `code${i}`,
        influencer,
        platform: "instagram",
        placement: "bio",
        clicks: 1,
        created_at: "2026-11-01T10:00:00Z",
      })),
    });
    expect(counted(p)).toEqual([
      ["Mila", null],
      ["Nora", null],
    ]);
  });

  it("builds Search & AI and the glossary from what was read, and blanks both under a filter", () => {
    const p = dtraffic({
      robots: [{ day: "2026-12-05", robot: "GPTBot", path: "/", fetches: 14 }],
      glossary: {
        ok: true,
        value: {
          views: [{ day: "2026-12-05", slug: "libido", views: 2, visits: 2 }],
          days: [{ day: "2026-12-05", views: 2, visits: 2 }],
          firsts: [{ day: "2026-12-05", slug: "libido", visits: 2, started: 1 }],
        },
      },
      searchConsole: { why: "Search Console could not be read just now." },
    });
    expect(p.searchAi.visits.table!.rows.map((r) => [r.label, r.values[0]])).toEqual([
      ["google.com · Search", 1],
      ["chatgpt.com · AI", 1],
    ]);
    expect(p.searchAi.kpis).toEqual({ aiVisitsPerWeek: 1, robotFetchesPerWeek: 14 });
    expect(p.searchAi.queries.why).toBe("Search Console could not be read just now.");
    expect(p.glossary.byTerm!.rows[0]!.values).toEqual([2, 2, 2, 0.5]);
    const phone = dtraffic({ filters: { ...dec, device: "phone" } });
    expect(phone.searchAi.blocked).toMatch(/of all traffic/);
    expect(phone.glossary.blocked).toMatch(/of all traffic/);
  });

  it("builds Networks from what was read, and blanks it under a filter", () => {
    const networks = {
      first: "2026-12-05",
      visits: [
        { ...v(), asn: 132203, country: "SG" },
        { ...v(), asn: 132203, country: "SG" },
        { ...v({ day: "2026-12-06" }), asn: 9146, country: "BA" },
      ],
    };
    const p = dtraffic({ networks });
    expect(p.networks.byNetwork.table!.rows.map((r) => [r.label, r.values[0]])).toEqual([
      ["AS132203 · Tencent Cloud", 2],
      ["AS9146", 1],
    ]);
    expect(p.networks.note).toContain("Measuring since 5 Dec 2026");
    // PostHog's visits are the page's own read (here: not read), never a read of their own.
    expect(p.networks.note).toContain("PostHog was not read for this range.");
    const phone = dtraffic({ filters: { ...dec, device: "phone" }, networks });
    expect(phone.networks.blocked).toMatch(/of all traffic/);
    expect(phone.networks.byNetwork.table).toBeNull();
  });

  it("says what was not read, never an empty table, when nothing was handed in", () => {
    const p = traffic();
    expect(p.networks.byNetwork.why).toMatch(/visit log could not be read/);
    expect(p.searchAi.visits.why).toMatch(/visit log could not be read/);
    expect(p.searchAi.queries.why).toBe("Search Console was not read for this range.");
    expect(p.glossary.why).toBe("PostHog was not read for this range.");
  });
});
