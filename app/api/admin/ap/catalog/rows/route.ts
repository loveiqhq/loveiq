import { NextResponse } from "next/server";
import { z } from "zod";

import { buildCatalog, productionSchema } from "@features/admin/server/ap/catalog";
import { googleRows } from "@features/admin/server/ap/explorer";
import { liveRows } from "@features/admin/server/ap/google-live";
import { SITE_EVENTS } from "@features/admin/server/ap/posthog";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { countRows, supabaseFetch } from "@features/admin/server/supabase";
import { hogqlTable } from "@features/ux-review/server/review";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const QUERY = z.object({
  source: z.enum(["production", "posthog", "ga4", "ads", "gsc"]),
  table: z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/),
});

/** A day stays a day; a time becomes an ISO instant, for the page to write in Berlin time. */
function instant(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const at = new Date(v);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The newest value of a production table's date field; null when it cannot be read. */
async function newestOf(table: string, field: string): Promise<string | null> {
  const col = encodeURIComponent(field);
  const res = await supabaseFetch(
    `/rest/v1/${table}?select=${col}&order=${col}.desc.nullslast&limit=1`
  );
  if (!res.ok) return null;
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  // The one column asked for.
  return instant(Object.values(rows[0] ?? {})[0]);
}

/**
 * How many rows a catalog table holds (PostHog: events on the live site), and the newest by
 * its main date field. Not when that date is personal (a birthday): the newest is someone's.
 */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-catalog-rows", limit: 60 });
  if (admin instanceof NextResponse) return admin;
  const q = QUERY.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  const { source, table } = q.data;
  try {
    let rows: number | null = null;
    let newest: string | null = null;
    if (source === "production") {
      const known = buildCatalog(await productionSchema(), []).find(
        (t) => t.source === "production" && t.name === table
      );
      if (!known) return NextResponse.json({ error: "No such table." }, { status: 400 });
      const date = known.dateFields[0];
      // Not for a closed table (the audit log): it stays closed, its timing included.
      const dated =
        date && !known.closed && !known.fields.find((f) => f.name === date)?.privacy ? date : null;
      [rows, newest] = await Promise.all([
        countRows(`/rest/v1/${table}?select=*`),
        dated ? newestOf(table, dated) : null,
      ]);
    } else if (source === "posthog" && table === "events") {
      const r = await hogqlTable(
        // AP's own page views left out, as the sidebar's freshness reads them: a team member on
        // AP kept "Last event" fresh while the site itself went quiet.
        `SELECT count(), max(timestamp) FROM events WHERE ${SITE_EVENTS} AND coalesce(properties.$pathname, '') NOT LIKE '/admin%' LIMIT 1`,
        1
      );
      if (r.ok) {
        rows = Number(r.rows[0]?.[0]) || 0;
        // No events, no newest: max() of nothing is the zero time.
        newest = rows ? instant(r.rows[0]?.[1]) : null;
      }
    } else if (source === "ga4" || source === "ads" || source === "gsc") {
      // A row per channel or campaign per day, so counted from the rows the explorer reads:
      // the brain's copy, or Google itself for a live table (all its days, to today).
      const known = buildCatalog([], []).find((t) => t.source === source && t.name === table);
      const live = known ? liveRows(known.name, "2000-01-01", reportingDay(new Date())) : null;
      const all = known ? await (live ?? googleRows(known.name)) : null;
      if (!all) return NextResponse.json({ error: "No such table." }, { status: 400 });
      rows = all.length;
      // A monthly table's newest row ends on its month_to, not its first day.
      const last = all[all.length - 1];
      newest = instant(last?.month_to ?? last?.date);
    }
    return NextResponse.json({ rows, newest }, { headers: NO_STORE });
  } catch (err) {
    logger.error({ err }, "AP catalog rows failed");
    return NextResponse.json({ error: "Unable to count the rows." }, { status: 500 });
  }
}
