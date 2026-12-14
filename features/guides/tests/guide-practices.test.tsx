// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The carousel also takes useSettledEvent from ui/track, and that hook calls the module's own
// trackGuide, which no mock of the module reaches. So track.ts runs as it is, its one way out
// (miraApi) is stubbed, and each event is read off what trackGuide posts.
vi.mock("@features/mira/ui/api", () => ({ miraApi: vi.fn() }));

import { PRACTICE_COPY } from "@features/guides/content/body-confidence";
import { PRACTICES, STAGES, WEEKS } from "@features/guides/content/body-confidence-lists";
import { Practices } from "@features/guides/ui/Practices";
import { PHONE } from "@features/guides/ui/useSwipeTrack";
import { miraApi } from "@features/mira/ui/api";

/**
 * "The Practice" (#practices): the roadmap and the seven practice cards (Mark's board "MVP v2").
 * #practice-1 to #practice-7 are the anchors Mira's replies link to.
 */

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

const NUMBERS = PRACTICES.map((_, k) => k + 1);

/**
 * The controls that stay on the page, found once per render (by role and name) and read after
 * each move: the cards, the roadmap's tiles, the dots, and the pager under the cards (each card's
 * band has its own pair of arrows, earlier on the page).
 */
let cards: HTMLElement[] = [];
let tiles: HTMLElement[] = [];
let dots: HTMLElement[] = [];
let pager = { prev: document.body, next: document.body };
const page = () => {
  render(<Practices copy={PRACTICE_COPY} practices={PRACTICES} stages={STAGES} weeks={WEEKS} />);
  cards = screen.getAllByRole("article");
  tiles = screen.getAllByRole("button", {
    name: (name) => PRACTICES.some((p) => name.startsWith(p.name)),
  });
  dots = screen.getAllByRole("button", { name: /^Practice [1-7]: / });
  pager = {
    prev: screen.getAllByRole("button", { name: PRACTICE_COPY.prev }).at(-1)!,
    next: screen.getAllByRole("button", { name: PRACTICE_COPY.nextPractice }).at(-1)!,
  };
};
const card = (n: number) => cards[n - 1]!;
const tile = (n: number) => tiles[n - 1]!;
const dot = (n: number) => dots[n - 1]!;
const step = (n: number, s: number) =>
  within(card(n))
    .getByText(PRACTICES[n - 1]!.steps[s - 1]!)
    .closest("button")!;
const research = (n: number) => within(card(n)).getByRole("button", { name: /^Research-backed:/ });
/** The research a card's "Research-backed" button shows: a panel right after it (a disclosure). */
const panels = () => screen.queryAllByRole("group", { name: PRACTICE_COPY.researchDialog });

/** The practice on show, as the cards (the one drawn on wide screens), the roadmap and the dots mark it. */
const marked = () => [
  cards.flatMap((a) => (a.dataset.on === "true" ? [a.id] : [])),
  NUMBERS.filter((n) => tile(n).getAttribute("aria-pressed") === "true"),
  NUMBERS.filter((n) => dot(n).getAttribute("aria-current") === "step"),
];
const at = (n: number) => [[`practice-${n}`], [n], [n]];
const shownNumber = () => Number(marked()[1]![0]);

/** Which cards were brought into view, and how: jsdom has no scrollIntoView. */
let scrolled: Array<[string, unknown]>;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  scrolled = [];
  Element.prototype.scrollIntoView = function (
    this: Element,
    arg?: boolean | ScrollIntoViewOptions
  ) {
    scrolled.push([this.id, arg]);
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.mocked(miraApi).mockClear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  window.history.replaceState(null, "", "/");
});

describe("the practices section", () => {
  it("draws the roadmap's three stages and a card per practice, the first one shown", () => {
    page();
    const section = document.querySelector("section#practices") as HTMLElement;
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent(
      PRACTICE_COPY.title
    );
    within(section).getByRole("heading", { level: 3, name: PRACTICE_COPY.roadmap });
    for (const stage of STAGES) {
      const bar = screen.getByText(stage.theme, { selector: "div" }).parentElement!;
      expect(within(bar).getAllByRole("button")).toEqual(stage.items.map((i) => tile(i + 1)));
    }
    PRACTICES.forEach((p, k) => {
      expect(tile(k + 1)).toHaveTextContent(`${p.name}${p.time}`);
      expect(tile(k + 1)).toHaveAttribute("aria-controls", "practice-detail");
      expect(dot(k + 1)).toHaveAccessibleName(`Practice ${k + 1}: ${p.name}`);
      expect(card(k + 1)).toHaveAccessibleName(`Practice ${k + 1} of 7`);
      expect(card(k + 1)).toHaveAttribute("id", `practice-${k + 1}`);
      within(card(k + 1)).getByRole("heading", { level: 3, name: p.name });
    });
    expect(cards).toHaveLength(7);
    expect(marked()).toEqual(at(1));
    // One short line says which practice shows; the seven cards themselves aren't read out.
    expect(document.getElementById("practice-detail")).not.toHaveAttribute("aria-live");
    expect(screen.getByRole("status")).toHaveTextContent(`Practice 1: ${PRACTICES[0]!.name}`);

    expect(pager.prev).toHaveAttribute("aria-disabled", "true");
    expect(pager.next).toHaveAttribute("aria-disabled", "false");
    screen.getByRole("button", { name: `Next practice: ${PRACTICES[1]!.name}` });
  });

  it("says which practice shows in one short line, and nothing when a step is ticked", () => {
    page();
    const status = screen.getByRole("status");
    fireEvent.click(pager.next);
    expect(status).toHaveTextContent(`Practice 2: ${PRACTICES[1]!.name}`);
    fireEvent.click(tile(5));
    expect(status).toHaveTextContent(`Practice 5: ${PRACTICES[4]!.name}`);
    fireEvent.click(step(5, 1));
    expect(status).toHaveTextContent(`Practice 5: ${PRACTICES[4]!.name}`);
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(0);
  });

  it("lets the next practice peek in, hidden from assistive tech", () => {
    page();
    const peek = document.querySelector("[inert]") as HTMLElement;
    expect(peek).toHaveAttribute("aria-hidden", "true");
    expect(peek).toHaveTextContent(PRACTICES[1]!.name);
    expect(screen.getAllByRole("button", { name: PRACTICE_COPY.yes })).toHaveLength(7);
  });

  it("hints the previous practice too (Mark, 3 Dec): a faded copy and a round arrow back", () => {
    page();
    // The first practice has nothing before it.
    expect(screen.queryByRole("button", { name: /^Previous practice: / })).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(1);

    fireEvent.click(tile(3));
    const peeks = [...document.querySelectorAll<HTMLElement>("[inert]")];
    expect(peeks).toHaveLength(2);
    peeks.forEach((peek) => expect(peek).toHaveAttribute("aria-hidden", "true"));
    expect(peeks[0]).toHaveTextContent(PRACTICES[1]!.name);
    expect(peeks[1]).toHaveTextContent(PRACTICES[3]!.name);
    // Still one pair of thumbs per practice: the faded copies' are drawn, not buttons anyone reaches.
    expect(screen.getAllByRole("button", { name: PRACTICE_COPY.yes })).toHaveLength(7);

    // The arrow back comes before the card in the reading order, as it sits left of it.
    const back = screen.getByRole("button", { name: `Previous practice: ${PRACTICES[1]!.name}` });
    const forward = screen.getByRole("button", { name: `Next practice: ${PRACTICES[3]!.name}` });
    expect(back.compareDocumentPosition(card(3)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      card(3).compareDocumentPosition(forward) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    fireEvent.click(back);
    expect(marked()).toEqual(at(2));
    screen.getByRole("button", { name: `Previous practice: ${PRACTICES[0]!.name}` });
  });

  // Mark, 3 Dec: "On mobile the roadmap is missing the time labels." Below 900px the eight week
  // columns give way to one bar per stage, so each bar says its weeks, as the board's own stage
  // data has them; it leads the bar, so a screen reader hears it before the stage's name.
  it("gives each stage's bar its weeks, ahead of its theme", () => {
    page();
    expect(STAGES.map((s) => s.weeks)).toEqual(["Weeks 1–3", "Weeks 3–5", "Weeks 4–8 and beyond"]);
    for (const stage of STAGES) {
      const bar = screen.getByText(stage.theme, { selector: "div" }).parentElement!;
      expect(bar.firstElementChild).toHaveTextContent(stage.weeks);
      expect(bar).toHaveTextContent(new RegExp(`^${stage.weeks}${stage.theme}`));
    }
  });

  it("picks a practice from the roadmap, the dots and every arrow, and marks it everywhere", () => {
    page();
    fireEvent.click(tile(4));
    expect(marked()).toEqual(at(4));
    fireEvent.click(dot(6));
    expect(marked()).toEqual(at(6));
    fireEvent.click(pager.prev);
    expect(marked()).toEqual(at(5));
    fireEvent.click(within(card(5)).getByRole("button", { name: PRACTICE_COPY.nextPractice }));
    expect(marked()).toEqual(at(6));
    fireEvent.click(within(card(6)).getByRole("button", { name: PRACTICE_COPY.prev }));
    expect(marked()).toEqual(at(5));
    const nextOne = within(card(5)).getByRole("button", { name: `Next: ${PRACTICES[5]!.name}` });
    // The practice's name is its own item, so the button's gap sits after "Next:" as on the board.
    expect(within(nextOne).getByText(PRACTICES[5]!.name).tagName).toBe("SPAN");
    fireEvent.click(nextOne);
    expect(marked()).toEqual(at(6));
    fireEvent.click(screen.getByRole("button", { name: `Next practice: ${PRACTICES[6]!.name}` }));
    expect(marked()).toEqual(at(7));
  });

  it("stops the arrows at either end, marking them disabled", () => {
    page();
    expect(within(card(1)).getByRole("button", { name: PRACTICE_COPY.prev })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(
      within(card(7)).getByRole("button", { name: PRACTICE_COPY.nextPractice })
    ).toHaveAttribute("aria-disabled", "true");
    expect(within(card(4)).getByRole("button", { name: PRACTICE_COPY.prev })).toHaveAttribute(
      "aria-disabled",
      "false"
    );
    fireEvent.click(pager.prev);
    expect(marked()).toEqual(at(1));

    fireEvent.click(dot(7));
    expect(pager.next).toHaveAttribute("aria-disabled", "true");
    expect(pager.prev).toHaveAttribute("aria-disabled", "false");
    expect(screen.queryByRole("button", { name: /^Next practice: / })).toBeNull();
    expect(within(card(7)).queryByRole("button", { name: /^Next: / })).toBeNull();
    fireEvent.click(pager.next);
    expect(marked()).toEqual(at(7));
  });

  it("counts a practice once it has rested 400 ms: not the first one, not those passed on the way", () => {
    page();
    wait(1000);
    expect(tracked()).toEqual([]);
    for (let k = 0; k < 3; k++) {
      fireEvent.click(pager.next);
      wait(100);
    }
    wait(299);
    expect(tracked()).toEqual([]);
    wait(1);
    expect(tracked()).toEqual([["practice_opened", "4"]]);

    fireEvent.click(dot(4));
    wait(1000);
    expect(tracked()).toHaveLength(1);
    fireEvent.click(tile(1));
    wait(400);
    expect(tracked()).toEqual([
      ["practice_opened", "4"],
      ["practice_opened", "1"],
    ]);
  });
});

describe("a practice card", () => {
  it("ticks its steps and counts each tick as <practice>-<step>; unticking sends nothing", () => {
    page();
    fireEvent.click(dot(3));
    expect(step(3, 2)).toHaveAttribute("aria-pressed", "false");
    expect(step(3, 2)).toHaveTextContent(/^2/);
    fireEvent.click(step(3, 2));
    expect(step(3, 2)).toHaveAttribute("aria-pressed", "true");
    expect(step(3, 2)).toHaveTextContent(/^✓/);
    expect(tracked()).toEqual([["practice_step_ticked", "3-2"]]);
    fireEvent.click(step(3, 2));
    expect(step(3, 2)).toHaveAttribute("aria-pressed", "false");
    expect(tracked()).toEqual([["practice_step_ticked", "3-2"]]);

    fireEvent.click(step(3, 1));
    expect(step(4, 1)).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pager.next);
    fireEvent.click(pager.prev);
    expect(step(3, 1)).toHaveAttribute("aria-pressed", "true");
    expect(tracked()).toEqual([
      ["practice_step_ticked", "3-2"],
      ["practice_step_ticked", "3-1"],
    ]);
  });

  it("takes a thumbs up or down; the same choice again clears it and sends nothing", () => {
    page();
    fireEvent.click(pager.next);
    const thumbs = (n: number) =>
      [PRACTICE_COPY.yes, PRACTICE_COPY.no].map((name) =>
        within(card(n)).getByRole("button", { name })
      );
    const pressed = (n: number) => thumbs(n).map((b) => b.getAttribute("aria-pressed"));
    expect(pressed(2)).toEqual(["false", "false"]);
    expect(card(2)).toHaveTextContent(PRACTICE_COPY.helpful);

    fireEvent.click(thumbs(2)[0]!);
    expect(pressed(2)).toEqual(["true", "false"]);
    expect(card(2)).toHaveTextContent(PRACTICE_COPY.thanks);
    fireEvent.click(thumbs(2)[1]!);
    expect(pressed(2)).toEqual(["false", "true"]);
    fireEvent.click(thumbs(2)[1]!);
    expect(pressed(2)).toEqual(["false", "false"]);
    expect(card(2)).toHaveTextContent(PRACTICE_COPY.helpful);
    expect(card(2)).not.toHaveTextContent(PRACTICE_COPY.thanks);

    fireEvent.click(thumbs(2)[0]!);
    expect(pressed(3)).toEqual(["false", "false"]);
    expect(tracked()).toEqual([
      ["practice_rated", "2-up"],
      ["practice_rated", "2-down"],
      ["practice_rated", "2-up"],
    ]);
  });

  it("opens its research on the card shown, and counts the opening only", () => {
    page();
    fireEvent.click(pager.next);
    const basis = PRACTICES[1]!.basis;
    expect(research(2)).toHaveAttribute("aria-expanded", "false");
    expect(research(2)).toHaveTextContent(`${PRACTICE_COPY.researchBacked}${basis.name}`);
    expect(panels()).toEqual([]);

    fireEvent.click(research(2));
    expect(research(2)).toHaveAttribute("aria-expanded", "true");
    expect(panels()).toHaveLength(1);
    const panel = panels()[0]!;
    expect(card(2)).toContainElement(panel);
    expect(panel).toHaveTextContent(basis.study);
    expect(panel).toHaveTextContent(basis.src);
    expect(research(3)).toHaveAttribute("aria-expanded", "false");
    expect(tracked()).toEqual([["practice_research_opened", "2"]]);

    fireEvent.click(research(2));
    expect(panels()).toEqual([]);
    expect(research(2)).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(research(2));
    fireEvent.click(within(panels()[0]!).getByRole("button", { name: PRACTICE_COPY.close }));
    expect(panels()).toEqual([]);
    expect(tracked()).toEqual([
      ["practice_research_opened", "2"],
      ["practice_research_opened", "2"],
    ]);
  });

  it("closes the research as the arrows, the Next pill or a #practice link move on", () => {
    page();
    fireEvent.click(pager.next);
    const moves = [
      () => fireEvent.click(pager.next),
      () => fireEvent.click(pager.prev),
      () =>
        fireEvent.click(within(card(2)).getByRole("button", { name: PRACTICE_COPY.nextPractice })),
      () => fireEvent.click(within(card(3)).getByRole("button", { name: PRACTICE_COPY.prev })),
      () =>
        fireEvent.click(
          within(card(2)).getByRole("button", { name: `Next: ${PRACTICES[2]!.name}` })
        ),
      () =>
        fireEvent.click(
          screen.getByRole("button", { name: `Next practice: ${PRACTICES[3]!.name}` })
        ),
      () => {
        window.history.replaceState(null, "", "/mira/guide#practice-6");
        act(() => {
          window.dispatchEvent(new HashChangeEvent("hashchange"));
        });
      },
    ];
    const openedOn: number[] = [];
    for (const move of moves) {
      const n = shownNumber();
      fireEvent.click(research(n));
      expect(panels()).toHaveLength(1);
      openedOn.push(n);
      move();
      expect(shownNumber()).not.toBe(n);
      expect(panels()).toEqual([]);
      expect(research(shownNumber())).toHaveAttribute("aria-expanded", "false");
    }
    expect(shownNumber()).toBe(6);
    expect(tracked()).toEqual(openedOn.map((n) => ["practice_research_opened", String(n)]));
  });
});

describe("a card's research, by keyboard", () => {
  it("opens right after its button; Escape or Close shuts it and gives the button its focus back", () => {
    page();
    const button = research(1);
    button.focus();
    fireEvent.click(button);
    const panel = panels()[0]!;
    expect(button).toHaveAttribute("aria-controls", panel.id);
    // After it in the page, so Tab goes from the button into the panel.
    expect(button.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const close = within(panel).getByRole("button", { name: PRACTICE_COPY.close });
    close.focus();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(panels()).toEqual([]);
    expect(button).toHaveFocus();

    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(panels()).toEqual([]);
    expect(button).toHaveFocus();

    fireEvent.click(button);
    fireEvent.click(within(panels()[0]!).getByRole("button", { name: PRACTICE_COPY.close }));
    expect(panels()).toEqual([]);
    expect(button).toHaveFocus();
  });
});

describe("a link to #practice-N", () => {
  const hashChange = (hash: string) => {
    window.history.replaceState(null, "", `/mira/guide${hash}`);
    act(() => {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
  };

  it("opens that practice on a fresh load and brings its card to the top at once", () => {
    window.history.replaceState(null, "", "/mira/guide#practice-4");
    page();
    nextFrame();
    expect(marked()).toEqual(at(4));
    expect(scrolled).toEqual([["practice-4", { block: "start", behavior: "instant" }]]);
  });

  it("follows the hash as it changes", () => {
    page();
    nextFrame();
    expect(scrolled).toEqual([]);
    hashChange("#practice-6");
    expect(marked()).toEqual(at(6));
    expect(scrolled).toEqual([["practice-6", { block: "start", behavior: "instant" }]]);
  });

  it("leaves any other hash alone", () => {
    window.history.replaceState(null, "", "/mira/guide#sources");
    page();
    nextFrame();
    hashChange("#sources");
    hashChange("#practices");
    hashChange("#practice-9");
    wait(1000);
    expect(marked()).toEqual(at(1));
    expect(scrolled).toEqual([]);
    expect(tracked()).toEqual([]);
  });

  it("ignores a hash that isn't valid percent-encoding, on load and as it changes", () => {
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener("error", onError);
    try {
      window.history.replaceState(null, "", "/mira/guide#100%");
      page();
      nextFrame();
      hashChange("#50%");
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(errors).toEqual([]);
    expect(marked()).toEqual(at(1));
    expect(scrolled).toEqual([]);
  });
});

/**
 * Phones swipe through the seven cards on a native scroll-snap strip, run as the theory's parts
 * are (useSwipeTrack, after the report's decks): a swipe leads, read once a frame and switching
 * past 60% of the way; every tap scrolls the strip itself and holds its practice until the strip
 * gets there. Mark, 3 Dec: "It feels as if the pages can get stuck half way".
 */
describe("the practices on phones", () => {
  /** Whether the screen is a phone's (a turn to portrait makes it one). */
  let narrow = true;
  beforeEach(() => {
    narrow = true;
  });
  /**
   * jsdom lays nothing out: a 300px strip, 300px cards one after another, the strip standing at
   * `from` when the page wakes (the browser may have scrolled it to a #practice-N anchor).
   */
  const onPhone = (from = 0) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE && narrow,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    page();
    const strip = document.getElementById("practice-detail") as HTMLElement;
    const scrollTo = vi.fn();
    strip.scrollTo = scrollTo; // jsdom has none
    Object.defineProperties(strip, {
      clientWidth: { value: 300 },
      scrollWidth: { value: 2100 },
    });
    Array.from(strip.children).forEach((c, k) =>
      Object.defineProperties(c, {
        offsetLeft: { value: k * 300 },
        offsetWidth: { value: 300 },
        offsetHeight: { value: 1700 + k * 20 },
      })
    );
    strip.scrollLeft = from;
    nextFrame();
    return { strip, scrollTo };
  };
  const scrollStrip = (strip: HTMLElement, x: number) => {
    strip.scrollLeft = x;
    fireEvent.scroll(strip);
    nextFrame();
  };
  const rests = (strip: HTMLElement) => fireEvent(strip, new Event("scrollend"));
  const nextNamed = (n: number) =>
    within(card(n)).getByRole("button", { name: `${PRACTICE_COPY.next}${PRACTICES[n]!.name}` });

  it("follow a swipe past 60% of the way, closing the research as the arrows do", () => {
    const { strip, scrollTo } = onPhone();
    fireEvent.click(research(1));
    expect(panels()).toHaveLength(1);
    scrollStrip(strip, 150);
    expect(marked()).toEqual(at(1));
    scrollStrip(strip, 181);
    expect(marked()).toEqual(at(2));
    expect(panels()).toHaveLength(0);
    scrollStrip(strip, 600);
    rests(strip);
    expect(marked()).toEqual(at(3));
    expect(strip.style.height).toBe("1740px");
    expect(scrollTo).not.toHaveBeenCalled();
    wait(400);
    expect(tracked().at(-1)).toEqual(["practice_opened", "3"]);
  });

  it("scroll the strip itself on every tap, marking the practice at once and holding it", () => {
    const { strip, scrollTo } = onPhone();
    fireEvent.click(dot(6));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 1500, behavior: "smooth" });
    expect(marked()).toEqual(at(6));
    // The glide passes practices 2 to 5: everything stays on 6.
    scrollStrip(strip, 600);
    scrollStrip(strip, 1100);
    expect(marked()).toEqual(at(6));
    scrollStrip(strip, 1500);
    rests(strip);
    expect(marked()).toEqual(at(6));

    // The pager's arrows, the roadmap's tiles, a card's own arrows and its "Next".
    fireEvent.click(pager.prev);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 1200, behavior: "smooth" });
    expect(marked()).toEqual(at(5));
    fireEvent.click(tile(2));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 300, behavior: "smooth" });
    expect(marked()).toEqual(at(2));
    fireEvent.click(within(card(2)).getByRole("button", { name: PRACTICE_COPY.nextPractice }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 600, behavior: "smooth" });
    expect(marked()).toEqual(at(3));
    fireEvent.click(nextNamed(3));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 900, behavior: "smooth" });
    expect(marked()).toEqual(at(4));
    expect(scrollTo).toHaveBeenCalledTimes(5);
  });

  it("bring the new card's top into view once it rests, if the reader is further down", () => {
    const { strip } = onPhone();
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue({ top: -900 } as DOMRect);
    // "Next: …" sits at the foot of a card.
    fireEvent.click(nextNamed(1));
    expect(scrolled).toEqual([]);
    scrollStrip(strip, 300);
    rests(strip);
    // On the next frame, never in the turn the strip comes to rest (Playwright's WebKit dropped it).
    expect(scrolled).toEqual([]);
    vi.advanceTimersToNextFrame();
    expect(scrolled).toEqual([["practice-detail", { block: "start", behavior: "smooth" }]]);
  });

  it("open a #practice-N link at once on the strip, its card at the top", () => {
    window.history.replaceState(null, "", "/mira/guide#practice-4");
    const { scrollTo } = onPhone();
    expect(marked()).toEqual(at(4));
    expect(scrollTo).toHaveBeenCalledWith({ left: 900, behavior: "auto" });
    expect(scrolled).toEqual([["practice-4", { block: "start", behavior: "instant" }]]);
  });

  it("fit a #practice-N link's card at once when the browser has put the strip there", () => {
    // The browser's own jump to the anchor moves the strip before the page wakes: nothing is
    // left to glide, but the card takes its height, and a later rest on it moves nothing.
    window.history.replaceState(null, "", "/mira/guide#practice-4");
    const { strip, scrollTo } = onPhone(900);
    expect(marked()).toEqual(at(4));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(strip.style.height).toBe("1760px");
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue({ top: -900 } as DOMRect);
    scrollStrip(strip, 940);
    scrollStrip(strip, 900);
    rests(strip);
    expect(marked()).toEqual(at(4));
    expect(scrolled).toEqual([["practice-4", { block: "start", behavior: "instant" }]]);
  });

  it("leave the page where it is when a turn to portrait shows the same practice", () => {
    narrow = false;
    const { strip } = onPhone();
    fireEvent.click(pager.next);
    fireEvent.click(pager.next);
    expect(marked()).toEqual(at(3));
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue({ top: -900 } as DOMRect);
    narrow = true;
    vi.stubGlobal("innerWidth", 390);
    fireEvent(window, new Event("resize"));
    expect(strip.scrollLeft).toBe(600);
    expect(strip.style.height).toBe("1740px");
    fireEvent.scroll(strip);
    nextFrame();
    rests(strip);
    expect(marked()).toEqual(at(3));
    expect(scrolled).toEqual([]);
  });
});
