/**
 * Persists top-of-funnel signals to `funnel_event` so the daily Slack digest
 * can render its Saw-Q1 row (its visitors are proxy.ts's own count). These
 * events fire BEFORE any survey_submission exists, which is why they can't live in analytics_event
 * (NOT NULL FK to survey_submission). The Libido Blueprint's steps go to a table of their own,
 * `libido_blueprint_step`: PostHog copies funnel_event from production, and the privacy policy
 * promises that none of the tools gets how far people get in that test (§7.4).
 *
 * Strict gates:
 *   - CSRF token required (double-submit cookie; body fallback for beacon)
 *   - IP rate-limited at 30/min
 *   - Only the event types in ALLOWED_EVENTS are accepted
 *   - PK (visitor_id, day, event_type) makes duplicates a silent no-op
 *
 * Body: {
 *   event: one of ALLOWED_EVENTS,
 *   visitor_id: uuid,
 *   utm_source?, utm_medium?, utm_campaign?: string,
 *   day?: "YYYY-MM-DD", // a Libido Blueprint report's: its survey's day
 *   _csrf?: string,  // sendBeacon fallback
 * }
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyCsrfHeaderOrBody } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { supabaseFetch } from "@features/admin/server/supabase";
import { reportingDay } from "@shared/time/reporting-day";
import { sanitizeUtmSource } from "@shared/url/utm";
import { cookies } from "next/headers";
import { isLandingVariant, LANDING_VARIANT_COOKIE } from "@shared/experiments/landingVariant";
import { isProbeRequest } from "@shared/http/probe-cookie";
import logger from "@shared/observability/logger";
import { LIBIDO_STEPS } from "@features/libido-blueprint/logic/steps";
import { PAY_TO_START_JOURNEY, readPrepaidToken } from "@features/pay-to-start/logic/journey";

// Top-of-funnel signals that all predate survey_submission, so analytics_event
// can't host them — see funnel_event migrations for the table-level CHECK
// constraint (which must list every one of them but the last):
//   • survey_engine_mount                        — original. unique_visitor was too, until
//     13 Dec 2026: a visit is a real page load, counted by proxy.ts alone, and a beacon is
//     never one (nothing has sent it here since the server took the count over, 14 Jun 2026)
//   • intro_slide_1..4                           — 2026-05-29 longitudinal digest
//   • the intro cards' own steps (view, back, skip) — 20261014120200, applied first
//   • prepaid_gate_viewed / prepaid_checkout_started — the June pay-first test's two, which
//     the CHECK kept; pay to start (/sexual-archetype) sends them again since 18.10
//   • guide_card_1..3, guide_back_2..3, guide_skip_1..3 — the short guide in place of the intro
//     (Survey 2.0's runs, and every run while survey_guide_all is on; 20261123130000, applied first)
//   • LIBIDO_STEPS — the Libido Blueprint's own, from its start page to its report's prices, in
//     libido_blueprint_step (20261225230000, applied first)
const ALLOWED_EVENTS = [
  "survey_engine_mount",
  "intro_slide_1",
  "intro_slide_2",
  "intro_slide_3",
  "intro_slide_4",
  "intro_view",
  "consent_view",
  "intro_back_1",
  "intro_back_2",
  "intro_back_3",
  "intro_back_4",
  "intro_skip_1",
  "intro_skip_2",
  "intro_skip_3",
  "intro_skip_4",
  "consent_back",
  "prepaid_gate_viewed",
  "prepaid_checkout_started",
  "guide_card_1",
  "guide_card_2",
  "guide_card_3",
  "guide_back_2",
  "guide_back_3",
  "guide_skip_1",
  "guide_skip_2",
  "guide_skip_3",
  ...LIBIDO_STEPS,
] as const;

/**
 * Pay to start's page view and checkout click. Not a landing arm's: they are stored under
 * `pay_to_start`, whatever arm cookie the browser holds, and get a bucket of their own.
 */
const PAY_TO_START_EVENTS: ReadonlySet<string> = new Set([
  "prepaid_gate_viewed",
  "prepaid_checkout_started",
]);

/**
 * How far people get in the Libido Blueprint. It lives on the company's site and is no LoveIQ visit,
 * so its steps carry no landing arm, and have a bucket of their own. Their day is Berlin's, as its
 * surveys and payments are counted beside them (features/admin/server/ap/libido-blueprint.ts).
 */
const LIBIDO_EVENTS: ReadonlySet<string> = new Set(LIBIDO_STEPS);

/** Its report's, the last three. Only these may name an earlier day: their survey's. */
const REPORT_EVENTS: ReadonlySet<string> = new Set(LIBIDO_STEPS.slice(-3));

/**
 * The steps added with the intro cards' Back and Skip, on a rate-limit bucket of their own, and
 * the short guide's, which takes the intro's place on it.
 */
const INTRO_STEPS: ReadonlySet<string> = new Set([
  "intro_view",
  "consent_view",
  "intro_back_1",
  "intro_back_2",
  "intro_back_3",
  "intro_back_4",
  "intro_skip_1",
  "intro_skip_2",
  "intro_skip_3",
  "intro_skip_4",
  "consent_back",
  "guide_card_1",
  "guide_card_2",
  "guide_card_3",
  "guide_back_2",
  "guide_back_3",
  "guide_skip_1",
  "guide_skip_2",
  "guide_skip_3",
]);

const schema = z.object({
  event: z.enum(ALLOWED_EVENTS),
  visitor_id: z.string().uuid(),
  // Generous bound only to reject abuse — sanitizeUtmSource() below is the real
  // length authority (slice 0,64). A raw value between 64 and 2048 chars is
  // trimmed-and-stored, NOT rejected, so an over-long UTM never drops the whole
  // survey_engine_mount event (that event is the consent-free start denominator).
  utm_source: z.string().max(2048).optional(),
  utm_medium: z.string().max(2048).optional(),
  utm_campaign: z.string().max(2048).optional(),
  day: z.iso.date().optional(),
  _csrf: z.string().optional(),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // Why a body was refused, never the body (it carries a visitor's ids): the persona walks'
    // iPhone runs have met a 400 here on every walk since 2026-10-19, and nothing said why.
    // An empty or unreadable body (`body: null`) points at the browser's beacon (the walks'
    // was Playwright's WebKit emptying Blob beacons under a request route; the senders send
    // strings since 04.11), a named field at the caller. A warning: the logger mirrors only
    // errors to Slack.
    logger.warn(
      {
        body: body === null ? null : typeof body,
        // The field only, and a few: a metadata key is the sender's text, any length.
        issues: parsed.error.issues
          .slice(0, 5)
          .map((i) => `${String(i.path[0] ?? "(root)")}:${i.code}`),
      },
      "funnel-event: refused a body that does not parse"
    );
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }

  if (!(await verifyCsrfHeaderOrBody(request, parsed.data._csrf))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const ip = getClientIp(request);
  // The intro cards' own steps (14 Oct 2026) get a bucket of their own, so they never use up
  // the one survey_engine_mount (the start count) and the visit and slide pings share.
  const rateLimit = await checkRateLimit(ip, {
    bucket: INTRO_STEPS.has(parsed.data.event)
      ? "funnel-event-intro"
      : PAY_TO_START_EVENTS.has(parsed.data.event)
        ? "funnel-event-pay-to-start"
        : LIBIDO_EVENTS.has(parsed.data.event)
          ? "funnel-event-libido"
          : "funnel-event",
    limit: 30,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Rate limited." }, { status: 429 });
  }

  // Our own site checks are not visitors (shared/http/probe-cookie.ts): their intro steps
  // would read as real people's in AP-Analytics. Same answer, no row.
  if (isProbeRequest(request.headers.get("cookie"))) {
    return new NextResponse(null, { status: 204 });
  }

  const { event, visitor_id, utm_source, utm_medium, utm_campaign, day } = parsed.data;
  void parsed.data._csrf;
  // Authoritative server-side normalization (same policy as proxy.ts) so both
  // funnel_event writers store byte-identical channel labels even if a client
  // sends a raw/dirty value.
  const cleanUtm = sanitizeUtmSource(utm_source);
  const medium = sanitizeUtmSource(utm_medium);
  const campaign = sanitizeUtmSource(utm_campaign);

  // PK (visitor_id, day, event_type) handles dedup — duplicates are no-ops
  // thanks to Prefer: resolution=ignore-duplicates.
  try {
    const armFromCookie = (await cookies()).get(LANDING_VARIANT_COOKIE)?.value ?? null;
    const libido = LIBIDO_EVENTS.has(event);
    const today = libido ? reportingDay() : new Date().toISOString().slice(0, 10);
    const table = libido ? "libido_blueprint_step" : "funnel_event";

    const insertRes = await supabaseFetch(`/rest/v1/${table}`, {
      method: "POST",
      headers: {
        Prefer: "return=minimal,resolution=ignore-duplicates",
      },
      body: JSON.stringify({
        visitor_id,
        // A Libido Blueprint report's steps count on its survey's day, so a reader who comes back
        // counts once and beside the survey they finished.
        day: REPORT_EVENTS.has(event) && day && day < today ? day : today,
        event_type: event,
        ...(cleanUtm ? { utm_source: cleanUtm } : {}),
        ...(medium ? { utm_medium: medium } : {}),
        ...(campaign ? { utm_campaign: campaign } : {}),
        // The landing arm, read SERVER-SIDE from the sticky cookie rather than
        // taken from the request body. The body version was client-attested on a
        // surface that decides which homepage ships: this route accepts a
        // client-chosen visitor_id at 30 requests/min/IP, so a caller could have
        // written tens of thousands of survey-start rows a day naming whichever
        // arm it wanted, with no matching visit row. The fetch is same-origin, so
        // the cookie arrives anyway — reading it here is both the smaller diff
        // and one trust boundary fewer.
        // Pay to start: its own two steps, and every step of a survey opened by a browser
        // that paid before it (its entitlement cookie), as proxy.ts labels that survey's
        // page view. Otherwise an arm cookie from an earlier visit to "/" credited that arm
        // with a buyer's survey start that no visit of the arm led to.
        ...(libido
          ? {}
          : PAY_TO_START_EVENTS.has(event) || readPrepaidToken(request.headers.get("cookie"))
            ? { landing_variant: PAY_TO_START_JOURNEY }
            : isLandingVariant(armFromCookie)
              ? { landing_variant: armFromCookie }
              : {}),
      }),
    });

    if (!insertRes.ok) {
      // Best-effort tracking route — log at WARN, not ERROR. The pino->Slack
      // hook only mirrors error/fatal, so warn keeps the signal in Vercel logs
      // for diagnosis without paging ops on every transient Supabase blip /
      // tracking-event-related condition. Capture response body so root cause
      // is visible (PostgREST returns JSON with code+message+details on 4xx).
      const respBody = await insertRes
        .clone()
        .text()
        .catch(() => "");
      logger.warn(
        { status: insertRes.status, event, respBody: respBody.slice(0, 500) },
        `${table} insert non-2xx`
      );
    }
  } catch (err) {
    // Network / fetch error — same posture: warn, not error. The route already
    // returns 204 to the client so this never bubbles up as user-visible.
    logger.warn({ err, event }, "funnel_event insert threw");
  }

  return new NextResponse(null, { status: 204 });
}
