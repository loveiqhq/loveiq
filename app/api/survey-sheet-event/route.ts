/**
 * Stores the survey's sheet events in our own `survey_sheet_event` (Eman, 17 Dec 2026: every click is
 * tracked and stored here, not only in PostHog): each opening and closing of a sheet between the
 * questions (features/survey/surveySheets.ts) and of the opt-in's miss-out sheet, as
 * features/analytics/client.ts sends them to PostHog. Keyed by the survey session, as the survey's
 * own tracking (survey_behavior_event) is.
 *
 * The survey's tracking gates: CSRF (the header, or the body for a beacon), 30 a minute per IP, a
 * strict body. Our own probes store nothing (shared/http/probe-cookie.ts). Best effort, as
 * /api/funnel-event: a failed insert is a warning, and the browser gets the same 204.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyCsrfHeaderOrBody } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { isProbeRequest } from "@shared/http/probe-cookie";
import logger from "@shared/observability/logger";
import { supabaseFetch } from "@features/admin/server/supabase";
import { AP_SHEET_IDS } from "@features/admin/server/ap/sheet-days";
import { getDeviceTypeFromUserAgent } from "@features/pricing/logic/reportPricing";

const SHEETS: ReadonlySet<string> = new Set(AP_SHEET_IDS);

const schema = z.object({
  session_id: z.string().uuid(),
  sheet: z.string().refine((s) => SHEETS.has(s)),
  question_id: z.string().min(1).max(10),
  event: z.enum(["shown", "closed"]),
  via: z
    .string()
    .regex(/^[a-z_]{1,32}$/)
    .optional(),
  outcome: z.enum(["yes", "not_now", "dismissed"]).optional(),
  ticked: z.boolean().optional(),
  // Clamped, never refused, as the survey's own tracking does: a sheet left open overnight still closed.
  ms_open: z
    .number()
    .int()
    .transform((ms) => Math.min(Math.max(ms, 0), 86_400_000))
    .optional(),
  _csrf: z.string().optional(),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);

  if (!(await verifyCsrfHeaderOrBody(request, body?._csrf))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const rateLimit = await checkRateLimit(getClientIp(request), {
    bucket: "survey-sheet-event",
    limit: 30,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }

  // Our own site checks are not readers: same answer, no row.
  if (isProbeRequest(request.headers.get("cookie"))) {
    return new NextResponse(null, { status: 204 });
  }

  const { _csrf: _, ...event } = parsed.data;
  const userAgent = request.headers.get("user-agent");
  try {
    const res = await supabaseFetch("/rest/v1/survey_sheet_event", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        ...event,
        // Phone or computer, as survey_behavior_event keeps it; never the User-Agent itself.
        device_type: userAgent ? getDeviceTypeFromUserAgent(userAgent) : null,
      }),
    });
    if (!res.ok) {
      const respBody = await res
        .clone()
        .text()
        .catch(() => "");
      logger.warn(
        {
          status: res.status,
          sheet: event.sheet,
          event: event.event,
          respBody: respBody.slice(0, 500),
        },
        "survey_sheet_event insert non-2xx"
      );
    }
  } catch (err) {
    logger.warn({ err, sheet: event.sheet, event: event.event }, "survey_sheet_event insert threw");
  }

  return new NextResponse(null, { status: 204 });
}
