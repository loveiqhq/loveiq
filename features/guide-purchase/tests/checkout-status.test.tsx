// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const analytics = vi.hoisted(() => ({
  trackReportPurchase: vi.fn(),
  gtagQueueSettled: vi.fn(() => Promise.resolve()),
}));
vi.mock("@features/analytics/client", () => analytics);
const guideTrack = vi.hoisted(() => ({ trackGuide: vi.fn() }));
vi.mock("@features/guides/ui/track", () => guideTrack);

import NoveltyCheckoutRoute, {
  metadata as noveltyMetadata,
} from "@/app/guides/novelty-and-play/checkout/page";
import GuideCheckoutRoute, { metadata } from "@/app/mira/guide/checkout/page";
import {
  GuideCheckoutStatus,
  __resetArrivalSessionForTests,
} from "@features/guide-purchase/ui/GuideCheckoutStatus";
import { STATUS_COPY } from "@features/guide-purchase/ui/unlockContent";

/** The page Stripe sends a guide buyer back to (/mira/guide/checkout?session_id=…). */

const SESSION = "cs_test_a1B2c3D4e5F6g7H8";
const purchase = {
  value: 3.99,
  currency: "EUR",
  transaction_id: SESSION,
  item_name: "Body confidence guide",
  isTest: false,
};

const replace = vi.fn();
const replaceState = vi.fn();
const fetchMock = vi.fn();
let originalLocation: Location;

function setLocation(href: string) {
  const url = new URL(href);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      href: url.href,
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      assign: vi.fn(),
      replace,
      reload: vi.fn(),
    },
  });
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  );

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

/** Moves the page's clock on, then lets what that started settle. */
async function wait(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await flush();
}

const copy = () => document.querySelector(".checkout-return__copy")?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setTimeout", "clearTimeout"] });
  __resetArrivalSessionForTests();
  window.sessionStorage.clear();
  originalLocation = window.location;
  setLocation(`https://www.loveiq.org/mira/guide/checkout?session_id=${SESSION}`);
  vi.spyOn(window.history, "replaceState").mockImplementation(replaceState);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

describe("the guide's checkout status page", () => {
  it("verifies first, then takes the session out of the address and keeps it for this tab", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<GuideCheckoutStatus guide="body_confidence" />);
    expect(copy()).toBe(STATUS_COPY.verifying);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(`/api/stripe/guide/status?session_id=${SESSION}`, {
      cache: "no-store",
    });
    expect(replaceState).toHaveBeenCalledWith(window.history.state, "", "/mira/guide/checkout");
    expect(window.sessionStorage.getItem("guide-checkout-session")).toBe(SESSION);
    expect(screen.getByRole("link", { name: /Back to the guide/ }).getAttribute("href")).toBe(
      "/mira/guide"
    );
  });

  it("on a paid session reports the purchase once, says so, and opens the guide", async () => {
    fetchMock.mockReturnValue(json({ state: "paid", purchase }));
    render(<GuideCheckoutStatus guide="body_confidence" />);
    await flush();
    expect(copy()).toContain("Payment complete.");
    expect(screen.getByRole("link", { name: STATUS_COPY.open }).getAttribute("href")).toBe(
      "/mira/guide"
    );
    expect(analytics.trackReportPurchase).toHaveBeenCalledTimes(1);
    expect(analytics.trackReportPurchase).toHaveBeenCalledWith({ ...purchase, journey: "guide" });
    await wait(1_200);
    expect(replace).toHaveBeenCalledWith("https://www.loveiq.org/mira/guide");
  });

  it("tells the tools nothing of a sale whose buyer said no on the company's site, and opens the guide", async () => {
    fetchMock.mockImplementation(() => json({ state: "paid", purchase, measured: false }));
    render(<GuideCheckoutStatus guide="body_confidence" />);
    await flush();
    await wait(1_200);
    expect(analytics.trackReportPurchase).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("https://www.loveiq.org/mira/guide");
  });

  it("waits on a payment still settling, then opens the guide", async () => {
    fetchMock
      .mockReturnValueOnce(json({ state: "processing" }))
      .mockReturnValueOnce(json({ state: "paid", purchase }));
    render(<GuideCheckoutStatus guide="body_confidence" />);
    await flush();
    expect(copy()).toBe(STATUS_COPY.received);
    await wait(2_000);
    expect(copy()).toContain("Payment complete.");
  });

  it("stops asking after 15 tries and says the email will follow", async () => {
    fetchMock.mockImplementation(() => json({ state: "processing" }));
    render(<GuideCheckoutStatus guide="body_confidence" />);
    await flush();
    for (let i = 0; i < 15; i += 1) await wait(2_000);
    expect(copy()).toBe(STATUS_COPY.slow);
    expect(fetchMock).toHaveBeenCalledTimes(15);
  });

  it("says what went wrong, with the way back to the paywall to try again", async () => {
    const cases: Array<[unknown, string]> = [
      [{ state: "failed" }, STATUS_COPY.failed],
      [{ state: "expired" }, STATUS_COPY.failed],
      [{ state: "refunded" }, STATUS_COPY.refunded],
      [{ state: "unknown" }, STATUS_COPY.unknown],
      [{ state: "unavailable", message: "Checkout is paused." }, "Checkout is paused."],
    ];
    for (const [body, text] of cases) {
      __resetArrivalSessionForTests();
      fetchMock.mockReturnValueOnce(json(body));
      render(<GuideCheckoutStatus guide="body_confidence" />);
      await flush();
      expect(copy(), JSON.stringify(body)).toBe(text);
      expect(screen.getByRole("link", { name: STATUS_COPY.tryAgain }).getAttribute("href")).toBe(
        "/mira/guide/unlock"
      );
      expect(analytics.trackReportPurchase).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("asks three times before saying it couldn't verify", async () => {
    fetchMock.mockImplementation(() => json({ error: "Unable to check payment." }, 500));
    render(<GuideCheckoutStatus guide="body_confidence" />);
    await flush();
    await wait(2_000);
    await wait(2_000);
    expect(copy()).toBe(STATUS_COPY.error);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("asks nothing without a session, or with one that isn't Stripe's", async () => {
    for (const href of [
      "https://www.loveiq.org/mira/guide/checkout",
      "https://www.loveiq.org/mira/guide/checkout?session_id=cs_live_%3Cscript%3E",
    ]) {
      __resetArrivalSessionForTests();
      setLocation(href);
      render(<GuideCheckoutStatus guide="body_confidence" />);
      await flush();
      expect(copy()).toBe(STATUS_COPY.missing);
      // A buyer who paid can land here without the session (a new tab, a lost link): the page
      // can't know whether they paid, so it points to the email's link and never says nothing
      // was charged.
      expect(copy()).toContain("confirmation email");
      expect(copy()).not.toContain("nothing was charged");
      cleanup();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is its own page, per buyer, out of the index", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<GuideCheckoutRoute />);
    expect(copy()).toBe(STATUS_COPY.verifying);
  });

  it("leads the novelty and play guide's buyer to that guide, and a failed payment to its paywall", async () => {
    setLocation(`https://www.loveiq.org/guides/novelty-and-play/checkout?session_id=${SESSION}`);
    fetchMock.mockReturnValueOnce(json({ state: "paid", purchase }));
    render(<NoveltyCheckoutRoute />);
    await flush();
    for (const name of [/Back to the guide/, STATUS_COPY.open]) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(
        "/guides/novelty-and-play/read"
      );
    }
    await wait(1_200);
    expect(replace).toHaveBeenCalledWith("https://www.loveiq.org/guides/novelty-and-play/read");
    cleanup();

    __resetArrivalSessionForTests();
    fetchMock.mockReturnValueOnce(json({ state: "failed" }));
    render(<NoveltyCheckoutRoute />);
    await flush();
    expect(screen.getByRole("link", { name: STATUS_COPY.tryAgain }).getAttribute("href")).toBe(
      "/guides/novelty-and-play/unlock"
    );
    expect(noveltyMetadata.robots).toEqual({ index: false, follow: false });
  });
});
