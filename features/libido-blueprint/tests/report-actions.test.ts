// @vitest-environment jsdom
/**
 * The report's last-page buttons (ui/report/actions.ts): the Body Confidence card opens the guide that
 * exists, a promise is stored against this report by its own address, and every press is an event.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/analytics/client", () => ({
  track: vi.fn(),
  getGaMeasurementContext: () => ({ clientId: "1.2", sessionId: "3", consent: true }),
}));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf" }));

import { track } from "@features/analytics/client";
import {
  BODY_CONFIDENCE_GUIDE,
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
  it("the Body Confidence card goes straight to the guide's checkout at its one price (M1)", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ state: "redirect", url: "https://checkout.stripe.com/c/pay/cs_test_1" }),
        {
          status: 200,
        }
      )
    );
    nextStepAction({ kind: "guide", guide: "BC", price: "€3.99" });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_1")
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/stripe/guide");
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf");
    expect(sent()).toMatchObject({
      guide: "body_confidence",
      displayedPriceCents: 399,
      gaClientId: "1.2",
    });
    expect(track).toHaveBeenCalledWith("libido_next_step_guide", { guide: "BC", price: "€3.99" });
  });

  it("anything but a checkout opens the guide's own page, and an owner opens the guide", async () => {
    for (const answer of [
      new Response(JSON.stringify({ state: "price_changed", priceCents: 499 }), { status: 200 }),
      new Response("{}", { status: 503 }),
    ]) {
      fetchMock.mockResolvedValueOnce(answer);
      assign.mockClear();
      nextStepAction({ kind: "guide", guide: "BC", price: "€3.99" });
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(BODY_CONFIDENCE_GUIDE));
    }
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    assign.mockClear();
    nextStepAction({ kind: "guide", guide: "BC", price: "€3.99" });
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(BODY_CONFIDENCE_GUIDE));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ state: "paid" }), { status: 200 })
    );
    assign.mockClear();
    nextStepAction({ kind: "guide", guide: "BC", price: "€3.99" });
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/mira/guide"));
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
    expect(track).toHaveBeenCalledWith("libido_next_step_notify", { card: "B", on: false });
  });

  it("explore opens LoveIQ's own test", () => {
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
