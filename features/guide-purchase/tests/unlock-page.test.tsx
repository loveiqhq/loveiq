// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const analytics = vi.hoisted(() => ({
  getGaMeasurementContext: vi.fn(() => ({ clientId: "ga.1", sessionId: "s.1", consent: true })),
  track: vi.fn(),
}));
vi.mock("@features/analytics/client", () => analytics);
const guideTrack = vi.hoisted(() => ({ trackGuide: vi.fn() }));
vi.mock("@features/guides/ui/track", () => guideTrack);
const posthog = vi.hoisted(() => ({
  capture: vi.fn(),
  get_property: vi.fn(() => "anonymous"),
  get_distinct_id: vi.fn(() => "ph-anon-1"),
}));
vi.mock("posthog-js", () => ({ default: posthog }));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf-token" }));
vi.mock("@shared/url/utm", () => ({ getStoredUtm: () => "utm_source=ig" }));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/guide-purchase/server/paywall", () => ({ guidePaywallOn: vi.fn() }));
vi.mock("@features/guide-purchase/server/purchase", () => ({ hasPaidGuide: vi.fn() }));
vi.mock("@features/guides/server/access", () => ({ showSpecialists: vi.fn() }));
const req = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(req.cookie ? { cookie: req.cookie } : {}),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

import NoveltyUnlockRoute, {
  dynamic as noveltyDynamic,
  metadata as noveltyMetadata,
} from "@/app/guides/novelty-and-play/unlock/page";
import GuideUnlockRoute, { dynamic, metadata } from "@/app/mira/guide/unlock/page";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { hasPaidGuide } from "@features/guide-purchase/server/purchase";
import { UNLOCK_COPY } from "@features/guide-purchase/ui/unlockContent";
import { CREDIBILITY } from "@features/guides/content/body-confidence";
import { PRACTICE_OUTLINE } from "@features/guides/outline";
import { showSpecialists } from "@features/guides/server/access";

/** The guide's paywall (/mira/guide/unlock): who sees it, what it says, what its buttons do. */

const TOKEN = `gde_${"p".repeat(32)}`;

const view = async (searchParams: Record<string, string> = {}) =>
  (await GuideUnlockRoute({ searchParams: Promise.resolve(searchParams) })) as ReactElement;

const assign = vi.fn();
const reload = vi.fn();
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
      assign,
      replace: vi.fn(),
      reload,
    },
  });
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  );

/** Lets the pending fetch and its json() resolve. */
async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
}

const cardButton = () => screen.getByRole("button", { name: /Unlock now/ });
const stickyButton = () => screen.getByRole("button", { name: /Unlock for €3.99 now/ });
const notice = () => document.querySelector(".gup-notice");

beforeEach(() => {
  vi.clearAllMocks();
  req.cookie = "";
  vi.mocked(guidePaywallOn).mockResolvedValue(true);
  vi.mocked(hasPaidGuide).mockResolvedValue(false);
  vi.mocked(showSpecialists).mockResolvedValue(true);
  originalLocation = window.location;
  setLocation("https://www.loveiq.org/mira/guide/unlock");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

describe("the guide's paywall page", () => {
  it("sends a reader to the free guide while the guide isn't sold", async () => {
    vi.mocked(guidePaywallOn).mockResolvedValue(false);
    await expect(view()).rejects.toThrow("NEXT_REDIRECT /mira/guide");
  });

  it("sends a buyer straight to their guide", async () => {
    req.cookie = `__liq_gd=${TOKEN}`;
    vi.mocked(hasPaidGuide).mockResolvedValue(true);
    await expect(view()).rejects.toThrow("NEXT_REDIRECT /mira/guide");
    expect(hasPaidGuide).toHaveBeenCalledWith(TOKEN, "body_confidence");
  });

  // Mark, 8 Dec 2026: the guide opens only for buyers, so a buyer on another device, without
  // the cookie, needs to know their email's link opens it.
  it("tells a buyer, right under the offer, where their guide is", async () => {
    render(await view());
    const offer = document.getElementById("offer")!;
    expect(
      within(offer).getByText("Already bought it? Use the link in your confirmation email.")
    ).toBeTruthy();
  });

  it("still shows the paywall when the purchase can't be checked", async () => {
    req.cookie = `__liq_gd=${TOKEN}`;
    vi.mocked(hasPaidGuide).mockRejectedValue(new Error("guide_purchase_lookup_failed"));
    render(await view());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
      "more body confidence in sex"
    );
  });

  it("prices the guide, lists what's included and promises the 14-day guarantee", async () => {
    render(await view());
    expect(screen.getAllByText("€3.99").length).toBeGreaterThan(0);
    expect(screen.getByText("one time payment")).toBeTruthy();
    // Mark's list (7 Dec): the eight-week roadmap is out, the rest says what each part is for.
    // Mark, 8 Dec: "The science on low body confidence, explained simply".
    const card = cardButton().closest("article")!;
    expect(
      within(card)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "The science on low body confidence, explained simply",
      "Seven step-by-step practices to more body confidence",
      "Our top books and talks on how to gain more body confidence",
      "A specialist and therapist finder",
      "Mira, your body confidence trained AI companion",
    ]);
    expect(document.body.textContent).not.toMatch(/eight-week roadmap/i);
    expect(screen.getByText("14-day money-back guarantee.")).toBeTruthy();
    expect(screen.getByText("14-day money-back")).toBeTruthy();
    expect(cardButton()).toBeTruthy();
    expect(stickyButton()).toBeTruthy();
  });

  it("badges the card as the reader's own guide and names Mira's training (Mark, 5 Dec)", async () => {
    render(await view());
    expect(screen.getByText("Your personalised Guide")).toBeTruthy();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("One-off");
    expect(text).not.toContain("Yours to keep");
    expect(text).not.toContain("Mira, for questions along the way");
  });

  it("calls Mira the body confidence trained AI companion in its card too (Mark, 7 Dec)", async () => {
    render(await view());
    const mira = screen.getByText("your body confidence trained AI companion").closest("article")!;
    expect(mira.querySelector("h3")!.textContent).toBe(
      "Mira, your body confidence trained AI companion"
    );
    expect(document.body.textContent).not.toMatch(
      /along the way|for any question|for your questions|private body-confidence companion/
    );
  });

  it("writes the card's button as the landing page writes its buttons: words, then the arrow (Mark, 7 Dec)", async () => {
    render(await view());
    const button = cardButton();
    expect(button.textContent).toBe("Unlock now");
    const arrow = button.querySelector("svg");
    expect(arrow?.getAttribute("aria-hidden")).toBe("true");
    expect(arrow?.querySelector("path")?.getAttribute("d")).toBe(
      "M3.54 8.5h9.92M9.21 12.75 13.46 8.5 9.21 4.25"
    );
  });

  it("draws both Unlock buttons inside .gup, where their darker colours apply (5 Dec)", async () => {
    render(await view());
    expect(cardButton().closest(".gup")).not.toBeNull();
    expect(stickyButton().closest(".gup")).not.toBeNull();
  });

  it("shows the landing page's practices where 'What's inside' was (Mark, 5 Dec)", async () => {
    render(await view());
    const section = screen
      .getByRole("heading", {
        level: 2,
        name: "Seven practices. Three stages. From 2 minutes a day.",
      })
      .closest("section")!;
    for (const stage of [
      "STAGE 1 · WEEKS 1–3",
      "Get out of your head",
      "STAGE 2 · WEEKS 3–5",
      "Make peace with your body",
      "STAGE 3 · WEEKS 4–8",
      "Make intimacy yours",
    ]) {
      expect(within(section).getByText(stage)).toBeTruthy();
    }
    // Its link leads to this page's own offer: the card with the price and what's included.
    const link = within(section).getByRole("link", { name: "See what’s in the guide" });
    const offer = document.getElementById(link.getAttribute("href")!.slice(1));
    expect(offer?.contains(cardButton())).toBe(true);
    expect(screen.queryByRole("heading", { name: "What’s inside" })).toBeNull();
    expect(screen.queryByText("The 7 practices")).toBeNull();
    for (const p of PRACTICE_OUTLINE) expect(screen.queryByText(p.name)).toBeNull();
  });

  it("shows Dijana's quote and the way back", async () => {
    render(await view());
    expect(screen.getByText(CREDIBILITY.quote, { exact: false })).toBeTruthy();
    expect(screen.getByText(CREDIBILITY.name)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Back to the guide/ }).getAttribute("href")).toBe(
      "/mira/guide"
    );
    expect(screen.getByText(UNLOCK_COPY.paymentsLabel)).toBeTruthy();
  });

  it("leaves the specialist finder off the list where the specialists don't show", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    render(await view());
    expect(screen.queryByText("A specialist and therapist finder")).toBeNull();
    expect(screen.getByText("Mira, your body confidence trained AI companion")).toBeTruthy();
  });

  it("says why a reader came back from a link or a cancelled checkout, and nothing else", async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ open: "invalid" }, UNLOCK_COPY.notices.invalid],
      [{ open: "refunded" }, UNLOCK_COPY.notices.refunded],
      [{ open: "unpaid" }, UNLOCK_COPY.notices.unpaid],
      [{ open: "error" }, UNLOCK_COPY.notices.error],
      [{ checkout: "cancelled" }, UNLOCK_COPY.notices.cancelled],
    ];
    for (const [query, text] of cases) {
      render(await view(query));
      expect(notice()?.textContent, JSON.stringify(query)).toBe(text);
      cleanup();
    }
    render(await view({ open: "<b>hi</b>" }));
    expect(notice()).toBeNull();
  });

  it("is drawn per request and kept out of search", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("the paywall's buttons", () => {
  it("open Stripe's checkout for the price shown, with this browser's analytics ids", async () => {
    fetchMock.mockReturnValue(json({ state: "redirect", url: "https://checkout.stripe.com/c/1" }));
    render(await view());
    fireEvent.click(cardButton());
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/stripe/guide");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBe("csrf-token");
    expect(JSON.parse(String(init.body))).toEqual({
      guide: "body_confidence",
      displayedPriceCents: 399,
      place: "unlock-card",
      gaClientId: "ga.1",
      gaSessionId: "s.1",
      gaConsent: true,
      posthogDistinctId: "ph-anon-1",
      utmTracker: "utm_source=ig",
    });
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/1");
    expect(posthog.capture).toHaveBeenCalledWith(
      "checkout_started",
      expect.objectContaining({ plan: "guide", currency: "EUR" })
    );
  });

  it("a payment still settling opens our own page, which is no checkout begun", async () => {
    // From the Libido Blueprint's report, on the company's site.
    setLocation("https://appliedpsychometrics.org/libido-blueprint/report/x");
    const url = "https://www.loveiq.org/mira/guide/checkout?session_id=cs_1";
    fetchMock.mockReturnValue(json({ state: "redirect", url }));
    render(await view());
    fireEvent.click(cardButton());
    await flush();
    expect(assign).toHaveBeenCalledWith(url);
    expect(posthog.capture).not.toHaveBeenCalledWith("checkout_started", expect.anything());
  });

  it("start one checkout however often they are pressed", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(await view());
    fireEvent.click(cardButton());
    fireEvent.click(cardButton());
    fireEvent.click(stickyButton());
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("open the guide for a browser that already bought it", async () => {
    fetchMock.mockReturnValue(json({ state: "paid" }));
    render(await view());
    fireEvent.click(stickyButton());
    await flush();
    expect(assign).toHaveBeenCalledWith("https://www.loveiq.org/mira/guide");
  });

  it("reload the page when the price changed under it, never charging a price not shown", async () => {
    fetchMock.mockReturnValue(json({ state: "price_changed", priceCents: 499 }, 409));
    render(await view());
    fireEvent.click(cardButton());
    await flush();
    expect(reload).toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("go to the free guide when it stopped selling", async () => {
    fetchMock.mockReturnValue(json({ error: "Not available." }, 404));
    render(await view());
    fireEvent.click(cardButton());
    await flush();
    expect(assign).toHaveBeenCalledWith("https://www.loveiq.org/mira/guide");
  });

  it("say why it didn't go through, beside the button pressed, and can be pressed again", async () => {
    const cases: Array<[() => Promise<Response>, string]> = [
      [() => json({ state: "unavailable", message: "Checkout is paused." }), "Checkout is paused."],
      [() => json({ error: "Please try again later." }, 429), UNLOCK_COPY.checkout.tooMany],
      [() => json({ error: "Invalid request." }, 403), UNLOCK_COPY.checkout.expired],
      [() => json({ error: "Unable to process request." }, 500), UNLOCK_COPY.checkout.failed],
      [() => Promise.reject(new TypeError("Failed to fetch")), UNLOCK_COPY.checkout.unreachable],
    ];
    for (const [answer, message] of cases) {
      fetchMock.mockImplementationOnce(answer);
      render(await view());
      fireEvent.click(cardButton());
      await flush();
      expect(screen.getByRole("alert").textContent).toBe(message);
      expect((cardButton() as HTMLButtonElement).disabled).toBe(false);
      cleanup();
    }
  });

  it("count the paywall, each press with its button, and why a checkout didn't open", async () => {
    const reasons: Array<[() => Promise<Response>, string]> = [
      [() => json({ state: "unavailable", message: "Checkout is paused." }), "unavailable"],
      [() => json({ error: "Please try again later." }, 429), "rate_limited"],
      [() => json({ error: "Invalid request." }, 403), "expired"],
      [() => json({ error: "Unable to process request." }, 500), "failed"],
      [() => Promise.reject(new TypeError("Failed to fetch")), "unreachable"],
    ];
    for (const [answer, reason] of reasons) {
      guideTrack.trackGuide.mockClear();
      analytics.track.mockClear();
      fetchMock.mockImplementationOnce(answer);
      render(await view({ checkout: "cancelled" }));
      fireEvent.click(stickyButton());
      await flush();
      expect(guideTrack.trackGuide.mock.calls).toEqual([
        ["unlock_view", "cancelled"],
        ["buy_click", "unlock-sticky", "body_confidence"],
        ["checkout_failed", reason, "body_confidence"],
      ]);
      expect(analytics.track).toHaveBeenCalledWith(
        "begin_checkout",
        expect.objectContaining({ plan: "guide", place: "unlock-sticky", value: 3.99 })
      );
      expect(analytics.track).toHaveBeenCalledWith("guide_checkout_failed", {
        guide: "body_confidence",
        place: "unlock-sticky",
        reason,
      });
      cleanup();
    }
  });

  it("free the buttons and say so when checkout doesn't answer in 15 seconds", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("The operation was aborted.", "AbortError"))
            )
          )
      );
      render(await view());
      fireEvent.click(cardButton());
      expect((cardButton() as HTMLButtonElement).disabled).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(screen.getByRole("alert").textContent).toBe(UNLOCK_COPY.checkout.unreachable);
      expect((cardButton() as HTMLButtonElement).disabled).toBe(false);
      expect(guideTrack.trackGuide).toHaveBeenCalledWith(
        "checkout_failed",
        "timeout",
        "body_confidence"
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the novelty and play guide's paywall", () => {
  const noveltyView = async (searchParams: Record<string, string> = {}) =>
    (await NoveltyUnlockRoute({ searchParams: Promise.resolve(searchParams) })) as ReactElement;

  beforeEach(() => setLocation("https://www.loveiq.org/guides/novelty-and-play/unlock"));

  it("sends a reader to its own guide while guides aren't sold", async () => {
    vi.mocked(guidePaywallOn).mockResolvedValue(false);
    await expect(noveltyView()).rejects.toThrow("NEXT_REDIRECT /guides/novelty-and-play/read");
  });

  it("sends its buyer straight to it, by its own cookie", async () => {
    req.cookie = `__liq_gd_np=${TOKEN}`;
    vi.mocked(hasPaidGuide).mockResolvedValue(true);
    await expect(noveltyView()).rejects.toThrow("NEXT_REDIRECT /guides/novelty-and-play/read");
    expect(hasPaidGuide).toHaveBeenCalledWith(TOKEN, "novelty_play");
  });

  it("still sells it to a reader who bought only the other guide", async () => {
    req.cookie = `__liq_gd=${TOKEN}`;
    vi.mocked(hasPaidGuide).mockResolvedValue(true);
    render(await noveltyView());
    expect(hasPaidGuide).not.toHaveBeenCalled();
    expect(cardButton()).toBeTruthy();
  });

  it("is about this guide throughout, and promises no Mira", async () => {
    render(await noveltyView());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Your guide to more novelty and play in sex"
    );
    expect(document.querySelector(".iug-badge")?.textContent).toBe("Novelty and Play guide");
    const card = cardButton().closest("article")!;
    expect(
      within(card)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "The science, in plain words",
      "Six step-by-step practices",
      "A four-week roadmap",
      "Our top books and talks",
      "A specialist finder",
    ]);
    expect(screen.getByRole("link", { name: /Back to the guide/ }).getAttribute("href")).toBe(
      "/guides/novelty-and-play/read"
    );
    const section = screen
      .getByRole("heading", {
        level: 2,
        name: "Six practices. Three\u00a0stages. From\u00a0just\u00a05\u00a0minutes per\u00a0exercise.",
      })
      .closest("section")!;
    for (const words of [
      "Stage 1 · weeks 1–2",
      "Build the wanting",
      "Stage 2 · weeks 2–3",
      "Bring in something new",
      "Stage 3 · weeks 3–4 and beyond",
      "Take the pressure off",
    ]) {
      expect(within(section).getByText(words)).toBeTruthy();
    }
    expect(document.body.textContent).not.toMatch(/Mira|body|seven/i);
  });

  it("leaves the specialist finder off the list where the specialists don't show", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    render(await noveltyView());
    expect(screen.queryByText("A specialist finder")).toBeNull();
    expect(screen.getByText("Our top books and talks")).toBeTruthy();
  });

  it("starts this guide's checkout, and opens this guide for a browser that bought it", async () => {
    fetchMock.mockReturnValue(json({ state: "paid" }));
    render(await noveltyView());
    fireEvent.click(cardButton());
    await flush();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).guide).toBe("novelty_play");
    expect(assign).toHaveBeenCalledWith("https://www.loveiq.org/guides/novelty-and-play/read");
  });

  it("opens this guide when it stopped selling", async () => {
    fetchMock.mockReturnValue(json({ error: "Not available." }, 404));
    render(await noveltyView());
    fireEvent.click(stickyButton());
    await flush();
    expect(assign).toHaveBeenCalledWith("https://www.loveiq.org/guides/novelty-and-play/read");
  });

  it("is drawn per request, names itself and stays out of search", () => {
    expect(noveltyDynamic).toBe("force-dynamic");
    expect(noveltyMetadata.robots).toEqual({ index: false, follow: false });
    expect(noveltyMetadata.title).toBe("Novelty and Play guide | LoveIQ");
    expect(String(noveltyMetadata.alternates?.canonical)).toMatch(
      /\/guides\/novelty-and-play\/unlock$/
    );
  });
});
