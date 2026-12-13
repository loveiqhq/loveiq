import { describe, expect, it } from "vitest";

import { addDays, dayRange, shortDate } from "@features/admin/server/ap/days";
import {
  classifySource,
  deviceClass,
  parseFacts,
  visitSource,
} from "@features/admin/server/ap/facts";
import {
  activeNarrowing,
  bucketCaption,
  comparisonRange,
  DATA_START,
  filterParams,
  filterSummary,
  grainOf,
  MAX_DAYS,
  parseFilters,
  periodRange,
  trendBuckets,
} from "@features/admin/server/ap/filters";
import { delta, deltaRel, fmt, lowerFirst, tenths } from "@features/admin/server/ap/format";
import {
  ageMatched,
  ALL,
  armStartsComplete,
  draftsKeptFrom,
  peopleBlocked,
  reachedPaywall,
  sameAge,
  spend,
  spendBlocked,
  startsBlocked,
  startsComplete,
  tabletBlocked,
  totals,
  untaggedShares,
  visitorsPerSource,
  visitsBlocked,
  visitsByTag,
} from "@features/admin/server/ap/metrics";

import { factsFixture, sub } from "./ap-fixtures";

const TODAY = "2026-10-13";

describe("AP days", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-10-01", -1)).toBe("2026-09-30");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(shortDate("2026-09-21")).toBe("21 Sep");
  });

  it("writes a run of days as people say it, naming the month once when it is the same", () => {
    expect(dayRange("2026-11-22", "2026-11-24")).toBe("22 to 24 Nov");
    expect(dayRange("2026-11-30", "2026-12-02")).toBe("30 Nov to 2 Dec");
    expect(dayRange("2026-11-24", "2026-11-24")).toBe("24 Nov");
  });
});

describe("AP change as a percentage (deltaRel)", () => {
  it("writes every change green or red as drawn, grey only when it rounds to nothing", () => {
    expect(deltaRel(110, 100)).toEqual({ text: "+10.0%", tone: "good" });
    // Under 1% still coloured, as the design's chg() colours it.
    expect(deltaRel(11962, 11881)).toEqual({ text: "+0.7%", tone: "good" });
    expect(deltaRel(100.04, 100)).toEqual({ text: "±0.0%", tone: "flat" });
    expect(deltaRel(90, 100, "down")).toEqual({ text: "−10.0%", tone: "good" });
    expect(deltaRel(110, 100, "down")).toEqual({ text: "+10.0%", tone: "bad" });
    expect(deltaRel(110, 100, "either")).toEqual({ text: "+10.0%", tone: "flat" });
    // From nothing: New; nothing to nothing: no change; unknown: no change line at all.
    expect(deltaRel(5, 0)).toEqual({ text: "New", tone: "good" });
    expect(deltaRel(0, 0)).toEqual({ text: "±0%", tone: "flat" });
    expect(deltaRel(null, 100)).toBeNull();
    expect(deltaRel(100, null)).toBeNull();
  });
});

describe("AP filters", () => {
  it("ends every preset yesterday, except Today", () => {
    expect(periodRange("30d", TODAY)).toEqual({ from: "2026-09-13", to: "2026-10-12" });
    expect(periodRange("7d", TODAY)).toEqual({ from: "2026-10-06", to: "2026-10-12" });
    expect(periodRange("today", TODAY)).toEqual({ from: TODAY, to: TODAY });
  });

  it("falls back to the defaults on anything malformed", () => {
    const f = parseFilters(
      { period: "nope", source: "x", device: "watch", tier: "tier_9", compare: "?" },
      TODAY
    );
    expect(parseFilters({ device: "tablet", source: "organic_search" }, TODAY)).toMatchObject({
      device: "tablet",
      source: "organic_search",
    });
    expect(f).toMatchObject({
      period: "30d",
      from: "2026-09-13",
      to: "2026-10-12",
      source: "all",
      device: "all",
      tier: "all",
    });
    // "compare" was retired on 16 Oct 2026: an older link's is ignored, never kept.
    expect("compare" in f).toBe(false);
  });

  it("clamps a custom range to the data, to today and to its maximum length", () => {
    expect(
      parseFilters({ period: "custom", from: "2025-01-01", to: "2026-05-01" }, TODAY)
    ).toMatchObject({ from: DATA_START, to: "2026-05-01" });
    expect(
      parseFilters({ period: "custom", from: "2026-10-01", to: "2026-12-01" }, TODAY)
    ).toMatchObject({ to: TODAY });
    expect(
      parseFilters({ period: "custom", from: "2026-10-10", to: "2026-10-01" }, TODAY)
    ).toMatchObject({ from: "2026-10-01", to: "2026-10-01" });
    const long = parseFilters(
      { period: "custom", from: DATA_START, to: "2027-06-01" },
      "2027-06-01"
    );
    expect(long.to).toBe("2027-06-01");
    expect(Math.round((Date.parse(long.to) - Date.parse(long.from)) / 86_400_000) + 1).toBe(
      MAX_DAYS
    );
    // An impossible date is not a date.
    expect(
      parseFilters({ period: "custom", from: "2026-02-30", to: "2026-10-10" }, TODAY).from
    ).toBe("2026-09-13");
  });

  it("compares with the period before, whatever an older link asked for", () => {
    const f = parseFilters({}, TODAY);
    expect(comparisonRange(f)).toEqual({ from: "2026-08-14", to: "2026-09-12" });
    // Same period last year and No comparison were retired on 16 Oct 2026.
    expect(comparisonRange(parseFilters({ compare: "yoy" }, TODAY))).toEqual({
      from: "2026-08-14",
      to: "2026-09-12",
    });
    expect(comparisonRange(parseFilters({ compare: "none" }, TODAY))).not.toBeNull();
    expect(filterParams(parseFilters({ compare: "yoy" }, TODAY))).toEqual({});
  });

  it("draws days up to two weeks, weeks up to about four months, then months", () => {
    expect(grainOf("2026-10-01", "2026-10-14")).toBe("day");
    expect(grainOf("2026-10-01", "2026-10-15")).toBe("week");
    expect(grainOf("2026-06-01", "2026-10-04")).toBe("week");
    expect(grainOf("2026-06-01", "2026-10-05")).toBe("month");
  });

  it("leaves a week cut short by the range out of a trend line", () => {
    // 13 Sep (Sun) to 12 Oct (Mon): whole weeks are 14 Sep to 11 Oct.
    const b = trendBuckets("2026-09-13", "2026-10-12");
    expect(b.map((x) => x.from)).toEqual(["2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05"]);
    expect(b.every((x) => x.full)).toBe(true);
  });

  // AP-Analytics audit, 12 Dec 2026: "Weekly · 16 Nov – 30 Nov" under a line whose last week ran
  // to 6 Dec. A week is named by its Monday: the caption ends on the last week's Sunday.
  it("captions a trend line from its first day to its last, saying when part-weeks are left out", () => {
    // Last 30 days on 12 Dec 2026: 12 Nov (Thu) to 11 Dec (Fri), whole weeks 16 Nov to 6 Dec.
    expect(bucketCaption("2026-11-12", "2026-12-11")).toBe(
      "Weekly · 16 Nov – 6 Dec · partial weeks left out"
    );
    // Whole weeks only: nothing left out, so nothing said.
    expect(bucketCaption("2026-11-16", "2026-12-06")).toBe("Weekly · 16 Nov – 6 Dec");
    // Fewer than two whole weeks: every week is drawn, the range's own days named.
    expect(bucketCaption("2026-11-11", "2026-11-25")).toBe("Weekly · 11 Nov – 25 Nov");
    // Days and months keep their names; a month cut short by the range is left out, and said.
    expect(bucketCaption("2026-12-05", "2026-12-11")).toBe("Daily · 5 Dec – 11 Dec");
    expect(bucketCaption("2026-12-11", "2026-12-11")).toBe("Daily · 11 Dec");
    expect(bucketCaption("2026-03-21", "2026-12-11")).toBe(
      "Monthly · Apr – Nov · partial months left out"
    );
  });

  it("marks a range that reaches today as running, and compares it with nothing", () => {
    const f = parseFilters({ period: "custom", from: "2026-10-10", to: TODAY }, TODAY);
    expect(f.running).toBe(true);
    expect(comparisonRange(f)).toBeNull();
    expect(parseFilters({}, TODAY).running).toBe(false);
  });

  it("reads, writes and names the new/returning filter like the others", () => {
    const f = parseFilters({ visitor: "returning" }, TODAY);
    expect(f.visitor).toBe("returning");
    expect(parseFilters({ visitor: "everyone" }, TODAY).visitor).toBe("all");
    expect(filterParams(f)).toEqual({ visitor: "returning" });
    expect(filterParams(parseFilters({}, TODAY))).toEqual({});
    expect(filterSummary(f, TODAY)).toContain("Returning only");
    expect(activeNarrowing(f)).toEqual(["visitor"]);
  });

  it("says when the range is still running", () => {
    const f = parseFilters({ period: "today" }, TODAY);
    expect(filterSummary(f, TODAY)).toContain("(today so far)");
    expect(filterSummary(parseFilters({}, TODAY), TODAY)).not.toContain("today so far");
  });

  it("sums the filters up as drawn: both years, vs the previous period, no remarks", () => {
    const f = parseFilters({}, TODAY);
    expect(filterSummary(f, TODAY)).toBe(
      "13 Sep 2026 – 12 Oct 2026 · vs previous period · all assessments, sources and devices"
    );
    expect(filterSummary(parseFilters({ period: "today" }, TODAY), TODAY)).toMatch(
      /^13 Oct 2026 \(today so far\) · no comparison while today runs · /
    );
    // Not launched: the pages say so, the filter's names don't.
    expect(filterSummary({ ...f, assessment: "b" }, TODAY)).toMatch(/· Assessment B$/);
  });
});

describe("AP number format", () => {
  it("writes numbers as the design does", () => {
    expect(fmt("pct", 0.0596)).toBe("6.0%");
    expect(fmt("pct", 0.129)).toBe("12.9%");
    expect(fmt("eur", 1199)).toBe("€1,199");
    expect(fmt("eur", 29.5)).toBe("€29.50");
    expect(fmt("eur3", 0.0023)).toBe("€0.002");
    // A tenth of a cent only under a euro ("€0.058"); cents from one ("€2.39", not "€22.394").
    expect(fmt("eur3", 0.0577)).toBe("€0.058");
    expect(fmt("eur3", 2.39)).toBe("€2.39");
    expect(fmt("eur3", 22.394)).toBe("€22.39");
    expect(fmt("eur3", 0.9996)).toBe("€1.00");
    expect(fmt("eur3", 1234.5)).toBe("€1,234.50");
    expect(fmt("mmss", 400_000)).toBe("6:40");
    expect(fmt("count", -3)).toBe("−3");
    expect(fmt("count", null)).toBe("—");
  });

  it("writes every rate with exactly one decimal (Marcus, 29–30 Oct 2026)", () => {
    // Figures the pages wrote with two decimals, or none.
    expect(fmt("pct", 0.0639)).toBe("6.4%");
    expect(fmt("pct", 0.0993)).toBe("9.9%");
    expect(fmt("pct", 0.1511)).toBe("15.1%");
    expect(fmt("pct", 0.683)).toBe("68.3%");
    expect(fmt("pct", 0.53)).toBe("53.0%");
    expect(fmt("pct", 0)).toBe("0.0%");
    expect(fmt("pct", 1)).toBe("100.0%");
    // A rate can pass 100% (submissions per start on a day).
    expect(fmt("pct", 1.25)).toBe("125.0%");
    // Asked-for decimals don't apply to a rate.
    expect(fmt("pct", 0.0596, 2)).toBe("6.0%");
    expect(fmt("pct", 0.53, 0)).toBe("53.0%");
    expect(fmt("pct", 0.0002, 3)).toBe("<0.1%");
    // Tiny denominators round like any other.
    expect([0 / 1, 1 / 1, 1 / 3, 2 / 3, 1 / 7, 3 / 8].map((v) => fmt("pct", v))).toEqual([
      "0.0%",
      "100.0%",
      "33.3%",
      "66.7%",
      "14.3%",
      "37.5%",
    ]);
    // No figure: nothing to divide (0 / 0, 1 / 0) reads "—" like a missing one.
    expect([null, undefined, 0 / 0, 1 / 0].map((v) => fmt("pct", v))).toEqual(["—", "—", "—", "—"]);
    // A change of a rate keeps its sign (the AOV lift).
    expect(fmt("pct", -0.0234)).toBe("−2.3%");
    expect(fmt("pct", -0.0004)).toBe("−<0.1%");
  });

  it("rounds a rate half up on its decimal figure, never to a false 0.0% or 100.0%", () => {
    // 68.35% is 68.4%: toFixed would round its binary 68.3499… down.
    expect(fmt("pct", 0.6835)).toBe("68.4%");
    expect(fmt("pct", 23 / 80)).toBe("28.8%");
    expect(fmt("pct", 0.0015)).toBe("0.2%");
    expect(fmt("pct", 0.1245)).toBe("12.5%");
    // 201 of 400 is 50.25%: its binary × 1000 is 502.4999…, still 50.3%.
    expect(fmt("pct", 201 / 400)).toBe("50.3%");
    expect([0.6835, 0.0005, 0.00049, 0.9995, 0].map(tenths)).toEqual([684, 1, 0, 1000, 0]);
    // 0.05% is a tenth; under it, a rate above nothing reads "<0.1%", never "0.0%".
    expect(fmt("pct", 0.0005)).toBe("0.1%");
    expect(fmt("pct", 0.00049)).toBe("<0.1%");
    expect(fmt("pct", 1 / 3000)).toBe("<0.1%");
    // 99.95% and up, but short of everyone, is ">99.9%", never "100.0%".
    expect(fmt("pct", 0.99949)).toBe("99.9%");
    expect(fmt("pct", 0.9995)).toBe(">99.9%");
    expect(fmt("pct", 2999 / 3000)).toBe(">99.9%");
    // Float noise is no rate: a sum of shares that is everyone stays 100.0%, nothing stays 0.0%.
    expect(fmt("pct", 0.9999999999999999)).toBe("100.0%");
    expect(fmt("pct", 0.1 + 0.2 - 0.3)).toBe("0.0%");
  });

  it("writes a change in points with one decimal, as the rates", () => {
    expect(delta("pct", 0.96, 0.981)?.text).toBe("−2.1 pt");
    expect(delta("pct", 0.394, 0.372)?.text).toBe("+2.2 pt");
    expect(delta("pct", 0.33, 0.3)?.text).toBe("+3.0 pt");
    expect(delta("pct", 0.002, 0.0096)?.text).toBe("−0.8 pt");
    expect(delta("pct", 0.0596, 0.055)?.text).toBe("+0.5 pt");
    expect(delta("pct", 0.10996, 0.1)?.text).toBe("+1.0 pt");
    expect(delta("pct", 0.25, 0.1)?.text).toBe("+15.0 pt");
    // A change that rounds to nothing reads as none, in grey.
    expect(delta("pct", 0.1003, 0.1)).toEqual({ text: "±0.0 pt", tone: "flat" });
    expect(delta("pct", 0.1, 0.1)).toEqual({ text: "±0.0 pt", tone: "flat" });
  });

  it("gives rates in points and calls a change under 1% flat", () => {
    expect(delta("pct", 0.07, 0.05)).toEqual({ text: "+2.0 pt", tone: "good" });
    expect(delta("count", 1005, 1000)?.tone).toBe("flat");
    expect(delta("eur", 90, 100, "down")).toEqual({ text: "−10.0%", tone: "good" });
    expect(delta("count", 5, 0)).toEqual({ text: "+5", tone: "good" });
    // Prices change in euros: cents on small sums, whole euros from €100.
    expect(delta("eur", 29, 32.25, "up", "abs")?.text).toBe("−€3.25");
    expect(delta("eur", 1169.39, 301.96, "down", "abs")).toEqual({ text: "+€867", tone: "bad" });
    expect(fmt("mmss", 5300)).toBe("5 s");
    expect(fmt("mmss", 400)).toBe("<1 s");
    expect(fmt("mmss", 41_000)).toBe("41 s");
    expect(fmt("mmss", 9_960)).toBe("10 s");
    expect(fmt("mmss", 59_600)).toBe("1:00");
    expect(fmt("mmss", 0)).toBe("0 s");
    // A check whose change is neither good nor bad (the report open rate) reads grey.
    expect(delta("pct", 0.94, 0.96, "either")).toEqual({ text: "−2.0 pt", tone: "flat" });
    expect(delta("count", 1, 4, "up", "abs")).toEqual({ text: "−3", tone: "bad" });
    // Small sums of money: cents once the change is ten cents or more, a third decimal below.
    expect(delta("eur3", 0.058, 0.309)?.text).toBe("−€0.25");
    expect(delta("eur3", 0.002, 0.011)?.text).toBe("−€0.009");
    expect(delta("eur3", 0.309, 0.209)?.text).toBe("+€0.10");
    // Both sums written in cents: so is the change, as fmt writes them.
    expect(delta("eur3", 2.39, 2.36)?.text).toBe("+€0.03");
    expect(delta("eur3", 0.95, 1.02)?.text).toBe("−€0.070");
    expect(delta("eur3", 1250, 10)?.text).toBe("+€1,240.00");
  });
});

describe("AP blanks that say why", () => {
  const ad = (from: string | null, to: string | null) => ({
    byDay: new Map([["2026-06-01", 40]]),
    from,
    to,
  });

  it("ad spend with no figure for the range is unknown, never €0, and says why", () => {
    // Recorded from 28 May: April has none.
    expect(spend(ad("2026-05-28", "2026-10-12"), ALL, "2026-04-01", "2026-04-30")).toMatchObject({
      eur: null,
      why: "No ad spend recorded for these days.",
    });
    // No window at all: the read failed (adCostByDay swallows its errors).
    expect(spend(ad(null, null), ALL, "2026-06-01", "2026-06-07")).toMatchObject({
      eur: null,
      why: "Ad spend could not be read just now.",
    });
    // A filter that can't split it says so; a figure says nothing.
    expect(
      spend(ad("2026-05-28", "2026-10-12"), { ...ALL, device: "phone" }, "2026-06-01", "2026-06-07")
        .why
    ).toBe(
      "Ad spend isn't split by device in these figures: Google's own split is on Traffic, under Performance › Device, with no device filter on."
    );
    expect(spend(ad("2026-05-28", "2026-10-12"), ALL, "2026-06-01", "2026-06-07")).toMatchObject({
      eur: 40,
      why: null,
    });
    // Under the Funnel filter's Free survey the whole account's spend (pay to start's campaigns
    // too) would be the free survey's: blank, saying why.
    expect(
      spend(ad("2026-05-28", "2026-10-12"), { ...ALL, funnel: "free" }, "2026-06-01", "2026-06-07")
    ).toMatchObject({
      eur: null,
      why: "Ad spend here is the whole Google Ads account's, pay to start's campaigns too (pay to start ran 22 Oct to 27 Nov 2026): pick All funnels.",
    });
  });

  it("the tablet filter blanks every figure about people before tablets were told apart", () => {
    const reason = "Tablets are told apart from 17 Oct 2026: pick a range from that day on.";
    expect(tabletBlocked({ device: "tablet" }, "2026-10-16")).toBe(reason);
    expect(tabletBlocked({ device: "tablet" }, "2026-10-17")).toBeNull();
    expect(tabletBlocked({ device: "phone" }, "2026-10-01")).toBeNull();
    // Starts follow the same rule, even before the steps recorded any device.
    expect(startsBlocked({ ...ALL, device: "tablet" }, "2026-10-01", TODAY)).toBe(reason);
    // The steps' device went live mid-afternoon on 12 Oct: the 12th is not whole.
    expect(startsBlocked({ ...ALL, device: "phone" }, "2026-10-12", TODAY)).toBe(
      "Survey starts record the device from 13 Oct 2026."
    );
    expect(startsBlocked({ ...ALL, device: "phone" }, "2026-10-13", "2026-10-20")).toBeNull();
  });

  it("blanks people under a filter their records can't follow over the range", () => {
    // Sources are recorded from 19 Jul 2026: an earlier finisher's untagged source is unknown.
    expect(
      peopleBlocked({ device: "all", source: "google_ads", visitor: "all" }, "2026-07-18")
    ).toMatch(/^Sources are recorded from 19 Jul 2026/);
    expect(
      peopleBlocked({ device: "all", source: "google_ads", visitor: "all" }, "2026-07-19")
    ).toBeNull();
    // New or returning needs the finisher's PostHog visit, kept from 28 Aug 2026.
    expect(peopleBlocked({ device: "all", source: "all", visitor: "new" }, "2026-08-27")).toMatch(
      /^New and returning are told apart from 28 Aug 2026/
    );
    expect(
      peopleBlocked({ device: "all", source: "all", visitor: "new" }, "2026-08-28")
    ).toBeNull();
    expect(peopleBlocked({ device: "tablet", source: "all", visitor: "all" }, "2026-10-16")).toBe(
      tabletBlocked({ device: "tablet" }, "2026-10-16")
    );
  });

  it("counts visits only where the visit log holds every visitor", () => {
    // From 23 May the log counted only those who accepted cookies; whole from 15 Jun.
    expect(visitsBlocked(ALL, "2026-06-14")).toMatch(
      /^The visit log counts every visitor from 15 Jun 2026/
    );
    expect(visitsBlocked(ALL, "2026-06-15")).toBeNull();
    // Google Ads tags every click from 19 Jul: its visits are counted from then, no other source's.
    expect(visitsBlocked({ ...ALL, source: "google_ads" }, "2026-07-18")).toMatch(/19 Jul 2026/);
    expect(visitsBlocked({ ...ALL, source: "google_ads" }, "2026-07-19")).toBeNull();
    expect(visitsBlocked({ ...ALL, source: "direct" }, "2026-10-01")).toMatch(
      /only for Google Ads/
    );
    expect(
      totals(factsFixture({ from: "2026-06-10" }), ALL, "2026-06-10", "2026-06-14").visits
    ).toBeNull();
  });

  it("puts a reader at the paywall once they saw it, clicked it, checked out or paid", () => {
    const none = { paywallAt: null, clickedAt: null, checkoutAt: null, paidAt: null };
    expect(reachedPaywall(none)).toBe(false);
    // Before the seen stamp (6 Sep 2026) a buyer still got there.
    expect(reachedPaywall({ ...none, paidAt: "2026-08-01T10:00:00Z" })).toBe(true);
    expect(reachedPaywall({ ...none, checkoutAt: "2026-08-01T10:00:00Z" })).toBe(true);
  });
});

describe("AP visitors per source", () => {
  const tags = (
    src: string | null,
    med: string | null,
    sessions: number,
    more: { ads?: boolean; fb?: boolean; ref?: string } = {}
  ) => ({ src, med, ads: false, fb: false, ref: null, sessions, ...more });

  it("splits the untagged visits PostHog saw by our own source rules, tagged ones left out", () => {
    const split = untaggedShares([
      // Tagged: the visit log counts these itself.
      tags("google", "cpc", 30, { ads: true }),
      tags("ig", "paid", 5),
      tags("prod-verification", null, 900),
      // A Google Ads click id without a tag: PostHog sees nearly all of these, so scaling
      // them up with the rest would invent Google Ads visits. Left out.
      tags(null, null, 5, { ads: true }),
      // Untagged: told apart by the referrer and the click ids.
      tags(null, null, 10, { ref: "www.google.com" }),
      tags(null, null, 40),
      tags(null, null, 10, { fb: true }),
    ]);
    expect(Object.fromEntries(split!.shares)).toEqual({
      organic_search: 1 / 6,
      direct: 4 / 6,
      social: 1 / 6,
    });
    expect(split!.seen).toBe(60);
    expect(untaggedShares([])).toBeNull();
    expect(untaggedShares([tags("google", "cpc", 3, { ads: true })])).toBeNull();
    expect(untaggedShares([tags(null, null, 3, { ads: true })])).toBeNull();
  });

  it("counts the visit log's tagged visits and splits its untagged ones", () => {
    const facts = factsFixture({
      visits: [
        { day: "2026-10-01", arm: "white_card", src: "google", n: 30 },
        { day: "2026-10-01", arm: "white_card", src: "chatgpt.com", n: 2 },
        { day: "2026-10-01", arm: "white_card", src: null, n: 60 },
        { day: "2026-10-02", arm: "white_card", src: "prod-verification", n: 9 },
        { day: "2026-10-09", arm: "white_card", src: "google", n: 99 },
      ],
    });
    const v = visitsByTag(facts, "2026-10-01", "2026-10-07");
    // "google" in the visit log is Google Ads' tracking template; our probes are left out.
    expect(Object.fromEntries(v.tagged)).toEqual({ google_ads: 30, ai: 2 });
    expect(v.untagged).toBe(60);
    const per = visitorsPerSource(v, {
      shares: new Map([
        ["direct", 0.75],
        ["organic_search", 0.25],
      ]),
      seen: 20,
    });
    expect(Object.fromEntries(per)).toEqual({
      google_ads: 30,
      ai: 2,
      direct: 45,
      organic_search: 15,
    });
    // Under the Google Ads filter, its visits are the visit log's own count.
    expect(totals(facts, { ...ALL, source: "google_ads" }).visits).toBe(30);
  });
});

describe("AP starts completeness", () => {
  it("keeps drafts for 30 days counted from today's sweep", () => {
    // The sweep took only the night-time drafts of 13 Sep: Last 30 days counts as kept.
    expect(draftsKeptFrom(TODAY)).toBe("2026-09-13");
    expect(startsComplete("2026-09-12", TODAY)).toBe(false);
    expect(startsComplete("2026-09-13", TODAY)).toBe(true);
    // Split by source, a start needs its draft whatever the date.
    expect(startsComplete("2026-09-20", "2026-11-01", { source: "google_ads" })).toBe(false);
    expect(startsComplete("2026-09-20", "2026-11-01")).toBe(true);
    // From 18 Sep the survey steps hold everyone, whatever the drafts.
    expect(startsComplete("2026-09-18", "2027-01-01")).toBe(true);
  });

  it("splits starts by landing arm only from 20 Sep 2026, and only while the drafts are kept", () => {
    expect(armStartsComplete("2026-09-19", TODAY)).toBe(false);
    expect(armStartsComplete("2026-09-20", TODAY)).toBe(true);
    expect(armStartsComplete("2026-10-01", "2026-11-05")).toBe(false);
    expect(armStartsComplete("2026-10-06", "2026-11-05")).toBe(true);
  });
});

describe("AP source classes", () => {
  const t = (src: string | null, med: string | null = null, ads = false) => ({ src, med, ads });
  it("reads an untagged finisher from before sources were recorded as unknown, never Direct", () => {
    expect(classifySource({ src: null, med: null, ads: false, srcKnown: false })).toBe("unknown");
    expect(classifySource({ src: null, med: null, ads: false, srcKnown: true })).toBe("direct");
    // A reader without the flag keeps its old reading.
    expect(classifySource({ src: null, med: null, ads: false })).toBe("direct");
    expect(classifySource({ src: "copilot.com", med: null, ads: false })).toBe("ai");
  });

  it("reads a click id or google/cpc as Google Ads, and our probes as tests", () => {
    expect(classifySource(t(null, null, true))).toBe("google_ads");
    expect(classifySource(t("google", "cpc"))).toBe("google_ads");
    expect(classifySource(t("google", "organic"))).toBe("organic_search");
    expect(classifySource(t("chatgpt.com"))).toBe("ai");
    expect(classifySource(t("email"))).toBe("email");
    expect(classifySource(t("x", "nurture"))).toBe("email");
    expect(classifySource(t("ig"))).toBe("social");
    expect(classifySource(t("prod-verification"))).toBe("test");
    expect(classifySource(t("anything", "probe"))).toBe("test");
    expect(classifySource(t(null))).toBe("direct");
    expect(classifySource(t("google"), false)).toBe("unknown");
    expect(deviceClass("iOS")).toBe("phone");
    expect(deviceClass("Desktop")).toBe("computer");
    expect(deviceClass("Tablet")).toBe("tablet");
    expect(deviceClass(null)).toBeNull();
  });

  it("reads Meta Ads only when tagged paid, and organic search by tag or by referrer", () => {
    const t = (
      src: string | null,
      med: string | null = null,
      more: { ref?: string; fb?: boolean; ads?: boolean } = {}
    ) => ({ src, med, ads: false, ...more });
    expect(classifySource(t("facebook", "paid"))).toBe("meta_ads");
    expect(classifySource(t("ig", "paid_social"))).toBe("meta_ads");
    expect(classifySource(t("an", "cpm"))).toBe("meta_ads");
    // Meta adds its click id to ordinary link clicks too: alone it is Social.
    expect(classifySource(t("facebook", null, { fb: true }))).toBe("social");
    expect(classifySource(t(null, null, { fb: true }))).toBe("social");
    expect(classifySource(t(null, null, { fb: true, ref: "l.facebook.com" }))).toBe("social");
    expect(classifySource(t("bing", "organic"))).toBe("organic_search");
    for (const ref of [
      "www.google.com",
      "www.google.de",
      "www.google.co.uk",
      "google.com.br",
      "com.google.android.googlequicksearchbox",
      "www.bing.com",
      "duckduckgo.com",
      "de.search.yahoo.com",
      "www.ecosia.org",
      "yandex.ru",
      "search.brave.com",
      "www.qwant.com",
      "noai.duckduckgo.com",
    ]) {
      expect(classifySource(t(null, null, { ref })), ref).toBe("organic_search");
    }
    // An untagged visit's other referrers, as PostHog saw them in the 90 days to 21 Oct 2026.
    const byRef: Record<string, string> = {
      "chatgpt.com": "ai",
      "www.perplexity.ai": "ai",
      "com.google.android.gm": "email",
      "mail.google.com": "email",
      "mail.yahoo.co.jp": "email",
      "outlook.live.com": "email",
      "email.ionos.com": "email",
      "www.ui-deref.de": "email",
      "security-de.m.mimecastprotect.com": "email",
      "m.facebook.com": "social",
      "instagram.com": "social",
      "web.telegram.org": "social",
      "www.youtube.com": "social",
      "com.facebook.katana": "social",
      "t.co": "social",
      "appliedpsychometrics.org": "referral",
    };
    for (const [ref, source] of Object.entries(byRef)) {
      expect(classifySource(t(null, null, { ref })), ref).toBe(source);
    }
    // The AI assistants GEO phase 1 added (4 Dec 2026), as their pages link out: AI, not Referral.
    for (const ref of [
      "chat.deepseek.com",
      "www.deepseek.com",
      "grok.com",
      "www.meta.ai",
      "chat.mistral.ai",
    ]) {
      expect(classifySource(t(null, null, { ref })), ref).toBe("ai");
    }
    // A look-alike host is still another site.
    expect(classifySource(t(null, null, { ref: "notgrok.com" }))).toBe("referral");
    expect(classifySource(t(null, null, { ref: "meta.ai.example.com" }))).toBe("referral");
    // No referrer is Direct; a tagged visit or a Meta click keeps its tags' source.
    expect(classifySource(t(null, null))).toBe("direct");
    expect(classifySource(t("partner", null, { ref: "chatgpt.com" }))).toBe("referral");
    expect(classifySource(t(null, null, { fb: true, ref: "com.google.android.gm" }))).toBe(
      "social"
    );
    expect(classifySource(t("newsletter", "email", { ref: "www.google.com" }))).toBe("email");
    expect(classifySource(t("google", "cpc", { ref: "www.google.com" }))).toBe("google_ads");
    expect(classifySource(t("google", "organic", { fb: true }))).toBe("social");
    // Our own probes are never counted, whatever click id they carry.
    expect(classifySource(t("anything", "probe", { ads: true }))).toBe("test");
  });
});

describe("AP totals", () => {
  it("leaves pay to start's buyers out under Free survey, and keeps them under All funnels", () => {
    const base = factsFixture();
    const f = factsFixture({
      subs: [
        ...base.subs,
        sub({
          id: 50,
          day: "2026-10-03",
          pts: true,
          paidAt: "2026-10-03T09:00:00Z",
          sales: 1,
          revenue: 29.99,
        }),
      ],
      money: [
        ...base.money,
        { ...base.money[0]!, sid: 50, day: "2026-10-03", amount: 29.99, pts: true },
      ],
      starts: [...base.starts, { ...base.starts[0]!, n: 1, pts: true }],
    });
    const all = totals(f, ALL);
    const free = totals(f, { ...ALL, funnel: "free" });
    expect(all.subs - free.subs).toBe(1);
    expect(all.paidCohort - free.paidCohort).toBe(1);
    expect(all.revenue - free.revenue).toBeCloseTo(29.99);
    expect(all.sales - free.sales).toBe(1);
    expect(all.starts! - free.starts!).toBe(1);
    // Their visits were never these pages' (pay to start's own page counts them).
    expect(free.visits).toBe(all.visits);
  });

  it("counts visits, starts, finishers and money, and never our probes", () => {
    const t = totals(factsFixture(), ALL);
    expect(t.visits).toBe(220);
    expect(t.starts).toBe(14);
    expect(t.subs).toBe(2);
    expect(t.paidCohort).toBe(1);
    expect(t.revenue).toBe(6.99);
    expect(t.sales).toBe(1);
    expect(t.gifts).toBe(1);
  });

  it("blanks what a filter cannot split rather than ignoring the filter", () => {
    // The visit log can't tell Direct from the other untagged sources.
    expect(totals(factsFixture(), { ...ALL, source: "direct" }).visits).toBeNull();
    const t = totals(factsFixture(), { ...ALL, source: "google_ads" });
    // Google Ads' own visits are counted: none in the fixture's visit log.
    expect(t.visits).toBe(0);
    // The unknown start (no tracker) never matches a source.
    expect(t.starts).toBe(10);
    expect(totals(factsFixture(), { ...ALL, tier: "tier_1" }).starts).toBeNull();
    expect(totals(factsFixture(), { ...ALL, assessment: "b" }).subs).toBe(0);
  });

  it("splits finishers and payments by new or returning, and blanks what has no visit history", () => {
    const facts = factsFixture();
    const [first, second] = facts.subs;
    first!.visitorNew = true;
    second!.visitorNew = false;
    for (const m of facts.money) m.visitorNew = m.sid === first!.id;
    const n = totals(facts, { ...ALL, visitor: "new" });
    const r = totals(facts, { ...ALL, visitor: "returning" });
    expect(n.subs + r.subs).toBe(totals(facts, ALL).subs);
    expect(n.subs).toBe(1);
    expect(n.visits).toBeNull();
    expect(n.starts).toBeNull();
    expect(visitsBlocked({ ...ALL, visitor: "new" }, "2026-10-01")).toMatch(/new and returning/);
    expect(spendBlocked({ ...ALL, visitor: "returning" })).toMatch(/new and returning/);
    // Not marked (PostHog never saw the visit): in neither group.
    second!.visitorNew = null;
    expect(totals(facts, { ...ALL, visitor: "returning" }).subs).toBe(0);
  });

  it("blanks starts split by source once the drafts that carried the source are gone", () => {
    // 1 to 7 Oct, read on 20 Nov: drafts are kept from 21 Oct only.
    const late = factsFixture({ asOf: "2026-11-20" });
    expect(totals(late, { ...ALL, source: "google_ads" }).starts).toBeNull();
    // All sources together: the survey steps hold every start from 18 Sep.
    expect(totals(late, ALL).starts).toBe(14);
    expect(totals(factsFixture(), { ...ALL, source: "google_ads" }).starts).toBe(10);
  });

  it("splits by tablet only from the tracking day, and by the referrer the tracker kept", () => {
    // 13 to 14 Oct: steps carry the device, but tablets are not told apart until the 17th.
    const oct13 = factsFixture({ from: "2026-10-13", to: "2026-10-14" });
    expect(totals(oct13, { ...ALL, device: "tablet" }).starts).toBeNull();
    expect(totals(oct13, { ...ALL, device: "phone" }).starts).not.toBeNull();
    const later = factsFixture({
      from: "2026-10-17",
      to: "2026-10-18",
      starts: [
        {
          day: "2026-10-17",
          known: true,
          src: null,
          med: null,
          ads: false,
          ref: "www.google.com",
          arm: null,
          device: "Tablet",
          finished: true,
          n: 2,
        },
      ],
      subs: [sub({ day: "2026-10-17", src: null, med: null, ads: false, ref: "www.google.com" })],
      money: [],
      checkouts: [],
    });
    expect(totals(later, { ...ALL, device: "tablet" })).toMatchObject({ starts: 2, subs: 0 });
    expect(totals(later, { ...ALL, device: "phone" })).toMatchObject({ starts: 0, subs: 1 });
    expect(totals(later, { ...ALL, source: "organic_search" })).toMatchObject({
      starts: 2,
      subs: 1,
    });
    const raw = {
      visits: [],
      starts: [{ day: "2026-10-17", known: true, ref: "www.bing.com", fb: true, n: 1 }],
      subs: [],
      money: [],
      checkouts: [],
      intro: [],
      invites: [],
      quotes: [],
    };
    expect(parseFacts(raw, "2026-10-17", "2026-10-17").starts[0]).toMatchObject({
      ref: "www.bing.com",
      fb: true,
    });
  });

  it("gives a finisher with no price quote the tier of their survey country", () => {
    const raw = {
      visits: [],
      starts: [],
      subs: [
        {
          id: 1,
          day: "2026-12-01",
          at: "2026-12-01T10:00:00Z",
          tier: null,
          country: "United States",
        },
        {
          id: 2,
          day: "2026-12-01",
          at: "2026-12-01T10:00:00Z",
          tier: "tier_3",
          country: "United States",
        },
        { id: 3, day: "2026-12-01", at: "2026-12-01T10:00:00Z", tier: null, country: null },
      ],
      money: [],
      checkouts: [],
      intro: [],
      invites: [],
      quotes: [],
    };
    const subs = parseFacts(raw, "2026-12-01", "2026-12-01").subs;
    // The quote's tier wins; without a quote, the country's; without either, none.
    expect(subs.map((s) => s.tier)).toEqual(["tier_1", "tier_3", null]);
  });

  it("leaves Google's ad crawler's opens out: a paywall seen with no visit since 18 Sep 2026", () => {
    const base = { day: "2026-10-04", at: "2026-10-04T09:00:00Z", country: null, tier: null };
    const raw = {
      visits: [],
      starts: [],
      subs: [
        // Only AdsBot-Google came: no visit of a reader's, the paywall marked seen by its visit.
        {
          ...base,
          id: 1,
          visits: 0,
          openedAt: "2026-10-04T10:00:00Z",
          paywallAt: "2026-10-04T10:00:00Z",
        },
        // A reader's own sign keeps it, visit recorded or not.
        {
          ...base,
          id: 2,
          visits: 0,
          openedAt: "2026-10-04T10:00:00Z",
          paywallAt: "2026-10-04T10:00:00Z",
          paidAt: "2026-10-04T10:01:00Z",
        },
        // Before 18 Sep 2026 a visit was recorded only with cookie consent: the sign still counts.
        {
          ...base,
          id: 3,
          day: "2026-09-11",
          visits: 0,
          openedAt: "2026-09-11T10:05:00Z",
          paywallAt: "2026-09-11T10:05:00Z",
        },
      ],
      money: [],
      checkouts: [],
      intro: [],
      invites: [],
      quotes: [],
    };
    const subs = parseFacts(raw, "2026-09-01", "2026-10-31").subs;
    expect(subs.map((s) => [s.openedAt !== null, s.paywallAt !== null])).toEqual([
      [false, false],
      [true, true],
      [true, true],
    ]);
  });

  it("counts our own emails' links in the visit log as Email", () => {
    expect(visitSource("loveiq_email")).toBe("email");
    expect(visitSource("google")).toBe("google_ads");
  });

  it("reads the facts as PostgREST and a SQL client both return them", () => {
    const raw = {
      visits: [{ day: "2026-10-01", arm: "white", src: null, n: "3" }],
      starts: [],
      subs: [],
      money: [],
      checkouts: [],
      intro: [],
      invites: [],
      quotes: [],
    };
    expect(parseFacts(raw, "2026-10-01", "2026-10-01").visits[0]?.n).toBe(3);
    expect(parseFacts(raw, "2026-10-01", "2026-10-01", "2026-10-13").asOf).toBe("2026-10-13");
    expect(parseFacts([{ ap_facts: raw }], "2026-10-01", "2026-10-01").visits[0]?.n).toBe(3);
  });

  it("leaves the pay-to-start pages' visits out: their visitors can't start the free survey", () => {
    const raw = {
      visits: [
        { day: "2026-10-23", arm: "white_card", src: null, n: 40 },
        { day: "2026-10-23", arm: "pay_to_start", src: "google", n: 25 },
      ],
      starts: [],
      subs: [],
      money: [],
      checkouts: [],
      intro: [],
      invites: [],
      quotes: [],
    };
    const facts = parseFacts(raw, "2026-10-23", "2026-10-23");
    expect(facts.visits.map((v) => [v.arm, v.n])).toEqual([["white_card", 40]]);
  });

  it("reads a Full purchase from its flag, or from the first plan where the function has none", () => {
    const subs = (rows: Array<Record<string, unknown>>) =>
      parseFacts(
        {
          visits: [],
          starts: [],
          subs: rows,
          money: [],
          checkouts: [],
          intro: [],
          invites: [],
          quotes: [],
        },
        "2026-10-01",
        "2026-10-01"
      ).subs.map((s) => s.full);
    const at = { day: "2026-10-01", at: "2026-10-01T10:00:00Z" };
    expect(
      subs([
        { id: 1, ...at, plan: "essentials", full: true }, // upgraded to Full later
        { id: 2, ...at, plan: "essentials", full: false },
        { id: 3, ...at, plan: "all_reports" }, // an older ap_facts: the first plan decides
        { id: 4, ...at, plan: "essentials" },
        { id: 5, ...at, plan: null },
      ])
    ).toEqual([true, false, true, false, false]);
  });

  it("reads each intro step's times and skips, and none from a function without them", () => {
    const raw = {
      visits: [],
      starts: [],
      subs: [],
      money: [],
      checkouts: [],
      intro: [
        {
          day: "2026-10-01",
          step: "intro_slide_1",
          n: "3",
          ms: [4100, "5200"],
          skipped: "1",
          wentOn: "2",
          left: 1,
        },
        { day: "2026-10-01", step: "intro_consent", n: "4", direct: "3" },
        { day: "2026-10-01", step: "intro_slide_2", n: 2 },
      ],
      invites: [],
      quotes: [],
    };
    expect(parseFacts(raw, "2026-10-01", "2026-10-01").intro).toEqual([
      {
        day: "2026-10-01",
        step: "intro_slide_1",
        n: 3,
        ms: [4100, 5200],
        skipped: 1,
        wentOn: 2,
        left: 1,
        direct: 0,
      },
      // Consent viewers who came straight in, without the intro that day.
      {
        day: "2026-10-01",
        step: "intro_consent",
        n: 4,
        ms: [],
        skipped: 0,
        wentOn: null,
        left: null,
        direct: 3,
      },
      // Without them: unknown, never a zero continue or exit.
      {
        day: "2026-10-01",
        step: "intro_slide_2",
        n: 2,
        ms: [],
        skipped: 0,
        wentOn: null,
        left: null,
        direct: 0,
      },
    ]);
  });
});

describe("AP same-age comparisons", () => {
  it("reads an earlier period only up to the age the current one has", () => {
    // This week began 7 days after the last: the last is read up to 7 days before now.
    expect(
      sameAge({ from: "2026-10-08" }, { from: "2026-10-01" }, new Date("2026-10-13T10:00:00Z"))
    ).toEqual(new Date("2026-10-06T10:00:00Z"));

    const prev = factsFixture({
      subs: [
        sub({
          openedAt: "2026-10-01T10:05:00Z",
          returnedAt: "2026-10-09T08:00:00Z",
          visits: 3,
          paidAt: "2026-10-08T00:00:00Z",
          sales: 1,
          revenue: 6.99,
          shared: true,
          sharedAt: "2026-10-03T00:00:00Z",
          votes: 2,
          votedAt: "2026-10-07T00:00:00Z",
          invited: true,
          invitedAt: "2026-10-02T00:00:00Z",
        }),
      ],
    });
    const aged = ageMatched(prev, new Date("2026-10-06T10:00:00Z")).subs[0];
    expect(aged).toMatchObject({
      openedAt: "2026-10-01T10:05:00Z",
      returnedAt: null,
      visits: 1,
      paidAt: null,
      sales: 0,
      revenue: 0,
      shared: true,
      votes: 0,
      votedAt: null,
      invited: true,
    });
    const t = totals({ ...prev, subs: [aged!] }, ALL);
    expect(t).toMatchObject({ paidCohort: 0, sharers: 1, raters: 0, inviters: 1 });
  });

  it("cuts a reader's purchases at the same age: a later upgrade is left out", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    const buyer = sub({
      paidAt: "2026-10-02T10:00:00Z",
      sales: 2,
      revenue: 29.98,
      plan: "essentials",
      full: true,
      fullSales: 1,
      fullRevenue: 24.99,
      pays: [
        [at("2026-10-02T10:00:00Z"), 4.99, "essentials"],
        [at("2026-10-08T10:00:00Z"), 24.99, "full_report"],
      ],
    });
    const prev = factsFixture({ subs: [buyer] });
    // On 5 Oct they had bought Essentials only.
    expect(ageMatched(prev, new Date("2026-10-05T00:00:00Z")).subs[0]).toMatchObject({
      paidAt: "2026-10-02T10:00:00Z",
      sales: 1,
      revenue: 4.99,
      full: false,
      fullSales: 0,
      fullRevenue: 0,
    });
    // Before any purchase: none.
    expect(ageMatched(prev, new Date("2026-10-01T00:00:00Z")).subs[0]).toMatchObject({
      paidAt: null,
      sales: 0,
      revenue: 0,
      full: false,
    });
  });

  it("cuts a reader's sessions at the same age: visits, reading time and closed sessions", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    const reader = sub({
      openedAt: "2026-10-01T10:00:00Z",
      returnedAt: "2026-10-03T09:00:00Z",
      visits: 3,
      readMs: 300_000 + 120_000 + 60_000,
      closed: 3,
      sessions: [
        [at("2026-10-01T10:00:00Z"), 300_000, 1, 1],
        // A reload a minute later: no new visit, no recorded end.
        [at("2026-10-01T10:06:00Z"), 0, 0, 0],
        [at("2026-10-03T09:00:00Z"), 120_000, 1, 1],
        [at("2026-10-09T18:00:00Z"), 60_000, 1, 1],
      ],
    });
    const prev = factsFixture({ subs: [reader] });
    // At 5 Oct they had read twice: the visit on the 9th had not happened.
    expect(ageMatched(prev, new Date("2026-10-05T00:00:00Z")).subs[0]).toMatchObject({
      visits: 2,
      readMs: 420_000,
      closed: 2,
      returnedAt: "2026-10-03T09:00:00Z",
    });
    // Before their first return: one visit, its five minutes.
    expect(ageMatched(prev, new Date("2026-10-02T00:00:00Z")).subs[0]).toMatchObject({
      visits: 1,
      readMs: 300_000,
      closed: 1,
      returnedAt: null,
    });
    // Without their sessions, reading stays as it was (an older reader of the facts).
    const old = factsFixture({ subs: [{ ...reader, sessions: null }] });
    expect(ageMatched(old, new Date("2026-10-02T00:00:00Z")).subs[0]).toMatchObject({
      visits: 1,
      readMs: 480_000,
    });
  });
});

describe("a reason carried on after other words", () => {
  it("lowers its first letter, but never a name's or an acronym's", () => {
    expect(lowerFirst("Ad spend isn't split by device.")).toBe("ad spend isn't split by device.");
    expect(lowerFirst("A finisher's tier…")).toBe("a finisher's tier…");
    expect(lowerFirst("AI assistants have no ad spend.")).toBe("AI assistants have no ad spend.");
    expect(lowerFirst("Google Ads visits are told apart…")).toBe(
      "Google Ads visits are told apart…"
    );
    expect(lowerFirst("Meta's ad spend isn't read.")).toBe("Meta's ad spend isn't read.");
  });

  it("writes no minus on a figure that reads as zero", () => {
    expect(fmt("eur", -0.001, 0)).toBe("€0");
    expect(fmt("eur3", -0.0001)).toBe("€0.000");
    expect(fmt("eur", -2.5, 2)).toBe("−€2.50");
  });
});
