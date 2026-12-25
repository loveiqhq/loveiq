"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FC,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { reportSections } from "@/data/report-general";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { startReportCheckout } from "@features/checkout/ui/startReportCheckout";
import { type ReportPurchasePlanId } from "@features/checkout/server/reportPurchase";
import type { ReportPriceQuotes } from "@features/pricing/logic/reportPricing";
import InviteModal from "@features/invite/ui/InviteModal";
import FooterSection from "@features/landing/ui/FooterSection";
import ReportDesktopSidebar from "./ReportDesktopSidebar";
import MeansForYouSection from "./sections/MeansForYouSection";
import type { PartnershipLoop } from "@/data/report2-partnership-loops";
import type { ReportNavAccess } from "./ReportNavBadge";
import {
  REPORT_NAV_IDS,
  REPORT_NAV_PARTS,
  REPORT_PART_FIRST_SECTION,
  REPORT_SECTION_ORDER,
  RETIRED_REPORT_SECTION_IDS,
} from "./reportNav";
import {
  createActiveSectionStore,
  useActiveSectionId,
  type ActiveSectionStore,
} from "./activeSectionStore";
import ReportMobileNav from "./ReportMobileNav";
import { V3ModeProvider, V4ModeProvider } from "./v3/V3Chapter";
import { goToV4Chapter, holdV4Chapter } from "./v3/v4OpenChapter";
import { rememberChapterAfterGate, takeChapterAfterGate } from "./chapterAfterGate";
import { V4ChapterCardsProvider } from "./v3/V4ChapterCards";
import { V4ReadingTimesProvider } from "./v3/V4ChapterHead";
import { V4ChapterLockProvider } from "./v3/V4ChapterLock";
import { v4CardsFromV2 } from "./v3/v4CardsFromV2";
import V3Intro from "./v3/V3Intro";
import V4Part1 from "./v3/V4Part1";
import V3ArchetypeCard from "./v3/V3ArchetypeCard";
import V4CoreArchetypeHeading from "./v3/V4CoreArchetypeHeading";
import V4IdentityVeil from "./v3/V4IdentityVeil";
import V4PartHeading from "./v3/V4PartHeading";
import V4SummaryChapter from "./v3/V4SummaryChapter";
import V4TopThreeSection from "./v3/V4TopThreeSection";
import type { Report3CardView } from "@/data/report3-archetype-card";
import type { Report3SummaryView } from "@/data/report3-summary";
import type { ArchetypeName } from "@features/report/server/archetypeSlug";
import {
  REPORT_V4_OTHER_ARCHETYPE_TITLE,
  REPORT_V4_DESIGNED_CHAPTER_IDS,
  REPORT_V4_PART_DIVIDER_BY_SECTION,
  REPORT_V4_PART_FRAME_BY_SECTION,
  REPORT_V4_REWARD_INTRO,
  REPORT_V4_TOP_THREE_HEADING,
} from "@/data/report3-archetype-page";
import V3EndSummary from "./v3/V3EndSummary";
import V3Methodology from "./v3/V3Methodology";
import V3PartDivider from "./v3/V3PartDivider";
import V3SnapshotIgnite from "./v3/V3SnapshotIgnite";
import V3TopThree from "./v3/V3TopThree";
import {
  REPORT_V3_NAV_PARTS,
  REPORT_V3_PART_DIVIDER_BY_SECTION,
  REPORT_V3_SECTION_ORDER,
  REPORT_V4_NAV_IDS,
  REPORT_V4_NAV_PARTS,
  REPORT_V4_SECTION_ORDER,
} from "./v3/reportV3Nav";
import ReportPricingModal from "./ReportPricingModal";
import ReportStickyUnlockBar from "./ReportStickyUnlockBar";
import ReportSection from "./ReportSection";
import SectionFeedback from "./SectionFeedback";
import ShareReportModal from "./ShareReportModal";
import ShareVerifyGate from "./ShareVerifyGate";
import InitialUnlockGate from "./gate/InitialUnlockGate";
import FullReportExit from "./gate/exit/FullReportExit";
import PreUnlockExit from "./gate/exit/PreUnlockExit";
import { EXIT_LEAVE_PARAM, isExitStage } from "./gate/exit/exitContent";
import { previewPaidHref } from "./previewCheckout";
import { closeExit, dropExitParam, openExit } from "./gate/exit/exitHistory";
import { useGateBack } from "./gate/useGateBack";
import { afterOverlayEntryGone } from "@shared/ui/overlay-history";
import SharedViewerBanner from "./SharedViewerBanner";
import {
  getReportPricingSessionId,
  getReportSessionId,
  setReportNurturePromo,
  setReportPricingSessionId,
} from "@features/survey/ui/hooks/surveySession";
import { getCsrfToken } from "@shared/http/csrf-client";
import { isProbeRequest } from "@shared/http/probe-cookie";
import { useReportData, type ReportRequestError } from "./hooks/useReportData";
import { useSectionFeedback, type FeedbackPayload } from "./hooks/useSectionFeedback";
import { useCloseOnBack } from "./hooks/useCloseOnBack";
import { resolveReportSections, type DisplayReportSection } from "./reportTitles";
import { getReportTheme, getReportThemeStyle } from "./reportTheme";
import { v4InkStyle } from "./v3/v4ArchetypeColors";
import AttachmentPatternsSection, {
  type AttachmentCopy,
  type AttachmentPlane,
} from "./sections/AttachmentPatternsSection";
import AcceleratorsSection, { type AccelCopy } from "./sections/AcceleratorsSection";
import BeliefsSection, { type BeliefsCopy } from "./sections/BeliefsSection";
import V4Chapter from "./v3/V4Chapter";
import V4TypicalBeliefs from "./v3/V4TypicalBeliefs";
import V4TryThis from "./v3/V4TryThis";
import V4Accelerators from "./v3/V4Accelerators";
import V4Partnership from "./v3/V4Partnership";
import V4Fantasy from "./v3/V4Fantasy";
import V4LearnMore from "./v3/V4LearnMore";
import type { Report3TypicalBeliefsView } from "@/data/report3-typical-beliefs";
import type { Report3AcceleratorsView } from "@/data/report3-accelerators";
import type { Report3PartnershipView } from "@/data/report3-partnership";
import type { V4LearnMoreState } from "@/data/report3-learn-more";
import type { Report3FantasyView } from "@/data/report3-fantasy";
import ConfidenceSection, {
  type ConfidenceCopy,
  type ConfidenceStrip,
} from "./sections/ConfidenceSection";
import ConstellationSection from "./sections/ConstellationSection";
import CoreArchetypeSection from "./sections/CoreArchetypeSection";
import DimensionSection from "./sections/DimensionSection";
import EnergySection, { type EnergyCopy, type EnergyConfig } from "./sections/EnergySection";
import ArousalSection, { type ArousalCopy, type ArousalConfig } from "./sections/ArousalSection";
import InitiationSection, {
  type InitiationCopy,
  type InitiationConfig,
} from "./sections/InitiationSection";
import LibidoSection, { type LibidoCopy, type LibidoConfig } from "./sections/LibidoSection";
import PartnershipSection, { type PartnershipCopy } from "./sections/PartnershipSection";
import EnjoymentSection, { type EnjoyCopy } from "./sections/EnjoymentSection";
import ClosingSection from "./sections/ClosingSection";
import GrowthSection, { type GrowthCopy } from "./sections/GrowthSection";
import ReadingSection, { type ReadingCopy } from "./sections/ReadingSection";
import FindingsSection, { type FindingsCopy } from "./sections/FindingsSection";
import ImportanceOfSexualitySection from "./sections/ImportanceOfSexualitySection";
import InsecuritiesSection, {
  type InsecuritiesCopy,
  type InsecurityGraph,
} from "./sections/InsecuritiesSection";
import InsightMapSection, { type MapCopy } from "./sections/InsightMapSection";
import CuriositySection, { type CuriosityCopy } from "./sections/CuriositySection";
import FantasySection, { type FantasyCopy } from "./sections/FantasySection";
import type { FantasyMapDot } from "@features/report/server/fantasyMap";
import LoveLanguageSection, { type LoveLanguageCopy } from "./sections/LoveLanguageSection";
import PowerSection, { type PowerCopy } from "./sections/PowerSection";
import PracticeTendenciesSection from "./sections/PracticeTendenciesSection";
import RewardSection, { type RewardCopy, type RewardConfig } from "./sections/RewardSection";
import SexualStageSection, { type StageCopy } from "./sections/SexualStageSection";
import SnapshotSection, { SnapshotCompare, type SnapshotCopy } from "./sections/SnapshotSection";
import ReportPartDivider, { type ReportPartDividerProps } from "./sections/ReportPartDivider";
import { SUMMARY_BLOCK_ID } from "@features/report/server/contentGating";
import { normalizeReportHtml } from "./reportContent";
import { replacePlaceholders, type SnapshotContent } from "./reportPlaceholders";
import ReportExperienceV1 from "./v1/ReportExperienceV1";
import {
  isSectionIncludedInEssentials,
  isSectionUnlockedForPlan,
  doesAccessPlanCover,
  ownsFullReportFor,
  type ReportAccessPlan,
} from "@features/report/server/access";
import {
  fromArchetypeSlug,
  isArchetypeName,
  toArchetypeSlug,
} from "@features/report/server/archetypeSlug";
import {
  emailReturnOf,
  setReportSubmissionContext,
  trackEmailReturn,
  trackLockedCardPriceShown,
  trackLockedChaptersShown,
  trackBeginCheckout,
  trackLockIconClicked,
  trackPaywallInitiated,
  trackReferFriendOpened,
  trackReportChapterMenuOpened,
  trackReportShareOpened,
  trackReportViewed,
} from "@features/analytics/client";
import { recordPaywallClick, useChapterStats } from "@features/analytics/chapterStats";
import { REPORT_LAYOUT_V4_SLIM } from "@features/analytics/reportLayout";
import { shouldAutoOpenOfferModal } from "../logic/paywallModal";
import { FIRST_PAYWALL_SELECTOR } from "../logic/paywallSelector";
import { INITIAL_UNLOCK_SECTION_ID } from "../logic/initialUnlock";
import { ZERO_SHEET_PARAM } from "../logic/choosePrice";
import { isGateReveal } from "../logic/gateReveal";
import {
  TOUR_FIRST_OPEN_CHAPTER_IDS,
  tourFirstNavAccess,
  tourMenuOffer,
  type LightMapOffer,
} from "../logic/lightReportMap";
import { useReportEngagementTimers } from "./hooks/useReportEngagementTimers";
import { useGuidedTour } from "./hooks/useGuidedTour";
import V4GuidedTour from "./v3/V4GuidedTour";
import type { TourReplaySource } from "../logic/guidedTour";
import { isGuidedTourActive } from "@shared/ui/guided-tour-state";
import {
  captureUnlockAnchor,
  parseUnlockAnchor,
  restoreUnlockAnchor,
  serializeUnlockAnchor,
  type UnlockAnchor,
} from "./unlockAnchor";
import "./report.css";
import "./v3/reportV3.css";

interface SnapshotAnswers {
  currentSexualSatisfaction: number | null;
  importanceOfSex: number | null;
}

const subscribeNoop = () => () => {};
/** Our own probes and persona walks carry this cookie; the guided tour never starts on its own for them. */
const readProbeCookie = () => isProbeRequest(document.cookie);

/** Tour first, then the EUR 1.99 gate: a reader this far down before the tour starts is reading. */
const TOUR_FIRST_SCROLL_PX = 100;
/** …and this long without a start (an unanswered cookie question holds it) is long enough. */
const TOUR_FIRST_WAIT_MS = 12_000;
/** The pending return of history's scroll restoration after the tour-first report (ReportPage). */
let tourFirstScrollRestore = 0;

// Report 2.0 part dividers (Figma 8427:794 / 1440 / 1751 / 2554) — the big
// centered "PART N" heading that opens each part.
//
// Keyed by section ID, not sectionNumber: the body is ordered by
// REPORT_SECTION_ORDER (the Figma order), which deliberately does NOT follow
// the numbering, so a numeric key would drop the divider in the wrong place.
const REPORT_PART_DIVIDER_BY_SECTION: Record<string, ReportPartDividerProps> = {
  [REPORT_PART_FIRST_SECTION.partI]: {
    part: "Part I",
    lead: "Your ",
    accent: "Core",
    tail: " Archetype",
  },
  [REPORT_PART_FIRST_SECTION.partII]: { part: "Part II", lead: "How you ", accent: "work" },
  [REPORT_PART_FIRST_SECTION.partIII]: { part: "Part III", lead: "Your erotic ", accent: "engine" },
  [REPORT_PART_FIRST_SECTION.partIV]: { part: "Part IV", lead: "Your growth edges" },
};

/** The element just tapped, if the tap was recent enough to be what opened the paywall. */
function recentTapTarget(tap: { at: number; el: Element | null }): Element | null {
  return Date.now() - tap.at < 1_500 ? tap.el : null;
}

/**
 * Claims the plans pop-up's one offer for this submission in this tab's session; false
 * when it was already made. Backing out of Stripe reloads the report and `?anchor` puts
 * the reader past the pop-up point, so a per-page-load flag offered it again ~2s after
 * they had declined it, and logged a second pop-up-test exposure.
 */
function claimPlansOffer(submissionId: number | null | undefined): boolean {
  if (!submissionId) return true;
  const key = `loveiq-report-plans-offered:${submissionId}`;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
  } catch {
    // Storage refused (private mode): once per page load, as before.
  }
  return true;
}

function getScalarOverlay(diagnostics: Record<string, unknown> | null, key: string) {
  const overlays = diagnostics?.overlaysScalar;
  if (!overlays || typeof overlays !== "object") return null;
  const value = (overlays as Record<string, unknown>)[key];
  if (typeof value !== "number") return null;
  // Scoring engine stores 0-1 (scale_1_7_to_0_1). Convert back to 1-7.
  return Math.round(value * 6 + 1);
}

function getEnumOverlay(diagnostics: Record<string, unknown> | null, key: string) {
  const overlays = diagnostics?.overlaysEnum;
  if (!overlays || typeof overlays !== "object") return null;
  const entry = (overlays as Record<string, unknown>)[key];
  // Plain string (legacy) or {answer_code: string, one_hot: {...}}
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && "answer_code" in entry) {
    const code = (entry as Record<string, unknown>).answer_code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

function toTitleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .split("/")
    .map((segment) =>
      segment
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ")
    )
    .join(" / ");
}

function describeBand(value: number | null) {
  if (value === null) return "";
  if (value <= 2) return "Low";
  if (value <= 5) return "Moderate";
  return "High";
}

/** Maps 1-7 scale values to display percentages */
const SCALE_TO_PERCENT: Record<number, number> = {
  1: 14,
  2: 29,
  3: 43,
  4: 57,
  5: 71,
  6: 86,
  7: 97,
};

const SATISFACTION_STATUS_LABELS: Record<number, string> = {
  1: "Very dissatisfied",
  2: "Mostly dissatisfied",
  3: "Slightly dissatisfied",
  4: "Mixed / in-between",
  5: "Slightly satisfied",
  6: "Mostly satisfied",
  7: "Very satisfied",
};

const IMPORTANCE_STATUS_LABELS: Record<number, string> = {
  1: "Not important",
  2: "Mostly unimportant",
  3: "Slightly unimportant",
  4: "Mixed / in-between",
  5: "Slightly important",
  6: "Mostly important",
  7: "Very important",
};

function scaleToPercent(value: number | null): number | null {
  if (value === null) return null;
  return SCALE_TO_PERCENT[value] ?? null;
}

/**
 * The reader's OWN answer to "Which of these best describes where your sexuality
 * feels right now?" (survey Q16005 → `OVL_PHASE_NOW`), mapped to the six stage
 * names the report and the stage wheel use.
 *
 * The keys were the label slugs — `recharging`, `awakening`, `expanding`,
 * `grounded`, `evolving` — and NOT the answer codes the survey actually stores
 * (`pausing`, `waking_up`, `experimenting`, `steady`, `transcending`). Only
 * `repairing` happened to be spelled the same, so five of the six answers fell
 * through to `toTitleCase(code)`: someone who answered "Pausing — I need a break
 * from sex right now" had their stage rendered as the bare word "Pausing", and the
 * stage wheel could never mark the season they had just told us they were in.
 */
const STAGE_CODE_TO_LABEL: Record<string, string> = {
  pausing: "Recharging / Pausing",
  repairing: "Repairing / Reconnecting",
  waking_up: "Awakening / Exploring",
  experimenting: "Expanding / Experimenting",
  steady: "Grounded / Integrated",
  transcending: "Evolving / Transcending",
};

function describeSatisfactionStatus(value: number | null) {
  if (value === null) return "Still calibrating";
  return SATISFACTION_STATUS_LABELS[value] ?? "Still calibrating";
}

function describeImportanceStatus(value: number | null) {
  if (value === null) return "Still calibrating";
  return IMPORTANCE_STATUS_LABELS[value] ?? "Still calibrating";
}

function getSnapshotContent(
  diagnostics: Record<string, unknown> | null,
  snapshotAnswers: SnapshotAnswers | null
): SnapshotContent {
  const satisfactionValue = getScalarOverlay(diagnostics, "OVL_SATISFACTION");
  const importanceValue = getScalarOverlay(diagnostics, "OVL_TOPIC_IMPORTANCE");
  const stageCode = getEnumOverlay(diagnostics, "OVL_PHASE_NOW");

  const stage = stageCode ? (STAGE_CODE_TO_LABEL[stageCode] ?? toTitleCase(stageCode)) : null;

  return {
    satisfactionValue,
    satisfactionPct: scaleToPercent(satisfactionValue),
    satisfactionLabel:
      satisfactionValue === null
        ? ""
        : `${describeBand(satisfactionValue)} (${satisfactionValue}/7)`,
    satisfactionStatusLabel: describeSatisfactionStatus(
      snapshotAnswers?.currentSexualSatisfaction ?? null
    ),
    importanceValue,
    importancePct: scaleToPercent(importanceValue),
    importanceStatusLabel: describeImportanceStatus(snapshotAnswers?.importanceOfSex ?? null),
    importanceLabel:
      importanceValue === null ? "" : `${describeBand(importanceValue)} (${importanceValue}/7)`,
    stage,
  };
}

interface ReportStatusState {
  title: string;
  copy: string;
  actionHref: string;
  actionLabel: string;
}

function getErrorState(error: ReportRequestError | null): ReportStatusState {
  switch (error?.statusCode) {
    case 403:
      return {
        title: "Unable to load report",
        copy: "Your secure report session expired or the request was rejected. Reload the report and try again.",
        actionHref: "/report",
        actionLabel: "Reload report",
      };
    case 400: // a malformed link (e.g. /report/[object Object]) is not an outage
    case 404:
      return {
        // Was "Complete the survey again to generate a fresh report", which asked
        // for all 56 questions back. Everyone who finished was emailed a
        // "View your report now" link (features/survey/server/emails/), so the
        // email is the way back in — not the survey.
        title: "Can't find your report",
        copy: "We emailed your report link when you finished. Open that email to get back in.",
        actionHref: "/survey",
        actionLabel: "Haven't taken the test yet?",
      };
    case 429:
      return {
        title: "Too many attempts",
        copy: "You have opened the report too many times in a short window. Wait a minute, then reload the report.",
        actionHref: "/report",
        actionLabel: "Reload report",
      };
    default:
      return {
        title: "Report temporarily unavailable",
        copy: "The report service failed while loading your results. Reload the report and try again in a moment.",
        actionHref: "/report",
        actionLabel: "Reload report",
      };
  }
}

interface ReportPageProps {
  token?: string;
}

interface ReportExperienceProps {
  /** `?v3=1` — render the mobile-first V3 chrome instead of V1. */
  isV3: boolean;
  /**
   * Toured before the EUR 1.99 gate (sync 30.10): who the reader is stays for the gate, so
   * the Core Archetype card and Summary are veiled and every chapter but the tour's (and Part
   * I's welcome) is drawn locked; a lock leads to the gate.
   */
  veilIdentity?: boolean;
  /**
   * With `veilIdentity`: which EUR 1.99 page the tour leads to. `light` is Mark's new page,
   * which shows the archetype, so the chapter menu names that offer as the survey's report map
   * does (logic/lightReportMap.ts, Mark 13 Nov); `price` is today's page in the other half of
   * his 50/50, whose map put the Core Archetype in the EUR 1.99 (16 Nov); `today` keeps what
   * the page under it opens, while no test runs and on Choose your price, which names no price.
   */
  tourOffer?: "today" | LightMapOffer;
  /** `?v4=1` — V2's report with the Report 3.0 components swapped in. */
  isV4: boolean;
  accessPlan: ReportAccessPlan;
  /**
   * The initial unlock (EUR 1.99, features/report/logic/initialUnlock.ts): the server sends
   * the reader's own card and Summary whole; this keeps the nav badges and links in step.
   */
  initialUnlock: boolean;
  archetypeTiers: Record<string, "essentials" | "full_report">;
  /** Archetypes a tap in the "Other Archetypes" list opens directly. */
  unlockedArchetypes: ReadonlySet<string>;
  devParam: string | null;
  feedbacks: Record<string, "up" | "down" | null>;
  isPricingModalOpen: boolean;
  isShareModalOpen: boolean;
  /** The guided tour runs over the report, which is inert under it (no blur). */
  isTourRunning?: boolean;
  /** "Replay the Tour" in the chapter menu; only where the tour can run. */
  onReplayTour?: (source: TourReplaySource, returnTo: HTMLElement | null) => void;
  matchScore: number;
  onBeginCheckout: (plan: ReportPurchasePlanId, archetype?: string | null) => void;
  onClosePricingModal: () => void;
  /**
   * The plan picker's "Not ready to unlock yet", in place of its ×: a EUR 1.99 holder's way
   * to the full report's exit page (gate/exit). Only when the picker sells their own report.
   */
  onPricingNotReady?: () => void;
  onCloseShareModal: () => void;
  onOpenShareModal: () => void;
  onOpenPricingModal: (archetype?: string | null) => void;
  onUnlockArchetype: (archetypeName: string) => void;
  ownerFirstName: string | null;
  ownerToken: string | null;
  percentages: Record<string, number>;
  /** The visit's sent `price_shown` keys, for the pay screen (see ReportPricingModal). */
  priceShownFiredRef: MutableRefObject<Set<string>>;
  pricingTargetArchetype: string | null;
  pricingVariant: "default" | "offer" | "recipient";
  placeholderValues: {
    archetype: string;
    matchScore: number;
    motto: string;
    reportDate: string;
    snapshot: SnapshotContent;
    userName: string;
  };
  primaryArchetype: string;
  /** Needed so mount-time persisted analytics can be attributed. See the
   * locked-card price effect below. */
  submissionId: number | null;
  /**
   * The archetype the server actually resolved the Report 2.0 copy for.
   * Usually `viewArchetype`; falls back to the primary when the reader asks
   * for an archetype they have not bought, or briefly while a view switch
   * is still refetching. Sections render their copy only when it matches
   * what is on screen, so one archetype's prose never appears under
   * another's name.
   */
  contentArchetype: string;
  pricingQuotes: ReportPriceQuotes | null;
  archetypeContent: Record<string, Record<string, string>>;
  practiceTendencies: Record<
    string,
    import("./hooks/useReportData").ReportPracticeTendencyContentForUser
  >;
  ranking: string[];
  reportDate: string;
  resolvedSections: ReturnType<typeof resolveReportSections>;
  snapshot: SnapshotContent;
  snapshotCopy: SnapshotCopy | null;
  findingsCopy: FindingsCopy | null;
  beliefsCopy: BeliefsCopy | null;
  /** Part II's archetype card, half-locked behind the Summary's gate (slimmed, 16.10). */
  archetypeCard: Report3CardView | null;
  /** Part II's Summary, half-locked behind its own gate (slimmed, 16.10). */
  summaryChapter: Report3SummaryView | null;
  /** Report 3.0's Typical Beliefs chapter; null until the archetype is scaled. */
  typicalBeliefs: Report3TypicalBeliefsView | null;
  /** The "Go deeper & learn more" article that closes that chapter. */
  typicalBeliefsArticle: V4LearnMoreState | null;
  attachmentCopy: AttachmentCopy | null;
  attachmentFamily: string | null;
  attachmentPlane: AttachmentPlane | null;
  accelCopy: AccelCopy | null;
  /** Report 3.0's Accelerators & Brakes chapter; null until the archetype is scaled. */
  accelerators: Report3AcceleratorsView | null;
  /** The "Go deeper & learn more" article that closes that chapter. */
  acceleratorsArticle: V4LearnMoreState | null;
  insecuritiesCopy: InsecuritiesCopy | null;
  insecurityCueFamily: string | null;
  insecurityGraph: InsecurityGraph | null;
  rewardCopy: RewardCopy | null;
  rewardConfig: RewardConfig | null;
  energyCopy: EnergyCopy | null;
  energyConfig: EnergyConfig | null;
  arousalCopy: ArousalCopy | null;
  arousalConfig: ArousalConfig | null;
  initiationCopy: InitiationCopy | null;
  initiationConfig: InitiationConfig | null;
  libidoCopy: LibidoCopy | null;
  libidoConfig: LibidoConfig | null;
  partnershipCopy: PartnershipCopy | null;
  partnershipLoop: PartnershipLoop | null;
  /** Report 3.0's Challenges in Partnerships chapter; null keeps V2's section. */
  partnership: Report3PartnershipView | null;
  enjoyCopy: EnjoyCopy | null;
  growthCopy: GrowthCopy | null;
  growthRungs: number | null;
  readingCopy: ReadingCopy | null;
  powerCopy: PowerCopy | null;
  fantasyCopy: FantasyCopy | null;
  fantasyDots: FantasyMapDot[] | null;
  /** Report 3.0's Fantasy vs. Reality chapter; null keeps V2's section. */
  fantasy: Report3FantasyView | null;
  /** The "Go deeper & learn more" article that closes that chapter. */
  fantasyArticle: V4LearnMoreState | null;
  curiosityCopy: CuriosityCopy | null;
  relationshipFit: Record<string, number> | null;
  lovelangCopy: LoveLanguageCopy | null;
  loveLanguageOrder: string[] | null;
  confidenceCopy: ConfidenceCopy | null;
  confidenceStrip: ConfidenceStrip | null;
  mapCopy: MapCopy | null;
  stageCopy: StageCopy | null;
  constellationMottos: Record<string, string | null>;
  /** The thumb: stores the rating alone (review 01.10). Resolves to whether it was stored. */
  rateSection: (sectionId: string, feedback: "up" | "down") => Promise<boolean>;
  /** Send: the rating with its optional message. Resolves to whether it was stored. */
  submitFeedback: (sectionId: string, payload: FeedbackPayload) => Promise<boolean>;
  submitted: Record<string, boolean>;
  theme: ReturnType<typeof getReportTheme>;
  userEmail: string | null;
  userName: string | null;
  viewArchetype: string;
  viewMode: "owner" | "shared";
}

/**
 * Sections that carry `hasResonatesFeedback: true` in the auto-generated
 * `data/report-general.ts` but must NOT show the control.
 *
 * Figma 8988:15822 puts "Does this resonate?" on every section EXCEPT the hero
 * pair (Section - HERO / Section - 5. Core Archetype Score) and Snapshot — you
 * are not asked whether your own archetype result resonates before you have read
 * anything. Suppressed here rather than in the data file, which is generated from
 * the source .docx and would lose the edit on the next run.
 */
const FEEDBACK_SUPPRESSED_SECTION_IDS = new Set(["core_archetype"]);

/** The nav's Core Archetype row: its card and the Summary behind INITIAL_UNLOCK_SECTION_ID. */
const CORE_ARCHETYPE_NAV_ID = "core_archetype";

/** A nav that follows the current chapter; it alone renders again when that moves. */
const WithActiveSection: FC<{
  store: ActiveSectionStore;
  children: (activeSectionId: string) => ReactNode;
}> = ({ store, children }) => {
  const activeSectionId = useActiveSectionId(store);
  return <>{children(activeSectionId)}</>;
};

const ReportExperience: FC<ReportExperienceProps> = ({
  isV3,
  veilIdentity = false,
  tourOffer = "today",
  isV4,
  accessPlan,
  initialUnlock,
  archetypeTiers,
  unlockedArchetypes,
  devParam,
  feedbacks,
  isPricingModalOpen,
  isShareModalOpen,
  isTourRunning = false,
  onReplayTour,
  matchScore,
  onBeginCheckout,
  onClosePricingModal,
  onPricingNotReady,
  onCloseShareModal,
  onOpenShareModal,
  onOpenPricingModal,
  onUnlockArchetype,
  ownerFirstName,
  ownerToken,
  percentages,
  placeholderValues,
  submissionId,
  primaryArchetype,
  contentArchetype,
  priceShownFiredRef,
  pricingQuotes,
  archetypeContent,
  practiceTendencies,
  pricingTargetArchetype,
  pricingVariant,
  ranking,
  resolvedSections,
  snapshot,
  snapshotCopy,
  findingsCopy,
  archetypeCard,
  summaryChapter,
  typicalBeliefs,
  typicalBeliefsArticle,
  beliefsCopy,
  attachmentCopy,
  attachmentFamily,
  attachmentPlane,
  accelCopy,
  accelerators,
  acceleratorsArticle,
  insecuritiesCopy,
  insecurityCueFamily,
  insecurityGraph,
  rewardCopy,
  rewardConfig,
  energyCopy,
  energyConfig,
  arousalCopy,
  arousalConfig,
  initiationCopy,
  initiationConfig,
  libidoCopy,
  libidoConfig,
  partnershipCopy,
  partnershipLoop,
  partnership,
  enjoyCopy,
  growthCopy,
  growthRungs,
  readingCopy,
  powerCopy,
  fantasyCopy,
  fantasyDots,
  fantasy,
  fantasyArticle,
  curiosityCopy,
  relationshipFit,
  lovelangCopy,
  loveLanguageOrder,
  confidenceCopy,
  confidenceStrip,
  mapCopy,
  stageCopy,
  constellationMottos,
  rateSection,
  submitFeedback,
  submitted,
  theme,
  userEmail,
  userName,
  viewArchetype,
  viewMode,
}) => {
  const mainContentRef = useRef<HTMLElement | null>(null);

  /**
   * "Does this resonate?" for one section.
   *
   * Shared by the mapped sections and the bespoke Report 2.0 ones. The mapped
   * ones take it from `hasResonatesFeedback` in the auto-generated
   * `data/report-general.ts`; the 2.0 sections (Summary, Findings, Insight Map,
   * Constellation, Partnership) are rendered outside that map and so had no way
   * to receive one — Figma 8988:15822 puts the control on all five.
   */
  const renderFeedback = (sectionId: string, sectionTitle: string) => (
    <SectionFeedback
      sectionTitle={sectionTitle}
      value={feedbacks[sectionId] ?? null}
      isSent={submitted[sectionId] ?? false}
      onRate={(feedback) => rateSection(sectionId, feedback)}
      onFeedback={(payload) => submitFeedback(sectionId, payload)}
    />
  );
  // The anchors the navs list, in nav order. V4's open on Part 1's Welcome (961:333).
  const navIds = isV4 ? REPORT_V4_NAV_IDS : REPORT_NAV_IDS;
  // The chapter the navs mark as current. A store, not state: only the navs read it,
  // and as state every change down the page rendered the whole report again.
  const [activeSection] = useState(() => createActiveSectionStore(navIds[0] ?? "core_archetype"));
  // Live full-report quote used by the locked premium cards' price/strike/save.
  // Same source the pricing modal and sticky bar read, so all three agree.
  const fullReportQuote = pricingQuotes?.full_report ?? null;
  // The report shows locked premium cards (inline price + countdown) when it
  // isn't fully unlocked and has at least one premium section. Gates both the
  // shared countdown ticker and the price-exposure analytics event.
  // Asked of the archetype on screen, like the unlock bar: the hand-written plan list it
  // replaces missed `core`, and a buyer of only another archetype reads null here.
  const hasLockedPremiumCards =
    !ownsFullReportFor(accessPlan, archetypeTiers, viewArchetype) &&
    resolvedSections.some((section) => section.isPremium);

  // Fire one "locked chapter card price shown" event per report when the inline
  // PremiumOverlay surface (live price + countdown) is actually on the page —
  // i.e. the report isn't fully unlocked, there's a premium section, and a
  // quote to price it. Deduped to a single row/report; arm auto-stamped.
  const lockedCardPriceFiredRef = useRef(false);
  useEffect(() => {
    if (lockedCardPriceFiredRef.current) return;
    // No Report 3.0 surface puts a price on a card (V4PremiumCard), so V4 reports only that
    // it has locked chapters: what the "CTA visibility" signal counts a visit by.
    if (isV4) {
      if (!hasLockedPremiumCards) return;
      lockedCardPriceFiredRef.current = true;
      trackLockedChaptersShown();
      return;
    }
    if (!hasLockedPremiumCards) return;
    if (!fullReportQuote) return;
    /**
     * This event reached PostHog 331 times across 276 sessions while writing
     * ZERO rows to `analytics_event` from 2026-08-01 onward, which made the
     * admin funnel read as though 39% of report readers never saw a price when
     * the client event shows 89% did.
     *
     * `persistAnalyticsEvent` drops anything fired before
     * `window.__loveiqReportSubmissionId` is set, and the parent published that
     * context in its own effect. React runs CHILD effects before parent ones,
     * so this mount-time event could never win that race — and its one-shot ref
     * was set before the call, so the dropped attempt was never retried.
     *
     * Publishing the context here removes the ordering dependency entirely.
     */
    if (!submissionId) return;
    setReportSubmissionContext(submissionId);
    lockedCardPriceFiredRef.current = true;
    trackLockedCardPriceShown({
      plan: "full_report",
      price: fullReportQuote.chargedPriceCents / 100,
      currency: fullReportQuote.currency,
      bucket: fullReportQuote.basePriceBucket,
      pricing_cluster_id: fullReportQuote.pricingClusterId,
      discount_step: fullReportQuote.discountStep,
      experiment_group: fullReportQuote.experimentGroup,
      msrp: fullReportQuote.msrpCents / 100,
      initial_price: fullReportQuote.initialPriceCents / 100,
    });
  }, [hasLockedPremiumCards, fullReportQuote, submissionId, isV4]);
  // Auto-open the Refer-a-Friend modal when the page is loaded with ?invite=1.
  // Reminder emails (`invite-reminder-1`/`-2`) deep-link to /report/<token>?invite=1
  // — they would silently fail without this auto-open.
  const reportSearchParams = useSearchParams();
  const shouldAutoOpenInvite = viewMode === "owner" && reportSearchParams.get("invite") === "1";
  const [showInvite, setShowInvite] = useState(shouldAutoOpenInvite);
  const autoOpenedInviteRef = useRef(shouldAutoOpenInvite);
  useEffect(() => {
    if (autoOpenedInviteRef.current) return;
    if (!shouldAutoOpenInvite) return;
    autoOpenedInviteRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowInvite(true);
  }, [shouldAutoOpenInvite]);
  // Open the share window when the page is loaded with ?share=1: the full-report email's
  // "Share my report" (C1, features/email-journeys). Its owner only, once, and not over the
  // veiled report the tour runs before the EUR 1.99 gate (nothing to share there yet).
  const shouldAutoOpenShare =
    viewMode === "owner" && !veilIdentity && reportSearchParams.get("share") === "1";
  const autoOpenedShareRef = useRef(false);
  useEffect(() => {
    if (autoOpenedShareRef.current || !shouldAutoOpenShare) return;
    autoOpenedShareRef.current = true;
    // This child's effect runs before the parent's that publishes the submission (see the
    // locked-card price above): publish it here, or the persisted share event is dropped.
    if (submissionId) setReportSubmissionContext(submissionId);
    trackReportShareOpened({ source: "email" });
    onOpenShareModal();
  }, [shouldAutoOpenShare, onOpenShareModal, submissionId]);
  // Time per chapter and what was opened in it, for AP-Analytics: Report 3.0, its owner only,
  // and not the veiled report the tour runs over before the EUR 1.99 gate (nothing read there).
  useChapterStats({
    enabled: isV4 && viewMode === "owner" && !veilIdentity,
    chapters: navIds,
    active: activeSection,
    archetype: viewArchetype || null,
    paused: isPricingModalOpen || isShareModalOpen || showInvite,
  });
  const clickLockUntilRef = useRef(0);

  const handleSectionClick = (sectionId: string) => {
    clickLockUntilRef.current = Date.now() + 800;
    activeSection.set(sectionId);
  };

  // Lock-icon click intent — fired BEFORE the modal opens so funnel can
  // measure pre-paywall intent vs modal-view conversion. A recipient's click is
  // not counted: only the owner can pay, so it is nobody's intent to.
  // `sectionId` is the section that grants access; `chapterId` the chapter clicked in,
  // where a chapter borrows another's gate (Challenges in Partnerships). Optional rather
  // than defaulted: a default value here makes the React hooks lint skip this component.
  const trackLockClick = (
    sectionId: string,
    planNeeded: "essentials" | "full_report" | "all_reports",
    chapterId?: string
  ) => {
    if (viewMode === "shared") return;
    recordPaywallClick(chapterId ?? sectionId);
    trackLockIconClicked({
      section_id: sectionId,
      archetype: viewArchetype || null,
      plan_needed: planNeeded,
    });
    // Intent signal — user explicitly clicked a locked section. The digest
    // counts this (not auto-mount paywall_view) as "user-initiated paywall".
    trackPaywallInitiated({
      source: "lock_click",
      section_id: sectionId,
      archetype: viewArchetype || null,
      plan_needed: planNeeded,
    });
  };

  const unlockSection = (section: DisplayReportSection, chapterId?: string) => {
    // `plan_needed` mirrors the locked section's accessTier (free tier is always
    // unlocked so it shouldn't reach this handler).
    trackLockClick(
      section.id,
      section.accessTier === "essentials" || section.accessTier === "full_report"
        ? section.accessTier
        : "full_report",
      chapterId
    );
    // Scope the upgrade modal to the archetype the user is currently viewing,
    // not the primary. Otherwise a buyer who already owns essentials/full on
    // primary X would see the modal flag both cards as "Your current plan"
    // when they're trying to upgrade Y.
    onOpenPricingModal(viewArchetype || null);
  };

  // Part II's two locks since the slimmed report (16.10): the archetype card's and the
  // Summary's. Both sit behind the Summary's own gate, which Essentials opens; `chapterId`
  // is where the click was, so the chapter stats count it there.
  const unlockPart2 = (chapterId: "core_archetype" | "summary") => () => {
    trackLockClick("summary", "essentials", chapterId);
    onOpenPricingModal(viewArchetype || null);
  };

  // Findings section unlock CTA (locked f3-5 upsell). Mirrors unlockSection's
  // intent signal, then opens the shared pricing modal scoped to the viewed
  // archetype — no bespoke checkout. full_report is the plan that unlocks the
  // gated findings.
  const unlockFindings = () => {
    trackLockClick("findings", "full_report");
    onOpenPricingModal(viewArchetype || null);
  };

  // Insight Map pill CTAs ("See what quietly shuts it down →", etc.) share the
  // Findings unlock path: they open the shared pricing modal scoped to the
  // viewed archetype. full_report unlocks the pattern sections these tease.
  const unlockMap = () => {
    trackLockClick("map", "full_report");
    onOpenPricingModal(viewArchetype || null);
  };

  /** The initial unlock opens its gate on the reader's own archetype only (as on the server). */
  const initialGateOpen = initialUnlock && viewArchetype === primaryArchetype;
  // One of the reader's other archetypes, opened from the report's list of all 14: the Core
  // Archetype heading, card, badge and nav row stop calling it their core one (Marcus, 27.10).
  const viewingOtherArchetype = Boolean(primaryArchetype) && viewArchetype !== primaryArchetype;
  const coreRowLabel = viewingOtherArchetype
    ? `${REPORT_V4_OTHER_ARCHETYPE_TITLE} Archetype`
    : undefined;
  /**
   * An Insight Map CTA points at a real pattern section. If the reader already
   * owns that section, take them to it; only open the paywall when they do not.
   * Before this the CTAs called `unlockMap()` unconditionally, so a reader who
   * had paid for Accelerators & Brakes still got a pricing modal when they
   * clicked "See what quietly shuts it down".
   */
  const isMapTargetOpen = (sectionId: string) => {
    const section = resolvedSections.find((s) => s.id === sectionId);
    // Unknown id would otherwise read as "open" and link to nothing.
    if (!section) return false;
    if (!section.isPremium) return true;
    return (
      (initialGateOpen && section.id === INITIAL_UNLOCK_SECTION_ID) ||
      isSectionUnlockedForPlan({
        accessPlan,
        archetypeTier: viewArchetypeTier,
        isPremium: section.isPremium,
        sectionId: section.id,
      })
    );
  };

  const openMapTarget = (sectionId: string) => {
    const unlocked = isMapTargetOpen(sectionId);
    // Owned sections render their CTA as an anchor, so this only runs for
    // locked ones; the guard stays in case a target is ever wired without one.
    if (unlocked) return;
    unlockMap();
  };

  useEffect(() => {
    /**
     * Where a chapter becomes the current one, from the top of the window. Report 3.0
     * lands a chapter 144px down, under its floating chrome (scroll-margin-top), so at
     * 90 the first scroll after a nav jump lit the chapter before it again, and on a
     * desktop a heading sitting 150-200px down still showed the previous chapter, by
     * then off screen. A quarter of the window, never above 200px, keeps it the chapter
     * being read. V1 and 2.0 keep their 90.
     */
    const activationLine = () => (isV4 ? Math.max(200, window.innerHeight * 0.25) : 90);

    // Spy on the NAV's ids, not the section list from `data/report-general.ts`.
    // That list has no row for the Report 2.0 anchors the nav lists (`snapshot`,
    // `map`, `constellation`) nor for the inline ones (`means_for_you`,
    // `findings`), so scrolling Part I left the highlight a chapter behind:
    // "Core Archetype" stayed lit from 225px all the way to the Insight Map at
    // 3787px, and "Importance of Sexuality" stayed lit through Other Archetypes.
    // See REPORT_NAV_IDS, and REPORT_V4_NAV_IDS for V4's.
    function buildSectionTops() {
      return (
        navIds
          .map((id) => {
            const el = document.getElementById(id);
            if (!el) return null;
            return { id, top: el.getBoundingClientRect().top + window.scrollY };
          })
          .filter((section): section is { id: string; top: number } => section !== null)
          // Sorted so the early `break` below is correct by construction: nav order
          // matches DOM order today, and a future reorder of either can't silently
          // truncate the scan.
          .sort((a, b) => a.top - b.top)
      );
    }

    let rafId: number | null = null;

    function updateActive() {
      if (Date.now() < clickLockUntilRef.current) return;
      // Measured on every update, not once at mount: the page keeps changing height
      // after it — Typical Beliefs' rows grow ~759px as they turn, chapters open and
      // close, the fonts land — and tops measured at mount ran the highlight ahead of
      // the reader (27.09: at Attachment it lit Love Language). Once a frame at most.
      const sectionTops = buildSectionTops();
      const threshold = window.scrollY + activationLine();
      let activeId = sectionTops[0]?.id ?? navIds[0] ?? "core_archetype";
      for (const section of sectionTops) {
        if (section.top <= threshold) {
          activeId = section.id;
        } else {
          break;
        }
      }
      activeSection.set(activeId);
    }

    function onScroll() {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateActive();
      });
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    updateActive();

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
    // `navIds` is one of two module constants; `resolvedSections` only matters
    // because the sections have to be in the DOM before the first update measures them.
    // `activeSection` never changes: it is created once.
  }, [resolvedSections, activeSection, navIds, isV4]);

  const viewArchetypeTier = archetypeTiers[viewArchetype] ?? null;

  // Nav access badges (Figma locked page, Aside 8993:19278): a `FREE` chip on
  // open chapters, a padlock on gated ones. Derived from the SAME gate the
  // sections use, so the nav can never disagree with what actually opens.
  //
  // EVERY nav item gets an entry — a bought chapter resolves to "unlocked" (an
  // open padlock) rather than dropping out of the map. Nav ids with no matching
  // section (`snapshot`, `map`, `constellation` — the redesign-added anchors)
  // are free by construction.
  //
  // Under V4 these are the three tiers the team agreed on 28.09 and Mark drew in
  // 961:333: free, open to this reader, locked. The four designed chapters open, in
  // part, to every reader (they never lock outright, V4ChapterLock), so they read open
  // whatever the plan.
  const navAccessById = useMemo(() => {
    const access = new Map<string, ReportNavAccess>();
    const parts = isV4 ? REPORT_V4_NAV_PARTS : isV3 ? REPORT_V3_NAV_PARTS : REPORT_NAV_PARTS;
    for (const part of parts) {
      for (const item of part.items) {
        // Toured before the EUR 1.99 gate: the menu the tour opens on says what the page
        // draws (Part I's welcome in full, Typical Beliefs partly open, the rest locked), or,
        // before Mark's new page, the offer as the survey's report map names it.
        if (veilIdentity) {
          access.set(item.id, tourFirstNavAccess(item.id, tourOffer));
          continue;
        }
        // The Core Archetype: the server half-locks its card and its Summary (`locked` on
        // each) until the EUR 1.99, or a plan, opens them. Partly open until then and IN FULL
        // after, as the pre-report map draws it (Eman, 27.10). A report without that copy
        // asks the Summary's gate, as its own Summary section does.
        if (item.id === CORE_ARCHETYPE_NAV_ID) {
          const veiled =
            archetypeCard || summaryChapter
              ? Boolean(archetypeCard?.locked || summaryChapter?.locked)
              : !(
                  initialGateOpen ||
                  isSectionUnlockedForPlan({
                    accessPlan,
                    archetypeTier: viewArchetypeTier,
                    isPremium: true,
                    sectionId: INITIAL_UNLOCK_SECTION_ID,
                  })
                );
          access.set(item.id, veiled ? "unlocked" : "free");
          continue;
        }
        const section = resolvedSections.find((s) => s.id === (item.gateId ?? item.id));
        if (!section?.isPremium) {
          access.set(item.id, "free");
          continue;
        }
        const unlocked =
          (isV4 && REPORT_V4_DESIGNED_CHAPTER_IDS.has(item.id)) ||
          (initialGateOpen && section.id === INITIAL_UNLOCK_SECTION_ID) ||
          isSectionUnlockedForPlan({
            accessPlan,
            archetypeTier: viewArchetypeTier,
            isPremium: section.isPremium,
            sectionId: section.id,
          });
        access.set(item.id, unlocked ? "unlocked" : "locked");
      }
    }
    return access;
  }, [
    resolvedSections,
    accessPlan,
    viewArchetypeTier,
    isV3,
    isV4,
    initialGateOpen,
    archetypeCard,
    summaryChapter,
    veilIdentity,
    tourOffer,
  ]);
  // The whole report is this reader's (sync 23.10): the navs drop every chip and padlock
  // and set each title bold. navAccessById keeps its tiers, which the chapter locks read.
  const navFullyUnlocked = ownsFullReportFor(accessPlan, archetypeTiers, viewArchetype);

  /**
   * Build-time, deliberately not a runtime flag or a query parameter. A reader on
   * the live site must not be able to turn this off, and there must be no env var
   * on the production project that could be set by mistake.
   */
  const copyable = isNonProdDeploy();

  const experience = (
    <main
      id="main-content"
      ref={mainContentRef}
      tabIndex={-1}
      className={`report-page${ownsFullReportFor(accessPlan, archetypeTiers, viewArchetype) ? "" : " report-experience--sticky-pad"}${copyable ? " report-page--copyable" : ""}${isV3 ? " rv3" : ""}${isV4 ? " rv4" : ""}`}
      // V4 sets the archetype's name and accent inks too (Fatih, 03.10: its own colours).
      style={{ ...getReportThemeStyle(theme), ...(isV4 ? v4InkStyle(theme.archetype) : {}) }}
      /**
       * Copy, right-click and drag are blocked on the LIVE site only. The report
       * is the paid product, so lifting its text is the thing this prevents.
       *
       * Off the live site — staging, Vercel previews, local dev — they are
       * allowed, because the team reviews and quotes report copy and could not
       * get the text out. All four guards have to move together: the CSS
       * `user-select: none` below stops a selection ever being made, so leaving
       * it on would make an unblocked `onCopy` useless.
       */
      /**
       * A tap on a blurred locked preview opens that chapter's paywall.
       *
       * The previews are build-time rasters of the REAL chapter (see
       * LockedPreviewImage), so they are indistinguishable from content a
       * reader is meant to touch — and on production 16 sessions tapped
       * `img.report-locked-preview__img` and got nothing back. In several
       * chapters the paywall card is not even adjacent: Accelerators puts the
       * teased columns and their rasters above the fold and the card down in
       * the locked tail, so the overlay's own click handler never sees these.
       *
       * Delegated here rather than threading `onUnlock` through the fourteen
       * sections that render a preview: one handler covers every chapter,
       * including any added later. It forwards to the nearest paywall CTA
       * above the preview, which keeps the real unlock path — and its
       * analytics — as the single implementation.
       */
      onClick={(event) => {
        const preview = (event.target as HTMLElement).closest?.(".report-locked-preview");
        if (!preview) return;
        // Bounded walk: unbounded, a chapter with no paywall card of its own
        // would reach up and open a DIFFERENT chapter's paywall.
        let node = preview.parentElement;
        for (let depth = 0; node && depth < 6; depth += 1, node = node.parentElement) {
          const cta = node.querySelector<HTMLElement>(".report-premium-overlay__cta");
          if (cta) {
            cta.click();
            return;
          }
        }
      }}
      {...(copyable
        ? {}
        : {
            onCopy: (e: React.ClipboardEvent) => e.preventDefault(),
            onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
            onDragStart: (e: React.DragEvent) => e.preventDefault(),
          })}
    >
      {devParam && (
        <div
          style={{
            position: "fixed",
            bottom: 0,
            left: 0,
            right: 0,
            background: "#f59e0b",
            color: "#000",
            textAlign: "center",
            padding: "4px 8px",
            fontSize: "12px",
            zIndex: 9999,
            fontFamily: "monospace",
          }}
        >
          DEV — report loaded via ?dev_session URL param ({devParam.slice(0, 8)}...)
        </div>
      )}
      {viewMode === "shared" && <SharedViewerBanner ownerFirstName={ownerFirstName} />}
      {/* Mobile nav chrome lives outside .report-page__shell-wrap so the
          modal-blur filter never becomes a containing block for these fixed
          elements. Safari (WebKit) caches the containing block once
          filter/transform is applied, stranding fixed nav mid-page after a
          modal opens. The desktop sidebar stays inside the shell grid.
          The outer div groups all of them so inert/aria-hidden still scopes
          correctly when a modal is open — no filter/transform here, so the
          containing-block bug stays gone. The guided tour holds the page here
          too, without the shell's blur: its spotlight shows the page as it is. */}
      <div
        aria-hidden={isPricingModalOpen || isShareModalOpen || isTourRunning}
        inert={isPricingModalOpen || isShareModalOpen || isTourRunning}
      >
        <WithActiveSection store={activeSection}>
          {(activeSectionId) => (
            <ReportMobileNav
              coreRowLabel={coreRowLabel}
              activeSectionId={activeSectionId}
              accessById={navAccessById}
              fullyUnlocked={navFullyUnlocked}
              onDrawerOpened={() => {
                trackReportChapterMenuOpened({
                  archetype: viewArchetype || null,
                  active_section_id: activeSectionId,
                });
              }}
              onReferFriend={
                veilIdentity
                  ? undefined
                  : () => {
                      trackReferFriendOpened({ source: "drawer" });
                      setShowInvite(true);
                    }
              }
              onSectionClick={handleSectionClick}
              onShareClick={
                // Toured before the gate there is nothing to share yet, and no token to share with.
                viewMode === "owner" && !veilIdentity
                  ? () => {
                      trackReportShareOpened({ source: "drawer" });
                      onOpenShareModal();
                    }
                  : undefined
              }
              onReplayTour={
                onReplayTour ? (returnTo) => onReplayTour("drawer", returnTo) : undefined
              }
            />
          )}
        </WithActiveSection>
        <div
          className={[
            "report-page__shell-wrap",
            isPricingModalOpen || isShareModalOpen ? "report-page__shell-wrap--obscured" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="report-shell">
            <WithActiveSection store={activeSection}>
              {(activeSectionId) => (
                <ReportDesktopSidebar
                  coreRowLabel={coreRowLabel}
                  activeSectionId={activeSectionId}
                  accessById={navAccessById}
                  fullyUnlocked={navFullyUnlocked}
                  onReferFriend={
                    veilIdentity
                      ? undefined
                      : () => {
                          trackReferFriendOpened({ source: "sidebar" });
                          setShowInvite(true);
                        }
                  }
                  onSectionClick={handleSectionClick}
                  onShareClick={
                    viewMode === "owner" && !veilIdentity
                      ? () => {
                          trackReportShareOpened({ source: "sidebar" });
                          onOpenShareModal();
                        }
                      : undefined
                  }
                  onReplayTour={
                    onReplayTour ? (returnTo) => onReplayTour("sidebar", returnTo) : undefined
                  }
                />
              )}
            </WithActiveSection>

            <div className="report-content">
              {/* Part I — Welcome. V4 draws 1:168: a part heading, the
               * Introduction and "What shaped this report" as two open chapters,
               * then the science deck. V3 opens straight into the intro and the
               * methodology block instead. Everything below this line is V2's,
               * under either flag. */}
              {isV4 ? (
                <V4Part1 />
              ) : isV3 ? (
                <>
                  <V3Intro />
                  <V3Methodology />
                </>
              ) : null}
              {resolvedSections.map((section) => {
                const partDivider = isV3
                  ? REPORT_V3_PART_DIVIDER_BY_SECTION[section.id]
                  : REPORT_PART_DIVIDER_BY_SECTION[section.id];
                const sectionNode = (() => {
                  const title = section.displayTitle;
                  const generalHtml = replacePlaceholders(
                    section.generalContent,
                    placeholderValues
                  );
                  const archetypeHtml = normalizeReportHtml(
                    section.archetypeBlockId
                      ? (archetypeContent?.[section.archetypeBlockId]?.[viewArchetype] ?? null)
                      : null
                  );

                  const feedbackWidget =
                    section.hasResonatesFeedback && !FEEDBACK_SUPPRESSED_SECTION_IDS.has(section.id)
                      ? renderFeedback(section.id, title)
                      : null;

                  if (section.id === "summary") {
                    // Gated by the API, not imported: the direct import shipped
                    // all fourteen archetypes' premium summaries to every visitor.
                    const summaryHtml = normalizeReportHtml(
                      archetypeContent?.[SUMMARY_BLOCK_ID]?.[viewArchetype] ?? null
                    );
                    const isSummaryUnlocked =
                      (initialGateOpen && section.id === INITIAL_UNLOCK_SECTION_ID) ||
                      isSectionUnlockedForPlan({
                        accessPlan,
                        archetypeTier: viewArchetypeTier,
                        isPremium: section.isPremium,
                        sectionId: section.id,
                      });
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title={title}
                      >
                        <DimensionSection
                          archetype={viewArchetype}
                          archetypeHtml={summaryHtml}
                          generalHtml=""
                          isPremium={section.isPremium}
                          isUnlocked={isSummaryUnlocked}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionId={section.id}
                          sectionTitle={title}
                          tier="full_report"
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 3) {
                    // The Snapshot section renders directly AFTER the Core
                    // Archetype (Hero) with the same ReportSection reveal + nav
                    // treatment (Figma 8719:8871). It has no standalone entry in
                    // the section list, so it's mounted here as the Hero's
                    // sibling and given its own scroll-anchored id.
                    return (
                      <Fragment key={section.id}>
                        <ReportSection
                          feedbackWidget={feedbackWidget}
                          primaryArchetype={viewArchetype}
                          sectionId={section.id}
                          title={title}
                        >
                          {/* 15:815. V2's hero is a different card entirely — it
                           * has no dimension deck, which is the whole middle of
                           * the frame. Falls back to V2's whenever the archetype
                           * has no Report 3.0 card copy. The copy arrives with the
                           * payload since the slimmed report half-locks it, so for
                           * the moment an archetype switch is refetching it draws
                           * nothing rather than another archetype's card. */}
                          {veilIdentity ? (
                            <V4IdentityVeil />
                          ) : isV4 && archetypeCard ? (
                            viewArchetype === contentArchetype ? (
                              <>
                                {/* 1:576 — "Core Archetype" + its lede, which the
                                 * frame draws immediately above the card. It was
                                 * built for the V4 shell (V4Part2) and never
                                 * swapped into the live report, so this ran from
                                 * the top-three list straight into the card. */}
                                <V4CoreArchetypeHeading
                                  coreArchetype={
                                    viewingOtherArchetype ? primaryArchetype : undefined
                                  }
                                />
                                <V3ArchetypeCard
                                  archetype={viewArchetype as ArchetypeName}
                                  matchStrength={matchScore}
                                  copy={archetypeCard}
                                  onUnlock={unlockPart2("core_archetype")}
                                  isCore={!viewingOtherArchetype}
                                />
                              </>
                            ) : null
                          ) : (
                            <CoreArchetypeSection
                              matchScore={matchScore}
                              theme={theme}
                              isCore={!viewingOtherArchetype}
                            />
                          )}
                        </ReportSection>
                        {veilIdentity ? null : isV4 && summaryChapter ? (
                          /* 1:736 — V4's Summary Chapter IN PLACE OF V2's "What
                           * this means for you", never beside it: both are titled
                           * "Summary of the <archetype>", so rendering the two
                           * stacked the summary twice. The frame's text box
                           * (1:742) is 356x1280, which is this six-paragraph
                           * copy at 16/25.6; V2's is roughly a third of that. Its
                           * rating posts under `summary`, a real section id —
                           * `means_for_you` is not, so the API rejects it. */
                          <ReportSection
                            primaryArchetype={viewArchetype}
                            sectionId="summary"
                            title=""
                          >
                            {viewArchetype === contentArchetype ? (
                              <V4SummaryChapter
                                archetype={viewArchetype}
                                summary={summaryChapter}
                                onUnlock={unlockPart2("summary")}
                                feedback={renderFeedback(
                                  "summary",
                                  `Summary of the ${viewArchetype}`
                                )}
                              />
                            ) : null}
                          </ReportSection>
                        ) : (
                          /* "What this means for you" (Figma 8719:8865). Part I's
                            child order is HERO → SUMMARY → SNAPSHOT, so this sits
                            between the card and Your Snapshot. Free + universal;
                            renders nothing for archetypes with no verified copy.
                            Under V4 every archetype has its own summary since
                            Sanjin's docs (03.10), so this is V2's and V3's. */
                          <ReportSection
                            primaryArchetype={viewArchetype}
                            sectionId="means_for_you"
                            title=""
                            feedbackWidget={renderFeedback(
                              "means_for_you",
                              "What this means for you"
                            )}
                          >
                            <MeansForYouSection archetype={viewArchetype} />
                          </ReportSection>
                        )}
                        {/* V3's Part I runs HERO -> "Summary of the <archetype>"
                          -> Snapshot, where Snapshot is the Ignite accordion
                          (which IS the five findings) plus "How you compare".
                          V1's Snapshot / Findings / Insight Map blocks below are
                          therefore suppressed: keeping Findings would render the
                          same five findings twice, and V3 has no Insight Map at
                          all (Figma 10392:19223 is the whole Part I tail). */}
                        {/* The wrapper carries V1's `report-section is-visible`
                          classes so the shared chart-reveal CSS that
                          SnapshotCompare depends on still resolves outside a
                          ReportSection. V4 has no Snapshot: since 30.09 its four
                          chapter nudges are the pre-report wizard's map (Figma
                          1071:2092), and Part 2 runs the Archetype card into the
                          Summary (1:483). */}
                        {isV3 && !isV4 ? (
                          <section
                            id="snapshot"
                            data-report-section="true"
                            className="report-section is-visible rv3-snap"
                          >
                            <h2 className="rv3-snapshot-heading" data-node-id="10392:19225">
                              Snapshot &mdash; of the {viewArchetype}
                            </h2>
                            <V3SnapshotIgnite copy={findingsCopy} />
                            <SnapshotCompare copy={snapshotCopy} thirdRowViz="dots" />
                            <div className="rv3-chapter__feedback">
                              {renderFeedback("findings", "Five things this report found")}
                            </div>
                          </section>
                        ) : null}
                        {isV3 ? null : (
                          <>
                            {/* Empty title suppresses ReportSection's own large
                          header (hidden via CSS on #snapshot) — SnapshotSection
                          renders its own 29px "Your snapshot" heading per the
                          Figma. The wrapper is only here for scroll-reveal +
                          the #snapshot anchor + the section divider. */}
                            <ReportSection
                              primaryArchetype={viewArchetype}
                              sectionId="snapshot"
                              title=""
                            >
                              <SnapshotSection
                                archetype={viewArchetype}
                                copy={snapshotCopy}
                                stageResult={stageCopy?.result ?? null}
                              />
                            </ReportSection>
                            {/* Findings renders directly after Snapshot with the same
                          reveal treatment (Figma 8501:683). Locked findings
                          (f3-5, unpaid) arrive server-stripped to teaser text;
                          the unlock CTA reuses the shared pricing-modal path. */}
                            <ReportSection
                              primaryArchetype={viewArchetype}
                              sectionId="findings"
                              title=""
                              feedbackWidget={renderFeedback(
                                "findings",
                                "Five things this report found"
                              )}
                            >
                              <FindingsSection
                                copy={findingsCopy}
                                onUnlock={() => unlockFindings()}
                              />
                              {/* "How you compare" belongs to the snapshot copy but
                              reads AFTER the five findings (Eman, 2026-08-19),
                              so it renders here rather than in SnapshotSection.
                              Same section wrapper, so it keeps the shared
                              `.report-section.is-visible` reveal. */}
                              <SnapshotCompare copy={snapshotCopy} />
                            </ReportSection>
                            {/* Insight Map renders directly after Findings with the
                          same reveal treatment (Figma 8762:15822). Fully visible
                          (featured tile is "always unlocked"); pill CTAs reuse
                          the shared pricing-modal path. */}
                            <ReportSection
                              primaryArchetype={viewArchetype}
                              sectionId="map"
                              title=""
                              feedbackWidget={renderFeedback("map", "Your insight map")}
                            >
                              <InsightMapSection
                                archetype={viewArchetype}
                                copy={mapCopy}
                                onOpen={openMapTarget}
                                isSectionOpen={isMapTargetOpen}
                              />
                            </ReportSection>
                          </>
                        )}
                      </Fragment>
                    );
                  }

                  if (section.sectionNumber === 6) {
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title={title}
                      >
                        <SexualStageSection userStageLabel={snapshot.stage} copy={stageCopy} />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 7) {
                    return (
                      <Fragment key={section.id}>
                        <ReportSection
                          feedbackWidget={feedbackWidget}
                          primaryArchetype={viewArchetype}
                          sectionId={section.id}
                          title={title}
                        >
                          <ImportanceOfSexualitySection
                            archetype={viewArchetype}
                            importanceValue={snapshot.importanceValue}
                          />
                        </ReportSection>
                        {/* Constellation ("Other Archetypes") is the LAST free
                          Part I section — mounted here as Importance's sibling so
                          it renders directly after it (Hero…→Stage→Importance→
                          Constellation), just before Part II (attachment, sec 8+)
                          begins. Empty title suppresses ReportSection's own header
                          (hidden via CSS on #constellation); the section renders
                          its own "You're a constellation…" heading per Figma
                          8427:1070. The wrapper only provides scroll-reveal + the
                          #constellation anchor + the section divider. Free — no
                          gating; every archetype's row shows its own motto and
                          links to that archetype's report (unlock-gated on click).
                          V3 numbers it chapter 5.4, BEFORE Importance (5.5), so
                          there it is rendered standalone instead of inline. */}
                        {isV3 ? null : (
                          <ReportSection
                            primaryArchetype={viewArchetype}
                            sectionId="constellation"
                            title=""
                            feedbackWidget={renderFeedback("constellation", "Other archetypes")}
                          >
                            <ConstellationSection
                              ranking={ranking}
                              percentages={percentages}
                              mottos={constellationMottos}
                              viewArchetype={viewArchetype}
                              onViewArchetype={onUnlockArchetype}
                              unlockedArchetypes={unlockedArchetypes}
                            />
                          </ReportSection>
                        )}
                      </Fragment>
                    );
                  }

                  if (section.sectionNumber === 8) {
                    // Report 2.0 "Attachment Style" — a Part II, essentials-tier
                    // PREMIUM section. Gating is resolved SERVER-SIDE: a locked
                    // client's attachmentCopy carries only the universal slots
                    // (result/row-values/insight/body/plane withheld), and
                    // `attachmentCopy.locked` mirrors this unlock check. The row2/
                    // row3 labels are family-specific (attachmentFamily). Only the
                    // primary archetype gets a copy block; when browsing another
                    // archetype's report the section falls back to null (renders
                    // nothing) — same handoff as beliefs/accel/stage.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title={title}
                      >
                        <AttachmentPatternsSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? attachmentCopy : null}
                          plane={hasArchetypeCopy ? attachmentPlane : null}
                          family={hasArchetypeCopy ? attachmentFamily : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 9) {
                    // Report 2.0 "Core Insecurities" — a Part II, essentials-tier
                    // PREMIUM section. Gating is resolved SERVER-SIDE: a locked
                    // client's insecuritiesCopy carries only the universal slots
                    // (practical.label, learn.*) — the per-archetype
                    // takeaway/practical-lines/body AND the cue family + graph
                    // config are withheld — and `insecuritiesCopy.locked` mirrors
                    // this unlock check. The cue graph highlights the reader's
                    // family curve + labels its axes (config `insecurity_graph`
                    // wins; else the family map). Only the primary archetype gets
                    // a copy block; browsing another archetype's report renders
                    // nothing. Empty title suppresses ReportSection's header
                    // (hidden via CSS on #core_insecurities) — the section renders
                    // its own "Core Insecurities" heading per Figma 8427:1517.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <InsecuritiesSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? insecuritiesCopy : null}
                          cueFamily={hasArchetypeCopy ? insecurityCueFamily : null}
                          graph={hasArchetypeCopy ? insecurityGraph : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 12) {
                    // Report 2.0 "Reward System" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (NOT in ESSENTIALS_SECTION_IDS, so it unlocks
                    // only at full_report). Gating is resolved SERVER-SIDE: a
                    // locked client's rewardCopy carries only the universal
                    // educational slots + stat (the per-archetype takeaway AND the
                    // reward config — chemical order/roles/meters — are withheld),
                    // and `rewardCopy.locked` mirrors this unlock check. Only the
                    // primary archetype gets a copy block; browsing another
                    // archetype's report renders nothing. Empty title suppresses
                    // ReportSection's header (hidden via CSS on
                    // #biochemical_reward_system_dynamics) — the section renders its
                    // own "Reward System" heading per Figma 8427:1758.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <RewardSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? rewardCopy : null}
                          config={hasArchetypeCopy ? rewardConfig : null}
                          intro={isV4 ? REPORT_V4_REWARD_INTRO : undefined}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 13) {
                    // Report 2.0 "Energy & Risk" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (energy_level; NOT in ESSENTIALS_SECTION_IDS,
                    // so it unlocks only at full_report). Gating is resolved
                    // SERVER-SIDE: a locked client's energyCopy carries only the
                    // universal educational slots + chart caption (the per-archetype
                    // takeaway AND the energy config — curve family +
                    // readout levels — are withheld), and `energyCopy.locked` mirrors
                    // this unlock check. Only the primary archetype gets a copy
                    // block; browsing another archetype's report renders nothing.
                    // Empty title suppresses ReportSection's header (hidden via CSS
                    // on #energy_level) — the section renders its own "Energy & Risk"
                    // heading per Figma 8427:1843.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <EnergySection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? energyCopy : null}
                          config={hasArchetypeCopy ? energyConfig : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 15) {
                    // Report 2.0 "Power Orientation" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (power_orientation; NOT in
                    // ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Gating is resolved SERVER-SIDE: a locked client's powerCopy
                    // carries only the universal educational slots + hook (the
                    // per-archetype takeaway, body, and the reader's power-zone /
                    // "You" highlight are withheld), and `powerCopy.locked` mirrors
                    // this unlock check. The 14-dot power plane is a FIXED universal
                    // layout (same positions for everyone) so it still draws when
                    // locked, minus the "You" highlight. Only the primary archetype
                    // gets a copy block; browsing another archetype renders nothing.
                    // Empty title suppresses ReportSection's header (hidden via CSS
                    // on #power_orientation) — the section renders its own "Power
                    // Orientation" heading per Figma 8427:1947.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <PowerSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? powerCopy : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 16) {
                    // Report 2.0 "Curiosity & Relationship Form" — a Part III,
                    // FULL_REPORT-tier PREMIUM section (curiosity_level; NOT in
                    // ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Gating is resolved SERVER-SIDE: a locked client's
                    // curiosityCopy carries only the universal educational slots +
                    // hook + the universal 14-item struct list (the per-archetype
                    // takeaway/body + the reader's relationship-fit scores are
                    // withheld), and `curiosityCopy.locked` mirrors this unlock
                    // check. Only Spiritual Lover carries `relationship_fit` today;
                    // the others render the fit table's universal form labels
                    // WITHOUT dots rather than fabricating. Only the primary
                    // archetype gets a copy block; browsing another renders nothing.
                    // Empty title suppresses ReportSection's header (hidden via CSS
                    // on #curiosity_level) — the section renders its own "Curiosity
                    // & Relationship Form" heading per Figma 8427:2004.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <CuriositySection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? curiosityCopy : null}
                          relationshipFit={hasArchetypeCopy ? relationshipFit : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 19) {
                    // Report 2.0 "Love Language" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (love_language; NOT in ESSENTIALS_SECTION_IDS,
                    // so it unlocks only at full_report). Gating is resolved
                    // SERVER-SIDE: a locked client's lovelangCopy carries only the
                    // universal educational slots + hook (the per-archetype `body.p1`
                    // "catch" line + the reader's `love_language_order` are withheld),
                    // and `lovelangCopy.locked` mirrors this unlock check. The five
                    // languages are universal; only their ORDER varies, and only some
                    // archetypes carry one — the rest render the framing + edu WITHOUT
                    // the ranked list rather than fabricating. Only the primary
                    // archetype gets a copy block; browsing another renders nothing.
                    // Empty title suppresses ReportSection's header (hidden via CSS on
                    // #love_language) — the section renders its own "Love Language"
                    // heading per Figma 8427:2096.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <LoveLanguageSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? lovelangCopy : null}
                          order={hasArchetypeCopy ? loveLanguageOrder : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 21) {
                    // Report 2.0 "Arousal Style" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (arousal_style; NOT in ESSENTIALS_SECTION_IDS,
                    // so it unlocks only at full_report). Mounts in Part III right
                    // after Love Language (19). Gating is resolved SERVER-SIDE: a
                    // locked client's arousalCopy carries only the universal slots
                    // (eyebrow, insight.label, edu.*, learn.*) — the per-archetype
                    // result / insight.value / mini-stats AND the arc
                    // config (family + acts) are withheld — and `arousalCopy.locked`
                    // mirrors this unlock check. The arc shape is framing (drawn even
                    // locked, under the blur). Only the primary archetype gets a copy
                    // block; browsing another archetype's report renders nothing.
                    // Empty title suppresses ReportSection's header (hidden via CSS on
                    // #arousal_style) — the section renders its own "Arousal Style"
                    // heading per Figma 8427:2191.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <ArousalSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? arousalCopy : null}
                          config={hasArchetypeCopy ? arousalConfig : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 22) {
                    // Report 2.0 "Initiation Style" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (initiation_style; NOT in
                    // ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Mounts in Part III right after Arousal (21). Gating is
                    // resolved SERVER-SIDE: a locked client's initiationCopy carries
                    // only the universal framing slots (eyebrow,
                    // row1.label, practical.label, learn.*) — the per-archetype
                    // result / row1.value / takeaway / practical teaser+lines /
                    // body.p1 / mini-stat AND the timeline-chart config (family +
                    // variant) are withheld — and `initiationCopy.locked` mirrors
                    // this unlock check. The two-column sent→received chart is
                    // family framing (drawn even locked, under the blur). Only the
                    // primary archetype gets a copy block; browsing another
                    // archetype's report renders nothing. Empty title suppresses
                    // ReportSection's header (hidden via CSS on #initiation_style) —
                    // the section renders its own "Initiation Style" heading per
                    // Figma 8427:2283.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <InitiationSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? initiationCopy : null}
                          config={hasArchetypeCopy ? initiationConfig : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 28) {
                    // Report 2.0 "Libido Challenges" — a Part IV, FULL_REPORT-tier
                    // PREMIUM section (libido_challenges_in_relationships; NOT in
                    // ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Gating is resolved SERVER-SIDE: a locked client's libidoCopy
                    // carries only the universal framing slots (eyebrow,
                    // row1..4.label, practical.label, learn.*) — the per-archetype
                    // result (loop name) / row1..4.value / practical teaser+lines
                    // AND the loop config (name + steps) are withheld — and
                    // `libidoCopy.locked` mirrors this unlock check. The named loop
                    // renders as a cycle of connected chips (only 3 archetypes
                    // carry a loop today; the rest render no chips rather than
                    // fabricating). Only the primary archetype gets a copy block;
                    // browsing another archetype's report renders nothing. Empty
                    // title suppresses ReportSection's header (hidden via CSS on
                    // #libido_challenges_in_relationships) — the section renders its
                    // own "Libido Challenges" heading per Figma 8427:2561.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    const partnershipTier = isSectionIncludedInEssentials(section.id)
                      ? "essentials"
                      : "full_report";
                    return (
                      <Fragment key={section.id}>
                        <ReportSection
                          feedbackWidget={feedbackWidget}
                          primaryArchetype={viewArchetype}
                          sectionId={section.id}
                          title=""
                        >
                          <LibidoSection
                            archetype={viewArchetype}
                            copy={hasArchetypeCopy ? libidoCopy : null}
                            config={hasArchetypeCopy ? libidoConfig : null}
                            onUnlock={() => unlockSection(section)}
                            quote={fullReportQuote}
                            sectionTitle={title}
                            tier={partnershipTier}
                          />
                        </ReportSection>
                        {isV3 ? null : (
                          /* "Challenges in Partnership" (Report 2.0, Figma 8427:2619)
                          — no own row in report-general.ts; renders inline right
                          after Libido and shares its full_report gate. Gating is
                          resolved SERVER-SIDE (partnershipCopy.locked); a locked
                          client gets only universal framing. No feedbackWidget:
                          it rides Libido's section shell above. In V3 this is
                          promoted to its own chapter 4.4 after Curiosity, so this
                          inline copy is suppressed there. */
                          <ReportSection
                            primaryArchetype={viewArchetype}
                            sectionId="challenges_in_partnership"
                            title=""
                            feedbackWidget={renderFeedback(
                              "challenges_in_partnership",
                              "Challenges in Partnership"
                            )}
                          >
                            <PartnershipSection
                              archetype={viewArchetype}
                              copy={hasArchetypeCopy ? partnershipCopy : null}
                              loop={hasArchetypeCopy ? partnershipLoop : null}
                              onUnlock={() => unlockSection(section)}
                              quote={fullReportQuote}
                              sectionTitle={title}
                              tier={partnershipTier}
                            />
                          </ReportSection>
                        )}
                      </Fragment>
                    );
                  }

                  if (section.sectionNumber === 29) {
                    // Report 2.0 "Challenges to Enjoy Sex" (Enjoyment) — a Part IV,
                    // FULL_REPORT-tier PREMIUM section
                    // (typical_challenges_to_enjoy_sex_for_the_core_archetype; NOT
                    // in ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Mounts right after Libido/Partnership (28), matching the
                    // schema order (enjoy = section 29). The Figma unlocked-report
                    // anchor has no dedicated frame for it, so EnjoymentSection
                    // renders it in the established Arousal pattern (result card +
                    // labelled rows + insight + edu block). This REPLACES the old
                    // long-form `challenges_enjoy` prose that the generic
                    // DimensionSection fallback used to render for this section —
                    // this branch supersedes that path so it isn't double-rendered.
                    // Gating is resolved SERVER-SIDE: a locked client's enjoyCopy
                    // carries only the universal slots (eyebrow, row*.label,
                    // insight.label, edu.*, learn.*) — the per-archetype
                    // result / row*.value / insight.value are withheld —
                    // and `enjoyCopy.locked` mirrors this unlock check. Only the
                    // primary archetype gets a copy block; browsing another
                    // archetype's report renders nothing. Empty title suppresses
                    // ReportSection's header (hidden via CSS on
                    // #typical_challenges_to_enjoy_sex_for_the_core_archetype) — the
                    // section renders its own "Challenges to Enjoy Sex" heading.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <EnjoymentSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? enjoyCopy : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 31) {
                    // Report 2.0 "Growth Potentials" — a Part IV, FULL_REPORT-tier
                    // PREMIUM section (typical_growth_potentials_for_the_core_archetype;
                    // NOT in ESSENTIALS_SECTION_IDS, so it unlocks only at
                    // full_report). Gating is resolved SERVER-SIDE: a locked
                    // client's growthCopy carries only the universal framing slots
                    // (learn.*) — the per-archetype takeaway /
                    // ladder.headline / rung1..5.{from,to,move} / ladder.close are
                    // withheld — and `growthCopy.locked` mirrors this unlock check.
                    // The ladder renders as a vertically stacked stair of rungs,
                    // rendering only rungs whose slots exist (counts vary; never
                    // fabricated). Only the primary archetype gets a copy block;
                    // browsing another archetype's report renders nothing. Empty
                    // title suppresses ReportSection's header (hidden via CSS on
                    // #typical_growth_potentials_for_the_core_archetype) — the
                    // section renders its own "Growth Potentials" heading per Figma
                    // 8427:2678.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <GrowthSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? growthCopy : null}
                          rungCount={hasArchetypeCopy ? growthRungs : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 10) {
                    // Report 2.0 "Confidence Level" — a Part II, essentials-tier
                    // PREMIUM section. UNLIKE the siblings, all copy slots are
                    // universal education; the gated bit is the per-archetype
                    // RESULT (config `confidence_strip` → result word + dot). Gating
                    // is resolved SERVER-SIDE: `confidenceCopy.locked` mirrors this
                    // unlock check and `confidenceStrip` is null when locked (or when
                    // the archetype has no config strip — only Spiritual Lover does
                    // today). Only the primary archetype gets a copy block. Empty
                    // title suppresses ReportSection's header (hidden via CSS on
                    // #confidence_level) — the section renders its own "Confidence
                    // Level" heading per Figma 8427:1563.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <ConfidenceSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? confidenceCopy : null}
                          strip={hasArchetypeCopy ? confidenceStrip : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 11) {
                    // Report 2.0 "Typical Beliefs" — a Part II, essentials-tier
                    // PREMIUM section. Gating is resolved SERVER-SIDE: a locked
                    // client's beliefsCopy carries only the universal educational
                    // slots (the per-archetype keep/loosen/body are withheld), and
                    // `beliefsCopy.locked` mirrors this unlock check. Empty title
                    // suppresses ReportSection's header (hidden via CSS on
                    // #typical_beliefs) — the section renders its own "Typical
                    // Beliefs" heading per Figma 8427:1656.
                    // Only the primary archetype gets a copy block; when browsing
                    // another archetype's report the section falls back to null
                    // (renders nothing) — same handoff as attachment/insecurities/
                    // reward. Without this guard an `all_reports` reader browsing
                    // e.g. Spark Seeker saw the PRIMARY archetype's keep/loosen
                    // beliefs presented as Spark Seeker's.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    const isBeliefsUnlocked = isSectionUnlockedForPlan({
                      accessPlan,
                      archetypeTier: viewArchetypeTier,
                      isPremium: section.isPremium,
                      sectionId: section.id,
                    });
                    // Report 3.0 swaps this chapter for Figma 304:256 (348:213 when
                    // locked): the V4 chapter row, then the chapter body, the
                    // practice (374:238) and "Go deeper & learn more" (153:2260).
                    // It sits in V4Chapter rather than ReportSection's V3 chrome —
                    // the frame draws no "Chapter 2.2" eyebrow, and this chapter opens
                    // bare and open. (The V3 chapter's suffix restyles and overflow
                    // clip that once broke these cards no longer reach V4: its roots
                    // dropped `.rv3-chapter` and clip only vertically, review 27.09.)
                    // All three blocks open the same pricing modal every other
                    // locked section does. It falls back to V2's section whenever
                    // the archetype has no Report 3.0 copy (since 02.10, only a name
                    // none is written for), so no reader meets an empty chapter.
                    if (isV4 && typicalBeliefs && hasArchetypeCopy) {
                      const unlockBeliefs = () => unlockSection(section);
                      return (
                        <Fragment key={section.id}>
                          {/* 1:858 — the 44px under the part heading is the part
                           * opener's (dividerNode below), for every archetype. */}
                          <V4Chapter
                            sectionId={section.id}
                            title="Typical Beliefs"
                            archetype={viewArchetype}
                            defaultOpen
                            bare
                            feedback={feedbackWidget}
                          >
                            <V4TypicalBeliefs
                              view={typicalBeliefs}
                              archetype={viewArchetype}
                              onUnlock={unlockBeliefs}
                            />
                            <V4TryThis
                              practice={typicalBeliefs.practice}
                              onUnlock={unlockBeliefs}
                            />
                            {typicalBeliefsArticle ? (
                              <V4LearnMore
                                article={typicalBeliefsArticle.article}
                                locked={typicalBeliefsArticle.locked}
                                onUnlock={unlockBeliefs}
                              />
                            ) : null}
                          </V4Chapter>
                        </Fragment>
                      );
                    }
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <BeliefsSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? beliefsCopy : null}
                          isUnlocked={isBeliefsUnlocked}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 23) {
                    // Report 3.0 swaps this chapter for Figma 310:221 (314:211 when
                    // locked), the chapter that opens Part IV "Your erotic engine":
                    // the V4 chapter row, the body with its two trigger cards and
                    // the practice (377:221), then "Go deeper & learn more"
                    // (235:234). Like Typical Beliefs it sits in V4Chapter, not
                    // ReportSection's V3 chrome, and only where the chapter is
                    // written for the archetype on screen — every other reader keeps
                    // V2's section below. Every locked surface opens the same
                    // pricing modal.
                    const hasAccelCopy = viewArchetype === contentArchetype;
                    if (isV4 && accelerators && hasAccelCopy) {
                      const unlockAccel = () => unlockSection(section);
                      return (
                        <Fragment key={section.id}>
                          <V4Chapter
                            sectionId={section.id}
                            title="Accelerators & Brakes"
                            archetype={viewArchetype}
                            defaultOpen
                            bare
                            feedback={feedbackWidget}
                          >
                            <V4Accelerators
                              view={accelerators}
                              archetype={viewArchetype}
                              onUnlock={unlockAccel}
                            />
                            {acceleratorsArticle ? (
                              <V4LearnMore
                                article={acceleratorsArticle.article}
                                locked={acceleratorsArticle.locked}
                                onUnlock={unlockAccel}
                              />
                            ) : null}
                          </V4Chapter>
                        </Fragment>
                      );
                    }

                    // Report 2.0 "Accelerators & Brakes" — a Part II, essentials-
                    // tier PREMIUM section. Gating is resolved SERVER-SIDE: a
                    // locked client's accelCopy carries only the universal
                    // educational slots (the per-archetype `takeaway` verdict is
                    // withheld), and `accelCopy.locked` mirrors this check. Empty
                    // title suppresses ReportSection's header (hidden via CSS on
                    // #typical_arousal_accelerators_turn_ons_of_the_core_archetype)
                    // — the section renders its own heading per Figma 8946:4286.
                    // The accelerator/brake ROWS come from `archetypeContent` and
                    // already switch with `viewArchetype`; only `takeaway` is
                    // primary-keyed, so browsing another archetype strips that one
                    // slot rather than nulling the whole (universal) copy — which
                    // would needlessly blank the educational header too.
                    const accelCopyForView =
                      viewArchetype === primaryArchetype || !accelCopy
                        ? accelCopy
                        : { ...accelCopy, takeaway: null };
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <AcceleratorsSection
                          archetype={viewArchetype}
                          copy={accelCopyForView}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 27) {
                    // Report 2.0 "Fantasy vs. Reality" — a Part III, FULL_REPORT-tier
                    // PREMIUM section (this section id is NOT in
                    // ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Mounts in Part III after Initiation (22). Per the Figma
                    // redesign (node 8427:2462) this one section = the 2-axis fantasy
                    // MAP + universal educational copy (rendered by FantasySection,
                    // which owns the "Fantasy vs. Reality" heading) followed by the
                    // per-user Fantasy-Pull / Actual-Pleasure category tables (the
                    // existing PracticeTendenciesSection, which keeps the REAL scored
                    // data). Every fantasy copy slot is universal, so gating is
                    // resolved SERVER-SIDE only for the map: `fantasyCopy.locked`
                    // blurs the map behind the overlay when the section isn't
                    // unlocked. No per-user fantasy dot data exists yet, so the map
                    // draws the Figma's representative layout for everyone (see
                    // FantasySection). The category tables carry their own
                    // server-side row gating. Empty ReportSection title suppresses
                    // its header (hidden via CSS on this section id) so the heading
                    // isn't duplicated. Only the primary archetype gets a fantasy
                    // copy block; browsing another archetype renders the tables only.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    // V4 names the chapter "Fantasy vs. Reality", as its head does,
                    // on V2's section too; ?v3=1 keeps the section's own title.
                    const fantasyFeedback =
                      isV4 && feedbackWidget
                        ? renderFeedback(section.id, "Fantasy vs. Reality")
                        : feedbackWidget;

                    // Report 3.0 swaps this chapter for Figma 304:281 (305:217 when
                    // locked), the chapter that opens Part VI "Your edges": the V4
                    // chapter row, the body with the fantasy table, the practice
                    // (441:6422) and "Go deeper & learn more" (368:5450). Only where
                    // the chapter is written for the archetype on screen; every other
                    // reader keeps V2's section below. Every locked surface opens the
                    // same pricing modal, through this section's full-report gate.
                    if (isV4 && fantasy && hasArchetypeCopy) {
                      const unlockFantasy = () => unlockSection(section);
                      return (
                        <Fragment key={section.id}>
                          <V4Chapter
                            sectionId={section.id}
                            title="Fantasy vs. Reality"
                            archetype={viewArchetype}
                            defaultOpen
                            bare
                            feedback={fantasyFeedback}
                          >
                            <V4Fantasy view={fantasy} onUnlock={unlockFantasy} />
                            {fantasyArticle ? (
                              <V4LearnMore
                                article={fantasyArticle.article}
                                locked={fantasyArticle.locked}
                                onUnlock={unlockFantasy}
                              />
                            ) : null}
                          </V4Chapter>
                        </Fragment>
                      );
                    }

                    const isBackendUnlocked = isSectionUnlockedForPlan({
                      accessPlan,
                      archetypeTier: viewArchetypeTier,
                      isPremium: section.isPremium,
                      sectionId: section.id,
                    });
                    const practiceSectionTitle = `Typical Sexual Fantasy & Practice Tendencies of the ${viewArchetype}`;

                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={fantasyFeedback}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <FantasySection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? fantasyCopy : null}
                          dots={hasArchetypeCopy ? fantasyDots : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={practiceSectionTitle}
                          tables={
                            <PracticeTendenciesSection
                              archetype={viewArchetype}
                              content={practiceTendencies[viewArchetype] ?? null}
                              // The Fantasy card already shows this section's
                              // paywall card over the blurred map, so the tables
                              // must not add a second one — one card per section.
                              hideOverlay={hasArchetypeCopy && fantasyCopy?.locked === true}
                              isPremium={section.isPremium}
                              isUnlocked={isBackendUnlocked}
                              onUnlock={() => unlockSection(section)}
                              quote={fullReportQuote}
                              sectionTitle={practiceSectionTitle}
                              tier={
                                isSectionIncludedInEssentials(section.id)
                                  ? "essentials"
                                  : "full_report"
                              }
                            />
                          }
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  if (section.sectionNumber === 32) {
                    // Report 2.0 "Reading Recommendations" — a Part IV,
                    // FULL_REPORT-tier PREMIUM section (recommendations; NOT in
                    // ESSENTIALS_SECTION_IDS, so it unlocks only at full_report).
                    // Gating is resolved SERVER-SIDE: a locked client's readingCopy
                    // carries only the universal framing slots (book*.tag,
                    // closing.lead, learn.*) — the per-archetype book titles /
                    // authors / blurbs and closing.formula are withheld — and
                    // `readingCopy.locked` mirrors this unlock check. Renders only
                    // the books whose title slot exists (counts vary; never
                    // fabricated). Only the primary archetype gets a copy block;
                    // browsing another archetype's report renders nothing. Empty
                    // title suppresses ReportSection's header (hidden via CSS on
                    // #recommendations) — the section renders its own "Reading
                    // Recommendations" heading per Figma 8427:2777.
                    const hasArchetypeCopy = viewArchetype === contentArchetype;
                    return (
                      <ReportSection
                        key={section.id}
                        feedbackWidget={feedbackWidget}
                        primaryArchetype={viewArchetype}
                        sectionId={section.id}
                        title=""
                      >
                        <ReadingSection
                          archetype={viewArchetype}
                          copy={hasArchetypeCopy ? readingCopy : null}
                          onUnlock={() => unlockSection(section)}
                          quote={fullReportQuote}
                          sectionTitle={title}
                          tier={
                            isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                          }
                        />
                      </ReportSection>
                    );
                  }

                  const isBackendUnlocked = isSectionUnlockedForPlan({
                    accessPlan,
                    archetypeTier: viewArchetypeTier,
                    isPremium: section.isPremium,
                    sectionId: section.id,
                  });
                  const isStageValueLocked = false;

                  return (
                    <ReportSection
                      key={section.id}
                      feedbackWidget={feedbackWidget}
                      primaryArchetype={viewArchetype}
                      sectionId={section.id}
                      title={title}
                    >
                      <DimensionSection
                        archetype={viewArchetype}
                        archetypeHtml={archetypeHtml}
                        generalHtml={generalHtml}
                        isPremium={section.isPremium}
                        isStageValueLocked={isStageValueLocked}
                        isUnlocked={isBackendUnlocked}
                        onUnlock={() => unlockSection(section)}
                        quote={fullReportQuote}
                        sectionId={section.id}
                        sectionTitle={title}
                        tier={
                          isSectionIncludedInEssentials(section.id) ? "essentials" : "full_report"
                        }
                      />
                    </ReportSection>
                  );
                })();

                // V4 renumbers every part: "Welcome" is Part I, so what V3 calls
                // Part I is Part II here. Falling through to the V3 map below is
                // what gave the report two Part I's — and since V4 also opens two
                // parts with different chapters (Typical Beliefs, Accelerators &
                // Brakes), V3 keys fall where V4 has none. So under V4 it is the
                // V4 heading or nothing.
                const v4PartHeading = isV4
                  ? REPORT_V4_PART_DIVIDER_BY_SECTION[section.id]
                  : undefined;
                const v4PartFrame = v4PartHeading
                  ? REPORT_V4_PART_FRAME_BY_SECTION[section.id]
                  : undefined;
                const dividerNode = v4PartHeading ? (
                  <>
                    {/* Every part opens as its frame draws it (review 26.09): the
                     * fading hairline (1:484, 1:850, 1:983, 38:1508, 1:1138), the
                     * heading, and 44px (1:491, 1:858, 1:991, 38:1516, 1:1146) before
                     * its first block — the designed chapters and V2's alike. */}
                    <div className="rv4-rule" aria-hidden="true" data-node-id={v4PartFrame?.rule} />
                    <V4PartHeading heading={v4PartHeading} />
                    <div className="rv4-sep" aria-hidden="true" data-node-id={v4PartFrame?.sep} />
                  </>
                ) : partDivider && !isV4 ? (
                  isV3 ? (
                    <V3PartDivider
                      eyebrow={partDivider.part}
                      lead={partDivider.lead}
                      accent={partDivider.accent ?? ""}
                      tail={"tail" in partDivider ? partDivider.tail : undefined}
                    />
                  ) : (
                    <ReportPartDivider {...partDivider} />
                  )
                ) : null;

                // Part I in V3 carries the top-3 card and the Snapshot accordion
                // between the divider and the Core Archetype chapter.
                // V4 (1:493) wraps the same list in its heading, a two-paragraph
                // lede and a rating. Its rating posts under `core_archetype`, whose
                // own widget is suppressed, so it is the only one on the page.
                const v3PartOneExtras =
                  isV4 && section.id === "core_archetype" ? (
                    <V4TopThreeSection
                      percentages={percentages}
                      feedback={renderFeedback("core_archetype", REPORT_V4_TOP_THREE_HEADING)}
                      veiled={veilIdentity}
                    />
                  ) : isV3 && section.id === "core_archetype" ? (
                    <V3TopThree percentages={percentages} />
                  ) : null;

                // V3 numbers "Other Archetypes" chapter 5.4, one ahead of
                // Importance of Sexuality (5.5). V1 renders it inline AFTER
                // Importance, which would invert the two.
                // V4 no longer carries Importance (review 24.09), so there the
                // chapter closes the report, right after Reading Recommendations.
                const constellationHost = isV4 ? "recommendations" : "the_importance_of_sexuality";
                const v3Constellation =
                  isV3 && section.id === constellationHost ? (
                    <ReportSection
                      primaryArchetype={viewArchetype}
                      sectionId="constellation"
                      title=""
                      feedbackWidget={renderFeedback("constellation", "Other archetypes")}
                    >
                      <ConstellationSection
                        ranking={ranking}
                        percentages={percentages}
                        mottos={constellationMottos}
                        viewArchetype={viewArchetype}
                        onViewArchetype={onUnlockArchetype}
                        unlockedArchetypes={unlockedArchetypes}
                      />
                    </ReportSection>
                  ) : null;

                // V3 promotes "Challenges in Partnership" to its own chapter 4.4,
                // after Curiosity. V1 renders it inline under Libido (3.1 in V3),
                // which would put chapter 4.4 two parts early.
                // V4 opens Part V with it instead (review 24.09), in Attachment
                // Style's slot: under the part heading, above Attachment. It keeps
                // the gate it has everywhere: the server unlocks its copy with
                // Libido's full-report tier, and V3 reads the tier and the unlock off
                // Curiosity, also full report. Attachment is an essentials chapter,
                // so V4 still reads them off Curiosity, never off the slot.
                const partnershipGate = isV4
                  ? resolvedSections.find((s) => s.id === "curiosity_level")
                  : section;
                // Report 3.0 draws the chapter as Figma 38:1672 (305:350 locked) wherever
                // the archetype on screen has it written — today Spark Seeker; everyone
                // else keeps V2's section below. Open in V4Chapter, as Typical Beliefs
                // and Accelerators & Brakes are, under the part heading and its 44px
                // (38:1516, the part opener's), behind the same gate: the server's
                // Libido, the unlock Curiosity's.
                const v4Partnership =
                  isV4 &&
                  partnership &&
                  partnershipGate &&
                  section.id === "attachment_style" &&
                  viewArchetype === contentArchetype ? (
                    <Fragment>
                      <V4Chapter
                        sectionId="challenges_in_partnership"
                        title="Challenges in Partnerships"
                        archetype={viewArchetype}
                        defaultOpen
                        bare
                        feedback={renderFeedback(
                          "challenges_in_partnership",
                          "Challenges in Partnerships"
                        )}
                      >
                        <V4Partnership
                          view={partnership}
                          archetype={viewArchetype}
                          onUnlock={() =>
                            unlockSection(partnershipGate, "challenges_in_partnership")
                          }
                        />
                      </V4Chapter>
                    </Fragment>
                  ) : null;
                const v3Partnership =
                  isV3 &&
                  !v4Partnership &&
                  partnershipGate &&
                  section.id === (isV4 ? "attachment_style" : "curiosity_level") ? (
                    <ReportSection
                      primaryArchetype={viewArchetype}
                      sectionId="challenges_in_partnership"
                      title=""
                      feedbackWidget={renderFeedback(
                        "challenges_in_partnership",
                        // V4 names the chapter in the plural, as its head does.
                        isV4 ? "Challenges in Partnerships" : "Challenges in Partnership"
                      )}
                    >
                      <PartnershipSection
                        archetype={viewArchetype}
                        // The server keys this copy to contentArchetype; V4 matches it,
                        // so an all-reports reader browsing another archetype gets the
                        // chapter. ?v3=1 keeps its primary-archetype check.
                        copy={
                          viewArchetype === (isV4 ? contentArchetype : primaryArchetype)
                            ? partnershipCopy
                            : null
                        }
                        loop={
                          viewArchetype === (isV4 ? contentArchetype : primaryArchetype)
                            ? partnershipLoop
                            : null
                        }
                        onUnlock={() => unlockSection(partnershipGate, "challenges_in_partnership")}
                        quote={fullReportQuote}
                        sectionTitle={
                          isV4 ? "Challenges in Partnerships" : "Challenges in Partnership"
                        }
                        tier={
                          isSectionIncludedInEssentials(partnershipGate.id)
                            ? "essentials"
                            : "full_report"
                        }
                      />
                    </ReportSection>
                  ) : null;

                if (
                  !dividerNode &&
                  !v3PartOneExtras &&
                  !v4Partnership &&
                  !v3Partnership &&
                  !v3Constellation
                )
                  return sectionNode;
                return (
                  <Fragment key={section.id}>
                    {dividerNode}
                    {isV4 ? (v4Partnership ?? v3Partnership) : null}
                    {v3PartOneExtras}
                    {isV4 ? null : v3Constellation}
                    {sectionNode}
                    {isV4 ? null : v3Partnership}
                    {isV4 ? v3Constellation : null}
                  </Fragment>
                );
              })}

              {/* V3 closes with the "Summary" block (Figma 10392:25297), which
                  V1 retired. It sits after the last chapter, before the closing
                  note. V4 drops it: "Take out the Summary, Sexual Stage, Importance
                  of Sexuality chapters please" (review 24.09). V4's own summary is
                  Part II's. */}
              {isV3 && !isV4 ? (
                <V3EndSummary
                  archetype={viewArchetype}
                  html={archetypeContent.core_archetype?.[viewArchetype] ?? null}
                />
              ) : null}

              {/* Report 2.0 closing note (Figma 8427:2837) — universal + free,
                  no gating, no CTA. Mounts LAST in the report content, right
                  before the footer. Same for every archetype and every plan. V4
                  drops it (sync 28.09): hardly anyone scrolls that far, and its
                  points belong in the chapters. */}
              {isV4 ? null : <ClosingSection />}

              <FooterSection />
            </div>
          </div>
        </div>
      </div>
      <ReportPricingModal
        accessPlan={accessPlan}
        archetype={primaryArchetype}
        archetypeTiers={archetypeTiers}
        open={isPricingModalOpen}
        onClose={onClosePricingModal}
        onUnlock={onBeginCheckout}
        priceShownFiredRef={priceShownFiredRef}
        quotes={pricingQuotes}
        returnFocusRef={mainContentRef}
        targetArchetype={pricingTargetArchetype}
        primaryArchetype={primaryArchetype}
        variant={pricingVariant}
        onNotReady={
          onPricingNotReady &&
          pricingVariant !== "recipient" &&
          (pricingTargetArchetype === null || pricingTargetArchetype === primaryArchetype)
            ? onPricingNotReady
            : undefined
        }
      />
      {/* The owner's even with no token, which a ?preview=1 page never has: sharing then
       * says on Send that nothing went, where the sidebar used to show a dead button. */}
      {viewMode === "owner" ? (
        <ShareReportModal
          open={isShareModalOpen}
          onClose={onCloseShareModal}
          ownerToken={ownerToken}
          returnFocusRef={mainContentRef}
        />
      ) : null}
      <InviteModal
        open={showInvite}
        onClose={() => setShowInvite(false)}
        referrerEmail={userEmail ?? ""}
        referrerName={userName ?? ""}
      />
    </main>
  );

  // V3 mode is announced via context so `ReportSection` — the one wrapper all 28
  // render branches share — can swap its chrome for the numbered-chapter
  // accordion without the variant being threaded through every call site.
  // V4 rides on V3 mode and announces itself on top of it, for the chapter nav
  // and the eyebrow numbers, whose order differs (REPORT_V4_CHAPTERS).
  if (!isV3) return experience;
  // Under V4 a chapter the reader has no access to is locked outright (review 26.09):
  // the nav badges' answer, from the same gate the sections use, and its paywall is
  // that gate's. The designed chapters keep their own gates.
  const v4ChapterLock = {
    isLocked: (id: string) =>
      veilIdentity
        ? !TOUR_FIRST_OPEN_CHAPTER_IDS.has(id)
        : !REPORT_V4_DESIGNED_CHAPTER_IDS.has(id) && navAccessById.get(id) === "locked",
    unlock: (id: string) => {
      if (veilIdentity) {
        onOpenPricingModal();
        return;
      }
      const item = REPORT_V3_NAV_PARTS.flatMap((part) => part.items).find((i) => i.id === id);
      const section = resolvedSections.find((s) => s.id === (item?.gateId ?? id));
      if (section) unlockSection(section, id);
    },
  };
  return (
    <V3ModeProvider>
      {isV4 ? (
        <V4ModeProvider>
          <V4ChapterLockProvider value={v4ChapterLock}>{experience}</V4ChapterLockProvider>
        </V4ModeProvider>
      ) : (
        experience
      )}
    </V3ModeProvider>
  );
};

const ReportPage: FC<ReportPageProps> = ({ token }) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const storedSessionId = useSyncExternalStore(subscribeNoop, getReportSessionId, () => null);
  // NODE_ENV is statically replaced at build time by Next.js/webpack — safe in client components
  /* eslint-disable no-restricted-syntax */
  const devParam =
    process.env.NODE_ENV === "development" ? (searchParams.get("dev_session") ?? null) : null;
  /* eslint-enable no-restricted-syntax */
  const sessionId = devParam ?? storedSessionId;

  // `?v3=1` renders the mobile-first V3 chrome. Opt-in while it is being built,
  // so the same token can be compared against the live report side by side.
  const v3Param = searchParams.get("v3");

  /**
   * Report 3.0 (V4), the report every reader gets since it launched (LoveIQ sync,
   * 2026-10-05: "push the new report live to production"). Asking for an older one by
   * name still opens it: `?v2=1` Report 2.0, `?v3=1` its V3 chrome, and `?v4=0` the
   * pre-2.0 report (V1) that was the default until then.
   *
   * It is a COPY OF V2, not a new report. Aligned at the sync of 2026-09-23:
   * "the new report staging version will be built by duplicating the V2 report
   * and substituting redesigned components rather than editing the base V2
   * directly." An earlier attempt built the frame from scratch against Figma
   * 1:165, and Mark's verdict on staging was that it "feels empty rather than
   * serving as an upgrade to the V2 base" — it drew placeholders where V2
   * already had a working report.
   *
   * So the flag changes nothing on its own. Every section still renders exactly
   * as V2 draws it, and a redesigned component replaces one only where it is
   * swapped in explicitly — the same thing `isV3` already does for
   * core_archetype, the_importance_of_sexuality and curiosity_level.
   */
  const v4Param = searchParams.get("v4");
  const asksForOlderReport =
    v4Param === "0" ||
    v4Param === "false" ||
    searchParams.get("v2") === "1" ||
    v3Param === "1" ||
    v3Param === "true";
  const isV4 = v4Param === "1" || v4Param === "true" || !asksForOlderReport;

  // Review 24.09: the status bar was dark on an iPhone. Safari 15-18 tints it from
  // `theme-color`, and with none it keeps the site's dark shell (#0b0613), which is
  // what paints while the report loads. V4 is white edge to edge, so it says so, on
  // every screen below, from the loading one on. React hoists the tag into <head>,
  // and Safari follows theme-color as it changes. A route-level `viewport` would
  // need `searchParams` and turn /report dynamic for every version, so it lives here.
  const v4ThemeColor = isV4 ? <meta name="theme-color" content="#ffffff" /> : null;

  // V4 takes the V3 chrome underneath it for the same reason V3 takes V2: the
  // mobile-first shell is what the redesigned components are drawn against.
  const isV3 = isV4 || v3Param === "1" || v3Param === "true";

  /**
   * Which report the reader gets. V4 above is the default; V1, the pre-2.0 report, was
   * the default from WhatsApp 2026-09-12 (Mark: "Revert back fully please") until
   * Report 3.0 shipped, and `?v4=0` still opens it. `?v2=1` reaches Report 2.0.
   *
   * `?v3=1` implies it too: V3 is not a separate experience, it is the 2.0
   * `ReportExperience` rendering V3 chrome, so selecting V1 underneath it would
   * leave the V3 flag with nothing to act on.
   *
   * This is NOT an A/B split: nothing buckets traffic, the arm is only ever
   * chosen by typing the parameter.
   */
  const showReportV2 = searchParams.get("v2") === "1" || isV3;

  // Honour the discount-email CTA deep-link: /report/[token]?offer=1&pricingSessionId=<uuid>
  const isOfferLink = searchParams.get("offer") === "1";
  const pricingSessionIdFromUrl = searchParams.get("pricingSessionId");
  // Nurture-email per-user promo code, format /^LIQ-(50|75)-[A-Za-z0-9]{8}$/.
  // Validated server-side at checkout — we only stash it raw here.
  const promoFromUrl = searchParams.get("promo");

  // Persist the URL-provided pricingSessionId into sessionStorage so every
  // downstream surface (report data, /api/price, checkout, Stripe session)
  // sees the same locked quote the email was built against. Runs once per
  // navigation; harmless if the URL param is absent.
  useEffect(() => {
    if (!pricingSessionIdFromUrl) return;
    if (!token && !sessionId) return;
    setReportPricingSessionId({
      pricingSessionId: pricingSessionIdFromUrl,
      sessionId: token ? null : sessionId,
      token,
    });
  }, [pricingSessionIdFromUrl, sessionId, token]);

  // Stash the nurture promo code so the downstream checkout-session POST can
  // forward it. Server validates ownership + expiry; an invalid code silently
  // falls through to the no-promo flow.
  useEffect(() => {
    if (!promoFromUrl) return;
    if (!token && !sessionId) return;
    setReportNurturePromo({
      promoCode: promoFromUrl,
      sessionId: token ? null : sessionId,
      token,
    });
  }, [promoFromUrl, sessionId, token]);

  // `?preview=1` renders the report from the repository's own copy, with no database behind
  // it — see app/api/report/preview/route.ts. It 404s on production, and /api/report is
  // untouched either way. Nothing can be bought in it (previewCheckout.ts).
  const isPreview = searchParams.get("preview") === "1";
  const { data, status, error, challenge, gate, retry, meetInitialGate } = useReportData({
    token,
    sessionId: token ? null : sessionId,
    pricingSessionIdOverride: pricingSessionIdFromUrl,
    // Raw slug on purpose — the server validates it against the archetypes this
    // reader has actually paid for and resolves the report copy for that one.
    archetypeSlug: searchParams.get("archetype"),
    preview: isPreview,
    previewPlan: searchParams.get("plan"),
    // `?preview=1&gate=1`: the EUR 1.99 pre-unlock gate, as a reader it stops meets it;
    // `gate=tour`: its first open since 30.10, the report under the tour, then the gate.
    previewGate:
      isPreview &&
      (searchParams.get("gate") === "tour" ? "tour" : searchParams.get("gate") === "1"),
    // `&gift=1` with `?plan=initial`: the EUR 1.99 unlock as E07's gift, for its wording.
    previewGift: isPreview && searchParams.get("gift") === "1",
    // `&reveal=1` with a gate: Mark's redesigned EUR 1.99 page (logic/gateReveal.ts).
    previewReveal: isPreview && searchParams.get("reveal") === "1",
    // `&price=` with a gate: the picker test's halves, 1 today's picker and 2 Marcus's EUR 3.99
    // one, or 0 the EUR 1.99 page (app/api/report/preview/route.ts).
    previewPrice: isPreview
      ? ((["0", "1", "2"] as const).find((half) => half === searchParams.get("price")) ?? null)
      : null,
    // Only the V4 page asks for V4's chapters: no other version draws them, and a
    // locked reader's copy of them is the real one under the blur (final review 26.09).
    v4: isV4,
  });
  // Pass both identifiers — the hook prefers whichever is present and the API
  // resolves the user server-side. Token is the durable identifier (works
  // cross-device); sessionId is the legacy in-storage one.
  // A recipient's rating is not the owner's, and a share token identifies no reader of
  // ours, so it is kept on screen and stored nowhere.
  const isSharedView = data?.viewMode === "shared";
  const { feedbacks, submitted, rateSection, submitFeedback } = useSectionFeedback(
    isSharedView ? null : sessionId,
    isSharedView ? null : token
  );
  const [isPricingModalOpen, setIsPricingModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  /**
   * The hand-off to Stripe. `null` while nothing is in flight; `redirecting`
   * while the session is being created; `disabled`/`error` if it could not be.
   * This is the only state the deleted /checkout page is missed for — a click
   * that goes nowhere for a second reads as broken.
   */
  const [checkoutHandoff, setCheckoutHandoff] = useState<{
    status: "redirecting" | "disabled" | "error";
    message: string | null;
    /** The plan is already theirs (a 409): going back reloads what they own. */
    alreadyOwned?: boolean;
  } | null>(null);
  const [pricingTargetArchetype, setPricingTargetArchetype] = useState<string | null>(null);
  const [pricingVariant, setPricingVariant] = useState<"default" | "offer" | "recipient">(
    "default"
  );
  const autoOpenedPricingRef = useRef(false);
  const autoOpenedOfferRef = useRef(false);
  const scrollTeaserFiredRef = useRef(false);
  // Survives the trigger effect's cleanup, unlike `scrollTeaserFiredRef`: the
  // plans pop-up is offered ONCE per report session. Without it, any re-run of
  // that effect (a data refetch, a view switch) re-arms the trigger, and the
  // reader is below the chapter by then — so the "already passed it" check would
  // re-offer a pop-up they had already dismissed. A reload (back from Stripe) is
  // held to the same one offer by `claimPlansOffer`.
  const plansOfferedRef = useRef(false);
  const scrollTeaserTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPricingModalOpenRef = useRef(false);
  // The pay screen's sent `price_shown` keys, held here because the pay screen is rebuilt
  // whenever the report reloads its data (every archetype switch), and this page is not.
  const priceShownFiredRef = useRef(new Set<string>());

  // Offer variant (Figma 6297-1431) is gated to the 24h+ ladder step. Before
  // step 1 every manual open shows the default pricing modal (Figma 6755-1035).
  // The discount-email deep-link (?offer=1) overrides the time gate.
  const shouldShowOfferVariant = useMemo(() => {
    if (isOfferLink) return true;
    const qs = data?.pricingQuotes;
    if (!qs) return false;
    return Object.values(qs).some((q) => q && q.discountStep >= 1);
  }, [data?.pricingQuotes, isOfferLink]);

  const viewMode: "owner" | "shared" = data?.viewMode === "shared" ? "shared" : "owner";
  const ownerFirstName = data?.ownerFirstName ?? null;
  // Prefer URL token; fall back to server-resolved owner token so session-based
  // (/report?sessionId=... or dev_session) views can also open the share modal.
  const ownerToken = viewMode === "owner" ? (token ?? data?.ownerToken ?? null) : null;

  const accessPlan = data?.accessPlan ?? null;
  // "Has this reader paid for anything?" `accessPlan` answers for their own report only, so
  // a buyer of another archetype's report reads null there and would be shown the pay
  // screen unprompted (the pop-up test, offer links, the discount ladder).
  const hasPurchased = accessPlan !== null || (data?.purchasedPlan ?? null) !== null;

  // The report token this visit is keyed on — URL token first, else the
  // server-resolved owner token — so session-based (/report?sessionId /
  // dev_session) viewers still resolve to their own report.
  const resolvedReportToken = token ?? data?.ownerToken ?? null;

  /**
   * The prices the page loaded with. Nothing moves them mid-session any more: the
   * +2 EUR urgency surcharge — the only thing that ever re-priced a live report —
   * was removed on 2026-08-31 along with its countdown.
   */
  const pricingQuotes = data?.pricingQuotes ?? null;

  /**
   * The paygate's exit pages (gate/exit; Marcus's "Paygate exit pages", 28.10), on this URL as
   * `?leave=pre` / `?leave=full` on an entry of their own (gate/exit/exitHistory.ts):
   *   - pre: in place of the EUR 1.99 gate, opened by its "Not ready to unlock yet";
   *   - full: a layer over the report for a EUR 1.99 holder, whose full-report quote carries
   *     the EUR 10 (creditKind "initial"), opened by the plan picker's "Not ready to unlock yet".
   * Anywhere else the parameter means nothing, and it is dropped once the report has answered.
   */
  const leaveParam = searchParams.get(EXIT_LEAVE_PARAM);
  const fullReportQuote = pricingQuotes?.full_report ?? null;
  const canLeaveFull = viewMode === "owner" && fullReportQuote?.creditKind === "initial";
  const preExitOpen = leaveParam === "pre" && status === "gated" && Boolean(gate);
  const fullExitOpen = leaveParam === "full" && status === "success" && canLeaveFull;
  // Read by beginCheckout: Stripe's return from the full exit page goes back to the chapter the
  // plans were opened from, as from the plans themselves.
  const fullExitOpenRef = useRef(false);
  useEffect(() => {
    fullExitOpenRef.current = fullExitOpen;
  }, [fullExitOpen]);
  useEffect(() => {
    if (!isExitStage(leaveParam)) return;
    if (status === "loading") return;
    if (leaveParam === "pre" ? preExitOpen : fullExitOpen) return;
    // A report that arrived to be toured first meets its gate at once with `?leave=pre`, and
    // the exit page opens over it then.
    if (leaveParam === "pre" && data?.initialGate) return;
    dropExitParam();
  }, [data?.initialGate, fullExitOpen, leaveParam, preExitOpen, status]);

  /**
   * Tell the server the reader reached the paywall.
   *
   * This POST used to arm the urgency window as well. What is left is the reason it
   * has to stay: it is the only SERVER-SIDE evidence that a reader got here, so the
   * Slack journey message can fill its "Paywall hit" step. The `paywall_initiated`
   * analytics event cannot do that job — it lives in the consent-gated table.
   *
   * Self-skipping after the first call, so reopening the pop-up is free.
   */
  const paywallReachedRef = useRef(false);
  const notifyPaywallReached = useCallback(() => {
    if (paywallReachedRef.current) return;
    // Before the EUR 1.99 gate nothing is sold, and the gate is its own paywall.
    if (data?.initialGate) return;
    // A recipient reaching a lock is not the owner reaching the paywall (and the route
    // takes only the owner's token).
    if (isSharedView) return;
    if (!resolvedReportToken && !sessionId) return;
    paywallReachedRef.current = true;
    void fetch("/api/price", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() ?? "" },
      body: JSON.stringify(
        resolvedReportToken ? { token: resolvedReportToken } : { reportSessionId: sessionId }
      ),
    }).catch(() => {
      // Best-effort: a missed ping costs one funnel step, never the reader's session.
    });
  }, [data?.initialGate, isSharedView, resolvedReportToken, sessionId]);

  const apiUnlocked = data?.unlockedArchetypes;
  const primaryArchetypeFromData = data?.primaryArchetype;
  const unlockedArchetypes = useMemo(() => {
    const set = new Set<string>();
    if (apiUnlocked) {
      for (const name of apiUnlocked) set.add(name);
    }
    if (primaryArchetypeFromData) set.add(primaryArchetypeFromData);
    return set;
  }, [apiUnlocked, primaryArchetypeFromData]);

  const archetypeSlugParam = searchParams.get("archetype");
  const requestedArchetype = fromArchetypeSlug(archetypeSlugParam);
  const viewArchetype =
    requestedArchetype && unlockedArchetypes.has(requestedArchetype)
      ? requestedArchetype
      : (primaryArchetypeFromData ?? "");

  // The report on screen, which these events describe: its archetype, and the plan behind
  // it. `accessPlan` covers the reader's own report (and all_reports every report); another
  // archetype's report they bought is covered by its own tier. Read as `accessPlan` and
  // their own archetype, its buyer was counted "locked" on their own report while reading it.
  const viewedReportPlan =
    viewArchetype === primaryArchetypeFromData || accessPlan === "all_reports"
      ? accessPlan
      : (data?.archetypeTiers?.[viewArchetype] ?? null);

  const reportViewedFiredRef = useRef(false);
  useEffect(() => {
    if (reportViewedFiredRef.current) return;
    if (!data) return;
    // Toured before the EUR 1.99 gate: not a report open (the gate stands for one, as
    // initial_gate_seen_at does), but the tour's events still need the submission.
    if (data.initialGate) {
      setReportSubmissionContext(data.submissionId ?? null);
      return;
    }
    reportViewedFiredRef.current = true;
    // Persisted events need a submission to count against. A recipient's visit is not the
    // owner's, so it publishes none and theirs stay out of the owner's numbers.
    setReportSubmissionContext(data.viewMode === "shared" ? null : (data.submissionId ?? null));
    trackReportViewed(
      viewedReportPlan ?? "locked",
      viewArchetype || null,
      isV4 ? REPORT_LAYOUT_V4_SLIM : null
    );
  }, [data, viewedReportPlan, viewArchetype, isV4]);

  // Came back through one of our emails' links: once a page load, for the owner only, the
  // EUR 1.99 gate's reader too (they came back as much as a reader of the report did).
  const emailReturnFiredRef = useRef(false);
  useEffect(() => {
    if (emailReturnFiredRef.current || isPreview) return;
    const submissionId =
      gate?.submissionId ?? (data?.viewMode === "shared" ? null : (data?.submissionId ?? null));
    if (!submissionId) return;
    emailReturnFiredRef.current = true;
    const arrival = emailReturnOf(searchParams);
    if (!arrival) return;
    setReportSubmissionContext(submissionId);
    trackEmailReturn(arrival);
  }, [data, gate, isPreview, searchParams]);

  useReportEngagementTimers({
    reportType: data && !data.initialGate ? (viewedReportPlan ?? "locked") : null,
    archetype: viewArchetype || null,
  });

  const isProbe = useSyncExternalStore(subscribeNoop, readProbeCookie, () => false);

  /**
   * The guided tour (features/report/logic/guidedTour.ts), on each V4 report's first open
   * on this browser and from the chapter menu. Its owner's or a preview's, never a shared
   * view's; never a probe's (the persona walks carry the cookie); never on a return from
   * checkout: the plans' (`?anchor=`) restores the reader's place, and the EUR 1.99 gate's
   * (`?unlocked=initial`) comes after the tour, which ran before the gate (tour first, 30.10).
   * Left to the browser's record, a buyer back in a browser that never ran it got all five
   * stops right after paying (walks A and B on production, 05.12).
   */
  // Read once: the page drops both from the address as soon as it has used them.
  const [arrivedFromCheckout] = useState(
    () => searchParams.get("anchor") !== null || searchParams.get("unlocked") === "initial"
  );
  // A newsletter email's chapter link (`?chapter=`, features/newsletter): the reader came for
  // that chapter, so the tour does not start over it, as on a return from checkout.
  const [arrivedForChapter] = useState(() => searchParams.get("chapter") !== null);
  // I1's "Open it for €0" (`?free=1`, logic/choosePrice.ts): the reader came to open the Core
  // Archetype for EUR 0, so no tour starts over the report before the gate either, and the gate
  // opens with its "Are you sure?" sheet up.
  const [arrivedForZeroSheet] = useState(() => searchParams.get(ZERO_SHEET_PARAM) === "1");
  const tour = useGuidedTour({
    enabled:
      isV4 &&
      status === "success" &&
      viewMode === "owner" &&
      Boolean(data) &&
      (viewArchetype || data?.primaryArchetype) ===
        (data?.contentArchetype ?? data?.primaryArchetype),
    autoStart: !isProbe && !arrivedFromCheckout && !arrivedForChapter && !arrivedForZeroSheet,
    blocked: isPricingModalOpen || isShareModalOpen || checkoutHandoff !== null || fullExitOpen,
    submissionId: data?.submissionId ?? null,
  });

  /**
   * Tour first, then the EUR 1.99 gate (sync 30.10; Marcus's card "Lets first do the tour >
   * Then open the pre paygate"). A gated report's first open arrives as the report under the
   * tour with who the reader is left out (server/tourFirstReport.ts) and the gate's payload
   * beside it (`data.initialGate`). The gate takes the report's place as soon as the tour is
   * over, or at once where it will not run here: not the V4 page, `?leave=pre` (the exit page
   * opens over the gate), a probe, a return with `?anchor`, a tour seen before. Waiting for it
   * has limits: a reader who scrolls before it starts, or ~12 s without a start (the cookie
   * question can hold it), meets the gate too. Until then nothing is sold: every way to the
   * plans leads to the gate instead.
   */
  const tourFirst = status === "success" && Boolean(data?.initialGate);
  // The gate opens at its own top, wherever the tour's last stop left the page.
  const meetGate = useCallback(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    meetInitialGate();
  }, [meetInitialGate]);
  useEffect(() => {
    if (!tourFirst) return;
    if (!isV4 || leaveParam === "pre" || tour.over) meetGate();
  }, [isV4, leaveParam, meetGate, tour.over, tourFirst]);
  // Safari puts back the scroll a history entry was left at once a Back lands on it. A reader
  // who pressed Back during the tour met the gate 2,446px down on an iPhone (the rearmed catch
  // had saved that stop's place), and the gate's own Back catch (gate/useGateBack.ts) would
  // throw a reader far down the gate to its top. So from the tour-first report through the gate
  // and its exit page, history restores no scroll, with no restore in between (Eman, 04.11);
  // the exit page puts the gate back where it was itself (PreUnlockExit). "auto", the browser's
  // own, is what it goes back to once neither is up: a remount (React's development double
  // mount, a refetch) would otherwise read the "manual" set here as the mode to restore, and a
  // pending restore from the run before is dropped so it can't land mid-tour.
  const holdHistoryScroll = tourFirst || (status === "gated" && Boolean(gate));
  useEffect(() => {
    if (!holdHistoryScroll) return;
    window.clearTimeout(tourFirstScrollRestore);
    window.history.scrollRestoration = "manual";
    return () => {
      tourFirstScrollRestore = window.setTimeout(() => {
        window.history.scrollRestoration = "auto";
      }, 0);
    };
  }, [holdHistoryScroll]);
  // I1's `?free=1` leaves the address once the page has used it: the gate is on screen (it opens
  // its sheet from `openZeroSheet` as it opens), or the report is open and there is nothing to
  // open. A layout effect ahead of the gate's Back catch below, whose entry copies the address:
  // no history entry keeps it, so no reload, Back or Forward opens the sheet again.
  const zeroSheetParam = searchParams.get(ZERO_SHEET_PARAM);
  useLayoutEffect(() => {
    if (zeroSheetParam === null) return;
    const used =
      (status === "gated" && Boolean(gate)) || (status === "success" && !data?.initialGate);
    if (!used) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(ZERO_SHEET_PARAM)) return;
    url.searchParams.delete(ZERO_SHEET_PARAM);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }, [zeroSheetParam, status, gate, data]);
  // The browser's and the phone's own Back on the EUR 1.99 page opens its exit page, as "Not
  // ready to unlock yet" does; never off the report (gate/useGateBack.ts).
  useGateBack(status === "gated" && Boolean(gate) && !preExitOpen);
  useEffect(() => {
    if (!tourFirst || tour.running || tour.over) return;
    const onScroll = () => {
      if (window.scrollY > TOUR_FIRST_SCROLL_PX) meetGate();
    };
    // The wait counts only while the page can be seen. The tour waits for a hidden tab, so a
    // report opened in a background tab met the gate unseen after 12 s, stamped as seen (E07's
    // clock, AP's "Saw the €1.99 page"), and never got its tour.
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer =
        document.visibilityState === "hidden" ? 0 : window.setTimeout(meetGate, TOUR_FIRST_WAIT_MS);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", arm);
      window.removeEventListener("scroll", onScroll);
    };
  }, [meetGate, tour.over, tour.running, tourFirst]);
  useEffect(() => {
    if (!tourFirst || !isPricingModalOpen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- nothing is sold before the gate: the gate is the way to unlock
    setIsPricingModalOpen(false);
    meetGate();
  }, [isPricingModalOpen, meetGate, tourFirst]);

  useLayoutEffect(() => {
    if (!fullExitOpen) return;
    // The reader has just said "not ready": for the rest of this visit no pop-up, ladder or
    // offer link opens the plans by itself (a reload of ?leave=full included).
    autoOpenedPricingRef.current = true;
    autoOpenedOfferRef.current = true;
    plansOfferedRef.current = true;
    if (scrollTeaserTimerRef.current) {
      clearTimeout(scrollTeaserTimerRef.current);
      scrollTeaserTimerRef.current = null;
    }
  }, [fullExitOpen]);

  useEffect(() => {
    if (autoOpenedPricingRef.current) return;
    if (!data) return;
    if (viewMode === "shared") return;
    if (hasPurchased) return;
    // Only auto-open when the discount ladder has progressed (24h+ since
    // survey). At step 0 (just finished the report) the modal stays closed —
    // user opens it explicitly via locked-section CTAs or archetype tiles.
    const quotes = data.pricingQuotes;
    const hasLadderDiscount =
      !!quotes && Object.values(quotes).some((quote) => quote && quote.discountStep >= 1);
    if (!hasLadderDiscount) return;
    autoOpenedPricingRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPricingVariant("offer");
    setIsPricingModalOpen(true);
  }, [accessPlan, data, hasPurchased, viewMode]);

  useEffect(() => {
    if (!isOfferLink) return;
    if (autoOpenedOfferRef.current) return;
    if (!data) return;
    // Before the EUR 1.99 gate an offer link opens nothing: the gate comes first.
    if (data.initialGate) return;
    // One-shot: once data has resolved for this offer-link visit, consume the
    // ref so a later cohort/access flip can't double-open the modal.
    autoOpenedOfferRef.current = true;
    // Paid customers and shared (recipient) views must NOT get the offer modal
    // auto-opened. A paying customer who clicks an old nurture link from their
    // inbox lands on their report, not a checkout prompt; tier upgrades happen
    // on demand via locked-section CTAs.
    if (
      !shouldAutoOpenOfferModal({
        isOfferLink,
        accessPlan: hasPurchased ? (accessPlan ?? data?.purchasedPlan ?? null) : null,
        viewMode,
      })
    ) {
      return;
    }
    // Intent signal — user clicked an email-deep-link to land here. Counts
    // as user-initiated paywall surface (clicked the link in an email).
    trackPaywallInitiated({ source: "offer_link", archetype: null });
    // Discount email deep-link — open the pricing modal in offer variant.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPricingTargetArchetype(null);
    setPricingVariant("offer");
    setIsPricingModalOpen(true);
  }, [data, isOfferLink, viewMode, accessPlan, hasPurchased]);

  useEffect(() => {
    isPricingModalOpenRef.current = isPricingModalOpen;
  }, [isPricingModalOpen]);

  /**
   * Where the reader was when they started a checkout, so Stripe's return puts them
   * back there (unlockAnchor.ts, Figma 1382:2010). The last tap is remembered for a
   * moment because the paywall is opened by callbacks that never see the event; a
   * pop-up that opened on its own finds no recent tap and records the reading line.
   */
  const lastTapRef = useRef<{ at: number; el: Element | null }>({ at: 0, el: null });
  useEffect(() => {
    const onTap = (event: Event) => {
      lastTapRef.current = {
        at: Date.now(),
        el: event.target instanceof Element ? event.target : null,
      };
    };
    document.addEventListener("click", onTap, true);
    return () => document.removeEventListener("click", onTap, true);
  }, []);
  const unlockAnchorRef = useRef<UnlockAnchor | null>(null);
  useEffect(() => {
    if (!isPricingModalOpen) return;
    unlockAnchorRef.current = captureUnlockAnchor(recentTapTarget(lastTapRef.current));
  }, [isPricingModalOpen]);

  // Back from Stripe with `?anchor=`: once the report has rendered, return the reader
  // to that spot and drop the parameter, so a reload or a copied link does not jump.
  const anchorFromUrl = searchParams.get("anchor");
  const anchorRestoredRef = useRef(false);
  useEffect(() => {
    if (anchorRestoredRef.current || !anchorFromUrl || status !== "success") return;
    anchorRestoredRef.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("anchor");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
    const anchor = parseUnlockAnchor(anchorFromUrl);
    if (anchor) restoreUnlockAnchor(anchor);
  }, [anchorFromUrl, status]);

  // From a newsletter email's chapter link: once the V4 report is on screen (not the EUR 1.99
  // gate, no tour running), open that chapter and jump to it, then drop the parameter so a
  // reload or a copied link does not jump. A section id the page does not have does nothing.
  const chapterFromUrl = searchParams.get("chapter");
  const chapterOpenedRef = useRef(false);
  useEffect(() => {
    if (chapterOpenedRef.current || !chapterFromUrl) return;
    // Behind the EUR 1.99 gate (its own page, or the report under the tour before it): the
    // chapter waits for the reader's return from unlocking it.
    if (status === "gated" || (status === "success" && data?.initialGate)) {
      rememberChapterAfterGate(window.location.pathname, chapterFromUrl);
    }
    if (status !== "success" || !isV4 || data?.initialGate || tour.running) return;
    chapterOpenedRef.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("chapter");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
    if (/^[a-z0-9_]{1,100}$/.test(chapterFromUrl)) {
      goToV4Chapter(chapterFromUrl);
      holdV4Chapter(chapterFromUrl);
    }
  }, [chapterFromUrl, status, isV4, data, tour.running]);

  // Back from the EUR 1.99 checkout with `?unlocked=initial`: the reader's first look at the
  // report, so it opens at its top rather than where the browser left off, with no guided tour
  // (it came before the gate; `arrivedFromCheckout`), or at the chapter a newsletter email
  // linked to when that link met the gate (chapterAfterGate.ts). The parameter goes once read.
  const unlockedFromUrl = searchParams.get("unlocked");
  const unlockedHandledRef = useRef(false);
  useEffect(() => {
    if (unlockedHandledRef.current || unlockedFromUrl !== "initial" || status !== "success") {
      return;
    }
    unlockedHandledRef.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("unlocked");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
    const chapter = isV4 ? takeChapterAfterGate(url.pathname) : null;
    if (chapter) {
      goToV4Chapter(chapter);
      holdV4Chapter(chapter);
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [status, unlockedFromUrl, isV4]);

  useEffect(() => {
    if (!data) return;
    if (hasPurchased) return;
    if (viewMode === "shared") return;
    // Before the EUR 1.99 gate there are no plans to offer: the gate follows the tour.
    if (data.initialGate) return;
    const submissionId = data.submissionId;

    // Open the plans pop-up once the reader REACHES "Attachment Style" (MO,
    // 2026-08-21). The trigger has moved three times: the first scroll event of any
    // size (which interrupted people a second into the report), then "Your snapshot",
    // then "Typical Beliefs". Attachment is one chapter further down on purpose — the
    // reader passes the two half-shown chapters (Beliefs and Accelerators & Brakes)
    // first, so by the time the offer arrives they have seen twice what is behind it.
    //
    // The 1.6s beat after arrival is deliberate: landing the pop-up on the same
    // frame the chapter appears reads as an ambush. The reader gets to see the
    // chapter they arrived at first, and the modal itself then fades in slowly
    // (see the `.is-visible` entrance transitions in globals.css).
    function openPlans() {
      if (scrollTeaserFiredRef.current || plansOfferedRef.current) return;
      scrollTeaserFiredRef.current = true;
      plansOfferedRef.current = true;
      // Report the paywall on ARRIVAL, not after the 1.6s settle beat — the reader
      // has reached it whether or not they wait for the pop-up to fade in.
      notifyPaywallReached();
      // No pop-up on a V4 desktop (Mark, desktop review 01.10: "Take out the Paywall Pop
      // up that currently triggers at Challenges in Partnerships"; Fatih: desktop only,
      // from 700px). Nothing opens, so nothing is exposed: the 50/50 runs on phones.
      if (
        isV4 &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(min-width: 700px)").matches
      ) {
        return;
      }
      // Once per submission per tab session. Every phone reader gets it: the 50/50 test
      // against no pop-up (report_popup_2026_10) ended on 7 Dec 2026 with the pop-up kept.
      if (!claimPlansOffer(submissionId)) return;
      scrollTeaserTimerRef.current = setTimeout(() => {
        if (!isPricingModalOpenRef.current) {
          // Pricing 2.0: the scroll pop-up shows the NEW 3-tier plans modal
          // (ReportPricingModal), not the old single-price teaser — the same
          // modal the locked-section "Unlock" CTAs open, so scroll and click
          // are consistent.
          setPricingTargetArchetype(null);
          setPricingVariant(shouldShowOfferVariant ? "offer" : "default");
          setIsPricingModalOpen(true);
        }
      }, 1600);
    }

    // Primary target is Attachment Style — the chapter after the two teased ones.
    // Beliefs is the first backstop (the chapter this trigger used to sit on) and the
    // snapshot the second, so a layout change that drops a chapter moves the pop-up
    // earlier rather than losing it. V4 opens that part with Challenges in Partnership,
    // one chapter above Attachment (review 24.09), so there it waits for that.
    const trigger =
      (isV4 ? document.getElementById("challenges_in_partnership") : null) ??
      document.getElementById("attachment_style") ??
      document.getElementById("typical_beliefs") ??
      document.getElementById("snapshot") ??
      // V4 has no Snapshot (30.09): the Summary it followed holds its place.
      document.getElementById("summary") ??
      document.getElementById("means_for_you");

    // COUNT THE PAYWALL FROM THE FIRST OFFER THE READER ACTUALLY SEES.
    //
    // The pop-up waits for Attachment Style, but two half-shown locked chapters come
    // before it, so a reader meets the paywall earlier than the pop-up fires. Whichever
    // arrives first reports it; `notifyPaywallReached` is idempotent, so the pop-up
    // reporting it again later is a no-op.
    // V4's in-flow paywall card (.rv4-premium) counts too — whichever offer comes
    // first in the page. Not Part II's Summary gate (logic/paywallSelector.ts).
    const firstOfferCard = document.querySelector(FIRST_PAYWALL_SELECTOR);
    let cardObserver: IntersectionObserver | null = null;
    if (firstOfferCard) {
      cardObserver = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          if (isGuidedTourActive()) return;
          cardObserver?.disconnect();
          cardObserver = null;
          notifyPaywallReached();
        },
        { threshold: 0, rootMargin: "0px 0px -25% 0px" }
      );
      cardObserver.observe(firstOfferCard);
    }

    // Neither section present (an archetype without them, or a future layout
    // change) must not mean the offer never appears — fall back to the old
    // first-scroll trigger so the pop-up is never silently lost.
    if (!trigger) {
      const handleFirstScroll = () => {
        window.removeEventListener("scroll", handleFirstScroll);
        openPlans();
      };
      window.addEventListener("scroll", handleFirstScroll, { passive: true });
      return () => {
        cardObserver?.disconnect();
        window.removeEventListener("scroll", handleFirstScroll);
        if (scrollTeaserTimerRef.current) {
          clearTimeout(scrollTeaserTimerRef.current);
          scrollTeaserTimerRef.current = null;
        }
        scrollTeaserFiredRef.current = false;
      };
    }

    // `threshold: 0` with a -25% bottom inset rather than a ratio: a chapter can
    // be taller than the viewport (Beliefs is, on a phone), so it may never reach
    // any high ratio — a threshold that means "arrived" on desktop would then
    // never fire on mobile. The inset instead waits until the section's top has
    // risen past three quarters of the viewport, which reads as "arrived" at
    // every width.
    // While the guided tour scrolls the page, nothing here fires and nothing is let go of:
    // its trip down the page is not the reader arriving, and the pop-up fires once.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (isGuidedTourActive()) return;
        stop();
        openPlans();
      },
      { threshold: 0, rootMargin: "0px 0px -25% 0px" }
    );
    observer.observe(trigger);

    // Jumping from the sidebar / mobile chapter nav / a #hash link straight to a
    // chapter BELOW this one never makes it intersect, so the observer alone
    // would never fire and the reader would never see the offer. Passing the
    // chapter counts as reaching it, measured on the same three-quarter line the
    // observer's inset uses.
    const hasReachedTrigger = () => trigger.getBoundingClientRect().top < window.innerHeight * 0.75;

    // Landing BELOW the chapter — a deep link, or the browser restoring a scroll
    // position on reload — means it was passed before any of this existed. Checked
    // once here so such a reader still gets the offer. It cannot misfire at the top
    // of the report: everything above this chapter is far taller than three quarters
    // of a viewport.
    if (!isGuidedTourActive() && hasReachedTrigger()) {
      openPlans();
    }

    // rAF-throttled; both paths funnel through the same one-shot `openPlans`.
    let rafId: number | null = null;
    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (isGuidedTourActive() || !hasReachedTrigger()) return;
        stop();
        openPlans();
      });
    };
    window.addEventListener("scroll", handleScroll, { passive: true });

    function stop() {
      observer.disconnect();
      // The card observer reports the paywall independently of the pop-up, but it
      // must not outlive the effect either.
      cardObserver?.disconnect();
      cardObserver = null;
      window.removeEventListener("scroll", handleScroll);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    return () => {
      stop();
      if (scrollTeaserTimerRef.current) {
        clearTimeout(scrollTeaserTimerRef.current);
        scrollTeaserTimerRef.current = null;
      }
      scrollTeaserFiredRef.current = false;
    };
  }, [
    accessPlan,
    hasPurchased,
    notifyPaywallReached,
    data,
    viewMode,
    shouldShowOfferVariant,
    isV4,
  ]);

  // Every other route to the paywall reports it too: an ?offer=1 email deep-link,
  // the 24h ladder auto-open, and every manual "Unlock" CTA. Whichever comes first
  // sends the ping; the rest are no-ops.
  useEffect(() => {
    if (!isPricingModalOpen) return;
    notifyPaywallReached();
  }, [isPricingModalOpen, notifyPaywallReached]);

  const returnToPrimaryHref = useMemo(() => {
    const params = new URLSearchParams();
    if (devParam) params.set("dev_session", devParam);
    // `?v2=1` has to survive archetype navigation, or anyone comparing the two
    // reports silently falls back to V1 on the first tile they click.
    if (showReportV2) params.set("v2", "1");
    if (isV4) params.set("v4", "1");
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [devParam, isV4, pathname, showReportV2]);

  const handleUnlockArchetype = useCallback(
    (name: string) => {
      if (!isArchetypeName(name)) return;

      const navigateTo = (archetypeName: string) => {
        if (archetypeName === primaryArchetypeFromData) {
          router.push(returnToPrimaryHref);
          return;
        }
        const slug = toArchetypeSlug(archetypeName);
        if (!slug) return;
        const params = new URLSearchParams();
        params.set("archetype", slug);
        if (devParam) params.set("dev_session", devParam);
        if (showReportV2) params.set("v2", "1");
        if (isV4) params.set("v4", "1");
        router.push(`${pathname}?${params.toString()}`);
      };

      if (unlockedArchetypes.has(name)) {
        navigateTo(name);
        return;
      }

      // Someone else's report: nothing here is theirs to buy (see the recipient variant).
      if (viewMode === "shared") {
        setPricingTargetArchetype(null);
        setPricingVariant("recipient");
        setIsPricingModalOpen(true);
        return;
      }
      // Intent signal — user clicked "Unlock" on an archetype probability tile.
      trackPaywallInitiated({ source: "archetype_unlock", archetype: name });
      setPricingTargetArchetype(name === primaryArchetypeFromData ? null : name);
      setPricingVariant(shouldShowOfferVariant ? "offer" : "default");
      setIsPricingModalOpen(true);
    },
    [
      devParam,
      isV4,
      pathname,
      primaryArchetypeFromData,
      returnToPrimaryHref,
      router,
      shouldShowOfferVariant,
      showReportV2,
      unlockedArchetypes,
      viewMode,
    ]
  );

  /**
   * The single door to Stripe. Every checkout surface — the pricing modal and V1's
   * "Unlock the full report" under the archetype list — ends here, and this is the
   * only thing that pushes to /checkout, so it is the only honest place to count a
   * checkout start. The sticky unlock bar is not one of them: it opens the pricing
   * modal (Marcus, 09.10: the plans first, then the payment page).
   *
   * `begin_checkout` used to be fired by each of those three components instead, each
   * guarded on `if (quote)` while the navigation ran unconditionally. So a click on a
   * plan whose quote was missing from the client-side map went to Stripe silently.
   * That is what collapsed the metric when pricing 2.0 split one plan into three on
   * 2026-08-03: GA4 137 -> 22 and analytics_event ~78 -> 10 in a week where
   * price_shown DOUBLED and payments held steady. Counted here, no surface can
   * forget it and no missing quote can suppress it — the price is looked up, and its
   * absence costs the value, not the event.
   */
  const beginCheckout = (plan: ReportPurchasePlanId, archetype?: string | null) => {
    // A recipient cannot buy the report they were sent: every way to Stripe ends here, so
    // this is the one place that is sure to catch them.
    if (viewMode === "shared") {
      setPricingTargetArchetype(null);
      setPricingVariant("recipient");
      setIsPricingModalOpen(true);
      return;
    }
    const quote = pricingQuotes?.[plan];
    trackBeginCheckout(plan, quote ? quote.chargedPriceCents / 100 : null, quote?.currency ?? null);
    // A preview has no report to buy for: the plan's own preview opens instead, as its
    // buyer would come back to it (previewCheckout.ts), and nothing reaches Stripe. Counted
    // above all the same, as every press of this door is; previews never run on production.
    if (isPreview) {
      setCheckoutHandoff({ status: "redirecting", message: null });
      window.location.assign(previewPaidHref(plan));
      return;
    }
    // Essentials + Full Report are per-archetype; All Reports is a global
    // unlock so it stays archetype-less.
    const archetypeForCheckout = plan === "all_reports" ? null : (archetype ?? null);
    // Straight to Stripe. There used to be a /checkout page in between that
    // repeated this price and then auto-forwarded anyway; it is gone, so the
    // pending state it used to show has to live here instead.
    setCheckoutHandoff({ status: "redirecting", message: null });
    // Bought for a different archetype than the one on screen (its row in "Other
    // Archetypes"): the return opens THAT report, where a spot in this one means
    // nothing. Returning there put the buyer back on the same list, unchanged, so the
    // purchase looked like it had not worked (production, 2026-10-06). Its top instead.
    const opensAnotherReport =
      Boolean(archetypeForCheckout) && archetypeForCheckout !== viewArchetype;
    // From the pay screen, or the full report's exit page it led to, the spot the pay screen
    // was opened from; from a button that buys straight away (V1's archetype list), here.
    const anchor = opensAnotherReport
      ? null
      : serializeUnlockAnchor(
          isPricingModalOpenRef.current || fullExitOpenRef.current
            ? unlockAnchorRef.current
            : captureUnlockAnchor(recentTapTarget(lastTapRef.current))
        );
    void startReportCheckout({
      anchor,
      archetype: archetypeForCheckout,
      viewArchetype,
      plan,
      quote: quote ?? null,
      reportSessionId: token ? null : sessionId,
      token,
    }).then((failure) => {
      // Resolves ONLY on failure — on success the browser is already leaving.
      if (failure) setCheckoutHandoff(failure);
    });
  };

  /**
   * Footer CTA on the V1 "Other Archetypes" breakdown. For a reader who already
   * owns full_report on their PRIMARY archetype, "the full report" is theirs —
   * the only thing still locked here is the OTHER archetypes, which all_reports
   * unlocks. So route full_report owners to all_reports; everyone else buys
   * full_report. all_reports is a global unlock, so it carries no archetype.
   */
  const handlePurchaseFullReport = () => {
    if (viewMode === "shared") {
      beginCheckout("full_report", null);
      return;
    }
    const plan: ReportPurchasePlanId = accessPlan === "full_report" ? "all_reports" : "full_report";
    const archetype = plan === "all_reports" ? null : primaryArchetype;
    trackPaywallInitiated({
      source: "archetype_breakdown_footer",
      archetype,
      plan_needed: plan,
    });
    beginCheckout(plan, archetype);
  };

  const closePricingModal = useCallback(() => {
    /**
     * Cancel the scroll teaser as well, or dismissing the modal does not stick.
     *
     * The teaser schedules a 1.6s timer and, when it fires, opens the modal if
     * one is not already open. A reader who arrives with a ladder discount has
     * the modal auto-opened on mount, scrolling then reaches the paywall and
     * arms that timer underneath it, and closing the modal inside the window
     * leaves the timer to throw it straight back — the reader dismisses it and
     * it reappears a second and a half later.
     *
     * 05725c7f removed the forced paywall precisely so the modal is always
     * dismissible; a pending timer quietly restored it for one case. Found via
     * an intermittently failing test, which had been treated as a flake: it
     * only failed when the run was slow enough for the timer to land inside the
     * assertion, so the test was right and the diagnosis was wrong.
     */
    if (scrollTeaserTimerRef.current) {
      clearTimeout(scrollTeaserTimerRef.current);
      scrollTeaserTimerRef.current = null;
    }
    setIsPricingModalOpen(false);
    setPricingTargetArchetype(null);
    setPricingVariant("default");
  }, []);

  /**
   * The plan picker's "Not ready to unlock yet", a EUR 1.99 holder's: the picker closes, and
   * the full report's exit page opens on its own entry once the picker's has come off the
   * stack (as a chapter link waits), so no dead entry is left behind it.
   */
  const openFullExit = useCallback(() => {
    closePricingModal();
    afterOverlayEntryGone(() => openExit("full"));
  }, [closePricingModal]);

  // Paid or not, every reader shares with up to two people (planAccess.ts).
  const openShareModal = useCallback(() => setIsShareModalOpen(true), []);
  const closeShareModal = useCallback(() => setIsShareModalOpen(false), []);
  // Back closes whichever of these is open instead of leaving the report — see
  // useCloseOnBack for the readers it was losing.
  useCloseOnBack(isPricingModalOpen, closePricingModal);
  useCloseOnBack(isShareModalOpen, closeShareModal);
  const openPricingModal = useCallback(
    (archetype?: string | null) => {
      // Scope the modal to the archetype the user is currently upgrading. If
      // a caller doesn't pass one, fall back to whichever archetype is being
      // viewed (locked-section CTAs in /report?archetype=Y must upgrade Y,
      // not primary). null = primary archetype.
      const scope = archetype ?? null;
      setPricingTargetArchetype(scope && scope !== primaryArchetypeFromData ? scope : null);
      setPricingVariant(
        viewMode === "shared" ? "recipient" : shouldShowOfferVariant ? "offer" : "default"
      );
      setIsPricingModalOpen(true);
    },
    [primaryArchetypeFromData, shouldShowOfferVariant, viewMode]
  );

  if (status === "loading") {
    return (
      <main className="report-status-screen">
        {v4ThemeColor}
        <div className="report-status-card report-card">
          <div className="report-status-card__spinner" />
          <p className="report-status-card__label">Loading your report...</p>
        </div>
      </main>
    );
  }

  if (status === "needs_verification" && token) {
    return (
      <>
        {v4ThemeColor}
        <ShareVerifyGate
          shareToken={token}
          ownerFirstName={challenge?.ownerFirstName ?? null}
          recipientEmailHint={challenge?.recipientEmailHint ?? null}
          onVerified={() => retry()}
        />
      </>
    );
  }

  // The EUR 1.99 pre-unlock gate: the API sent no report, only what the gate shows.
  if (status === "gated" && gate) {
    // Its exit page in its place, the gate kept underneath: it keeps the submission bound for
    // the events, and Back finds it as it was, its hero not replayed or its view counted twice.
    return (
      <>
        {v4ThemeColor}
        <div hidden={preExitOpen}>
          <InitialUnlockGate
            gate={gate}
            reportToken={token ?? null}
            reportSessionId={token ? null : sessionId}
            preview={isPreview}
            openZeroSheet={zeroSheetParam === "1"}
          />
        </div>
        {preExitOpen ? (
          <PreUnlockExit
            gate={gate}
            reportToken={token ?? null}
            reportSessionId={token ? null : sessionId}
            preview={isPreview}
            onBack={closeExit}
          />
        ) : null}
      </>
    );
  }

  if (status === "missing") {
    return (
      <main className="report-status-screen">
        {v4ThemeColor}
        <div className="report-status-card report-card">
          <p className="report-overline">LoveIQ report</p>
          {/* Was "Complete the survey again to generate a fresh report". Opening
              the report on a second phone is the common way to land here, and
              telling someone who already answered 56 questions to redo them is
              both wrong and the "start the survey from scratch" complaint Mark
              reported on 2026-08-30. The completion email carries their link. */}
          <h1 className="report-status-card__title">Can&apos;t find your report</h1>
          <p className="report-status-card__copy">
            We emailed your report link when you finished. Open that email to get back in.
          </p>
          <a href="/survey" className="report-button mt-3 inline-flex">
            Haven&apos;t taken the test yet?
          </a>
        </div>
      </main>
    );
  }

  if (status === "error" || !data) {
    const notFound = error?.statusCode === 404 || error?.statusCode === 400;
    // A shared link (rpts_) that is gone was withdrawn by its owner. The usual copy
    // ("We emailed your report link when you finished") is about someone else's survey.
    const statusState =
      notFound && token?.startsWith("rpts_")
        ? {
            ...getErrorState(error),
            title: "This shared report isn't available",
            copy: "The person who shared it may have withdrawn the link. Ask them to send it again.",
          }
        : getErrorState(error);
    // "Reload report" must reload THIS report. Bare /report only works in the browser
    // that took the survey, so from an emailed link it could only say "Can't find
    // your report".
    const actionHref =
      token && statusState.actionHref === "/report" ? `/report/${token}` : statusState.actionHref;

    return (
      <main className="report-status-screen">
        {v4ThemeColor}
        <div className="report-status-card report-card">
          <p className="report-overline">LoveIQ report</p>
          <h1 className="report-status-card__title">{statusState.title}</h1>
          <p className="report-status-card__copy">{statusState.copy}</p>
          <a href={actionHref} className="report-button mt-3 inline-flex">
            {statusState.actionLabel}
          </a>
        </div>
      </main>
    );
  }

  const { diagnostics, percentages, primaryArchetype, snapshotAnswers } = data;
  const effectiveViewArchetype = viewArchetype || primaryArchetype;
  const theme = getReportTheme(effectiveViewArchetype);
  const ranking = Object.entries(percentages)
    .sort(([, left], [, right]) => right - left)
    .map(([name]) => name);
  const matchScore = percentages[effectiveViewArchetype] ?? percentages[primaryArchetype] ?? 0;
  const reportDate = new Date(data.reportDate).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const snapshot = getSnapshotContent(diagnostics, snapshotAnswers ?? null);

  const placeholderValues = {
    archetype: effectiveViewArchetype,
    matchScore,
    motto: theme.motto,
    reportDate,
    snapshot,
    userName: data.userName ?? "Friend",
  };
  // The redesigned report starts at the Part I divider — pre-2.0 intros and
  // sections the redesign folded into combined ones are filtered out here, at
  // the single point every consumer (render, nav, scroll-spy) reads from.
  const allSections = resolveReportSections(reportSections, effectiveViewArchetype);
  // V1 renders every chapter in `data/report-general.ts`, in sectionNumber
  // order — no retirement filter and no Figma re-ordering, both of which are
  // Report 2.0 concepts.
  const resolvedSectionsV1 = allSections;
  // V3 un-retires "Arousal, Desire & Pleasure" (chapter 3.3), which the 2.0
  // redesign folded away — so the retired set is narrowed to whatever V3 does
  // not explicitly ask for.
  // V4 runs V3's order with Typical Beliefs moved to the front of its part.
  const sectionOrder = isV4
    ? REPORT_V4_SECTION_ORDER
    : isV3
      ? REPORT_V3_SECTION_ORDER
      : REPORT_SECTION_ORDER;
  const resolvedSections = allSections
    .filter(
      (section) =>
        !RETIRED_REPORT_SECTION_IDS.has(section.id) || (isV3 && sectionOrder.includes(section.id))
    )
    .filter((section) => !isV3 || sectionOrder.includes(section.id))
    // Order by the Figma part containers, NOT by `sectionNumber` — the two
    // disagree (Beliefs is numbered after Attachment but comes FIRST in Part II,
    // and Accelerators & Brakes is numbered into Part III but belongs in II).
    // Anything unlisted keeps its numeric order and sorts last.
    .sort((a, b) => {
      const ia = sectionOrder.indexOf(a.id);
      const ib = sectionOrder.indexOf(b.id);
      if (ia === -1 && ib === -1) return a.sectionNumber - b.sectionNumber;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });

  // Review 27.09: V4 opens its Report 2.0 chapters on V4's own "Try this & see what
  // shifts" and "Go deeper & learn more" cards in place of 2.0's practical and "Learn:"
  // panels (v4CardsFromV2, which clears each panel's copy where its card took it). Only
  // while the payload describes the archetype on screen — the test ReportExperience
  // makes as `hasArchetypeCopy` — so a chapter shows its panel or its card, never both.
  const reportV2Copies = {
    insecuritiesCopy: data.insecuritiesCopy ?? null,
    libidoCopy: data.libidoCopy ?? null,
    initiationCopy: data.initiationCopy ?? null,
    confidenceCopy: data.confidenceCopy ?? null,
    powerCopy: data.powerCopy ?? null,
    rewardCopy: data.rewardCopy ?? null,
    arousalCopy: data.arousalCopy ?? null,
    energyCopy: data.energyCopy ?? null,
    attachmentCopy: data.attachmentCopy ?? null,
    lovelangCopy: data.lovelangCopy ?? null,
    curiosityCopy: data.curiosityCopy ?? null,
    beliefsCopy: data.beliefsCopy ?? null,
    accelCopy: data.accelCopy ?? null,
    fantasyCopy: data.fantasyCopy ?? null,
    partnershipCopy: data.partnershipCopy ?? null,
    // No card, but V4 takes their "What you will learn" out too (review 28.09).
    growthCopy: data.growthCopy ?? null,
    readingCopy: data.readingCopy ?? null,
  };
  const v4Chapters =
    isV4 && effectiveViewArchetype === (data.contentArchetype ?? primaryArchetype)
      ? v4CardsFromV2(reportV2Copies)
      : null;
  const v2Copies = v4Chapters?.copies ?? reportV2Copies;
  // Each chapter's "Reading time: ~N min." (the slimmed report, 16.10), on the same terms
  // as the cards: V4, and only while the payload is the archetype on screen.
  const contentOnScreen =
    isV4 && effectiveViewArchetype === (data.contentArchetype ?? primaryArchetype);
  const readingTimes = contentOnScreen ? (data.chapterReadingTimes ?? null) : null;
  // "Listen · 2 min" beside it, on the same terms. An audio element sends no headers, so the
  // reader's link goes in the address, as it does for the report itself.
  const listening =
    contentOnScreen && data.chapterAudio && (isPreview || resolvedReportToken)
      ? {
          archetype: effectiveViewArchetype,
          chapters: data.chapterAudio,
          address: `/api/report/audio?${new URLSearchParams({
            archetype: toArchetypeSlug(effectiveViewArchetype) ?? "",
            ...(isPreview ? { preview: "1" } : { token: resolvedReportToken ?? "" }),
          })}`,
        }
      : null;

  return (
    <>
      {v4ThemeColor}
      {showReportV2 ? (
        <V4ChapterCardsProvider value={v4Chapters?.cards ?? null}>
          <V4ReadingTimesProvider value={readingTimes} listening={listening}>
            <ReportExperience
              key={`${token ?? "browser"}:${sessionId ?? "anon"}`}
              isV3={isV3}
              isV4={isV4}
              veilIdentity={tourFirst}
              tourOffer={
                tourFirst
                  ? tourMenuOffer(
                      isGateReveal(data.initialGate?.reveal),
                      data.initialGate?.revealArm,
                      data.initialGate?.priceArm
                    )
                  : "today"
              }
              submissionId={data.submissionId ?? null}
              devParam={devParam}
              accessPlan={data.accessPlan}
              initialUnlock={data.initialUnlock ?? false}
              archetypeTiers={data.archetypeTiers ?? {}}
              unlockedArchetypes={unlockedArchetypes}
              feedbacks={feedbacks}
              isPricingModalOpen={isPricingModalOpen}
              isShareModalOpen={isShareModalOpen}
              isTourRunning={tour.running}
              onReplayTour={tour.available && !tourFirst ? tour.replay : undefined}
              matchScore={matchScore}
              onBeginCheckout={beginCheckout}
              onClosePricingModal={closePricingModal}
              onPricingNotReady={isV4 && canLeaveFull ? openFullExit : undefined}
              onCloseShareModal={closeShareModal}
              onOpenShareModal={openShareModal}
              onOpenPricingModal={openPricingModal}
              onUnlockArchetype={handleUnlockArchetype}
              ownerFirstName={ownerFirstName}
              ownerToken={ownerToken}
              percentages={percentages}
              placeholderValues={placeholderValues}
              primaryArchetype={primaryArchetype}
              priceShownFiredRef={priceShownFiredRef}
              pricingQuotes={pricingQuotes}
              archetypeContent={data.archetypeContent ?? {}}
              practiceTendencies={data.practiceTendencies ?? {}}
              pricingTargetArchetype={pricingTargetArchetype}
              pricingVariant={pricingVariant}
              ranking={ranking}
              reportDate={reportDate}
              resolvedSections={resolvedSections}
              snapshot={snapshot}
              snapshotCopy={data.snapshotCopy ?? null}
              findingsCopy={data.findingsCopy ?? null}
              beliefsCopy={v2Copies.beliefsCopy}
              archetypeCard={data.archetypeCard ?? null}
              summaryChapter={data.summaryChapter ?? null}
              typicalBeliefs={data.typicalBeliefs ?? null}
              typicalBeliefsArticle={data.typicalBeliefsArticle ?? null}
              attachmentCopy={v2Copies.attachmentCopy}
              attachmentFamily={data.attachmentFamily ?? null}
              attachmentPlane={data.attachmentPlane ?? null}
              accelCopy={v2Copies.accelCopy}
              accelerators={data.accelerators ?? null}
              acceleratorsArticle={data.acceleratorsArticle ?? null}
              insecuritiesCopy={v2Copies.insecuritiesCopy}
              insecurityCueFamily={data.insecurityCueFamily ?? null}
              insecurityGraph={data.insecurityGraph ?? null}
              rewardCopy={v2Copies.rewardCopy}
              rewardConfig={data.rewardConfig ?? null}
              energyCopy={v2Copies.energyCopy}
              energyConfig={data.energyConfig ?? null}
              arousalCopy={v2Copies.arousalCopy}
              arousalConfig={data.arousalConfig ?? null}
              initiationCopy={v2Copies.initiationCopy}
              initiationConfig={data.initiationConfig ?? null}
              libidoCopy={v2Copies.libidoCopy}
              libidoConfig={data.libidoConfig ?? null}
              growthCopy={v2Copies.growthCopy}
              growthRungs={data.growthRungs ?? null}
              readingCopy={v2Copies.readingCopy}
              partnershipCopy={v2Copies.partnershipCopy}
              partnershipLoop={data.partnershipLoop ?? null}
              partnership={data.partnership ?? null}
              enjoyCopy={data.enjoyCopy ?? null}
              powerCopy={v2Copies.powerCopy}
              fantasyCopy={v2Copies.fantasyCopy}
              fantasyDots={data.fantasyDots ?? null}
              fantasy={data.fantasy ?? null}
              fantasyArticle={data.fantasyArticle ?? null}
              curiosityCopy={v2Copies.curiosityCopy}
              relationshipFit={data.relationshipFit ?? null}
              lovelangCopy={v2Copies.lovelangCopy}
              loveLanguageOrder={data.loveLanguageOrder ?? null}
              confidenceCopy={v2Copies.confidenceCopy}
              confidenceStrip={data.confidenceStrip ?? null}
              mapCopy={data.mapCopy ?? null}
              stageCopy={data.stageCopy ?? null}
              constellationMottos={data.constellationMottos ?? {}}
              rateSection={rateSection}
              submitFeedback={submitFeedback}
              submitted={submitted}
              theme={theme}
              userEmail={data.userEmail}
              userName={data.userName}
              contentArchetype={data.contentArchetype ?? primaryArchetype}
              viewArchetype={effectiveViewArchetype}
              viewMode={viewMode}
            />
          </V4ReadingTimesProvider>
        </V4ChapterCardsProvider>
      ) : (
        <ReportExperienceV1
          key={`${token ?? "browser"}:${sessionId ?? "anon"}`}
          devParam={devParam}
          accessPlan={data.accessPlan}
          archetypeTiers={data.archetypeTiers ?? {}}
          diagnostics={data.diagnostics ?? null}
          submissionId={data.submissionId ?? null}
          feedbacks={feedbacks}
          isPricingModalOpen={isPricingModalOpen}
          isShareModalOpen={isShareModalOpen}
          matchScore={matchScore}
          onBeginCheckout={beginCheckout}
          onClosePricingModal={closePricingModal}
          onCloseShareModal={closeShareModal}
          onOpenShareModal={openShareModal}
          onOpenPricingModal={openPricingModal}
          onUnlockArchetype={handleUnlockArchetype}
          onPurchaseFullReport={handlePurchaseFullReport}
          ownerFirstName={ownerFirstName}
          ownerToken={ownerToken}
          percentages={percentages}
          placeholderValues={placeholderValues}
          primaryArchetype={primaryArchetype}
          priceShownFiredRef={priceShownFiredRef}
          pricingQuotes={pricingQuotes}
          archetypeContent={data.archetypeContent ?? {}}
          practiceTendencies={data.practiceTendencies ?? {}}
          pricingTargetArchetype={pricingTargetArchetype}
          pricingVariant={pricingVariant}
          ranking={ranking}
          reportDate={reportDate}
          resolvedSections={resolvedSectionsV1}
          snapshot={snapshot}
          rateSection={rateSection}
          submitFeedback={submitFeedback}
          submitted={submitted}
          theme={theme}
          unlockedArchetypes={unlockedArchetypes}
          userEmail={data.userEmail}
          userName={data.userName}
          viewArchetype={effectiveViewArchetype}
          viewMode={viewMode}
        />
      )}
      {checkoutHandoff && (
        <div className="report-checkout-handoff" role="status" aria-live="polite">
          <div className="report-status-card report-card">
            {checkoutHandoff.status === "redirecting" ? (
              <>
                <div className="report-status-card__spinner" />
                <p className="report-status-card__label">Taking you to secure checkout...</p>
              </>
            ) : (
              <>
                <p className="report-status-card__label">{checkoutHandoff.message}</p>
                <button
                  type="button"
                  className="report-status-card__action"
                  onClick={() => {
                    // "You already own this plan": bought in another tab, say, after this
                    // page loaded. Reload the report, or it goes on offering the plan.
                    if (checkoutHandoff.alreadyOwned) retry();
                    setCheckoutHandoff(null);
                  }}
                >
                  Back to your report
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {/* The guided tour: the unlock stop only for a reader who has not paid for the
          report on screen (Fatih, 17.10: Essentials buyers count as paid). */}
      {tour.running && tour.run && (
        <V4GuidedTour
          key={tour.run.id}
          trigger={tour.run.trigger}
          // Before the EUR 1.99 gate: no lock stop ("unlock them all" is not what the EUR 1.99
          // sells; Fatih, 30.10), stored as its own audience, `gate`, for AP's tour table.
          includeUnlock={viewedReportPlan === null && !tourFirst}
          audience={tourFirst ? "gate" : undefined}
          // Before the gate it can't be skipped: the gate comes after every stop (Mark, 01.11).
          skippable={!tourFirst}
          onDone={tour.done}
        />
      )}
      {/* The bar unlocks the full report, so the question is whether the reader's plan
          already covers that tier — not whether it equals one of two named plans.
          `core` buys the top-3 archetypes AT full_report tier, so listing plans
          by hand showed a paying core buyer a permanent "Unlock full report" bar
          whose CTA sent them to Stripe for something they already owned.
          It opens the plans, as every lock does, rather than buying `full_report`
          straight away: on 09.10 its tap went to Stripe for the single report
          (Marcus: "should link first to the selection of the plans"). */}
      {viewMode === "owner" &&
        !tourFirst &&
        !ownsFullReportFor(data.accessPlan, data.archetypeTiers, effectiveViewArchetype) && (
          <ReportStickyUnlockBar
            quote={pricingQuotes?.full_report ?? null}
            onUnlock={() => openPricingModal(effectiveViewArchetype)}
            hidden={isPricingModalOpen || isShareModalOpen || tour.running || fullExitOpen}
            archetype={effectiveViewArchetype}
            v4={isV4}
          />
        )}
      {fullExitOpen && fullReportQuote ? (
        <FullReportExit
          quote={fullReportQuote}
          unlockSource={data.initialUnlockSource ?? null}
          paidCents={data.initialUnlockPaidCents ?? null}
          busy={checkoutHandoff?.status === "redirecting"}
          // Back from Stripe lands where the plan picker was opened, not on the layer's button.
          onUnlock={() => beginCheckout("full_report", primaryArchetype)}
          onBack={closeExit}
          seed={String(data.submissionId ?? "preview")}
        />
      ) : null}
    </>
  );
};

export default ReportPage;
