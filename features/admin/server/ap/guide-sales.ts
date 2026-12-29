import { reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import { addDays } from "./days";
import { SERIES } from "@features/newsletter/logic/catalog";
import { classifySource } from "./facts";
import { SOURCES } from "./filters";
import type { GuideId } from "@features/guide-purchase/logic/journey";

/**
 * AP-Analytics: the guides' sales (features/guide-purchase), read from guide_purchase. Their
 * buyers take no survey and have no report, so no ap_facts row holds them: the Payment page adds
 * them to its money, and any page can read them here.
 */

/** The first guide went on sale at 22:11 Berlin on 11 Dec 2026 (the guide_paywall switch). */
export const GUIDE_ON_SALE_FROM = "2026-12-11";

/** A sale: which guide, the Berlin day it was paid, and what was paid, in euros. */
export interface GuideSale {
  guide: GuideId;
  day: string;
  amount: number;
}

export interface GuideSales {
  /** The range's sales: status paid, not a test (a staff address), over EUR 0. */
  sales: GuideSale[];
  /** The range's sales refunded in full since (status refunded): they left the sales. */
  refunds: GuideSale[];
  /** Each guide that anyone opened a checkout of by the range's end. */
  guides: Partial<
    Record<
      GuideId,
      {
        /** Checkouts opened in the range (a Stripe page reached, on the day of the click), paid or not. */
        checkouts: number;
        /**
         * The range's sales by where their buyer came from (guideSource), most first: a newsletter
         * issue's own sales show by its name (Eman, 14 Dec 2026: "sales from email 4").
         */
        sources: Array<{ source: string; sales: number }>;
      }
    >
  >;
}

/** A newsletter issue's name by its stage, the utm_campaign of its links. */
const ISSUE_NAMES = new Map(SERIES.map((s) => [s.stage, s.name]));

/**
 * Where a guide buyer came from, by the tracker their checkout kept (the last tagged page they
 * came in on): the Libido Blueprint's report when its button sold the guide, a newsletter issue by
 * its name, else the source AP reads for a survey finisher (classifySource), untagged by its
 * referring site. Unreadable or none: Direct / untagged.
 */
export function guideSource(tracker: string | null): string {
  let t: Record<string, unknown> = {};
  try {
    const parsed: unknown = tracker ? JSON.parse(tracker) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      t = parsed as Record<string, unknown>;
    }
  } catch {
    // An unreadable tracker reads as untagged.
  }
  const s = (k: string): string | null => {
    const v = t[k];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  if (s("place") === "libido-report") return "Libido Blueprint report";
  const issue =
    s("utm_medium") === "newsletter" ? ISSUE_NAMES.get(s("utm_campaign") ?? "") : undefined;
  if (issue) return issue;
  const c = classifySource({
    src: s("utm_source"),
    med: s("utm_medium"),
    ads: Boolean(s("gclid") || s("gbraid") || s("wbraid")),
    fb: Boolean(s("fbclid")),
    ref: s("referrer_host"),
  });
  return SOURCES.find((o) => o.value === c)?.label ?? "Not recorded";
}

/**
 * The guides' sales, refunds and checkouts of [from, to], by Berlin day; null when the read
 * fails. A sale counts on the day it was paid, a checkout on the day it was opened. Reads every
 * checkout opened before the range ends: an expired one's row can be paid later on a new session.
 */
// ponytail: reads every guide checkout up to the range's end; filter on paid_at and created_at
// in the request (or=) once the table has more than a few thousand rows.
export async function readGuideSales(from: string, to: string): Promise<GuideSales | null> {
  const rows = await fetchAllRows<{
    guide: GuideId;
    status: string;
    amount_cents: number | null;
    paid_at: string | null;
    created_at: string;
    utm_tracker: string | null;
  }>(
    "/rest/v1/guide_purchase?is_test=is.false&stripe_session_id=not.is.null" +
      `&created_at=lt.${encodeURIComponent(reportingDayStart(addDays(to, 1)).toISOString())}` +
      "&select=guide,status,amount_cents,paid_at,created_at,utm_tracker&order=id.asc"
  );
  if (!rows) return null;
  const within = (at: string) => {
    const day = reportingDay(new Date(at));
    return day >= from && day <= to ? day : null;
  };
  const paid = (status: string) =>
    rows.flatMap((r) => {
      const day = r.paid_at ? within(r.paid_at) : null;
      return r.status === status && day && (r.amount_cents ?? 0) > 0
        ? [{ guide: r.guide, day, amount: r.amount_cents! / 100, tracker: r.utm_tracker }]
        : [];
    });
  const sale = ({ guide, day, amount }: GuideSale): GuideSale => ({ guide, day, amount });
  const sold = paid("paid");
  const guides: GuideSales["guides"] = {};
  for (const r of rows) {
    const own = (guides[r.guide] ??= { checkouts: 0, sources: [] });
    if (within(r.created_at)) own.checkouts++;
  }
  for (const { guide, tracker } of sold) {
    const { sources } = guides[guide]!;
    const source = guideSource(tracker);
    const seen = sources.find((x) => x.source === source);
    if (seen) seen.sales++;
    else sources.push({ source, sales: 1 });
  }
  for (const { sources } of Object.values(guides)) {
    sources.sort((a, b) => b.sales - a.sales || a.source.localeCompare(b.source));
  }
  return { sales: sold.map(sale), refunds: paid("refunded").map(sale), guides };
}
