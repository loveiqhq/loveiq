import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";

/**
 * Whether the guides are sold: one switch for all of them (guide_paywall). On in local, preview
 * and staging builds, so the paywall can be tried and reviewed there (Fatih, 4 Dec 2026: "Let's
 * implement A on staging and work from there"); production reads the switch. Like every switch it
 * fails open: a database error reads as its default, off, and no reader is locked out by an outage.
 */
export async function guidePaywallOn(): Promise<boolean> {
  return isNonProdDeploy() || (await isFeatureEnabled("guide_paywall", false));
}
