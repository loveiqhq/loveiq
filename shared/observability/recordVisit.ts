import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { isLandingVariant } from "@shared/experiments/landingVariant";
import { PAY_TO_START_JOURNEY } from "@features/pay-to-start/logic/journey";
import { isPayToStartOfferId } from "@features/pay-to-start/logic/offer";
import { sanitizeReferrerHost, sanitizeUtmSource } from "@shared/url/utm";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

/**
 * Where a visit came from and its campaign's other tags, as proxy.ts reads them off the request
 * (the x-liq-new-visit-ref, -medium and -campaign headers): the referring site's host, and the
 * link's utm_medium and utm_campaign. And the visitor's network (AS number) and country, as
 * CloudFront tells the app (CloudFront-Viewer-ASN and -Country).
 */
export type VisitTags = {
  ref?: string;
  medium?: string;
  campaign?: string;
  asn?: string;
  country?: string;
};

/** An AS number is unsigned 32-bit; 0 is reserved. */
const MAX_ASN = 4_294_967_295;

/**
 * The visitor's network and country as the visit row keeps them (20261214230000), or nothing.
 * Cleaned like the other tags: they arrive on request headers. Never the address they come from.
 */
function visitNetwork(tags?: VisitTags): { asn?: number; country?: string } {
  const asn = Number(tags?.asn);
  const country = tags?.country ?? "";
  return {
    ...(/^[1-9]\d{0,9}$/.test(tags?.asn ?? "") && asn <= MAX_ASN ? { asn } : {}),
    ...(/^[A-Z]{2}$/.test(country) ? { country } : {}),
  };
}

/**
 * Record ONE aggregate, non-identifying daily unique-visit in `funnel_event`.
 *
 * Called from the root layout via `after()` when `proxy.ts` flags a fresh daily
 * visit (consent-independent — it's the denominator for the Visitor→Survey-start
 * CVR, which the consent-gated `__liq_vid` pinger massively under-counted).
 *
 * Privacy: the `visitor_id` is a throwaway random UUID that is NOT persisted
 * client-side and is not linkable to a person or across days — it only makes
 * `COUNT(DISTINCT visitor_id)` equal the number of daily visits. Per-browser
 * daily dedup is handled by the short-lived `liq_dv` cookie in middleware, so
 * this writes at most once per browser per day. Best-effort: a failure must
 * never affect the page.
 */
async function writeFunnelEvent(
  eventType: "unique_visitor" | "survey_page_view",
  variant: string,
  utmSource?: string,
  offer?: string,
  tags?: VisitTags
): Promise<void> {
  const supabaseUrl = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) return;

  // Re-sanitize at the write boundary — do NOT trust the header to have been
  // cleaned. `x-liq-new-visit-utm` is copied from inbound request headers in
  // proxy.ts, so a spoofed/echoed header could otherwise inject arbitrary text
  // into funnel_event.utm_source. This is the single choke point every caller
  // routes through (mirrors the `variant` clamp below).
  const cleanUtm = sanitizeUtmSource(utmSource);

  const row: Record<string, unknown> = {
    visitor_id: crypto.randomUUID(),
    day: reportingDay(),
    event_type: eventType,
    // Landing A/B arm, stored RAW so the arms stay distinguishable (see proxy.ts).
    //
    // This used to be `variant === "white" ? "white" : "control"`, which wrote
    // round-2's `white_prev` under round-1's RETIRED `control` label. Because
    // this is the server write path, that destroyed the arm at write time: it
    // left one column conflating genuine June dark traffic with today's
    // `white_prev`, and every consumer splitting on it (get_funnel_cvr_sparklines,
    // get_landing_variant_funnel, the admin explorer) reported `white_prev` as
    // "dark". Rows written BEFORE this fix stay ambiguous and must never be
    // relabelled — per-arm visitor counts are only trustworthy from here on.
    //
    // Still clamped, just to the real arm set instead of collapsing: the header
    // this arrives on is copied from an inbound request in proxy.ts, so an
    // unrecognised value must not reach the column.
    // isLandingVariant, not normalizeLandingVariant: the normaliser defaults
    // anything unrecognised to "white", which is exactly the mis-attribution
    // proxy.ts now avoids by sending "unknown". Normalising here would undo
    // it one layer down.
    // `pay_to_start` is not an arm: it marks the pay-first journey's visits (its
    // page, and the survey a buyer opens), so no arm is credited with them.
    landing_variant:
      isLandingVariant(variant) || variant === PAY_TO_START_JOURNEY ? variant : "unknown",
    // Last-touch acquisition source for THIS visit (re-sanitized above).
    // Omitted (stays NULL) for direct/untagged visits so COUNT(utm_source)
    // reflects only real campaign traffic.
    ...(cleanUtm ? { utm_source: cleanUtm } : {}),
    // Which pay-to-start offer's page (20261023150000): on that journey's visits only, and
    // only a real offer, as the label above is clamped (the header comes from proxy.ts).
    ...(variant === PAY_TO_START_JOURNEY && isPayToStartOfferId(offer) ? { offer } : {}),
  };

  // Where the visit came from and its campaign's medium and name (20261130120000), cleaned
  // again for the source's reason: they arrive on request headers. The referrer is a host,
  // never one of ours. Each is left out (NULL) when the visit has none.
  const ref = sanitizeReferrerHost(tags?.ref);
  const medium = sanitizeUtmSource(tags?.medium);
  const campaign = sanitizeUtmSource(tags?.campaign);
  const referred = {
    ...row,
    ...(ref ? { referrer_host: ref } : {}),
    ...(medium ? { utm_medium: medium } : {}),
    ...(campaign ? { utm_campaign: campaign } : {}),
  };
  const tagged = { ...referred, ...visitNetwork(tags) };

  const insert = (body: Record<string, unknown>) =>
    fetchWithTimeout(`${supabaseUrl}/rest/v1/funnel_event`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(body),
      timeoutMs: 3000,
    });
  const refusal = async (res: Response) =>
    res
      .clone()
      .text()
      .catch(() => "");

  // This code can reach production before its migrations do: the insert then names columns the
  // table doesn't have yet (PostgREST's PGRST204), and the visit would be lost with them. It is
  // written again without the newest ones first (the network, 20261214230000), then without the
  // referrer and campaign tags (20261130120000): the visit count is the landing test's denominator.
  const bodies = [tagged, referred, row].filter(
    (b, i, all) => i === 0 || Object.keys(b).length < Object.keys(all[i - 1]!).length
  );
  try {
    let res = await insert(tagged);
    let body = res.ok ? "" : await refusal(res);
    for (const next of bodies.slice(1)) {
      if (res.ok || !body.includes("PGRST204")) break;
      logger.warn(
        { body: body.slice(0, 200) },
        `recordFunnelEvent(${eventType}): written again without its newest tags, the table lacks their columns`
      );
      res = await insert(next);
      body = res.ok ? "" : await refusal(res);
    }
    if (!res.ok) {
      logger.warn(
        { status: res.status, body: body.slice(0, 200) },
        `recordFunnelEvent(${eventType}) insert non-2xx`
      );
    }
  } catch (err) {
    logger.warn({ err, eventType }, "recordFunnelEvent failed");
  }
}

/**
 * The new daily visit proxy.ts flagged on this request, as recordUniqueVisit's arguments (arm,
 * source, pay-to-start offer, where it came from and the visitor's network); null when none. Read
 * in the root layout.
 */
export function flaggedVisit(
  headers: Pick<Headers, "get">
): [variant: string, utmSource?: string, offer?: string, tags?: VisitTags] | null {
  const variant = headers.get("x-liq-new-visit");
  if (!variant) return null;
  const ref = headers.get("x-liq-new-visit-ref") ?? undefined;
  const medium = headers.get("x-liq-new-visit-medium") ?? undefined;
  const campaign = headers.get("x-liq-new-visit-campaign") ?? undefined;
  // CloudFront's own: it overwrites a copy the visitor sends, and Caddy refuses a request that
  // didn't come through it (infra/host/caddy/Caddyfile).
  const asn = headers.get("cloudfront-viewer-asn") ?? undefined;
  const country = headers.get("cloudfront-viewer-country") ?? undefined;
  return [
    variant,
    headers.get("x-liq-new-visit-utm") ?? undefined,
    headers.get("x-liq-new-visit-offer") ?? undefined,
    ref || medium || campaign || asn || country
      ? { ref, medium, campaign, asn, country }
      : undefined,
  ];
}

/**
 * One aggregate daily unique-visit, as described above. `offer`: the pay-to-start page's;
 * `tags`: where the visit came from and its campaign's other tags.
 */
export async function recordUniqueVisit(
  variant: string,
  utmSource?: string,
  offer?: string,
  tags?: VisitTags
): Promise<void> {
  return writeFunnelEvent("unique_visitor", variant, utmSource, offer, tags);
}

/**
 * One aggregate daily SURVEY-PAGE view — the consent-independent sibling of the
 * visit count, written by the same code path with the same throwaway per-day id
 * and the same Berlin day clock.
 *
 * WHY IT EXISTS. The step above it in the funnel was `survey_engine_mount`,
 * which the BROWSER posts using the `__liq_vid` cookie — and proxy.ts mints that
 * cookie only after the visitor clicks Accept. So the numerator was
 * consent-gated while its denominator was not, and /admin labelled the
 * difference "Bounced on landing". Measured 2026-09-19 over 30 days: 637
 * visitors reached the consent-gated step against 977 server-written survey
 * drafts, and of 3,172 mount ids all time only 632 (20%) ever appear as a
 * `unique_visitor` id at all — a per-day random UUID against a persistent
 * cookie value, so the two could not be compared even in principle.
 *
 * This is a NEW event type, not a change to the old one. Both run side by side:
 * the existing series keeps its meaning, nothing is double counted, and the
 * difference between them is a direct readout of the consent gap — which is
 * worth being able to see rather than assume.
 */
export async function recordSurveyPageView(variant: string, utmSource?: string): Promise<void> {
  return writeFunnelEvent("survey_page_view", variant, utmSource);
}
