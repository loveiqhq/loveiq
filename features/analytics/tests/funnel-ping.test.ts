// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetFunnelPingsForTests, pingFunnelEvent } from "@features/analytics/client";

describe("pingFunnelEvent", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  const sent = () =>
    fetchSpy.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)).event);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    __resetFunnelPingsForTests();
    document.cookie = "__liq_vid=11111111-1111-4111-8111-111111111111; path=/";
    document.cookie = "__csrf=test-token; path=/";
    Object.defineProperty(navigator, "sendBeacon", { value: undefined, configurable: true });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.useRealTimers();
    document.cookie = "__liq_vid=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  });

  it("sends each step once a page and UTC day, as the table keeps them", () => {
    vi.setSystemTime(new Date("2026-10-20T23:59:00Z"));
    pingFunnelEvent("intro_view");
    pingFunnelEvent("intro_view");
    expect(sent()).toEqual(["intro_view"]);
    // The tab is still open after midnight UTC: that day gets its own row.
    vi.setSystemTime(new Date("2026-10-21T00:01:00Z"));
    pingFunnelEvent("intro_view");
    pingFunnelEvent("intro_view");
    expect(sent()).toEqual(["intro_view", "intro_view"]);
  });

  it("beacons the JSON as a string, never a Blob, with the CSRF token inside", () => {
    // Playwright's WebKit empties a Blob beacon under a request route (persistAnalyticsEvent).
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
    pingFunnelEvent("intro_view");
    expect(beacon).toHaveBeenCalledWith("/api/funnel-event", expect.any(String));
    const [, body] = beacon.mock.calls[0] as unknown as [string, string];
    expect(JSON.parse(body)).toMatchObject({ event: "intro_view", _csrf: "test-token" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("names the link's tags only where a page passes them", () => {
    pingFunnelEvent("libido_view", { utm_source: "google", utm_campaign: "42" });
    pingFunnelEvent("intro_view");
    const bodies = fetchSpy.mock.calls.map(([, init]) =>
      JSON.parse(String((init as RequestInit).body))
    );
    expect(bodies[0]).toMatchObject({
      event: "libido_view",
      utm_source: "google",
      utm_campaign: "42",
    });
    expect(bodies[1]).not.toHaveProperty("utm_source");
  });

  it("counts as whom the page names, on the day it names (a Libido Blueprint report)", () => {
    const as = { visitor_id: "22222222-2222-4222-8222-222222222222", day: "2026-12-02" };
    pingFunnelEvent("libido_report", as);
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject(as);
  });
});
