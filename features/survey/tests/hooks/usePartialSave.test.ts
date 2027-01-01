// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { usePartialSave } from "@features/survey/ui/hooks/usePartialSave";
import {
  __resetSurveyConsentForTests,
  forgetSurveyConsent,
  recordSurveyConsent,
} from "@features/survey/ui/hooks/surveyStorage";

// Mock surveySession
vi.mock("@features/survey/ui/hooks/surveySession", () => ({
  getSessionId: vi.fn(() => "550e8400-e29b-41d4-a716-446655440000"),
}));

// Mock csrf-client
vi.mock("@shared/http/csrf-client", () => ({
  getCsrfToken: vi.fn(() => "mock-csrf-token"),
}));

describe("usePartialSave", () => {
  const mockFetch = vi.fn().mockResolvedValue({ ok: true });
  const mockSendBeacon = vi.fn().mockReturnValue(true);

  beforeEach(() => {
    // A reader who agreed before question 1, as in every version but one (last test).
    recordSurveyConsent();
    vi.stubGlobal("fetch", mockFetch);
    Object.defineProperty(navigator, "sendBeacon", {
      value: mockSendBeacon,
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    mockFetch.mockClear();
    mockSendBeacon.mockClear();
    __resetSurveyConsentForTests();
    localStorage.clear();
  });

  // The version with no wizard asks for the consent after the name (Mark, 30 Dec 2026).
  it("until the reader agrees, sends where they are and none of their answers", () => {
    forgetSurveyConsent();
    const { result } = renderHook(() =>
      usePartialSave({ "10003": 4, "00000": "a@b.co" }, 7, "2026-01-01T00:00:00.000Z", null)
    );
    act(() => {
      result.current.savePartial();
    });
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));

    const saved = JSON.parse(mockFetch.mock.calls[0]![1].body);
    const left = JSON.parse(mockSendBeacon.mock.calls[0]![1] as string);
    for (const body of [saved, left]) {
      expect(body.answers).toEqual({});
      expect(body.currentIndex).toBe(7);
    }

    recordSurveyConsent();
    act(() => {
      result.current.savePartial();
    });
    expect(JSON.parse(mockFetch.mock.calls[1]![1].body).answers).toEqual({
      "10003": 4,
      "00000": "a@b.co",
    });
  });

  it("savePartial() calls fetch with correct payload", () => {
    const { result } = renderHook(() =>
      usePartialSave({ "00000": "alice@test.com" }, 1, "2026-01-01T00:00:00.000Z", null)
    );

    act(() => {
      result.current.savePartial();
    });

    expect(mockFetch).toHaveBeenCalledWith(
      "/api/survey-partial",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "Content-Type": "application/json",
          "x-csrf-token": "mock-csrf-token",
        }),
      })
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.sessionId).toBe("550e8400-e29b-41d4-a716-446655440000");
    expect(body.answers).toEqual({ "00000": "alice@test.com" });
    expect(body.currentIndex).toBe(1);
  });

  it("savePartial() skips when no answers", () => {
    const { result } = renderHook(() => usePartialSave({}, 0, "2026-01-01T00:00:00.000Z", null));

    act(() => {
      result.current.savePartial();
    });

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("sends beacon on visibilitychange to hidden", () => {
    renderHook(() =>
      usePartialSave({ "00000": "alice@test.com" }, 1, "2026-01-01T00:00:00.000Z", null)
    );

    // Simulate visibility change
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      writable: true,
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));

    // The JSON string itself, never a Blob (Playwright's WebKit empties those under a route).
    expect(mockSendBeacon).toHaveBeenCalledWith("/api/survey-partial", expect.any(String));
    expect(JSON.parse(mockSendBeacon.mock.calls[0][1] as string)).toMatchObject({
      answers: { "00000": "alice@test.com" },
    });
  });

  it("saves nothing more once the run is submitted, by fetch or by beacon", () => {
    // The beacon fired on the way to the report and re-saved every answer of a finished
    // run into the row the submit had just deleted (and counted it as abandoned).
    const { result } = renderHook(() =>
      usePartialSave({ "00000": "alice@test.com" }, 3, "2026-01-01T00:00:00.000Z", null, true)
    );
    act(() => {
      result.current.savePartial();
    });
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      writable: true,
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));

    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockSendBeacon).not.toHaveBeenCalled();
  });

  it("includes utmTracker when provided", () => {
    const utm = JSON.stringify({ utm_source: "google" });
    const { result } = renderHook(() =>
      usePartialSave({ "00000": "alice@test.com" }, 1, "2026-01-01T00:00:00.000Z", utm)
    );

    act(() => {
      result.current.savePartial();
    });

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.utmTracker).toBe(utm);
  });
});
