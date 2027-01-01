/**
 * Our own cookie banners in AP-Analytics: what visitors answer, from ap_cookie_consent
 * (20261204020000), per Berlin day and site. The Landing page's Cookie banner section shows
 * loveiq.org's, since it replaced CookieYes there on 4 Dec 2026, and the Libido Blueprint page the
 * company site's (cookieAnswers).
 */
import { supabaseFetch } from "@features/admin/server/supabase";
import logger from "@shared/observability/logger";

import type { MiniStat, Table } from "./common";
import { buckets, grainOf, rangeLabel } from "./filters";
import { fmt } from "./format";
import { ratio } from "./metrics";
import type { CookieReachDay, PostHogResult } from "./posthog";

/** The log's first day: CookieYes kept the answers before it, and they weren't brought over. */
export const COOKIE_CONSENT_FROM = "2026-12-04";

/** The Landing page's site. The answers on novutalent.com are in the same log, shown nowhere here. */
const SITE = "loveiq.org";

/** One site's Berlin day, as ap_cookie_consent sends it. */
export interface CookieDay {
  day: string;
  site: string;
  /** Browsers whose first answer was that day. */
  first: number;
  /** Answers saved later, in Cookie settings: a change, or the same choice again. */
  changes: number;
  /** Of the first answers: each choice, and what they allowed. */
  acceptAll: number;
  rejectAll: number;
  custom: number;
  analytics: number;
  advertisement: number;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The function's rows; anything else reads as none. */
export function parseCookieConsent(json: unknown): CookieDay[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((r): CookieDay[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    return [
      {
        day: String(o.day),
        site: String(o.site),
        first: num(o.first),
        changes: num(o.changes),
        acceptAll: num(o.acceptAll),
        rejectAll: num(o.rejectAll),
        custom: num(o.custom),
        analytics: num(o.analytics),
        advertisement: num(o.advertisement),
      },
    ];
  });
}

/**
 * The answers for a range, or null when they can't be read (the function missing, a timeout): the
 * Landing page then says so and the Libido Blueprint page shows dashes, never zeros.
 */
export async function fetchCookieConsent(from: string, to: string): Promise<CookieDay[] | null> {
  try {
    const res = await supabaseFetch("/rest/v1/rpc/ap_cookie_consent", {
      method: "POST",
      body: JSON.stringify({ p_from: from, p_to: to }),
      timeoutMs: 20_000,
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "AP: the cookie banner's answers could not be read");
      return null;
    }
    return parseCookieConsent(await res.json());
  } catch (err) {
    logger.warn({ err }, "AP: the cookie banner's answers could not be read");
    return null;
  }
}

/** The range's days the log holds: from COOKIE_CONSENT_FROM on, or none. */
export function cookieWindow(from: string, to: string): { from: string; to: string } | null {
  const start = from > COOKIE_CONSENT_FROM ? from : COOKIE_CONSENT_FROM;
  return start > to ? null : { from: start, to };
}

type Counts = Omit<CookieDay, "day" | "site">;

export interface CookieBanner {
  /** The days read: the range's own from COOKIE_CONSENT_FROM on; null when none are. */
  days: { from: string; to: string } | null;
  /** False when the answers couldn't be read: every figure is then blank, never zero. */
  read: boolean;
  /** The answers, each choice's and category's share of them, and the later answers. */
  stats: MiniStat[];
  /**
   * The banner's reach, from PostHog: the people who saw it, and the shares of them who answered
   * it and who chose Accept all. Blank when PostHog can't be read.
   */
  reach: MiniStat[];
  /** The same per day, week or month (grainOf), as the Payment page's table over time. */
  table: Table;
  /** What the range can't show. */
  notes: string[];
}

/** The section's figures in its order: a count, or a share of the first answers. */
const FIGURES: Array<{
  label: string;
  info: string;
  of: (c: Counts) => number;
  share?: true;
  note?: string;
}> = [
  { label: "Answers", info: "landing.cookie-answers", of: (c) => c.first, note: "one per browser" },
  { label: "Accept all", info: "landing.cookie-accept-all", of: (c) => c.acceptAll, share: true },
  { label: "Reject all", info: "landing.cookie-reject-all", of: (c) => c.rejectAll, share: true },
  { label: "Own choice", info: "landing.cookie-custom", of: (c) => c.custom, share: true },
  {
    label: "Analytics allowed",
    info: "landing.cookie-analytics",
    of: (c) => c.analytics,
    share: true,
  },
  { label: "Ads allowed", info: "landing.cookie-ads", of: (c) => c.advertisement, share: true },
  {
    label: "Later answers",
    info: "landing.cookie-changes",
    of: (c) => c.changes,
    note: "in Cookie settings",
  },
];

function total(days: CookieDay[]): Counts {
  return days.reduce(
    (t, d) => ({
      first: t.first + d.first,
      changes: t.changes + d.changes,
      acceptAll: t.acceptAll + d.acceptAll,
      rejectAll: t.rejectAll + d.rejectAll,
      custom: t.custom + d.custom,
      analytics: t.analytics + d.analytics,
      advertisement: t.advertisement + d.advertisement,
    }),
    { first: 0, changes: 0, acceptAll: 0, rejectAll: 0, custom: 0, analytics: 0, advertisement: 0 }
  );
}

const valueOf = (f: (typeof FIGURES)[number], c: Counts) =>
  f.share ? ratio(f.of(c), c.first) : f.of(c);

/** One site's answers, a row per figure: how many, and their share of the first ones. Null: not read. */
export function cookieAnswers(read: CookieDay[] | null, site: string): Table["rows"] {
  const t = read && total(read.filter((d) => d.site === site));
  return FIGURES.map((f) => ({
    label: f.label,
    values: [t && f.of(t), t && f.share ? ratio(f.of(t), t.first) : null],
  }));
}

type Reach = Omit<CookieReachDay, "day">;

/** The banner's reach in its order: PostHog's people who saw it, then shares of them. */
const REACH: Array<{ label: string; info: string; of: (r: Reach) => number; share?: true }> = [
  { label: "Saw the banner", info: "landing.cookie-shown", of: (r) => r.shown },
  { label: "Answered", info: "landing.cookie-answered", of: (r) => r.answered, share: true },
  { label: "Accepted all", info: "landing.cookie-accepted", of: (r) => r.accepted, share: true },
];

function reachTotal(days: CookieReachDay[]): Reach {
  return days.reduce(
    (t, d) => ({
      shown: t.shown + d.shown,
      answered: t.answered + d.answered,
      accepted: t.accepted + d.accepted,
    }),
    { shown: 0, answered: 0, accepted: 0 }
  );
}

const reachValue = (f: (typeof REACH)[number], r: Reach) =>
  f.share ? ratio(f.of(r), r.shown) : f.of(r);

/**
 * The section over a range: loveiq.org's answers from COOKIE_CONSENT_FROM on. A browser's first
 * answer counts once, by what it chose, so the shares are of browsers, not of clicks; its later
 * answers count apart. `read` null or left out: the answers couldn't be read. `reach`: PostHog's
 * people who saw the banner over the same days (fetchCookieBannerReach); null or left out, or a
 * failed read, leaves its figures blank.
 */
export function cookieBanner(
  read: CookieDay[] | null | undefined,
  from: string,
  to: string,
  reach?: PostHogResult<CookieReachDay[]> | null
): CookieBanner {
  const days = cookieWindow(from, to);
  const ours =
    read && days
      ? read.filter((d) => d.site === SITE && d.day >= days.from && d.day <= days.to)
      : null;
  const seen =
    reach?.ok && days ? reach.value.filter((d) => d.day >= days.from && d.day <= days.to) : null;
  const t = total(ours ?? []);
  const r = reachTotal(seen ?? []);
  const grain = days ? grainOf(days.from, days.to) : "day";
  const ofAnswers = (n: number) =>
    `${fmt("count", n)} of ${fmt("count", t.first)} answer${t.first === 1 ? "" : "s"}`;
  const ofSeen = (n: number) => `${fmt("count", n)} of ${fmt("count", r.shown)} who saw it`;
  return {
    days,
    read: Boolean(read),
    stats: FIGURES.map((f): MiniStat => ({
      label: f.label,
      unit: f.share ? "pct" : "count",
      value: ours ? valueOf(f, t) : null,
      info: f.info,
      ...(ours ? { note: f.share ? ofAnswers(f.of(t)) : f.note } : {}),
    })),
    reach: REACH.map((f): MiniStat => ({
      label: f.label,
      unit: f.share ? "pct" : "count",
      value: seen ? reachValue(f, r) : null,
      info: f.info,
      ...(seen ? { note: f.share ? ofSeen(f.of(r)) : "people, in PostHog" } : {}),
    })),
    table: {
      columns: [
        { label: grain === "day" ? "Day" : grain === "week" ? "Week" : "Month", unit: "text" },
        ...[...REACH, ...FIGURES].map((f) => ({
          label: f.label,
          unit: f.share ? ("pct" as const) : ("count" as const),
          info: f.info,
        })),
      ],
      rows:
        ours && days
          ? buckets(days.from, days.to, grain).map((b) => {
              const c = total(ours.filter((d) => d.day >= b.from && d.day <= b.to));
              const s = seen && reachTotal(seen.filter((d) => d.day >= b.from && d.day <= b.to));
              return {
                label: b.label,
                values: [
                  ...REACH.map((f) => (s ? reachValue(f, s) : null)),
                  ...FIGURES.map((f) => valueOf(f, c)),
                ],
              };
            })
          : [],
    },
    notes: days
      ? reach && !reach.ok
        ? [`Saw the banner, Answered and Accepted all come from PostHog: ${reach.error}`]
        : []
      : [
          `Our own banner's answers start on ${rangeLabel(COOKIE_CONSENT_FROM, COOKIE_CONSENT_FROM)}: pick a range reaching that day.`,
        ],
  };
}
