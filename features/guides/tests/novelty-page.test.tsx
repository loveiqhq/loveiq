// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/server/access", () => ({
  guideAccess: vi.fn(),
  showSpecialists: vi.fn(),
}));
const req = vi.hoisted(() => ({ cookie: "", country: "" }));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ cookie: req.cookie, "cloudfront-viewer-country": req.country }),
}));
vi.mock("@features/guides/ui/track", async (actual) => ({
  ...(await actual<typeof import("@features/guides/ui/track")>()),
  trackGuide: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

import NoveltyGuidePage, { dynamic, metadata } from "@/app/guides/novelty-and-play/read/page";
import { guideAccess, showSpecialists } from "@features/guides/server/access";
import { trackGuide } from "@features/guides/ui/track";

/**
 * The novelty and play guide's own page (/guides/novelty-and-play/read), as Mark's board
 * "NP-Guide-desktop" of 28 Dec 2026 draws it: the first guide's frame, without Mira, with five
 * theory parts, our data on what switches desire on, and two quick wins under the practices.
 */
const view = async (searchParams: Record<string, string> = {}) =>
  (await NoveltyGuidePage({ searchParams: Promise.resolve(searchParams) })) as ReactElement;
const page = async (searchParams: Record<string, string> = {}) =>
  new DOMParser().parseFromString(renderToString(await view(searchParams)), "text/html");
const words = (el: Element | null | undefined) =>
  (el?.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

beforeEach(() => {
  vi.clearAllMocks();
  req.country = "";
  vi.mocked(guideAccess).mockResolvedValue("full");
  vi.mocked(showSpecialists).mockResolvedValue(true);
});
afterEach(cleanup);

describe("the novelty and play guide's page", () => {
  it("draws every section its menu opens, and six practices", async () => {
    const doc = await page();
    expect(words(doc.querySelector("h1"))).toBe("Your guide to more novelty and play in sex");
    for (const id of ["for-you", "why", "practices", "library", "experts"])
      expect(doc.getElementById(id), id).not.toBeNull();
    const cards = [...doc.querySelectorAll('[id^="practice-"]')].filter((e) => /-\d$/.test(e.id));
    expect(cards.map((c) => words(c.querySelector("h3")))).toEqual([
      "Build anticipation",
      "Make feeling wanted visible",
      "Do something new together",
      "Change one part of your routine in bed",
      "Touch without a goal",
      "Share what you’re curious about",
    ]);
  });

  it("comes without Mira (Mark, 28 Dec 2026)", async () => {
    const doc = await page();
    expect(doc.body.textContent).not.toMatch(/Mira/);
    expect(doc.getElementById("chat")).toBeNull();
    expect([...doc.querySelectorAll("a")].map((a) => a.getAttribute("href"))).not.toContain(
      "#chat"
    );
    expect(doc.querySelector('a[href^="/mira"]')).toBeNull();
  });

  it("lights 4 of the 10 people in each of the figure's rows, and names the source under it", async () => {
    const doc = await page();
    const figure = doc.querySelector('[role="img"][aria-label*="4 in 10 men"]')!;
    expect(
      [...figure.children].map((row) =>
        [...row.querySelectorAll("svg")].map((p) => !!p.querySelector('path[stroke="url(#lgp)"]'))
      )
    ).toEqual([1, 2].map(() => Array.from({ length: 10 }, (_, i) => i < 4)));
    expect(words(figure.parentElement)).toContain(
      "Source: LoveIQ live survey, question 16001 (40% of 881 men, 33% of 1,249 women), 2,312 respondents, to 21 Oct 2026."
    );
  });

  it("explains it in five parts, and shows what switches desire on for women and for men", async () => {
    const doc = await page();
    const parts = [...doc.querySelectorAll("#why .m-wslide")];
    expect(parts.map((p) => words(p.querySelector("h3")))).toEqual([
      "Your brain gets used to what it can predict",
      "Love and desire ask for slightly different things",
      "More sex doesn’t automatically mean more excitement",
      "Trying to be exciting can take the excitement away",
      "Novelty is less about what you do, and more about how",
    ]);
    expect(parts[4]!.getAttribute("aria-label")).toBe("Part 5 of 5");
    const data = doc.querySelector('ul[aria-label="What makes women and men want sex"]')!;
    expect([...data.children].map(words)).toEqual([
      "Feeling wanted, desired or chosenWomen65%Men51%",
      "Fun and playWomen38%Men49%",
      "Strong charge, tension or edgeWomen33%Men21%",
      "Trying something newWomen9%Men19%",
    ]);
    expect(data.querySelector<HTMLElement>("[style*=width]")!.style.width).toBe("65%");
  });

  it("gives two quick wins under the practices: another idea is always another one", async () => {
    render(await view());
    const wins = screen
      .getByRole("heading", { name: /^Change one thing tonight/ })
      .closest("article") as HTMLElement;
    const idea = () => words(wins.querySelector("[aria-live]"));
    expect(idea()).toMatch(/^Tonight · When/);
    fireEvent.click(within(wins).getByRole("button", { name: "Pace" }));
    expect(idea()).toBe("Tonight · PaceTake the first ten minutes at half speed.");
    expect(trackGuide).toHaveBeenLastCalledWith("quick_win", "4-1");
    // The board's picker may draw the idea on show again: then the next one of the part comes.
    vi.spyOn(Math, "random").mockReturnValueOnce(0.65).mockReturnValueOnce(0);
    fireEvent.click(within(wins).getByRole("button", { name: "Show me another" }));
    expect(idea()).toBe(
      "Tonight · PaceKissing only for the first fifteen minutes. No rushing past it."
    );
    expect(trackGuide).toHaveBeenLastCalledWith("quick_win", "4-2");
    expect(words(wins)).toContain("15 ideas · keep it to one");
  });

  it("opens each of the library's studies at its publisher, and counts it", async () => {
    render(await view());
    fireEvent.click(screen.getByRole("tab", { name: /Research/ }));
    const studies = within(screen.getByRole("tabpanel", { name: /Research/ })).getAllByRole("link");
    expect(studies).toHaveLength(10);
    for (const study of studies) {
      expect(study).toHaveAttribute(
        "href",
        expect.stringMatching(/^https:\/\/doi\.org\/10\.\d{4}\//)
      );
      expect(study).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(studies[1]).toHaveAccessibleName(/^Broadening your horizons/);
    fireEvent.click(studies[1]!);
    expect(trackGuide).toHaveBeenCalledWith("resource_click", "research-2");
  });

  it("links every paper in the sources at its foot", async () => {
    const foot = (await page()).querySelector("footer");
    const papers = [...(foot?.querySelectorAll('a[href^="https://doi.org/10."]') ?? [])];
    // The board's 17 (28 Dec 2026), books and talks apart.
    expect(papers.map(words)).toHaveLength(17);
    expect(new Set(papers.map((a) => a.getAttribute("href"))).size).toBe(17);
    for (const a of papers) {
      expect(words(a)).toMatch(/^\S[^(]+ \(\d{4}\)$/);
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(words(foot)).toContain(
      "Research: Coulter & Malouff (2013), Couple and Family Psychology · Muise et al. (2019)"
    );
    expect(words(foot)).toContain(
      "Vowels (2023), Sexual and Relationship Therapy · Masters & Johnson (1970)"
    );
  });

  it("opens the help lines by country from its help card, the reader's first", async () => {
    req.country = "DE";
    render(await view());
    const help = screen.getByRole("heading", { name: "When a guide isn’t enough" }).parentElement!;
    fireEvent.click(within(help).getByRole("button", { name: "See help lines by country" }));
    const panel = screen.getByRole("dialog", { name: "Support right now" });
    const countries = within(panel).getAllByRole("heading", { level: 3 }).map(words);
    expect(countries[0]).toMatch(/^Germany/);
    expect(countries).toHaveLength(10);
    expect(within(panel).getAllByRole("list")[0]).toHaveTextContent(/^TelefonSeelsorge: call/);
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("spreads its three stages over four weeks", async () => {
    const doc = await page();
    expect([...doc.querySelectorAll(".rmt-wk")].map(words)).toEqual([
      "Week 1",
      "Week 2",
      "Week 3",
      "Week 4+",
    ]);
    expect(doc.querySelector(".rmt")!.className).toContain("rmt--4");
  });

  it("opens a practice by its anchor, and ignores one the guide doesn't have", async () => {
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = vi.fn();
    window.history.replaceState(null, "", "#practice-7");
    const { unmount } = render(await view());
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.getElementById("practice-1")!.dataset.on).toBe("true");
    unmount();
    window.history.replaceState(null, "", "#practice-6");
    render(await view());
    await vi.waitFor(() => expect(document.getElementById("practice-6")!.dataset.on).toBe("true"));
    window.history.replaceState(null, "", "/");
  });

  it("shares its landing page, which sells it, not the page only a buyer reads", async () => {
    window.history.replaceState(null, "", "/guides/novelty-and-play/read");
    render(await view());
    fireEvent.click(screen.getAllByRole("button", { name: "Share with a friend" })[0]!);
    const whatsapp = screen.getAllByRole("link", { name: "WhatsApp" })[0]!;
    const text = new URL(whatsapp.getAttribute("href")!).searchParams.get("text")!;
    expect(text).toMatch(/^I thought of you when I read this: LoveIQ’s Novelty and Play guide\. /);
    expect(text).toMatch(/\/guides\/novelty-and-play$/);
    window.history.replaceState(null, "", "/");
  });

  it("writes its small labels in sentence case (Mark, 14 Dec 2026)", async () => {
    const doc = await page();
    expect(doc.querySelector(".bcg")!.className).toContain("sentence-labels");
    expect(doc.body.textContent).not.toMatch(/YOU’RE HERE/);
  });

  it("is a buyer's: anyone else goes to the page that sells it", async () => {
    const TOKEN = `gde_${"t".repeat(32)}`;
    req.cookie = `__liq_gd_np=${TOKEN}`;
    try {
      await page({ preview: "1" });
      expect(guideAccess).toHaveBeenLastCalledWith({
        guide: "novelty_play",
        token: TOKEN,
        preview: true,
      });
    } finally {
      req.cookie = "";
    }
    vi.mocked(guideAccess).mockResolvedValue("locked");
    await expect(view()).rejects.toThrow("NEXT_REDIRECT /guides/novelty-and-play");
  });

  it("leaves the specialists out where they may not show", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    const doc = await page();
    expect(doc.getElementById("experts")).toBeNull();
  });

  it("is drawn per request and kept out of search: it's one buyer's page", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.title).toBe("Novelty and Play guide | LoveIQ");
    expect(metadata.robots).toMatchObject({ index: false });
  });
});
