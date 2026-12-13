import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { googleAdsSearch } from "@shared/http/google-ads";
import {
  GA4_SCOPE,
  SEARCH_CONSOLE_SCOPE,
  getGoogleAccessToken,
  googleCredentialShape,
  googleScopeHint,
  isGoogleConfigured,
} from "@shared/http/google-oauth";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";
import { isoWeek, longDate, longMonth, monthEnd } from "./analytics";
import { supabaseFetch } from "@features/admin/server/supabase";
import {
  recordSweep,
  shouldSweep,
  sweepStale,
  touchChunks,
  upsertChunks,
  type BrainRow,
  type IngestResult,
} from "./upsert";

/**
 * GA4 and Search Console, as dated daily facts.
 *
 * WHAT THIS ADDS THAT OUR OWN DATABASE CANNOT. `funnel_event.utm_source` already
 * measures Google traffic, and conversion and revenue only exist in our tables
 * anyway — so `analytics.ts` covers most questions. The two things genuinely
 * unavailable first-party are SEARCH QUERIES (what people typed to find us,
 * Search Console) and AD SPEND (what a click cost, GA4 when Google Ads is
 * linked). Those are the reason this file exists.
 *
 * AD SPEND COMES THROUGH GA4. When the Ads account is linked to GA4 — ours is —
 * the same GA4 credential exposes `advertiserAdCost`, `advertiserAdClicks` and
 * `advertiserAdImpressions`, which are the numbers anyone actually asks about.
 * Only each campaign's conversions need the Google Ads API itself (the admin's
 * campaign table, `meta.ads_campaigns`). Each enrichment is kept SEPARATE and
 * best-effort so one of them failing cannot cost us the core traffic numbers.
 *
 * EVERY PIECE DEGRADES ALONE. No credentials, no property id, no site: skip and
 * say so. Search Console failing must not cost us the GA4 numbers.
 *
 * DATES ARE SPELLED OUT for the same measured reason as `analytics.ts`: nobody
 * asks a question containing the string "2026-08", so a chunk that only carries
 * the ISO form is unreachable by "what did we spend on ads in August".
 *
 * THREE GRAINS, ALSO FOR THE SAME MEASURED REASON. Daily rows alone could not
 * answer "how much did we spend on Google Ads in August and what did we earn" —
 * retrieval returned a single day and the model correctly refused to guess a
 * monthly total from it. Weekly and monthly rows are pre-totalled so the answer
 * is read rather than computed.
 *
 * SEARCH CONSOLE RATES ARE RECOMPUTED, NOT AVERAGED. Click-through rate over a
 * month is total clicks over total impressions, and average position must be
 * weighted by impressions — averaging daily percentages or positions lets a
 * single quiet day with one lucky impression drag the month around.
 */

/**
 * THE NIGHTLY WINDOW, not the corpus depth.
 *
 * This used to be the whole story at 90 days, which meant GA4 and Search Console
 * held exactly 90 days and silently dropped the 91st — the corpus started
 * 2026-05-30 while our own funnel data goes back to 2026-03-24.
 *
 * Simply widening it does not work. The Search Console `date x query` report is
 * one row per query per day; over 16 months that is tens of thousands of rows
 * against a 15-second paging budget, and a truncated report is not an error, so
 * it would quietly lose the query breakdown for arbitrary days.
 *
 * So depth and freshness are separated, the same way the Notion ingester does it:
 * fetch only the recent days each night, and `touchChunks` everything older so
 * the sweep keeps it. Depth comes from one explicit backfill (`backfillDays`),
 * and persists because touching confirms it.
 *
 * 10 days, because GA4 finalises in ~48h and Search Console lags ~2 days and can
 * still revise: anything inside that window may change and must be re-read.
 */
const DAYS = 10;

/**
 * How far back a BACKFILL reaches. 16 months is Search Console's hard API limit;
 * GA4 is bounded by its own retention setting and simply returns fewer days.
 */
export const BACKFILL_DAYS = 480;
const GA4_SOURCE = "ga4";
const GSC_SOURCE = "gsc";
const TIMEOUT_MS = 15_000;

function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * Expand a fetch window backwards so it starts on the first day of the ISO week
 * AND the calendar month its raw start falls in.
 *
 * Weekly and monthly chunks are TOTALLED FROM THE FETCHED ROWS. A window that
 * begins mid-period therefore produces an aggregate covering only that slice, and
 * then overwrites the complete one an earlier backfill wrote. Measured against
 * production on 2026-08-28: the August monthly chunk held 23 clicks / 330
 * impressions from an 18–26 August slice, while August's own daily chunks summed
 * to 70 / 1,271 — a 67% understatement on exactly the number someone asks the
 * brain for, with `meta.month` still claiming "August".
 *
 * Widening costs at most ~30 extra days per run. It also fixes the harder case:
 * on the 1st–9th the 10-day window straddles a month boundary and rewrites the
 * PREVIOUS, already-complete month from a handful of days.
 */
export function windowCoveringWholePeriods(windowDays: number, today: Date = new Date()): number {
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - windowDays);

  const monthStart = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1);

  // ISO weeks start Monday; getUTCDay() is Sunday-based, so rotate it.
  const weekStart = new Date(start);
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));

  const earliest = Math.min(monthStart, weekStart.getTime());

  // Diff whole UTC DAYS, not instants. `today` carries a time-of-day (the cron
  // fires at 04:47), so a raw millisecond difference rounds up and lands the
  // window one day BEFORE the 1st — which would rebuild the previous, complete
  // month from that single trailing day and recreate this very bug one month
  // back, every night.
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const days = Math.round((todayUtc - earliest) / 86_400_000);
  return Math.max(windowDays, days);
}

interface AdDay {
  cost: number;
  clicks: number;
  impressions: number;
  /** Campaign name to spend, so a grain can report where the money went. */
  campaigns: Map<string, number>;
}

/** One channel's day (`meta.channels`), the admin's sessions_daily table. */
interface ChannelDay {
  sessions: number;
  users: number;
  new_users: number;
  engaged_sessions: number;
  /** Seconds in the foreground, summed: over sessions, the average per session. */
  engagement_s: number;
}

/** One Google Ads campaign's day (`meta.ads_campaigns`), the admin's campaign_daily table. */
interface CampaignDay {
  name: string;
  impressions: number;
  clicks: number;
  /** Euros, to the cent. */
  cost: number;
  conversions: number;
}

/**
 * Each Google Ads campaign's day, by campaign id, from the Ads API itself: GA4's link carries
 * cost, clicks and impressions but not the conversions Google attributes to a campaign. Only
 * campaigns that showed, were clicked or cost something. Null when there is no token.
 */
async function adsCampaignsByDay(
  from: string,
  to: string,
  oidcToken?: string | null
): Promise<Map<string, Record<string, CampaignDay>> | null> {
  const rows = await googleAdsSearch<{
    customer?: { currencyCode?: string };
    segments?: { date?: string };
    campaign?: { id?: string; name?: string };
    metrics?: { impressions?: string; clicks?: string; costMicros?: string; conversions?: number };
  }>(
    "SELECT customer.currency_code, segments.date, campaign.id, campaign.name, metrics.impressions, " +
      "metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign " +
      `WHERE segments.date BETWEEN '${from}' AND '${to}'`,
    // A slow answer must not hold up the cron: the next run, 15 minutes on, asks again.
    { oidcToken, timeoutMs: 10_000 }
  );
  if (!rows) return null;
  // The table says euros, and no rate is invented here.
  const currency = rows.find((r) => r.customer?.currencyCode)?.customer?.currencyCode;
  if (currency && currency !== "EUR") throw new Error(`Google Ads reports in ${currency}`);
  const byDay = new Map<string, Record<string, CampaignDay>>();
  for (const r of rows) {
    const day = r.segments?.date;
    const id = r.campaign?.id;
    const impressions = num(r.metrics?.impressions);
    const clicks = num(r.metrics?.clicks);
    const micros = num(r.metrics?.costMicros);
    if (!day || !id || (!impressions && !clicks && !micros)) continue;
    const forDay = byDay.get(day) ?? {};
    forDay[id] = {
      name: r.campaign?.name ?? "",
      impressions,
      clicks,
      cost: Math.round(micros / 10_000) / 100,
      conversions: Math.round(num(r.metrics?.conversions) * 100) / 100,
    };
    byDay.set(day, forDay);
  }
  return byDay;
}

/** A day chunk's two breakdowns and its ad figures, as stored. */
type Breakdowns = {
  channels?: unknown;
  ads_campaigns?: unknown;
  ad_cost?: unknown;
  ad_clicks?: unknown;
  ad_impressions?: unknown;
};

/**
 * The breakdowns and ad figures the day chunks already hold, from `fromDay` on, for the days a
 * run's answers leave out. Empty when they cannot be read: the day then goes without, which
 * reads as unknown, never as zero.
 */
async function storedBreakdowns(fromDay: string | undefined): Promise<Map<string, Breakdowns>> {
  const kept = new Map<string, Breakdowns>();
  if (!fromDay) return kept;
  try {
    const res = await supabaseFetch(
      `/rest/v1/brain_chunk?select=day:meta->>day,channels:meta->channels,ads_campaigns:meta->ads_campaigns,ad_cost:meta->ad_cost,ad_clicks:meta->ad_clicks,ad_impressions:meta->ad_impressions&source=eq.ga4&meta->>grain=eq.day&period_end=gte.${fromDay}&order=period_end.asc&limit=1000`
    );
    const rows = res.ok ? ((await res.json()) as Array<Breakdowns & { day?: unknown }>) : null;
    if (!Array.isArray(rows)) throw new Error(`status ${res.status}`);
    for (const r of rows) if (typeof r.day === "string") kept.set(r.day, r);
  } catch (err) {
    logger.warn({ err }, "brain-ingest ga4: could not read the stored breakdowns to keep them");
  }
  return kept;
}

/**
 * Set by runGa4Report and queryGsc when they stop before the last page: the time budget,
 * the paging budget or the page ceiling. They return the rows they have rather than throw,
 * so a caller that sweeps must ask, or it deletes whatever the missing pages would have kept.
 */
export interface ReportOutcome {
  truncated: boolean;
}

export interface Ga4Row {
  dimensionValues?: Array<{ value?: string }>;
  metricValues?: Array<{ value?: string }>;
}

/** Page ceiling, so a bad request cannot walk forever. 20 x 5,000 = 100,000 rows. */
const MAX_PAGES = 20;

/**
 * Wall-clock ceiling per report.
 *
 * MAX_PAGES alone is not a time bound: 20 pages x a 15s per-request timeout is
 * 300s, and the cron function's `maxDuration` is 60. Only the Jira ingester was
 * given the run's time budget, so a slow GA4 report could burn the whole function
 * and be killed before `recordCronRun` wrote anything at all.
 */
const PAGING_BUDGET_MS = 15_000;

/**
 * One GA4 report, PAGED TO COMPLETION.
 *
 * A single request silently returns at most `limit` rows and nothing in the
 * response body looks like an error. The ad-cost report asks for
 * (date x sessionCampaignName) over 90 days, which is 90 x however many campaigns
 * ran — past the limit, Google just stops, so `Google Ads spend` was understated
 * with no warning, and that figure feeds `Net` and `Cost per paying customer`.
 * `rowCount` is the true total, so it is the loop's terminating condition.
 */
export async function runGa4Report(
  token: string,
  propertyId: string,
  body: Record<string, unknown>,
  isOutOfTime: () => boolean = () => false,
  outcome?: ReportOutcome
): Promise<Ga4Row[]> {
  const pageSize = typeof body.limit === "number" ? body.limit : 10_000;
  const all: Ga4Row[] = [];
  let offset = 0;
  const startedAt = Date.now();

  // Stable order is REQUIRED for offset paging; without it Google may return a row
  // twice across pages and ad spend would be DOUBLE-COUNTED.
  //
  // Ordering on the leading dimension alone is not a total order: the two reports
  // that can actually page are (date x sessionDefaultChannelGroup) and
  // (date x sessionCampaignName), so rows within one date stayed unordered and a
  // page boundary landing inside a date group could still repeat or skip a row.
  // Ordering on every dimension makes it total.
  const dimensionNames = Array.isArray(body.dimensions)
    ? body.dimensions
        .map((d) => (d as { name?: string } | undefined)?.name)
        .filter((n): n is string => Boolean(n))
    : [];
  const orderBys = dimensionNames.length
    ? dimensionNames.map((name) => ({ dimension: { dimensionName: name } }))
    : undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    // BEFORE, not after. Checking only after a page returned meant a report could
    // overshoot its own budget by a full request timeout — measured, 29.8s inside
    // a "15s" budget. And the run-level clock matters more than the per-report
    // one: 3 GA4 reports plus 2 GSC queries at 15s each is an 85s floor against a
    // 60s function limit, so without this a slow Google kills the function and
    // `recordCronRun` never writes at all.
    // PAGE 0 ALWAYS FIRES. Applying the clock here returned an EMPTY report
    // instead of one full page of real data — and because the core report had
    // already produced rows, the ingester reported `rows > 0` with no `skipped`
    // and no throw: no alert, `status: "success"`, `{ok: true}`. The chunks were
    // then rewritten WITHOUT `ad_cost`, the sweep persisted them, and every
    // money line in the corpus disappeared for every period. The run-level
    // refusal now happens once, up front, where it can be reported as a skip.
    if (page > 0 && (isOutOfTime() || Date.now() - startedAt > PAGING_BUDGET_MS)) {
      logger.warn(
        { got: all.length, dimensions: body.dimensions },
        "GA4 report stopped early on the time budget — figures derived from it are incomplete"
      );
      if (outcome) outcome.truncated = true;
      return all;
    }

    const res = await fetchWithTimeout(
      `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          limit: pageSize,
          offset,
          ...(orderBys ? { orderBys } : {}),
        }),
        timeoutMs: TIMEOUT_MS,
      }
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 400);
      const hint = googleScopeHint(res.status, detail, GA4_SCOPE);
      throw new Error(hint ?? `GA4 runReport failed (${res.status}): ${detail}`);
    }
    const json = (await res.json()) as { rows?: Ga4Row[]; rowCount?: number };
    const rows = json.rows ?? [];
    all.push(...rows);

    // `rowCount` IS THE AUTHORITY WHEN PRESENT. It is documented as the total rows
    // in the query result, independent of `limit` and `offset`. Checking the short
    // page first was wrong in the other direction: a 1-row page against
    // `rowCount: 900` stopped the loop and dropped 899 rows with no warning. The
    // short page is only the fallback for when Google omits the count.
    const total = typeof json.rowCount === "number" ? json.rowCount : null;
    if (rows.length === 0) return all;
    if (total !== null ? all.length >= total : rows.length < pageSize) return all;
    offset += rows.length;

    if (Date.now() - startedAt > PAGING_BUDGET_MS) {
      logger.warn(
        { got: all.length, total, dimensions: body.dimensions },
        "GA4 report hit the paging time budget — figures derived from it are incomplete"
      );
      if (outcome) outcome.truncated = true;
      return all;
    }

    if (page === MAX_PAGES - 1) {
      // Never truncate silently: say what was dropped.
      logger.warn(
        { got: all.length, total, dimensions: body.dimensions },
        "GA4 report hit the page ceiling — figures derived from it are incomplete"
      );
      if (outcome) outcome.truncated = true;
    }
  }
  return all;
}

/** `YYYYMMDD` (GA4's `date` dimension) to `YYYY-MM-DD`. */
export function ga4Date(raw: string): string {
  return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
}

export function num(v: string | number | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * A PARTIAL FETCH MUST NOT OVERWRITE A COMPLETE AGGREGATE.
 *
 * The nightly window is 10 days (see DAYS) and older rows are KEPT by `touchChunks`
 * rather than refetched — but the weekly and monthly rows were rebuilt from whatever
 * days that window happened to contain, and written straight over the correct ones.
 *
 * Measured 2026-09-11, and severe. The window covered 1-11 September plus the boundary
 * day 31 August, so `monthly:2026-08` was rewritten from that ONE day: 215 sessions and
 * EUR 34.47, against the real 3,530 and EUR 1,252.97 that its own 31 daily rows still
 * summed to — understated sixteenfold. The label read "whole month", because the only
 * check was `lastDay >= monthEnd` and 31 August IS the month end. A single day was
 * published as August's total, and the campaign breakdown for the month vanished with it.
 *
 * It recurs every month, for whichever period the window straddles.
 *
 * The rule: write a period's aggregate only when this fetch covered the period from its
 * first day, or when the period is still RUNNING — where partial is the honest answer and
 * is labelled "so far". Otherwise leave the row alone; the touch keeps the complete one.
 * A backfill has a window wide enough that every period passes.
 */
function periodIsComplete(
  periodFirstDay: string,
  periodLastDay: string,
  windowStart: string,
  today: string
): boolean {
  return windowStart <= periodFirstDay && periodLastDay <= today;
}

/** Monday of the ISO week containing `day`, and the Sunday that ends it. */
export function isoWeekBounds(day: string): { first: string; last: string } {
  const d = new Date(`${day}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7; // Monday = 0
  const mon = new Date(d.getTime() - shift * 86_400_000);
  const sun = new Date(mon.getTime() + 6 * 86_400_000);
  return { first: mon.toISOString().slice(0, 10), last: sun.toISOString().slice(0, 10) };
}

export async function ingestGa4(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false,
  windowDays: number = DAYS,
  /** Vercel's per-request identity token; see readVercelOidcToken(). */
  oidcToken?: string | null
): Promise<IngestResult> {
  const propertyId = process.env.GA4_PROPERTY_ID;
  if (!propertyId) return { source: GA4_SOURCE, rows: 0, swept: 0, skipped: "ga4-no-property-id" };

  // TWO DIFFERENT THINGS, AND ONLY ONE IS WORTH WAKING SOMEONE FOR.
  // `getGoogleAccessToken()` returns null both when the env vars are unset (a
  // deliberate state) and when the token exchange FAILS — a revoked refresh
  // token, a changed password, a network error. Collapsing them into one
  // `google-not-configured` meant the cron stayed silent for the fault case, so
  // GA4 and Search Console could freeze indefinitely while the brain kept
  // answering from stale ad spend and nobody was told. `isGoogleConfigured()`
  // already existed as exactly this discriminator and was called from nowhere.
  // ALREADY OUT OF TIME BEFORE THE FIRST REQUEST. The clock check inside the
  // paging loop skipped page 0, so every report still fired one request no matter
  // what — five reports at a 15s timeout is a 75s floor against a 60s function
  // limit, and being killed there means `recordCronRun` never writes at all.
  // Reported as a skip so the cron alerts instead of recording a silent success.
  if (isOutOfTime()) {
    return { source: GA4_SOURCE, rows: 0, swept: 0, skipped: "ga4-time-budget" };
  }
  if (!isGoogleConfigured()) {
    return { source: GA4_SOURCE, rows: 0, swept: 0, skipped: "google-not-configured" };
  }
  const token = await getGoogleAccessToken(Date.now(), oidcToken);
  if (!token) {
    return {
      source: GA4_SOURCE,
      rows: 0,
      swept: 0,
      skipped: `google-token-unavailable(${googleCredentialShape(oidcToken)})`,
    };
  }

  // Widened so every weekly/monthly total this run writes covers a WHOLE period.
  const fetchDays = windowCoveringWholePeriods(windowDays);
  /**
   * ENDS AT TODAY, not yesterday. GA4 serves intraday data — probed live on
   * 2026-08-29 it returned 45 sessions for that same morning — so stopping at
   * yesterday meant "how many visitors today" was unanswerable from the corpus
   * until the following night. Today's row is PARTIAL and is labelled as such
   * below; it is rewritten on every run until the day closes.
   *
   * (Search Console is the opposite and genuinely lags: its newest available day
   * on 2026-08-29 was 2026-08-26, so nothing there is gained by asking sooner.)
   */
  const windowFrom = isoDaysAgo(fetchDays);
  /**
   * AN ABSOLUTE START DATE, because `NdaysAgo` is not resolved where we count.
   *
   * Everything above counts UTC days. GA4 resolves a relative date in the PROPERTY's
   * timezone, which is ahead of UTC — so for the hours between the property rolling
   * over and UTC doing the same, GA4's "today" is already tomorrow and `NdaysAgo` lands
   * one day LATER than intended, cutting the first day off the month.
   *
   * Measured in production 2026-09-20: `daily:2026-09-01` was last written at 21:52 UTC
   * and every later chunk at 22:37, because the 22:37 run's window began on the 2nd.
   * `monthly:2026-09` then read 6,404 sessions while September's own daily chunks summed
   * to 6,508 — exactly the 104 of 1 September. The same run had already created
   * `daily:2026-09-21`, which GA4 only returns once ITS day has rolled over. Every
   * COMPLETED month checked out, so this bites the current month, nightly.
   *
   * Widening the day count instead does not work: the snap to the 1st absorbs an extra
   * day, and forcing one past it starts the window on the last day of the previous month
   * — rebuilding that complete month from a single trailing day, which is the bug the
   * widening exists to prevent. The ambiguity has to go, not be compensated for.
   *
   * `endDate` stays relative on purpose: "today" in the property's own timezone is
   * exactly the intraday row we want, and it has no start-of-month to fall off.
   */
  const dateRanges = [{ startDate: windowFrom, endDate: "today" }];

  // Each campaign's day from Google Ads, asked now and read after the GA4 reports, so it runs
  // beside them. Best-effort like every enrichment: it never costs the GA4 numbers or `ad_cost`.
  const adsRead = isOutOfTime()
    ? Promise.resolve(null)
    : adsCampaignsByDay(windowFrom, reportingDay(), oidcToken).catch((err: unknown) => {
        logger.warn({ err }, "brain-ingest ga4: Google Ads campaigns unavailable");
        return null;
      });

  const core = await runGa4Report(
    token,
    propertyId,
    {
      dateRanges,
      dimensions: [{ name: "date" }],
      metrics: [
        { name: "sessions" },
        { name: "totalUsers" },
        { name: "newUsers" },
        { name: "screenPageViews" },
        { name: "engagedSessions" },
      ],
      limit: 400,
    },
    isOutOfTime
  );

  /**
   * The last day GA4 ACTUALLY RETURNED, not the last day we asked for.
   *
   * `isoDaysAgo(1)` was a UTC guess at what `endDate: "yesterday"` means, but GA4
   * resolves "yesterday" in the PROPERTY's timezone. For a property west of UTC
   * the guess is a day later than the data, so the recorded window over-claimed
   * coverage, the funnel rollup then saw 100%, and a net profit was published with
   * no caveat while a day of spend was missing — the exact defect the window was
   * added to close. Taking the maximum date Google sent removes the timezone
   * assumption entirely: it is ground truth about what exists.
   *
   * (An interior day with no traffic is spanned by [from, to] and so cannot
   * shorten the window; only a trailing zero-traffic day could, which for a site
   * running ~300 sessions a day does not happen.)
   */
  const windowTo =
    core
      .map((r) => ga4Date(r.dimensionValues?.[0]?.value ?? ""))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .pop() ?? null;

  // Channel mix and ad spend are enrichment: a failure here must not lose the
  // core numbers, and ad metrics 400 outright on a property with no linked Ads
  // account.
  // Counts per day rather than pre-rendered strings: weekly and monthly grains
  // sum these, and summing a map is correct where re-parsing prose is not.
  const channelCounts = new Map<string, Map<string, number>>();
  try {
    const rows = await runGa4Report(
      token,
      propertyId,
      {
        dateRanges,
        dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "sessions" }],
        limit: 2000,
      },
      isOutOfTime
    );
    for (const r of rows) {
      const day = ga4Date(r.dimensionValues?.[0]?.value ?? "");
      const channel = r.dimensionValues?.[1]?.value ?? "unknown";
      const sessions = num(r.metricValues?.[0]?.value);
      if (!day || sessions <= 0) continue;
      const forDay = channelCounts.get(day) ?? new Map<string, number>();
      forDay.set(channel, (forDay.get(channel) ?? 0) + sessions);
      channelCounts.set(day, forDay);
    }
  } catch (err) {
    logger.warn({ err }, "brain-ingest ga4: channel breakdown unavailable");
  }

  /**
   * Each channel's day in full, for the admin's sessions_daily table. ITS OWN REQUEST, not
   * more metrics on the one above, because that one writes the body: user counts can make GA4
   * withhold a small channel's row (thresholding), and a metric it refused would fail the
   * request, and either would change the body and re-embed it. Null when it failed or was cut
   * short: a partial breakdown would read as complete.
   */
  let channelDays: Map<string, Record<string, ChannelDay>> | null = null;
  try {
    const outcome: ReportOutcome = { truncated: false };
    const rows = await runGa4Report(
      token,
      propertyId,
      {
        dateRanges,
        dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }],
        metrics: [
          { name: "sessions" },
          // Active users, as the design's table defines its users (GA4's own "Users").
          { name: "activeUsers" },
          { name: "newUsers" },
          { name: "engagedSessions" },
          { name: "userEngagementDuration" },
        ],
        limit: 2000,
      },
      isOutOfTime,
      outcome
    );
    if (!outcome.truncated) {
      channelDays = new Map();
      for (const r of rows) {
        const day = ga4Date(r.dimensionValues?.[0]?.value ?? "");
        if (!day) continue;
        const [sessions = 0, users = 0, newUsers = 0, engaged = 0, seconds = 0] = (
          r.metricValues ?? []
        ).map((m) => num(m.value));
        const forDay = channelDays.get(day) ?? {};
        forDay[r.dimensionValues?.[1]?.value ?? "unknown"] = {
          sessions,
          users,
          new_users: newUsers,
          engaged_sessions: engaged,
          engagement_s: seconds,
        };
        channelDays.set(day, forDay);
      }
    }
  } catch (err) {
    logger.warn({ err }, "brain-ingest ga4: channel table unavailable");
  }

  // Ad spend. The date dimension ALONE is rejected: GA4 answers
  //   400 "Please add sessionCampaignName to make the request compatible"
  // because advertiser cost metrics are campaign-scoped and cannot be reported
  // against a bare date. So the campaign dimension is required, and the rows come
  // back per (day, campaign) — which is better anyway, since "what is Performance
  // Max costing us" is a question someone will actually ask.
  //
  // Still best-effort: a property with no linked Google Ads account returns
  // nothing, and that must not cost us the core numbers above.
  const ads = new Map<string, AdDay>();
  /**
   * The last day the AD report itself covers — not the traffic report's.
   *
   * These are two separate requests with separate limits, separate paging and
   * their own try/catch, and the recorded window was taken from the CORE report
   * while being spent on caveating the AD figures. With the ad report truncated
   * to 10 of 31 days, the chunk published `Net: EUR 519.00` against a true
   * -1581, with no INCOMPLETE line at all — the May-2026 defect through a
   * different door. `orderBys` makes it sharper, not safer: date-ascending means
   * truncation deterministically drops the most RECENT days.
   *
   * Null means "do not trust this at all", which the rollup reads as zero
   * coverage and withholds every derived figure.
   */
  let adReportComplete = true;
  try {
    const rows = await runGa4Report(
      token,
      propertyId,
      {
        dateRanges,
        dimensions: [{ name: "date" }, { name: "sessionCampaignName" }],
        metrics: [
          { name: "advertiserAdCost" },
          { name: "advertiserAdClicks" },
          { name: "advertiserAdImpressions" },
        ],
        limit: 5000,
      },
      isOutOfTime
    );
    for (const r of rows) {
      const day = ga4Date(r.dimensionValues?.[0]?.value ?? "");
      const campaign = r.dimensionValues?.[1]?.value ?? "";
      const cost = num(r.metricValues?.[0]?.value);
      const clicks = num(r.metricValues?.[1]?.value);
      const impressions = num(r.metricValues?.[2]?.value);
      if (!day || (!cost && !clicks && !impressions)) continue;

      const entry = ads.get(day) ?? { cost: 0, clicks: 0, impressions: 0, campaigns: new Map() };
      entry.cost += cost;
      entry.clicks += clicks;
      entry.impressions += impressions;
      if (campaign && campaign !== "(not set)" && cost > 0) {
        entry.campaigns.set(campaign, (entry.campaigns.get(campaign) ?? 0) + cost);
      }
      ads.set(day, entry);
    }

    // A report that came back exactly full was probably cut off. Treating it as
    // complete is the failure this whole block exists to prevent.
    if (rows.length >= 5000) {
      adReportComplete = false;
      logger.warn({ rows: rows.length }, "brain-ingest ga4: ad report looks truncated");
    }
  } catch (err) {
    // Expected and harmless when Google Ads is not linked to this property.
    adReportComplete = false;
    logger.info({ err }, "brain-ingest ga4: no linked Google Ads data");
  }
  // TIED TO THE TRAFFIC WINDOW, NOT TO THE LAST DAY WITH AD ACTIVITY.
  //
  // Deriving it from ad rows meant that PAUSING ADS shrank the window — GA4 omits
  // all-zero rows, so four quiet days read as four days of unknown spend, and the
  // chunk printed "there is no net figure for the WHOLE period" about days whose
  // spend we knew perfectly well was zero. Measured: a true net of +3730 was
  // published as "-270 over 3 days".
  //
  // The ad report asks for the same date range as the traffic report, so when it
  // completes its coverage IS the traffic window. Null only when it did not
  // complete, which is the one case the figures cannot be trusted.
  const adWindowTo = adReportComplete ? windowTo : null;

  interface Ga4Totals {
    sessions: number;
    users: number;
    newUsers: number;
    views: number;
    engaged: number;
    adCost: number;
    adClicks: number;
    adImpressions: number;
    channels: Map<string, number>;
    campaigns: Map<string, number>;
    firstDay: string;
    lastDay: string;
  }

  const emptyTotals = (day: string): Ga4Totals => ({
    sessions: 0,
    users: 0,
    newUsers: 0,
    views: 0,
    engaged: 0,
    adCost: 0,
    adClicks: 0,
    adImpressions: 0,
    channels: new Map(),
    campaigns: new Map(),
    firstDay: day,
    lastDay: day,
  });

  const addInto = (t: Ga4Totals, day: string, m: number[], ad?: AdDay): Ga4Totals => {
    const [sessions = 0, users = 0, newUsers = 0, views = 0, engaged = 0] = m;
    t.sessions += sessions;
    t.users += users;
    t.newUsers += newUsers;
    t.views += views;
    t.engaged += engaged;
    if (ad) {
      t.adCost += ad.cost;
      t.adClicks += ad.clicks;
      t.adImpressions += ad.impressions;
      for (const [name, cost] of ad.campaigns) {
        t.campaigns.set(name, (t.campaigns.get(name) ?? 0) + cost);
      }
    }
    for (const [name, n] of channelCounts.get(day) ?? []) {
      t.channels.set(name, (t.channels.get(name) ?? 0) + n);
    }
    if (day < t.firstDay) t.firstDay = day;
    if (day > t.lastDay) t.lastDay = day;
    return t;
  };

  const topOf = (m: Map<string, number>, unit: (n: number) => string, take = 6): string | null => {
    const entries = [...m.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return null;
    return entries
      .slice(0, take)
      .map(([name, n]) => `${name} ${unit(n)}`)
      .join(", ");
  };

  const renderGa4 = (period: string, t: Ga4Totals): string =>
    [
      `Period: ${period}`,
      `Sessions: ${t.sessions} · Users: ${t.users} · New users: ${t.newUsers}`,
      `Page views: ${t.views} · Engaged sessions: ${t.engaged}`,
      topOf(t.channels, (n) => String(n))
        ? `Channels: ${topOf(t.channels, (n) => String(n))}`
        : null,
      t.adCost || t.adClicks
        ? `Google Ads spend: EUR ${t.adCost.toFixed(2)} · ${t.adClicks} ad clicks · ${t.adImpressions} ad impressions`
        : null,
      topOf(t.campaigns, (n) => `EUR ${n.toFixed(2)}`, 5)
        ? `Ad campaigns: ${topOf(t.campaigns, (n) => `EUR ${n.toFixed(2)}`, 5)}`
        : null,
    ]
      .filter((l) => l !== null)
      .join("\n");

  const todayUtc = new Date().toISOString().slice(0, 10);
  const chunks: BrainRow[] = [];
  const ga4Weeks = new Map<string, Ga4Totals>();
  const ga4Months = new Map<string, Ga4Totals>();

  /**
   * Iterate the UNION of days that had traffic and days that had SPEND.
   *
   * This loop used to walk the traffic report alone and `continue` past any day
   * with no sessions and no users. GA4 omits a row entirely for such days, so a day
   * where money was spent but nobody arrived never reached `ads.get(day)` and its
   * cost was fetched and then silently thrown away — EUR 125.24 across seven days
   * (2026-04-25/26/27/29/30 and 2026-05-02/03, one of them EUR 90.03). Missing
   * spend understates cost and therefore OVERSTATES net profit, which is the
   * direction that actually misleads.
   */
  const trafficByDay = new Map<string, number[]>();
  for (const r of core) {
    const d = ga4Date(r.dimensionValues?.[0]?.value ?? "");
    if (d)
      trafficByDay.set(
        d,
        (r.metricValues ?? []).map((m) => num(m.value))
      );
  }
  /**
   * WHAT GOOGLE'S ANSWERS LEAVE OUT KEEPS WHAT THE DAY ALREADY HOLDS.
   *
   * `meta` is replaced whole on every write. A request that failed would strip its breakdown
   * from every day in the window; one that came back empty or short without failing strips the
   * days it left out (13 Dec 2026, 17:22 UTC: every day's ad spend gone for one 15-minute cycle,
   * the run logged as a success), and a covered day without its spend reads as EUR 0. So every
   * run reads the stored copy, and a day an answer left out keeps its spend and breakdowns, with
   * a warning. ponytail: a day whose spend Google later takes back keeps its last figure until it
   * leaves the window; read Google Ads' own cost beside GA4's if that ever matters.
   */
  const campaignDays = await adsRead;
  const kept = await storedBreakdowns(windowFrom);
  const keptDays: Record<"ad_cost" | "channels" | "ads_campaigns", string[]> = {
    ad_cost: [],
    channels: [],
    ads_campaigns: [],
  };
  for (const [day, s] of kept) {
    const [cost, clicks, impressions] = [s.ad_cost, s.ad_clicks, s.ad_impressions].map(
      (v) => Number(v) || 0
    );
    if (ads.has(day) || !(cost || clicks || impressions)) continue;
    ads.set(day, { cost: cost!, clicks: clicks!, impressions: impressions!, campaigns: new Map() });
    keptDays.ad_cost.push(day);
  }
  const allDays = [...new Set([...trafficByDay.keys(), ...ads.keys()])].sort();

  for (const day of allDays) {
    const metrics = trafficByDay.get(day) ?? [];
    const [sessions = 0, users = 0, newUsers = 0, , engaged = 0] = metrics;
    const channels = channelDays?.get(day) ?? kept.get(day)?.channels;
    const campaigns = campaignDays?.get(day) ?? kept.get(day)?.ads_campaigns;
    if (channelDays && !channelDays.has(day) && channels) keptDays.channels.push(day);
    if (campaignDays && !campaignDays.has(day) && campaigns) keptDays.ads_campaigns.push(day);
    const ad = ads.get(day);
    // Skip only a day that is empty on BOTH counts — no traffic and no spend.
    if (!sessions && !users && !ad) continue;

    const week = isoWeek(day);
    const month = day.slice(0, 7);
    ga4Weeks.set(week, addInto(ga4Weeks.get(week) ?? emptyTotals(day), day, metrics, ad));
    ga4Months.set(month, addInto(ga4Months.get(month) ?? emptyTotals(day), day, metrics, ad));

    const daily = addInto(emptyTotals(day), day, metrics, ad);
    chunks.push({
      source: GA4_SOURCE,
      source_id: `daily:${day}`,
      title: `Google Analytics — ${longDate(day)}`,
      url: null,
      body: renderGa4(
        `${longDate(day)} (${day})${day === todayUtc ? " — TODAY SO FAR, still accruing" : ""}`,
        daily
      ),
      meta: {
        grain: "day",
        day,
        sessions,
        users,
        new_users: newUsers,
        engaged_sessions: engaged,
        ...(ad ? { ad_cost: ad.cost, ad_clicks: ad.clicks, ad_impressions: ad.impressions } : {}),
        // The admin's sessions_daily and campaign_daily tables: left out when unknown or
        // empty, never written as {}.
        ...(channels ? { channels } : {}),
        ...(campaigns ? { ads_campaigns: campaigns } : {}),
        // The window this run ASKED for, not the days that came back. GA4 omits
        // zero-traffic days, so the analytics rollup cannot tell "no spend" from
        // "no data" without this — and it needs to, because it decides whether a
        // period's net profit is safe to publish.
        window_from: windowFrom,
        window_to: windowTo,
        // The AD report's own reach. `window_to` above describes the TRAFFIC
        // report; spending it on ad-spend caveats published a profit where the
        // truth was a loss.
        ad_window_to: adWindowTo,
      },
      updated_at: stampedAt,
      period_end: day,
    });
  }

  if (Object.values(keptDays).some((d) => d.length > 0)) {
    logger.warn(
      keptDays,
      "brain-ingest ga4: Google's answers left out days the stored copy holds; those days keep it"
    );
  }

  const windowStart = isoDaysAgo(windowDays);
  for (const [week, t] of ga4Weeks) {
    const wk = isoWeekBounds(t.lastDay);
    const wholeWeek = periodIsComplete(wk.first, wk.last, windowStart, todayUtc);
    // A finished week this fetch only partly covered: leave the complete row alone.
    if (!wholeWeek && wk.last < todayUtc) continue;
    const label = `week of ${longDate(t.firstDay)} to ${longDate(t.lastDay)}`;
    chunks.push({
      source: GA4_SOURCE,
      source_id: `weekly:${week}`,
      title: `Google Analytics — ${label}`,
      url: null,
      body: renderGa4(`${label} (${week})`, t),
      meta: { grain: "week", week, sessions: t.sessions, ad_cost: t.adCost },
      updated_at: stampedAt,
      period_end: t.lastDay,
    });
  }

  for (const [month, t] of ga4Months) {
    const wholeMonth = periodIsComplete(`${month}-01`, monthEnd(month), windowStart, todayUtc);
    // A finished month this fetch only partly covered: leave the complete row alone.
    if (!wholeMonth && monthEnd(month) < todayUtc) continue;
    const label = longMonth(month);
    chunks.push({
      source: GA4_SOURCE,
      source_id: `monthly:${month}`,
      title: `Google Analytics — ${label} (monthly total)`,
      url: null,
      body: renderGa4(
        `${label} — ${
          wholeMonth
            ? "whole month"
            : `month so far, ${longDate(t.firstDay)} to ${longDate(t.lastDay)}`
        } (${month})`,
        t
      ),
      meta: { grain: "month", month, sessions: t.sessions, ad_cost: t.adCost },
      updated_at: stampedAt,
      period_end: t.lastDay,
    });
  }

  const written = await upsertChunks(chunks);
  // Everything this run did not rewrite is older than the window and still true.
  // Without touching it, the sweep would delete the entire history every night
  // and the corpus would be permanently 10 days deep.
  // Once a day, not every 15 minutes: the touch below rewrites four indexes per
  // row, and GA4/GSC rows going stale is not urgent. See shouldSweep.
  const sweeping = await shouldSweep(GA4_SOURCE);
  if (sweeping) await recordSweep(GA4_SOURCE);
  const touched = await touchOlderChunks(
    GA4_SOURCE,
    chunks.map((c) => c.source_id),
    stampedAt,
    sweeping
  );
  const swept = sweeping ? await sweepStale(GA4_SOURCE, stampedAt, written + touched) : 0;
  return { source: GA4_SOURCE, rows: written + touched, swept };
}

export interface GscRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

/**
 * One Search Console query, PAGED TO COMPLETION via `startRow`.
 *
 * Worse than GA4's truncation in kind: the (date, query) report is ordered by
 * clicks, so cutting it off drops whole quiet days' query rows. The per-query
 * totals in `Top search queries` then became partial sums presented as period
 * totals, while the headline clicks/impressions (from the date-only report) stayed
 * correct — so the two numbers disagreed inside a single chunk.
 *
 * There is no `rowCount` here, so a short page is the terminating signal.
 */
export async function queryGsc(
  token: string,
  site: string,
  body: Record<string, unknown>,
  isOutOfTime: () => boolean = () => false,
  outcome?: ReportOutcome
): Promise<GscRow[]> {
  const pageSize = typeof body.rowLimit === "number" ? body.rowLimit : 5000;
  const all: GscRow[] = [];
  let startRow = 0;
  const startedAt = Date.now();

  for (let page = 0; page < MAX_PAGES; page++) {
    // PAGE 0 ALWAYS FIRES. Applying the clock here returned an EMPTY report
    // instead of one full page of real data — and because the core report had
    // already produced rows, the ingester reported `rows > 0` with no `skipped`
    // and no throw: no alert, `status: "success"`, `{ok: true}`. The chunks were
    // then rewritten WITHOUT `ad_cost`, the sweep persisted them, and every
    // money line in the corpus disappeared for every period. The run-level
    // refusal now happens once, up front, where it can be reported as a skip.
    if (page > 0 && (isOutOfTime() || Date.now() - startedAt > PAGING_BUDGET_MS)) {
      logger.warn(
        { got: all.length, dimensions: body.dimensions },
        "Search Console query stopped early on the time budget — query totals are incomplete"
      );
      if (outcome) outcome.truncated = true;
      return all;
    }

    const res = await fetchWithTimeout(
      `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, rowLimit: pageSize, startRow }),
        timeoutMs: TIMEOUT_MS,
      }
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 400);
      const hint = googleScopeHint(res.status, detail, SEARCH_CONSOLE_SCOPE);
      throw new Error(hint ?? `Search Console query failed (${res.status}): ${detail}`);
    }
    const json = (await res.json()) as { rows?: GscRow[] };
    const rows = json.rows ?? [];
    all.push(...rows);

    if (rows.length < pageSize) return all;
    startRow += rows.length;

    if (Date.now() - startedAt > PAGING_BUDGET_MS) {
      logger.warn(
        { got: all.length, dimensions: body.dimensions },
        "Search Console query hit the paging time budget — query totals are incomplete"
      );
      if (outcome) outcome.truncated = true;
      return all;
    }

    if (page === MAX_PAGES - 1) {
      logger.warn(
        { got: all.length, dimensions: body.dimensions },
        "Search Console query hit the page ceiling — query totals are incomplete"
      );
      if (outcome) outcome.truncated = true;
    }
  }
  return all;
}

export async function ingestSearchConsole(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false,
  windowDays: number = DAYS,
  /** Vercel's per-request identity token; see readVercelOidcToken(). */
  oidcToken?: string | null
): Promise<IngestResult> {
  const site = process.env.SEARCH_CONSOLE_SITE;
  if (!site) return { source: GSC_SOURCE, rows: 0, swept: 0, skipped: "gsc-no-site" };

  // TWO DIFFERENT THINGS, AND ONLY ONE IS WORTH WAKING SOMEONE FOR.
  // `getGoogleAccessToken()` returns null both when the env vars are unset (a
  // deliberate state) and when the token exchange FAILS — a revoked refresh
  // token, a changed password, a network error. Collapsing them into one
  // `google-not-configured` meant the cron stayed silent for the fault case, so
  // GA4 and Search Console could freeze indefinitely while the brain kept
  // answering from stale ad spend and nobody was told. `isGoogleConfigured()`
  // already existed as exactly this discriminator and was called from nowhere.
  // ALREADY OUT OF TIME BEFORE THE FIRST REQUEST. The clock check inside the
  // paging loop skipped page 0, so every report still fired one request no matter
  // what — five reports at a 15s timeout is a 75s floor against a 60s function
  // limit, and being killed there means `recordCronRun` never writes at all.
  // Reported as a skip so the cron alerts instead of recording a silent success.
  if (isOutOfTime()) {
    return { source: GSC_SOURCE, rows: 0, swept: 0, skipped: "gsc-time-budget" };
  }
  if (!isGoogleConfigured()) {
    return { source: GSC_SOURCE, rows: 0, swept: 0, skipped: "google-not-configured" };
  }
  const token = await getGoogleAccessToken(Date.now(), oidcToken);
  if (!token) {
    return {
      source: GSC_SOURCE,
      rows: 0,
      swept: 0,
      skipped: `google-token-unavailable(${googleCredentialShape(oidcToken)})`,
    };
  }

  // Search Console data lags ~2 days; asking for today returns empty rows.
  const startDate = isoDaysAgo(windowCoveringWholePeriods(windowDays));
  const endDate = isoDaysAgo(2);

  const daily = await queryGsc(
    token,
    site,
    {
      startDate,
      endDate,
      dimensions: ["date"],
      rowLimit: 500,
    },
    isOutOfTime
  );

  // The queries are the point: nothing else in our stack knows what people typed
  // into Google to find us.
  const queryStats = new Map<string, Map<string, { clicks: number; impressions: number }>>();
  try {
    const rows = await queryGsc(
      token,
      site,
      {
        startDate,
        endDate,
        dimensions: ["date", "query"],
        rowLimit: 5000,
      },
      isOutOfTime
    );
    for (const r of rows) {
      const day = r.keys?.[0];
      const query = r.keys?.[1];
      if (!day || !query) continue;
      const forDay =
        queryStats.get(day) ?? new Map<string, { clicks: number; impressions: number }>();
      const cur = forDay.get(query) ?? { clicks: 0, impressions: 0 };
      cur.clicks += r.clicks ?? 0;
      cur.impressions += r.impressions ?? 0;
      forDay.set(query, cur);
      queryStats.set(day, forDay);
    }
  } catch (err) {
    logger.warn({ err }, "brain-ingest gsc: query breakdown unavailable");
  }

  interface GscTotals {
    clicks: number;
    impressions: number;
    /** Sum of position x impressions, so the mean can be impression-weighted. */
    positionWeighted: number;
    queries: Map<string, { clicks: number; impressions: number }>;
    firstDay: string;
    lastDay: string;
  }

  const emptyGsc = (day: string): GscTotals => ({
    clicks: 0,
    impressions: 0,
    positionWeighted: 0,
    queries: new Map(),
    firstDay: day,
    lastDay: day,
  });

  const addGsc = (t: GscTotals, day: string, r: GscRow): GscTotals => {
    const clicks = r.clicks ?? 0;
    const impressions = r.impressions ?? 0;
    t.clicks += clicks;
    t.impressions += impressions;
    t.positionWeighted += (r.position ?? 0) * impressions;
    for (const [q, v] of queryStats.get(day) ?? []) {
      const cur = t.queries.get(q) ?? { clicks: 0, impressions: 0 };
      cur.clicks += v.clicks;
      cur.impressions += v.impressions;
      t.queries.set(q, cur);
    }
    if (day < t.firstDay) t.firstDay = day;
    if (day > t.lastDay) t.lastDay = day;
    return t;
  };

  const renderGsc = (period: string, t: GscTotals): string => {
    // Recomputed from totals, never averaged across days: a quiet day with one
    // lucky impression would otherwise drag a whole month's rate around.
    const ctr = t.impressions ? (t.clicks / t.impressions) * 100 : 0;
    const position = t.impressions ? t.positionWeighted / t.impressions : 0;
    const top = [...t.queries.entries()]
      .sort((a, b) => b[1].impressions - a[1].impressions)
      .slice(0, 10)
      .map(([q, v]) => `"${q}" (${v.clicks} clicks, ${v.impressions} impressions)`)
      .join("; ");
    return [
      `Period: ${period}`,
      `Google search clicks: ${t.clicks} · Impressions: ${t.impressions}`,
      `Click-through rate: ${ctr.toFixed(2)}% · Average position: ${position.toFixed(1)}`,
      top ? `Top search queries: ${top}` : null,
    ]
      .filter((l) => l !== null)
      .join("\n");
  };

  const chunks: BrainRow[] = [];
  const gscWeeks = new Map<string, GscTotals>();
  const gscMonths = new Map<string, GscTotals>();

  for (const r of daily) {
    const day = r.keys?.[0];
    if (!day) continue;
    const clicks = r.clicks ?? 0;
    const impressions = r.impressions ?? 0;
    if (!clicks && !impressions) continue;

    const week = isoWeek(day);
    const month = day.slice(0, 7);
    gscWeeks.set(week, addGsc(gscWeeks.get(week) ?? emptyGsc(day), day, r));
    gscMonths.set(month, addGsc(gscMonths.get(month) ?? emptyGsc(day), day, r));

    chunks.push({
      source: GSC_SOURCE,
      source_id: `daily:${day}`,
      title: `Google Search Console — ${longDate(day)}`,
      url: null,
      body: renderGsc(`${longDate(day)} (${day})`, addGsc(emptyGsc(day), day, r)),
      meta: { grain: "day", day, clicks, impressions, position: r.position ?? 0 },
      updated_at: stampedAt,
      period_end: day,
    });
  }

  const windowStart = isoDaysAgo(windowDays);
  const todayUtc = isoDaysAgo(0);
  for (const [week, t] of gscWeeks) {
    const wk = isoWeekBounds(t.lastDay);
    const wholeWeek = periodIsComplete(wk.first, wk.last, windowStart, todayUtc);
    // A finished week this fetch only partly covered: leave the complete row alone.
    if (!wholeWeek && wk.last < todayUtc) continue;
    const label = `week of ${longDate(t.firstDay)} to ${longDate(t.lastDay)}`;
    chunks.push({
      source: GSC_SOURCE,
      source_id: `weekly:${week}`,
      title: `Google Search Console — ${label}`,
      url: null,
      body: renderGsc(`${label} (${week})`, t),
      meta: { grain: "week", week, clicks: t.clicks, impressions: t.impressions },
      updated_at: stampedAt,
      period_end: t.lastDay,
    });
  }

  for (const [month, t] of gscMonths) {
    const wholeMonth = periodIsComplete(`${month}-01`, monthEnd(month), windowStart, todayUtc);
    // A finished month this fetch only partly covered: leave the complete row alone.
    if (!wholeMonth && monthEnd(month) < todayUtc) continue;
    const label = longMonth(month);
    chunks.push({
      source: GSC_SOURCE,
      source_id: `monthly:${month}`,
      title: `Google Search Console — ${label} (monthly total)`,
      url: null,
      body: renderGsc(
        `${label} — ${
          wholeMonth
            ? "whole month"
            : `month so far, ${longDate(t.firstDay)} to ${longDate(t.lastDay)}`
        } (${month})`,
        t
      ),
      meta: { grain: "month", month, clicks: t.clicks, impressions: t.impressions },
      updated_at: stampedAt,
      period_end: t.lastDay,
    });
  }

  const written = await upsertChunks(chunks);
  // Everything this run did not rewrite is older than the window and still true.
  // Without touching it, the sweep would delete the entire history every night
  // and the corpus would be permanently 10 days deep.
  // Once a day, not every 15 minutes: the touch below rewrites four indexes per
  // row, and GA4/GSC rows going stale is not urgent. See shouldSweep.
  const sweeping = await shouldSweep(GSC_SOURCE);
  if (sweeping) await recordSweep(GSC_SOURCE);
  const touched = await touchOlderChunks(
    GSC_SOURCE,
    chunks.map((c) => c.source_id),
    stampedAt,
    sweeping
  );
  const swept = sweeping ? await sweepStale(GSC_SOURCE, stampedAt, written + touched) : 0;
  return { source: GSC_SOURCE, rows: written + touched, swept };
}

/**
 * Confirm every chunk of a source that this run did NOT rewrite.
 *
 * The nightly window is 10 days, but the corpus is 16 months deep. The sweep
 * deletes anything whose `updated_at` predates the run, so without this the
 * history would be deleted every night and the corpus would sit permanently at
 * 10 days — the exact failure the window split exists to avoid.
 *
 * Reads existing ids in pages of 1,000: PostgREST caps a response at 1,000 rows,
 * and a 16-month corpus is ~570 rows per source now but will pass that cap as
 * history accumulates, at which point an unpaginated read would silently stop
 * confirming the oldest chunks and the sweep would eat them.
 */
async function touchOlderChunks(
  source: string,
  writtenIds: string[],
  stampedAt: string,
  // Skipping this skips the full id listing as well as the writes -- both exist
  // only to let the sweep tell an old-but-true row from a deleted one.
  willSweep = true
): Promise<number> {
  if (!willSweep) return 0;
  const written = new Set(writtenIds);
  const stale: string[] = [];

  for (let offset = 0; offset < 100_000; offset += 1000) {
    const res = await supabaseFetch(
      `/rest/v1/brain_chunk?select=source_id&source=eq.${encodeURIComponent(source)}&order=source_id.asc&limit=1000&offset=${offset}`
    );
    if (!res.ok) {
      // Fail CLOSED: returning 0 here makes the sweep see a small run against a
      // large source, and `sweepStale` refuses a majority deletion — so the
      // history survives a bad read rather than being deleted by it.
      logger.warn(
        { source, status: res.status },
        "brain-ingest: could not list existing chunks to confirm; skipping the touch"
      );
      return 0;
    }
    // The body needs the same fail-closed treatment as the status above, and for a
    // sharper reason: this list decides which rows get CONFIRMED, so a truncated page
    // leaves the rest unconfirmed and `sweepStale` deletes them. `chunkPage` throws;
    // here the established behaviour for an unreadable list is to skip the touch, so
    // match the `!res.ok` branch rather than change this job's failure mode.
    const page = (await res.json().catch(() => null)) as Array<{ source_id?: string }> | null;
    if (!Array.isArray(page)) {
      logger.warn(
        { source },
        "brain-ingest: a page of the existing chunk list was unreadable; skipping the touch " +
          "rather than confirming a truncated set"
      );
      return 0;
    }
    const batch = page;
    for (const row of batch) {
      if (row.source_id && !written.has(row.source_id)) stale.push(row.source_id);
    }
    if (batch.length < 1000) break;
  }

  return touchChunks(source, stale, stampedAt);
}

export function googleIngestersConfigured(): boolean {
  return isGoogleConfigured();
}
