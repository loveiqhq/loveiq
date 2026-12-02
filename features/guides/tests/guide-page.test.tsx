// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

  it("gives Mira's preview the visitor's country: after a crisis message, their lines come first", async () => {
    render((await MiraGuidePage()) as ReactElement);
    const box = screen.getByRole("textbox", { name: COPY.MIRA_PREVIEW.inputLabel });
    fireEvent.change(box, { target: { value: "I want to end my life" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const lines = screen.getByRole("dialog", { name: "Support right now" });
    expect(within(lines).getAllByRole("region")[0]).toHaveAccessibleName("Germany");
  });

  it("is drawn per request, like Mira's other pages, so a switch applies without a deploy", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("is titled for LoveIQ and kept out of search, like Mira's other pages", () => {
    expect(metadata.title).toBe("Body confidence guide | LoveIQ");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
