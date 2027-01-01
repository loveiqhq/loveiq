// @vitest-environment jsdom
/**
 * The report's last-page buttons (ui/report/actions.ts): a promise is stored against this report by
 * its own address, and every press is an event.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf" }));

import { track } from "@features/analytics/client";
import {
  EXPLORE_ASSESSMENTS,
  nextStepAction,
  remindAction,
} from "@features/libido-blueprint/ui/report/actions";

const TOKEN = "B".repeat(32);
const assign = vi.fn();
const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", `/libido-blueprint/report/${TOKEN}#12`);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window, "location", "get").mockReturnValue({
    ...window.location,
    pathname: `/libido-blueprint/report/${TOKEN}`,
    assign,
  } as Location);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The body of the one request sent. */
const sent = () => JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));

describe("the report's last-page buttons", () => {
  it("the Body Confidence card's press is an event; its checkout is the guide's own hook (M1)", () => {
    void nextStepAction({ kind: "guide", guide: "BC", cents: 399 });
    // Offered for one reason only, so Google hears of the press and not of the guide.
    expect(track).toHaveBeenCalledWith("libido_next_step_guide", undefined, {
      guide: "BC",
      amount_cents: 399,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the guide that isn't written yet takes a notify me, on and off (M2)", () => {
    nextStepAction({ kind: "soon", key: "NP", on: true });
    expect(assign).not.toHaveBeenCalled();
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/libido-blueprint/request");
    expect(sent()).toEqual({ token: TOKEN, kind: "novelty_guide", on: true });
    fetchMock.mockClear();
    nextStepAction({ kind: "soon", key: "NP", on: false });
    expect(sent()).toEqual({ token: TOKEN, kind: "novelty_guide", on: false });
  });

  it("the coming-soon cards: therapist (A) and the stress guide (B), on and off", () => {
    nextStepAction({ kind: "soon", key: "A", on: true });
    expect(sent()).toEqual({ token: TOKEN, kind: "therapist", on: true });
    fetchMock.mockClear();
    nextStepAction({ kind: "soon", key: "B", on: false });
    expect(sent()).toEqual({ token: TOKEN, kind: "stress_guide", on: false });
    // Which card it was follows from the report (the therapist's, say): never Google's.
    expect(track).toHaveBeenCalledWith(
      "libido_next_step_notify",
      { on: false },
      { kind: "stress_guide" }
    );
  });

  it("a save nobody answers has not been stored after 15 seconds; leaving the page doesn't stop one", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(
        ((_: string, init: RequestInit) =>
          new Promise((_done, fail) =>
            init.signal?.addEventListener("abort", () => fail(new DOMException("", "AbortError")))
          )) as unknown as typeof fetchMock
      );
      const saved = vi.fn();
      void nextStepAction({ kind: "soon", key: "NP", on: true }).then(saved);
      await vi.advanceTimersByTimeAsync(14_900);
      expect(saved).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(saved).toHaveBeenCalledWith(false);
      expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].keepalive).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers whether a promise was stored, so the page can take back one that wasn't", async () => {
    const day = new Date(2027, 0, 15);
    expect(await nextStepAction({ kind: "soon", key: "NP", on: true })).toBe(true);
    expect(await remindAction(day)).toBe(true);
    for (const answer of [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve(new Response("{}", { status: 500 })),
    ]) {
      fetchMock.mockImplementationOnce(answer);
      expect(await nextStepAction({ kind: "soon", key: "NP", on: true })).toBe(false);
      fetchMock.mockImplementationOnce(answer);
      expect(await remindAction(day)).toBe(false);
    }
  });

  it("explore opens LoveIQ's own test, from the company's site too", () => {
    expect(EXPLORE_ASSESSMENTS).toMatch(/^https:\/\/www\.loveiq\.org\/\?utm_source=/);
    nextStepAction({ kind: "explore" });
    expect(assign).toHaveBeenCalledWith(EXPLORE_ASSESSMENTS);
  });

  it("the retake reminder is stored with its day, and taken off", () => {
    remindAction(new Date(2027, 0, 15));
    expect(sent()).toEqual({
      token: TOKEN,
      kind: "retake_reminder",
      on: true,
      remindOn: "2027-01-15",
    });
    fetchMock.mockClear();
    remindAction(null);
    expect(sent()).toEqual({ token: TOKEN, kind: "retake_reminder", on: false });
    expect(track).toHaveBeenLastCalledWith("libido_retake_reminder", { set: false });
  });

  it("sends nothing from a page that isn't a report", () => {
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      pathname: "//evil.com/libido-blueprint/report/x",
      assign,
    } as Location);
    remindAction(new Date(2027, 0, 15));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
