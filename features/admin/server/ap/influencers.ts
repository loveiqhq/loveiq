/**
 * AP-Analytics · Traffic: the AI influencer pilot (Seedlane's personas, from 30 Oct 2026). Its
 * table is the pilot's KPI view: per influencer, and per influencer, platform and placement, the
 * short links' clicks, the visitors, survey starts, completes, payments and revenue, and the
 * costs once a spend is recorded.
 *
 * An influencer's traffic carries utm_campaign "ai_<name>". A short link (features/short-links)
 * adds its code as utm_term, so its row in short_link says where the link sits. A long tagged
 * link has no code: where it sat isn't kept with the survey, so it is an "Other link" row.
 */
import { reportingDay } from "@shared/time/reporting-day";

import { addDays, shortDate } from "./days";

import { fetchAllRows } from "../supabase";
import type { Column, Table } from "./common";
import type { StartFact, SubFact } from "./facts";
import { rangeLabel, windowOf } from "./filters";
import type { SessionGroup } from "./posthog";
import { countedVisits, REFERRER_WHOLE_FROM, type VisitReferral } from "./search-ai";

/** A short link and its clicks so far. Its notes (meta) can name a person and are never read. */
export interface InfluencerLink {
  code: string;
  influencer: string;
  platform: string;
  placement: string;
  clicks: number;
  created_at: string;
}

/**
 * The range's short-link clicks per link, by the day of each click (short_link_click, recorded
 * from 20261214220100), a teammate's browser's left out. `from`: from when every click is
 * recorded, the latest time a link made before the recording has its clicks recorded from
 * (short_link.clicks_logged_from); null when every link's always were.
 */
export interface InfluencerClicks {
  from: string | null;
  byCode: Map<string, number>;
}

/** A day's spend on one influencer, typed into marketing_spend as channel "ai_<name>". */
export interface InfluencerSpend {
  day: string;
  influencer: string;
  eur: number;
}

export interface InfluencerSection {
  /** One row per influencer. */
  byInfluencer: Table;
  /** One row per influencer, platform and placement. */
  byPlacement: Table;
  /** Not a click, visitor, start, complete, payment or euro of spend yet: the page says so. */
  empty: boolean;
  /** Why the filters leave all of it blank, or null. */
  blocked: string | null;
}

const AI_CAMPAIGN = /^ai_([a-z0-9_]{2,30})$/;

/** The influencer a campaign or a spend channel names ("ai_nora" -> "nora"), or null. */
export function personaOf(camp: string | null | undefined): string | null {
  return AI_CAMPAIGN.exec((camp ?? "").trim().toLowerCase())?.[1] ?? null;
}

/** Every short link with its clicks so far, or null when they can't be read. */
export function fetchInfluencerLinks(): Promise<InfluencerLink[] | null> {
  return fetchAllRows<InfluencerLink>(
    "/rest/v1/short_link?select=code,influencer,platform,placement,clicks,created_at&order=code.asc"
  );
}

/** The range's clicks per link, or null when they can't be read (and before they were recorded). */
export async function fetchInfluencerClicks(
  from: string,
  to: string
): Promise<InfluencerClicks | null> {
  const { since, until } = windowOf({ from, to });
  const [logged, rows] = await Promise.all([
    fetchAllRows<{ clicks_logged_from: string }>(
      "/rest/v1/short_link?select=clicks_logged_from&clicks_logged_from=not.is.null&order=clicks_logged_from.desc",
      { maxRows: 1 }
    ),
    fetchAllRows<{ code: string }>(
      "/rest/v1/short_link_click?select=code&team=is.false" +
        `&clicked_at=gte.${encodeURIComponent(since.toISOString())}` +
        `&clicked_at=lt.${encodeURIComponent(until.toISOString())}&order=id.asc`
    ),
  ]);
  if (!logged || !rows) return null;
  const byCode = new Map<string, number>();
  for (const r of rows) byCode.set(r.code, (byCode.get(r.code) ?? 0) + 1);
  return { from: logged[0]?.clicks_logged_from ?? null, byCode };
}

/** The spend typed in for the influencers over [from, to], or null when it can't be read. */
export async function fetchInfluencerSpend(
  from: string,
  to: string
): Promise<InfluencerSpend[] | null> {
  const rows = await fetchAllRows<{ date: string; channel: string; spend_eur: number | string }>(
    `/rest/v1/marketing_spend?select=date,channel,spend_eur&channel=like.ai_*&date=gte.${from}&date=lte.${to}&order=id.asc`
  );
  return (
    rows?.flatMap((r) => {
      const influencer = personaOf(r.channel);
      const eur = Number(r.spend_eur);
      return influencer && Number.isFinite(eur) ? [{ day: r.date, influencer, eur }] : [];
    }) ?? null
  );
}

const PLATFORM_NAMES = new Map([
  ["tiktok", "TikTok"],
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
  ["linkedin", "LinkedIn"],
]);
const PLACEMENT_NAMES = new Map([
  ["bio", "Bio"],
  ["dm", "DM"],
  ["comment", "Comment"],
  ["ad", "Promoted post"],
]);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A row of the placement table: the influencer, the link's utm_source and where it sits. */
interface Place {
  persona: string;
  platform: string;
  /** The short link's placement; "" for a long link or an unknown code. */
  placement: string;
}
const keyOf = (p: Place) => `${p.persona}|${p.platform}|${p.placement}`;

const COLUMNS: Column[] = [
  { label: "Short-link clicks", unit: "count", info: "traffic.aiClicks" },
  { label: "All-time clicks", unit: "count", info: "traffic.aiClicksAll" },
  { label: "Visitors", unit: "count", info: "traffic.aiVisitors" },
  { label: "Survey starts", unit: "count", info: "traffic.starts" },
  { label: "Completes", unit: "count", info: "traffic.completes" },
  { label: "Payments", unit: "count", info: "traffic.aiPayments" },
  { label: "Revenue", unit: "eur", digits: 2, info: "traffic.revenue" },
];

const COUNTED: Column = { label: "Counted visits", unit: "count", info: "traffic.aiVisits" };

const COST_COLUMNS: Column[] = [
  { label: "Spend", unit: "eur", digits: 2, info: "traffic.aiSpend" },
  { label: "Cost / complete", unit: "eur", digits: 2, info: "traffic.aiCostPerComplete" },
  { label: "Cost / payment", unit: "eur", digits: 2, info: "traffic.aiCostPerPayment" },
];

const FILTERED_NOTE =
  "Short-link clicks, in the range and all-time, and spend are of all an influencer's traffic, so a source, device, tier or visitor filter leaves them out.";
const CLICKS_UNREAD = "Short-link clicks could not be read just now.";
const ALL_TIME_NOTE =
  "All-time clicks: every click so far on the links made by the range's last day, a teammate's included.";
const CLICKS_NOTE = `Short-link clicks: the range's clicks, each on its own day, a teammate's browser's left out. ${ALL_TIME_NOTE}`;
const BY_DAY_UNREAD = `Short-link clicks by day could not be read just now. ${ALL_TIME_NOTE}`;
const VISITORS_NOTE =
  "Visitors: each platform's visits are counted, and PostHog's own visits from that platform split them by influencer and link, so the split is an estimate.";
const MONEY_NOTE =
  "Completes, payments and revenue: the range's finished surveys and what they bought so far.";
const COUNTED_NOTE = `Counted visits: the visit log's own count of visits whose link carried this influencer's campaign. The log keeps the campaign from 10:57 on 4 Dec 2026, so a range starting before ${shortDate(REFERRER_WHOLE_FROM)} 2026 leaves it blank rather than count part of it.`;
const SETUP_NOTE =
  "Set-up clicks: each of the first four links (made 20–24 Nov 2026) was opened two to four times on the day it was made, as it was set up and tried out. All-time clicks and Visitors count them: they can't be told apart from a follower's.";
const OTHER_NOTE =
  "Other link: a long tagged link, or a code we don't know. Only a short link says where it sits, so these visitors and surveys get a row of their own.";

export function buildInfluencers(input: {
  /** The range's last day: a link made after it has no click in the range. */
  to: string;
  /** The range's finishers under the filters. */
  subs: SubFact[];
  /** The range's survey starts, and those under the filters that pass `keep` (null: blank). */
  starts: StartFact[];
  startsOf: (keep: (s: StartFact) => boolean) => number | null;
  /** Why starts are blank (a sentence of its own), or null. */
  startsWhy: string | null;
  /** The range's counted visits whose utm_source is `platform` (lowercase). */
  visitsOf: (platform: string) => number;
  /** PostHog's visits of the range by their first page's tags, or null when unread. */
  sessions: SessionGroup[] | null;
  /** Why visitors are blank, or null. */
  visitorsWhy: string | null;
  /** The range's visit-log rows with a campaign (fetchVisitReferrals), or null when unread. */
  visitLog?: VisitReferral[] | null;
  /** The range, for the visit log's days. */
  from?: string;
  /** Every short link, or null when they couldn't be read. */
  links: InfluencerLink[] | null;
  /** The range's clicks by day (fetchInfluencerClicks); null when unread. */
  clicks?: InfluencerClicks | null;
  /** The influencers' spend over the range, or null when it couldn't be read. */
  spend: InfluencerSpend[] | null;
  /** A narrowing filter is on: clicks and spend, of all the traffic, are left out. */
  filtered: boolean;
  /** Why the filters leave every figure about people blank over the range, or null. */
  blocked: string | null;
}): InfluencerSection {
  const linkOf = new Map((input.links ?? []).map((l) => [l.code, l]));
  const placeOf = (t: { src: string | null; camp: string | null; term: string | null }) => {
    const persona = personaOf(t.camp);
    if (!persona) return null;
    const link = linkOf.get((t.term ?? "").trim().toLowerCase());
    return {
      persona,
      platform: (t.src ?? "").trim().toLowerCase(),
      placement: link?.placement ?? "",
    };
  };
  const shown = (input.links ?? []).filter((l) => reportingDay(new Date(l.created_at)) <= input.to);

  const places = new Map<string, Place>();
  const add = (p: Place | null) => {
    if (p) places.set(keyOf(p), p);
  };
  for (const l of shown)
    add({ persona: l.influencer, platform: l.platform, placement: l.placement });
  for (const s of input.starts) if (s.known) add(placeOf(s));
  for (const s of input.subs) add(placeOf(s));

  // Visitors: a platform's visits are counted (the visit log keeps utm_source), and PostHog's
  // visits from that platform split them by influencer and link, as the Campaign table splits
  // Google Ads' count.
  const sample = input.visitorsWhy === null && input.sessions !== null;
  const seenAll = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const g of input.sessions ?? []) {
    const platform = (g.src ?? "").trim().toLowerCase();
    if (!platform) continue;
    seenAll.set(platform, (seenAll.get(platform) ?? 0) + g.sessions);
    const p = placeOf(g);
    if (!p) continue;
    add(p);
    seen.set(keyOf(p), (seen.get(keyOf(p)) ?? 0) + g.sessions);
  }
  /** Unrounded, so a row's places add up; null where PostHog saw none of a platform's visits. */
  const visitorsAt = (p: Place): number | null => {
    const all = seenAll.get(p.platform) ?? 0;
    const counted = p.platform ? input.visitsOf(p.platform) : 0;
    if (!all) return counted || !p.platform ? null : 0;
    return (counted * (seen.get(keyOf(p)) ?? 0)) / all;
  };
  const visitorsOf = (is: (p: Place) => boolean): number | null => {
    if (!sample) return null;
    let n = 0;
    for (const p of places.values()) {
      if (!is(p)) continue;
      const v = visitorsAt(p);
      if (v === null) return null;
      n += v;
    }
    return Math.round(n);
  };

  // Counted visits per influencer: complete only from the first whole day the visit log keeps
  // the campaign.
  const countedBy = new Map<string, number>();
  const counted =
    input.visitLog &&
    input.from !== undefined &&
    input.from >= REFERRER_WHOLE_FROM &&
    !input.filtered
      ? countedVisits(input.visitLog, input.from, input.to)
      : null;
  for (const v of counted ?? []) {
    const persona = personaOf(v.camp);
    if (persona) countedBy.set(persona, (countedBy.get(persona) ?? 0) + 1);
  }

  const values = (is: (p: Place) => boolean, clicks: number | null, allTime: number | null) => {
    const mine = input.subs.filter((s) => {
      const p = placeOf(s);
      return p !== null && is(p);
    });
    return [
      clicks,
      allTime,
      visitorsOf(is),
      input.startsOf((s) => {
        const p = s.known ? placeOf(s) : null;
        return p !== null && is(p);
      }),
      mine.length,
      mine.reduce((n, s) => n + s.sales, 0),
      round2(mine.reduce((n, s) => n + s.revenue, 0)),
    ];
  };
  const allTimeOf = (is: (l: InfluencerLink) => boolean) =>
    input.links === null || input.filtered
      ? null
      : shown.filter(is).reduce((n, l) => n + l.clicks, 0);
  // The range's clicks, each on its own day: whole from the first full day after every link's
  // clicks began to be recorded with their time; a range starting before has none to read.
  const byDayFrom = input.clicks?.from
    ? addDays(reportingDay(new Date(input.clicks.from)), 1)
    : null;
  const byDay =
    input.clicks && input.from !== undefined && (byDayFrom === null || input.from >= byDayFrom)
      ? input.clicks.byCode
      : null;
  const clicksOf = (is: (l: InfluencerLink) => boolean) =>
    input.links === null || input.filtered || byDay === null
      ? null
      : shown.filter(is).reduce((n, l) => n + (byDay.get(l.code) ?? 0), 0);
  const clicksNote = input.filtered
    ? FILTERED_NOTE
    : input.links === null
      ? CLICKS_UNREAD
      : !input.clicks
        ? BY_DAY_UNREAD
        : byDay
          ? CLICKS_NOTE
          : `Short-link clicks: each click is kept with its day from ${rangeLabel(byDayFrom!, byDayFrom!)} on, so a range starting earlier leaves them blank. ${ALL_TIME_NOTE}`;

  // The costs show once spend is recorded, never as a column of zeros (a fee isn't split by
  // platform or placement, so only the influencer rows have them).
  const spendOf = new Map<string, number>();
  for (const s of input.spend ?? []) {
    spendOf.set(s.influencer, round2((spendOf.get(s.influencer) ?? 0) + s.eur));
  }
  const spent = [...spendOf.values()].some((n) => n > 0);
  const costs = spent && !input.filtered;
  const ratio = (a: number | null, b: number) => (a === null || b === 0 ? null : a / b);

  const notes = (extra: Array<string | null>) =>
    [
      clicksNote,
      input.visitorsWhy ? `Visitors: ${input.visitorsWhy}` : VISITORS_NOTE,
      input.startsWhy,
      MONEY_NOTE,
      SETUP_NOTE,
      ...extra,
    ]
      .filter(Boolean)
      .join(" ");

  const personas = [
    ...new Set([
      ...[...places.values()].map((p) => p.persona),
      ...spendOf.keys(),
      ...countedBy.keys(),
    ]),
  ].sort();
  const byInfluencer: Table = {
    sample,
    note: notes([
      COUNTED_NOTE,
      input.spend === null
        ? "Spend could not be read just now, so there are no cost columns."
        : !spent
          ? "No spend is recorded for the influencers in this range, so there are no cost columns."
          : costs
            ? "Spend: what the team recorded for each influencer over the range. An influencer with none recorded is left blank."
            : null,
    ]),
    columns: [
      { label: "Influencer", unit: "text" },
      ...COLUMNS.slice(0, 3),
      COUNTED,
      ...COLUMNS.slice(3),
      ...(costs ? COST_COLUMNS : []),
    ],
    rows: personas.map((persona) => {
      const mine = (l: InfluencerLink) => l.influencer === persona;
      const v = values((p) => p.persona === persona, clicksOf(mine), allTimeOf(mine));
      const eur = spendOf.get(persona) ?? null;
      const [completes, payments] = [v[4] as number, v[5] as number];
      const row = [...v.slice(0, 3), counted ? (countedBy.get(persona) ?? 0) : null, ...v.slice(3)];
      return {
        label: capital(persona),
        values: costs ? [...row, eur, ratio(eur, completes), ratio(eur, payments)] : row,
      };
    }),
  };

  const platformName = (p: string) => PLATFORM_NAMES.get(p) ?? (p ? capital(p) : "No platform tag");
  const placementName = (p: string) => (p ? (PLACEMENT_NAMES.get(p) ?? capital(p)) : "Other link");
  const sorted = [...places.values()].sort(
    (a, b) =>
      a.persona.localeCompare(b.persona) ||
      platformName(a.platform).localeCompare(platformName(b.platform)) ||
      Number(a.placement === "") - Number(b.placement === "") ||
      placementName(a.placement).localeCompare(placementName(b.placement))
  );
  const byPlacement: Table = {
    sample,
    note: notes([sorted.some((p) => !p.placement) ? OTHER_NOTE : null]),
    columns: [{ label: "Influencer, platform and placement", unit: "text" }, ...COLUMNS],
    rows: sorted.map((place) => ({
      label: [
        capital(place.persona),
        platformName(place.platform),
        placementName(place.placement),
      ].join(" · "),
      values: (() => {
        // A long link has no click count of its own.
        const here = (l: InfluencerLink) =>
          keyOf({ persona: l.influencer, platform: l.platform, placement: l.placement }) ===
          keyOf(place);
        return values(
          (p) => keyOf(p) === keyOf(place),
          place.placement ? clicksOf(here) : null,
          place.placement ? allTimeOf(here) : null
        );
      })(),
    })),
  };

  const empty =
    input.links !== null &&
    byInfluencer.rows.every((r) => r.values.every((v) => v === null || v === 0));
  return { byInfluencer, byPlacement, empty, blocked: input.blocked };
}
