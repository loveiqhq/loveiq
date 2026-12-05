// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/server/access", () => ({
  guideAccess: vi.fn(),
  showSpecialists: vi.fn(),
}));
// A visitor in Germany, as the hosting platform tells the page, and the cookies they send.
const req = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      "x-vercel-ip-country": "DE",
      "cloudfront-viewer-country": "DE",
      ...(req.cookie ? { cookie: req.cookie } : {}),
    }),
}));
// Signed out, and never stopped as under 18 (Mira's own checks, read by the page as /mira's).
const account = vi.hoisted(() => ({ signedIn: false, minor: false }));
vi.mock("@features/mira/server/session", () => ({
  getMiraAccount: async () => (account.signedIn ? { id: "u1", email: "a@example.com" } : null),
}));
vi.mock("@features/mira/server/minor", () => ({ isMinor: async () => account.minor }));
vi.mock("@features/guides/ui/track", async (actual) => ({
  ...(await actual<typeof import("@features/guides/ui/track")>()),
  trackGuide: vi.fn(),
}));

import MiraGuidePage, { dynamic, metadata } from "@/app/mira/guide/page";
import * as COPY from "@features/guides/content/body-confidence";
import * as LISTS from "@features/guides/content/body-confidence-lists";
import { NAV_SECTIONS } from "@features/guides/content/body-confidence-lists";
import { GUIDE_SECTIONS, PRACTICE_OUTLINE } from "@features/guides/outline";
import { guideAccess, showSpecialists } from "@features/guides/server/access";
import { GUIDE_FREE_CONTENT } from "@features/guides/server/content";
import { contrast, gradientColours } from "@shared/testing/contrast";

/** The guide's page (/mira/guide): who sees what, and the anchors Mira links to. */

const view = async (searchParams: Record<string, string> = {}) =>
  (await MiraGuidePage({ searchParams: Promise.resolve(searchParams) })) as ReactElement;

const page = async (searchParams: Record<string, string> = {}) =>
  new DOMParser().parseFromString(renderToString(await view(searchParams)), "text/html");

const TOKEN = `gde_${"t".repeat(32)}`;

/** What the outline may show anywhere (features/guides/outline.ts): practice names, stages… */
const OUTLINE = new Set<string>([
  ...PRACTICE_OUTLINE.flatMap((p) => [p.name, p.time, p.when, p.stage]),
  ...GUIDE_SECTIONS.map((s) => s.title),
  ...NAV_SECTIONS.map(([, label]) => label),
]);

/** Every string in a piece of content, however deep. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** The free half's own words: the sources footer names the same papers the theory cites. */
const FREE = strings(GUIDE_FREE_CONTENT).join("\n");

/**
 * Every string of the sections the free half locks (the theory, Mira's card, the practices and
 * their roadmap, the library, the specialists), long enough to be the guide's own words, less
 * what the free half says itself.
 */
function lockedLines(): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    for (const s of strings(v)) {
      if (s.length < 20 || s.startsWith("/") || s.startsWith("http")) continue;
      if (!OUTLINE.has(s) && !FREE.includes(s)) out.push(s);
    }
  };
  [
    COPY.THEORY,
    COPY.MIRA_PREVIEW,
    COPY.PRACTICE_COPY,
    COPY.LIBRARY_COPY,
    COPY.SPECIALISTS,
    LISTS.PRACTICES,
    LISTS.STAGES,
    LISTS.WEEKS,
    LISTS.WHY_TABS,
    LISTS.SHIFTS,
    LISTS.MORE_BELIEFS,
    LISTS.CHAT_START,
    LISTS.CHAT_START_CHIPS,
    LISTS.LIBRARY,
    LISTS.LIBRARY_TABS,
    LISTS.TOP3,
    LISTS.PAPERS,
    LISTS.SPECIALIST_EXAMPLES,
    LISTS.MATCH_QUESTIONS,
  ].forEach(walk);
  return out;
}

/** What a page says, decoded: its text and every attribute's value (alt, aria-label, href…). */
const said = (doc: Document) =>
  [
    doc.documentElement.textContent ?? "",
    ...[...doc.querySelectorAll("*")].flatMap((el) => [...el.attributes].map((a) => a.value)),
  ].join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(guideAccess).mockResolvedValue("full");
  vi.mocked(showSpecialists).mockResolvedValue(true);
});
afterEach(cleanup);

describe("the guide's page", () => {
  it("draws the whole guide, with every section the menu opens and every practice Mira links to", async () => {
    const doc = await page();
    expect(doc.querySelector("h1")?.textContent).toBe("Your guide to more body confidence in sex");
    expect(doc.querySelector("main#main-content")).not.toBeNull();
    for (const [id] of NAV_SECTIONS) expect(doc.getElementById(id), id).not.toBeNull();
    for (let n = 1; n <= 7; n++)
      expect(doc.getElementById(`practice-${n}`), `practice-${n}`).not.toBeNull();
    const foot = doc.querySelector("footer")!;
    expect(foot.textContent).toContain(COPY.SOURCES.note);
    expect(foot.querySelector('nav[aria-label="Legal"]')).not.toBeNull();
  });

  it("lights 9 of the figure's 20 people: almost half, as the survey's 45% (Mark, 3 Dec)", async () => {
    const doc = await page();
    const figure = doc.querySelector(`[role="img"][aria-label="${COPY.HERO.figureLabel}"]`)!;
    const people = [...figure.querySelectorAll("svg")];
    expect(people).toHaveLength(20);
    expect(people.filter((p) => p.querySelector('path[stroke="url(#lgp)"]'))).toHaveLength(9);
    expect(figure.parentElement!.textContent).toContain("Almost half of women");
  });

  it("names no source in the hero, only in the guide's sources at its foot (Mark, 4 Dec)", async () => {
    const doc = await page();
    const figure = doc.querySelector(`[role="img"][aria-label="${COPY.HERO.figureLabel}"]`)!;
    expect(figure.parentElement!.textContent).not.toMatch(/Source|16001|2,312/);
    expect(COPY.HERO).not.toHaveProperty("source");
    expect(doc.body.textContent).toContain(COPY.SOURCES.text);
  });

  it("words the hero's practice button in white on colours that read at 4.5:1, as the landing page's (5 Dec)", async () => {
    const doc = await page();
    const button = [...doc.querySelectorAll("a")].find(
      (a) => a.textContent === COPY.HERO.ctaPractice
    )!;
    expect(button.className).toContain("text-white");
    const colours = gradientColours(button.className);
    expect(colours).toHaveLength(3);
    for (const colour of colours)
      expect(contrast("#ffffff", colour), colour).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves the specialists out where they may not show", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    const doc = await page();
    expect(doc.getElementById("experts")).toBeNull();
    expect(doc.body.textContent).not.toContain(COPY.SPECIALISTS.intro);
  });

  it("gives Mira's card the visitor's country: after a crisis message, their lines come first", async () => {
    render(await view());
    const box = screen.getByRole("textbox", { name: COPY.MIRA_PREVIEW.inputLabel });
    fireEvent.change(box, { target: { value: "I want to end my life" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const lines = screen.getByRole("dialog", { name: "Support right now" });
    expect(within(lines).getAllByRole("region")[0]).toHaveAccessibleName("Germany");
  });

  it("tells Mira's card who reads it, as /mira's page does: an account goes straight to her", async () => {
    account.signedIn = true;
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ reply: "Hello.", sources: [] }),
        }) as unknown as Response
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(await view());
      fireEvent.click(screen.getByRole("button", { name: LISTS.CHAT_START_CHIPS[0] }));
      expect(document.getElementById("mira-consent")).toBeNull();
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toMatchObject({
        message: LISTS.CHAT_START_CHIPS[0],
        signedIn: true,
      });
    } finally {
      account.signedIn = false;
      vi.unstubAllGlobals();
    }
  });

  it("and a browser or account stopped as under 18 gets her one refusal, with nothing to tap", async () => {
    account.minor = true;
    try {
      render(await view());
      expect(screen.getByText("Mira is only for adults.")).toBeVisible();
      expect(document.querySelectorAll("#chat .m-chips button")).toHaveLength(0);
    } finally {
      account.minor = false;
    }
  });

  it("asks for the reader's purchase cookie, and for the review view only with ?preview=1", async () => {
    req.cookie = `theme=dark; __liq_gd=${TOKEN}`;
    try {
      await page({ preview: "1" });
      expect(guideAccess).toHaveBeenLastCalledWith({ token: TOKEN, preview: true });
      await page({ preview: "yes" });
      expect(guideAccess).toHaveBeenLastCalledWith({ token: TOKEN, preview: false });
    } finally {
      req.cookie = "";
    }
    await page();
    expect(guideAccess).toHaveBeenLastCalledWith({ token: null, preview: false });
  });

  it("is drawn per request, like Mira's other pages, so a switch applies without a deploy", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("is titled for LoveIQ and open to search, like Mira's chat (3 Dec 2026)", () => {
    expect(metadata.title).toBe("Body confidence guide | LoveIQ");
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });
});

describe("the guide's free half (guide_paywall on, not bought)", () => {
  beforeEach(() => vi.mocked(guideAccess).mockResolvedValue("locked"));

  it("shows the hero, Is this you? and the help, and a lock wherever the menu and Mira point", async () => {
    const doc = await page();
    expect(doc.querySelector("h1")?.textContent).toBe("Your guide to more body confidence in sex");
    expect(doc.getElementById("for-you")?.textContent).toContain(COPY.FOR_YOU.title);
    expect(doc.body.textContent).toContain(COPY.HELP.title);
    expect(doc.querySelector("footer")?.textContent).toContain(COPY.SOURCES.note);
    for (const [id] of NAV_SECTIONS) expect(doc.getElementById(id), id).not.toBeNull();
    expect(doc.getElementById("chat"), "Mira's card").not.toBeNull();
    for (const p of PRACTICE_OUTLINE) {
      expect(doc.getElementById(`practice-${p.number}`)?.textContent, p.name).toContain(p.name);
    }
  });

  it("sends every lock to the paywall, at the price on sale", async () => {
    const doc = await page();
    const links = [...doc.querySelectorAll('a[href="/mira/guide/unlock"]')];
    expect(links).toHaveLength(4);
    // "Unlock" is the paywall's own button word (house voice); the guide's links say "Get".
    for (const a of links) expect(a.textContent).toContain("Get the full guide · €3.99");
  });

  it("holds none of the locked sections' words: theory, practice steps, library, Mira's first words", async () => {
    const text = said(await page());
    expect(lockedLines().filter((line) => text.includes(line))).toEqual([]);
  });

  it("would catch it: the whole guide says over a hundred of those lines", async () => {
    vi.mocked(guideAccess).mockResolvedValue("full");
    const text = said(await page());
    expect(lockedLines().filter((line) => text.includes(line)).length).toBeGreaterThan(100);
  });

  it("asks no rating of a guide not yet read", async () => {
    expect(said(await page())).not.toContain(COPY.RATE.label);
  });

  it("leaves the specialists' lock out where they may not show", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    const doc = await page();
    expect(doc.getElementById("experts")).toBeNull();
    expect(doc.querySelectorAll('a[href="/mira/guide/unlock"]')).toHaveLength(3);
  });
});
