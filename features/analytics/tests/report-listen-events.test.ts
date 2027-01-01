// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capture = vi.hoisted(() => vi.fn());
vi.mock("posthog-js", () => ({ default: { capture } }));

import { setReportSubmissionContext, trackReportListen } from "@features/analytics/client";

/** "Listen to your report" (V4Listen): what PostHog hears and what analytics_event keeps. */

const beacon = vi.fn();
const stored = () => beacon.mock.calls.map(([, body]) => JSON.parse(body));

const HEARD = {
  section_id: "a_chapter",
  archetype: "Spark Seeker",
  position: 27,
  length: 131,
  seconds_heard: 42,
};

beforeEach(() => {
  vi.clearAllMocks();
  document.cookie = "__csrf=tok123; path=/";
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
  beacon.mockReturnValue(true);
  setReportSubmissionContext(42);
});
afterEach(() => setReportSubmissionContext(null));

describe("listening to a chapter", () => {
  it.each([
    "report_listen_started",
    "report_listen_paused",
    "report_listen_rewound",
    "report_listen_finished",
    "report_listen_failed",
    "report_listen_left",
  ] as const)("sends %s to PostHog and to the reader's own record", (name) => {
    trackReportListen(name, HEARD);
    expect(capture.mock.calls.map(([event, params]) => [event, params])).toEqual([[name, HEARD]]);
    expect(stored()).toEqual([
      expect.objectContaining({
        event_type: name,
        submission_id: 42,
        metadata: expect.objectContaining(HEARD),
        duration_ms: 42_000,
      }),
    ]);
  });

  it("sends the one for a page that goes by beacon, which outlives it", () => {
    trackReportListen("report_listen_left", HEARD);
    trackReportListen("report_listen_paused", HEARD);
    expect(capture.mock.calls.map(([, , options]) => options)).toEqual([
      { transport: "sendBeacon" },
      undefined,
    ]);
  });

  it("keeps no record of a shared view", () => {
    setReportSubmissionContext(null);
    trackReportListen("report_listen_started", HEARD);
    expect(capture).toHaveBeenCalledOnce();
    expect(beacon).not.toHaveBeenCalled();
  });
});
