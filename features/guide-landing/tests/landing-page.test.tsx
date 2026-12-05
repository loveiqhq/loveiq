// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const analytics = vi.hoisted(() => ({
  getGaMeasurementContext: vi.fn(() => ({ clientId: "ga.1", sessionId: "s.1", consent: true })),
}));
vi.mock("@features/analytics/client", () => analytics);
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
import { OPEN_SETTINGS_EVENT } from "@shared/ui/consent/ConsentBanner";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { showSpecialists } from "@features/guides/server/access";

/**
 * The body confidence guide's landing page (/guides/body-confidence), Mark's board
 * PGF-Landing-v6x1-improved-statsD (5 Dec 2026): who sees it, what it says, what it does.
 */

const view = async () => (await GuideLandingRoute()) as ReactElement;

const assign = vi.fn();
const fetchMock = vi.fn();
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

beforeEach(() => {
  vi.clearAllMocks();
  reducedMotion = false;
  vi.mocked(guidePaywallOn).mockResolvedValue(true);
  vi.mocked(showSpecialists).mockResolvedValue(true);
  originalLocation = window.location;
  setLocation("https://www.loveiq.org/guides/body-confidence");
  vi.stubGlobal("fetch", fetchMock);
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
      "question along the way. ",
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
    expect(screen.getByText("A specialist finder")).toBeTruthy();
    cleanup();
    vi.mocked(showSpecialists).mockResolvedValue(false);
    render(await view());
    expect(screen.queryByText("A specialist finder")).toBeNull();
    expect(screen.getByText("Mira, for questions along the way")).toBeTruthy();
  });

  it("links its footer to the site's pages and opens the cookie settings", async () => {
    render(await view());
    const footer = screen.getByRole("contentinfo");
    const hrefs = Object.fromEntries(
      within(footer)
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")])
    );
    expect(hrefs).toEqual({
      Home: "/",
      "About us": "/about",
      Glossary: "/glossary",
      "Trust Center": "/trust-zone",
      Test: "/survey",
      "Privacy Policy": "/privacy-policy",
      "Cookie Policy": "/cookies",
      Imprint: "/imprint",
      "Terms & Conditions": "/terms-and-conditions",
      "Terms of Use": "/terms-of-use",
      "Digital Content Terms": "/digital-content-terms",
      "Medical & Psychological Disclaimer": "/medical-disclaimer",
    });
    // The board marks its footer "same as loveiq.org": the site's Legal column, in its order, with
    // the cookie settings under the cookie policy.
    const legal = within(footer).getByRole("heading", { name: "Legal" }).parentElement;
    expect([...(legal?.querySelectorAll("a, button") ?? [])].map((el) => el.textContent)).toEqual([
      "Privacy Policy",
      "Cookie Policy",
      "Cookie settings",
      "Imprint",
      "Terms & Conditions",
      "Terms of Use",
      "Digital Content Terms",
      "Medical & Psychological Disclaimer",
    ]);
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
  it("shows the theory first, and a tab or 'Meet Mira first' brings its card to the front", async () => {
    render(await view());
    expect(pressed()).toEqual(["The theory"]);
    expect(shownCard()).toEqual(["The theory"]);
    fireEvent.click(tab("Your roadmap"));
    expect(pressed()).toEqual(["Your roadmap"]);
    expect(shownCard()).toEqual(["Your roadmap"]);
    fireEvent.click(screen.getByRole("button", { name: "Meet Mira first" }));
    expect(pressed()).toEqual(["Ask Mira"]);
    expect(shownCard()).toEqual(["Ask Mira"]);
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
    fireEvent.click(screen.getByRole("button", { name: "Meet Mira first" }));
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

  it("lets a reader start a chat with Mira from her card, by the words it shows", async () => {
    render(await view());
    fireEvent.click(screen.getByRole("button", { name: "Meet Mira first" }));
    // Its name is its visible words, so a voice user can say what they see (WCAG 2.5.3).
    const chat = screen.getByRole("link", {
      name: /^Type how it feels, in your own words…\s*Talk$/,
    });
    expect(chat.getAttribute("href")).toBe("/mira");
  });
});

describe("the offer's button", () => {
  const offerButton = () =>
    within(document.getElementById("offer") as HTMLElement).getByRole("button", {
      name: "Get my guide · €3.99",
    });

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
  });

  it("is the only way to checkout: the other buttons lead to the offer", async () => {
    render(await view());
    const toOffer = screen
      .getAllByRole("link", { name: /Get my guide · €3\.99|Get the guide/ })
      .map((a) => a.getAttribute("href"));
    expect(toOffer).toEqual(["#offer", "#offer", "#offer"]);
  });
});
