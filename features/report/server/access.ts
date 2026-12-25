import { reportSections } from "@/data/report-general";
import type { ReportPurchasePlanId } from "@features/checkout/server/reportPurchase";
import { INITIAL_UNLOCK_SECTION_ID } from "@features/report/logic/initialUnlock";

export const ESSENTIALS_SECTION_IDS = [
  "summary",
  "attachment_style",
  "core_insecurities",
  "confidence_level",

  "typical_beliefs",
  "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
] as const;

const ESSENTIALS_SECTION_SET = new Set<string>(ESSENTIALS_SECTION_IDS);

export type ReportAccessPlan = ReportPurchasePlanId | null;

export function isReportPurchasePlan(value: unknown): value is ReportPurchasePlanId {
  return (
    value === "essentials" || value === "full_report" || value === "core" || value === "all_reports"
  );
}

export function getStrongestReportAccessPlan(
  plans: Array<ReportPurchasePlanId | null | undefined>
): ReportAccessPlan {
  let strongest: ReportPurchasePlanId | null = null;

  for (const plan of plans) {
    if (!plan) continue;
    if (!strongest || getPlanPriority(plan) > getPlanPriority(strongest)) {
      strongest = plan;
    }
  }

  return strongest;
}

function getPlanPriority(plan: ReportPurchasePlanId) {
  switch (plan) {
    case "essentials":
      return 1;
    case "full_report":
      return 2;
    case "core":
      return 3;
    case "all_reports":
      return 4;
    default:
      return 0;
  }
}

/**
 * Whether the user's current `accessPlan` already covers `targetPlan`. Used by
 * the pricing modal to show an "owned" pill instead of a buy button when the
 * user is already entitled (e.g. full_report owns essentials).
 */
export function doesAccessPlanCover(
  accessPlan: ReportAccessPlan,
  targetPlan: ReportPurchasePlanId
): boolean {
  if (!accessPlan) return false;
  return getPlanPriority(accessPlan) >= getPlanPriority(targetPlan);
}

/**
 * Whether the reader holds the full report for the archetype on screen.
 *
 * `accessPlan` describes the reader's OWN report (it is scoped to their archetype in
 * the report API), while a single report bought for another archetype lives only in
 * `archetypeTiers`. Asking either one alone got the unlock bar wrong both ways: shown
 * over a report that was already bought, or hidden over the reader's own report
 * after they bought someone else's.
 */
export function ownsFullReportFor(
  accessPlan: ReportAccessPlan,
  archetypeTiers: Readonly<Record<string, "essentials" | "full_report">> | null | undefined,
  archetype: string | null | undefined
): boolean {
  if (accessPlan === "all_reports") return true;
  // The archetype's own tier first, as isSectionUnlockedForPlan locks its chapters: an
  // Essentials report bought for another archetype is not a full one because the reader's
  // own plan is (the nav then said "all yours" over locked chapters).
  const tier =
    archetype && archetypeTiers
      ? new Map(Object.entries(archetypeTiers)).get(archetype)
      : undefined;
  if (tier) return tier === "full_report";
  return doesAccessPlanCover(accessPlan, "full_report");
}

/**
 * Per-archetype ownership for the pricing modal.
 *
 * The pricing modal can open scoped to a specific archetype (e.g. when a user
 * clicks rank 2 in "Probability of Other Archetypes"). Ownership is decided
 * per archetype, not globally:
 *
 *   - `all_reports` covers every archetype at full_report tier.
 *   - For any archetype, if the user has bought `full_report` for it both
 *     Essentials and Full Report cards show as owned.
 *   - If the user has bought `essentials` for it the Essentials card shows as
 *     owned and Full Report stays buyable (upgrade path).
 *   - The `unlockedTier` argument is the tier the user holds for the
 *     specific archetype the modal is scoped to (null = nothing yet).
 */
export function isPlanOwnedForArchetype({
  accessPlan,
  targetPlan,
  unlockedTier,
}: {
  accessPlan: ReportAccessPlan;
  targetPlan: ReportPurchasePlanId;
  unlockedTier: "essentials" | "full_report" | null;
}): boolean {
  if (accessPlan === "all_reports") return true;
  // A core buyer owns the core tier (their top-3 are unlocked at full_report);
  // they can still upgrade to all_reports. Checked before the unlockedTier guard
  // so it holds even while viewing a not-yet-unlocked archetype.
  if (accessPlan === "core" && targetPlan === "core") return true;
  if (targetPlan === "all_reports") return false;
  if (!unlockedTier) return false;
  if (targetPlan === "essentials") return true; // any tier covers essentials
  if (targetPlan === "full_report") return unlockedTier === "full_report";
  return false;
}

export function isSectionIncludedInEssentials(sectionId: string) {
  return ESSENTIALS_SECTION_SET.has(sectionId);
}

/**
 * Decide whether a section is unlocked for the user. `archetypeTier` is the
 * tier the user holds for the archetype being viewed; if it's `null` we fall
 * back to the global `accessPlan` (still relevant for `all_reports` and for
 * the legacy primary-only path).
 */
export function isSectionUnlockedForPlan({
  accessPlan,
  archetypeTier,
  isPremium,
  sectionId,
}: {
  accessPlan: ReportAccessPlan;
  archetypeTier?: "essentials" | "full_report" | null;
  isPremium: boolean;
  sectionId: string;
}) {
  if (!isPremium) return true;
  if (accessPlan === "all_reports") return true;
  // `core` buys the reader's top-3 archetypes at full_report tier, and the
  // primary is rank 1 by definition — so it always covers the archetype being
  // gated here. It was missing from this ladder, which left `effectiveTier`
  // null and locked EVERY premium section for core buyers whenever no
  // per-archetype tier was passed (every server call site). Keep it as a
  // fallback even now that the route passes a tier: a core purchase whose
  // archetype_tiers write failed must still open the report they paid for.
  const effectiveTier =
    archetypeTier ??
    (accessPlan === "core"
      ? "full_report"
      : accessPlan === "full_report" || accessPlan === "essentials"
        ? accessPlan
        : null);
  if (!effectiveTier) return false;
  if (effectiveTier === "full_report") return true;
  return isSectionIncludedInEssentials(sectionId);
}

/**
 * Whether a reader may read one chapter of an archetype's report in full: it is free, their plan
 * or their tier for that archetype opens it, or the initial unlock does. A chapter the catalog
 * doesn't list counts as paid.
 */
export function mayReadChapter({
  sectionId,
  accessPlan,
  archetypeTier,
  initialUnlock,
}: {
  sectionId: string;
  accessPlan: ReportAccessPlan;
  archetypeTier: "essentials" | "full_report" | null;
  /** The reader holds it, and this archetype is their own: it opens no other. */
  initialUnlock: boolean;
}): boolean {
  return (
    (initialUnlock && sectionId === INITIAL_UNLOCK_SECTION_ID) ||
    isSectionUnlockedForPlan({
      accessPlan,
      archetypeTier,
      isPremium: reportSections.find((section) => section.id === sectionId)?.isPremium ?? true,
      sectionId,
    })
  );
}

export function getUnlockedPremiumSectionIdsForPlan(accessPlan: ReportAccessPlan) {
  if (!accessPlan) return [];

  if (accessPlan === "full_report" || accessPlan === "core" || accessPlan === "all_reports") {
    return reportSections.filter((section) => section.isPremium).map((section) => section.id);
  }

  return [...ESSENTIALS_SECTION_IDS];
}
