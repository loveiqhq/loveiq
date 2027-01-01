// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mockRouterPush = vi.fn();
const mockStartReportCheckout = vi.fn().mockResolvedValue(null);
// jsdom measures nothing, so the real anchor is always null here. A test that needs to
// tell "sends the anchor" from "drops it" sets a value; null falls through to the real one.
const { mockSerializedAnchor } = vi.hoisted(() => ({
  mockSerializedAnchor: { value: null as string | null },
}));
vi.mock("@features/report/ui/unlockAnchor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/report/ui/unlockAnchor")>();
  return {
    ...actual,
    serializeUnlockAnchor: (anchor: Parameters<typeof actual.serializeUnlockAnchor>[0]) =>
      mockSerializedAnchor.value ?? actual.serializeUnlockAnchor(anchor),
  };
});
vi.mock("@features/checkout/ui/startReportCheckout", () => ({
  startReportCheckout: (...args: unknown[]) => mockStartReportCheckout(...args),
}));

// This suite was written against Report 2.0 and still covers it. V1 became the
// DEFAULT on 2026-09-13 (see features/report/ui/v1/ReportExperienceV1.tsx), so
// every case here opts into `?v2=1` explicitly. V1's own coverage lives in
// ReportPageV1.test.tsx.
//
// NOTE: useSearchParams() is called by BOTH the shell and the experience, and
// the shell calls first — so a `mockReturnValueOnce` override lands on the shell
// and must carry `v2=1` too, or the page silently renders V1 instead.
const mockSearchParams = vi.fn(() => new URLSearchParams("v2=1"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/report",
  useRouter: () => ({ push: mockRouterPush }),
  useSearchParams: () => mockSearchParams(),
}));

const mockGetReportSessionId = vi.fn();
vi.mock("@features/survey/ui/hooks/surveySession", () => ({
  getReportSessionId: () => mockGetReportSessionId(),
  getReportNurturePromo: () => null,
  getReportPricingSessionId: () => null,
  setReportNurturePromo: () => {},
  setReportPricingSessionId: () => {},
}));

const mockUseReportData = vi.fn();
vi.mock("@features/report/ui/hooks/useReportData", () => ({
  useReportData: (...args: unknown[]) => mockUseReportData(...args),
}));

const { mockRateSection, mockFeedbackIdentity } = vi.hoisted(() => ({
  mockRateSection: vi.fn(),
  mockFeedbackIdentity: vi.fn(),
}));
vi.mock("@features/report/ui/hooks/useSectionFeedback", () => ({
  useSectionFeedback: (sessionId: string | null, token?: string | null) => (
    mockFeedbackIdentity(sessionId, token ?? null),
    {
      feedbacks: {},
      submitted: {},
      rateSection: mockRateSection,
      submitFeedback: vi.fn(),
    }
  ),
}));

const mockTrackReportViewed = vi.fn();
const mockTrackPaywallView = vi.fn();
const mockTrackPaywallInitiated = vi.fn();
const mockTrackBeginCheckout = vi.fn();
const mockTrackPriceShown = vi.fn();
const mockEmailReturnOf = vi.fn((_params: unknown): { campaign: string | null } | null => null);
const mockTrackEmailReturn = vi.fn();
vi.mock("@features/analytics/client", () => ({
  // A return through one of our emails' links (the #incoming-surveys message's).
  emailReturnOf: (params: unknown) => mockEmailReturnOf(params),
  trackEmailReturn: (...args: unknown[]) => mockTrackEmailReturn(...args),
  // The engagement timers' active minute (useReportEngagementTimers), read as the page opens.
  pageEmailVia: () => null,
  trackReportActiveMinute: vi.fn(),
  trackReportViewed: (...args: unknown[]) => mockTrackReportViewed(...args),
  trackPaywallView: (...args: unknown[]) => mockTrackPaywallView(...args),
  trackPaywallInitiated: (...args: unknown[]) => mockTrackPaywallInitiated(...args),
  trackBeginCheckout: (...args: unknown[]) => mockTrackBeginCheckout(...args),
  trackPriceShown: (...args: unknown[]) => mockTrackPriceShown(...args),
  // The EUR 1.99 gate (features/report/ui/gate), which drops any picker half registered before.
  setGatePickerArm: vi.fn(),
  trackInitialGateViewed: vi.fn(),
  trackInitialGateCta: vi.fn(),
  trackInitialGateBack: vi.fn(),
  trackInitialGateBrowserBack: vi.fn(),
  trackInitialGateZeroSheetOpened: vi.fn(),
  trackPaygateExitViewed: vi.fn(),
  trackPaygateExitLeave: vi.fn(),
  setReportSubmissionContext: vi.fn(),
  // New track functions exercised by ReportPage interactions.
  trackLockIconClicked: vi.fn(),
  trackReferFriendOpened: vi.fn(),
  trackReportShareOpened: vi.fn(),
  trackPaywallDismissed: vi.fn(),
  trackScrollPaywallDismissed: vi.fn(),
  trackStickyUnlockClicked: vi.fn(),
  trackReportChapterMenuOpened: vi.fn(),
  trackSectionNavigated: vi.fn(),
  trackChapterFeedbackSubmitted: vi.fn(),
  trackLockedCardPriceShown: vi.fn(),
  trackLockedChaptersShown: vi.fn(),
  trackExperimentExposure: vi.fn(),
  // Report 3.0's reading per chapter, saved when the page goes (chapterStats).
  persistReportChapterStats: vi.fn(),
  // The guided tour on a V4 report's first open (V4GuidedTour, useGuidedTour).
  trackTourStarted: vi.fn(),
  trackTourStepViewed: vi.fn(),
  trackTourBack: vi.fn(),
  trackTourSkipped: vi.fn(),
  trackTourCompleted: vi.fn(),
  trackTourLeft: vi.fn(),
  trackTourReplayed: vi.fn(),
  hasConsent: () => true,
}));

// The real engagement timers, with what they are told to label recorded. Transparent otherwise.
const engagementTimers = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock("@features/report/ui/hooks/useReportEngagementTimers", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@features/report/ui/hooks/useReportEngagementTimers")>();
  return {
    useReportEngagementTimers: (
      args: Parameters<typeof actual.useReportEngagementTimers>[0]
    ): void => {
      engagementTimers.calls.push(args);
      actual.useReportEngagementTimers(args);
    },
  };
});

// The real V3Chapter, counted: the scroll-spy test below checks that moving the nav's
// highlight renders no chapter again. Transparent to every other test.
const v3ChapterRenders = vi.hoisted(() => ({ count: 0 }));
// The real chapter stats, with whether each render turned them on recorded.
const chapterStats = vi.hoisted(() => ({ enabled: [] as boolean[] }));
vi.mock("@features/analytics/chapterStats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/analytics/chapterStats")>();
  return {
    ...actual,
    useChapterStats: (options: Parameters<typeof actual.useChapterStats>[0]) => {
      chapterStats.enabled.push(options.enabled);
      actual.useChapterStats(options);
    },
  };
});

vi.mock("@features/report/ui/v3/V3Chapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/report/ui/v3/V3Chapter")>();
  const { createElement } = await import("react");
  const Counted = (props: Parameters<typeof actual.default>[0]) => {
    v3ChapterRenders.count += 1;
    return createElement(actual.default, props);
  };
  return { ...actual, default: Counted };
});

import ReportPage from "@features/report/ui/ReportPage";
import { UNLOCK_ANCHOR_REGEX } from "@features/checkout/server/reportPurchase";
import * as analytics from "@features/analytics/client";
import { GUIDED_TOUR_KEY, guidedTourKey } from "@features/report/logic/guidedTour";
import { archetypeContent } from "@/data/report-archetypes";
import { reportPracticeTendencies } from "@/data/report-practice-tendencies";
import type { ReportPracticeTendencyContentForUser } from "@features/report/ui/hooks/useReportData";
import { reportSections } from "@/data/report-general";
import { resolveReportSections } from "@features/report/ui/reportTitles";
import { buildPartnership } from "@/data/report3-partnership";
import { buildFantasy } from "@/data/report3-fantasy";
import { buildTypicalBeliefs } from "@/data/report3-typical-beliefs";
import { buildAccelerators } from "@/data/report3-accelerators";
import { REPORT_V4_LEARN_MORE } from "@/data/report3-learn-more";
import { REPORT_V4_DESIGNED_CHAPTER_IDS } from "@/data/report3-archetype-page";
import { REPORT_V4_NAV_IDS } from "@features/report/ui/v3/reportV3Nav";
import { splitArticleForReader } from "@features/report/server/contentGating";
import { __resetOverlayHistoryForTests, isOnOverlayEntry } from "@shared/ui/overlay-history";
// The 50/50 was concluded → any non-empty token now buckets to the forced
// "treatment" arm. The soft "control" (dismissible) experience is now reached
// only via the email-return escape hatch (from=email / utm_source=email) or the
// dev `?arm=` override — driven through mockSearchParams in the tests below.
const TREATMENT_TOKEN = "rpt_report_test_001";

const REPORT_MODAL_TEST_TIMEOUT_MS = 60_000;
/**
 * How long a closed pricing dialog may take to leave the DOM. waitFor's default 1s
 * holds alone, but under the full suite's parallel load (the pre-push hook) the close
 * has taken longer: "locks background scroll…" and "shows the pricing modal on report
 * open…" each failed there once on 2026-09-26 and passed alone every time. On 2026-09-29
 * "shows the pricing modal on report open…" ran past 5s twice in a row under the hook
 * (8.4s and 8.6s in all) and took 1.1s alone, so the wait is 10s, inside the 60s test.
 */
const DIALOG_CLOSED = { timeout: 10_000 };
const mockScrollTo = vi.fn();
/**
 * Closes the plans modal the fixture's discount ladder opens on mount, once nothing can
 * bring it back. The plans pop-up's 1.6s beat starts on mount too (jsdom's zero-sized boxes
 * count its chapter as reached), and a close inside the beat lets the pop-up open the modal
 * again: under the full suite's load the close landed there (2026-10-02: closed at 1.55s,
 * reopened at 1.84s) and the dialog never left. The beat is a no-op while the modal is
 * open, so it is let pass first, as "carries neither the forced paywall…" does.
 */
async function closeLadderModal(user: ReturnType<typeof userEvent.setup>) {
  await new Promise((resolve) => setTimeout(resolve, 1_700));
  await user.click(screen.getByRole("button", { name: /close pricing modal/i }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), DIALOG_CLOSED);
}

describe("ReportPage", () => {
  /** This tab session's one pay pop-up was made already, so nothing opens on its own. */
  function offerAlreadyMade(submissionId: number) {
    window.sessionStorage.setItem(`loveiq-report-plans-offered:${submissionId}`, "1");
  }

  function buildSuccessResponse() {
    return {
      data: {
        accessPlan: null,
        userName: "Eman",
        userEmail: "eman@example.com",
        primaryArchetype: "Emotional Voyeur",
        percentages: { "Emotional Voyeur": 63, "Explorer of Edges": 37 },
        reportDate: "2026-04-07T22:23:16.851299+00:00",
        diagnostics: {
          overlaysScalar: {
            OVL_SATISFACTION: (3 - 1) / 6,
            OVL_TOPIC_IMPORTANCE: (5 - 1) / 6,
          },
          overlaysEnum: {
            OVL_PHASE_NOW: "grounded",
          },
        },
        snapshotAnswers: {
          currentSexualSatisfaction: 3,
          importanceOfSex: 5,
        },
        // Report 2.0 Growth section (Part IV, full_report tier). An unpaid
        // client receives only the universal framing slots + locked:true; the
        // per-archetype ladder is withheld server-side.
        growthCopy: {
          locked: true,
          "learn.eyebrow": "What you will learn",
          "learn.body": "The specific shifts that move you toward what you want.",
        },
        // A SECOND locked premium section, so "clicking one CTA leaves the others
        // locked" is actually exercised. The legacy `summary` chapter used to be
        // the incidental second one; it is retired (not in the Report 2.0 Figma),
        // so the fixture now supplies one deliberately.
        libidoCopy: {
          locked: true,
          eyebrow: "The Pattern",
          "learn.eyebrow": "What you will learn",
          "learn.body": "The loop that quietly drains desire, and the way out.",
        },
        growthRungs: 5,
        pricingQuotes: {
          essentials: {
            id: 1,
            plan: "essentials",
            currency: "EUR",
            experimentGroup: "B",
            basePriceBucket: "essentials_center",
            basePriceCents: 1499,
            currentPriceCents: 1499,
            chargedPriceCents: 1499,
            initialPriceCents: 1499,
            discountMultiplier: 1,
            discountStep: 1,
            pricingClusterId:
              "B-essentials-essentials_center-tier_2-desktop-google-serious-engaged-d0",
            countryTier: "tier_2",
            countryMultiplier: 1,
            deviceType: "Desktop",
            deviceMultiplier: 1.05,
            trafficSource: "google",
            trafficMultiplier: 1.1,
            behavioralBucket: "serious",
            behavioralMultiplier: 1.2,
            engagementScore: 40,
            engagementMultiplier: 1.1,
            reportPreviewViews: 2,
            fantasySignalCount: 1,
            surveyDurationMs: 600000,
            initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
            expiresAt: "2026-05-05T10:00:00.000Z",
            checkoutStartedAt: null,
            purchasedAt: null,
            viewCount: 1,
          },
          full_report: {
            id: 2,
            plan: "full_report",
            currency: "EUR",
            experimentGroup: "B",
            basePriceBucket: "full_center",
            basePriceCents: 2999,
            currentPriceCents: 2749,
            chargedPriceCents: 2749,
            initialPriceCents: 2999,
            discountMultiplier: 1,
            discountStep: 1,
            pricingClusterId: "B-full_report-full_center-tier_2-desktop-google-serious-engaged-d0",
            countryTier: "tier_2",
            countryMultiplier: 1,
            deviceType: "Desktop",
            deviceMultiplier: 1.05,
            trafficSource: "google",
            trafficMultiplier: 1.1,
            behavioralBucket: "serious",
            behavioralMultiplier: 1.2,
            engagementScore: 40,
            engagementMultiplier: 1.1,
            reportPreviewViews: 2,
            fantasySignalCount: 1,
            surveyDurationMs: 600000,
            initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
            expiresAt: "2026-05-05T10:00:00.000Z",
            checkoutStartedAt: null,
            purchasedAt: null,
            viewCount: 1,
          },
          all_reports: {
            id: 3,
            plan: "all_reports",
            currency: "EUR",
            experimentGroup: "B",
            basePriceBucket: "all_center",
            basePriceCents: 12999,
            currentPriceCents: 11499,
            chargedPriceCents: 11499,
            initialPriceCents: 12999,
            discountMultiplier: 1,
            discountStep: 1,
            pricingClusterId: "B-all_reports-all_center-tier_2-desktop-google-serious-engaged-d0",
            countryTier: "tier_2",
            countryMultiplier: 1,
            deviceType: "Desktop",
            deviceMultiplier: 1.05,
            trafficSource: "google",
            trafficMultiplier: 1.1,
            behavioralBucket: "serious",
            behavioralMultiplier: 1.2,
            engagementScore: 40,
            engagementMultiplier: 1.1,
            reportPreviewViews: 2,
            fantasySignalCount: 1,
            surveyDurationMs: 600000,
            initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
            expiresAt: "2026-05-05T10:00:00.000Z",
            checkoutStartedAt: null,
            purchasedAt: null,
            viewCount: 1,
          },
        },
        unlockedArchetypes: ["Emotional Voyeur"],
        // Server filter parity: tests now ship the same per-archetype content
        // shape that the live API returns. Free tier => content for the
        // primary archetype only, scoped to non-premium sections; the bundled
        // sections ignore archetypes outside the unlocked set.
        archetypeContent: buildArchetypeContentMock(["Emotional Voyeur"]),
        practiceTendencies: buildPracticeTendenciesMock(["Emotional Voyeur"], false),
      },
      status: "success",
      error: null,
    };
  }

  function buildArchetypeContentMock(unlocked: string[]): Record<string, Record<string, string>> {
    const result: Record<string, Record<string, string>> = {};
    for (const blockId of Object.keys(archetypeContent)) {
      for (const archetype of unlocked) {
        const html = archetypeContent[blockId]?.[archetype];
        if (!html) continue;
        if (!result[blockId]) result[blockId] = {};
        result[blockId][archetype] = html;
      }
    }
    return result;
  }

  function buildPracticeTendenciesMock(
    unlocked: string[],
    sectionUnlocked: boolean
  ): Record<string, ReportPracticeTendencyContentForUser> {
    const result: Record<string, ReportPracticeTendencyContentForUser> = {};
    for (const archetype of unlocked) {
      const raw = reportPracticeTendencies[archetype];
      if (!raw) continue;
      result[archetype] = {
        introBlocks: raw.introBlocks,
        groups: raw.groups.map((g) => ({
          title: g.title,
          rows: sectionUnlocked ? g.rows : g.rows.length > 0 ? [g.rows[0]] : [],
          totalRowCount: g.rows.length,
        })),
      };
    }
    return result;
  }

  beforeEach(() => {
    mockTrackReportViewed.mockReset();
    mockTrackPaywallView.mockReset();
    mockTrackBeginCheckout.mockReset();
    // A V4 report's first open starts the guided tour over the page. These cases are about
    // the page itself, so every report they open has shown it (a preview: in this tab);
    // the tour's own block clears its report's record.
    for (const id of [42, 1920, 2063, 3011]) {
      window.localStorage.setItem(guidedTourKey(id), "seen");
    }
    window.sessionStorage.setItem(guidedTourKey(null), "seen");

    vi.stubGlobal(
      "IntersectionObserver",
      class MockIntersectionObserver implements IntersectionObserver {
        readonly root = null;
        readonly rootMargin = "0px";
        readonly thresholds = [0];

        disconnect() {}
        observe(_target: Element) {}
        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
        unobserve(_target: Element) {}
      }
    );

    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );

    vi.stubGlobal("scrollTo", mockScrollTo);
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 240,
    });
  });

  afterEach(() => {
    // Unmount BEFORE the stubs go. cleanup() flushes effects still pending from the
    // test, and a chart's reveal effect builds an IntersectionObserver: run after
    // unstubAllGlobals, jsdom has none, and the test fails with a ReferenceError
    // depending on timing (seen once in CI on 2026-10-06).
    cleanup();
    // The pricing modal's and the EUR 1.99 gate's Back catch leave their same-URL entry in
    // jsdom's history: forget it here, so no release's history.back() lands in the next test.
    __resetOverlayHistoryForTests();
    if (isOnOverlayEntry()) window.history.replaceState(null, "");
    vi.unstubAllGlobals();
    mockScrollTo.mockReset();
    document.documentElement.style.overflow = "";
    document.body.style.left = "";
    document.body.style.overflow = "";
    document.body.style.position = "";
    document.body.style.right = "";
    document.body.style.top = "";
    document.body.style.width = "";
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRouterPush.mockReset();
    mockStartReportCheckout.mockReset();
    mockStartReportCheckout.mockResolvedValue(null);
    mockGetReportSessionId.mockReturnValue("02d88f31-eceb-4402-940d-c8cd98d01848");
  });

  it("renders a no-session state when the browser has no saved report session", () => {
    mockGetReportSessionId.mockReturnValue(null);
    mockUseReportData.mockReturnValue({
      data: null,
      status: "missing",
      error: null,
    });

    render(<ReportPage />);

    // Copy changed deliberately: this screen used to say "Complete the survey
    // again to generate a fresh report", which told someone who had already
    // answered 56 questions to redo them. Opening the report on a second phone
    // is the ordinary way to land here, and the completion email carries their
    // link, so the email is the way back in. The survey link stays for people
    // who genuinely have not taken it, but as an aside rather than the fix.
    expect(screen.getByRole("heading", { name: /can.t find your report/i })).toBeInTheDocument();
    expect(screen.getByText(/we emailed your report link/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /taken the test yet/i })).toHaveAttribute(
      "href",
      "/survey"
    );
  });

  it("renders a service failure state for report API errors instead of the saved-session copy", () => {
    mockUseReportData.mockReturnValue({
      data: null,
      status: "error",
      error: { statusCode: 500, message: "Unable to process request." },
    });

    render(<ReportPage />);

    expect(
      screen.getByRole("heading", { name: /report temporarily unavailable/i })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/report service failed while loading your results/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/saved report session/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /reload report/i })).toHaveAttribute("href", "/report");
  });

  it("reloads the reader's own report, not bare /report, when they came by link", () => {
    // Bare /report only works in the browser that took the survey. From an emailed
    // link it could only lead to "Can't find your report" (2026-10-03).
    mockUseReportData.mockReturnValue({
      data: null,
      status: "error",
      error: { statusCode: 500, message: "Unable to process request." },
    });

    render(<ReportPage token="rpt_abc123" />);

    expect(screen.getByRole("link", { name: /reload report/i })).toHaveAttribute(
      "href",
      "/report/rpt_abc123"
    );
  });

  it("says a withdrawn shared link is not available, not 'we emailed your report link'", () => {
    // A share recipient never took the survey; the owner's copy sent them looking
    // for an email that does not exist.
    mockUseReportData.mockReturnValue({
      data: null,
      status: "error",
      error: { statusCode: 404, message: "Report not found." },
    });

    render(<ReportPage token="rpts_abcdefghijklmnopqrst" />);

    expect(
      screen.getByRole("heading", { name: "This shared report isn't available" })
    ).toBeInTheDocument();
    expect(screen.getByText(/ask them to send it again/i)).toBeInTheDocument();
    expect(screen.queryByText(/we emailed your report link/i)).toBeNull();
  });

  it("keeps the owner's not-found copy for an owner's link", () => {
    mockUseReportData.mockReturnValue({
      data: null,
      status: "error",
      error: { statusCode: 404, message: "Report not found." },
    });

    render(<ReportPage token="rpt_abcdefghijklmnopqrst" />);

    expect(screen.getByRole("heading", { name: /can.t find your report/i })).toBeInTheDocument();
    expect(screen.getByText(/we emailed your report link/i)).toBeInTheDocument();
  });

  it("treats a malformed report link (400) as not found, not as an outage", () => {
    mockUseReportData.mockReturnValue({
      data: null,
      status: "error",
      error: { statusCode: 400, message: "Invalid input" },
    });

    render(<ReportPage token="[object Object]" />);

    expect(screen.getByRole("heading", { name: /can.t find your report/i })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /temporarily unavailable/i })).toBeNull();
  });

  it("does not render pre-2.0 sections the redesign retired", () => {
    mockUseReportData.mockReturnValue(buildSuccessResponse());

    const { container } = render(<ReportPage />);

    // Report 2.0 opens on the Part I divider — the Welcome intro (which carried
    // the 01002 satisfaction status) and the LoveIQ Concept are gone, as are the
    // sections folded into combined ones.
    for (const id of [
      "welcome",
      "the_loveiq_concept",
      "core_motivation",
      "probability_of_other_archetypes",
      "risk_orientation",
      "relationship_form_preference",
      "communication_style",
      "background_know_how_arousal_desire_and_pleasure",
      "typical_arousal_brakes_turn_offs_of_the_core_archetype",
      "about_fantasies_desire_amp_pleasure_per_context",
      "about_living_or_not_living_fantasies",
    ]) {
      expect(container.querySelector(`#${id}`)).toBeNull();
    }
    // The satisfaction label is still interpolated into copy via
    // {{SEXUAL_SATISFACTION}} — it just no longer has its own intro section.
    expect(screen.queryByText("Slightly dissatisfied")).not.toBeInTheDocument();
  });

  it("fires trackReportViewed once on data success with locked accessPlan + primaryArchetype", async () => {
    mockUseReportData.mockReturnValue(buildSuccessResponse());

    render(<ReportPage />);

    await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalledTimes(1));
    // ?v2=1 here: an older layout sends none.
    expect(mockTrackReportViewed).toHaveBeenCalledWith("locked", "Emotional Voyeur", null);
  });

  describe("a return through an email link", () => {
    beforeEach(() => mockEmailReturnOf.mockReturnValue(null));

    const opened = (data: Record<string, unknown> = {}) => {
      const base = buildSuccessResponse();
      mockUseReportData.mockReturnValue({
        ...base,
        data: { ...base.data, submissionId: 2698, ...data },
      });
    };

    it("is reported for the owner, once a page load, with the link's campaign", async () => {
      mockEmailReturnOf.mockReturnValue({ campaign: "initial_gift" });
      opened();
      const { rerender } = render(<ReportPage />);
      await waitFor(() => expect(mockTrackEmailReturn).toHaveBeenCalledTimes(1));
      expect(mockTrackEmailReturn).toHaveBeenCalledWith({ campaign: "initial_gift" });
      rerender(<ReportPage />);
      expect(mockTrackEmailReturn).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a visit no email brought", null, "owner"],
      ["a shared view", { campaign: "initial_gift" }, "shared"],
    ])("is not reported for %s", async (_label, arrival, viewMode) => {
      mockEmailReturnOf.mockReturnValue(arrival);
      opened({ viewMode });
      render(<ReportPage />);
      await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalledTimes(1));
      expect(mockTrackEmailReturn).not.toHaveBeenCalled();
    });
  });

  it("tags report_viewed with the slimmed layout on a V4 page (16.10)", async () => {
    mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
    try {
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      render(<ReportPage />);
      await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalledTimes(1));
      expect(mockTrackReportViewed).toHaveBeenCalledWith("locked", "Emotional Voyeur", "v4_slim");
    } finally {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    }
  });

  // `accessPlan` covers the reader's own report only (2026-10-06), so a reader who bought
  // only another archetype's report was counted "locked" while reading it, under their own
  // archetype: the admin timeline read "locked · Emotional Voyeur" for a bought report.
  it.each([
    ["the report they bought", "archetype=explorer-of-edges", "full_report", "Explorer of Edges"],
    ["their own, still locked", "", "locked", "Emotional Voyeur"],
  ])(
    "labels report_viewed and the engagement timers by %s: its plan and its archetype",
    async (_label, query, reportType, archetype) => {
      mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      try {
        const response = buildSuccessResponse();
        response.data.unlockedArchetypes = ["Emotional Voyeur", "Explorer of Edges"];
        mockUseReportData.mockReturnValue({
          ...response,
          data: { ...response.data, archetypeTiers: { "Explorer of Edges": "full_report" } },
        });
        engagementTimers.calls.length = 0;

        render(<ReportPage />);

        await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalledTimes(1));
        // No ?v2=1: the default, V4, which is the slimmed report.
        expect(mockTrackReportViewed).toHaveBeenCalledWith(reportType, archetype, "v4_slim");
        expect(engagementTimers.calls.at(-1)).toEqual({ reportType, archetype });
      } finally {
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    }
  );

  it(
    "surfaces pricing as unavailable when backend quotes are missing",
    () => {
      const response = buildSuccessResponse();
      response.data.pricingQuotes = null;
      mockUseReportData.mockReturnValue(response);
      // ?offer=1 forces the modal open even without quotes — same path the
      // discount-email deep-link uses, and it's the only way the modal can
      // open when there's no quote data to derive a discount step from.
      mockSearchParams.mockReturnValueOnce(new URLSearchParams("offer=1&v2=1"));

      render(<ReportPage />);

      expect(screen.getByText(/live pricing couldn't be loaded right now/i)).toBeInTheDocument();
      // Both plans say so where the price would be, and neither can start a checkout
      // on a price nobody was quoted — not even the catalogue's fallback figure.
      expect(screen.getAllByText("Pricing unavailable")).toHaveLength(2);
      expect(screen.queryByText("€39.99")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^continue$/i })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: /^only unlock my highest scoring report$/i })
      ).toBeDisabled();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "shows the pricing modal on report open and keeps premium section gates after closing it",
    async () => {
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      expect(
        screen.getByRole("heading", { name: /discover your full sexual self/i })
      ).toBeInTheDocument();
      expect(container.querySelector(".report-pricing-modal__scroll-region")).toBeInTheDocument();

      // Auto-mount paywalls no longer fire paywall_view (founder's "forced"
      // vs "initiated" distinction, 2026-05-24). Modal still renders; only
      // user-initiated clicks fire trackPaywallInitiated.
      expect(mockTrackPaywallView).not.toHaveBeenCalled();
      expect(mockTrackPaywallInitiated).not.toHaveBeenCalled();

      await closeLadderModal(user);
      expect(container.querySelectorAll(".report-premium-overlay__cta").length).toBeGreaterThan(0);

      const growthSection = container.querySelector(
        "#typical_growth_potentials_for_the_core_archetype"
      );

      expect(growthSection).toBeInTheDocument();
      // The Report 2.0 Growth section renders its locked preview: a blurred
      // stand-in ladder (aria-hidden) sitting behind the premium overlay — a
      // visual tease, not a byte-level paywall (the real per-archetype ladder is
      // withheld server-side).
      const blurred = growthSection?.querySelector(".report-growth__preview-fade");
      expect(blurred).toBeInTheDocument();
      expect(blurred?.getAttribute("aria-hidden")).toBe("true");
      expect(growthSection?.querySelector(".report-premium-overlay")).toBeInTheDocument();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "opens the pricing modal when a locked premium section CTA is clicked, and keeps the section locked until checkout completes",
    async () => {
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      await closeLadderModal(user);

      const firstSectionUnlockButton = container.querySelector(
        ".report-section .report-premium-overlay__cta"
      ) as HTMLButtonElement | null;
      const lockedSectionCountBefore = container.querySelectorAll(
        ".report-premium-overlay__cta"
      ).length;

      expect(firstSectionUnlockButton).toBeInstanceOf(HTMLButtonElement);
      expect(firstSectionUnlockButton!.disabled).toBe(false);
      expect(firstSectionUnlockButton!.textContent?.trim().length ?? 0).toBeGreaterThan(0);
      expect(lockedSectionCountBefore).toBeGreaterThan(1);

      await user.click(firstSectionUnlockButton!);

      // Pricing modal opens — does NOT auto-unlock the section.
      await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
      expect(container.querySelectorAll(".report-premium-overlay__cta").length).toBe(
        lockedSectionCountBefore
      );
      expect(mockRouterPush).not.toHaveBeenCalled();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "locks background scroll while the pricing modal is open and restores it on close",
    async () => {
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      render(<ReportPage />);

      expect(document.documentElement.style.overflow).toBe("hidden");
      expect(document.body.style.position).toBe("fixed");
      expect(document.body.style.top).toBe("-240px");
      expect(document.body.style.left).toBe("0px");
      expect(document.body.style.right).toBe("0px");
      expect(document.body.style.width).toBe("100%");
      expect(document.body.style.overflow).toBe("hidden");

      await closeLadderModal(user);
      expect(document.documentElement.style.overflow).toBe("");
      expect(document.body.style.position).toBe("");
      expect(document.body.style.top).toBe("");
      expect(document.body.style.left).toBe("");
      expect(document.body.style.right).toBe("");
      expect(document.body.style.width).toBe("");
      expect(document.body.style.overflow).toBe("");
      // Restored through `restoreScroll`, which passes `behavior: "instant"`: the bare
      // `scrollTo(0, y)` obeyed `html { scroll-behavior: smooth }` and, since the page
      // is at 0 the instant `position: fixed` comes off, it animated from the top of the
      // page down to where the reader was (MO, 2026-08-22).
      expect(mockScrollTo).toHaveBeenCalledWith({ top: 240, left: 0, behavior: "instant" });
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "goes straight to Stripe when a pricing modal CTA is clicked",
    async () => {
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      await user.click(
        screen.getByRole("button", { name: /^only unlock my highest scoring report$/i })
      );

      // Price must be a positive, finite EUR amount (matches the pricingQuotes fixture).
      expect(mockTrackBeginCheckout).toHaveBeenCalledTimes(1);
      const [plan, price, currency] = mockTrackBeginCheckout.mock.calls[0];
      expect(plan).toBe("full_report");
      expect(currency).toBe("EUR");
      expect(typeof price).toBe("number");
      expect(Number.isFinite(price)).toBe(true);
      expect(price).toBeGreaterThan(0);
      // Straight to Stripe: no /checkout navigation in between, and the quote the
      // reader was shown is handed over rather than re-fetched on another page.
      expect(mockRouterPush).not.toHaveBeenCalled();
      await waitFor(() => expect(mockStartReportCheckout).toHaveBeenCalledTimes(1));
      const { anchor, ...checkout } = mockStartReportCheckout.mock.calls[0][0];
      expect(checkout).toEqual({
        archetype: "Emotional Voyeur",
        // The archetype on screen, for Stripe's way back (cancel returns to it).
        viewArchetype: "Emotional Voyeur",
        plan: "full_report",
        quote: buildSuccessResponse().data.pricingQuotes.full_report,
        reportSessionId: "02d88f31-eceb-4402-940d-c8cd98d01848",
        token: undefined,
      });
      // Where the reader was when the paygate opened, for Stripe's return to put them
      // back (Figma 1382:2010). Nothing to measure in jsdom, but never a malformed one.
      expect(anchor === null || UNLOCK_ANCHOR_REGEX.test(anchor)).toBe(true);
      expect(container.querySelector(".report-premium-overlay__cta")).toBeInTheDocument();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  // "You already own this plan" (409): bought in another tab, say. "Back to your report"
  // only closed the card, so the page went on offering the plan it already sold.
  it.each([
    [
      "reloads the report on the way back when the plan is already theirs (409)",
      { message: "You already own this plan.", alreadyOwned: true },
      1,
    ],
    ["does not reload it after any other refused checkout", { message: "Please try again." }, 0],
  ])(
    "%s",
    async (_label, failure, reloads) => {
      const user = userEvent.setup();
      const retry = vi.fn();
      mockUseReportData.mockReturnValue({ ...buildSuccessResponse(), retry });
      mockStartReportCheckout.mockResolvedValue({ status: "error", ...failure });

      render(<ReportPage />);
      await user.click(
        screen.getByRole("button", { name: /^only unlock my highest scoring report$/i })
      );
      await user.click(await screen.findByRole("button", { name: "Back to your report" }));

      expect(retry).toHaveBeenCalledTimes(reloads);
      expect(screen.queryByText(failure.message)).not.toBeInTheDocument();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "sends each plan's price once per visit, though the pay screen is rebuilt on an archetype switch",
    async () => {
      // The fixture's ladder step opens the pay screen on load. An archetype switch
      // reloads the report: the loading screen, then the report, pay screen and all, again.
      // Report 3.0 (the default) and V1 (`?v4=0`) each hold their own pay screen.
      for (const query of ["", "v4=0"]) {
        mockSearchParams.mockImplementation(() => new URLSearchParams(query));
        try {
          mockTrackPriceShown.mockClear();
          const response = buildSuccessResponse();
          mockUseReportData.mockReturnValue(response);
          const view = render(<ReportPage />);
          await waitFor(() => expect(mockTrackPriceShown).toHaveBeenCalled());
          const sent = mockTrackPriceShown.mock.calls.length;

          mockUseReportData.mockReturnValue({ data: null, status: "loading", error: null });
          view.rerender(<ReportPage />);
          expect(screen.queryByRole("dialog"), query).not.toBeInTheDocument();
          mockUseReportData.mockReturnValue(response);
          view.rerender(<ReportPage />);
          await screen.findByRole("dialog");
          expect(mockTrackPriceShown, query).toHaveBeenCalledTimes(sent);

          // A new ladder step is a new price, and still counts.
          const nextStep = buildSuccessResponse();
          for (const quote of Object.values(nextStep.data.pricingQuotes!)) quote.discountStep = 2;
          mockUseReportData.mockReturnValue(nextStep);
          view.rerender(<ReportPage />);
          await waitFor(() => expect(mockTrackPriceShown, query).toHaveBeenCalledTimes(2 * sent));
          view.unmount();
        } finally {
          mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
        }
      }
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "does not auto-open the pricing modal at discountStep 0 (under 24h)",
    () => {
      const response = buildSuccessResponse();
      response.data.pricingQuotes!.essentials.discountStep = 0;
      response.data.pricingQuotes!.full_report.discountStep = 0;
      response.data.pricingQuotes!.all_reports.discountStep = 0;
      mockUseReportData.mockReturnValue(response);

      render(<ReportPage />);

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "opens the pricing modal in default variant when a locked section is clicked under 24h (discountStep 0)",
    async () => {
      const user = userEvent.setup();
      const response = buildSuccessResponse();
      response.data.pricingQuotes!.essentials.discountStep = 0;
      response.data.pricingQuotes!.full_report.discountStep = 0;
      response.data.pricingQuotes!.all_reports.discountStep = 0;
      mockUseReportData.mockReturnValue(response);

      const { container } = render(<ReportPage />);

      const lockedCta = container.querySelector(
        ".report-section .report-premium-overlay__cta"
      ) as HTMLButtonElement | null;
      expect(lockedCta).toBeInstanceOf(HTMLButtonElement);
      expect(lockedCta!.disabled).toBe(false);

      await user.click(lockedCta!);

      await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
      const modalRoot = container.querySelector(".report-pricing-modal");
      expect(modalRoot?.getAttribute("data-variant")).toBe("default");
      expect(
        screen.getByRole("heading", { name: /discover your full sexual self/i })
      ).toBeInTheDocument();
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "opens the pricing modal in offer variant when a locked section is clicked at discountStep 1+",
    async () => {
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      // Close the auto-opened modal first, then click a locked section.
      await closeLadderModal(user);

      const lockedCta = container.querySelector(
        ".report-section .report-premium-overlay__cta"
      ) as HTMLButtonElement | null;
      expect(lockedCta).toBeInstanceOf(HTMLButtonElement);
      expect(lockedCta!.disabled).toBe(false);

      await user.click(lockedCta!);

      await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
      const modalRoot = container.querySelector(".report-pricing-modal");
      expect(modalRoot?.getAttribute("data-variant")).toBe("offer");
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it(
    "?offer=1 forces offer variant even at discountStep 0 (email deep-link override)",
    async () => {
      const response = buildSuccessResponse();
      response.data.pricingQuotes!.essentials.discountStep = 0;
      response.data.pricingQuotes!.full_report.discountStep = 0;
      response.data.pricingQuotes!.all_reports.discountStep = 0;
      mockUseReportData.mockReturnValue(response);
      mockSearchParams.mockReturnValueOnce(new URLSearchParams("offer=1&v2=1"));

      const { container } = render(<ReportPage />);

      await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
      const modalRoot = container.querySelector(".report-pricing-modal");
      expect(modalRoot?.getAttribute("data-variant")).toBe("offer");
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it("does not open the pricing modal when backend access is already paid", () => {
    const paid = buildSuccessResponse();
    paid.data.accessPlan = "full_report";
    mockUseReportData.mockReturnValue(paid);

    render(<ReportPage />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /discover your full sexual self/i })
    ).not.toBeInTheDocument();
  });

  it(
    "opens Share Report on a report with no token behind it, as ?preview=1 is (Marcus, 2026-10-04)",
    async () => {
      // The preview route answers ownerToken: null. The sidebar drew the button disabled
      // but styled live, and nothing opened. Now sharing opens and Send says nothing went.
      const user = userEvent.setup();
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
      vi.stubGlobal("fetch", fetchSpy);
      const paid = buildSuccessResponse();
      paid.data.accessPlan = "full_report";
      mockUseReportData.mockReturnValue(paid);

      render(<ReportPage />);

      await user.click(screen.getAllByRole("button", { name: /share report/i })[0]!);
      const dialog = await screen.findByRole("dialog");
      await user.type(within(dialog).getByLabelText(/email address/i), "friend@example.com");
      await user.click(within(dialog).getByRole("button", { name: /share report/i }));

      expect(await within(dialog).findByRole("alert")).toHaveTextContent(/nothing was sent/i);
      expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/api/report/share"))).toBe(
        false
      );
    },
    REPORT_MODAL_TEST_TIMEOUT_MS
  );

  it("does NOT open the offer modal for a paid customer on an ?offer=1 email link (Marcus regression)", () => {
    // A nurture/offer email link always carries ?offer=1. A customer who already
    // bought must land on their report, never the payment modal.
    const paid = buildSuccessResponse();
    paid.data.accessPlan = "full_report";
    mockUseReportData.mockReturnValue(paid);
    mockSearchParams.mockReturnValueOnce(new URLSearchParams("offer=1&v2=1"));

    render(<ReportPage />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does NOT open the offer modal for a buyer of ANOTHER archetype's report either", () => {
    // `accessPlan` covers the reader's own report only, so it is null for someone who
    // bought just another archetype. "Has paid at all" is `purchasedPlan`.
    const paid = buildSuccessResponse();
    paid.data.accessPlan = null;
    (paid.data as { purchasedPlan?: string }).purchasedPlan = "full_report";
    mockUseReportData.mockReturnValue(paid);
    mockSearchParams.mockReturnValueOnce(new URLSearchParams("offer=1&v2=1"));

    render(<ReportPage />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows no paywall on load — the forced hard wall is gone", () => {
    /**
     * A report token used to bucket the reader into the forced-paywall
     * "treatment" arm: a non-dismissible modal opened on mount, before any
     * scroll. That experiment was removed on 2026-08-31. An identifiable report
     * now opens with nothing over it, and the reader reaches the plans pop-up by
     * scrolling to Attachment Style or clicking an unlock CTA.
     */
    mockUseReportData.mockReturnValue(buildSuccessResponse());
    render(<ReportPage token={TREATMENT_TOKEN} />);
    // This fixture sits at discountStep 1, so the ordinary 24h-ladder modal does
    // auto-open — the forced arm used to suppress it. What must NOT come back is
    // the un-closable one: whatever opens is always closable.
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /close/i })).toBeInTheDocument();
  });

  it("an email return is no longer a special case — same closable surface", () => {
    // `from=email` existed to soften the forced wall for re-engagement links.
    // With the wall gone there is nothing to soften, so an email return must
    // look exactly like any other visit.
    mockUseReportData.mockReturnValue(buildSuccessResponse());
    mockSearchParams.mockImplementation(() => new URLSearchParams("from=email&v2=1"));
    try {
      render(<ReportPage token={TREATMENT_TOKEN} />);
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("button", { name: /close/i })).toBeInTheDocument();
    } finally {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    }
  });

  /**
   * `locked_card_price_shown` reached PostHog 331 times across 276 sessions while
   * writing ZERO rows to `analytics_event` from 2026-08-01 onward. The cause was
   * effect ORDER: `persistAnalyticsEvent` drops any event fired before
   * `window.__loveiqReportSubmissionId` is set, and the submission context used
   * to be published ~1500 lines BELOW this effect. Its one-shot ref is set
   * before the call, so the dropped attempt was never retried.
   *
   * The damage was to what we believed rather than to what readers saw: the
   * admin funnel read as though 39% of report readers never saw a price, when
   * the client-side event shows 89% did.
   */
  // C1's "Share my report" (features/email-journeys) opens /report/<token>?share=1. On
  // 9 Nov 2026 production opened the window but dropped the persisted report_share_opened:
  // the effect ran before the parent's that publishes the submission, like the price below.
  describe("the share window from an email's ?share=1", () => {
    const opened = (viewMode: "owner" | "shared") => {
      const base = buildSuccessResponse();
      return { ...base, data: { ...base.data, viewMode, submissionId: 1920 } };
    };

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("opens for the owner, once, and publishes the submission BEFORE the share event", async () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("share=1"));
      mockUseReportData.mockReturnValue(opened("owner"));

      const { container } = render(<ReportPage />);

      const shareOpened = vi.mocked(analytics.trackReportShareOpened);
      await waitFor(() => expect(shareOpened).toHaveBeenCalledWith({ source: "email" }));
      expect(shareOpened).toHaveBeenCalledTimes(1);
      const setCtx = vi.mocked(analytics.setReportSubmissionContext);
      expect(setCtx).toHaveBeenCalledWith(1920);
      // Order IS the defect: fired first, the persisted event has no submission and is dropped.
      expect(Math.min(...setCtx.mock.invocationCallOrder)).toBeLessThan(
        Math.min(...shareOpened.mock.invocationCallOrder)
      );
      expect(container.querySelector(".report-share-modal")).toHaveAttribute("data-state", "open");
    });

    it.each([
      ["without ?share=1", "", "owner"],
      ["for a recipient of a shared link", "share=1", "shared"],
    ] as const)("stays shut %s", async (_label, query, viewMode) => {
      mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      mockUseReportData.mockReturnValue(opened(viewMode));

      const { container } = render(<ReportPage />);

      await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalled());
      expect(vi.mocked(analytics.trackReportShareOpened)).not.toHaveBeenCalled();
      expect(container.querySelector('.report-share-modal[data-state="open"]')).toBeNull();
    });
  });

  describe("persisted analytics can be attributed", () => {
    function withSubmission(id: number | null) {
      const base = buildSuccessResponse();
      return { ...base, data: { ...base.data, submissionId: id } };
    }

    it("publishes the submission context BEFORE the locked-card price event", async () => {
      mockUseReportData.mockReturnValue(withSubmission(1920));

      render(<ReportPage />);

      const setCtx = vi.mocked(analytics.setReportSubmissionContext);
      const priceShown = vi.mocked(analytics.trackLockedCardPriceShown);
      await waitFor(() => expect(priceShown).toHaveBeenCalled());
      expect(setCtx).toHaveBeenCalledWith(1920);
      // Order IS the defect — both merely firing is not enough.
      expect(Math.min(...setCtx.mock.invocationCallOrder)).toBeLessThan(
        Math.min(...priceShown.mock.invocationCallOrder)
      );
    });

    it("does not burn the one-shot ref when there is no submission to attribute to", async () => {
      mockUseReportData.mockReturnValue(withSubmission(null));

      render(<ReportPage />);
      await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalled());

      // Firing here would persist nothing AND mark the event done for the whole
      // pageview, which is exactly how five weeks of rows were lost.
      expect(vi.mocked(analytics.trackLockedCardPriceShown)).not.toHaveBeenCalled();
    });

    it("sends no locked-card price on Report 3.0, whose locked cards show none", async () => {
      // V4PremiumCard has no price on it, yet every locked V4 reader sent one.
      mockSearchParams.mockImplementation(() => new URLSearchParams());
      try {
        mockUseReportData.mockReturnValue(withSubmission(1920));
        render(<ReportPage />);
        await waitFor(() => expect(mockTrackReportViewed).toHaveBeenCalled());
        expect(vi.mocked(analytics.trackLockedCardPriceShown)).not.toHaveBeenCalled();
        // Only that it has locked chapters: what "CTA visibility" counts a visit by.
        expect(vi.mocked(analytics.trackLockedChaptersShown)).toHaveBeenCalledTimes(1);
      } finally {
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });
  });

  /**
   * V1 is the pre-2.0 report, restored on 2026-09-13 and made the DEFAULT for
   * every reader (WhatsApp 2026-09-12, Mark: "Revert back fully please").
   * Report 2.0 is still in the tree behind `?v2=1` — every other case in this
   * file opts into it — so these guard the half that actually ships.
   */
  describe("V1 — the restored pre-2.0 report", () => {
    beforeEach(() => {
      // The default until Report 3.0 launched; `?v4=0` still opens it.
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=0"));
    });

    it("is what ?v4=0 renders, Report 3.0 is the default, and Report 2.0 is behind ?v2=1", () => {
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const { container: v1 } = render(<ReportPage />);
      // `welcome` is the clearest tell: Report 2.0 retires it, V1 opens on it.
      expect(v1.querySelector("#welcome")).not.toBeNull();
      expect(v1.querySelector(".rv4-rule")).toBeNull();
      cleanup();

      // What a real visitor gets: no parameter at all.
      mockSearchParams.mockImplementation(() => new URLSearchParams());
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const { container: v4 } = render(<ReportPage />);
      expect(v4.querySelector("#welcome")).toBeNull();
      expect(v4.querySelector(".rv4-rule")).not.toBeNull();
      expect(mockUseReportData.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({ v4: true })
      );
      cleanup();

      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const { container: v2 } = render(<ReportPage />);
      expect(v2.querySelector("#welcome")).toBeNull();
      expect(v2.querySelector(".rv4-rule")).toBeNull();
    });

    it("renders every chapter of report-general, in sectionNumber order", () => {
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const { container } = render(<ReportPage />);

      // The exact list and order the old report shipped: no retirement filter
      // and no Figma re-sort, both of which are Report 2.0 concepts. Comparing
      // against the resolver rather than a hand-written list means a change to
      // data/report-general.ts cannot silently drift past this.
      const expected = resolveReportSections(reportSections, "Emotional Voyeur").map((s) => s.id);
      const rendered = Array.from(container.querySelectorAll("section[id]")).map((el) => el.id);
      expect(rendered).toEqual(expected);

      // Guard the count too — `toEqual` on two empty arrays would also pass.
      expect(expected.length).toBeGreaterThan(25);
      // And the chapters 2.0 retired are genuinely back, not merely unfiltered.
      for (const id of [
        "welcome",
        "the_loveiq_concept",
        "core_motivation",
        "probability_of_other_archetypes",
        "risk_orientation",
        "about_living_or_not_living_fantasies",
      ]) {
        expect(rendered).toContain(id);
      }
    });

    it("goes straight to Stripe from the pricing modal — no /checkout hop", async () => {
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      render(<ReportPage />);
      await user.click(
        screen.getByRole("button", { name: /^only unlock my highest scoring report$/i })
      );

      // The pre-2.0 report navigated to a /checkout page that c37514d3 deleted.
      // Restoring the old UI must not restore that hop.
      expect(mockRouterPush).not.toHaveBeenCalled();
      await waitFor(() => expect(mockStartReportCheckout).toHaveBeenCalledTimes(1));
      expect(mockStartReportCheckout.mock.calls[0][0]).toMatchObject({
        plan: "full_report",
        archetype: "Emotional Voyeur",
      });
    });

    it("on a preview, opens the plan's own preview: no checkout for the browser's last survey", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=0&preview=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const realLocation = window.location;
      const assign = vi.fn();
      const url = new URL("https://staging.loveiq.org/report?v4=0&preview=1&leave=full");
      Object.defineProperty(window, "location", {
        configurable: true,
        value: {
          href: url.href,
          origin: url.origin,
          pathname: url.pathname,
          search: url.search,
          hash: url.hash,
          assign,
          replace: vi.fn(),
          reload: vi.fn(),
        },
      });
      try {
        render(<ReportPage />);
        await user.click(
          screen.getByRole("button", { name: /^only unlock my highest scoring report$/i })
        );
        expect(assign).toHaveBeenCalledWith("/report?v4=0&preview=1&plan=full_report");
        expect(mockStartReportCheckout).not.toHaveBeenCalled();
        // Every press of the one door to Stripe is counted (unlock-funnel-events.test.ts).
        expect(mockTrackBeginCheckout).toHaveBeenCalledTimes(1);
      } finally {
        Object.defineProperty(window, "location", { configurable: true, value: realLocation });
      }
    });

    it("keeps ?v2=1 when the reader opens another archetype", async () => {
      const user = userEvent.setup();
      mockRouterPush.mockReset();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      const response = buildSuccessResponse();
      response.data.accessPlan = "all_reports";
      response.data.unlockedArchetypes = ["Emotional Voyeur", "Explorer of Edges"];
      mockUseReportData.mockReturnValue(response);

      render(<ReportPage />);
      const [tile] = screen.getAllByRole("button", { name: /view Explorer of Edges report/i });
      await user.click(tile);

      await waitFor(() => expect(mockRouterPush).toHaveBeenCalled());
      const href = String(mockRouterPush.mock.calls[0][0]);
      expect(href).toContain("archetype=");
      // The arm has to ride along. Without it, anyone comparing the two reports
      // is silently dropped back to V1 on the first tile they click.
      expect(href).toContain("v2=1");
    });

    it(
      "carries neither the forced paywall nor the EUR 2 urgency countdown",
      async () => {
        const user = userEvent.setup();
        mockUseReportData.mockReturnValue(buildSuccessResponse());

        const { container } = render(<ReportPage />);

        // 565f4cac removed the countdown. Its label was the only text on the card
        // and in the modal, so its absence is the whole assertion.
        expect(screen.queryByText(/time left to secure this price/i)).not.toBeInTheDocument();

        // 05725c7f removed the forced wall: the modal must always be dismissible.
        await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
        // Two things open the modal here: the fixture's discount ladder, at once, and
        // the plans pop-up's 1.6s beat after the reader reaches its chapter — which
        // jsdom's zero-sized boxes count as reached on mount. Closing inside that beat
        // let the pop-up open the modal again, so the test failed whenever the render
        // was quick. Let the beat pass (it is a no-op while the modal is open) before
        // closing, and the close is the only thing left to observe.
        await new Promise((resolve) => setTimeout(resolve, 1_700));
        const closeButton = screen.getByRole("button", { name: /close pricing modal/i });
        expect(closeButton).toBeInTheDocument();
        await user.click(closeButton);
        await waitFor(
          () => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
          DIALOG_CLOSED
        );

        // And the report underneath is readable rather than walled off.
        expect(container.querySelector(".report-page")).not.toBeNull();
      },
      REPORT_MODAL_TEST_TIMEOUT_MS
    );
  });

  // Review 24.09: "Please take out the Arousal, Desire & Sexual Stage Chapter", "Take out
  // the Summary, Sexual Stage, Importance of Sexuality chapters please", and Sanjin's note
  // that those, the Spark Seeker summary and an opened Arousal, Desire & Pleasure chapter
  // were still at the very end.
  describe("V4 — the chapters the 24.09 review took out", () => {
    const REMOVED = [
      "background_know_how_arousal_desire_and_pleasure",
      "sexual_stage",
      "the_importance_of_sexuality",
    ];

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("renders none of them, and no closing Summary, under ?v4=1", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      for (const id of REMOVED) expect(container.querySelector(`#${id}`), id).toBeNull();
      expect(container.querySelector(".rv3-endsummary")).toBeNull();
    });

    it("keeps Other Archetypes, now straight after Reading Recommendations", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      const recommendations = container.querySelector("#recommendations")!;
      const constellation = container.querySelector("#constellation")!;
      expect(constellation).not.toBeNull();
      expect(container.querySelectorAll("#constellation")).toHaveLength(1);
      expect(
        recommendations.compareDocumentPosition(constellation) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(constellation.querySelector(".report-constellation__row")).not.toBeNull();
    });

    it("buying ANOTHER archetype from its row returns to that report's top, not to the list", async () => {
      // 2026-10-06, production: the return anchor was the list row the pay screen opened
      // from, so the buyer landed back on the same rows, unchanged, and paid again.
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      render(<ReportPage />);
      // What the old code would have sent: the list row's own spot.
      mockSerializedAnchor.value = "constellation~~0~0";
      const row = screen.getByRole("button", {
        name: "Unlock Explorer of Edges report",
        hidden: true,
      });
      expect(row).toHaveTextContent(/^Unlock$/);
      fireEvent.click(row);
      await user.click(await screen.findByRole("button", { name: /^only unlock this report/i }));

      await waitFor(() => expect(mockStartReportCheckout).toHaveBeenCalledTimes(1));
      expect(mockStartReportCheckout.mock.calls[0][0]).toMatchObject({
        plan: "full_report",
        archetype: "Explorer of Edges",
        anchor: null,
      });
      mockSerializedAnchor.value = null;
    });

    it("names the archetype a row's pay screen was for when it is closed", async () => {
      // The page resets the screen's archetype in the same render that closes it, and the
      // dismissal used to read it from that render: the reader's own archetype instead.
      const user = userEvent.setup();
      // Nothing opens on its own: no ladder step, and this tab session's one pay pop-up
      // has been made already.
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      for (const quote of Object.values(response.data.pricingQuotes!)) quote.discountStep = 0;
      mockUseReportData.mockReturnValue({
        ...response,
        data: { ...response.data, submissionId: 2106 },
      });
      offerAlreadyMade(2106);

      render(<ReportPage />);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Unlock Explorer of Edges report", hidden: true })
      );
      await user.click(await screen.findByRole("button", { name: "Close pricing modal" }));

      expect(vi.mocked(analytics.trackPaywallDismissed)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(analytics.trackPaywallDismissed)).toHaveBeenCalledWith(
        expect.objectContaining({ source: "close_button", archetype: "Explorer of Edges" })
      );
    });

    it("leaves ?v3=1 with all of them", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      for (const id of REMOVED) expect(container.querySelector(`#${id}`), id).not.toBeNull();
      expect(container.querySelector(".rv3-endsummary")).not.toBeNull();
      expect(container.querySelector("#constellation")).not.toBeNull();
    });
  });

  // 30.09: the Snapshot's four deep dives moved into the pre-report wizard's map (Figma
  // 1071:2092), and Part 2 now runs the Archetype card into the Summary (1:483).
  describe("V4 — the Snapshot left the report for the wizard", () => {
    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("renders no Snapshot, nudges or 'How you compare' under ?v4=1", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      expect(container.querySelector("#snapshot")).toBeNull();
      expect(container.querySelector(".rv4-nudges")).toBeNull();
      expect(container.querySelector(".rv3-snap")).toBeNull();
    });

    it("keeps ?v3=1's own Snapshot and its label", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      expect(
        container.querySelector(
          '#snapshot [aria-label="This resonates: Five things this report found"]'
        )
      ).not.toBeNull();
    });
  });

  // Review 26.09: "Can we standardise the space between things/sections?" Every part
  // opens as Figma's part frames do: the fading hairline, the heading, then a 44px
  // separator before its first block — where the designed chapters fall back to V2's
  // too, whose first chapter used to sit straight under the heading.
  describe("V4 — every part opens on its rule, its heading and 44px (review 26.09)", () => {
    const FRAMES = [
      ["1:484", "1:491"],
      ["1:850", "1:858"],
      ["1:983", "1:991"],
      ["38:1508", "38:1516"],
      ["1:1138", "1:1146"],
    ];

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    const partHeads = (container: HTMLElement) =>
      [...container.querySelectorAll(".rv4-part")].filter(
        (el) => !el.classList.contains("rv4-part--lead")
      );

    const expectFrames = (container: HTMLElement) => {
      const heads = partHeads(container);
      expect(heads).toHaveLength(5);
      heads.forEach((head, i) => {
        const before = head.previousElementSibling!;
        const after = head.nextElementSibling!;
        expect(before, `rule before part ${i + 2}`).toHaveClass("rv4-rule");
        expect(before.getAttribute("data-node-id")).toBe(FRAMES[i]![0]);
        expect(after, `separator after part ${i + 2}`).toHaveClass("rv4-sep");
        expect(after.getAttribute("data-node-id")).toBe(FRAMES[i]![1]);
        expect(after.nextElementSibling, `one separator in part ${i + 2}`).not.toHaveClass(
          "rv4-sep"
        );
      });
      return heads;
    };

    it("frames Parts II-VI the same way over V2's chapters", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      const heads = expectFrames(container);
      expect(heads[0]!.nextElementSibling!.nextElementSibling).toHaveClass("rv4-top3");
    });

    // Review 27.09 (Extra divider.jpeg): the rule that drops a closed chapter's hairline
    // before a part keys on the chapter and the part's rule being adjacent siblings.
    it("opens Parts IV-VI straight after a closed chapter, the sibling the one-line rule keys on", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      for (const [id, frame] of [
        ["power_orientation", "1:983"],
        ["energy_level", "38:1508"],
        ["curiosity_level", "1:1138"],
      ] as const) {
        const chapter = container.querySelector(`#${id}`)!;
        expect(chapter, id).toHaveClass("rv4-chapter");
        expect(chapter, id).not.toHaveClass("is-open");
        expect(chapter.nextElementSibling, id).toHaveClass("rv4-rule");
        expect(chapter.nextElementSibling!.getAttribute("data-node-id")).toBe(frame);
      }
    });

    it("keeps one separator where the designed chapters open their parts", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        primaryArchetype: "Spark Seeker",
        percentages: { "Spark Seeker": 63, "Explorer of Edges": 37 },
        typicalBeliefs: buildTypicalBeliefs("Spark Seeker"),
        accelerators: buildAccelerators("Spark Seeker"),
        partnership: buildPartnership("Spark Seeker"),
        fantasy: buildFantasy("Spark Seeker"),
      });
      mockUseReportData.mockReturnValue(response);

      const { container } = render(<ReportPage />);

      const heads = expectFrames(container);
      for (const head of heads.slice(1)) {
        expect(head.nextElementSibling!.nextElementSibling).toHaveClass("rv4-chapter", "is-open");
      }
    });
  });

  // Review 24.09: "Double Check the Chapter order. Challenges in Partnership is the first
  // chapter in Part V."
  describe("V4 — Challenges in Partnership opens Part V", () => {
    const LOCKED_PARTNERSHIP = {
      locked: true,
      eyebrow: "The Pattern",
      "learn.eyebrow": "What you will learn",
      "learn.body": "The loop you and a partner fall into, and how to step out of it.",
    };

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    const precedes = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    /** Paywall clicks by chapter, over every save of the reading per chapter. */
    const savedPaywallClicks = () => {
      const clicks: Record<string, number> = {};
      for (const [m] of vi.mocked(analytics.persistReportChapterStats).mock.calls) {
        for (const [chapter, tally] of Object.entries(m.chapters)) {
          if (tally.pw_click) clicks[chapter] = (clicks[chapter] ?? 0) + tally.pw_click;
        }
      }
      return clicks;
    };

    it("renders it once, under the Part 5 heading and above Attachment Style", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      const heading = [...container.querySelectorAll(".rv4-part")].find(
        (h) => h.querySelector(".rv4-part__eyebrow")?.textContent === "Part 5"
      )!;
      const partnership = container.querySelector("#challenges_in_partnership")!;
      const attachment = container.querySelector("#attachment_style")!;
      expect(heading).toBeDefined();
      expect(container.querySelectorAll("#challenges_in_partnership")).toHaveLength(1);
      expect(precedes(heading, partnership)).toBe(true);
      expect(precedes(partnership, attachment)).toBe(true);
    });

    it("keeps its full-report gate, not the essentials one of the slot it sits in", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      (response.data as Record<string, unknown>).partnershipCopy = LOCKED_PARTNERSHIP;
      mockUseReportData.mockReturnValue(response);

      const { container, unmount } = render(<ReportPage />);
      const chapter = container.querySelector<HTMLElement>("#challenges_in_partnership")!;
      // The plans pop-up opens by itself for a locked reader and hides the report
      // from the accessibility tree, so the chapter toggle is found by its class.
      const toggle = chapter.querySelector<HTMLElement>("[aria-expanded]")!;
      if (toggle.getAttribute("aria-expanded") === "false") await user.click(toggle);
      await user.click(chapter.querySelector<HTMLElement>(".report-premium-overlay__cta")!);

      expect(vi.mocked(analytics.trackLockIconClicked)).toHaveBeenCalledWith(
        expect.objectContaining({ section_id: "curiosity_level", plan_needed: "full_report" })
      );
      // The reading per chapter counts the click for the chapter it was made in.
      unmount();
      expect(savedPaywallClicks()).toEqual({ challenges_in_partnership: 1 });
    });

    it("leaves ?v3=1 with it after Curiosity", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      expect(
        precedes(
          container.querySelector("#curiosity_level")!,
          container.querySelector("#challenges_in_partnership")!
        )
      ).toBe(true);
    });

    // Figma 38:1672 (305:350 locked) — the Report 3.0 chapter replaces V2's section
    // wherever the archetype on screen has one written; today that is Spark Seeker.
    const withChapter = (locked: boolean) => {
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        primaryArchetype: "Spark Seeker",
        percentages: { "Spark Seeker": 63, "Explorer of Edges": 37 },
        partnership: buildPartnership("Spark Seeker", { locked }),
      });
      return response;
    };

    it("draws the Report 3.0 chapter, open and in the plural, where the archetype has one", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(false));

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector("#challenges_in_partnership")!;
      expect(container.querySelectorAll("#challenges_in_partnership")).toHaveLength(1);
      expect(chapter).toHaveClass("rv4-chapter");
      expect(chapter).not.toHaveClass("rv3-chapter");
      expect(chapter).toHaveClass("is-open");
      expect(chapter.querySelector(".rv4-chapter__name")!.textContent).toBe(
        "Challenges in Partnerships"
      );
      expect(chapter.querySelector(".rv4-cip")).not.toBeNull();
      expect(chapter.querySelector(".report-partnership__heading")).toBeNull();
      // 38:1516 — the 44px between the Part V heading and its first chapter.
      expect(chapter.previousElementSibling?.getAttribute("data-node-id")).toBe("38:1516");
      const heading = [...container.querySelectorAll(".rv4-part")].find(
        (h) => h.querySelector(".rv4-part__eyebrow")?.textContent === "Part 5"
      )!;
      expect(precedes(heading, chapter)).toBe(true);
      expect(precedes(chapter, container.querySelector("#attachment_style")!)).toBe(true);
    });

    it("unlocks the Report 3.0 chapter through Curiosity's full-report gate", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(true));

      const { container, unmount } = render(<ReportPage />);
      // The slimmed chapter's wall (16.10): its "Unlock Full Chapter".
      await user.click(container.querySelector<HTMLElement>(".rv4-cip .rv4-unlock__pill")!);

      expect(vi.mocked(analytics.trackLockIconClicked)).toHaveBeenCalledWith(
        expect.objectContaining({ section_id: "curiosity_level", plan_needed: "full_report" })
      );
      // Curiosity grants it, but the click was made in Challenges in Partnerships.
      unmount();
      expect(savedPaywallClicks()).toEqual({ challenges_in_partnership: 1 });
    });

    it("keeps V2's section for an archetype with no Report 3.0 chapter", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector("#challenges_in_partnership")!;
      // V3Chapter draws V2's section; under V4 its root is `.rv4-chapter` alone (review
      // 27.09: the frozen 3.0 restyle keyed on `.rv3-chapter`), its body still V3's.
      expect(chapter).toHaveClass("rv4-chapter");
      expect(chapter).not.toHaveClass("rv3-chapter");
      expect(chapter.querySelector(".rv3-chapter__body")).not.toBeNull();
      expect(chapter.querySelector(".rv4-cip")).toBeNull();
    });

    // Marcus, 01.10: "store the rating also without 'send'". The thumb reaches the
    // page's own store, under the section's id, with no message.
    it("stores a chapter's rating from its thumb, through the page", async () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      mockRateSection.mockReset().mockResolvedValue(true);
      const { container } = render(<ReportPage />);
      const thumb = container.querySelector<HTMLButtonElement>(
        '#challenges_in_partnership [aria-label="This resonates: Challenges in Partnerships"]'
      )!;
      await act(async () => {
        fireEvent.click(thumb);
      });
      expect(mockRateSection).toHaveBeenCalledWith("challenges_in_partnership", "up");
    });

    // Fatih, 24.09: the plural everywhere in V4. V2's section still names itself to
    // the feedback buttons, which a screen reader reads out.
    it("names V2's section in V4's plural to its feedback buttons, and ?v3=1 keeps the singular", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const v4 = render(<ReportPage />);
      const v4Chapter = v4.container.querySelector("#challenges_in_partnership")!;
      expect(
        v4Chapter.querySelector('[aria-label="This resonates: Challenges in Partnerships"]')
      ).not.toBeNull();
      expect(
        v4Chapter.querySelector('[aria-label="This resonates: Challenges in Partnership"]')
      ).toBeNull();
      v4.unmount();

      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      const v3 = render(<ReportPage />);
      expect(
        v3.container.querySelector(
          '#challenges_in_partnership [aria-label="This resonates: Challenges in Partnership"]'
        )
      ).not.toBeNull();
    });

    it("feeds V2's section the copy the server keyed to the archetype on screen", () => {
      // An all-reports reader browsing another archetype: the server builds the copy
      // for that archetype (contentArchetype), so V4 must not demand the primary.
      mockSearchParams.mockImplementation(
        () => new URLSearchParams("v4=1&archetype=quiet-withdrawer")
      );
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        accessPlan: "all_reports",
        unlockedArchetypes: ["Emotional Voyeur", "Quiet Withdrawer"],
        archetypeTiers: { "Emotional Voyeur": "full_report", "Quiet Withdrawer": "full_report" },
        contentArchetype: "Quiet Withdrawer",
        partnershipCopy: {
          locked: false,
          eyebrow: "The Pattern",
          result: "The Retreat Loop",
          "row1.label": "The bid",
          "row1.value": "A quiet ask",
          "row2.label": "The mishearing",
          "row2.value": "Heard as distance",
          "row3.label": "The confirmation",
          "row3.value": "The retreat proves it",
        },
      });
      mockUseReportData.mockReturnValue(response);

      const { container } = render(<ReportPage />);

      expect(container.querySelector("#challenges_in_partnership")!.textContent).toContain(
        "The Retreat Loop"
      );
    });

    it("leaves ?v3=1 on V2's section even when the view is there", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      mockUseReportData.mockReturnValue(withChapter(false));

      const { container } = render(<ReportPage />);

      expect(container.querySelector(".rv4-cip")).toBeNull();
      expect(container.querySelector("#challenges_in_partnership")).toHaveClass("rv3-chapter");
    });
  });

  // Figma 304:281 (305:217 locked) — the Report 3.0 Fantasy vs. Reality chapter opens
  // Part VI wherever the archetype on screen has one written; today that is Spark
  // Seeker. Every other reader keeps V2's section.
  describe("V4 — Fantasy vs. Reality opens Part VI", () => {
    const FVR = "typical_sexual_fantasy_amp_practice_tendencies";

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    const precedes = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    const withChapter = (locked: boolean) => {
      const response = buildSuccessResponse();
      const article = REPORT_V4_LEARN_MORE[FVR]!;
      Object.assign(response.data as Record<string, unknown>, {
        primaryArchetype: "Spark Seeker",
        percentages: { "Spark Seeker": 63, "Explorer of Edges": 37 },
        fantasy: buildFantasy("Spark Seeker", { locked }),
        fantasyArticle: { article: splitArticleForReader(article, locked), locked },
      });
      return response;
    };

    it("draws the Report 3.0 chapter, open, under the Part 6 heading", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(false));

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector(`#${FVR}`)!;
      expect(container.querySelectorAll(`#${FVR}`)).toHaveLength(1);
      expect(chapter).toHaveClass("rv4-chapter");
      expect(chapter).not.toHaveClass("rv3-chapter");
      expect(chapter).toHaveClass("is-open");
      expect(chapter.querySelector(".rv4-chapter__name")!.textContent).toBe("Fantasy vs. Reality");
      expect(chapter.querySelector(".rv4-fvr")).not.toBeNull();
      expect(chapter.querySelector(".rv4-fvt")).not.toBeNull();
      // V2's section, map and tables, is not there.
      expect(chapter.querySelector(".report-practice-table")).toBeNull();
      // 1:1146 — the 44px between the Part VI heading and its first chapter.
      expect(chapter.previousElementSibling?.getAttribute("data-node-id")).toBe("1:1146");
      const heading = [...container.querySelectorAll(".rv4-part")].find(
        (h) => h.querySelector(".rv4-part__eyebrow")?.textContent === "Part 6"
      )!;
      expect(precedes(heading, chapter)).toBe(true);
    });

    it("closes on the practice card, then 'Go deeper & learn more'", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(false));

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector(`#${FVR}`)!;
      const body = chapter.querySelector(".rv4-chapter__body")!;
      expect(body.querySelector(":scope > .rv4-fvr + .rv4-try")).not.toBeNull();
      expect(body.querySelector(":scope > .rv4-try + .rv4-learn")).not.toBeNull();
    });

    it("unlocks through its own full-report gate", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(true));

      const { container } = render(<ReportPage />);
      await user.click(container.querySelector<HTMLElement>(".rv4-fvr__gate")!);

      expect(vi.mocked(analytics.trackLockIconClicked)).toHaveBeenCalledWith(
        expect.objectContaining({ section_id: FVR, plan_needed: "full_report" })
      );
    });

    it("opens the paywall from the table's lock too", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(true));

      const { container } = render(<ReportPage />);
      await user.click(
        container.querySelector<HTMLElement>(`#${FVR} .rv4-fvt__lock .rv4-lockbadge`)!
      );

      expect(vi.mocked(analytics.trackLockIconClicked)).toHaveBeenCalledWith(
        expect.objectContaining({ section_id: FVR })
      );
    });

    it("keeps V2's section for an archetype with no Report 3.0 chapter", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector(`#${FVR}`)!;
      // V3Chapter draws V2's section; under V4 its root is `.rv4-chapter` alone (review
      // 27.09: the frozen 3.0 restyle keyed on `.rv3-chapter`), its body still V3's.
      expect(chapter).toHaveClass("rv4-chapter");
      expect(chapter).not.toHaveClass("rv3-chapter");
      expect(chapter.querySelector(".rv3-chapter__body")).not.toBeNull();
      expect(chapter.querySelector(".rv4-fvr")).toBeNull();
    });

    // The V4 head names the chapter "Fantasy vs. Reality"; V2's section names itself
    // to the feedback buttons, which a screen reader reads out.
    it("names V2's section 'Fantasy vs. Reality' to its feedback buttons, and ?v3=1 keeps its title", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const v4 = render(<ReportPage />);
      expect(
        v4.container.querySelector(`#${FVR} [aria-label="This resonates: Fantasy vs. Reality"]`)
      ).not.toBeNull();
      v4.unmount();

      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      const v3 = render(<ReportPage />);
      // Read back rather than matched in a selector: jsdom's selector engine takes the
      // "&" in the title for CSS nesting.
      const labels = [...v3.container.querySelectorAll(`#${FVR} [aria-label]`)].map((el) =>
        el.getAttribute("aria-label")
      );
      expect(labels).toContain("This resonates: Typical Sexual Fantasy & Practice Tendencies");
    });

    it("names the Report 3.0 chapter the same way", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withChapter(false));

      const { container } = render(<ReportPage />);

      expect(
        container.querySelector(`#${FVR} [aria-label="This resonates: Fantasy vs. Reality"]`)
      ).not.toBeNull();
    });

    it("leaves ?v3=1 on V2's section even where the chapter exists", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      mockUseReportData.mockReturnValue(withChapter(false));

      const { container } = render(<ReportPage />);

      expect(container.querySelector(`#${FVR}`)).toHaveClass("rv3-chapter");
      expect(container.querySelector(".rv4-fvr")).toBeNull();
    });
  });

  // WhatsApp, 26.09: Mark proposed locking "the other chapters" outright instead of
  // letting a paywalled reader open them into V2's preview; Marcus agreed ("Love
  // this", "Agree") and Mark closed it ("Let's do that then"). Under V4 a chapter the
  // reader has no access to is its head, its teaser and the gradient lock, and a tap
  // opens the paywall. Who is locked is the nav badges' answer. The four designed
  // chapters keep their own gates, and V2's previews where there is no V4 copy.
  // Marcus, 2026-10-05: anyone may share, and a recipient sees the report as its owner
  // does, locks included. Only the owner can unlock it, so a recipient's lock never prices.
  describe("free sharing — a recipient's locked report", () => {
    const FVR = "typical_sexual_fantasy_amp_practice_tendencies";
    const view = (viewMode: "owner" | "shared") => {
      const response = buildSuccessResponse();
      const article = REPORT_V4_LEARN_MORE[FVR]!;
      Object.assign(response.data as Record<string, unknown>, {
        viewMode,
        submissionId: 42,
        ownerFirstName: "Eman",
        // /api/report prices nothing for a shared viewer.
        ...(viewMode === "shared" ? { pricingQuotes: null } : {}),
        primaryArchetype: "Spark Seeker",
        percentages: { "Spark Seeker": 63, "Explorer of Edges": 37 },
        fantasy: buildFantasy("Spark Seeker", { locked: true }),
        fantasyArticle: { article: splitArticleForReader(article, true), locked: true },
      });
      return response;
    };

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("opens the take-the-test screen from a lock, uncounted as intent to pay", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(view("shared"));

      const { container } = render(<ReportPage />);
      await user.click(container.querySelector<HTMLElement>(".rv4-fvr__gate")!);

      const modal = container.querySelector(".report-pricing-modal")!;
      expect(modal).toHaveAttribute("data-state", "open");
      expect(modal).toHaveAttribute("data-variant", "recipient");
      expect(
        within(modal as HTMLElement).getByRole("link", { name: "Take the Free Test" })
      ).toHaveAttribute("href", "/survey");
      expect(vi.mocked(analytics.trackLockIconClicked)).not.toHaveBeenCalled();
      expect(mockTrackPaywallInitiated).not.toHaveBeenCalled();
      expect(mockStartReportCheckout).not.toHaveBeenCalled();
    });

    it("shows the owner the paygate from the same lock", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(view("owner"));

      const { container } = render(<ReportPage />);
      await user.click(container.querySelector<HTMLElement>(".rv4-fvr__gate")!);

      const modal = container.querySelector(".report-pricing-modal")!;
      expect(modal).toHaveAttribute("data-state", "open");
      // "default" or "offer", whichever this fixture's ladder makes it: a priced one.
      expect(modal).not.toHaveAttribute("data-variant", "recipient");
      expect(modal.querySelector(".rpg__tiers")).not.toBeNull();
      expect(vi.mocked(analytics.trackLockIconClicked)).toHaveBeenCalledWith(
        expect.objectContaining({ section_id: FVR })
      );
    });

    it("counts nothing a recipient does against the owner: no paywall ping, no events, no ratings", async () => {
      const user = userEvent.setup();
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
      mockGetReportSessionId.mockReturnValue("2f1c0b8e-3d4a-4c5b-8e6f-7a8b9c0d1e2f");
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(view("shared"));

      const { container } = render(<ReportPage />);
      await user.click(container.querySelector<HTMLElement>(".rv4-fvr__gate")!);

      expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/api/price"))).toBe(false);
      expect(vi.mocked(analytics.setReportSubmissionContext)).toHaveBeenLastCalledWith(null);
      expect(mockFeedbackIdentity).toHaveBeenLastCalledWith(null, null);
      fetchSpy.mockRestore();
    });

    it("counts the owner's, by the same lock", async () => {
      const user = userEvent.setup();
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
      mockGetReportSessionId.mockReturnValue("2f1c0b8e-3d4a-4c5b-8e6f-7a8b9c0d1e2f");
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(view("owner"));

      const { container } = render(<ReportPage />);
      await user.click(container.querySelector<HTMLElement>(".rv4-fvr__gate")!);

      await waitFor(() =>
        expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/api/price"))).toBe(true)
      );
      expect(vi.mocked(analytics.setReportSubmissionContext)).toHaveBeenLastCalledWith(42);
      expect(mockFeedbackIdentity).toHaveBeenLastCalledWith(
        "2f1c0b8e-3d4a-4c5b-8e6f-7a8b9c0d1e2f",
        null
      );
      fetchSpy.mockRestore();
    });

    it("gives a recipient no sticky unlock bar, and the owner one", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(view("shared"));
      const shared = render(<ReportPage />);
      expect(shared.container.querySelector(".report-sticky-unlock")).toBeNull();
      shared.unmount();

      mockUseReportData.mockReturnValue(view("owner"));
      const owner = render(<ReportPage />);
      expect(owner.container.querySelector(".report-sticky-unlock")).not.toBeNull();
    });

    // AP-Analytics' chapter reading is the owner's on Report 3.0: a recipient's reading,
    // or an older report's, would count under the owner's submission.
    it("saves the owner's chapter reading on Report 3.0, never a recipient's or an older report's", () => {
      const read = (params: string, viewMode: "owner" | "shared") => {
        vi.mocked(analytics.persistReportChapterStats).mockClear();
        chapterStats.enabled.length = 0;
        mockSearchParams.mockImplementation(() => new URLSearchParams(params));
        mockUseReportData.mockReturnValue(view(viewMode));
        const { container, unmount } = render(<ReportPage />);
        const closed = container.querySelector<HTMLElement>(
          '[data-chapter-action="open"][aria-expanded="false"]'
        );
        if (closed) fireEvent.click(closed);
        window.dispatchEvent(new Event("pagehide"));
        unmount();
        return {
          opened: closed !== null,
          saved: vi.mocked(analytics.persistReportChapterStats).mock.calls,
          on: chapterStats.enabled.at(-1),
        };
      };

      const owner = read("v4=1", "owner");
      expect(owner.on).toBe(true);
      expect(owner.opened).toBe(true);
      expect(owner.saved).toHaveLength(1);
      expect(Object.values(owner.saved[0]![0].chapters)).toContainEqual({ open: 1 });

      const shared = read("v4=1", "shared");
      expect(shared.on).toBe(false);
      expect(shared.opened).toBe(true);
      expect(shared.saved).toHaveLength(0);

      // No chapter there opens closed, so whether it would count shows only in the switch.
      const older = read("v2=1", "owner");
      expect(older.on).toBe(false);
      expect(older.saved).toHaveLength(0);
    });

    // Marcus, 09.10, with a recording from production: the bar's "Unlock Full Report →"
    // went straight to Stripe for the single report. It "should link first to the
    // selection of the plans vs directly to payment page", as every lock does.
    it("opens the plans from the sticky bar, and Stripe only from a plan", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = view("owner");
      // No ladder discount, so nothing else opens the plans on mount.
      for (const quote of Object.values(response.data.pricingQuotes!)) quote.discountStep = 0;
      mockUseReportData.mockReturnValue(response);

      const { container } = render(<ReportPage />);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      const bar = container.querySelector<HTMLElement>(".report-sticky-unlock--mobile")!;
      await user.click(within(bar).getByRole("button", { name: "Unlock full report" }));

      const modal = container.querySelector<HTMLElement>(".report-pricing-modal")!;
      expect(modal).toHaveAttribute("data-state", "open");
      expect(modal.querySelector(".rpg__tiers")).not.toBeNull();
      expect(mockStartReportCheckout).not.toHaveBeenCalled();
      expect(screen.queryByText(/taking you to secure checkout/i)).not.toBeInTheDocument();
      // The bar steps aside while the plans are open.
      expect(bar).toHaveAttribute("aria-hidden", "true");
      expect(vi.mocked(analytics.trackStickyUnlockClicked)).toHaveBeenCalledWith({
        variant: "mobile",
        archetype: "Spark Seeker",
      });

      await user.click(
        within(modal).getByRole("button", { name: /^only unlock my highest scoring report$/i })
      );
      await waitFor(() => expect(mockStartReportCheckout).toHaveBeenCalledTimes(1));
      expect(mockStartReportCheckout.mock.calls[0][0]).toMatchObject({
        plan: "full_report",
        archetype: "Spark Seeker",
      });
    });
  });

  describe("V4 — a chapter the reader has no access to is locked outright (review 26.09)", () => {
    const LIBIDO = "libido_challenges_in_relationships";
    const DESIGNED = [
      "typical_beliefs",
      "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
      "challenges_in_partnership",
      "typical_sexual_fantasy_amp_practice_tendencies",
    ];
    const withPlan = (plan: string | null) => {
      const response = buildSuccessResponse();
      (response.data as Record<string, unknown>).accessPlan = plan;
      return response;
    };
    const lockedIds = (container: HTMLElement) =>
      [...container.querySelectorAll(".rv4-chapter.is-locked")].map((c) => c.id);

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("draws a locked chapter as its head, teaser and lock, with no V2 preview", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan(null));

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector(`#${LIBIDO}`)!;
      expect(chapter).toHaveClass("rv4-chapter", "is-locked");
      expect(chapter.querySelector(".rv4-chapter__lock")).not.toBeNull();
      expect(chapter.querySelector(".rv4-chapter__teaser")).not.toBeNull();
      expect(chapter.querySelector(".report-premium-overlay")).toBeNull();
      expect(chapter.querySelector(".rv3-chapter__body")).toBeNull();
    });

    it("opens the paywall for the chapter tapped", async () => {
      const user = userEvent.setup();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan(null));

      const { container } = render(<ReportPage />);
      await user.click(container.querySelector<HTMLElement>(`#${LIBIDO} .rv4-chapter__button`)!);

      expect(vi.mocked(analytics.trackLockIconClicked)).toHaveBeenCalledWith(
        expect.objectContaining({ section_id: LIBIDO, plan_needed: "full_report" })
      );
    });

    it("locks Reward System, and never the free Other Archetypes or a designed chapter", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan(null));

      const { container } = render(<ReportPage />);

      expect([...REPORT_V4_DESIGNED_CHAPTER_IDS].sort()).toEqual([...DESIGNED].sort());
      const locked = lockedIds(container);
      expect(locked).toContain("biochemical_reward_system_dynamics");
      expect(locked).toContain("power_orientation");
      expect(locked).not.toContain("constellation");
      for (const id of DESIGNED) expect(locked).not.toContain(id);
      // The fixture sends no V4 chapter, as for a name with no V4 copy: its designed
      // chapters open into V2's own locked preview, as before.
      const beliefs = container.querySelector("#typical_beliefs")!;
      expect(beliefs.querySelector("[aria-expanded]")).not.toBeNull();
      expect(beliefs.querySelector(".rv3-chapter__body")).not.toBeNull();
    });

    it("locks only what Essentials leaves out", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan("essentials"));

      const { container } = render(<ReportPage />);

      const locked = lockedIds(container);
      expect(locked).toContain(LIBIDO);
      expect(locked).toContain("power_orientation");
      // Of Essentials' chapters V4 still carries Attachment Style (and the designed two);
      // Core Insecurities and Confidence Level left it with the slimmed report (16.10).
      expect(locked).not.toContain("attachment_style");
      expect(container.querySelector("#attachment_style [aria-expanded]")).not.toBeNull();
    });

    it("draws none of the three chapters the slimmed report took out (16.10)", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      for (const plan of [null, "essentials", "full_report"]) {
        mockUseReportData.mockReturnValue(withPlan(plan));
        const { container, unmount } = render(<ReportPage />);
        for (const id of ["core_insecurities", "confidence_level", "arousal_style"]) {
          expect(container.querySelector(`#${id}`), `${plan} ${id}`).toBeNull();
          expect(container.querySelector(`a[href="#${id}"]`), `${plan} ${id}`).toBeNull();
        }
        unmount();
      }
    });

    it("locks nothing for a full-report reader", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan("full_report"));

      const { container } = render(<ReportPage />);

      expect(lockedIds(container)).toEqual([]);
    });

    it("leaves ?v3=1 on V2's preview", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v3=1"));
      mockUseReportData.mockReturnValue(withPlan(null));

      const { container } = render(<ReportPage />);

      expect(container.querySelector(".is-locked")).toBeNull();
      expect(container.querySelector(`#${LIBIDO} .report-premium-overlay`)).not.toBeNull();
    });

    // The nav's three tiers (28.09 sync; Mark's 961:333, 29.09): free, open to this
    // reader — the gradient padlock — and locked. The sidebar is always in the DOM.
    const tiers = (container: HTMLElement) =>
      new Map(
        [...container.querySelectorAll<HTMLElement>(".report-sidebar__item")].map((a) => [
          a.getAttribute("href")!.slice(1),
          a.dataset.access,
        ])
      );

    it("badges the nav in three tiers for a reader with no plan, as 961:333 draws them", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan(null));

      const { container } = render(<ReportPage />);
      const tier = tiers(container);

      for (const id of ["introduction", "what_shaped_this_report"]) {
        expect(tier.get(id), id).toBe("free");
      }
      // Its card half veiled and its Summary locked until the EUR 1.99: partly open, as the
      // pre-report map draws it (Eman, 27.10).
      expect(tier.get("core_archetype")).toBe("unlocked");
      // The four designed chapters open, in part, to every reader.
      for (const id of DESIGNED) expect(tier.get(id), id).toBe("unlocked");
      for (const id of ["power_orientation", LIBIDO, "biochemical_reward_system_dynamics"]) {
        expect(tier.get(id), id).toBe("locked");
      }
      // Other Archetypes opens for everyone (above), so its badge says so.
      expect(tier.get("constellation")).toBe("free");
      // The chapters the nav calls locked are the ones the page locks.
      const lockedInNav = [...tier].filter(([, t]) => t === "locked").map(([id]) => id);
      expect(lockedIds(container).sort()).toEqual(lockedInNav.sort());
    });

    it("says IN FULL on the Core Archetype once the EUR 1.99 has opened it (Eman, 27.10)", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = withPlan(null);
      (response.data as Record<string, unknown>).initialUnlock = true;
      mockUseReportData.mockReturnValue(response);

      const { container } = render(<ReportPage />);
      const tier = tiers(container);

      expect(tier.get("core_archetype")).toBe("free");
      expect(
        container.querySelector('.report-sidebar__item[href="#core_archetype"] .report-nav-badge')
          ?.textContent
      ).toBe("In full");
      // Nothing else moves: the EUR 1.99 is not a plan.
      expect(tier.get("power_orientation")).toBe("locked");
      for (const id of DESIGNED) expect(tier.get(id), id).toBe("unlocked");
    });

    // V4 sends the card and the Summary half-locked (`locked`) until they are opened: the
    // row reads the server's own verdict, so it can never disagree with the page.
    it("reads the Core Archetype's tier off the card and Summary the server sent", async () => {
      const { buildArchetypeCard } = await import("@/data/report3-archetype-card");
      const { buildSummary } = await import("@/data/report3-summary");
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      for (const locked of [true, false]) {
        const response = withPlan(null);
        const data = response.data as Record<string, unknown>;
        data.archetypeCard = buildArchetypeCard("Emotional Voyeur", { locked });
        data.summaryChapter = buildSummary("Emotional Voyeur", { locked });
        expect(data.archetypeCard, "card copy for the fixture's archetype").not.toBeNull();
        mockUseReportData.mockReturnValue(response);
        const { container, unmount } = render(<ReportPage />);
        expect(tiers(container).get("core_archetype"), `locked ${locked}`).toBe(
          locked ? "unlocked" : "free"
        );
        unmount();
      }
    });

    // Sync 23.10 (Mark, Marcus, Fatih): a reader who owns the whole report sees no FREE
    // chip and no padlock, and every title bold.
    it("gives a full-report reader a nav that is all theirs: no chips, no padlocks", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan("full_report"));

      const { container } = render(<ReportPage />);
      const tier = tiers(container);

      expect(new Set(tier.values())).toEqual(new Set(["unlocked"]));
      expect(tier.get("introduction")).toBe("unlocked");
      expect(tier.get("power_orientation")).toBe("unlocked");
      expect(container.querySelector(".report-sidebar .report-nav-badge")).toBeNull();
    });

    it("opens what Essentials opens, and locks the rest", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withPlan("essentials"));

      const { container } = render(<ReportPage />);
      const tier = tiers(container);

      expect(tier.get("attachment_style")).toBe("unlocked");
      expect(tier.get(LIBIDO)).toBe("locked");
      expect(tier.get("power_orientation")).toBe("locked");
      for (const id of DESIGNED) expect(tier.get(id), id).toBe("unlocked");
    });
  });

  describe("V4 — listening to a chapter", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    /** The address the Summary's recording is asked for at, or null where none is offered. */
    async function askedFor(
      query: string,
      { token, ...data }: Record<string, unknown> & { token?: string } = {}
    ) {
      const { buildSummary } = await import("@/data/report3-summary");
      let asked: string | null = null;
      class FakeAudio extends EventTarget {
        constructor(src: string) {
          super();
          asked = src;
        }
        play = async () => undefined;
        pause = () => undefined;
        load = () => undefined;
        removeAttribute = () => undefined;
      }
      vi.stubGlobal("Audio", FakeAudio);
      mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      const response = buildSuccessResponse();
      Object.assign(response.data, {
        accessPlan: "full_report",
        summaryChapter: buildSummary("Emotional Voyeur"),
        chapterAudio: { summary: 131 },
        ...data,
      });
      mockUseReportData.mockReturnValue(response);
      render(<ReportPage token={token} />);
      const listen = screen.queryByRole("button", { name: /^Listen 2 min/, hidden: true });
      if (listen) fireEvent.click(listen);
      return asked;
    }
    const address = (query: string) =>
      `/api/report/audio?archetype=emotional-voyeur&${query}&sectionId=summary`;

    it("asks for it with the reader's link, the one the server names, or as a preview", async () => {
      expect(await askedFor("v4=1", { token: TREATMENT_TOKEN })).toBe(
        address(`token=${TREATMENT_TOKEN}`)
      );
      cleanup();
      expect(await askedFor("v4=1", { ownerToken: "rpt_the_owners_own_link" })).toBe(
        address("token=rpt_the_owners_own_link")
      );
      cleanup();
      expect(await askedFor("v4=1&preview=1")).toBe(address("preview=1"));
    });

    it("offers none without a link, a recording, or the archetype it belongs to", async () => {
      expect(await askedFor("v4=1")).toBeNull();
      cleanup();
      expect(
        await askedFor("v4=1", { token: TREATMENT_TOKEN, chapterAudio: undefined })
      ).toBeNull();
      cleanup();
      // A chapter whose head stays on the page whoever its words belong to.
      const chapter = { token: TREATMENT_TOKEN, chapterAudio: { power_orientation: 131 } };
      expect(await askedFor("v4=1", chapter)).toContain("sectionId=power_orientation");
      cleanup();
      expect(
        await askedFor("v4=1", { ...chapter, contentArchetype: "Explorer of Edges" })
      ).toBeNull();
    });
  });

  // Marcus, 27.10: at the bottom of his report he opened another archetype's report, and
  // its Core Archetype heading still read "The following archetype is your core archetype".
  describe("V4 — another of the reader's archetypes is never called their core one", () => {
    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    /** An all-reports reader whose core is Emotional Voyeur, on Spark Seeker or on their own. */
    const showing = async (slug: string | null) => {
      const { buildArchetypeCard } = await import("@/data/report3-archetype-card");
      const viewed = slug ? "Spark Seeker" : "Emotional Voyeur";
      mockSearchParams.mockImplementation(
        () => new URLSearchParams(slug ? `v4=1&archetype=${slug}` : "v4=1")
      );
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        accessPlan: "all_reports",
        unlockedArchetypes: ["Emotional Voyeur", "Spark Seeker"],
        archetypeTiers: { "Emotional Voyeur": "full_report", "Spark Seeker": "full_report" },
        contentArchetype: viewed,
        archetypeCard: buildArchetypeCard(viewed),
      });
      mockUseReportData.mockReturnValue(response);
      return render(<ReportPage />).container;
    };
    const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const navRow = (page: HTMLElement) =>
      text(page.querySelector('.report-sidebar__item[href="#core_archetype"]'));

    it("says so over one of the others, and names the core one", async () => {
      const page = await showing("spark-seeker");

      expect(text(page.querySelector(".rv4-corehead__title"))).toBe("Another Archetype");
      const lede = text(page.querySelector(".rv4-corehead__lede"));
      expect(lede).toContain("You are reading one of your other archetypes.");
      expect(lede).toContain("the highest probability match of all 14 - is Emotional Voyeur.");
      expect(lede).not.toContain("The following archetype is your core archetype");
      expect(
        page.querySelector('[aria-label="Spark Seeker — one of your other archetypes"]')
      ).not.toBeNull();
      expect(navRow(page)).toContain("Another Archetype");
      expect(navRow(page)).not.toContain("Core Archetype");
    });

    it("keeps the frame's copy over the reader's own core archetype", async () => {
      const page = await showing(null);

      expect(text(page.querySelector(".rv4-corehead__title"))).toBe("Core Archetype");
      expect(text(page.querySelector(".rv4-corehead__lede"))).toBe(
        "The following archetype is your core archetype - the highest probability match of all 14."
      );
      expect(
        page.querySelector('[aria-label="Emotional Voyeur — your core archetype"]')
      ).not.toBeNull();
      expect(navRow(page)).toContain("Core Archetype");
    });
  });

  // Review 24.09: "the top part is dark on my iPhone (the background to the time and
  // battery)". Safari 15-18 tints the status bar from `theme-color`, and without one it
  // keeps the site's dark shell (#0b0613) it painted while the report was loading.
  // Final review 26.09: the API built V4's chapters for every request, handing the
  // default report's locked readers paid copy they are never shown. The page says
  // when it is V4, and the API builds them only then.
  // Review 27.09, Mark: "For the unlocked version, any chance we can show the report 2.0
  // version in the other chapters that we don't open by default. Please make sure that
  // the practical and learn more elements are according to the new design."
  describe("V4 — the Report 2.0 chapters open on V4's Try this and Go deeper cards", () => {
    const POWER = {
      "edu.eyebrow": "Learn: leading and yielding",
      "edu.teaser": "In sex, one person usually sets the pace.",
      "edu.body.p1": "Leading: setting the pace.",
      "learn.eyebrow": "What you will learn",
      "learn.body": "Where you sit between leading and yielding.",
      takeaway: "Power works on you as play.",
      locked: false,
    };
    const INSECURITIES = {
      "practical.label": "Working with your sensitivity: three moves",
      "practical.teaser": "Three small moves.",
      "practical.line1": "1. Name it.",
      "learn.eyebrow": "What you will learn",
      "learn.body": "What sexual insecurity is.",
      locked: false,
    };
    // Initiation Style: a 2.0 practice chapter V4 still carries (Insecurities left it,
    // 16.10). V2 and V3 keep Insecurities, and its own panel below.
    const INITIATION = {
      "practical.label": "The fix: one conversation",
      "practical.teaser": "One small conversation.",
      "practical.line1": "1. Ask it.",
      "learn.eyebrow": "What you will learn",
      "learn.body": "How you start.",
      locked: false,
    };
    const withCopies = (
      plan: string | null = "full_report",
      extra: Record<string, unknown> = {}
    ) => {
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        accessPlan: plan,
        powerCopy: POWER,
        insecuritiesCopy: INSECURITIES,
        initiationCopy: INITIATION,
        ...extra,
      });
      return response;
    };

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("opens Power on 2.0's card, then Go deeper where 2.0's 'Learn:' panel was", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withCopies());

      const { container } = render(<ReportPage />);

      const power = container.querySelector("#power_orientation")!;
      expect(power.querySelector(".report-power__card")).not.toBeNull();
      expect(power.querySelector(".report-power__details")).toBeNull();
      const learn = power.querySelector(".rv4-chapter__extras .rv4-learn")!;
      expect(learn.querySelector(".rv4-learn__label")!.textContent).toBe("Learn More & Go Deeper");
      expect(learn.textContent).toContain(POWER["edu.teaser"]);
      const inner = power.querySelector(".rv3-chapter__body-inner")!;
      expect([...inner.children].map((el) => el.className.split(" ")[0])).toEqual([
        "report-power",
        "rv4-chapter__extras",
        "rv4-rating",
      ]);
    });

    it("gives Initiation Style a Try this card, its 2.0 label for the eyebrow", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withCopies());

      const { container } = render(<ReportPage />);

      const chapter = container.querySelector("#initiation_style")!;
      const practice = chapter.querySelector(".rv4-chapter__extras .rv4-try")!;
      expect(practice.querySelector(".rv4-try__label")!.textContent).toBe(
        "Try This & See What Shifts"
      );
      expect(practice.querySelector(".rv4-try__eyebrow")!.textContent).toBe(
        INITIATION["practical.label"]
      );
    });

    it("keeps 2.0's own panels, and no V4 card, under ?v2=1 and ?v3=1", () => {
      for (const query of ["v2=1", "v3=1"]) {
        mockSearchParams.mockImplementation(() => new URLSearchParams(query));
        mockUseReportData.mockReturnValue(withCopies());
        const { container, unmount } = render(<ReportPage />);
        expect(container.querySelector(".report-power__details"), query).not.toBeNull();
        expect(container.querySelector(".report-insecurities__details"), query).not.toBeNull();
        expect(container.querySelector(".rv4-chapter__extras"), query).toBeNull();
        unmount();
      }
    });

    it("keeps a locked 2.0 section's own panel, which opens the paywall, and makes it no card", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(
        withCopies(null, {
          beliefsCopy: {
            "edu.eyebrow": "Learn: where beliefs come from",
            "edu.teaser": "Beliefs form early.",
            "learn.body": "Where your beliefs came from.",
            keep: [],
            loosen: [],
            locked: true,
          },
        })
      );

      const { container } = render(<ReportPage />);

      // Typical Beliefs never locks outright: this archetype opens V2's locked preview.
      const beliefs = container.querySelector("#typical_beliefs")!;
      expect(beliefs.querySelector(".report-beliefs__details")).not.toBeNull();
      expect(beliefs.querySelector(".rv4-chapter__extras")).toBeNull();
    });

    it("hands over no card while the payload is still another archetype's", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(
        withCopies("full_report", { contentArchetype: "Spark Seeker" })
      );

      const { container } = render(<ReportPage />);

      expect(container.querySelector(".rv4-chapter__extras")).toBeNull();
    });
  });

  describe("V4 — asks the API for its chapters, and nothing else does (final review 26.09)", () => {
    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });
    const lastRequest = () => mockUseReportData.mock.calls.at(-1)?.[0] as { v4?: boolean };

    it("tells the data hook when the page is V4", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      render(<ReportPage />);
      expect(lastRequest().v4).toBe(true);
    });

    // Report 3.0 is the default, so a bare URL asks too; only an older report by name does not.
    it("tells it on a bare URL, the default", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams());
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      render(<ReportPage />);
      expect(lastRequest().v4).toBe(true);
    });

    it.each(["v4=0", "v2=1", "v3=1"])("does not on %j", (query) => {
      mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      render(<ReportPage />);
      expect(lastRequest().v4).toBe(false);
    });
  });

  // Mark, 28.09: "can we take out the 'what you will learn' text sections from the V2
  // report chapters." Growth has no card, so its copy reached it without the mapper.
  describe("V4 — the 2.0 chapters open without 'What you will learn'", () => {
    const GROWTH = {
      locked: false,
      "learn.eyebrow": "What you will learn",
      "learn.body": "The shifts that move you forward.",
    };
    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });
    const withGrowth = () => {
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        accessPlan: "full_report",
        growthCopy: GROWTH,
      });
      return response;
    };
    const learnIn = (root: HTMLElement) =>
      root
        .querySelector("#typical_growth_potentials_for_the_core_archetype")
        ?.querySelector('[class$="__learn-body"]') ?? null;

    it("drops it from Growth, a chapter with no card, under ?v4=1", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(withGrowth());
      const { container } = render(<ReportPage />);
      expect(
        container.querySelector("#typical_growth_potentials_for_the_core_archetype")
      ).not.toBeNull();
      expect(learnIn(container)).toBeNull();
    });

    it("keeps it under ?v2=1", () => {
      mockUseReportData.mockReturnValue(withGrowth());
      const { container } = render(<ReportPage />);
      expect(learnIn(container)).not.toBeNull();
    });
  });

  // Sync 28.09 (Notion: "Take out the end of the report summary - 'Where this leaves
  // you'"): hardly anyone scrolls that far, and its points belong in the chapters.
  describe("V4 — the report ends without 'Where this leaves you'", () => {
    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("drops the closing note under ?v4=1", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const { container } = render(<ReportPage />);
      expect(container.querySelector(".report-closing")).toBeNull();
    });

    it("keeps it everywhere else", () => {
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      const { container } = render(<ReportPage />);
      expect(container.querySelector(".report-closing")).not.toBeNull();
    });
  });

  // Fatih, 27.09: "the entire page is laggy". The chapter the nav marks as current
  // changes some twenty times down the page. As state on ReportExperience, every change
  // re-rendered the whole report — ~120ms each on the dev server, and more once the
  // Report 2.0 chapters carried their content — though only the two navs read it.
  describe("the scroll-spy", () => {
    let scrollY = 0;
    // After mount, every anchor past `pivot` sits `grown` px further down.
    let grown = 0;
    let pivot = Infinity;
    let rects: { mockRestore: () => void } | null = null;
    // Frames queue and run one batch at a time: some of the page's frame loops
    // schedule their next frame from inside the last.
    let frames: FrameRequestCallback[] = [];
    const nextFrame = () => {
      const due = frames;
      frames = [];
      due.forEach((cb) => cb(0));
    };

    beforeEach(() => {
      scrollY = 0;
      grown = 0;
      pivot = Infinity;
      frames = [];
      Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
      // Every nav anchor sits 1000px below the one before it (V4's nav: these are V4's).
      rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element
      ) {
        const i = REPORT_V4_NAV_IDS.indexOf(this.id);
        const top = (i < 0 ? 0 : i * 1000 + (i > pivot ? grown : 0)) - scrollY;
        return {
          top,
          bottom: top + 10,
          left: 0,
          right: 10,
          width: 10,
          height: 10,
          x: 0,
          y: top,
          toJSON: () => ({}),
        } as DOMRect;
      });
      vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
      vi.stubGlobal("cancelAnimationFrame", () => {});
    });

    afterEach(() => {
      rects?.mockRestore();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("moves the nav's highlight without rendering the report again", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      (response.data as Record<string, unknown>).accessPlan = "full_report";
      mockUseReportData.mockReturnValue(response);
      render(<ReportPage />);

      const current = () =>
        screen
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "location")
          .map((link) => link.getAttribute("href"));
      // A chapter halfway down that the page draws and the sidebar lists.
      const listed = REPORT_V4_NAV_IDS.filter(
        (id) => document.getElementById(id) && document.querySelector(`a[href="#${id}"]`)
      );
      expect(listed.length).toBeGreaterThan(6);
      const target = listed[Math.floor(listed.length / 2)]!;
      expect(current()).not.toEqual([`#${target}`]);

      const before = v3ChapterRenders.count;
      expect(before).toBeGreaterThan(0);
      scrollY = REPORT_V4_NAV_IDS.indexOf(target) * 1000 + 50;
      act(() => {
        fireEvent.scroll(window);
        nextFrame();
      });

      expect(current()).toEqual([`#${target}`]);
      expect(v3ChapterRenders.count).toBe(before);
    });

    // Found in the lag round (27.09): the tops were measured once, at mount, and the page
    // keeps growing after that — Typical Beliefs' rows as they turn (~759px), a chapter
    // opening, the fonts landing. The highlight ran ahead of the reader: at Attachment it
    // lit Love Language. `staging` did the same.
    it("follows the chapters where they are now, after the page above them grows", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      (response.data as Record<string, unknown>).accessPlan = "full_report";
      mockUseReportData.mockReturnValue(response);
      render(<ReportPage />);

      const current = () =>
        screen
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "location")
          .map((link) => link.getAttribute("href"));
      const listed = REPORT_V4_NAV_IDS.filter(
        (id) => document.getElementById(id) && document.querySelector(`a[href="#${id}"]`)
      );
      // Halfway down, with the next anchor on the page too: measured at mount, the
      // grown page would light that one instead.
      const target = listed.find(
        (id, k) =>
          k >= listed.length / 2 &&
          document.getElementById(REPORT_V4_NAV_IDS[REPORT_V4_NAV_IDS.indexOf(id) + 1] ?? "")
      )!;
      expect(target).toBeDefined();

      // Everything past the second anchor moves 1759px down, with no resize to tell.
      pivot = REPORT_V4_NAV_IDS.indexOf(listed[1]!);
      grown = 1759;
      scrollY = REPORT_V4_NAV_IDS.indexOf(target) * 1000 + grown + 50;
      act(() => {
        fireEvent.scroll(window);
        nextFrame();
      });

      expect(current()).toEqual([`#${target}`]);
    });

    // Report 3.0 lands a chapter 144px down, under its floating chrome. At the old 90px
    // line the next scroll lit the chapter before it, often off screen by then (desktop
    // sweep, 2026-10-06).
    it("keeps a chapter lit that sits where a nav jump lands it, 144px down", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      (response.data as Record<string, unknown>).accessPlan = "full_report";
      mockUseReportData.mockReturnValue(response);
      render(<ReportPage />);

      const current = () =>
        screen
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "location")
          .map((link) => link.getAttribute("href"));
      const listed = REPORT_V4_NAV_IDS.filter(
        (id) => document.getElementById(id) && document.querySelector(`a[href="#${id}"]`)
      );
      const target = listed[Math.floor(listed.length / 2)]!;

      scrollY = REPORT_V4_NAV_IDS.indexOf(target) * 1000 - 144;
      act(() => {
        fireEvent.scroll(window);
        nextFrame();
      });

      expect(current()).toEqual([`#${target}`]);
    });

    // Mark's 961:333 lists Part 1 · Welcome: at the top of the page the nav names the
    // Introduction, not Core Archetype two chapters further down, and scrolling on
    // lights "What shaped this report" as it passes.
    it("lights the Introduction at the top of V4's page, then the Welcome's second chapter", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      (response.data as Record<string, unknown>).accessPlan = "full_report";
      mockUseReportData.mockReturnValue(response);
      render(<ReportPage />);

      const current = () =>
        screen
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "location")
          .map((link) => link.getAttribute("href"));
      expect(document.getElementById("introduction")).not.toBeNull();
      expect(document.getElementById("what_shaped_this_report")).not.toBeNull();
      expect(current()).toEqual(["#introduction"]);

      scrollY = REPORT_V4_NAV_IDS.indexOf("what_shaped_this_report") * 1000 + 50;
      act(() => {
        fireEvent.scroll(window);
        nextFrame();
      });
      expect(current()).toEqual(["#what_shaped_this_report"]);
    });
  });

  describe("V4 status bar", () => {
    const themeColor = () =>
      document.head.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null;

    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    it("declares a white theme-color for ?v4=1 from the loading screen on", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue({ data: null, status: "loading", error: null });

      render(<ReportPage />);

      expect(themeColor()).toBe("#ffffff");
    });

    it("keeps it on the rendered report, however the flag is spelled", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=true"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      render(<ReportPage />);

      expect(themeColor()).toBe("#ffffff");
    });

    it("leaves V1, V2 and V3 without one", () => {
      for (const qs of ["v4=0", "v2=1", "v3=1"]) {
        mockSearchParams.mockImplementation(() => new URLSearchParams(qs));
        mockUseReportData.mockReturnValue(buildSuccessResponse());

        const { unmount } = render(<ReportPage />);

        expect(themeColor(), qs || "default").toBeNull();
        unmount();
      }
    });
  });
  // The pay pop-up on a phone (Report 3.0). jsdom lays every element out at the top, so the
  // trigger counts as reached on mount; discountStep 0 keeps the 24h ladder's own auto-open
  // out of the way. Its 50/50 test against no pop-up (report_popup_2026_10) ended on
  // 7 Dec 2026 with the pop-up kept for everyone.
  describe("V4 — the pay pop-up", () => {
    afterEach(() => {
      vi.useRealTimers();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    function lockedV4(submissionId: number | null = 2063) {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      for (const quote of Object.values(response.data.pricingQuotes!)) quote.discountStep = 0;
      mockUseReportData.mockReturnValue({ ...response, data: { ...response.data, submissionId } });
    }

    it("opens the pop-up 1.6s after the reader reaches its point, and logs no test arm", () => {
      vi.useFakeTimers();
      vi.mocked(analytics.trackExperimentExposure).mockClear();
      lockedV4(2101);

      render(<ReportPage />);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1700));

      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(vi.mocked(analytics.trackExperimentExposure)).not.toHaveBeenCalled();
    });

    // Backing out of Stripe reloads the report, and `?anchor` puts the reader back past
    // the pop-up point: it opened again ~2s after they had declined it. It is held to one
    // per submission per tab session.
    it("offers it once per tab session, not again after a reload", () => {
      vi.useFakeTimers();
      lockedV4(2102);

      const first = render(<ReportPage />);
      act(() => vi.advanceTimersByTime(1700));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      first.unmount();

      // The reload: a new page in the same tab.
      render(<ReportPage />);
      act(() => vi.advanceTimersByTime(3000));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("still makes its one offer where the browser refuses storage (private mode)", () => {
      vi.useFakeTimers();
      const refuse = () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      };
      vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse });
      lockedV4(2103);

      render(<ReportPage />);
      act(() => vi.advanceTimersByTime(1700));

      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    /** A window from 700px wide. */
    const stubDesktop = () =>
      vi.stubGlobal(
        "matchMedia",
        vi.fn().mockImplementation((query: string) => ({
          matches: query === "(min-width: 700px)",
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }))
      );

    // Mark, desktop review 01.10: "Take out the Paywall Pop up that currently triggers at
    // Challenges in Partnerships". Fatih: desktop only, from 700px; phones keep it.
    it("opens nothing on a desktop, from 700px", () => {
      vi.useFakeTimers();
      stubDesktop();
      lockedV4(2104);

      render(<ReportPage />);
      act(() => vi.advanceTimersByTime(3000));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // The arrival is still the Slack journey's "Paywall hit": /api/price hears of it on a
    // desktop too, though nothing opens. (The first offer card's observer never fires
    // here, and no modal opens, so the ping can only come from the pop-up point.)
    it("still reports reaching the paywall on a desktop", () => {
      vi.useFakeTimers();
      const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
      vi.stubGlobal("fetch", fetchSpy);
      stubDesktop();
      lockedV4(2105);

      render(<ReportPage token={TREATMENT_TOKEN} />);
      act(() => vi.advanceTimersByTime(3000));

      const pings = fetchSpy.mock.calls.filter(([url]) => url === "/api/price");
      expect(pings).toHaveLength(1);
      expect(pings[0]![1]).toMatchObject({ method: "POST" });
      expect(JSON.parse(String(pings[0]![1].body))).toEqual({ token: TREATMENT_TOKEN });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  // Fatih, 03.10: each archetype's own colours. The live root is the only place a V4 reader
  // gets the inks, so the page is what this pins.
  describe("V4 — the guided tour on the first open", () => {
    const TOUR_TOKEN = "rpt_guided_tour";
    /** The record of the report these cases open (`tourV4`'s submission). */
    const TOUR_KEY = guidedTourKey(3011);
    let rects: { mockRestore: () => void } | null = null;

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
          "requestAnimationFrame",
          "cancelAnimationFrame",
          "performance",
          "Date",
        ],
      });
      // This report's first open.
      window.localStorage.removeItem(TOUR_KEY);
      // The reader has answered the cookie banner, and is at the top of the page.
      document.cookie = "cookieyes-consent=consent:yes,action:yes; path=/";
      Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
      // jsdom lays nothing out: every element gets a box, so the tour finds its controls.
      rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        () =>
          ({
            top: 300,
            bottom: 334,
            left: 20,
            right: 140,
            width: 120,
            height: 34,
            x: 20,
            y: 300,
            toJSON: () => ({}),
          }) as DOMRect
      );
      vi.mocked(analytics.trackTourStarted).mockClear();
      vi.mocked(analytics.trackTourReplayed).mockClear();
    });

    afterEach(() => {
      rects?.mockRestore();
      vi.useRealTimers();
      document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
      document.cookie = "loveiq_probe=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    /** A locked V4 reader, with nothing opening by itself over the report. */
    function tourV4(query = "", data: Record<string, unknown> = {}) {
      mockSearchParams.mockImplementation(() => new URLSearchParams(`v4=1${query}`));
      const response = buildSuccessResponse();
      for (const quote of Object.values(response.data.pricingQuotes!)) quote.discountStep = 0;
      mockUseReportData.mockReturnValue({
        ...response,
        data: { ...response.data, submissionId: 3011, ...data },
      });
      offerAlreadyMade(3011);
    }

    const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
    /**
     * Two steps: `act` renders what a timer set only once it returns, so the tour the hook
     * starts is mounted after the first, and its frames run in the second.
     */
    const settle = () => {
      advance(4_000);
      advance(2_000);
    };
    const tourBubble = () => screen.queryByRole("dialog", { name: "Easily Navigate Your Report" });

    it("starts by itself on a V4 owner's first open, over a page held inert but not blurred", () => {
      tourV4();
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();

      expect(tourBubble()).toBeInTheDocument();
      // A locked reader's tour has the unlock stop: a free reader's.
      expect(analytics.trackTourStarted).toHaveBeenCalledWith(
        expect.objectContaining({ trigger: "auto", audience: "free" })
      );
      expect(window.localStorage.getItem(TOUR_KEY), "remembered once started").not.toBeNull();
      const shell = document.querySelector(".report-page__shell-wrap")!;
      expect(shell.parentElement!.hasAttribute("inert")).toBe(true);
      expect(shell.className).not.toContain("report-page__shell-wrap--obscured");
      expect(document.querySelector(".report-sticky-unlock")?.getAttribute("aria-hidden")).toBe(
        "true"
      );
    });

    it("lets go of the page when the reader ends it", () => {
      tourV4();
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      expect(tourBubble()).toBeInTheDocument();

      fireEvent.keyDown(document, { key: "Escape" });
      advance(100);

      expect(tourBubble()).toBeNull();
      const shell = document.querySelector(".report-page__shell-wrap")!;
      expect(shell.parentElement!.hasAttribute("inert")).toBe(false);
    });

    it("does not start again on a report that has shown it", () => {
      window.localStorage.setItem(TOUR_KEY, "2026-10-17T09:00:00.000Z");
      tourV4();
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      expect(tourBubble()).toBeNull();
      expect(analytics.trackTourStarted).not.toHaveBeenCalled();
    });

    it("starts on a reader's next report, though this browser has seen it on another", () => {
      // Marcus, 20.10: "Tutorial should start on the report page". It was remembered per
      // browser, so a reader who had met it once never met it on the report after their
      // survey. Other reports' records (seeded above) and the old per-browser one don't count.
      window.localStorage.setItem(GUIDED_TOUR_KEY, "2026-10-17T09:00:00.000Z");
      tourV4();
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      expect(tourBubble()).toBeInTheDocument();
    });

    it("does not start for a probe, a shared view or a return from checkout", () => {
      const notStarted = (why: string) => {
        expect(tourBubble(), why).toBeNull();
        expect(window.localStorage.getItem(TOUR_KEY), why).toBeNull();
      };
      document.cookie = "loveiq_probe=1; path=/";
      tourV4();
      const probe = render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      notStarted("a probe (the persona walks)");
      probe.unmount();
      document.cookie = "loveiq_probe=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";

      tourV4("", { viewMode: "shared" });
      const shared = render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      notStarted("a shared view");
      shared.unmount();

      tourV4("&anchor=c-typical_beliefs");
      const back = render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      notStarted("back from checkout");
      back.unmount();

      // Back from the EUR 1.99 gate's checkout in a browser with no record of the tour (walk A,
      // 05.12: paid in a fresh browser): the tour came before the gate (30.10), not after it.
      tourV4("&unlocked=initial", { initialUnlock: true, initialUnlockSource: "paid" });
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      notStarted("back from the EUR 1.99 checkout");
      expect(analytics.trackTourStarted).not.toHaveBeenCalled();
    });

    it("replays from the chapter menu for a reader who has seen it", () => {
      window.localStorage.setItem(TOUR_KEY, "2026-10-17T09:00:00.000Z");
      tourV4();
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      expect(tourBubble()).toBeNull();

      // The desktop sidebar's item (both menus are in the page; CSS shows one).
      const replay = document.querySelector<HTMLButtonElement>(
        ".report-sidebar .report-tour-replay"
      )!;
      fireEvent.click(replay);
      settle();

      expect(tourBubble()).toBeInTheDocument();
      expect(analytics.trackTourReplayed).toHaveBeenCalledWith({ source: "sidebar" });
      expect(analytics.trackTourStarted).toHaveBeenCalledWith(
        expect.objectContaining({ trigger: "replay" })
      );
    });

    it("offers no replay where the tour cannot run: a shared view", () => {
      tourV4("", { viewMode: "shared" });
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      expect(document.querySelector(".report-tour-replay")).toBeNull();
    });

    it("gives way to a reader who has already started scrolling", () => {
      Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
      tourV4();
      render(<ReportPage token={TOUR_TOKEN} />);
      settle();
      expect(tourBubble()).toBeNull();
      expect(window.localStorage.getItem(TOUR_KEY), "kept for their next open").toBeNull();
    });
  });

  describe("V4 — the report root carries the archetype's own inks", () => {
    afterEach(() => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    const renderRoot = (query: string) => {
      mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      return render(<ReportPage />).container.querySelector<HTMLElement>("main.report-page")!;
    };

    it("sets Emotional Voyeur's inks beside its accent under ?v4=1", () => {
      const main = renderRoot("v4=1");
      expect(main.style.getPropertyValue("--rv3-name-ink")).toBe("#0d7e7a");
      expect(main.style.getPropertyValue("--rv3-accent-ink")).toBe("#0d7e7a");
      expect(main.style.getPropertyValue("--rv3-accent-ink-rgb")).toBe("13 126 122");
      expect(main.style.getPropertyValue("--report-accent-rgb")).toBe("52 234 228");
    });

    it("leaves ?v3=1's root on the stylesheet's defaults", () => {
      const main = renderRoot("v3=1");
      expect(main.style.getPropertyValue("--rv3-name-ink")).toBe("");
      expect(main.style.getPropertyValue("--rv3-accent-ink-rgb")).toBe("");
      expect(main.style.getPropertyValue("--report-accent-rgb")).toBe("52 234 228");
    });

    it("stays dismissed once closed, even after the scroll teaser's timer lands", async () => {
      /**
       * This is the assertion the test above was making by accident.
       *
       * The scroll teaser arms a 1.6s timer and, when it fires, opens the modal
       * if one is not already open. A reader arriving with a ladder discount
       * has the modal auto-opened on mount, scrolling arms that timer
       * underneath it, and closing inside the window let the timer throw the
       * modal straight back — dismissed, then back a second and a half later.
       *
       * The test above only caught it when the run was slow enough for the
       * timer to land inside its `waitFor`, which is why it read as a flake for
       * days. Waiting PAST the timer makes it deterministic in both directions:
       * it fails on the unfixed component every time, and it cannot pass by
       * being quick.
       */
      const user = userEvent.setup();
      mockUseReportData.mockReturnValue(buildSuccessResponse());

      render(<ReportPage />);

      await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: /close pricing modal/i }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      // Real time, not fake: the component owns the timer and the point is that
      // it never fires. 1.6s is the delay; 2.2s clears it with margin.
      await new Promise((resolve) => setTimeout(resolve, 2200));

      expect(
        screen.queryByRole("dialog"),
        "the pricing modal reopened itself after the reader dismissed it"
      ).toBeNull();
    });
  });

  /**
   * The EUR 1.99 pre-unlock gate: for a reader it stops, the hook brings the gate's payload
   * and no report (useReportData "gated"), and the page draws the gate alone.
   */
  describe("the EUR 1.99 gate", () => {
    const GATE = {
      gate: "initial_unlock" as const,
      priceCents: 199,
      currency: "EUR" as const,
      creditCents: 1000,
      guaranteeDays: 14,
      reportToken: "rpt_abcdefghij0123456789",
      submissionId: 55,
      viewMode: "owner" as const,
    };

    it("draws the gate in place of the report, and counts no report view", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      mockUseReportData.mockReturnValue({
        data: null,
        status: "gated",
        error: null,
        challenge: null,
        gate: GATE,
        retry: vi.fn(),
      });

      const { container } = render(<ReportPage />);

      expect(
        screen.getByRole("heading", { level: 1, name: /find out your sexual archetypes/i })
      ).toBeInTheDocument();
      expect(container.querySelector(".report-page")).toBeNull();
      expect(mockTrackReportViewed).not.toHaveBeenCalled();
      mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
    });

    const gated = () => ({
      data: null,
      status: "gated",
      error: null,
      challenge: null,
      gate: GATE,
      retry: vi.fn(),
    });

    // Eman, 04.11 (card "€1.99 page: replace the browser Back with Marcus's exit page"): the
    // page's own Back opens its exit page, as "Not ready to unlock yet" does. It used to leave
    // for /survey's "already finished", whose "Open my report" came straight back here.
    it("keeps a newsletter email's chapter while the EUR 1.99 page is up", () => {
      const before = `${window.location.pathname}${window.location.search}`;
      const key = "loveiq-chapter-after-gate:/report/rpt_abcdefghij0123456789";
      window.history.replaceState(
        null,
        "",
        "/report/rpt_abcdefghij0123456789?chapter=typical_beliefs"
      );
      mockSearchParams.mockImplementation(() => new URLSearchParams("chapter=typical_beliefs"));
      mockUseReportData.mockReturnValue({
        status: "gated",
        error: null,
        challenge: null,
        gate: GATE,
        retry: vi.fn(),
      });
      try {
        render(<ReportPage />);
        expect(sessionStorage.getItem(key)).toBe("typical_beliefs");
      } finally {
        sessionStorage.clear();
        window.history.replaceState(null, "", before);
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    it("answers the browser's Back with its exit page, and records it", async () => {
      const before = `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(null, "", "/report/rpt_abcdefghij0123456789");
      mockSearchParams.mockImplementation(() => new URLSearchParams(""));
      mockUseReportData.mockReturnValue(gated());
      try {
        render(<ReportPage />);
        expect(isOnOverlayEntry(), "the Back catch's entry").toBe(true);
        const landed = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true })
        );
        act(() => window.history.back());
        await landed;
        expect(window.location.search).toBe("?leave=pre");
        expect(analytics.trackInitialGateBrowserBack).toHaveBeenCalledWith({ to: "exit_page" });
      } finally {
        window.history.replaceState(null, "", before);
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    // Fatih, 18 Dec 2026: I1's "Open it for €0" (`?free=1`) opens a picker's page with “Are you
    // sure?” up. The parameter leaves the address before the gate's Back catch copies it into an
    // entry of its own, so no reload, Back or Forward opens the sheet again.
    describe("from I1's “Open it for €0” (free=1)", () => {
      const SHEET = "Are You Sure? €0.00 Means Free.";
      const arrive = (query: string) => {
        window.history.replaceState(null, "", `/report/rpt_abcdefghij0123456789?${query}`);
        mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      };
      let before = "";
      beforeEach(() => {
        before = `${window.location.pathname}${window.location.search}`;
        Element.prototype.scrollIntoView = vi.fn();
        // The cookie question answered: the sheet waits for it (InitialUnlockGate).
        document.cookie = "cookieyes-consent=action:yes";
      });
      afterEach(() => {
        document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
        window.history.replaceState(null, "", before);
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      });

      it("opens a picker's page with the sheet up, and no history entry keeps free=1", () => {
        arrive("from=email&utm_campaign=report_ready&free=1");
        mockUseReportData.mockReturnValue({
          ...gated(),
          gate: { ...GATE, priceArm: "choose_199" },
        });
        const pushedAt: string[] = [];
        const push = window.history.pushState.bind(window.history);
        const spy = vi
          .spyOn(window.history, "pushState")
          .mockImplementation((state, unused, url) => {
            pushedAt.push(
              url == null
                ? window.location.search
                : new URL(String(url), window.location.href).search
            );
            push(state, unused, url);
          });
        try {
          render(<ReportPage />);
          expect(screen.getByRole("dialog", { name: SHEET })).toBeInTheDocument();
          expect(window.location.search).toBe("?from=email&utm_campaign=report_ready");
          expect(pushedAt.length, "the Back catch's entry").toBeGreaterThan(0);
          expect(pushedAt.filter((search) => search.includes("free="))).toEqual([]);
        } finally {
          spy.mockRestore();
        }
      });

      it("opens nothing on the EUR 1.99 page, and drops free=1 all the same", () => {
        arrive("from=email&free=1");
        mockUseReportData.mockReturnValue(gated());
        render(<ReportPage />);
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(window.location.search).toBe("?from=email");
      });

      it("drops free=1 from a report already open: there is no gate to open", () => {
        arrive("from=email&free=1");
        mockUseReportData.mockReturnValue(buildSuccessResponse());
        render(<ReportPage />);
        expect(screen.queryByRole("dialog", { name: SHEET })).toBeNull();
        expect(window.location.search).toBe("?from=email");
      });

      // The reader came to open it for €0: no tour over the report before the gate, as for a
      // newsletter email's chapter link. The gate comes at once.
      it("starts no tour over the report before the gate: the gate comes at once", () => {
        const tourFirst = (query: string) => {
          window.localStorage.removeItem(guidedTourKey(55));
          window.sessionStorage.removeItem(guidedTourKey(55));
          arrive(query);
          const response = buildSuccessResponse();
          // Just finished, as when I1 goes out: no discount step yet, so the plans don't open by
          // themselves (which would send the reader to the gate, tour or not).
          Object.assign(response.data as Record<string, unknown>, {
            viewMode: "owner",
            submissionId: 55,
            initialGate: GATE,
            pricingQuotes: null,
          });
          const meetInitialGate = vi.fn();
          mockUseReportData.mockReturnValue({ ...response, meetInitialGate });
          const { unmount } = render(<ReportPage />);
          unmount();
          return meetInitialGate;
        };
        // Without the link the gate waits for the tour, which has not started yet.
        expect(tourFirst("from=email&v4=1"), "no free=1: the tour first").not.toHaveBeenCalled();
        expect(tourFirst("from=email&v4=1&free=1"), "free=1: no tour").toHaveBeenCalled();
      });
    });

    it("takes no Back catch while its exit page is up", () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("leave=pre"));
      mockUseReportData.mockReturnValue(gated());
      try {
        render(<ReportPage />);
        expect(isOnOverlayEntry()).toBe(false);
      } finally {
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    // Safari puts back the scroll an entry was left at once a Back lands on it. From the tour
    // before the gate through the gate and its exit page, history restores none, with no
    // restore in between; the browser's own mode comes back once the gate is gone.
    it("keeps no scroll in history from the tour through the gate, and gives the mode back after", async () => {
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        viewMode: "owner",
        submissionId: 55,
        initialGate: GATE,
      });
      mockUseReportData.mockReturnValue({ ...response, meetInitialGate: vi.fn() });
      window.history.scrollRestoration = "auto";
      try {
        const { rerender, unmount } = render(<ReportPage />);
        expect(window.history.scrollRestoration).toBe("manual");

        mockUseReportData.mockReturnValue(gated());
        rerender(<ReportPage />);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(window.history.scrollRestoration, "no restore between tour and gate").toBe("manual");

        unmount();
        await waitFor(() => expect(window.history.scrollRestoration).toBe("auto"));
      } finally {
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    // Tour first (30.10): the report the tour runs over before the gate is veiled and nothing
    // is read there, so no chapter reading is saved; and while it is up, history restores no
    // scroll (Safari put the gate back 2,446px down after a Back during the tour).
    it("saves no chapter reading under the tour before the gate, and keeps no scroll in history", async () => {
      chapterStats.enabled.length = 0;
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1"));
      const response = buildSuccessResponse();
      Object.assign(response.data as Record<string, unknown>, {
        viewMode: "owner",
        submissionId: 55,
        initialGate: GATE,
      });
      mockUseReportData.mockReturnValue({ ...response, meetInitialGate: vi.fn() });
      window.history.scrollRestoration = "auto";
      try {
        const { unmount } = render(<ReportPage />);
        expect(chapterStats.enabled.length).toBeGreaterThan(0);
        expect(chapterStats.enabled.every((on) => on === false)).toBe(true);
        expect(window.history.scrollRestoration).toBe("manual");
        unmount();
        await waitFor(() => expect(window.history.scrollRestoration).toBe("auto"));

        // Mounted again at once (React's development double mount, a refetch): the first
        // run's pending restore must not land while the tour-first report is up again.
        window.history.scrollRestoration = "auto";
        const first = render(<ReportPage />);
        first.unmount();
        const again = render(<ReportPage />);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(window.history.scrollRestoration).toBe("manual");
        again.unmount();
        await waitFor(() => expect(window.history.scrollRestoration).toBe("auto"));
      } finally {
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    it("opens the chapter a newsletter email linked to after the EUR 1.99 page, not the top", async () => {
      const before = `${window.location.pathname}${window.location.search}`;
      const key = "loveiq-chapter-after-gate:/report/rpt_abcdefghij0123456789";
      window.history.replaceState(
        null,
        "",
        "/report/rpt_abcdefghij0123456789?v4=1&unlocked=initial"
      );
      sessionStorage.setItem(key, "pedals");
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1&unlocked=initial"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      mockScrollTo.mockClear();
      try {
        render(<ReportPage />);
        await waitFor(() => expect(window.location.search).toBe("?v4=1"));
        // Read once, and the page does not jump to its top over the chapter.
        expect(sessionStorage.getItem(key)).toBeNull();
        expect(mockScrollTo).not.toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
      } finally {
        sessionStorage.clear();
        window.history.replaceState(null, "", before);
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    it("opens the chapter a newsletter email linked to after the EUR 1.99 page, not the top", async () => {
      const before = `${window.location.pathname}${window.location.search}`;
      const key = "loveiq-chapter-after-gate:/report/rpt_abcdefghij0123456789";
      window.history.replaceState(
        null,
        "",
        "/report/rpt_abcdefghij0123456789?v4=1&unlocked=initial"
      );
      sessionStorage.setItem(key, "pedals");
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1&unlocked=initial"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      mockScrollTo.mockClear();
      try {
        render(<ReportPage />);
        await waitFor(() => expect(window.location.search).toBe("?v4=1"));
        // Read once, and the page does not jump to its top over the chapter.
        expect(sessionStorage.getItem(key)).toBeNull();
        expect(mockScrollTo).not.toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
      } finally {
        sessionStorage.clear();
        window.history.replaceState(null, "", before);
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    it("opens a report just bought for EUR 1.99 at its top, and drops ?unlocked=", async () => {
      const before = `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(
        null,
        "",
        "/report/rpt_abcdefghij0123456789?v4=1&unlocked=initial"
      );
      mockSearchParams.mockImplementation(() => new URLSearchParams("v4=1&unlocked=initial"));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      try {
        render(<ReportPage />);
        await waitFor(() =>
          expect(mockScrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" })
        );
        expect(window.location.search).toBe("?v4=1");
      } finally {
        window.history.replaceState(null, "", before);
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });

    // A preview's `&price=` names the picker test's half (app/api/report/preview/route.ts): 1
    // today's picker, 2 Marcus's EUR 3.99 one, 0 the EUR 1.99 page. The page hands it on as it
    // is; any other value, or no preview, hands on none.
    it.each([
      ["preview=1&v4=1&gate=1&price=1", "1"],
      ["preview=1&v4=1&gate=1&price=2", "2"],
      ["preview=1&v4=1&gate=1&price=0", "0"],
      ["preview=1&v4=1&gate=1&price=3", null],
      ["v4=1&gate=1&price=2", null],
    ])("hands a preview's price half to the data hook: %j", (query, price) => {
      mockSearchParams.mockImplementation(() => new URLSearchParams(query));
      mockUseReportData.mockReturnValue(buildSuccessResponse());
      try {
        render(<ReportPage />);
        const request = mockUseReportData.mock.calls.at(-1)?.[0] as { previewPrice?: unknown };
        expect(request.previewPrice).toBe(price);
      } finally {
        mockSearchParams.mockImplementation(() => new URLSearchParams("v2=1"));
      }
    });
  });
});
