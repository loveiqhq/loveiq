// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { existsSync } from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/analytics/client", () => ({
  getGaMeasurementContext: () => ({ clientId: null, sessionId: null, consent: false }),
  track: vi.fn(),
}));
vi.mock("@features/guides/ui/track", () => ({ trackGuide: vi.fn() }));
vi.mock("posthog-js", () => ({
  default: { capture: vi.fn(), get_property: vi.fn(), get_distinct_id: vi.fn() },
}));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf-token" }));
vi.mock("@features/guide-purchase/server/paywall", () => ({ guidePaywallOn: vi.fn() }));
vi.mock("@features/guides/server/access", () => ({ showSpecialists: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

import NoveltyLandingRoute, { dynamic, metadata } from "@/app/guides/novelty-and-play/page";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { showSpecialists } from "@features/guides/server/access";
import { LANDING } from "../content";

/**
 * The novelty and play guide's landing page (/guides/novelty-and-play), Mark's boards
 * NP-Landing-desktop and NP-Landing-mobile (28 Dec 2026), without Mira. It shares the body
 * confidence guide's page (landing-page.test.tsx holds what both do): here is what differs.
 */

const view = async () => (await NoveltyLandingRoute()) as ReactElement;
const text = () => document.body.textContent!.replace(/\u00a0/g, " ");

beforeEach(() => {
  vi.mocked(guidePaywallOn).mockResolvedValue(true);
  vi.mocked(showSpecialists).mockResolvedValue(true);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("who sees the page", () => {
  it("sends readers to the free guide while the guides aren't sold", async () => {
    vi.mocked(guidePaywallOn).mockResolvedValue(false);
    await expect(view()).rejects.toThrow("NEXT_REDIRECT /guides/novelty-and-play/read");
  });

  it("is drawn per request, names its own address and stays out of search for now", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(String(metadata.alternates?.canonical)).toMatch(/\/guides\/novelty-and-play$/);
    expect(metadata.title).toBe("Novelty and Play guide | LoveIQ");
  });
});

describe("what it says", () => {
  it("sells this guide, at the guides' price and guarantee", async () => {
    render(await view());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Your guide to more novelty and play in sex"
    );
    expect(text()).toContain("€3.99");
    expect(text()).toContain("14-day money-back guarantee");
    const offer = document.getElementById("offer")!;
    expect(within(offer).getByRole("heading", { level: 3 }).textContent).toBe(
      "Novelty and Play guide"
    );
    expect(
      within(offer)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      "The science, in plain words",
      "Six step-by-step practices",
      "A four-week roadmap",
      "Our top books and talks",
      "A specialist finder",
    ]);
  });

  it("comes without Mira, and says nothing of the first guide's (Mark, 28 Dec)", async () => {
    render(await view());
    const page = document.querySelector(".glp")!.textContent!;
    expect(page).not.toMatch(/mira\b/i);
    expect(page).not.toMatch(/body|watcher|seven|2 minutes/i);
    expect(document.querySelector('[href*="/mira"], [href*="body-confidence"]')).toBeNull();
  });

  it("promises the specialist finder only where the guide shows it", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    render(await view());
    expect(screen.queryByText("A specialist finder")).toBeNull();
    expect(text()).not.toContain("find a qualified specialist near you");
    expect(text()).toContain("If you need more support, it shows you where to start.");
  });

  it("gives our newest figures with their source", async () => {
    render(await view());
    // State of Desire 2026, the report of 21 Oct 2026 (2,369 people), and question 16001 to the
    // same day: men 40%, women 33%, people in one exclusive relationship 39%.
    expect(text()).toContain("40%of men who took the LoveIQ test want more excitement");
    expect(text()).toContain("33%of women want the same");
    expect(text()).toContain("exclusive relationships (39%)");
    expect(text()).toContain("77%of people in our data want more variety in sex");
    expect(text()).toContain("2,312 respondents, to 21 Oct 2026");
    expect(text()).toContain("State of Desire 2026 (2,369 people)");
  });

  it("writes its small labels in sentence case (Mark, 14 Dec)", async () => {
    render(await view());
    expect(document.querySelector(".glp.sentence-labels")).toBeTruthy();
    for (const label of document.querySelectorAll(
      ".glp-offer__label, .glp-preview__kicker, .glp-pcard__kicker"
    ))
      expect(label.textContent).toMatch(/[a-z]/);
    expect(screen.getByText("What’s included")).toBeTruthy();
    expect(screen.getByText("Stage 2 · practice 3")).toBeTruthy();
  });

  it("shows only pictures that exist", () => {
    const { faces, books } = LANDING.novelty_play;
    for (const src of [...faces, ...books.map((b) => b.src)])
      expect(existsSync(path.join(process.cwd(), "public", src)), src).toBe(true);
  });
});

describe("the hero's deck of two", () => {
  it("holds the theory and the four-week roadmap, each once", async () => {
    render(await view());
    const tabs = screen.getAllByRole("button", { name: /^(The theory|Your roadmap|Ask Mira)$/ });
    expect(tabs.map((tab) => tab.textContent)).toEqual(["The theory", "Your roadmap"]);
    expect([...document.querySelectorAll(".glp-roadmap__week")].map((w) => w.textContent)).toEqual([
      "Week 1",
      "Week 2",
      "Week 3",
      "Week 4+",
    ]);
    expect(document.querySelector(".glp-roadmap--4")).toBeTruthy();
    expect(document.querySelectorAll(".glp-chip--current")).toHaveLength(1);
  });

  it("turns from the last card back to the first", async () => {
    vi.useFakeTimers();
    render(await view());
    const front = () => document.querySelector('.glp-tab[aria-pressed="true"]')!.textContent;
    expect(front()).toBe("The theory");
    act(() => void vi.advanceTimersByTime(4_500));
    expect(front()).toBe("Your roadmap");
    act(() => void vi.advanceTimersByTime(4_500));
    expect(front()).toBe("The theory");
  });
});

describe("the buy button", () => {
  it("opens this guide's checkout", async () => {
    const fetchMock = vi.fn().mockReturnValue(new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    render(await view());
    fireEvent.click(within(document.getElementById("offer")!).getByRole("button"));
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({
      guide: "novelty_play",
      displayedPriceCents: 399,
    });
  });
});
