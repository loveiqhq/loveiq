// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TheoryParts counts through useSettledEvent from ui/track, which calls the module's own
// trackGuide, past any mock of the module. So track.ts runs as it is, its one way out (miraApi)
// is stubbed, and each event is read off what trackGuide posts.
vi.mock("@features/mira/ui/api", () => ({ miraApi: vi.fn() }));

import { THEORY, type Rich } from "@features/guides/content/body-confidence";
import { MORE_BELIEFS, SHIFTS, WHY_TABS } from "@features/guides/content/body-confidence-lists";
import { Theory } from "@features/guides/ui/Theory";
import { PHONE } from "@features/guides/ui/useSwipeTrack";
import { miraApi } from "@features/mira/ui/api";

/** "Why it happens" (#why): the theory's four parts, one at a time (Mark's board "MVP v2"). */

/** The guide events sent, as [name, detail]: trackGuide posts { type: "guide", name, detail }. */
const tracked = () =>
  vi.mocked(miraApi).mock.calls.map(([url, init]) => {
    const body = init?.body as { type: string; name: string; detail?: string };
    return url === "/api/mira/event" && body.type === "guide"
      ? [body.name, body.detail]
      : [url, body];
  });
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const nextFrame = () =>
  act(() => {
    vi.advanceTimersToNextFrame();
  });

const section = () =>
  render(<Theory copy={THEORY} tabs={WHY_TABS} shifts={SHIFTS} moreBeliefs={MORE_BELIEFS} />);
const PARTS = [1, 2, 3, 4];
const tabs = () =>
  within(screen.getByRole("navigation", { name: THEORY.navLabel })).getAllByRole("button");
const slide = (n: number) => screen.getByRole("group", { name: `Part ${n} of 4` });
const dot = (n: number) => screen.getByRole("button", { name: `Part ${n}: ${WHY_TABS[n - 1]}` });
const prev = () => screen.getByRole("button", { name: THEORY.prevPart });
const next = () => screen.getByRole("button", { name: THEORY.nextPart });
const plain = (rich: Rich) =>
  rich.map((p) => (p === "br" ? "" : typeof p === "string" ? p : Object.values(p)[0])).join("");

/** The part on show, as the slides (the one drawn on wide screens), the tabs and the dots mark it. */
const marked = () => [
  PARTS.filter((n) => slide(n).dataset.on === "true"),
  tabs().flatMap((t, k) => (t.getAttribute("aria-current") === "step" ? [k + 1] : [])),
  PARTS.filter((n) => dot(n).getAttribute("aria-current") === "step"),
];
const at = (n: number) => [[n], [n], [n]];

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.mocked(miraApi).mockClear();
  vi.unstubAllGlobals();
});

describe("the theory's parts", () => {
  it("draws four parts behind tabs, the first one shown", () => {
    section();
    const why = document.querySelector("section#why") as HTMLElement;
    expect(within(why).getByRole("heading", { level: 2 })).toHaveTextContent(THEORY.title);
    expect(tabs().map((t) => t.textContent)).toEqual(
      WHY_TABS.map((label, k) => `0${k + 1}${label}`)
    );
    [THEORY.one, THEORY.two, THEORY.three, THEORY.four].forEach((part, k) =>
      within(slide(k + 1)).getByRole("heading", { level: 3, name: plain(part.title) })
    );
    expect(marked()).toEqual(at(1));

    expect(screen.queryByRole("button", { name: /^Back: / })).toBeNull();
    // The part's name is its own item, so the button's gap sits after "Next:" as on the board.
    const nextPart = screen.getByRole("button", { name: `Next: ${WHY_TABS[1]}` });
    expect(within(nextPart).getByText(WHY_TABS[1]!).tagName).toBe("SPAN");
    expect(prev()).toHaveAttribute("aria-disabled", "true");
    expect(next()).toHaveAttribute("aria-disabled", "false");
    expect(screen.queryByRole("link", { name: THEORY.toPractices })).toBeNull();
  });

  it("picks a part from the tabs, Back / Next and the dots, and marks it everywhere", () => {
    section();
    fireEvent.click(tabs()[2]!);
    expect(marked()).toEqual(at(3));
    fireEvent.click(screen.getByRole("button", { name: `Next: ${WHY_TABS[3]}` }));
    expect(marked()).toEqual(at(4));
    fireEvent.click(screen.getByRole("button", { name: `Back: ${WHY_TABS[2]}` }));
    expect(marked()).toEqual(at(3));
    fireEvent.click(screen.getByRole("button", { name: `Back: ${WHY_TABS[1]}` }));
    expect(marked()).toEqual(at(2));
    fireEvent.click(dot(4));
    expect(marked()).toEqual(at(4));
    fireEvent.click(dot(1));
    expect(marked()).toEqual(at(1));
  });

  it("ends on the way to the practices instead of a Next", () => {
    section();
    fireEvent.click(tabs()[3]!);
    expect(screen.queryByRole("button", { name: /^Next: / })).toBeNull();
    screen.getByRole("button", { name: `Back: ${WHY_TABS[2]}` });
    // The footer's link on wider screens, the pager's on phones.
    const links = screen.getAllByRole("link", { name: THEORY.toPractices });
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["#practices", "#practices"]);
  });

  it("keeps the keyboard's place when the button pressed goes with the part", () => {
    section();
    // Next onto the last part: that Next gives way to the link to the practices, which takes focus.
    fireEvent.click(tabs()[2]!);
    const toLast = screen.getByRole("button", { name: `${THEORY.next}${WHY_TABS[3]}` });
    toLast.focus();
    fireEvent.click(toLast);
    expect(document.activeElement).toHaveAttribute("href", "#practices");
    expect(document.activeElement).toHaveTextContent(THEORY.toPractices);
    // Back onto the first part: that Back goes, and Next takes focus.
    fireEvent.click(tabs()[1]!);
    const toFirst = screen.getByRole("button", { name: `${THEORY.back}${WHY_TABS[0]}` });
    toFirst.focus();
    fireEvent.click(toFirst);
    expect(screen.getByRole("button", { name: `${THEORY.next}${WHY_TABS[1]}` })).toHaveFocus();
  });

  it("stops the phone pager's arrows at either end, marking them disabled", () => {
    section();
    fireEvent.click(prev());
    expect(marked()).toEqual(at(1));
    for (let k = 0; k < 3; k++) fireEvent.click(next());
    expect(marked()).toEqual(at(4));
    expect(next()).toHaveAttribute("aria-disabled", "true");
    expect(prev()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(next());
    expect(marked()).toEqual(at(4));
    fireEvent.click(prev());
    expect(marked()).toEqual(at(3));
    expect(next()).toHaveAttribute("aria-disabled", "false");
  });

  it("counts a part once it has rested 400 ms: not the first one, not those passed on the way", () => {
    section();
    wait(1000);
    expect(tracked()).toEqual([]);
    for (let k = 0; k < 3; k++) {
      fireEvent.click(next());
      wait(100);
    }
    wait(299);
    expect(tracked()).toEqual([]);
    wait(1);
    expect(tracked()).toEqual([["theory_part_opened", "4"]]);

    fireEvent.click(tabs()[3]!);
    wait(1000);
    expect(tracked()).toHaveLength(1);
    fireEvent.click(dot(2));
    wait(399);
    expect(tracked()).toHaveLength(1);
    wait(1);
    fireEvent.click(tabs()[0]!);
    wait(400);
    expect(tracked()).toEqual([
      ["theory_part_opened", "4"],
      ["theory_part_opened", "2"],
      ["theory_part_opened", "1"],
    ]);
  });
});

/**
 * Phones swipe through the parts on a native scroll-snap strip, run as the report's decks run
 * theirs (V3DimensionDeck, useSciPager): the part on show is read from the strip once a frame,
 * switching past 60% of the way; a tap scrolls the strip itself, marks its part at once and holds
 * it while the strip glides past the others; nothing the page renders scrolls the strip back.
 * Mark, 3 Dec: "The theory piece on mobile isn't properly horizontal scrollable and navigatable".
 */
describe("the parts on phones", () => {
  /** jsdom lays nothing out: a 300px strip, 300px parts one after another, each as tall as given. */
  const onPhone = (heights = [500, 700, 600, 900]) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    section();
    const strip = slide(1).parentElement as HTMLElement;
    const scrollTo = vi.fn();
    strip.scrollTo = scrollTo; // jsdom has none
    Object.defineProperties(strip, {
      clientWidth: { value: 300 },
      scrollWidth: { value: 1200 },
    });
    Array.from(strip.children).forEach((c, k) =>
      Object.defineProperties(c, {
        offsetLeft: { value: k * 300 },
        offsetWidth: { value: 300 },
        offsetHeight: { value: heights[k] },
      })
    );
    nextFrame();
    return { strip, scrollTo };
  };
  /** The strip moved to x: by a finger, or by its own glide. */
  const scrollStrip = (strip: HTMLElement, x: number) => {
    strip.scrollLeft = x;
    fireEvent.scroll(strip);
    nextFrame();
  };
  const rests = (strip: HTMLElement) => fireEvent(strip, new Event("scrollend"));
  const root = () => screen.getByRole("navigation", { name: THEORY.navLabel }).parentElement!;

  it("follow a swipe once it is past 60% of the way to the next part, and never scroll it", () => {
    const { strip, scrollTo } = onPhone();
    scrollStrip(strip, 150);
    expect(marked()).toEqual(at(1));
    scrollStrip(strip, 181);
    expect(marked()).toEqual(at(2));
    // Back under halfway, but not 60% of the way back: a finger resting near the middle
    // doesn't flick the part to and fro.
    scrollStrip(strip, 130);
    expect(marked()).toEqual(at(2));
    scrollStrip(strip, 119);
    expect(marked()).toEqual(at(1));
    scrollStrip(strip, 300);
    rests(strip);
    expect(marked()).toEqual(at(2));
    expect(scrollTo).not.toHaveBeenCalled();
    wait(400);
    expect(tracked()).toEqual([["theory_part_opened", "2"]]);
  });

  it("scroll the strip itself on a tap, marking the part at once and holding it on the way", () => {
    const { strip, scrollTo } = onPhone();
    fireEvent.click(dot(4));
    expect(scrollTo).toHaveBeenCalledWith({ left: 900, behavior: "smooth" });
    expect(marked()).toEqual(at(4));
    // The glide passes parts 2 and 3: the pager stays on 4.
    scrollStrip(strip, 300);
    expect(marked()).toEqual(at(4));
    scrollStrip(strip, 640);
    expect(marked()).toEqual(at(4));
    scrollStrip(strip, 900);
    rests(strip);
    expect(marked()).toEqual(at(4));
    // Landed: the strip leads again.
    scrollStrip(strip, 600);
    expect(marked()).toEqual(at(3));
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // The pager's arrows and the pills scroll it the same way.
    fireEvent.click(prev());
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 300, behavior: "smooth" });
    expect(marked()).toEqual(at(2));
    fireEvent.click(tabs()[0]!);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: "smooth" });
    expect(marked()).toEqual(at(1));
  });

  it("let the reader take a glide over", () => {
    const { strip } = onPhone();
    fireEvent.click(next());
    expect(marked()).toEqual(at(2));
    fireEvent.pointerDown(strip);
    scrollStrip(strip, 30);
    expect(marked()).toEqual(at(1));
  });

  it("glide without motion for a reader who asks for less", () => {
    const { scrollTo } = onPhone();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE || query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    fireEvent.click(dot(3));
    expect(scrollTo).toHaveBeenCalledWith({ left: 600, behavior: "auto" });
  });

  it("fit the strip to its part only once it rests, never under a moving finger", () => {
    const { strip } = onPhone([500, 700, 600, 900]);
    expect(strip.style.height).toBe("500px");
    scrollStrip(strip, 181);
    expect(marked()).toEqual(at(2));
    expect(strip.style.height).toBe("500px");
    scrollStrip(strip, 300);
    rests(strip);
    expect(strip.style.height).toBe("700px");
    // Where the engine sends no scrollend, 150 ms still at a part counts as resting (the frame
    // the reading waited for is part of it).
    scrollStrip(strip, 600);
    wait(100);
    expect(strip.style.height).toBe("700px");
    wait(50);
    expect(strip.style.height).toBe("600px");
    // Held between two parts (a finger that stopped), it doesn't.
    scrollStrip(strip, 750);
    wait(1000);
    expect(strip.style.height).toBe("600px");
  });

  it("bring a new part's top into view once it rests, if the reader is further down", () => {
    const { strip } = onPhone();
    const into = vi.fn();
    root().scrollIntoView = into;
    const top = vi.spyOn(root(), "getBoundingClientRect");
    top.mockReturnValue({ top: -400 } as DOMRect);
    // Next, from the pager under the part.
    fireEvent.click(next());
    expect(into).not.toHaveBeenCalled();
    scrollStrip(strip, 300);
    rests(strip);
    // On the next frame, never in the turn the strip comes to rest: Playwright's WebKit dropped
    // a page scroll started there, and the page stayed at the foot of the part left.
    expect(into).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    expect(into).toHaveBeenCalledTimes(1);
    expect(into).toHaveBeenCalledWith({ block: "start", behavior: "smooth" });
    // Resting again on the same part moves nothing; nor does a part whose top shows.
    rests(strip);
    top.mockReturnValue({ top: 120 } as DOMRect);
    scrollStrip(strip, 600);
    rests(strip);
    vi.advanceTimersToNextFrame();
    expect(into).toHaveBeenCalledTimes(1);
  });

  it("move the pills along, so the part on show has its pill in view", () => {
    const { strip } = onPhone();
    const nav = screen.getByRole("navigation", { name: THEORY.navLabel });
    const navTo = vi.fn();
    nav.scrollTo = navTo;
    nav.style.paddingLeft = "16px";
    vi.spyOn(nav, "getBoundingClientRect").mockReturnValue({ left: 0, right: 300 } as DOMRect);
    // Four 120px pills, 10px apart, after the 16px gutter: the third and fourth are cut off.
    tabs().forEach((pill, k) =>
      vi
        .spyOn(pill, "getBoundingClientRect")
        .mockReturnValue({ left: 16 + k * 130, right: 136 + k * 130 } as DOMRect)
    );
    scrollStrip(strip, 300);
    expect(marked()).toEqual(at(2));
    expect(navTo).not.toHaveBeenCalled();
    scrollStrip(strip, 900);
    expect(marked()).toEqual(at(4));
    expect(navTo).toHaveBeenCalledWith({ left: 390, behavior: "smooth" });
  });
});
