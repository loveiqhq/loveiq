/**
 * One answer to the cookie banner, stored in `cookie_consent_log`: our proof of consent
 * (Art. 7(1) GDPR), which CookieYes kept for us until 4 Dec 2026. Sent by
 * shared/consent/browser.ts (logConsent) on loveiq.org and on the Libido Blueprint's pages
 * (appliedpsychometrics.org), and by the banners of that site's static pages and of novutalent.com.
 *
 * Strict gates:
 *   - CSRF (double-submit header) for loveiq.org's pages. A sister site cannot hold our CSRF
 *     cookie, so its request passes on its exact Origin instead (SISTER_SITES), sent as text/plain
 *     so the browser needs no preflight. The company's static pages don't hold it either: a request
 *     from that site's own address, the Libido Blueprint's pages included, passes on that Origin.
 *     Anything else gets the CSRF check.
 *   - IP rate-limited at 20/min
 *   - Zod, strict: the answer's fields only
 *   - Accept all / Reject all must match the switches the banner showed
 *   - Probes write nothing
 *
 * The page's path is cut to its first segment here, whatever the browser sent: a report link
 * carries its access token after that. No IP address and no user agent are stored.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { COMPANY_SITE, onCompanySite } from "@shared/env/company-site";
import { verifyCsrfHeaderOrBody } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { isProbeRequest } from "@shared/http/probe-cookie";
import { supabaseFetch } from "@features/admin/server/supabase";
import { requestCountry } from "@features/mira/server/crisis";
import logger from "@shared/observability/logger";

const SISTER_SITES: Record<string, "novutalent.com"> = {
  "https://novutalent.com": "novutalent.com",
  "https://www.novutalent.com": "novutalent.com",
};

const schema = z
  .object({
    consentId: z.string().regex(/^[A-Za-z0-9+/_-]{16,64}$/),
    choice: z.enum(["accept_all", "reject_all", "custom"]),
    functional: z.boolean(),
    analytics: z.boolean(),
    advertisement: z.boolean(),
    version: z.string().regex(/^[a-z0-9.-]{1,32}$/),
    path: z.string().max(2048).optional(),
    _csrf: z.string().optional(),
  })
  .strict();

/** "/report/rpt_x?y" → "/report"; anything that is not a plain first segment → null. */
function firstSegment(path: string | undefined): string | null {
  const segment = (path ?? "").split(/[?#]/)[0]!.split("/")[1] ?? "";
  const clean = "/" + segment.toLowerCase();
  return /^\/[a-z0-9-]{0,64}$/.test(clean) ? clean : null;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const sister = origin ? SISTER_SITES[origin] : undefined;
  const cors: Record<string, string> = sister
    ? { "access-control-allow-origin": origin!, vary: "Origin" }
    : {};
  const reply = (status: number, body?: { error: string }) =>
    body
      ? NextResponse.json(body, { status, headers: cors })
      : new NextResponse(null, { status, headers: cors });

  let body: unknown = null;
  try {
    body = JSON.parse(await request.text());
  } catch {
    // Not JSON: refused below.
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return reply(400, { error: "Invalid input." });
  const a = parsed.data;
  // The company's banner asks about analytics alone, so that is all its Accept all covers.
  const host = request.headers.get("host");
  const company = !sister && onCompanySite(host);
  const acceptAll = a.choice === "accept_all";
  const beyondAnalytics = acceptAll && !company;
  if (
    a.choice !== "custom" &&
    (a.analytics !== acceptAll ||
      a.functional !== beyondAnalytics ||
      a.advertisement !== beyondAnalytics)
  ) {
    return reply(400, { error: "Invalid input." });
  }

  const sameOrigin = company && origin === `https://${host}`;
  if (!sister && !sameOrigin && !(await verifyCsrfHeaderOrBody(request, a._csrf))) {
    return reply(403, { error: "Invalid request." });
  }

  const rateLimit = await checkRateLimit(getClientIp(request), {
    bucket: "consent",
    limit: 20,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) return reply(429, { error: "Please try again later." });

  if (isProbeRequest(request.headers.get("cookie"))) return reply(204);

  try {
    const res = await supabaseFetch("/rest/v1/cookie_consent_log", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        site: sister ?? (company ? new URL(COMPANY_SITE).host : "loveiq.org"),
        consent_id: a.consentId,
        choice: a.choice,
        functional: a.functional,
        analytics: a.analytics,
        advertisement: a.advertisement,
        banner_version: a.version,
        path: firstSegment(a.path),
        country: requestCountry(request),
      }),
    });
    if (!res.ok) {
      logger.error({ status: res.status }, "consent: the answer could not be stored");
      return reply(500, { error: "Unable to save your choice." });
    }
  } catch (err) {
    logger.error({ err }, "consent: the answer could not be stored");
    return reply(500, { error: "Unable to save your choice." });
  }
  return reply(204);
}
