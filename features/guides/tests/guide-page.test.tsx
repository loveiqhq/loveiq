// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/server/access", () => ({
  canReadGuide: vi.fn(),
  showSpecialists: vi.fn(),
}));
// A visitor in Germany, as the hosting platform tells the page.
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ "x-vercel-ip-country": "DE", "cloudfront-viewer-country": "DE" }),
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
import { canReadGuide, showSpecialists } from "@features/guides/server/access";

/** The guide's page (/mira/guide): who sees what, and the anchors Mira links to. */

const page = async () =>
  new DOMParser().parseFromString(
    renderToString((await MiraGuidePage()) as ReactElement),
    "text/html"
  );

/** Every sentence-long string of the guide's paid copy (its title and link preview are public). */
function paidLines(): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.length >= 30 && !v.startsWith("/") && !v.startsWith("http")) out.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  const { GUIDE_META: _meta, LOCKED: _locked, ...paid } = COPY;
  walk(paid);
  walk(LISTS);
  return out;
}

/** What a page says, decoded: its text and every attribute's value (alt, aria-label, href…). */
const said = (doc: Document) =>
  [
    doc.documentElement.textContent ?? "",
    ...[...doc.querySelectorAll("*")].flatMap((el) => [...el.attributes].map((a) => a.value)),
  ].join("\n");

beforeEach(() => {
  vi.mocked(canReadGuide).mockResolvedValue(true);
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

  it("leaves the specialists out where they may not show", async () => {
    vi.mocked(showSpecialists).mockResolvedValue(false);
    const doc = await page();
    expect(doc.getElementById("experts")).toBeNull();
    expect(doc.body.textContent).not.toContain(COPY.SPECIALISTS.intro);
  });

  it("holds none of the guide once the paywall's switch is on, only its one line", async () => {
    vi.mocked(canReadGuide).mockResolvedValue(false);
    const doc = await page();
    expect(doc.body.textContent).toContain(COPY.LOCKED.text);
    const text = said(doc);
    expect(paidLines().filter((line) => text.includes(line))).toEqual([]);
    expect(showSpecialists).not.toHaveBeenCalled();
  });

  it("would catch it: the open page says hundreds of those lines", async () => {
    const text = said(await page());
    const lines = paidLines();
    expect(lines.length).toBeGreaterThan(200);
    expect(lines.filter((line) => text.includes(line)).length).toBeGreaterThan(150);
  });

  it("gives Mira's card the visitor's country: after a crisis message, their lines come first", async () => {
    render((await MiraGuidePage()) as ReactElement);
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
      render((await MiraGuidePage()) as ReactElement);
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
      render((await MiraGuidePage()) as ReactElement);
      expect(screen.getByText("Mira is only for adults.")).toBeVisible();
      expect(document.querySelectorAll("#chat .m-chips button")).toHaveLength(0);
    } finally {
      account.minor = false;
    }
  });

  it("is drawn per request, like Mira's other pages, so a switch applies without a deploy", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("is titled for LoveIQ and kept out of search, like Mira's other pages", () => {
    expect(metadata.title).toBe("Body confidence guide | LoveIQ");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
