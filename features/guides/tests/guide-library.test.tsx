// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/ui/track", () => ({ trackGuide: vi.fn() }));

import { LIBRARY_COPY } from "@features/guides/content/body-confidence";
import {
  LIBRARY,
  LIBRARY_TABS,
  PAPERS,
  TOP3,
} from "@features/guides/content/body-confidence-lists";
import { Library } from "@features/guides/ui/Library";
import { LibraryBrowse } from "@features/guides/ui/LibraryBrowse";
import { trackGuide } from "@features/guides/ui/track";

/** "Books & more" (#library): the top 3, and the resources by type (Mark's board "MVP v2"). */

const browse = () =>
  render(
    <LibraryBrowse
      copy={LIBRARY_COPY}
      items={LIBRARY}
      tabs={LIBRARY_TABS}
      papers={PAPERS}
      skip={TOP3.length}
    />
  );
const tab = (name: RegExp) => screen.getByRole("tab", { name });
const cards = () =>
  within(screen.getByRole("tabpanel")).queryAllByRole("article", { hidden: true });
const showing = (range: string) => screen.getByRole("group", { name: `Showing ${range}` });

afterEach(() => {
  cleanup();
  vi.mocked(trackGuide).mockClear();
  Reflect.deleteProperty(window, "matchMedia");
});

describe("the library section", () => {
  it("draws the top 3 with covers, then the resources by type", () => {
    render(
      <Library
        copy={LIBRARY_COPY}
        items={LIBRARY}
        tabs={LIBRARY_TABS}
        papers={PAPERS}
        top3={TOP3}
      />
    );
    const section = document.querySelector("section#library") as HTMLElement;
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent(
      "The best of what’s out there, in one place"
    );
    within(section).getByRole("heading", { name: LIBRARY_COPY.top3 });
    const top = within(section).getAllByRole("list")[0]!;
    const items = within(top).getAllByRole("listitem");
    expect(items).toHaveLength(TOP3.length);
    TOP3.forEach((t, k) => {
      const book = LIBRARY.books[t.i]!;
      expect(items[k]).toHaveTextContent(t.label);
      expect(items[k]).toHaveTextContent(book.title);
      expect(items[k]).toHaveTextContent(`Best for: ${book.best}`);
      within(items[k]!).getByRole("img", { name: `Cover of ${book.title}` });
    });
    within(section).getByRole("heading", { name: LIBRARY_COPY.more });
    within(section).getByRole("tablist", { name: LIBRARY_COPY.tabsLabel });
  });
});

describe("the library's types", () => {
  it("lists the five types with their counts, books first", () => {
    browse();
    const tabs = within(screen.getByRole("tablist", { name: "Resource types" })).getAllByRole(
      "tab"
    );
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Books 7",
      "Podcasts 5",
      "Talks & video 4",
      "People to follow 8",
      "Research 10",
    ]);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
      "false",
      "false",
    ]);
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", tabs[0]!.id);
  });

  it("shows the picked type and counts the pick once", () => {
    browse();
    fireEvent.click(tab(/Podcasts/));
    expect(tab(/Podcasts/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(LIBRARY.listen[0]!.title);
    expect(trackGuide).toHaveBeenCalledWith("resource_tab", "listen");
    fireEvent.click(tab(/Podcasts/));
    expect(trackGuide).toHaveBeenCalledTimes(1);
  });

  it("is one tab stop; the arrow keys, Home and End move between types", () => {
    browse();
    expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    fireEvent.keyDown(tab(/Books/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/Podcasts/));
    expect(tab(/Podcasts/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Podcasts/).tabIndex).toBe(0);
    fireEvent.keyDown(tab(/Podcasts/), { key: "End" });
    expect(document.activeElement).toBe(tab(/Research/));
    fireEvent.keyDown(tab(/Research/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/Books/));
    fireEvent.keyDown(tab(/Books/), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tab(/Research/));
    fireEvent.keyDown(tab(/Research/), { key: "Home" });
    expect(tab(/Books/)).toHaveAttribute("aria-selected", "true");
  });
});

describe("the library's carousel", () => {
  it("starts after the top 3; the three cards in view are the only ones reachable", () => {
    browse();
    const all = cards();
    expect(all).toHaveLength(LIBRARY.books.length - TOP3.length);
    expect(all[0]).toHaveTextContent(LIBRARY.books[TOP3.length]!.title);
    expect(all.map((c) => c.hasAttribute("inert"))).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
    showing("1–3 of 7");
    const prev = screen.getByRole("button", { name: "Previous recommendations" });
    expect(prev).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Show recommendations 1 to 3" })).toHaveAttribute(
      "aria-current",
      "step"
    );
  });

  it("steps one card at a time and stops at the end", () => {
    browse();
    const next = screen.getByRole("button", { name: "Next recommendations" });
    fireEvent.click(screen.getByRole("button", { name: "More recommendations" }));
    showing("2–4 of 7");
    expect(cards().map((c) => c.hasAttribute("inert"))).toEqual([
      true,
      false,
      false,
      false,
      true,
      true,
      true,
    ]);
    for (let i = 0; i < 4; i++) fireEvent.click(next);
    showing("5–7 of 7");
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: "More recommendations" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show recommendations 1 to 3" }));
    showing("1–3 of 7");
    fireEvent.click(screen.getByRole("button", { name: "Previous recommendations" }));
    showing("1–3 of 7");
  });

  it("opens each type at its first card", () => {
    browse();
    fireEvent.click(screen.getByRole("button", { name: "More recommendations" }));
    fireEvent.click(tab(/People to follow/));
    showing("1–3 of 8");
  });

  it("leaves every card reachable on phones, where the cards swipe", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: query === "(max-width: 720px)",
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
    browse();
    expect(cards().some((c) => c.hasAttribute("inert"))).toBe(false);
  });

  it("counts a resource opened from its link, by type and number", () => {
    browse();
    fireEvent.click(tab(/Podcasts/));
    vi.mocked(trackGuide).mockClear();
    const first = LIBRARY.listen[0]!;
    const link = screen.getByRole("link", { name: `Go to ${first.urlLabel}` });
    expect(link).toHaveAttribute("href", first.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    fireEvent.click(link);
    expect(trackGuide).toHaveBeenCalledWith("resource_click", "listen-1");
  });

  it("gives people and podcasts their initials, books their covers", () => {
    browse();
    expect(within(cards()[0]!).getByRole("img", { hidden: true })).toHaveAttribute(
      "alt",
      `Cover of ${LIBRARY.books[TOP3.length]!.title}`
    );
    fireEvent.click(tab(/People to follow/));
    expect(cards()[0]).toHaveTextContent(/^LB/);
  });

  it("shows the research list instead of cards", () => {
    browse();
    fireEvent.click(tab(/Research/));
    const panel = screen.getByRole("tabpanel");
    expect(cards()).toHaveLength(0);
    expect(panel).toHaveTextContent(LIBRARY_COPY.research);
    for (const p of PAPERS) expect(panel).toHaveTextContent(p.title);
    expect(screen.queryByRole("button", { name: "Next recommendations" })).toBeNull();
  });
});
