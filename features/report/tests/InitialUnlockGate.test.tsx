// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockTrackViewed = vi.fn();
const mockTrackCta = vi.fn();
const mockTrackBack = vi.fn();
const mockTrackBeginCheckout = vi.fn();
const mockSetContext = vi.fn();
const mockTrackExposure = vi.fn();
const mockSetPickerArm = vi.fn();
const mockTrackAmountInvalid = vi.fn();
const mockTrackZeroPrice = vi.fn();
const mockTrackZeroClosed = vi.fn();
const mockTrackZeroOpened = vi.fn();
const mockTrackCheckoutFailed = vi.fn();
vi.mock("@features/analytics/client", () => ({
  setGatePickerArm: (...args: unknown[]) => mockSetPickerArm(...args),
  trackInitialGateAmountInvalid: (...args: unknown[]) => mockTrackAmountInvalid(...args),
  trackInitialGateZeroSheetPrice: (...args: unknown[]) => mockTrackZeroPrice(...args),
  trackInitialGateZeroSheetClosed: (...args: unknown[]) => mockTrackZeroClosed(...args),
  trackInitialGateZeroSheetOpened: (...args: unknown[]) => mockTrackZeroOpened(...args),
  trackInitialGateCheckoutFailed: (...args: unknown[]) => mockTrackCheckoutFailed(...args),
  trackExperimentExposure: (...args: unknown[]) => mockTrackExposure(...args),
  trackInitialGateViewed: (...args: unknown[]) => mockTrackViewed(...args),
  trackInitialGateCta: (...args: unknown[]) => mockTrackCta(...args),
  trackInitialGateBack: (...args: unknown[]) => mockTrackBack(...args),
  trackBeginCheckout: (...args: unknown[]) => mockTrackBeginCheckout(...args),
  setReportSubmissionContext: (...args: unknown[]) => mockSetContext(...args),
  getGaMeasurementContext: () => ({ clientId: "123.456", sessionId: "789", consent: true }),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/report/rpt_abcdefghij0123456789",
  useSearchParams: () => new URLSearchParams("anchor=summary"),
}));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf-token" }));
/** The site's Trustpilot switch and numbers, off unless a test turns them on. */
const trustpilot = { enabled: false, score: null as string | null, count: null as string | null };
vi.mock("@shared/ui/trustpilot/config", () => ({
  isTrustpilotEnabled: () => trustpilot.enabled,
  getTrustpilotConfig: () => ({
    score: trustpilot.score,
    reviewCount: trustpilot.count,
    profileUrl: null,
  }),
  TRUSTPILOT_FALLBACK_URL: "https://www.trustpilot.com/review/loveiq.org",
}));

import InitialUnlockGate from "@features/report/ui/gate/InitialUnlockGate";
import type { InitialUnlockGatePayload } from "@features/report/logic/initialUnlockGate";
import { titleCase } from "@features/report/logic/titleCase";

const GATE: InitialUnlockGatePayload = {
  gate: "initial_unlock",
  priceCents: 199,
  currency: "EUR",
  creditCents: 1000,
  guaranteeDays: 14,
  reportToken: "rpt_abcdefghij0123456789",
  submissionId: 55,
  viewMode: "owner",
};

/** What every IntersectionObserver on the page watches, so a test can say what is in view. */
const observers: Array<{ callback: IntersectionObserverCallback; targets: Element[] }> = [];
class FakeIntersectionObserver {
  readonly root = null;
  readonly rootMargin = "0px";
  readonly thresholds = [0];
  readonly targets: Element[] = [];
  constructor(readonly callback: IntersectionObserverCallback) {
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}
function setMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion: reduce"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
}

const assign = vi.fn();
const reload = vi.fn();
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
      reload,
    },
  });
}
function setReferrer(referrer: string) {
  Object.defineProperty(document, "referrer", { configurable: true, value: referrer });
}

const fetchMock = vi.fn();
function reply(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  );
}

const renderGate = (gate: InitialUnlockGatePayload = GATE) =>
  render(<InitialUnlockGate gate={gate} reportToken={gate.reportToken} reportSessionId={null} />);

/** The visible text of the page, whitespace collapsed (React splits runs into nodes). */
const pageText = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const cardCta = () => screen.getByRole("button", { name: /^unlock now/i });
const stickyCta = () => screen.getByRole("button", { name: /^unlock for/i });
const stickyBar = () => document.querySelector<HTMLElement>("[data-testid='iug-sticky']")!;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  trustpilot.enabled = false;
  trustpilot.score = null;
  trustpilot.count = null;
  observers.length = 0;
  originalLocation = window.location;
  setLocation(`https://www.loveiq.org/report/${GATE.reportToken}`);
  setReferrer("");
  setMotion(false);
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

// Mark, 13 Nov: his page runs as a 50/50 test. Both halves count their exposure at the gate,
// once, so the readout compares readers who reached it; nothing is counted while no test runs.
describe("the EUR 1.99 gate in Mark's 50/50", () => {
  it("counts the reader's half once, as an experiment exposure", () => {
    const { rerender } = renderGate({ ...GATE, revealArm: "control" });
    rerender(
      <InitialUnlockGate
        gate={{ ...GATE, revealArm: "control" }}
        reportToken={GATE.reportToken}
        reportSessionId={null}
      />
    );
    expect(mockTrackExposure).toHaveBeenCalledTimes(1);
    expect(mockTrackExposure).toHaveBeenCalledWith({
      experiment: "gate_reveal_2026_11",
      variant: "control",
      surface: "gate",
    });
  });

  it("counts nothing while no test runs", () => {
    renderGate();
    expect(mockTrackExposure).not.toHaveBeenCalled();
  });
});

describe("the EUR 1.99 gate, as drawn (Figma 1604:2374, 1650:2667)", () => {
  it("says what was found and what it costs to see it", () => {
    renderGate();
    const text = pageText();
    for (const line of [
      "Your Core Archetype was determined",
      "Built from your Answers",
      "Your Personal Results",
      "Find out your core archetype constellation",
      "€1.99",
      "one time payment",
      "14-day money-back guarantee.",
      "Your Core Archetype and what drives it",
      "How you rank against all 14 archetypes",
      "3x full chapters + 4x partly open",
      "€10 credit toward your Full Report",
      "Guaranteed Safe & Secure Checkout",
    ]) {
      expect(text).toContain(line);
    }
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Find Out Your Sexual Archetypes"
    );
    expect(cardCta()).toBeInTheDocument();
  });

  it("pitches the chapters, and why to unlock, in the frame's words", () => {
    renderGate();
    const text = pageText();
    for (const line of [
      "The Questions Your Report Answers.",
      "Start with who you are.",
      "Your Core Archetype, your constellation and how this report was built.",
      "PARTLY OPEN",
      "Which rules about sex did you never agree to?",
      "What turns you on, and what shuts you down?",
      "Where do you and your partners keep missing each other?",
      "Which fantasies belong in your head, and which in your bed?",
      "Why Unlock Your Archetype?",
      "Money-Back Guarantee. Zero Risk.",
      "Learn about your Core Archetype. If it doesn’t land, every cent back, no questions asked.",
      "Your Core Archetype, Explained.",
      "Which archetype leads for you and what that means for your desire and your relationships.",
      "Insights From Hundreds of Research Papers and Books.",
      "Your Archetype is based on insights from hundreds of scientific papers and leading books on sexuality.",
      "Become an Expert Around Your Sexuality",
      "Real People Love & Appreciate Our Insights.",
      "Dorian, 34",
      "Marija Mustapić, 41",
      "14-day money-back",
      "Guaranteed, no questions asked.",
      "Unlock for €1.99 now",
    ]) {
      expect(text).toContain(line);
    }
  });

  it("never promises 7 days: the guarantee is 14", () => {
    renderGate();
    expect(pageText()).not.toMatch(/7-day/);
  });

  it("prints the price, the credit and the guarantee it is sent, not its own", () => {
    renderGate({ ...GATE, priceCents: 249, creditCents: 500, guaranteeDays: 30 });
    const text = pageText();
    expect(text).toContain("€2.49");
    expect(text).toContain("Unlock for €2.49 now");
    expect(text).toContain("€5 credit toward your Full Report");
    // Sync 23.10: the credit leads its line in bold.
    expect(screen.getByText("€5 credit").tagName).toBe("STRONG");
    expect(text).toContain("30-day money-back guarantee.");
    expect(text).not.toContain("€1.99");
  });

  it("sets every heading in the report's 02.10 heading case", () => {
    renderGate();
    const headings = screen.getAllByRole("heading").map((h) => h.textContent ?? "");
    expect(headings.length).toBeGreaterThanOrEqual(5);
    for (const heading of headings) expect(heading).toBe(titleCase(heading));
  });
});

// Tour first (30.10): the gate replaces the report the tour ran over, whose bubble held the
// focus; with nothing focused a screen reader heard nothing change.
describe("focus", () => {
  it("takes the focus as it opens when nothing holds it, without scrolling", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    renderGate();
    expect(document.activeElement).toBe(document.querySelector("main.iug-page"));
    // jsdom never scrolls on focus, so the option itself is what is checked.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("leaves the focus where it is when something holds it", () => {
    const held = document.createElement("button");
    document.body.appendChild(held);
    held.focus();
    renderGate();
    expect(document.activeElement).toBe(held);
    held.remove();
  });
});

describe("the chapter map", () => {
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-iug-chapter="${id}"]`);

  it("lists today's chapters, each as EUR 1.99 opens it", () => {
    renderGate();
    expect(row("introduction")?.dataset.access).toBe("in_full");
    expect(row("core_archetype")?.dataset.access).toBe("in_full");
    expect(row("constellation")?.dataset.access).toBe("in_full");
    expect(row("typical_beliefs")?.dataset.access).toBe("partly_open");
    expect(row("typical_sexual_fantasy_amp_practice_tendencies")?.dataset.access).toBe(
      "partly_open"
    );
    expect(row("attachment_style")?.dataset.access).toBe("locked");
    expect(row("recommendations")?.dataset.access).toBe("locked");
  });

  it("names no chapter the report has dropped", () => {
    renderGate();
    expect(pageText()).not.toContain("Core Insecurities");
    expect(pageText()).not.toContain("Arousal Style");
  });
});

describe("unlocking", () => {
  it("starts the EUR 1.99 checkout from the card and goes to Stripe", async () => {
    fetchMock.mockReturnValue(
      reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_1" })
    );
    renderGate();
    fireEvent.click(cardCta());
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/stripe/initial-unlock");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-csrf-token"]).toBe("csrf-token");
    expect(JSON.parse(String(init.body))).toEqual({
      reportToken: GATE.reportToken,
      reportSessionId: null,
      gaClientId: "123.456",
      gaConsent: true,
      gaSessionId: "789",
    });
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_1");
    expect(mockTrackCta).toHaveBeenCalledWith({ place: "card", amount_cents: 199 });
    expect(mockTrackBeginCheckout).toHaveBeenCalledWith("initial", 1.99, "EUR", {
      amount_cents: 199,
    });
  });

  it("starts it from the sticky bar too, and says so", async () => {
    fetchMock.mockReturnValue(
      reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_2" })
    );
    renderGate();
    fireEvent.click(stickyCta());
    await settle();
    expect(mockTrackCta).toHaveBeenCalledWith({ place: "sticky", amount_cents: 199 });
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_2");
  });

  it("on a preview, opens the report's preview after the EUR 1.99, asking Stripe nothing", async () => {
    setLocation("https://staging.loveiq.org/report?preview=1&v4=1&gate=1&leave=pre");
    render(<InitialUnlockGate gate={GATE} reportToken={null} reportSessionId="sid-1" preview />);
    fireEvent.click(cardCta());
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith("/report?preview=1&v4=1&plan=initial");
    expect(mockTrackCta).not.toHaveBeenCalled();
    expect(mockTrackBeginCheckout).not.toHaveBeenCalled();
  });

  it("reloads into the report when the server says it is already unlocked", async () => {
    fetchMock.mockReturnValue(reply({ error: "already_unlocked" }, 409));
    renderGate();
    fireEvent.click(cardCta());
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
  });

  it("says a server failure in words a reader can use, and lets them try again", async () => {
    fetchMock.mockReturnValue(reply({ error: "Unable to process request." }, 500));
    renderGate();
    fireEvent.click(cardCta());
    await settle();
    expect(screen.getByRole("alert").textContent).toBe(
      "We couldn't prepare secure checkout right now. Please try again."
    );
    expect(cardCta()).not.toBeDisabled();
    expect(mockTrackCheckoutFailed).toHaveBeenCalledWith({
      place: "card",
      reason: "http_error",
      status: 500,
      amount_cents: 199,
    });
  });

  it("passes on what a 4xx says", async () => {
    fetchMock.mockReturnValue(reply({ error: "Please try again later." }, 429));
    renderGate();
    fireEvent.click(cardCta());
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("Please try again later.");
    expect(mockTrackCheckoutFailed).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "http_error", status: 429 })
    );
  });

  it("starts one checkout however often the button is pressed", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderGate();
    fireEvent.click(cardCta());
    fireEvent.click(cardCta());
    fireEvent.click(stickyCta());
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is ready again when the reader comes back from Stripe with the back button", async () => {
    fetchMock.mockReturnValue(
      reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_3" })
    );
    renderGate();
    fireEvent.click(cardCta());
    await settle();
    expect(cardCta()).toBeDisabled();
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(cardCta()).not.toBeDisabled();
  });
});

describe("around the card", () => {
  // Sync 23.10 (Marcus and Fatih): "the call to action should be sticky immediately".
  it("pins the sticky bar from the first paint, beside the card's own button", () => {
    renderGate();
    expect(stickyBar()).not.toHaveAttribute("aria-hidden");
    expect(stickyBar()).not.toHaveAttribute("inert");
    expect(stickyCta()).toBeEnabled();
    expect(cardCta()).toBeEnabled();
  });

  // Sync 26.10 (Marcus): "there is no such thing as back". The way out says what it is and,
  // since 28.10, opens his exit page on this report's own URL (?leave=pre).
  const notReady = () => screen.getByRole("link", { name: "Not ready to unlock yet" });

  it("offers the way out to every reader, whatever brought them here", () => {
    setReferrer("https://mail.google.com/");
    renderGate();
    // The anchor marker is the report's own, not the exit page's.
    expect(notReady()).toHaveAttribute("href", "/report/rpt_abcdefghij0123456789?leave=pre");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("names the way out in its own words, visibly", () => {
    renderGate();
    expect(notReady().textContent).toBe("Not ready to unlock yet");
    expect(notReady()).not.toHaveAttribute("aria-label");
  });

  // The way out stays in the tab (a client-side link), so the landing page would otherwise
  // file its scroll and rage-click signals under this report's submission.
  it("lets go of the report's submission when the reader leaves the gate", () => {
    const { unmount } = renderGate();
    expect(mockSetContext).toHaveBeenLastCalledWith(55);
    unmount();
    expect(mockSetContext).toHaveBeenLastCalledWith(null);
  });

  it("opens the exit page on a history entry of its own, counted once, with where it led", () => {
    setReferrer("https://www.loveiq.org/survey?step=done");
    renderGate();
    const link = notReady();
    const click = fireEvent.click(link);
    // Not followed: the page stays, and the exit page opens over it.
    expect(click).toBe(false);
    expect(window.history.state?.__loveiqExit).toBe("pre");
    // (window.location is the test's stand-in; the document's own URL is where it went.)
    const pushed = new URL(document.URL);
    expect(pushed.pathname).toBe("/report/rpt_abcdefghij0123456789");
    expect(pushed.searchParams.get("leave")).toBe("pre");
    // A second tap is the same exit.
    fireEvent.click(link);
    expect(mockTrackBack).toHaveBeenCalledTimes(1);
    expect(mockTrackBack).toHaveBeenCalledWith({ to: "exit_page" });
  });

  it("publishes its bar's height for the room under the page, and takes it back", () => {
    const root = document.documentElement;
    const { unmount } = renderGate();
    expect(root.style.getPropertyValue("--iug-sticky-h")).toMatch(/^\d+(\.\d+)?px$/);
    unmount();
    expect(root.style.getPropertyValue("--iug-sticky-h")).toBe("");
  });

  it("leaves a new tab to open the exit page there, uncounted", () => {
    window.history.replaceState(null, "");
    renderGate();
    const link = notReady();
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link, { metaKey: true });
    fireEvent.click(link, { ctrlKey: true });
    fireEvent.click(link, { button: 1 });
    expect(mockTrackBack).not.toHaveBeenCalled();
    expect(window.history.state).toBeNull();
  });

  it("counts the gate as seen once, for this reader", () => {
    const { rerender } = renderGate();
    rerender(
      <InitialUnlockGate gate={GATE} reportToken={GATE.reportToken} reportSessionId={null} />
    );
    expect(mockSetContext).toHaveBeenCalledWith(55);
    expect(mockTrackViewed).toHaveBeenCalledTimes(1);
    expect(mockTrackViewed).toHaveBeenCalledWith({ submission_id: 55 });
    // Bound first: the stored row of a reader who came from an email needs the submission.
    expect(mockSetContext.mock.invocationCallOrder[0]).toBeLessThan(
      mockTrackViewed.mock.invocationCallOrder[0]!
    );
  });

  it("fills a progress bar before the badge, unless the reader asks for less motion", () => {
    renderGate();
    expect(document.querySelector("[data-testid='iug-progress']")).not.toBeNull();
    cleanup();
    setMotion(true);
    renderGate();
    expect(document.querySelector("[data-testid='iug-progress']")).toBeNull();
    expect(pageText()).toContain("Your Core Archetype was determined");
  });
});

/** Mark's redesigned page (12 Nov 2026): the gate's payload carries the archetype (gateReveal.ts). */
describe("with the archetype on the gate (report_gate_archetype_reveal)", () => {
  const REVEAL = {
    archetype: "Spark Seeker",
    matchStrength: 43,
    blurb: "Sex comes alive through play, tension, and novelty.",
    aspects: [
      {
        key: "motivation",
        title: "Core motivation",
        subtitle: "What drives your desire",
        value: "Pleasure & Play",
        body: "Sex is about a sense of aliveness.",
        locked: false,
      },
      {
        key: "communication",
        title: "Communication",
        subtitle: "How desire gets spoken",
        value: "Charming",
        body: "Words are part of the foreplay.",
        locked: false,
      },
      {
        key: "initiation",
        title: "Initiation",
        subtitle: "Who makes the first move",
        value: "Active",
        body: "Xxx xxxxx xxxx xxx.",
        locked: true,
      },
      {
        key: "attachment",
        title: "Attachment",
        subtitle: "How closeness is held",
        value: "Avoidant / secure",
        body: "Xxxxx xxx xxxxxx.",
        locked: true,
      },
      {
        key: "power",
        title: "Power",
        subtitle: "Who takes the lead",
        value: "Switch",
        body: "Xxx xxxxx xxxxx.",
        locked: true,
      },
    ],
  } as const;
  const scrollTo = vi.fn();
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo;
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  const renderReveal = () => renderGate({ ...GATE, reveal: REVEAL });

  it("opens on the reader's archetype, its match and its line, in place of the headline", () => {
    renderReveal();
    expect(screen.getByRole("heading", { level: 1, name: "Spark Seeker" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "43% match with Spark Seeker" })).toBeInTheDocument();
    expect(pageText()).toContain("Sex comes alive through play, tension, and novelty.");
    expect(pageText()).not.toContain("Find Out Your");
    // The way out and the badge stay.
    expect(screen.getByRole("link", { name: /not ready to unlock yet/i })).toBeInTheDocument();
    expect(pageText()).toContain("Your Core Archetype was determined");
  });

  it("shows five aspect cards: two open, three locked with their verdicts named", () => {
    renderReveal();
    const carousel = screen.getByRole("region", { name: "Your Core Archetype, aspect by aspect" });
    const cards = carousel.querySelectorAll("[data-gate-aspect]");
    expect(cards).toHaveLength(5);
    expect(pageText()).toContain("Words are part of the foreplay.");
    expect(carousel.querySelectorAll("[data-locked]")).toHaveLength(3);
    expect(pageText()).toContain("Avoidant / secure");
    expect(
      screen.getAllByRole("button", { name: "Locked, opens with your Light Report" })
    ).toHaveLength(3);
  });

  it("moves card by card with its arrows and dots", () => {
    renderReveal();
    expect(screen.getByRole("button", { name: "Previous card" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 308, behavior: "smooth" });
    expect(screen.getByRole("button", { name: "Card 2" })).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("button", { name: "Card 5" }));
    expect(screen.getByRole("button", { name: "Next card" })).toBeDisabled();
  });

  it("takes a locked card's lock down to the plan, its button focused", () => {
    renderReveal();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Locked, opens with your Light Report" })[0]!
    );
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(cardCta());
  });

  it("says why to unlock, names the card the Light Report, and keeps today's promises", () => {
    renderReveal();
    expect(
      screen.getByRole("heading", { name: "Why you should unlock your Light Report" })
    ).toBeInTheDocument();
    for (const item of [
      "Discover other archetypes you score high on",
      "Feel more confident in bed",
      "Ask for what you want, without shame",
      "Bring your desire back when it fades",
    ]) {
      expect(pageText()).toContain(item);
    }
    expect(pageText()).toContain("Your Personal Light Report");
    expect(pageText()).not.toContain("Find out your core archetype constellation");
    expect(pageText()).toContain("14-day money-back guarantee");
    expect(pageText()).not.toContain("7-day");
    expect(pageText()).toContain("3x full chapters + 4x partly open");
  });

  it("draws the page as before when the payload carries no archetype", () => {
    renderGate();
    expect(document.querySelector("[data-gate-reveal]")).toBeNull();
    expect(pageText()).toContain("Find Out Your");
  });
});

// Marcus, 24 Nov 2026 (RFD, board "Paygate · €1,99 (Figma recreation) copy 2"): the half that
// met the Core Archetype page picks its price instead; the other half keeps today's page. His
// hotfix of 27 Nov (board "copy 3" and "Custom €0,00 · Are you sure?"): EUR 1.99 "If money is
// tight" took the EUR 0 tile's place, and an own amount of EUR 0 asks "Are you sure?" first.
// In the picker test (Marcus, 7 Dec 2026) that is its `choose_199` half, today's picker.
describe("Choose your price, today's picker", () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  const renderChoose = () => renderGate({ ...GATE, priceArm: "choose_199" });
  const card = () => document.querySelector<HTMLElement>(".iug-card--choose")!;
  const cta = () => card().querySelector<HTMLButtonElement>(".rpg-card__cta")!;
  const sticky = () => stickyBar().querySelector<HTMLButtonElement>("button")!;
  const amount = () => screen.getByLabelText("Your own amount in euros") as HTMLInputElement;
  const pick = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
  const sent = () =>
    JSON.parse(String(fetchMock.mock.calls.at(-1)![1].body)) as Record<string, unknown>;

  it("draws the board: Unlock Your Sexual Archetypes, the card with four tiles, EUR 6.99 picked", () => {
    renderChoose();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Unlock Your Sexual Archetypes"
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Pay What Is Fair to You, Choose a Price." })
    ).toBeInTheDocument();
    // Today's half keeps today's badge (Marcus's new one is the EUR 3.99 picker's).
    expect(card().querySelector(".iug-card__badge")!.textContent).toBe("Built from your Answers");
    expect(screen.getByRole("group", { name: "Choose your price" })).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.closest("label")!.textContent)).toEqual([
      "€1.99If money is tight",
      "€6.99Recommended",
      "€19.99Support our research",
      "Or set your own",
    ]);
    expect(screen.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
    expect(cta().textContent).toBe("Unlock for €6.99  →");
    expect(sticky().textContent).toBe("Unlock for €6.99 now →");
    // The board's new first line, then today's four, the guarantee above them.
    expect(Array.from(card().querySelectorAll("li")).map((li) => li.textContent)).toEqual([
      "One-time payment, no subscription",
      "Your Core Archetype and what drives it",
      "How you rank against all 14 archetypes",
      "3x full chapters + 4x partly open",
      "€10 credit toward your Full Report",
    ]);
    expect(pageText()).toContain("14-day money-back guarantee.");
    // Nothing of today's card, and no EUR 0 tile: EUR 0 is only ever an own amount.
    expect(pageText()).not.toContain("Your Personal Results");
    expect(pageText()).not.toContain("Paying nothing is fair");
    expect(screen.queryByRole("radio", { name: /€0/ })).toBeNull();
  });

  it("says why the reader chooses, with the income guide under it", () => {
    renderChoose();
    const box = screen.getByRole("region", { name: "Why You Choose the Price" });
    const text = (box.textContent ?? "").replace(/\s+/g, " ");
    for (const line of [
      "We believe in fairness. So you set the price, not us.",
      "Knowing your sexuality shouldn’t depend on your budget.",
      "€1.99Really can’t afford more? Then €1.99 is fair.",
      "Paying more keeps it affordable for those who can’t, and funds our research.",
    ]) {
      expect(text.replace(/ /g, "")).toContain(line.replace(/ /g, ""));
    }
    const guide = screen.getByRole("table", { name: "A fair guide by monthly net income" });
    expect(
      Array.from(guide.querySelectorAll("tr")).map((tr) => [
        tr.querySelector("th")!.textContent,
        tr.querySelector("td")!.textContent,
        tr.className,
      ])
    ).toEqual([
      ["Under €500", "€1.99", ""],
      ["€500 to €2,000", "€6.99", ""],
      ["Over €2,000", "€19.99 or more", "is-highlight"],
    ]);
  });

  it("puts every heading in the report's 02.10 heading case", () => {
    renderChoose();
    for (const h of screen.getAllByRole("heading").map((x) => x.textContent ?? "")) {
      expect(h).toBe(titleCase(h));
    }
  });

  it("has the card's button and the bar follow the pick", () => {
    renderChoose();
    pick(/€1\.99/);
    expect(cta().textContent).toContain("Unlock for €1.99");
    expect(sticky().textContent).toContain("Unlock for €1.99 now");
    pick(/€19\.99/);
    expect(cta().textContent).toContain("Unlock for €19.99");
    fireEvent.focus(amount());
    expect(screen.getByRole("radio", { name: "Or set your own" })).toBeChecked();
    expect(cta().textContent).toContain("Enter your amount");
    fireEvent.change(amount(), { target: { value: "4,5" } });
    expect(cta().textContent).toContain("Unlock for €4.50");
    expect(sticky().textContent).toContain("Unlock for €4.50 now");
    fireEvent.change(amount(), { target: { value: "0.30" } });
    expect(cta().textContent).toContain("Enter your amount");
    expect(pageText()).toContain("Your own amount can be €0, or from €0.50 to €100.");
    expect(amount()).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(amount(), { target: { value: "699" } });
    expect(cta().textContent).toContain("Enter your amount");
    // EUR 0 is no amount out of range: it is the free result, asked about before it is taken.
    fireEvent.change(amount(), { target: { value: "0,00" } });
    expect(cta().textContent).toContain("Get my result for free");
    expect(sticky().textContent).toContain("Get my result for free");
    expect(pageText()).not.toContain("Your own amount can be");
    expect(amount()).not.toHaveAttribute("aria-invalid");
  });

  // A keyboard or screen-reader user arrowing through the four prices stays in the group: the
  // own amount's field takes the focus only when its words are clicked or tapped.
  it("keeps the arrows in the radio group when they reach the own amount", () => {
    renderChoose();
    const own = screen.getByRole("radio", { name: "Or set your own" });
    fireEvent.keyDown(screen.getByRole("radio", { name: /€19\.99/ }), { key: "ArrowRight" });
    fireEvent.click(own);
    expect(own).toBeChecked();
    expect(document.activeElement).not.toBe(amount());
    fireEvent.pointerDown(own);
    pick(/€1\.99/);
    fireEvent.pointerDown(own);
    fireEvent.click(own);
    expect(document.activeElement).toBe(amount());
  });

  // Marcus, 9 Dec 2026 (boards "copy 3" and "copy 4": "many users don't seem to get they can
  // unlock for 0€"): the own amount is a fourth price tile. Its field is a box that reads
  // "€ –.––" (dashes since Fatih's hotfix of 19 Dec, "€ 0.00" before) above its words, "Or set
  // your own", with the tiles' round mark; while the box is empty a caret blinks in it, to say it
  // takes an amount: picked or not since Marcus's ask of 21 Dec 2026, when a recording showed it
  // go as the tile was picked, so nothing said to type.
  it("draws the own amount as a fourth price tile: its field over its words, the round mark, a caret while empty", () => {
    renderChoose();
    const tile = card().querySelector<HTMLElement>('[data-option="custom"]')!;
    const field = tile.querySelector<HTMLElement>(".iug-choose__field")!;
    const words = tile.querySelector<HTMLElement>(".iug-choose__own-label")!;
    // The field comes first in the page, as on the screen.
    expect(field.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field.textContent).toBe("€");
    expect(amount().placeholder).toBe("–.––");
    expect(words.textContent).toBe("Or set your own");
    const mark = tile.querySelector<HTMLElement>(".iug-choose__mark")!;
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark.querySelector("svg")).toBeNull();
    expect(tile.querySelector(".iug-choose__caret")).toHaveAttribute("aria-hidden", "true");

    // Picked and still empty: the caret stays, and the browser's own caret is hidden behind it, so
    // one caret blinks, where the typing goes.
    fireEvent.focus(amount());
    expect(tile).toHaveClass("is-checked");
    expect(mark.querySelector("svg")).not.toBeNull();
    expect(tile.querySelector(".iug-choose__caret")).toHaveAttribute("aria-hidden", "true");
    const css = readFileSync(
      join(process.cwd(), "features/report/ui/gate/gate-choose-price.css"),
      "utf8"
    );
    const at = css.indexOf(".iug-choose__caret + .iug-choose__input {");
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf("}", at))).toContain("caret-color: transparent;");

    // The first key takes it away: the browser's caret goes on after the amount.
    fireEvent.change(amount(), { target: { value: "5" } });
    expect(tile.querySelector(".iug-choose__caret")).toBeNull();

    // Free again with an amount typed: the amount shows, and no caret stands in front of it.
    pick(/€6\.99/);
    expect(tile).not.toHaveClass("is-checked");
    expect(amount().value).toBe("5");
    expect(tile.querySelector(".iug-choose__caret")).toBeNull();

    // Emptied again, the box asks for an amount again.
    fireEvent.change(amount(), { target: { value: "" } });
    expect(tile.querySelector(".iug-choose__caret")).not.toBeNull();
  });

  // A price tile takes a tap anywhere on it; the own amount's, drawn as one, does too: its ring
  // and its edges land in its field, which picks it.
  it("takes a tap on its ring or its edge into its field, picking it", () => {
    renderChoose();
    const tile = card().querySelector<HTMLElement>('[data-option="custom"]')!;
    const own = screen.getByRole("radio", { name: "Or set your own" });
    fireEvent.click(tile.querySelector(".iug-choose__mark")!);
    expect(document.activeElement).toBe(amount());
    expect(own).toBeChecked();

    pick(/€6\.99/);
    amount().blur();
    fireEvent.click(tile);
    expect(document.activeElement).toBe(amount());
    expect(own).toBeChecked();
  });

  // Fatih's hotfix, 19 Dec 2026 (board "copy 2" in Claude Design's "Paygate journey"): on both
  // halves a line under the tiles, over the button, says EUR 0 is a valid price, and the own
  // amount's field reads dashes.
  it.each(["choose_199", "choose_399"] as const)(
    "says under the tiles that €0 is a valid price, the own amount in dashes (%s)",
    (priceArm) => {
      renderGate({ ...GATE, priceArm });
      const note = card().querySelector<HTMLElement>(".iug-choose__zero-note")!;
      expect(note.textContent).toBe("€0 is a valid price too.");
      const tiles = screen.getByRole("group", { name: "Choose your price" });
      expect(tiles.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(note.compareDocumentPosition(cta()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(amount().placeholder).toBe("–.––");
    }
  );

  // Tabbing from the prices to the field and on to the button passes the line under the tiles, so
  // the field says it too: after the range, while a typed amount can't be charged.
  it("has the own amount's field say that €0 is a valid price, after the range when that shows", () => {
    renderChoose();
    expect(amount()).toHaveAccessibleDescription("€0 is a valid price too.");
    fireEvent.change(amount(), { target: { value: "0.30" } });
    const hint = card().querySelector<HTMLElement>(".iug-choose__hint")!;
    const note = card().querySelector<HTMLElement>(".iug-choose__zero-note")!;
    expect(hint.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(amount()).toHaveAccessibleDescription(
      "Your own amount can be €0, or from €0.50 to €100. €0 is a valid price too."
    );
  });

  // Eman, 21 Dec 2026: over "€0 is a valid price too.", a red "can be from €0.50" read as if
  // EUR 0 were refused, so the range an own amount out of it shows names EUR 0 first, on both
  // halves, below the lowest charge and above the highest.
  it.each(["choose_199", "choose_399"] as const)(
    "names €0 first in the range an own amount out of it shows (%s)",
    (priceArm) => {
      renderGate({ ...GATE, priceArm });
      for (const value of ["0,20", "150"]) {
        fireEvent.change(amount(), { target: { value } });
        const hint = card().querySelector<HTMLElement>(".iug-choose__hint")!;
        expect(hint.textContent).toBe("Your own amount can be €0, or from €0.50 to €100.");
      }
    }
  );

  // Marcus, 9 Dec 2026 (boards "copy 3" and "copy 4"): Trustpilot under the card, before the box
  // that says why, on both halves; as on the exit page, only with the site's switch on and both
  // numbers configured, never typed in.
  describe("Trustpilot under the card", () => {
    const turnOn = () => {
      trustpilot.enabled = true;
      trustpilot.score = "4.4";
      trustpilot.count = "10";
    };
    const badge = () =>
      screen.queryByRole("link", {
        name: "Rated Excellent, 4.4 out of 5 on Trustpilot, from 10 reviews",
      });

    it.each(["choose_199", "choose_399"] as const)(
      "sits between the card and the box under it (%s)",
      (priceArm) => {
        turnOn();
        renderGate({ ...GATE, priceArm });
        expect(card().nextElementSibling).toBe(badge());
        expect(badge()!.nextElementSibling).toBe(
          screen.getByRole("region", { name: "Why You Choose the Price" })
        );
        expect((badge()!.textContent ?? "").replace(/\s+/g, " ")).toContain(
          "Excellent · 4.4 out of 5"
        );
      }
    );

    it("is not drawn while the site's switch is off, or without both numbers", () => {
      trustpilot.score = "4.4";
      trustpilot.count = "10";
      const { unmount } = renderChoose();
      expect(screen.queryByRole("link", { name: /trustpilot/i })).toBeNull();
      unmount();
      trustpilot.enabled = true;
      trustpilot.count = null;
      renderChoose();
      expect(screen.queryByRole("link", { name: /trustpilot/i })).toBeNull();
    });

    it("is not on the EUR 1.99 page", () => {
      turnOn();
      renderGate(GATE);
      expect(screen.queryByRole("link", { name: /trustpilot/i })).toBeNull();
    });
  });

  it("sends the pick, and the amount for an own amount; EUR 6.99 begins a checkout of 6.99", async () => {
    fetchMock.mockImplementation(() =>
      reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_1" })
    );
    renderChoose();
    fireEvent.click(cta());
    await settle();
    expect(sent()).toMatchObject({ reportToken: GATE.reportToken, priceOption: "fair" });
    expect(sent()).not.toHaveProperty("amountCents");
    expect(mockTrackCta).toHaveBeenCalledWith({
      place: "card",
      price_option: "fair",
      amount_cents: 699,
    });
    expect(mockTrackBeginCheckout).toHaveBeenCalledWith("initial", 6.99, "EUR", {
      price_option: "fair",
      amount_cents: 699,
    });
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_1");
  });

  it("sends an own amount in cents", async () => {
    fetchMock.mockImplementation(() =>
      reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_2" })
    );
    renderChoose();
    fireEvent.focus(amount());
    fireEvent.change(amount(), { target: { value: "12,50" } });
    fireEvent.click(sticky());
    await settle();
    expect(sent()).toMatchObject({ priceOption: "custom", amountCents: 1250 });
    expect(mockTrackCta).toHaveBeenCalledWith({
      place: "sticky",
      price_option: "custom",
      amount_cents: 1250,
    });
  });

  it("charges EUR 1.99 for the tile for when money is tight", async () => {
    fetchMock.mockImplementation(() =>
      reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_3" })
    );
    renderChoose();
    pick(/€1\.99/);
    fireEvent.click(cta());
    await settle();
    expect(sent()).toMatchObject({ priceOption: "tight" });
    expect(sent()).not.toHaveProperty("amountCents");
    expect(mockTrackBeginCheckout).toHaveBeenCalledWith("initial", 1.99, "EUR", {
      price_option: "tight",
      amount_cents: 199,
    });
  });

  describe("an own amount of EUR 0: the board's “Are you sure?”", () => {
    const sheet = () => screen.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." });
    const inSheet = (name: string) => within(sheet()).getByRole("button", { name });
    const typeZero = () => {
      fireEvent.focus(amount());
      fireEvent.change(amount(), { target: { value: "0" } });
    };

    it("asks first, from either button, with the fair guide and the three prices, and sends nothing", () => {
      renderChoose();
      typeZero();
      fireEvent.click(cta());
      expect(sheet()).toBeInTheDocument();
      const heading = within(sheet()).getByRole("heading", { level: 2 }).textContent ?? "";
      expect(heading).toBe(titleCase(heading));
      const text = (sheet().textContent ?? "").replace(/\s+/g, " ");
      expect(text).toContain(
        "That’s okay if money is really tight. We believe in fairness, so you set the price, not us."
      );
      expect(text).toContain(
        "Every payment keeps LoveIQ affordable for those who can’t pay more, and funds our research."
      );
      const guide = within(sheet()).getByRole("table", {
        name: "A fair guide by monthly net income",
      });
      expect(Array.from(guide.querySelectorAll("tr")).map((tr) => tr.textContent)).toEqual([
        "Under €500€1.99",
        "€500 to €2,000€6.99",
        "Over €2,000€19.99 or more",
      ]);
      const prices = within(within(sheet()).getByRole("group")).getAllByRole("button");
      expect(prices.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
        ["€1.99", "false"],
        ["€6.99", "true"],
        ["€19.99", "false"],
      ]);
      expect(inSheet("Unlock for €6.99")).toBeInTheDocument();
      expect(inSheet("Yes, continue for free")).toBeInTheDocument();
      // The page behind it can't be reached while it is up.
      expect(document.querySelector("main")).toHaveAttribute("inert");
      expect(fetchMock).not.toHaveBeenCalled();

      // Escape is cancelled as it closes the sheet: a close request made of it would reach the
      // gate's own watcher once the sheet is gone, and open the exit page.
      expect(fireEvent.keyDown(sheet(), { key: "Escape" })).toBe(false);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.querySelector("main")).not.toHaveAttribute("inert");
      fireEvent.click(sticky());
      expect(sheet()).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("takes EUR 0 only from “Yes, continue for free”: the report the server opened, no checkout begun", async () => {
      const opened = `https://www.loveiq.org/report/${GATE.reportToken}?unlocked=initial`;
      fetchMock.mockImplementation(() => reply({ enabled: true, url: opened }));
      renderChoose();
      typeZero();
      fireEvent.click(sticky());
      fireEvent.click(inSheet("Yes, continue for free"));
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sent()).toMatchObject({ reportToken: GATE.reportToken, priceOption: "free" });
      expect(sent()).not.toHaveProperty("amountCents");
      expect(mockTrackBeginCheckout).not.toHaveBeenCalled();
      // The press that opened it, then its own: told apart from the card's by its place.
      expect(mockTrackCta.mock.calls).toEqual([
        [{ place: "sticky", price_option: "custom", amount_cents: 0 }],
        [{ place: "zero_sheet", price_option: "free", amount_cents: 0 }],
      ]);
      // The press is no close: the sheet stays up until the report opens.
      expect(mockTrackZeroClosed).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith(opened);
    });

    it("begins a checkout from its prices instead, its button following the pick", async () => {
      fetchMock.mockImplementation(() =>
        reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_4" })
      );
      renderChoose();
      typeZero();
      fireEvent.click(cta());
      fireEvent.click(inSheet("€19.99"));
      expect(inSheet("€19.99")).toHaveAttribute("aria-pressed", "true");
      expect(inSheet("€6.99")).toHaveAttribute("aria-pressed", "false");
      expect(mockTrackZeroPrice).toHaveBeenCalledWith({
        price_option: "support",
        amount_cents: 1999,
      });
      fireEvent.click(inSheet("Unlock for €19.99"));
      await settle();
      expect(sent()).toMatchObject({ priceOption: "support" });
      expect(sent()).not.toHaveProperty("amountCents");
      expect(mockTrackCta).toHaveBeenLastCalledWith({
        place: "zero_sheet",
        price_option: "support",
        amount_cents: 1999,
      });
      expect(mockTrackBeginCheckout).toHaveBeenCalledWith("initial", 19.99, "EUR", {
        price_option: "support",
        amount_cents: 1999,
      });
      expect(mockTrackZeroClosed).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_4");
    });

    it("closes with nothing sent from its handle, the page behind it or Back, the button that opened it focused again", () => {
      renderChoose();
      typeZero();
      fireEvent.click(cta());
      fireEvent.click(inSheet("Close"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(cta());

      fireEvent.click(sticky());
      fireEvent.click(document.querySelector(".iug-zero__backdrop")!);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(sticky());

      fireEvent.click(cta());
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockTrackZeroClosed.mock.calls).toEqual([
        [{ via: "handle" }],
        [{ via: "backdrop" }],
        [{ via: "browser_back" }],
      ]);
    });

    // Review of #967: its buttons leave it up (the redirect, a failure, a Back from Stripe), and
    // each counted a close, so the real close after them was a second one.
    it("counts one close per open, its buttons pressed before it or not", async () => {
      fetchMock.mockImplementation(() => reply({ error: "Service unavailable." }, 503));
      renderChoose();
      typeZero();
      fireEvent.click(cta());
      fireEvent.click(inSheet("Yes, continue for free"));
      await settle();
      fireEvent.click(inSheet("Unlock for €6.99"));
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(sheet()).toBeInTheDocument();
      expect(mockTrackZeroClosed).not.toHaveBeenCalled();
      fireEvent.click(inSheet("Close"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mockTrackZeroClosed.mock.calls).toEqual([[{ via: "handle" }]]);
    });

    it("says inside it when the free result can't be opened", async () => {
      fetchMock.mockImplementation(() => reply({ error: "Service unavailable." }, 503));
      renderChoose();
      typeZero();
      fireEvent.click(cta());
      fireEvent.click(inSheet("Yes, continue for free"));
      await settle();
      // A 5xx body is internal: the page's own words for it, as on the card.
      expect(within(sheet()).getByRole("alert").textContent).toMatch(/couldn.t prepare/i);
      expect(inSheet("Yes, continue for free")).not.toBeDisabled();
      expect(mockTrackCheckoutFailed).toHaveBeenCalledWith({
        place: "zero_sheet",
        reason: "http_error",
        status: 503,
        price_option: "free",
        amount_cents: 0,
      });
    });

    // Review of #799: the sheet opens under the finger, its "Yes, continue for free" where the
    // sticky bar's button was, so a double tap's second tap took EUR 0 unseen (measured on
    // Pixel 7 and iPhone 15 Pro at 200 to 350 ms). The exit page's tap shield takes it instead.
    it("takes no tap for a moment as it opens, and counts the press as any Unlock press", () => {
      // Shields the tests before this one put up are still on their real-time 400 ms.
      document.querySelectorAll("[data-exit-tap-shield]").forEach((el) => el.remove());
      vi.useFakeTimers();
      try {
        renderChoose();
        typeZero();
        fireEvent.click(sticky());
        expect(sheet()).toBeInTheDocument();
        expect(document.querySelector("[data-exit-tap-shield]")).not.toBeNull();
        expect(mockTrackCta).toHaveBeenCalledWith({
          place: "sticky",
          price_option: "custom",
          amount_cents: 0,
        });
        act(() => {
          vi.advanceTimersByTime(400);
        });
        expect(document.querySelector("[data-exit-tap-shield]")).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    // Review of #799: its keys worked only while the focus was inside it. A button pressed in it
    // is disabled while its checkout starts, which drops the focus to the page, and Safari skips
    // buttons on Tab by default, which let the focus leave it. Every key is taken on the window.
    it("closes on Escape and keeps Tab inside it, wherever the focus is", () => {
      renderChoose();
      typeZero();
      fireEvent.click(cta());
      const buttons = within(sheet()).getAllByRole("button");
      (document.activeElement as HTMLElement | null)?.blur();
      expect(fireEvent.keyDown(document.body, { key: "Tab" })).toBe(false);
      expect(document.activeElement).toBe(buttons[0]);
      fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(buttons.at(-1));
      fireEvent.keyDown(document.body, { key: "Tab" });
      expect(document.activeElement).toBe(buttons[0]);
      (document.activeElement as HTMLElement).blur();
      expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mockTrackZeroClosed).toHaveBeenCalledWith({ via: "escape" });
    });

    it("opens without an error the card's button met before it", async () => {
      fetchMock.mockImplementation(() => reply({ error: "Service unavailable." }, 503));
      renderChoose();
      fireEvent.click(cta());
      await settle();
      expect(screen.getByRole("alert").textContent).toMatch(/couldn.t prepare/i);
      typeZero();
      fireEvent.click(cta());
      expect(within(sheet()).queryByRole("alert")).toBeNull();
    });
  });

  it("sends nothing for an own amount that can't be charged: its field takes the focus", async () => {
    renderChoose();
    fireEvent.focus(amount());
    fireEvent.change(amount(), { target: { value: "0,2" } });
    fireEvent.click(sticky());
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(amount());
    expect(scrollIntoView).toHaveBeenCalled();
    expect(mockTrackCta).not.toHaveBeenCalled();
    expect(mockTrackAmountInvalid).toHaveBeenCalledWith({ place: "sticky", reason: "below_min" });
  });

  it("names why an own amount can't be charged: none typed, not an amount, or over EUR 100", () => {
    renderChoose();
    fireEvent.focus(amount());
    fireEvent.click(cta());
    for (const value of ["abc", "150"]) {
      fireEvent.change(amount(), { target: { value } });
      fireEvent.click(cta());
    }
    expect(mockTrackAmountInvalid.mock.calls).toEqual([
      [{ place: "card", reason: "empty" }],
      [{ place: "card", reason: "unreadable" }],
      [{ place: "card", reason: "above_max" }],
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("brings the picker into view, its pick focused, when the exit page sends the reader back", () => {
    renderChoose();
    act(() => {
      window.dispatchEvent(new Event("iug:pick-price"));
    });
    expect(scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /€6\.99/ }));
  });

  // Marcus, 9 Dec 2026 (board "Main-c07s"): the exit page's "Unlock for €0" leads to the same
  // "Are you sure?" sheet, so EUR 0 is still taken only by its "Yes, continue for free".
  it("opens “Are you sure?” when the exit page's €0 button sends the reader back: the picker in view under it, the pick untouched, the card's button focused as it closes", () => {
    renderChoose();
    const shields = () => document.querySelectorAll("[data-exit-tap-shield]").length;
    const before = shields();
    act(() => {
      window.dispatchEvent(new Event("iug:zero-sheet"));
    });
    const sheet = screen.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." });
    expect(scrollIntoView).toHaveBeenCalled();
    // Shielded as the gate's own buttons are: a double tap's second tap lands on the sheet.
    expect(shields()).toBe(before + 1);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cta());
    expect(screen.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
  });

  // Instantly (reviewer, 9 Dec 2026): where Lenis is off, on a phone and under reduced motion, the
  // page glides (html { scroll-behavior: smooth }), and the sheet's scroll lock pins the page
  // where the glide began, so the card's button it focuses as it closes was out of view.
  it("brings the picker into view instantly as the exit page's €0 button opens the sheet, past the page's smooth scrolling", () => {
    const html = document.documentElement;
    const before = html.style.scrollBehavior;
    const seen: Array<{ options: unknown; scrollBehavior: string }> = [];
    Element.prototype.scrollIntoView = vi.fn((options?: unknown) => {
      seen.push({ options, scrollBehavior: html.style.scrollBehavior });
    }) as unknown as Element["scrollIntoView"];
    renderChoose();
    act(() => {
      window.dispatchEvent(new Event("iug:zero-sheet"));
    });
    expect(seen).toEqual([
      { options: { block: "center", behavior: "instant" }, scrollBehavior: "auto" },
    ]);
    expect(html.style.scrollBehavior).toBe(before);
  });

  // Fatih, 18 Dec 2026: I1's "Open it for €0" leads to the same sheet. Its link (`?free=1`, read by
  // ReportPage) opens the page with the sheet up, over the picker brought into view at once. No
  // button on the page was pressed, so none is counted.
  it("opens “Are you sure?” as the page opens from I1's €0 link: the picker in view under it at once, no press counted, the card's button focused as it closes, and only once", () => {
    document.cookie = "cookieyes-consent=action:yes";
    const html = document.documentElement;
    const seen: Array<{ options: unknown; scrollBehavior: string }> = [];
    Element.prototype.scrollIntoView = vi.fn((options?: unknown) => {
      seen.push({ options, scrollBehavior: html.style.scrollBehavior });
    }) as unknown as Element["scrollIntoView"];
    const gate = { ...GATE, priceArm: "choose_199" };
    const page = (
      <InitialUnlockGate
        gate={gate}
        reportToken={gate.reportToken}
        reportSessionId={null}
        openZeroSheet
      />
    );
    const { rerender } = render(page);
    const sheet = screen.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." });
    expect(seen).toEqual([
      { options: { block: "center", behavior: "instant" }, scrollBehavior: "auto" },
    ]);
    expect(mockTrackCta).not.toHaveBeenCalled();
    // Not a press, but the sheet was shown: counted with what opened it, once.
    expect(mockTrackZeroOpened).toHaveBeenCalledTimes(1);
    expect(mockTrackZeroOpened).toHaveBeenCalledWith({ from: "link" });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cta());
    expect(screen.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
    rerender(page);
    expect(screen.queryByRole("dialog")).toBeNull();
    document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  it("waits for the cookie question before it opens from I1's €0 link: the banner would cover the sheet's buttons", () => {
    Element.prototype.scrollIntoView = vi.fn() as unknown as Element["scrollIntoView"];
    const gate = { ...GATE, priceArm: "choose_199" };
    render(
      <InitialUnlockGate
        gate={gate}
        reportToken={gate.reportToken}
        reportSessionId={null}
        openZeroSheet
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockTrackZeroOpened).not.toHaveBeenCalled();
    act(() => {
      document.cookie = "cookieyes-consent=action:yes";
      window.dispatchEvent(new CustomEvent("liq:consent-change", { detail: {} }));
    });
    expect(
      screen.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." })
    ).toBeInTheDocument();
    expect(mockTrackZeroOpened).toHaveBeenCalledWith({ from: "link" });
    document.cookie = "cookieyes-consent=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  it("leaves the EUR 1.99 page alone when it opens from I1's €0 link", () => {
    render(
      <InitialUnlockGate
        gate={GATE}
        reportToken={GATE.reportToken}
        reportSessionId={null}
        openZeroSheet
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockTrackZeroOpened).not.toHaveBeenCalled();
  });

  it("leaves the EUR 1.99 page alone when the €0 sheet is asked for", () => {
    renderGate(GATE);
    act(() => {
      window.dispatchEvent(new Event("iug:zero-sheet"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts the picker test's exposure in its half, never the reveal's", () => {
    renderChoose();
    expect(mockTrackExposure).toHaveBeenCalledTimes(1);
    expect(mockTrackExposure).toHaveBeenCalledWith({
      experiment: "gate_price_2026_12",
      variant: "choose_199",
      surface: "gate",
    });
  });

  // Every later PostHog event on the page (autocapture on the tiles, the buttons, checkout, the
  // exit page) carries the half, the view and the exposure included.
  it("registers its half with PostHog once, before the view and the exposure are counted", () => {
    renderChoose();
    expect(mockSetPickerArm.mock.calls).toEqual([["choose_199"]]);
    const registered = mockSetPickerArm.mock.invocationCallOrder[0]!;
    expect(registered).toBeLessThan(mockTrackViewed.mock.invocationCallOrder[0]!);
    expect(registered).toBeLessThan(mockTrackExposure.mock.invocationCallOrder[0]!);
  });

  // Choose your price off: everyone meets the EUR 1.99 page again. So does a page an older
  // server answered during a release, whose halves this page doesn't know: it still sells. A
  // picker half registered on an earlier page is dropped, so it rides on none of this page's events.
  it("meets today's EUR 1.99 page while Choose your price is off, counted in no price test", () => {
    for (const priceArm of [undefined, "fixed", "choose"]) {
      mockTrackExposure.mockClear();
      mockSetPickerArm.mockClear();
      const { unmount } = renderGate({ ...GATE, priceArm: priceArm as never });
      expect(mockTrackExposure).not.toHaveBeenCalled();
      expect(mockSetPickerArm.mock.calls).toEqual([[null]]);
      expect(pageText()).toContain("Find Out Your");
      expect(pageText()).toContain("Your Personal Results");
      expect(cardCta()).toBeInTheDocument();
      expect(screen.queryByRole("radio")).toBeNull();
      unmount();
    }
  });

  // Marcus, 7 Dec 2026 (board "Paygate · €1,99 (Figma recreation) copy 4"): the half that met
  // the EUR 1.99 page chooses too, on his picker: EUR 6.99 first and picked, "Most fair", and
  // EUR 3.99 where 1.99 was, "If the money is tight" (Fatih's words, 7 Dec). Since 9 Dec it also
  // has its own headline, badge and card title; the rest is today's picker, word for word.
  describe("Marcus's EUR 3.99 picker, for the half that met the EUR 1.99 page", () => {
    const renderMarcus = () => renderGate({ ...GATE, priceArm: "choose_399" });

    // Marcus, 9 Dec 2026 (board "copy 4", his "one more modification on the new test"): this
    // half's headline, badge and card title say up front that the reader sets the price.
    it("draws his board: Choose a Price Fair to You, Unlock your report, Pick Any Price or Set One, EUR 6.99 most fair and picked, EUR 3.99 if the money is tight, 19.99, an own amount", () => {
      renderMarcus();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Choose a Price Fair to You"
      );
      expect(
        screen.getByRole("heading", { level: 2, name: "Pick Any Price or Set One" })
      ).toBeInTheDocument();
      expect(card().querySelector(".iug-card__badge")!.textContent).toBe("Unlock your report");
      // Today's half's words stay with today's half.
      expect(pageText()).not.toContain("Sexual Archetypes");
      expect(pageText()).not.toContain("Pay What Is");
      expect(pageText()).not.toContain("Built from your Answers");
      expect(screen.getAllByRole("radio").map((r) => r.closest("label")!.textContent)).toEqual([
        "€6.99Most fair",
        "€3.99If the money is tight",
        "€19.99Support our research",
        "Or set your own",
      ]);
      expect(screen.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
      expect(cta().textContent).toBe("Unlock for €6.99  →");
      expect(sticky().textContent).toBe("Unlock for €6.99 now →");
      expect(Array.from(card().querySelectorAll("li")).map((li) => li.textContent)).toEqual([
        "One-time payment, no subscription",
        "Your Core Archetype and what drives it",
        "How you rank against all 14 archetypes",
        "3x full chapters + 4x partly open",
        "€10 credit toward your Full Report",
      ]);
      expect(pageText()).not.toContain("Recommended");
    });

    it("puts every heading in the report's 02.10 heading case", () => {
      renderMarcus();
      for (const h of screen.getAllByRole("heading").map((x) => x.textContent ?? "")) {
        expect(h).toBe(titleCase(h));
      }
    });

    it("says EUR 3.99 is fair for whoever really can't afford more, and starts the guide at it", () => {
      renderMarcus();
      const box = screen.getByRole("region", { name: "Why You Choose the Price" });
      expect((box.textContent ?? "").replace(/\s+/g, "")).toContain(
        "€3.99Reallycan’taffordmore?Then€3.99isfair."
      );
      const guide = screen.getByRole("table", { name: "A fair guide by monthly net income" });
      expect(Array.from(guide.querySelectorAll("tr")).map((tr) => tr.textContent)).toEqual([
        "Under €500€3.99",
        "€500 to €2,000€6.99",
        "Over €2,000€19.99 or more",
      ]);
      // Nowhere on the page: this half never meets EUR 1.99.
      expect(pageText()).not.toContain("€1.99");
    });

    it("charges EUR 3.99 for its money-is-tight tile, sent as a pick of its own", async () => {
      fetchMock.mockImplementation(() =>
        reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_5" })
      );
      renderMarcus();
      pick(/€3\.99/);
      expect(cta().textContent).toContain("Unlock for €3.99");
      expect(sticky().textContent).toContain("Unlock for €3.99 now");
      fireEvent.click(cta());
      await settle();
      expect(sent()).toMatchObject({ reportToken: GATE.reportToken, priceOption: "tight399" });
      expect(sent()).not.toHaveProperty("amountCents");
      expect(mockTrackBeginCheckout).toHaveBeenCalledWith("initial", 3.99, "EUR", {
        price_option: "tight399",
        amount_cents: 399,
      });
    });

    it("asks “Are you sure?” about EUR 0 with its own prices from the lowest up, EUR 6.99 picked", async () => {
      fetchMock.mockImplementation(() =>
        reply({ enabled: true, url: "https://checkout.stripe.com/c/pay/cs_6" })
      );
      renderMarcus();
      fireEvent.focus(amount());
      fireEvent.change(amount(), { target: { value: "0" } });
      fireEvent.click(cta());
      const sheet = screen.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." });
      const guide = within(sheet).getByRole("table", {
        name: "A fair guide by monthly net income",
      });
      expect(guide.querySelector("tr")!.textContent).toBe("Under €500€3.99");
      const prices = within(within(sheet).getByRole("group")).getAllByRole("button");
      expect(prices.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
        ["€3.99", "false"],
        ["€6.99", "true"],
        ["€19.99", "false"],
      ]);
      fireEvent.click(within(sheet).getByRole("button", { name: "€3.99" }));
      fireEvent.click(within(sheet).getByRole("button", { name: "Unlock for €3.99" }));
      await settle();
      expect(sent()).toMatchObject({ priceOption: "tight399" });
      expect(mockTrackBeginCheckout).toHaveBeenCalledWith("initial", 3.99, "EUR", {
        price_option: "tight399",
        amount_cents: 399,
      });
    });

    it("brings its picker into view with EUR 6.99 focused when the exit page sends the reader back", () => {
      renderMarcus();
      act(() => {
        window.dispatchEvent(new Event("iug:pick-price"));
      });
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: /€6\.99/ }));
    });

    it("opens its own “Are you sure?”, EUR 3.99 first, when the exit page's €0 button sends the reader back", () => {
      renderMarcus();
      act(() => {
        window.dispatchEvent(new Event("iug:zero-sheet"));
      });
      const sheet = screen.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." });
      expect(
        within(within(sheet).getByRole("group"))
          .getAllByRole("button")
          .map((b) => b.textContent)
      ).toEqual(["€3.99", "€6.99", "€19.99"]);
    });

    it("counts the picker test's exposure in its half, and registers it with PostHog", () => {
      renderMarcus();
      expect(mockSetPickerArm.mock.calls).toEqual([["choose_399"]]);
      expect(mockTrackExposure).toHaveBeenCalledTimes(1);
      expect(mockTrackExposure).toHaveBeenCalledWith({
        experiment: "gate_price_2026_12",
        variant: "choose_399",
        surface: "gate",
      });
    });
  });
});
