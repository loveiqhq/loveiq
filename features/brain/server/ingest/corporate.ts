import {
  getGoogleAccessToken,
  googleCredentialShape,
  isGoogleConfigured,
} from "@shared/http/google-oauth";
import logger from "@shared/observability/logger";
import { isoWeek, longDate, longMonth, monthEnd } from "./analytics";
import {
  ga4Date,
  isoWeekBounds,
  num,
  queryGsc,
  runGa4Report,
  type GscRow,
  type ReportOutcome,
} from "./google";
import { recordSweep, shouldSweep, syncSource, type BrainRow, type IngestResult } from "./upsert";

/**
 * The websites of Applied Psychometrics UG, the company that operates LoveIQ, as source
 * `corporate`: appliedpsychometrics.org (its corporate site) and novutalent.com (its recruiting
 * brand, from 10 November 2026). For each, its Google Analytics 4 traffic and the Google
 * searches that find it; every row names its site in its title, its first line and `meta.site`.
 *
 * ONE SOURCE, ONE RUN FOR BOTH SITES. The sweep deletes the source's rows that a run did not
 * write, so the sites cannot be synced one after the other: the second sync would delete the
 * first one's rows. Each site's rows are built on their own, and one that cannot be read keeps
 * last night's rows (no sweep) without stopping the other.
 *
 * OPT-IN, like the books and the papers (migration 20261004150000): a second website's visits
 * sitting beside LoveIQ's own `ga4` rows would answer "how many visitors did we have" with the
 * wrong site's numbers. A caller asks for it by name, `sources: ["corporate"]`.
 *
 * ITS OWN SOURCE, NOT `ga4` AND `gsc`. Every ingester's sweep deletes the rows of its source
 * that the run did not write, so under `ga4` this ingester and LoveIQ's would delete each
 * other's rows every night, and LoveIQ's money rollups read `ga4`.
 *
 * THE WHOLE HISTORY, EVERY RUN. The site went live on 30 September 2026 and has a handful of
 * visits a day, so re-reading everything since launch is a few dozen rows. A weekly or monthly
 * row is therefore always built from its whole period, which is the failure google.ts guards
 * against at length, and a failed night costs nothing the next one does not re-read.
 * ponytail: a full re-read each night; move to google.ts's ten-day window and touchChunks
 * once a report nears GA4's 10,000-row page.
 *
 * GA4 HERE COUNTS ONLY VISITORS WHO ACCEPTED ANALYTICS COOKIES: the site loads it after the
 * cookie banner, not before. Every traffic row says so, because the figures look small
 * for a reason a reader would otherwise guess at.
 */
const SOURCE = "corporate";

export interface CorporateSite {
  /** The host name, in every title and in `meta.site`. */
  name: string;
  /** Its GA4 property, in LoveIQ's GA account. */
  propertyId: string;
  /** Its Search Console property: a domain property or a URL prefix. */
  searchSite: string;
  /** The day before launch, so no timezone can cut the first day off. */
  since: string;
  /** Whose site it is, the first line of every row. */
  whose: string;
  /** Put before every source_id so two sites never share one; "" keeps the ids AP had before. */
  idPrefix: string;
  /** A GA4 key event that counts as a lead, and how a traffic row names it. */
  lead?: { event: string; label: string };
}

export const CORPORATE_SITES: CorporateSite[] = [
  {
    name: "appliedpsychometrics.org",
    propertyId: "556864746",
    searchSite: "sc-domain:appliedpsychometrics.org",
    since: "2026-09-29",
    whose:
      "Applied Psychometrics' corporate website, appliedpsychometrics.org: the parent company's " +
      "own site, not LoveIQ.",
    idPrefix: "",
  },
  {
    name: "novutalent.com",
    propertyId: "563588616",
    searchSite: "https://novutalent.com/",
    since: "2026-11-09",
    whose:
      "novutalent.com: the recruiting brand of Applied Psychometrics, the parent company " +
      "(tested tech, growth and sales talent, booked by the month), not LoveIQ.",
    idPrefix: "novutalent.com/",
    lead: {
      event: "generate_lead",
      label: "Leads (briefs sent from the form, and clicks on an email link to hr@novutalent.com)",
    },
  },
];

const CONSENT_NOTE =
  "GA4 counts only visitors who accepted analytics cookies in the site's cookie banner.";

interface Traffic {
  sessions: number;
  users: number | null;
  newUsers: number | null;
  views: number;
  engaged: number;
  channels: Map<string, number>;
  /** Lead events, for a site that has one. */
  leads: number;
}

const emptyTraffic = (): Traffic => ({
  sessions: 0,
  users: null,
  newUsers: null,
  views: 0,
  engaged: 0,
  channels: new Map(),
  leads: 0,
});

const listOf = (m: Map<string, number>, limit: number, unit = (_n: number) => ""): string =>
  [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k, v]) => `${k} ${v}${unit(v)}`)
    .join(", ");

function renderTraffic(
  site: CorporateSite,
  period: string,
  t: Traffic,
  extra: string[] = []
): string {
  return [
    site.whose,
    `Period: ${period}`,
    `Sessions: ${t.sessions} · Users: ${t.users ?? "n/a"} · New users: ${t.newUsers ?? "n/a"} · ` +
      `Page views: ${t.views} · Engaged sessions: ${t.engaged}`,
    site.lead ? `${site.lead.label}: ${t.leads}` : null,
    t.channels.size ? `Sessions by channel: ${listOf(t.channels, 8)}` : null,
    ...extra,
    CONSENT_NOTE,
  ]
    .filter((l): l is string => Boolean(l))
    .join("\n");
}

interface Search {
  clicks: number;
  impressions: number;
  positionWeighted: number;
  queries: Map<string, number>;
}

function addSearch(s: Search, r: GscRow): void {
  s.clicks += r.clicks ?? 0;
  s.impressions += r.impressions ?? 0;
  s.positionWeighted += (r.position ?? 0) * (r.impressions ?? 0);
}

function renderSearch(site: CorporateSite, period: string, s: Search): string {
  const ctr = s.impressions ? ((s.clicks / s.impressions) * 100).toFixed(2) : "0.00";
  const position = s.impressions ? (s.positionWeighted / s.impressions).toFixed(1) : "n/a";
  return [
    site.whose,
    `Period: ${period}`,
    `Google search clicks: ${s.clicks} · Impressions: ${s.impressions} · ` +
      `Click-through rate: ${ctr}% · Average position: ${position}`,
    s.queries.size ? `Top search queries by impressions: ${listOf(s.queries, 10)}` : null,
  ]
    .filter((l): l is string => Boolean(l))
    .join("\n");
}

/** "2026-W40" from GA4's isoYearIsoWeek "202640". */
const ga4Week = (raw: string): string => `${raw.slice(0, 4)}-W${raw.slice(4)}`;
/** "2026-10" from GA4's yearMonth "202610". */
const ga4Month = (raw: string): string => `${raw.slice(0, 4)}-${raw.slice(4)}`;

export async function ingestCorporateSite(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false,
  /** Vercel's per-request identity token; see readVercelOidcToken(). */
  oidcToken?: string | null
): Promise<IngestResult> {
  if (isOutOfTime()) return { source: SOURCE, rows: 0, swept: 0, skipped: "corporate-time-budget" };
  if (!isGoogleConfigured()) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "google-not-configured" };
  }
  const token = await getGoogleAccessToken(Date.now(), oidcToken);
  if (!token) {
    return {
      source: SOURCE,
      rows: 0,
      swept: 0,
      skipped: `google-token-unavailable(${googleCredentialShape(oidcToken)})`,
    };
  }

  const rows: BrainRow[] = [];
  let complete = true;
  let failure: unknown = null;
  for (const site of CORPORATE_SITES) {
    try {
      const built = await siteRows(site, token, stampedAt, isOutOfTime);
      rows.push(...built.rows);
      complete &&= built.complete;
      failure ??= built.searchError;
    } catch (err) {
      // This site keeps last night's rows (no sweep below); the other is still written.
      complete = false;
      failure ??= err;
      logger.warn({ err, site: site.name }, "brain-ingest corporate: a site could not be read");
    }
  }

  const sweeping = complete && (await shouldSweep(SOURCE));
  if (sweeping) await recordSweep(SOURCE);
  const { rows: written, swept } = await syncSource(SOURCE, rows, { sweep: sweeping });
  if (failure) throw failure;
  return {
    source: SOURCE,
    rows: written,
    swept,
    ...(complete ? {} : { complete: false, sweepBlocked: true }),
  };
}

/** One site's rows. Its Search Console failure is returned, not thrown, so its traffic is still written. */
async function siteRows(
  site: CorporateSite,
  token: string,
  stampedAt: string,
  isOutOfTime: () => boolean
): Promise<{ rows: BrainRow[]; complete: boolean; searchError: unknown }> {
  const today = stampedAt.slice(0, 10);
  const dateRanges = [{ startDate: site.since, endDate: "today" }];
  const metrics = [
    { name: "sessions" },
    { name: "totalUsers" },
    { name: "newUsers" },
    { name: "screenPageViews" },
    { name: "engagedSessions" },
  ];
  // A PARTIAL REPORT MUST NOT OVERWRITE A COMPLETE ROW, the rule google.ts keeps for LoveIQ.
  // A report that stops before its last page still returns rows, so each group of rows is
  // tracked on its own and written only from complete reports. A group that is not written
  // keeps last night's rows, and the sweep is blocked so they survive.
  const traffic: ReportOutcome = { truncated: false };
  const extras: ReportOutcome = { truncated: false };
  const search: ReportOutcome = { truncated: false };
  const report = (dimensions: string[], extra: Record<string, unknown> = {}) =>
    runGa4Report(
      token,
      site.propertyId,
      {
        dateRanges,
        dimensions: dimensions.map((name) => ({ name })),
        metrics,
        limit: 10_000,
        ...extra,
      },
      isOutOfTime,
      traffic
    );

  // Users are not additive, so each grain asks GA4 for its own unique counts; sessions,
  // views and channels are, so weeks and months also total the daily channel rows.
  const [byDay, byWeek, byMonth, byDayChannel] = await Promise.all([
    report(["date"]),
    report(["isoYearIsoWeek"]),
    report(["yearMonth"]),
    report(["date", "sessionDefaultChannelGroup"]),
  ]);

  const days = new Map<string, Traffic>();
  const weeks = new Map<string, Traffic>();
  const months = new Map<string, Traffic>();
  const fill = (into: Map<string, Traffic>, key: string, m: Array<{ value?: string }> = []) => {
    const t = into.get(key) ?? emptyTraffic();
    t.sessions = num(m[0]?.value);
    t.users = num(m[1]?.value);
    t.newUsers = num(m[2]?.value);
    t.views = num(m[3]?.value);
    t.engaged = num(m[4]?.value);
    into.set(key, t);
  };
  for (const r of byDay) fill(days, ga4Date(r.dimensionValues?.[0]?.value ?? ""), r.metricValues);
  // Leads are events, so a week's or a month's are the sum of its days'.
  if (site.lead) {
    for (const r of await runGa4Report(
      token,
      site.propertyId,
      {
        dateRanges,
        dimensions: [{ name: "date" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: {
          filter: { fieldName: "eventName", stringFilter: { value: site.lead.event } },
        },
        limit: 10_000,
      },
      isOutOfTime,
      traffic
    )) {
      const day = ga4Date(r.dimensionValues?.[0]?.value ?? "");
      const n = num(r.metricValues?.[0]?.value);
      for (const [into, key] of [
        [days, day],
        [weeks, isoWeek(day)],
        [months, day.slice(0, 7)],
      ] as const) {
        const t = into.get(key) ?? emptyTraffic();
        t.leads += n;
        into.set(key, t);
      }
    }
  }
  for (const r of byWeek) fill(weeks, ga4Week(r.dimensionValues?.[0]?.value ?? ""), r.metricValues);
  for (const r of byMonth)
    fill(months, ga4Month(r.dimensionValues?.[0]?.value ?? ""), r.metricValues);
  for (const r of byDayChannel) {
    const day = ga4Date(r.dimensionValues?.[0]?.value ?? "");
    const channel = r.dimensionValues?.[1]?.value || "Unassigned";
    const sessions = num(r.metricValues?.[0]?.value);
    if (!sessions) continue;
    for (const [into, key] of [
      [days, day],
      [weeks, isoWeek(day)],
      [months, day.slice(0, 7)],
    ] as const) {
      const t = into.get(key) ?? emptyTraffic();
      t.channels.set(channel, (t.channels.get(channel) ?? 0) + sessions);
      into.set(key, t);
    }
  }

  // For the monthly rows: the pages read most, and the clicks out to other sites (from
  // appliedpsychometrics.org, to LoveIQ: the reason it exists). Losing them must not lose the
  // daily and weekly traffic.
  const topPages = new Map<string, Map<string, number>>();
  const linkClicks = new Map<string, Map<string, number>>();
  let extrasRead = false;
  try {
    for (const r of await runGa4Report(
      token,
      site.propertyId,
      {
        dateRanges,
        dimensions: [{ name: "yearMonth" }, { name: "pagePath" }],
        metrics: [{ name: "screenPageViews" }],
        limit: 10_000,
      },
      isOutOfTime,
      extras
    )) {
      const month = ga4Month(r.dimensionValues?.[0]?.value ?? "");
      const page = topPages.get(month) ?? new Map<string, number>();
      page.set(r.dimensionValues?.[1]?.value ?? "(not set)", num(r.metricValues?.[0]?.value));
      topPages.set(month, page);
    }
    for (const r of await runGa4Report(
      token,
      site.propertyId,
      {
        dateRanges,
        dimensions: [{ name: "yearMonth" }, { name: "linkDomain" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "click" } } },
        limit: 10_000,
      },
      isOutOfTime,
      extras
    )) {
      const month = ga4Month(r.dimensionValues?.[0]?.value ?? "");
      const domain = r.dimensionValues?.[1]?.value;
      if (!domain || domain === "(not set)") continue;
      const clicks = linkClicks.get(month) ?? new Map<string, number>();
      clicks.set(domain, (clicks.get(domain) ?? 0) + num(r.metricValues?.[0]?.value));
      linkClicks.set(month, clicks);
    }
    extrasRead = true;
  } catch (err) {
    logger.warn({ err }, "brain-ingest corporate: top pages or link clicks unavailable");
  }

  // Search Console. Its failure is held until the traffic rows are written, then rethrown,
  // so a bad night still records the visits and still alerts -- and skips the sweep, which
  // would otherwise delete the search rows this run could not rewrite.
  let searchError: unknown = null;
  let searchDays: GscRow[] = [];
  let searchQueries: GscRow[] = [];
  try {
    const body = { startDate: site.since, endDate: today };
    searchDays = await queryGsc(
      token,
      site.searchSite,
      { ...body, dimensions: ["date"], rowLimit: 5000 },
      isOutOfTime,
      search
    );
    searchQueries = await queryGsc(
      token,
      site.searchSite,
      { ...body, dimensions: ["date", "query"], rowLimit: 5000 },
      isOutOfTime,
      search
    );
  } catch (err) {
    searchError = err;
  }

  const rows: BrainRow[] = [];
  const row = (
    sourceId: string,
    title: string,
    body: string,
    meta: Record<string, unknown>,
    periodEnd: string
  ) =>
    rows.push({
      source: SOURCE,
      source_id: site.idPrefix + sourceId,
      title,
      url: null,
      body,
      meta: { site: site.name, ...meta },
      updated_at: stampedAt,
      period_end: periodEnd,
    });

  const writeTraffic = !traffic.truncated;
  const writeMonths = writeTraffic && extrasRead && !extras.truncated;
  const writeSearch = !searchError && !search.truncated;

  for (const [day, t] of writeTraffic ? days : []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const label = `${longDate(day)} (${day})${day === today ? ", so far" : ""}`;
    row(
      `ga4-day:${day}`,
      `${site.name} website traffic — ${longDate(day)}`,
      renderTraffic(site, label, t),
      { grain: "day", day, sessions: t.sessions, users: t.users },
      day
    );
  }
  for (const [week, t] of writeTraffic ? weeks : []) {
    if (!/^\d{4}-W\d{2}$/.test(week)) continue;
    const anyDay = [...days.keys()].find((d) => isoWeek(d) === week);
    if (!anyDay) continue;
    const { first, last } = isoWeekBounds(anyDay);
    const label = `week of ${longDate(first)} to ${longDate(last)} (${week})${last >= today ? ", so far" : ""}`;
    row(
      `ga4-week:${week}`,
      `${site.name} website traffic — week of ${longDate(first)}`,
      renderTraffic(site, label, t),
      { grain: "week", week, sessions: t.sessions, users: t.users },
      last < today ? last : today
    );
  }
  for (const [month, t] of writeMonths ? months : []) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const last = monthEnd(month);
    const label = `${longMonth(month)} (${month})${last >= today ? ", so far" : ""}`;
    const pages = topPages.get(month);
    const clicks = linkClicks.get(month);
    row(
      `ga4-month:${month}`,
      `${site.name} website traffic — ${longMonth(month)}`,
      renderTraffic(
        site,
        label,
        t,
        [
          pages?.size
            ? `Most-viewed pages: ${listOf(pages, 8, (n) => (n === 1 ? " view" : " views"))}`
            : null,
          `Clicks out to other websites: ${clicks?.size ? listOf(clicks, 8) : "none recorded"}`,
        ].filter((l): l is string => Boolean(l))
      ),
      { grain: "month", month, sessions: t.sessions, users: t.users },
      last < today ? last : today
    );
  }

  const searchByDay = new Map<string, Search>();
  const searchByWeek = new Map<string, Search>();
  const searchByMonth = new Map<string, Search>();
  const blank = (): Search => ({
    clicks: 0,
    impressions: 0,
    positionWeighted: 0,
    queries: new Map(),
  });
  for (const r of searchDays) {
    const day = r.keys?.[0];
    if (!day || (!r.clicks && !r.impressions)) continue;
    for (const [into, key] of [
      [searchByDay, day],
      [searchByWeek, isoWeek(day)],
      [searchByMonth, day.slice(0, 7)],
    ] as const) {
      const s = into.get(key) ?? blank();
      addSearch(s, r);
      into.set(key, s);
    }
  }
  for (const r of searchQueries) {
    const [day, query] = r.keys ?? [];
    if (!day || !query) continue;
    for (const [into, key] of [
      [searchByDay, day],
      [searchByWeek, isoWeek(day)],
      [searchByMonth, day.slice(0, 7)],
    ] as const) {
      const s = into.get(key);
      if (s) s.queries.set(query, (s.queries.get(query) ?? 0) + (r.impressions ?? 0));
    }
  }
  for (const [day, s] of writeSearch ? searchByDay : []) {
    row(
      `gsc-day:${day}`,
      `${site.name} Google searches — ${longDate(day)}`,
      renderSearch(site, `${longDate(day)} (${day})`, s),
      { grain: "day", day, clicks: s.clicks, impressions: s.impressions },
      day
    );
  }
  for (const [week, s] of writeSearch ? searchByWeek : []) {
    const anyDay = [...searchByDay.keys()].find((d) => isoWeek(d) === week);
    if (!anyDay) continue;
    const { first, last } = isoWeekBounds(anyDay);
    row(
      `gsc-week:${week}`,
      `${site.name} Google searches — week of ${longDate(first)}`,
      renderSearch(site, `week of ${longDate(first)} to ${longDate(last)} (${week})`, s),
      { grain: "week", week, clicks: s.clicks, impressions: s.impressions },
      last < today ? last : today
    );
  }
  for (const [month, s] of writeSearch ? searchByMonth : []) {
    const last = monthEnd(month);
    row(
      `gsc-month:${month}`,
      `${site.name} Google searches — ${longMonth(month)}`,
      renderSearch(site, `${longMonth(month)} (${month})`, s),
      { grain: "month", month, clicks: s.clicks, impressions: s.impressions },
      last < today ? last : today
    );
  }

  return { rows, complete: writeTraffic && writeMonths && writeSearch, searchError };
}
