// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The A/B is only worth running if the arm reaches the analytics. Two paths carry
 * it, and both have already been wrong once:
 *   - GA4, via LandingPageTracker (user property + experiment_exposure);
 *   - every durable event, via the __liq_lv cookie read in persistAnalyticsEvent —
 *     which validated against a hardcoded list of the ROUND 1 arms, so a
 *     `white_prev` visitor's events shipped with no variant at all.
 */
const setConsent = () => {
  document.cookie =
    "cookieyes-consent=consent:yes,action:yes,necessary:yes,analytics:yes,advertisement:no; path=/";
};

describe("landing A/B — the arm reaches the analytics", () => {
  beforeEach(() => {
    vi.resetModules();
    document.cookie = "__liq_lv=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    setConsent();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reports each arm to GA4 as a user property and an exposure event", async () => {
    const analytics = await import("@features/analytics/client");
    const setVariant = vi.spyOn(analytics, "setLandingVariant").mockImplementation(() => {});
    const exposure = vi.spyOn(analytics, "trackExperimentExposure").mockImplementation(() => {});
    vi.spyOn(analytics, "trackLandingPageView").mockImplementation(() => {});
    const { default: LandingPageTracker } = await import("@features/landing/ui/LandingPageTracker");

    // The running test's two halves, plus the values a landing still renders outside it: those keep
    // round 4's name, so while the test's switch is off every event is as it was before it.
    for (const arm of [
      "lp_shown",
      "lp_skipped",
      "pain_point_c",
      "video",
      "pain_point",
      "white_card",
      "white_video",
      "white",
      "white_prev",
    ] as const) {
      setVariant.mockClear();
      exposure.mockClear();
      render(<LandingPageTracker variant={arm} />);
      expect(setVariant).toHaveBeenCalledWith(arm);
      expect(exposure).toHaveBeenCalledWith({
        experiment: arm.startsWith("lp_") ? "landing-skip-ab" : "landing-pain-point-ab",
        variant: arm,
        surface: "landing",
      });
    }
  });

  // The EUR 1.99 gate's "Not ready to unlock yet" leads here, in the same tab: a reader who
  // finished the survey is no landing visit and takes no arm.
  it("leaves out a reader the gate sent back, for that one view", async () => {
    sessionStorage.clear();
    const analytics = await import("@features/analytics/client");
    const setVariant = vi.spyOn(analytics, "setLandingVariant").mockImplementation(() => {});
    const exposure = vi.spyOn(analytics, "trackExperimentExposure").mockImplementation(() => {});
    const view = vi.spyOn(analytics, "trackLandingPageView").mockImplementation(() => {});
    const { default: LandingPageTracker } = await import("@features/landing/ui/LandingPageTracker");

    analytics.trackInitialGateBack({ to: "/" });
    render(<LandingPageTracker variant="white_card" />);
    expect(view).not.toHaveBeenCalled();
    expect(setVariant).not.toHaveBeenCalled();
    expect(exposure).not.toHaveBeenCalled();

    // A later landing view in the tab is a visit again.
    render(<LandingPageTracker variant="white_card" />);
    expect(view).toHaveBeenCalledTimes(1);
    expect(setVariant).toHaveBeenCalledWith("white_card");
  });

  it("still counts the landing when the gate's way out led somewhere else", async () => {
    sessionStorage.clear();
    const analytics = await import("@features/analytics/client");
    vi.spyOn(analytics, "setLandingVariant").mockImplementation(() => {});
    vi.spyOn(analytics, "trackExperimentExposure").mockImplementation(() => {});
    const view = vi.spyOn(analytics, "trackLandingPageView").mockImplementation(() => {});
    const { default: LandingPageTracker } = await import("@features/landing/ui/LandingPageTracker");

    analytics.trackInitialGateBack({ to: "/not-ready" });
    render(<LandingPageTracker variant="white_card" />);
    expect(view).toHaveBeenCalledTimes(1);
  });

  // Since 28.10 the gate's way out opens its exit page on the report, which marks no one; since
  // 30.10 that page's "Maybe later" goes back to the gate too. A reader marked on the way here
  // is still left out.
  it("leaves out a reader marked as sent here by the gate, not one still on the report", async () => {
    sessionStorage.clear();
    const analytics = await import("@features/analytics/client");
    vi.spyOn(analytics, "setLandingVariant").mockImplementation(() => {});
    vi.spyOn(analytics, "trackExperimentExposure").mockImplementation(() => {});
    const view = vi.spyOn(analytics, "trackLandingPageView").mockImplementation(() => {});
    const { default: LandingPageTracker } = await import("@features/landing/ui/LandingPageTracker");

    analytics.trackInitialGateBack({ to: "exit_page" });
    expect(sessionStorage.getItem("liq_left_initial_gate")).toBeNull();
    analytics.markLeftInitialGate();
    render(<LandingPageTracker variant="white_card" />);
    expect(view).not.toHaveBeenCalled();
  });

  it("stores the gate's way out against the report's submission", async () => {
    vi.resetModules();
    sessionStorage.clear();
    document.cookie = "__csrf=test-csrf; path=/";
    (window as unknown as { __loveiqReportSubmissionId: number }).__loveiqReportSubmissionId = 55;
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: undefined });
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        bodies.push(JSON.parse(init?.body ?? "{}"));
        return { ok: true, json: async () => ({}) } as Response;
      })
    );
    const { trackInitialGateBack } = await import("@features/analytics/client");
    trackInitialGateBack({ to: "/" });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      event_type: "initial_gate_back",
      submission_id: 55,
      metadata: { to: "/" },
    });
  });

  // The page's own Back on the gate (a desktop's Back, an iPhone's swipe, Android's back) opens
  // its exit page, as "Not ready to unlock yet" does: an event of its own, stored beside that
  // press, and no mark, since the reader stays on the report.
  it("stores the gate's browser Back as its own event, and marks no way here", async () => {
    vi.resetModules();
    sessionStorage.clear();
    document.cookie = "__csrf=test-csrf; path=/";
    (window as unknown as { __loveiqReportSubmissionId: number }).__loveiqReportSubmissionId = 55;
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: undefined });
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        bodies.push(JSON.parse(init?.body ?? "{}"));
        return { ok: true, json: async () => ({}) } as Response;
      })
    );
    const { trackInitialGateBrowserBack } = await import("@features/analytics/client");
    trackInitialGateBrowserBack({ to: "exit_page" });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      event_type: "initial_gate_browser_back",
      submission_id: 55,
      metadata: { to: "exit_page" },
    });
    expect(sessionStorage.getItem("liq_left_initial_gate")).toBeNull();
  });

  it("stamps the arm from the cookie onto a durable event, earlier rounds' arms included", async () => {
    for (const arm of [
      "video",
      "pain_point",
      "white_card",
      "white_video",
      "white",
      "white_prev",
    ] as const) {
      vi.resetModules();
      setConsent();
      // persistAnalyticsEvent needs a submission context and a CSRF token, or it
      // returns before it would ever stamp anything.
      document.cookie = `__liq_lv=${arm}; path=/`;
      document.cookie = "__csrf=test-csrf; path=/";
      (window as unknown as { __loveiqReportSubmissionId: number }).__loveiqReportSubmissionId =
        381;
      // sendBeacon would short-circuit the fetch path this asserts on.
      vi.stubGlobal("navigator", { ...navigator, sendBeacon: undefined });
      const bodies: Record<string, unknown>[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init?: { body?: string }) => {
          bodies.push(JSON.parse(init?.body ?? "{}"));
          return { ok: true, json: async () => ({}) } as Response;
        })
      );

      const { trackReportViewed } = await import("@features/analytics/client");
      trackReportViewed("locked", "Explorer of Edges");

      await vi.waitFor(() => expect(bodies.length).toBeGreaterThan(0));
      expect(bodies[0]).toMatchObject({
        event_type: "report_viewed",
        metadata: expect.objectContaining({ landing_variant: arm }),
      });
    }
  });
});
