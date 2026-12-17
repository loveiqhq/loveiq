/**
 * AP-Analytics · Traffic: "Search & AI" (the team's analytics owner, 29 Nov 2026) and the
 * glossary block. Where search engines and AI assistants send people, which pages those people
 * land on, which pages AI robots read, and how the glossary's term pages bring people to the
 * survey.
 *
 * The visit log (funnel_event, our server's one row per browser per day) keeps the referring
 * site's host and the link's campaign from 10:57 on 4 Dec 2026 (REFERRER_FROM): before then an
 * untagged visit has no referrer to sort it by. It records no page, so landing pages and glossary
 * pages come from PostHog, which sees only part of the visits.
 *
 * A robot fetch (ai_robot_fetch) is never a visit. The team's own people are left out of every
 * count that can know them (finished surveys, starts and PostHog); a visit row names nobody, so
 * only our own probes (classifySource "test") leave it. Bots never reach the visit log.
 */
import { aiRobotPath } from "@shared/http/ai-robot";

import { fetchAllRows } from "../supabase";
import type { Column, Table } from "./common";
import { addDays, shortDate } from "./days";
import { classifySource, type SourceClass, type StartFact } from "./facts";
import type { GlossaryRead, LandingGroup, PostHogResult } from "./posthog";

/**
 * The first day the visit log keeps the referrer host, medium and campaign and AI robots' fetches
 * are counted (#841, migration 20261130120000): from its release at 10:57 Berlin, so 4 Dec 2026 is
 * a part day (445 of its 728 visits came before and kept neither, measured 12 Dec 2026).
 */
export const REFERRER_FROM = "2026-12-04";
/** The first whole day of them: a count or a rate that must be complete starts here. */
export const REFERRER_WHOLE_FROM = addDays(REFERRER_FROM, 1);

/** One server visit that came with a referrer, an AI source or an AI influencer's campaign. */
export interface VisitReferral {
  day: string;
  src: string | null;
  med: string | null;
  ref: string | null;
  camp: string | null;
  /** The landing page test arm; pay to start's visits are another funnel's. */
  arm: string | null;
}

/** A day's fetches of one page by one AI robot. */
export interface RobotFetch {
  day: string;
  robot: string;
  path: string;
  fetches: number;
}

/**
 * The range's visits with a referrer, an AI utm_source or an ai_ campaign, or null when they can't
 * be read. Every other visit is neither search nor AI nor an influencer's, so it is left in the
 * database: `aiSources` are the utm_source names classifySource reads as AI.
 */
export function fetchVisitReferrals(
  from: string,
  to: string,
  aiSources: readonly string[]
): Promise<VisitReferral[] | null> {
  const names = [...aiSources].filter((s) => /^[a-z0-9.]+$/.test(s)).join(",");
  return fetchAllRows<{
    day: string;
    utm_source: string | null;
    utm_medium: string | null;
    referrer_host: string | null;
    utm_campaign: string | null;
    landing_variant: string | null;
  }>(
    `/rest/v1/funnel_event?select=day,utm_source,utm_medium,referrer_host,utm_campaign,landing_variant` +
      `&event_type=eq.unique_visitor&day=gte.${from}&day=lte.${to}` +
      `&or=(referrer_host.not.is.null,utm_source.in.(${names}),utm_campaign.like.ai_*)` +
      `&order=day.asc,visitor_id.asc`
  ).then(
    (rows) =>
      rows?.map((r) => ({
        day: r.day,
        src: r.utm_source,
        med: r.utm_medium,
        ref: r.referrer_host,
        camp: r.utm_campaign,
        arm: r.landing_variant,
      })) ?? null
  );
}

/** AI robots' fetches over [from, to], or null when they can't be read. */
export function fetchRobotFetches(from: string, to: string): Promise<RobotFetch[] | null> {
  return fetchAllRows<RobotFetch>(
    `/rest/v1/ai_robot_fetch?select=day,robot,path,fetches&day=gte.${from}&day=lte.${to}` +
      `&order=day.asc,robot.asc,path.asc`
  );
}

/** A visit as the tags classifySource reads: "google" in the visit log is Google Ads' own tag. */
function classifyVisit(v: Pick<VisitReferral, "src" | "med" | "ref">): SourceClass {
  const src = (v.src ?? "").trim().toLowerCase();
  const med = (v.med ?? "").trim().toLowerCase() || (src === "google" ? "cpc" : null);
  return classifySource({ src, med, ads: false, ref: v.ref });
}

/** The counted visits (pay to start's and our own probes left out), with their kind. */
export function countedVisits<V extends VisitReferral>(
  visits: V[],
  from: string,
  to: string
): Array<V & { kind: SourceClass }> {
  return visits
    .filter((v) => v.day >= from && v.day <= to && v.arm !== "pay_to_start")
    .map((v) => ({ ...v, kind: classifyVisit(v) }))
    .filter((v) => v.kind !== "test");
}

/** The host a visit or start is shown under: its own tag, or (untagged) the referring site. */
function hostOf(t: { src: string | null; ref?: string | null }): string {
  const src = (t.src ?? "").trim().toLowerCase();
  return (src || (t.ref ?? "").trim().toLowerCase()).replace(/^www\./, "");
}

const KIND_NAME: Partial<Record<SourceClass, string>> = { ai: "AI", organic_search: "Search" };

/** A referrer that is an app, not a site, by the name people know it by. */
const HOST_NAMES = new Map([["com.google.android.googlequicksearchbox", "Google app (Android)"]]);

/** One part of the section: its table, or why there is none. */
export interface Part {
  table: Table | null;
  why: string | null;
}

export interface SearchAiSection {
  /** Why the filters leave the whole section blank, or null. */
  blocked: string | null;
  /** AI visits and AI-robot fetches per week, over the days both are counted. */
  kpis: { aiVisitsPerWeek: number | null; robotFetchesPerWeek: number | null };
  /** Why a KPI is blank, or the days it covers. */
  kpiNote: string;
  visits: Part;
  landingsAi: Part;
  landingsSearch: Part;
  robotPages: Part;
  robots: Part;
  queries: Part;
}

export interface GscQueryRow {
  query: string;
  clicks: number;
  impressions: number;
  position: number | null;
}

const COUNT = (label: string, info: string): Column => ({ label, unit: "count", info });
const TOP = 10;

function monday(day: string): string {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

/** The Mondays of the weeks [from, to] touches, the latest `cap` of them. */
function weeksOf(from: string, to: string, cap: number): { weeks: string[]; cut: boolean } {
  const all: string[] = [];
  for (let w = monday(from); w <= to; w = addDays(w, 7)) all.push(w);
  return { weeks: all.slice(-cap), cut: all.length > cap };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const perWeek = (n: number, from: string, to: string): number | null => {
  const days = daysBetween(from, to);
  return days > 0 ? round1((n * 7) / days) : null;
};
function daysBetween(from: string, to: string): number {
  if (to < from) return 0;
  const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
  return Math.round((t(to) - t(from)) / 86_400_000) + 1;
}

/** The weekly table of a robot fetch breakdown: a row per `key`, a column per week, a total. */
function robotTable(
  fetches: RobotFetch[],
  key: (f: RobotFetch) => string,
  first: string,
  to: string,
  nameLabel: string,
  limit: number | null
): Table {
  const { weeks, cut } = weeksOf(first, to, 8);
  const total = new Map<string, number>();
  const byWeek = new Map<string, Map<string, number>>();
  for (const f of fetches) {
    const k = key(f);
    total.set(k, (total.get(k) ?? 0) + f.fetches);
    const w = monday(f.day);
    const m = byWeek.get(k) ?? new Map<string, number>();
    m.set(w, (m.get(w) ?? 0) + f.fetches);
    byWeek.set(k, m);
  }
  const keys = [...total.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit ?? undefined)
    .map(([k]) => k);
  return {
    columns: [
      { label: nameLabel, unit: "text" },
      ...weeks.map((w) => COUNT(`Week of ${shortDate(w)}`, "traffic.saRobotFetches")),
      COUNT("Total", "traffic.saRobotFetches"),
    ],
    rows: keys.map((k) => ({
      label: k,
      values: [...weeks.map((w) => byWeek.get(k)?.get(w) ?? 0), total.get(k) ?? 0],
    })),
    note:
      "Weeks start on Monday; the first and last may be part weeks." +
      (cut ? " The latest eight weeks are shown; the total is of the whole range." : "") +
      (limit ? ` The ${limit} most-fetched pages.` : ""),
  };
}

const VISIT_NOTE =
  "Visits: the visit log keeps the referring site from 10:57 on 4 Dec 2026, so a search engine's visit, or an AI's without a tag, is counted from then; a visit tagged for an AI (utm_source chatgpt.com and the like) is counted over the whole range. An AI assistant's visit that arrives with no referrer and no tag reads as Direct: we can't tell it from any other, so it isn't guessed. Survey starts and Finished come from the survey's own tracker over the whole range, so they are not a share of the visits.";

export function buildSearchAi(input: {
  from: string;
  to: string;
  blocked: string | null;
  /** The range's visits (fetchVisitReferrals), or null when they couldn't be read. */
  referrals: VisitReferral[] | null;
  /** The range's survey starts, and those passing `keep` (null: blank, with startsWhy). */
  starts: StartFact[];
  startsOf: (keep: (s: StartFact) => boolean) => number | null;
  startsWhy: string | null;
  /** PostHog's first pages of the search and AI visits, or null when not read. */
  landings: PostHogResult<LandingGroup[]> | null;
  robots: RobotFetch[] | null;
  /** Search Console's queries, or why they can't be shown. */
  queries: { rows: GscQueryRow[] } | { why: string };
}): SearchAiSection {
  const none: Part = { table: null, why: null };
  const blocked = input.blocked;
  const { from, to } = input;
  if (blocked) {
    return {
      blocked,
      kpis: { aiVisitsPerWeek: null, robotFetchesPerWeek: null },
      kpiNote: "",
      visits: none,
      landingsAi: none,
      landingsSearch: none,
      robotPages: none,
      robots: none,
      queries: none,
    };
  }

  // ---- visits by host
  const counted = input.referrals ? countedVisits(input.referrals, from, to) : null;
  const visitsOf = new Map<string, number>();
  const kindOfHost = new Map<string, SourceClass>();
  for (const v of counted ?? []) {
    if (v.kind !== "ai" && v.kind !== "organic_search") continue;
    const h = hostOf(v);
    if (!h) continue;
    visitsOf.set(h, (visitsOf.get(h) ?? 0) + 1);
    kindOfHost.set(h, v.kind);
  }
  const startKind = (s: StartFact): SourceClass | null => (s.known ? classifySource(s) : null);
  for (const s of input.starts) {
    const k = startKind(s);
    const h = hostOf(s);
    if ((k === "ai" || k === "organic_search") && h && !kindOfHost.has(h)) kindOfHost.set(h, k);
  }
  const hosts = [...kindOfHost.keys()].sort(
    (a, b) =>
      (visitsOf.get(b) ?? 0) - (visitsOf.get(a) ?? 0) ||
      Number(kindOfHost.get(a) === "ai") - Number(kindOfHost.get(b) === "ai") ||
      a.localeCompare(b)
  );
  const startsOf = (h: string, finished: boolean) =>
    input.startsOf(
      (s) => startKind(s) === kindOfHost.get(h) && hostOf(s) === h && (!finished || s.finished)
    );
  const visits: Part = !counted
    ? { table: null, why: "The visit log could not be read just now." }
    : {
        why: null,
        table: {
          columns: [
            { label: "Where from", unit: "text" },
            COUNT("Visits", "traffic.saVisits"),
            COUNT("Survey starts", "traffic.saStarts"),
            COUNT("Finished", "traffic.saFinished"),
          ],
          rows: hosts.map((h) => ({
            label: `${HOST_NAMES.get(h) ?? h} · ${KIND_NAME[kindOfHost.get(h)!]}`,
            values: [visitsOf.get(h) ?? 0, startsOf(h, false), startsOf(h, true)],
          })),
          note: [VISIT_NOTE, input.startsWhy].filter(Boolean).join(" "),
        },
      };

  // ---- landing pages (PostHog)
  const landing = (kind: SourceClass): Part => {
    if (!input.landings) return { table: null, why: "PostHog was not read for this range." };
    if (!input.landings.ok) return { table: null, why: input.landings.error };
    const byPage = new Map<string, number>();
    for (const g of input.landings.value) {
      if (classifySource(g) !== kind) continue;
      const p = aiRobotPath(g.path);
      byPage.set(p, (byPage.get(p) ?? 0) + g.sessions);
    }
    const total = [...byPage.values()].reduce((a, b) => a + b, 0);
    return {
      why: null,
      table: {
        columns: [
          { label: "Landing page", unit: "text" },
          COUNT("Visits", "traffic.saLanding"),
          { label: "Share", unit: "pct", info: "traffic.saLanding" },
        ],
        rows: [...byPage.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, TOP)
          .map(([p, n]) => ({ label: p, values: [n, total ? n / total : null] })),
        note: `PostHog's visits (it records only part of them), by the page their first view landed on; the ${TOP} busiest pages. A page that names a reader shows as its route (/report/*).`,
      },
    };
  };

  // ---- AI-robot fetches: counted from REFERRER_FROM, so the range is cut to it
  const first = from < REFERRER_FROM ? REFERRER_FROM : from;
  const robotRows = input.robots?.filter((f) => f.day >= first && f.day <= to) ?? null;
  const robotWhy =
    to < REFERRER_FROM
      ? "AI-robot fetches are counted from 10:57 on 4 Dec 2026: pick a range that reaches that day."
      : robotRows === null
        ? "AI-robot fetches could not be read just now."
        : null;
  const robotParts = (
    limit: number | null,
    key: (f: RobotFetch) => string,
    label: string
  ): Part => {
    if (robotWhy || !robotRows) return { table: null, why: robotWhy };
    const table = robotTable(robotRows, key, first, to, label, limit);
    return {
      why: null,
      table:
        from <= REFERRER_FROM
          ? {
              ...table,
              note: `${table.note} Counted from 10:57 on 4 Dec 2026, so that day is a part day.`,
            }
          : table,
    };
  };

  // ---- KPI line: two rates, so over whole days only (REFERRER_WHOLE_FROM on)
  const whole = from < REFERRER_WHOLE_FROM ? REFERRER_WHOLE_FROM : from;
  const early = to < REFERRER_WHOLE_FROM;
  const aiVisits =
    counted && !early ? counted.filter((v) => v.kind === "ai" && v.day >= whole).length : null;
  const kpis = {
    aiVisitsPerWeek: aiVisits === null ? null : perWeek(aiVisits, whole, to),
    robotFetchesPerWeek:
      early || robotWhy || !robotRows
        ? null
        : perWeek(
            robotRows.filter((f) => f.day >= whole).reduce((n, f) => n + f.fetches, 0),
            whole,
            to
          ),
  };
  const kpiNote = early
    ? "Both are counted over whole days from 5 Dec 2026 (the counting began at 10:57 on 4 Dec): pick a range that reaches 5 Dec."
    : `Counted over ${shortDate(whole)} to ${shortDate(to)}${whole !== from ? ", the whole days since the counting began at 10:57 on 4 Dec 2026" : ""}.`;

  // ---- Search Console
  let queries: Part;
  if ("why" in input.queries) queries = { table: null, why: input.queries.why };
  else {
    const rows = [...input.queries.rows]
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, TOP);
    queries = {
      why: null,
      table: {
        columns: [
          { label: "Search", unit: "text" },
          COUNT("Clicks", "traffic.saQueryClicks"),
          COUNT("Shown", "traffic.saQueryClicks"),
          { label: "Position", unit: "ratio", info: "traffic.saQueryClicks", digits: 1 },
        ],
        rows: rows.map((r) => ({
          label: r.query,
          values: [r.clicks, r.impressions, r.position],
        })),
        note: `Google Search's clicks and impressions for the ${TOP} searches with the most clicks, from Search Console (Pacific-time days; the last two or three days still fill in). Rare searches are left out to protect searchers' privacy, so this is less than the site's totals.`,
      },
    };
  }

  return {
    blocked: null,
    kpis,
    kpiNote,
    visits,
    landingsAi: landing("ai"),
    landingsSearch: landing("organic_search"),
    robotPages: robotParts(TOP, (f) => f.path, "Page"),
    robots: robotParts(null, (f) => f.robot, "Robot"),
    queries,
  };
}

/**
 * Search Console's rows per day and search (search_console_query_daily) summed per search, the
 * position weighted by times shown. Never the rows per page (search_console_daily): a search that
 * showed two of our pages is counted once per page there, its position each page's own.
 */
export function gscQueries(rows: Array<Record<string, unknown>>): GscQueryRow[] {
  const by = new Map<string, { clicks: number; impressions: number; at: number }>();
  for (const r of rows) {
    const query = typeof r.query === "string" ? r.query : "";
    if (!query) continue;
    const e = by.get(query) ?? { clicks: 0, impressions: 0, at: 0 };
    const impressions = Number(r.impressions) || 0;
    e.clicks += Number(r.clicks) || 0;
    e.impressions += impressions;
    e.at += (Number(r.position) || 0) * impressions;
    by.set(query, e);
  }
  return [...by.entries()].map(([query, e]) => ({
    query,
    clicks: e.clicks,
    impressions: e.impressions,
    position: e.impressions ? round1(e.at / e.impressions) : null,
  }));
}

// ---------------------------------------------------------------------------------------------
// The glossary block

export interface GlossarySection {
  blocked: string | null;
  /** Why PostHog's numbers are blank, or null. */
  why: string | null;
  /** Per day: views, visits and the visits that began on a term page and started the survey. */
  byDay: Table | null;
  /** Per term: the same over the range. */
  byTerm: Table | null;
}

const RATE = (info: string): Column => ({ label: "Started the survey", unit: "pct", info });

export function buildGlossary(input: {
  blocked: string | null;
  read: PostHogResult<GlossaryRead> | null;
}): GlossarySection {
  const empty = { byDay: null, byTerm: null };
  if (input.blocked) return { blocked: input.blocked, why: null, ...empty };
  if (!input.read) return { blocked: null, why: "PostHog was not read for this range.", ...empty };
  if (!input.read.ok) return { blocked: null, why: input.read.error, ...empty };
  const { views, days, firsts } = input.read.value;

  const day = new Map<string, { views: number; visits: number; first: number; started: number }>();
  const term = new Map<string, { views: number; visits: number; first: number; started: number }>();
  const slot = (m: typeof day, k: string) => {
    let e = m.get(k);
    if (!e) m.set(k, (e = { views: 0, visits: 0, first: 0, started: 0 }));
    return e;
  };
  // A visit that read two terms is in both terms' rows, and once in its day's (days).
  for (const v of views) {
    const e = slot(term, v.slug);
    e.views += v.views;
    e.visits += v.visits;
  }
  for (const v of days) {
    const e = slot(day, v.day);
    e.views += v.views;
    e.visits += v.visits;
  }
  for (const f of firsts) {
    for (const e of [slot(day, f.day), slot(term, f.slug)]) {
      e.first += f.visits;
      e.started += f.started;
    }
  }
  const row = (
    label: string,
    e: { views: number; visits: number; first: number; started: number }
  ) => ({
    label,
    values: [e.views, e.visits, e.first, e.first ? e.started / e.first : null],
  });
  const columns = (first: string): Column[] => [
    { label: first, unit: "text" },
    COUNT("Page views", "traffic.glossaryViews"),
    COUNT("Visits", "traffic.glossaryViews"),
    COUNT("Began here", "traffic.glossaryStart"),
    RATE("traffic.glossaryStart"),
  ];
  const note =
    "PostHog's visits, which it records only in part. A visit that began on a term page counts as having started the survey when survey_started came in that same visit; a start on a later visit isn't counted. Views and visits count every visit that viewed the term, wherever it began: a visit that read several terms is in each term's row, and once in its day's.";
  return {
    blocked: null,
    why: null,
    byDay: {
      columns: columns("Day"),
      rows: [...day.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([d, e]) => row(shortDate(d), e)),
      note,
    },
    byTerm: {
      columns: columns("Term"),
      rows: [...term.entries()]
        .sort((a, b) => b[1].views - a[1].views || a[0].localeCompare(b[0]))
        .slice(0, 25)
        .map(([t, e]) => row(t, e)),
      note: `${note} The 25 most-viewed terms.`,
    },
  };
}
