import { NextResponse } from "next/server";

import { fetchFactsFor } from "@features/admin/server/ap/facts";
import { comparisonRange, parseFilters } from "@features/admin/server/ap/filters";
import { buildOptInsPage, EMAIL_OPT_IN_FROM, fetchOptIns } from "@features/admin/server/ap/opt-ins";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AP-Analytics, Reports › User opt-ins: the finished surveys that let us reach them again. */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-opt-ins" });
  if (admin instanceof NextResponse) return admin;

  const now = new Date();
  const today = reportingDay(now);
  const filters = parseFilters(new URL(request.url).searchParams, today);
  const cmp = comparisonRange(filters);

  try {
    const [facts, reads, before] = await Promise.all([
      fetchFactsFor(filters.from, filters.to, filters),
      fetchOptIns(filters.from, filters.to),
      // The period before, for the cards' change only, and only when every day of it could say
      // yes to email: without it they are shown uncompared rather than the page failing.
      cmp && cmp.from >= EMAIL_OPT_IN_FROM
        ? Promise.all([
            fetchFactsFor(cmp.from, cmp.to, filters),
            fetchOptIns(cmp.from, cmp.to),
          ]).catch((err: unknown) => {
            logger.warn({ err }, "AP opt-ins: the period before is unavailable");
            return null;
          })
        : Promise.resolve(null),
    ]);
    return NextResponse.json(
      buildOptInsPage({
        facts,
        previous: before?.[0] ?? null,
        reads,
        prevReads: before?.[1] ?? null,
        filters,
        today,
        now,
      }),
      { headers: NO_STORE }
    );
  } catch (err) {
    logger.error({ err }, "AP opt-ins page failed");
    return NextResponse.json({ error: "Unable to load the opt-ins page." }, { status: 500 });
  }
}
