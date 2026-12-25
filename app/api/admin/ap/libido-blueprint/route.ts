import { NextResponse } from "next/server";

import { comparisonRange, parseFilters } from "@features/admin/server/ap/filters";
import {
  buildLibidoBlueprintPage,
  fetchLibidoBlueprint,
} from "@features/admin/server/ap/libido-blueprint";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AP-Analytics, Reports › Libido Blueprint: the survey and its paid report, from their own tables. */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-libido-blueprint" });
  if (admin instanceof NextResponse) return admin;

  const now = new Date();
  const today = reportingDay(now);
  const filters = parseFilters(new URL(request.url).searchParams, today);
  // One read from the period before (the tiles' change) to the range's last day.
  const cmp = comparisonRange(filters);

  try {
    const reads = await fetchLibidoBlueprint(cmp?.from ?? filters.from, filters.to, filters.from);
    return NextResponse.json(buildLibidoBlueprintPage({ reads, filters, today, now }), {
      headers: NO_STORE,
    });
  } catch (err) {
    logger.error({ err }, "AP Libido Blueprint page failed");
    return NextResponse.json(
      { error: "Unable to load the Libido Blueprint page." },
      { status: 500 }
    );
  }
}
