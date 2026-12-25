import { NextResponse } from "next/server";

import { fetchFacts, fetchFactsFor } from "@features/admin/server/ap/facts";
import {
  DATA_START,
  beforeData,
  comparisonRange,
  parseFilters,
} from "@features/admin/server/ap/filters";
import { fetchReportReturns, POSTHOG_FROM, postHogFailed } from "@features/admin/server/ap/posthog";
import {
  buildReportPage,
  fetchEvidenceUse,
  fetchReaderReturns,
  fetchReportExtras,
  fetchReportTour,
  RETURN_PINGS_FROM,
  TOUR_TRACKING_FROM,
  fetchVotes,
} from "@features/admin/server/ap/report-page";
import { readGateSeen } from "@features/admin/server/ap/gate-seen";
import { FREE_GATE_ON_DAY } from "@features/admin/server/ap/payment";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { addDays } from "@features/admin/server/dropoff-weekly";
import { readInitialUnlockGateSwitch } from "@features/report/server/initialGateState";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AP-Analytics, the report page: tiles, the pre-wizard, reading time, returns, chapters, feedback. */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-report" });
  if (admin instanceof NextResponse) return admin;

  const now = new Date();
  const today = reportingDay(now);
  const filters = parseFilters(new URL(request.url).searchParams, today);
  const cmp = comparisonRange(filters);

  // The guided tour is read only for a period it was recorded all through. Without it, its
  // section says it could not be read: the rest of the page does not wait on it.
  const tourOf = (range: { from: string; to: string } | null) =>
    range && range.from >= TOUR_TRACKING_FROM
      ? fetchReportTour(range.from, range.to).catch((err: unknown) => {
          logger.warn({ err }, "AP report: the guided tour unavailable");
          return null;
        })
      : Promise.resolve(null);

  // "Free survey" sells the EUR 1.99 only through the report's gate: its switch, for the
  // pre-unlock rate (null when it can't be read, and the tile says so).
  const gateRead =
    filters.funnel === "free"
      ? readInitialUnlockGateSwitch().catch(() => null)
      : Promise.resolve(null);
  try {
    const compared = cmp && !beforeData(cmp) ? cmp : null;
    const [
      facts,
      previous,
      benchmark,
      extras,
      previousExtras,
      returns,
      previousReturns,
      tour,
      previousTour,
      votes,
      pings,
      gateSeen,
      evidence,
    ] = await Promise.all([
      fetchFactsFor(filters.from, filters.to, filters),
      compared ? fetchFactsFor(compared.from, compared.to, filters) : Promise.resolve(null),
      fetchFacts(DATA_START, addDays(today, -1)),
      fetchReportExtras(filters.from, filters.to),
      // The earlier period's Skip Intro presses, for that tile's change only: without them the
      // tile is shown uncompared rather than the page failing.
      compared
        ? fetchReportExtras(compared.from, compared.to).catch((err: unknown) => {
            logger.warn({ err }, "AP report: earlier period's extras unavailable");
            return null;
          })
        : Promise.resolve(null),
      fetchReportReturns(filters.from, filters.to).catch(postHogFailed),
      // The period before's ways back, for "Returned via email"'s change, when PostHog saw it all.
      compared && compared.from >= POSTHOG_FROM
        ? fetchReportReturns(compared.from, compared.to).catch(postHogFailed)
        : Promise.resolve(null),
      tourOf(filters),
      tourOf(compared),
      // Every chapter vote, all time: the chapters' feedback and the Feedback section. Without
      // them those say the votes could not be read, rather than the page failing.
      fetchVotes().catch((err: unknown) => {
        logger.warn({ err }, "AP report: chapter votes unavailable");
        return null;
      }),
      // "Came back within 7 days": none to read for a range ending before they were recorded.
      // Without them, that block says it could not be read; the page does not wait on it.
      filters.to < RETURN_PINGS_FROM
        ? Promise.resolve([])
        : fetchReaderReturns(filters.from, filters.to).catch((err: unknown) => {
            logger.warn({ err }, "AP report: the came-back days unavailable");
            return null;
          }),
      // Who saw the EUR 1.99 page, for the Report view funnel (from the earlier period's first
      // day, as its change is read too); none to read for a range ending before it went on.
      filters.to < FREE_GATE_ON_DAY
        ? Promise.resolve(null)
        : readGateSeen(
            compared && compared.from < filters.from ? compared.from : filters.from
          ).catch((err: unknown) => {
            logger.warn({ err }, "AP report: the EUR 1.99 page's viewers could not be read");
            return null;
          }),
      // "How do you know?" in the report. Without them, its line under Chapters says so.
      fetchEvidenceUse(filters.from, filters.to).catch((err: unknown) => {
        logger.warn({ err }, "AP report: the studies opened unavailable");
        return null;
      }),
    ]);
    return NextResponse.json(
      buildReportPage({
        facts,
        previous,
        benchmark,
        extras,
        previousExtras,
        returns,
        previousReturns,
        tour,
        previousTour,
        votes,
        pings,
        gateSeen,
        evidence,
        gateOn: await gateRead,
        filters,
        today,
        now,
      }),
      {
        headers: NO_STORE,
      }
    );
  } catch (err) {
    logger.error({ err }, "AP report page failed");
    return NextResponse.json({ error: "Unable to load the report page." }, { status: 500 });
  }
}
