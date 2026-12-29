/**
 * Who reads a whole guide (/mira/guide, /guides/novelty-and-play/read), and where its specialist
 * lead form shows.
 *
 * guide_paywall: a guide sells for €3.99 (sync 2 Dec 2026), and only a buyer reads any of it
 * (Mark, 8 Dec 2026; the free half of 4 Dec is gone). It is on in local, preview and staging
 * builds, and in production only once its row says so (features/guide-purchase/server/paywall.ts);
 * until then the guide stays open to everyone, as it has been since 1 Dec. A reader who bought it
 * holds the purchase's token in a cookie, which opens the whole guide.
 *
 * guide_specialists: the board's "Find a qualified specialist" lead survey asks for an email and
 * a city, and promises matches "within 3 days" (Mark, 3 Dec 2026). It shows on local, preview and
 * staging builds, and in production only once Eman (data protection) has agreed how leads are
 * kept. Fatih, 2 Dec 2026: "Build it, keep it off". Until then the form stores and sends
 * nothing. Mark, 5 Dec 2026: the guide shows the finder, "to see if users have an intent"; its
 * steps are counted as the guide's events (specialist_section_view, match_*), never with what was
 * typed.
 */
import { GUIDE_TOKEN_REGEX, type GuideId } from "@features/guide-purchase/logic/journey";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { hasPaidGuide } from "@features/guide-purchase/server/purchase";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import logger from "@shared/observability/logger";

export type GuideAccess = "full" | "locked";

/**
 * "full" draws the whole guide; "locked" sends the reader to its landing page, which sells it.
 *
 * - The paywall off: the whole guide, for everyone.
 * - `preview` (?preview=1) outside production: the whole guide, so it can still be reviewed
 *   where the paywall is always on. Production ignores it.
 * - Otherwise the reader's purchase token (`token`, from their cookie) must be a paid purchase of
 *   this guide.
 *   Anything that isn't shaped like a token is never looked up, so a made-up cookie opens
 *   nothing. A lookup that fails reads as paid, as the switch fails open: an outage never locks
 *   out a buyer, and a token has to be well formed to get that far.
 */
export async function guideAccess({
  guide,
  token,
  preview,
}: {
  guide: GuideId;
  token: string | null;
  preview: boolean;
}): Promise<GuideAccess> {
  if (!(await guidePaywallOn())) return "full";
  if (preview && isNonProdDeploy()) return "full";
  if (!token || !GUIDE_TOKEN_REGEX.test(token)) return "locked";
  try {
    return (await hasPaidGuide(token, guide)) ? "full" : "locked";
  } catch {
    // Not logged with the error: a timeout's message carries the URL, and with it the token.
    logger.warn("guide purchase: access lookup failed, the guide opens (fails open)");
    return "full";
  }
}

export async function showSpecialists(): Promise<boolean> {
  return isNonProdDeploy() || (await isFeatureEnabled("guide_specialists", false));
}
