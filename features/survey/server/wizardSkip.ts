/**
 * Whether a visit to /survey opens on its first question, with no wizard before it: the third
 * version of "Skip the landing page" (Mark, 30 Dec 2026: "skip the entire pre-survey wizard, dive
 * into the first question and after asking the name, we show the consent page"). proxy.ts deals the
 * version and keeps it in the landing cookie, read here while the test's switch is on. With the
 * switch off, or unreadable, everyone gets the wizard.
 *
 * `?variant=` decides for a check of one version, switch or not, as it does on the landing page,
 * whose redirect keeps it in the address.
 */

import { isLandingVariant, LANDING_VARIANT_COOKIE } from "@shared/experiments/landingVariant";
import { isFeatureEnabled } from "@shared/flags/system-flags";

export async function skipsWizardForVisit(
  variant: string | string[] | undefined,
  cookieHeader: string | null
): Promise<boolean> {
  const asked = Array.isArray(variant) ? variant[0] : variant;
  if (isLandingVariant(asked)) return asked === "lp_wizard_skipped";
  const held = `${LANDING_VARIANT_COOKIE}=lp_wizard_skipped`;
  if (!(cookieHeader ?? "").split("; ").includes(held)) return false;
  try {
    return (await isFeatureEnabled("landing_skip_test", false)) === true;
  } catch {
    return false;
  }
}
