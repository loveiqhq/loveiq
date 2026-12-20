// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ph = vi.hoisted(() => ({ capture: vi.fn(), register: vi.fn() }));
vi.mock("posthog-js", () => ({ default: ph }));
const csrf = vi.hoisted(() => ({ token: "csrf-token" }));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => csrf.token }));

import {
  trackOptInSheetClosed,
  trackOptInSheetShown,
  trackSurveySheetClosed,
  trackSurveySheetShown,
} from "@features/analytics/client";
import { SURVEY_SESSION_KEY } from "@features/survey/ui/hooks/surveySession";

const SESSION = "550e8400-e29b-41d4-a716-446655440000";
const URL_ = "/api/survey-sheet-event";
const beacon = vi.fn((_url: string, _body?: BodyInit | null) => true);
const sent = () =>
  beacon.mock.calls.map(([url, body]) => ({ url, body: JSON.parse(String(body)) }));

beforeEach(() => {
  csrf.token = "csrf-token";
  beacon.mockClear();
  ph.capture.mockClear();
  sessionStorage.setItem(SURVEY_SESSION_KEY, SESSION);
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the survey's sheets, kept in our own table", () => {
  it("sends the upsell's opening and its click-through under the survey's session, after PostHog", () => {
    trackSurveySheetShown({ sheet: "upsell", question_id: "14021" });
    trackSurveySheetClosed(
      { sheet: "upsell", question_id: "14021" },
      { via: "keep_going", ms_open: 4200, ticked: true }
    );
    expect(sent()).toEqual([
      {
        url: URL_,
        body: {
          sheet: "upsell",
          question_id: "14021",
          event: "shown",
          session_id: SESSION,
          _csrf: "csrf-token",
        },
      },
      {
        url: URL_,
        body: {
          sheet: "upsell",
          question_id: "14021",
          event: "closed",
          via: "keep_going",
          ms_open: 4200,
          ticked: true,
          session_id: SESSION,
          _csrf: "csrf-token",
        },
      },
    ]);
    expect(ph.capture).toHaveBeenCalledWith("survey_sheet_closed", {
      sheet: "upsell",
      question_id: "14021",
      via: "keep_going",
      ms_open: 4200,
      ticked: true,
    });
  });

  it("sends the opt-in's miss-out sheet as missOut, with its outcome and time open", () => {
    vi.useFakeTimers();
    trackOptInSheetShown();
    vi.advanceTimersByTime(2500);
    trackOptInSheetClosed({ outcome: "dismissed", via: "swipe" });
    expect(sent().map((s) => s.body)).toEqual([
      {
        sheet: "missOut",
        question_id: "16015",
        event: "shown",
        session_id: SESSION,
        _csrf: "csrf-token",
      },
      {
        sheet: "missOut",
        question_id: "16015",
        event: "closed",
        outcome: "dismissed",
        via: "swipe",
        ms_open: 2500,
        session_id: SESSION,
        _csrf: "csrf-token",
      },
    ]);
  });

  it("falls back to a keepalive fetch with the header token when the beacon is refused", () => {
    beacon.mockReturnValueOnce(false);
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", fetchSpy);
    trackSurveySheetShown({ sheet: "science", question_id: "02004" });
    expect(fetchSpy).toHaveBeenCalledWith(
      URL_,
      expect.objectContaining({
        method: "POST",
        keepalive: true,
        headers: expect.objectContaining({ "x-csrf-token": "csrf-token" }),
      })
    );
  });

  it("sends nothing without a CSRF token, and PostHog still gets the event", () => {
    csrf.token = "";
    trackSurveySheetShown({ sheet: "expert", question_id: "01005" });
    expect(beacon).not.toHaveBeenCalled();
    expect(ph.capture).toHaveBeenCalledWith("survey_sheet_shown", {
      sheet: "expert",
      question_id: "01005",
    });
  });
});
