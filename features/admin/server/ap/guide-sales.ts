import { reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows } from "../supabase";
import { addDays } from "./days";

/**
 * AP-Analytics: the body confidence guide's sales (features/guide-purchase), read from
 * guide_purchase. Its buyers take no survey and have no report, so no ap_facts row holds them:
 * the Payment page adds them to its money, and any page can read them here.
 */

/** The guide went on sale at 22:11 Berlin on 11 Dec 2026 (the guide_paywall switch). */
export const GUIDE_ON_SALE_FROM = "2026-12-11";

/** A sale: the Berlin day it was paid, and what was paid, in euros. */
export interface GuideSale {
  day: string;
  amount: number;
}

export interface GuideSales {
  /** The range's sales: status paid, not a test (a staff address), over EUR 0. */
  sales: GuideSale[];
  /** The range's sales refunded in full since (status refunded): they left the sales. */
  refunds: GuideSale[];
  /** Checkouts opened in the range (a Stripe page reached, on the day of the click), paid or not. */
  checkouts: number;
}

/**
 * The guide's sales, refunds and checkouts of [from, to], by Berlin day; null when the read
 * fails. A sale counts on the day it was paid, a checkout on the day it was opened. Reads every
 * checkout opened before the range ends: an expired one's row can be paid later on a new session.
 */
// ponytail: reads every guide checkout up to the range's end; filter on paid_at and created_at
// in the request (or=) once the table has more than a few thousand rows.
export async function readGuideSales(from: string, to: string): Promise<GuideSales | null> {
  const rows = await fetchAllRows<{
    status: string;
    amount_cents: number | null;
    paid_at: string | null;
    created_at: string;
  }>(
    "/rest/v1/guide_purchase?is_test=is.false&stripe_session_id=not.is.null" +
      `&created_at=lt.${encodeURIComponent(reportingDayStart(addDays(to, 1)).toISOString())}` +
      "&select=status,amount_cents,paid_at,created_at&order=id.asc"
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
        ? [{ day, amount: r.amount_cents! / 100 }]
        : [];
    });
  return {
    sales: paid("paid"),
    refunds: paid("refunded"),
    checkouts: rows.filter((r) => within(r.created_at)).length,
  };
}
