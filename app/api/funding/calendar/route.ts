import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { fundingCalendar } from "@features/funding/logic/calendar";
import { isTech } from "@features/funding/logic/types";
import { techSheetId } from "@features/funding/server/sheet-api";
import { loadRows } from "@features/funding/server/store";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A wrong or missing key looks exactly like a feed that does not exist. */
const notFound = () => NextResponse.json({ error: "Not found." }, { status: 404 });

function keyMatches(given: string | null): boolean {
  const expected = process.env.FUNDING_CALENDAR_KEY?.trim();
  if (!expected || expected.length < 24 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * GET /api/funding/calendar?key=...[&desk=tech]
 *
 * The Funding Radar's deadlines and Ajna's own target dates as an iCalendar feed, for Google
 * Calendar's "From URL" subscription (features/funding/logic/calendar.ts). `desk=tech` is Eman's
 * feed: the AI, cloud and software credits and perks, which Ajna's no longer carries. Read-only;
 * the secret key in the URL (FUNDING_CALENDAR_KEY) is the only access. Rate-limited per IP.
 */
export async function GET(request: Request) {
  const limit = await checkRateLimit(getClientIp(request), {
    bucket: "funding-calendar",
    limit: 30,
    windowMs: 60_000,
  });
  if (!limit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }
  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key"))) return notFound();
  const tech = params.get("desk") === "tech";
  try {
    // Hers drops his rows only while his desk exists (FUNDING_TECH_SHEET_ID), as the Sheets do.
    const split = Boolean(techSheetId());
    const rows = (await loadRows()).filter((r) => (tech ? isTech(r) : !split || !isTech(r)));
    const ics = fundingCalendar(rows, new Date(), tech ? "Tech credit deadlines" : undefined);
    return new NextResponse(ics, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="funding-deadlines.ics"',
        "Cache-Control": "private, max-age=900",
      },
    });
  } catch (err) {
    logger.error({ err }, "funding calendar failed");
    return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
  }
}
