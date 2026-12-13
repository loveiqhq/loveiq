import { NextResponse } from "next/server";

import { fetchFactsFor } from "@features/admin/server/ap/facts";
import { beforeData, comparisonRange, parseFilters } from "@features/admin/server/ap/filters";
import { buildFocus, chartWindows } from "@features/admin/server/ap/focus";
import { GATE_PRICE_FROM, readPriceTestChoices } from "@features/admin/server/ap/gate-price-test";
import { GUIDE_ON_SALE_FROM, readGuideSales } from "@features/admin/server/ap/guide-sales";
import { freeAdsOnly, payToStartFor } from "@features/admin/server/ap/pay-to-start";
import { fetchReportExtras } from "@features/admin/server/ap/report-page";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { adCostByDay } from "@features/brain/server/ingest/analytics";
import { readInitialUnlockGateSwitch } from "@features/report/server/initialGateState";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * AP-Analytics Dashboard: the headline tiles, the funnel comparison, the six charts and the
 * assessments.
 */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-focus" });
  if (admin instanceof NextResponse) return admin;

  const now = new Date();
  const today = reportingDay(now);
  const filters = parseFilters(new URL(request.url).searchParams, today);
  const cmp = comparisonRange(filters);
  // The weekly and monthly charts reach back further than the range (15 weeks, May 2026 on):
  // their days are read once, beside the range's own.
  const w = chartWindows(filters.from, filters.to);
  const wideFrom = w.week.from < w.month.from ? w.week.from : w.month.from;

  // "Free survey" sells the EUR 1.99 only through the report's gate: its switch, for the
  // pre-unlock chart (null when it can't be read, and the chart says so).
  const gateRead =
    filters.funnel === "free"
      ? readInitialUnlockGateSwitch().catch(() => null)
      : Promise.resolve(null);
  // Who chose EUR 0 on the pre-unlock page, for the pre-unlock chart's "Chose €0": from the
  // widest window's first day (never before Choose your price could stamp one), as AP › Payment
  // reads the picks. Null when unreadable, and the chart says so.
  const zeroRead =
    filters.to >= GATE_PRICE_FROM
      ? readPriceTestChoices(wideFrom < filters.from ? wideFrom : filters.from)
          .then((picks) =>
            picks
              ? new Set([...picks].filter(([, p]) => p.option === "free").map(([sid]) => sid))
              : null
          )
          .catch((err: unknown) => {
            logger.warn({ err }, "AP dashboard: the EUR 0 choices could not be read");
            return null;
          })
      : Promise.resolve(new Set<number>());
  // The body confidence guide's sales, for the Revenue tile, from its first day on sale: from the
  // period before's first day when it is compared. Null when unreadable, and the page says so.
  const guideRead =
    filters.to < GUIDE_ON_SALE_FROM
      ? Promise.resolve(null)
      : readGuideSales(cmp && cmp.from < filters.from ? cmp.from : filters.from, filters.to).catch(
          (err: unknown) => {
            logger.warn({ err }, "AP dashboard: the guide's sales could not be read");
            return null;
          }
        );
  try {
    const factsRead = fetchFactsFor(filters.from, filters.to, filters);
    const [facts, wide, previous, ad, extras, pts] = await Promise.all([
      factsRead,
      wideFrom < filters.from
        ? fetchFactsFor(wideFrom, filters.to, filters)
        : Promise.resolve(null),
      cmp && !beforeData(cmp) ? fetchFactsFor(cmp.from, cmp.to, filters) : Promise.resolve(null),
      // "Free survey": the account's spend is the free survey's when no ad landed on a
      // pay-to-start page (freeAdsOnly); its reason otherwise.
      Promise.all([
        adCostByDay(),
        filters.funnel === "free"
          ? freeAdsOnly([filters.from, wideFrom, ...(cmp ? [cmp.from] : [])].sort()[0]!, filters.to)
          : null,
      ]).then(([cost, freeAds]) => ({ ...cost, freeAds })),
      // Only the NPS tile's line reads the chapter ratings: their failure blanks that line.
      fetchReportExtras(filters.from, filters.to).catch((err: unknown) => {
        logger.warn({ err }, "AP dashboard: chapter ratings unavailable");
        return null;
      }),
      // The funnel comparison: the Funnel and paywall page's figures for the range (null when
      // not read: the comparison says so, the rest of the page doesn't wait on it).
      factsRead.then((f) => payToStartFor(filters, f, today)),
    ]);
    const ratings = extras
      ? extras.chapters.reduce(
          (a, c) => ({ up: a.up + (Number(c.up) || 0), down: a.down + (Number(c.down) || 0) }),
          { up: 0, down: 0 }
        )
      : null;
    return NextResponse.json(
      buildFocus({
        facts,
        wide,
        previous,
        ad,
        filters,
        today,
        now,
        ratings,
        pts,
        gateOn: await gateRead,
        zeroChoices: await zeroRead,
        guide: await guideRead,
      }),
      { headers: NO_STORE }
    );
  } catch (err) {
    logger.error({ err }, "AP dashboard failed");
    return NextResponse.json({ error: "Unable to load the dashboard." }, { status: 500 });
  }
}
