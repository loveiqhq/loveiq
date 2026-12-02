/**
 * Who may read the body confidence guide (/mira/guide), and where its specialist lead form shows.
 *
 * guide_paywall: the guide goes behind a €3.99 paywall (sync 2 Dec 2026). Until the checkout is
 * built the switch stays off, and as it has no row in system_flags it reads off: the guide is
 * open to everyone, as it has been since 1 Dec. Like every switch it fails open (a database
 * error reads as its default), so an outage never locks out a reader.
 *
 * guide_specialists: the board's "Find a qualified specialist" lead survey asks for an email and
 * a city, and promises matches "within [X days]". It shows on local, preview and staging builds,
 * and in production only once Eman (data protection) has agreed how leads are kept and Mark has
 * filled in the days. Fatih, 2 Dec 2026: "Build it, keep it off". Until then the form stores and
 * sends nothing.
 */
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";

export async function canReadGuide(): Promise<boolean> {
  return !(await isFeatureEnabled("guide_paywall", false));
}

export async function showSpecialists(): Promise<boolean> {
  return isNonProdDeploy() || (await isFeatureEnabled("guide_specialists", false));
}
