/**
 * Whether a visit to /survey shows the short guide (features/survey/ui/guide) to every run, not
 * only to Survey 2.0's (Mark, 8 Dec 2026: "Ideally it is rolled out 100% to gather data faster").
 * One switch, `survey_guide_all`, read with the default OFF, so a missing row or an unreadable
 * table leaves the guide to Survey 2.0's runs, as before. It changes only the cards before the
 * consent: each run keeps its own version's consent words, questions and minutes (SurveyPage).
 *
 * `?guide=all` previews it where previews are allowed: dev, previews and staging, and the e2e
 * server, whose SURVEY_SHEETS_PREVIEW=1 opens the survey's previews (as `?order=survey2` previews
 * Survey 2.0, survey2Switch.ts). Never production.
 */

import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";

export async function guideForAllVisit(guide: string | string[] | undefined): Promise<boolean> {
  const previewAllowed = isNonProdDeploy() || process.env.SURVEY_SHEETS_PREVIEW === "1";
  const param = Array.isArray(guide) ? guide[0] : guide;
  if (previewAllowed && param === "all") return true;
  try {
    return (await isFeatureEnabled("survey_guide_all", false)) === true;
  } catch {
    return false;
  }
}
