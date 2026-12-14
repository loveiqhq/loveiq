/**
 * Acquisition-channel classification from a stored `utm_tracker` blob.
 *
 * Moved here from `features/checkout/server/fulfillment.ts` (which still
 * re-exports it) so both the purchase notification and the survey-completion
 * notification can share one implementation instead of the survey side growing
 * a second, subtly different copy.
 */

import { classifySource, type SourceClass } from "@features/admin/server/ap/facts";
import { taggedOf } from "@features/admin/server/ap/pay-to-start";
import { GATE_REVEAL_ARM_KEY } from "@shared/experiments/gateRevealArm";
import { isGateArmStamp, type GateArmStamp } from "@shared/experiments/gatePriceArm";

/** The tracker's key for the first page the browser opened, stamped by /api/survey. */
export const LANDING_PATH_TRACKER_KEY = "landing_path";

// Paid-traffic media identifiers (utm_medium). Anything here, or any utm_campaign
// at all, classifies the visit as a paid acquisition.
const PAID_UTM_MEDIA = new Set(["cpc", "ppc", "paid", "paid_social", "ads", "display"]);

export type TrafficInfo = {
  bucket: "Direct" | "Referral" | "Paid" | "Organic";
  source: string | null;
  medium: string | null;
  campaign: string | null;
  /**
   * A Google Ads click, proven by an auto-tagging click id (gclid, or
   * gbraid/wbraid on iOS) rather than inferred from utm_source — which anyone
   * can set to "google".
   */
  isGoogleAds: boolean;
  /** ValueTrack detail, when the tracking template supplies it. */
  keyword: string | null;
  matchType: string | null;
  network: string | null;
  /** AP-Analytics' channel (classifySource), as its Traffic page counts the visit. */
  channel?: SourceClass;
  /** The referring site's host, which the channel reads only on an untagged visit. */
  referrerHost?: string | null;
  /**
   * The first page this browser opened on the site (`landing_path`, stamped by
   * /api/survey from shared/url/utm.ts's first-touch record), e.g. a glossary term.
   * Absent before 2026-11-05 and on any survey sent without it.
   */
  landingPath?: string | null;
};

// Classify the visitor's acquisition channel from the survey_submission.utm_tracker
// JSON blob, for the Slack pings. utm_* values are user-controllable (they ride in
// on the landing URL), so callers MUST escape every string returned here before it
// reaches Slack. We deliberately ignore utm_content: invite links base64 the
// referrer's email into it, and that must never be echoed to Slack.
export function classifyTraffic(utmTracker: string | null): TrafficInfo {
  // Real utm values are short; cap each one so a padded/oversized tracker can't
  // blow past Slack's 3,000-char message limit (which would 400 the webhook).
  const MAX_UTM_LEN = 100;
  const str = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, MAX_UTM_LEN) : null;
  };

  let parsed: Record<string, unknown> = {};
  if (utmTracker?.trim()) {
    try {
      const json: unknown = JSON.parse(utmTracker);
      // Arrays are typeof "object" too — exclude them so we never read utm_* off
      // an array (which would silently mislabel as Direct).
      if (json !== null && typeof json === "object" && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      // Malformed tracker — treat the raw string as the source so we still
      // surface something rather than silently dropping it.
      parsed = { utm_source: utmTracker };
    }
  }

  const source = str(parsed.utm_source);
  const medium = str(parsed.utm_medium);
  const landingPath = str(parsed.landing_path); // LANDING_PATH_TRACKER_KEY
  const campaign = str(parsed.utm_campaign);

  let bucket: TrafficInfo["bucket"];
  if (!source && !medium && !campaign) {
    bucket = "Direct";
  } else if (source?.toLowerCase() === "referral") {
    bucket = "Referral";
  } else if (campaign || (medium && PAID_UTM_MEDIA.has(medium.toLowerCase()))) {
    bucket = "Paid";
  } else {
    bucket = "Organic";
  }

  const isGoogleAds = ["gclid", "gbraid", "wbraid"].some(
    (k) => typeof parsed[k] === "string" && (parsed[k] as string).trim() !== ""
  );

  return {
    bucket,
    source,
    medium,
    campaign,
    isGoogleAds,
    // ValueTrack lands in the standard utm slots when the Google Ads tracking
    // template is configured to write them; `matchtype`/`network` are the raw
    // ValueTrack names, captured verbatim when present.
    keyword: str(parsed.utm_term),
    matchType: str(parsed.matchtype),
    network: str(parsed.network),
    ...(landingPath ? { landingPath } : {}),
    // AP-Analytics' own reading of where they came from, so the Slack line and the dashboard
    // agree: an organic search, an AI assistant, an email, a social app or another site,
    // from the tags or, for an untagged visit, the referring site (an organic Google visit
    // read "Direct" before, its referrer_host unread).
    channel: classifySource(taggedOf(utmTracker)),
    referrerHost: str(parsed.referrer_host),
  };
}

/**
 * Read the A/B arms stamped onto a submission's `utm_tracker` at submit time
 * (`app/api/survey/route.ts`). Returns the RAW stored values.
 *
 * Deliberately does NOT collapse unrecognised values to "control" the way
 * `recordVisit.ts`, the admin explorer and the `get_landing_variant_funnel` RPC
 * all do — that collapse is why round-2 `white_prev` traffic is currently
 * reported as the retired dark arm.
 */
export function readStampedArms(utmTracker: string | null): {
  landing: string | null;
  survey: string | null;
} {
  if (!utmTracker?.trim()) return { landing: null, survey: null };
  try {
    const json: unknown = JSON.parse(utmTracker);
    if (json === null || typeof json !== "object" || Array.isArray(json)) {
      return { landing: null, survey: null };
    }
    const blob = json as Record<string, unknown>;
    const pick = (value: unknown) =>
      typeof value === "string" && value.trim() ? value.trim() : null;
    return { landing: pick(blob.landing_variant), survey: pick(blob.survey_variant) };
  } catch {
    return { landing: null, survey: null };
  }
}

/**
 * The reader's half of Mark's 50/50 of the EUR 1.99 page, as the survey's submit stamped it
 * (`gate_reveal_arm`, app/api/survey/route.ts), or of the price tests that replaced it, under
 * the same key (`fixed`, `choose`, then `choose_199`, `choose_399`:
 * shared/experiments/gatePriceArm.ts). Only real halves count.
 * Null when nothing valid is stamped: no test ran, they paid before the survey, or the survey
 * carried no tracker (mergeTrackerArm stamps nothing on an empty one).
 */
export function readGateRevealStamp(utmTracker: string | null): GateArmStamp | null {
  if (!utmTracker?.trim()) return null;
  try {
    const json: unknown = JSON.parse(utmTracker);
    if (json === null || typeof json !== "object" || Array.isArray(json)) return null;
    // eslint-disable-next-line security/detect-object-injection -- a constant key.
    const value = (json as Record<string, unknown>)[GATE_REVEAL_ARM_KEY];
    return isGateArmStamp(value) ? value : null;
  } catch {
    return null;
  }
}
