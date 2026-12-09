// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The report's active minute carries the PostHog session it was read in, so the
 * #report-reactivations post can link the recording of the visit a reader came back on
 * (Fatih, 9 Dec 2026: "session recordings just like in incoming surveys").
 */
const ph = vi.hoisted(() => ({ capture: vi.fn(), register: vi.fn(), get_session_id: vi.fn() }));
vi.mock("posthog-js", () => ({ default: ph }));

type Client = typeof import("@features/analytics/client");
let client: Client;
let beacon: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules();
  ph.get_session_id.mockReset();
  document.cookie = "__csrf=tok123; path=/";
  beacon = vi.fn().mockReturnValue(true);
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
  (window as unknown as Record<string, unknown>).__loveiqReportSubmissionId = 4242;
  client = await import("@features/analytics/client");
});

const sentMetadata = () =>
  (JSON.parse(beacon.mock.calls[0]![1] as string) as { metadata: Record<string, unknown> })
    .metadata;

describe("trackReportActiveMinute: the visit's recording", () => {
  it("carries the PostHog session the minute was read in", () => {
    ph.get_session_id.mockReturnValue("019b0c2e-7a1f");
    client.trackReportActiveMinute("locked", null);
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(sentMetadata()).toEqual({
      active_seconds: 60,
      report_type: "locked",
      via: null,
      session: "019b0c2e-7a1f",
    });
  });

  it.each([
    [
      "PostHog never started (an ad blocker, no project token)",
      () => {
        throw new Error("posthog not initialised");
      },
    ],
    ["an empty id", () => ""],
    ["an id not of PostHog's shape", () => "bad id!"],
  ])("carries no session when %s, and still sends the minute", (_label, impl) => {
    ph.get_session_id.mockImplementation(impl);
    client.trackReportActiveMinute("locked", null);
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(sentMetadata()).toEqual({ active_seconds: 60, report_type: "locked", via: null });
  });
});
