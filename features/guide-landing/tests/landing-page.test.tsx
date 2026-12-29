// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
vi.mock("@features/guide-purchase/server/paywall", () => ({ guidePaywallOn: vi.fn() }));
vi.mock("@features/guides/server/access", () => ({ showSpecialists: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

import { redirect } from "next/navigation";
import GuideLandingRoute, { dynamic, metadata } from "@/app/guides/body-confidence/page";
import WFooterSection from "@features/landing/ui/white/WFooterSection";
import { OPEN_SETTINGS_EVENT } from "@shared/ui/consent/ConsentBanner";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { UNLOCK_COPY, UNLOCK_GUIDE_COPY } from "@features/guide-purchase/ui/unlockContent";
import { showSpecialists } from "@features/guides/server/access";

/**
 * The body confidence guide's landing page (/guides/body-confidence), Mark's board
 * PGF-Landing-v6x1-improved-statsD (5 Dec 2026): who sees it, what it says, what it does.
 */

const view = async () => (await GuideLandingRoute()) as ReactElement;

const assign = vi.fn();
const fetchMock = vi.fn();
/** jsdom draws nothing, so it has no scrollIntoView: the tests read who asked for it (`this`). */
const scrollIntoView = vi.fn();
let originalLocation: Location;
let reducedMotion = false;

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

const tab = (name: string) =>
  within(screen.getByRole("group", { name: "Preview the guide" })).getByRole("button", { name });
const pressed = () =>
  within(screen.getByRole("group", { name: "Preview the guide" }))
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.textContent);
/** The deck's cards, by their heading: the one a reader sees is the only one not hidden. */
const shownCard = () =>
  [...document.querySelectorAll("[data-deck-card]")]
    .filter((card) => card.getAttribute("aria-hidden") !== "true")
    .map((card) => card.querySelector("h3")?.textContent);
/** The offer card's button. */
const offerButton = () =>
  within(document.getElementById("offer") as HTMLElement).getByRole("button", {
    name: "Get my guide · €3.99",
  });
/** The buy buttons above and below the offer: the top bar's, the hero's and the closing one. */
function buyLinks() {
  const [hero, closing] = screen.getAllByRole("link", { name: "Get my guide · €3.99" });
  const nav = screen.getByRole("navigation", { name: "Main" });
  return {
    top: within(nav).getByRole("link", { name: "Get the guide" }),
    hero: hero!,
    closing: closing!,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  reducedMotion = false;
  vi.mocked(guidePaywallOn).mockResolvedValue(true);
  vi.mocked(showSpecialists).mockResolvedValue(true);
  originalLocation = window.location;
  setLocation("https://www.loveiq.org/guides/body-confidence");
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

describe("who sees the landing page", () => {
  it("sends readers to the free guide while the guide isn't sold", async () => {
    vi.mocked(guidePaywallOn).mockResolvedValue(false);
    await expect(view()).rejects.toThrow("NEXT_REDIRECT");
    expect(vi.mocked(redirect).mock.calls).toEqual([["/mira/guide"]]);
  });

  it("is drawn per request, has its own address and stays out of search for now", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(String(metadata.alternates?.canonical)).toMatch(/\/guides\/body-confidence$/);
    expect(metadata.title).toBe("Body confidence guide | LoveIQ");
  });
});

describe("what the landing page says", () => {
  it("says the board's words, at the guide's price and guarantee", async () => {
    render(await view());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Your guide to more body confidence in sex"
    );
    expect(screen.getAllByRole("link", { name: "Get my guide · €3.99" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Get my guide · €3.99" })).toHaveLength(1);
    expect(screen.getAllByText("14-day money-back guarantee").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("14-day money-back guarantee · No questions asked")).toBeTruthy();
    // The offer's price, and the three buttons' own price elements, as the board draws them.
    expect(screen.getAllByText("€3.99")).toHaveLength(4);
    expect(screen.getByText("45%")).toBeTruthy();
    expect(screen.getByText("29%")).toBeTruthy();
    expect(
      screen.getByText(
        "One payment of €3.99. No subscription. The guide is yours to come back to whenever you like."
      )
    ).toBeTruthy();
    for (const heading of [
      "Body confidence is the change people want most.And the problem is rarely the body itself.",
      "The voice that joins you in bed",
      "What you’ll understand in a 10-minute read",
      "Seven practices. Three stages. From 2 minutes a day.",
      "What people with extraordinary sex lives share: ease in their body, not a perfect one.",
      "Built on research, and on the methods therapists use.",
      "From watching yourself to feeling it, starting tonight",
      "The questions peopleactually ask.",
      "Ready to feel at homein your body?",
    ]) {
      expect(screen.getByRole("heading", { level: 2, name: heading })).toBeTruthy();
    }
  });

  it("keeps the board's no-break spaces, so a last word never sits alone on its line", async () => {
    render(await view());
    const text = document.body.textContent ?? "";
    for (const kept of [
      "trained AI companion. ",
      "change of all.",
      "of any change.",
      "the link fully.",
    ]) {
      expect(text).toContain(kept);
    }
  });

  it("has the board's sections, and its header links to them and to the homepage", async () => {
    render(await view());
    for (const id of ["feel", "inside", "practices", "science", "offer", "faq"]) {
      expect(document.getElementById(id)).toBeTruthy();
    }
    const nav = screen.getByRole("navigation", { name: "Main" });
    const hrefs = within(nav)
      .getAllByRole("link")
      .map((a) => [a.textContent, a.getAttribute("href")]);
    expect(hrefs).toEqual([
      ["LoveIQ", "/"],
      ["What’s inside", "#inside"],
      ["The practices", "#practices"],
      ["The science", "#science"],
      ["FAQ", "#faq"],
      ["Get the guide", "#offer"],
    ]);
    expect(screen.getByRole("link", { name: "How we protect it" }).getAttribute("href")).toBe(
      "/trust-zone"
    );
  });

  it("promises the specialist finder only where the guide shows it", async () => {
    render(await view());
    expect(screen.getByText("A specialist and therapist finder")).toBeTruthy();
    expect(document.body.textContent).toContain("find a qualified specialist near you");
    cleanup();
    vi.mocked(showSpecialists).mockResolvedValue(false);
    render(await view());
    expect(screen.queryByText("A specialist and therapist finder")).toBeNull();
    // The FAQ too: "Is this therapy?" points to the guide's own help instead.
    expect(document.body.textContent).not.toContain("find a qualified specialist near you");
    expect(document.body.textContent).toContain(
      "If you need more support, it shows you where to start."
    );
    expect(screen.getByText("Mira, your body confidence trained AI companion")).toBeTruthy();
  });

  it("lists what's included in Mark's words, as the paywall does (Mark, 7 Dec)", async () => {
    render(await view());
    const offer = document.getElementById("offer")!;
    const included = within(offer)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(included).toEqual([
      "The science on low body confidence, explained simply",
      "Seven step-by-step practices to more body confidence",
      "Our top books and talks on how to gain more body confidence",
      "A specialist and therapist finder",
      "Mira, your body confidence trained AI companion",
    ]);
    // One list for both pages, so a change to one is a change to the other.
    expect(included).toEqual(UNLOCK_GUIDE_COPY.body_confidence.features.map((item) => item.text));
    expect(document.body.textContent).not.toMatch(/eight-week roadmap/i);
  });

  it("calls Mira the body confidence trained AI companion in the hero too (Mark, 7 Dec)", async () => {
    render(await view());
    const lede = screen.getByText(/^A science-backed guide/, { selector: "p" });
    expect(lede.textContent).toBe(
      "A science-backed guide to getting out of your head and back into what you feel, with Mira, your body confidence trained AI companion. "
    );
    expect(within(lede).getByText("Mira").tagName).toBe("STRONG");
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/along the way|for any question|private body-confidence companion/);
  });

  it("says a refund takes one reply to the confirmation email, the one that asks for it (Mark, 5 Dec)", async () => {
    render(await view());
    expect(
      screen.getByText(
        "You have a 14-day money-back guarantee, no questions asked. One reply to your confirmation email is all it takes."
      )
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("receipt");
  });

  // Mark, 8 Dec 2026: the guide opens only for buyers, and a reader without the purchase's cookie
  // (a buyer on another device too) is sent here from /mira/guide.
  it("tells a buyer, in the offer's card, that their email's link opens the guide", async () => {
    render(await view());
    const offer = document.getElementById("offer")!;
    const line = within(offer).getByText(UNLOCK_COPY.alreadyBought);
    expect(line.textContent).toBe("Already bought it? Use the link in your confirmation email.");
    expect(line.closest(".glp-offer__card")).not.toBeNull();
  });

  it("ends with the footer the landing pages have, outside the page's own styles (Mark, 5 Dec)", async () => {
    render(await view());
    const footer = screen.getByRole("contentinfo");
    expect(footer.closest(".glp")).toBeNull();
    // The landing pages' footer drawn by the same renderer, off the page, so the two read alike.
    const theirs = render(<WFooterSection />, { container: document.createElement("div") });
    expect(footer.outerHTML).toBe(theirs.container.innerHTML);
    const opened = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, opened);
    fireEvent.click(within(footer).getByRole("button", { name: "Cookie settings" }));
    window.removeEventListener(OPEN_SETTINGS_EVENT, opened);
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

describe("the quotes", () => {
  it("are a keyboard stop where they swipe sideways, as the guide's strips are", async () => {
    // Drawn as a stop in the server's HTML, before any script measures whether it scrolls.
    const html = renderToStaticMarkup(await view());
    const doc = new DOMParser().parseFromString(html, "text/html");
    const strip = doc.querySelector("section[aria-labelledby='lp-voices'] figure")?.parentElement;
    expect(strip?.querySelectorAll("figure")).toHaveLength(3);
    expect(strip?.getAttribute("tabindex")).toBe("0");
  });
});

describe("the questions", () => {
  it("are all open at first, numbered, and each one closes and opens again", async () => {
    render(await view());
    const faq = document.getElementById("faq") as HTMLElement;
    const questions = within(faq).getAllByRole("button", { expanded: true });
    expect(questions).toHaveLength(8);
    expect(questions[0].textContent).toBe("01What is the Body Confidence Guide?");
    expect(questions[7].textContent).toBe("08Is this therapy?");

    const cost = within(faq).getByRole("button", { name: /What does it cost\?/ });
    const answer = document.getElementById(String(cost.getAttribute("aria-controls")));
    expect(answer?.hidden).toBe(false);
    fireEvent.click(cost);
    expect(cost.getAttribute("aria-expanded")).toBe("false");
    expect(answer?.hidden).toBe(true);
    fireEvent.click(cost);
    expect(cost.getAttribute("aria-expanded")).toBe("true");
    expect(answer?.hidden).toBe(false);
  });
});

describe("the guide's preview deck", () => {
  it("shows the theory first, and a tab brings its card to the front", async () => {
    render(await view());
    expect(pressed()).toEqual(["The theory"]);
    expect(shownCard()).toEqual(["The theory"]);
    fireEvent.click(tab("Your roadmap"));
    expect(pressed()).toEqual(["Your roadmap"]);
    expect(shownCard()).toEqual(["Your roadmap"]);
    fireEvent.click(tab("Ask Mira"));
    expect(pressed()).toEqual(["Ask Mira"]);
    expect(shownCard()).toEqual(["Ask Mira"]);
  });

  it("has no 'Meet Mira first' button: Mira is behind the paywall this round (Mark, 7 Dec)", async () => {
    render(await view());
    expect(screen.queryByRole("button", { name: /Meet Mira/ })).toBeNull();
    expect(document.body.textContent).not.toContain("Meet Mira");
    // The hero's one way on is the offer.
    const hero = screen.getByRole("heading", { level: 1 }).parentElement!;
    expect(
      within(hero)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href"))
    ).toEqual(["#offer", "/trust-zone"]);
    expect(within(hero).queryAllByRole("button")).toHaveLength(0);
  });

  it("keeps the cards behind out of reach of the keyboard and screen readers", async () => {
    render(await view());
    const cards = [...document.querySelectorAll<HTMLElement>("[data-deck-card]")];
    expect(cards).toHaveLength(3);
    // Reachable = neither inert nor hidden: only the front card, whichever it is.
    const reachable = () =>
      cards.map(
        (card) => !card.hasAttribute("inert") && card.getAttribute("aria-hidden") !== "true"
      );
    expect(reachable()).toEqual([true, false, false]);
    fireEvent.click(tab("Ask Mira"));
    expect(reachable()).toEqual([false, false, true]);
  });

  it("turns every 4.5 seconds until a reader picks a card", async () => {
    vi.useFakeTimers();
    render(await view());
    act(() => {
      vi.advanceTimersByTime(4499);
    });
    expect(pressed()).toEqual(["The theory"]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(pressed()).toEqual(["Your roadmap"]);
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(pressed()).toEqual(["Ask Mira"]);
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(pressed()).toEqual(["The theory"]);
    fireEvent.click(tab("Your roadmap"));
    act(() => {
      vi.advanceTimersByTime(13500);
    });
    expect(pressed()).toEqual(["Your roadmap"]);
  });

  it("holds still while the keyboard is on its tabs, so a focused tab never changes under it", async () => {
    vi.useFakeTimers();
    render(await view());
    act(() => {
      tab("Your roadmap").focus();
    });
    // Checked after every turn: three turns would bring the theory back to the front anyway.
    for (let turn = 0; turn < 3; turn += 1) {
      act(() => {
        vi.advanceTimersByTime(4500);
      });
      expect(pressed()).toEqual(["The theory"]);
    }
  });

  it("holds still for readers who ask for less motion", async () => {
    reducedMotion = true;
    vi.useFakeTimers();
    render(await view());
    for (let turn = 0; turn < 3; turn += 1) {
      act(() => {
        vi.advanceTimersByTime(4500);
      });
      expect(pressed()).toEqual(["The theory"]);
    }
  });

  it("leads from Mira's card to the offer, by the words it shows: Mira comes with the guide (Mark, 7 Dec)", async () => {
    render(await view());
    fireEvent.click(tab("Ask Mira"));
    // Its name is its visible words, so a voice user can say what they see (WCAG 2.5.3).
    const chat = screen.getByRole("link", {
      name: /^Type how it feels, in your own words…\s*Talk$/,
    });
    expect(chat.getAttribute("href")).toBe("#offer");
    // No way into Mira's chat from the page before buying.
    const page = document.querySelector(".glp")!;
    expect(page.querySelectorAll('a[href^="/mira"]')).toHaveLength(0);
  });
});

describe("the offer's button", () => {
  it("opens Stripe's checkout for the price shown", async () => {
    fetchMock.mockReturnValue(json({ state: "redirect", url: "https://checkout.stripe.com/c/1" }));
    render(await view());
    fireEvent.click(offerButton());
    await flush();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/stripe/guide");
    expect(JSON.parse(String(init.body))).toMatchObject({
      guide: "body_confidence",
      displayedPriceCents: 399,
    });
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/1");
  });

  it("can't be pressed again while it opens the checkout", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(await view());
    fireEvent.click(offerButton());
    await flush();
    const button = offerButton() as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  it("says why it didn't go through, beside the button, and can be pressed again", async () => {
    fetchMock.mockReturnValueOnce(json({ error: "boom" }, 500));
    render(await view());
    fireEvent.click(offerButton());
    await flush();
    expect(screen.getByRole("alert").textContent).toBe(
      "We couldn’t prepare secure checkout right now. Please try again."
    );
    expect((offerButton() as HTMLButtonElement).disabled).toBe(false);
    // The reader is already at the button: the page stays where it is.
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("counts the page, the press with its button, and why the checkout didn't open", async () => {
    guideTrack.trackGuide.mockClear();
    analytics.track.mockClear();
    fetchMock.mockReturnValueOnce(json({ error: "boom" }, 500));
    render(await view());
    fireEvent.click(offerButton());
    await flush();
    expect(guideTrack.trackGuide.mock.calls).toEqual([
      ["landing_view"],
      ["buy_click", "landing-card", "body_confidence"],
      ["checkout_failed", "failed", "body_confidence"],
    ]);
    expect(analytics.track).toHaveBeenCalledWith(
      "begin_checkout",
      expect.objectContaining({
        plan: "guide",
        place: "landing-card",
        value: 3.99,
        currency: "EUR",
      })
    );
  });
});

// Mark, 9 Dec 2026: "Clicking on the main CTA should go to the payment page and not scroll down
// to the paywall element on the landing page". Fatih: the top bar's and the closing one too.
describe("the buy buttons above and below the offer", () => {
  it.each(["top", "hero", "closing"] as const)(
    "the %s one opens Stripe's checkout for the price shown, as the offer's button does",
    async (where) => {
      fetchMock.mockReturnValue(
        json({ state: "redirect", url: "https://checkout.stripe.com/c/1" })
      );
      render(await view());
      fireEvent.click(buyLinks()[where]);
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("/api/stripe/guide");
      expect(JSON.parse(String(init.body))).toMatchObject({
        guide: "body_confidence",
        displayedPriceCents: 399,
      });
      expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/1");
    }
  );

  it("still point at the offer, so a tap before the page is ready or a ctrl or cmd click lands there", async () => {
    render(await view());
    const { top, hero, closing } = buyLinks();
    expect([top, hero, closing].map((a) => a.getAttribute("href"))).toEqual([
      "#offer",
      "#offer",
      "#offer",
    ]);
    fireEvent.click(hero, { ctrlKey: true });
    fireEvent.click(closing, { metaKey: true });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("open one checkout however many are pressed, and say they're busy while it opens", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(await view());
    const { top, hero, closing } = buyLinks();
    fireEvent.click(hero);
    await flush();
    fireEvent.click(closing);
    fireEvent.click(top);
    fireEvent.click(offerButton());
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const link of [top, hero, closing]) {
      expect(link.getAttribute("aria-busy")).toBe("true");
      expect(link.getAttribute("aria-disabled")).toBe("true");
    }
    expect((offerButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("bring the reader to the offer when the checkout can't open, with the reason beside its button", async () => {
    fetchMock.mockReturnValueOnce(json({ error: "boom" }, 500));
    render(await view());
    fireEvent.click(buyLinks().hero);
    await flush();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(document.getElementById("offer")!.contains(alerts[0]!)).toBe(true);
    expect(alerts[0]!.textContent).toBe(
      "We couldn’t prepare secure checkout right now. Please try again."
    );
    expect(scrollIntoView.mock.contexts).toEqual([offerButton()]);
    expect(document.activeElement).toBe(offerButton());
    expect((offerButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("leave the offer's own failure in place, though one was pressed while its checkout opened", async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    render(await view());
    fireEvent.click(offerButton());
    await flush();
    fireEvent.click(buyLinks().top);
    answer(new Response(JSON.stringify({ error: "boom" }), { status: 500 }));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe(
      "We couldn’t prepare secure checkout right now. Please try again."
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("leave the page's other ways to the offer as they are: the practices' line and Mira's box", async () => {
    render(await view());
    const practices = screen.getByRole("link", { name: "See what’s in the guide" });
    fireEvent.click(tab("Ask Mira"));
    const chat = screen.getByRole("link", {
      name: /^Type how it feels, in your own words…\s*Talk$/,
    });
    for (const link of [practices, chat]) {
      expect(link.getAttribute("href")).toBe("#offer");
      fireEvent.click(link);
    }
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
