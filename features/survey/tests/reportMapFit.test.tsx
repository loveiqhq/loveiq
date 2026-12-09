// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import ReportMapScreen, {
  LEGEND_MIN_WIDTH,
  MAP_ZOOM_MAX,
  MAP_ZOOM_MIN,
  fitMapZoom,
} from "@features/survey/ui/sheets/ReportMapScreen";

/**
 * Mark, 9 Dec 2026, on the report map on a desktop: "It is scrollable and then the shadow cuts
 * off on the left of the element." One column at his 12 Nov size (1.2) was taller than a
 * laptop's window, and shrunk to fit it, smaller than on a phone. So from 640px the card sets
 * its parts in two columns (Fatih, 9 Dec) and takes the room the screen leaves it: the height
 * under the heading, the width beside a legend no narrower than a phone's, from 0.65 (as the
 * wizard's map) up to 1.2. Its card sits where its shadow has room.
 */
describe("fitMapZoom", () => {
  const natural = { width: 400, height: 720 };

  it("draws the map at the height left to it", () => {
    expect(fitMapZoom({ width: 2000, height: 612 }, natural)).toBeCloseTo(0.85);
  });

  it("or at the width beside the legend, whichever is less", () => {
    expect(fitMapZoom({ width: 340, height: 2000 }, natural)).toBeCloseTo(0.85);
  });

  it("stops at 1.2 on a big window", () => {
    expect(fitMapZoom({ width: 2000, height: 2000 }, natural)).toBe(MAP_ZOOM_MAX);
  });

  it("stops at 0.65 on a short one, which then scrolls", () => {
    expect(fitMapZoom({ width: 2000, height: 300 }, natural)).toBe(MAP_ZOOM_MIN);
  });

  it("lets a screen that scrolls anyway go by the width alone", () => {
    expect(fitMapZoom({ width: 340, height: Infinity }, natural)).toBeCloseTo(0.85);
  });

  it("keeps 1.2 while the map has no size to go by", () => {
    expect(fitMapZoom({ width: 300, height: 300 }, { width: 0, height: 0 })).toBe(MAP_ZOOM_MAX);
  });
});

/** jsdom lays nothing out, so the screen's region, its row, its map and a ResizeObserver are played. */
const NATURAL = { width: 400, height: 500 }; // the map at zoom 1, the room under its card included
const MAP_TOP = 150; // the band, the heading and the row's top margin
let regionHeight = 700;
let rowWidth = 1000;
let wide = true;
let short = false;
let resize: (() => void) | null = null;

// The layout below draws the map at the zoom in force: 1.2, the class's own default, until the
// screen sets one. The tests read only what the screen set: 0 when it set nothing.
const zoomOf = (el: HTMLElement) => Number(el.style.getPropertyValue("--map-zoom")) || MAP_ZOOM_MAX;
const zoomSet = (el: HTMLElement) => Number(el.style.getPropertyValue("--map-zoom"));
const rect = (top: number, width: number, height: number) =>
  ({ x: 0, y: top, top, left: 0, right: width, bottom: top + height, width, height }) as DOMRect;
const mapEl = () => document.querySelector<HTMLElement>("[data-report-map]")!;
const isRow = (el: Element) => !!el.querySelector(":scope > div > [data-report-map]");

function mapScreen(open = true) {
  return (
    <ReportMapScreen
      open={open}
      left={3}
      progressIndex={58}
      total={62}
      onNext={() => {}}
      onPrevious={() => {}}
      onDismiss={() => {}}
    />
  );
}

describe("the report map on a desktop", () => {
  beforeEach(() => {
    regionHeight = 700;
    rowWidth = 1000;
    wide = true;
    short = false;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element
    ) {
      if (this instanceof HTMLElement && this.hasAttribute("data-report-map")) {
        const zoom = zoomOf(this);
        return rect(MAP_TOP, NATURAL.width * zoom, NATURAL.height * zoom);
      }
      return rect(0, 0, 0);
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return this.getAttribute("role") === "region" ? regionHeight : 0;
    });
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
      return isRow(this) ? rowWidth : 0;
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {
          resize = null;
        }
      }
    );
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: media.includes("min-width") ? wide : short,
      media,
      addEventListener() {},
      removeEventListener() {},
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resize = null;
  });

  it("takes the height the heading and the footer leave it, so the screen does not scroll", () => {
    render(mapScreen());
    expect(zoomSet(mapEl())).toBeCloseTo((700 - MAP_TOP) / NATURAL.height);
  });

  it("leaves the legend a phone's width at least", () => {
    rowWidth = 520;
    render(mapScreen());
    expect(zoomSet(mapEl())).toBeCloseTo((520 - LEGEND_MIN_WIDTH) / NATURAL.width);
  });

  it("fits again when the window changes, from 0.65 up to 1.2", () => {
    render(mapScreen());
    regionHeight = 1400;
    act(() => resize!());
    expect(zoomSet(mapEl())).toBe(MAP_ZOOM_MAX);
    regionHeight = 300;
    act(() => resize!());
    expect(zoomSet(mapEl())).toBe(MAP_ZOOM_MIN);
  });

  it("on a phone on its side, which scrolls as it did, only the width limits it", () => {
    short = true;
    regionHeight = 300; // by the height it would be 0.65
    rowWidth = 520;
    render(mapScreen());
    expect(zoomSet(mapEl())).toBeCloseTo((520 - LEGEND_MIN_WIDTH) / NATURAL.width);
  });

  it("leaves a phone to its classes", () => {
    wide = false;
    render(mapScreen());
    expect(mapEl().style.getPropertyValue("--map-zoom")).toBe("");
  });

  it("stops watching the window once the screen closes", () => {
    const { rerender } = render(mapScreen());
    expect(resize).not.toBeNull();
    rerender(mapScreen(false));
    expect(resize).toBeNull();
  });

  it("sets the parts in two columns from 640px, never splitting one", () => {
    render(mapScreen());
    const card = mapEl().firstElementChild!;
    expect(card.className).toMatch(/(^| )sm:columns-2( |$)/);
    expect(card.className).toMatch(/(^| )w-\[198px\]( |$)/);
    expect(card.className).toMatch(/(^| )sm:w-\[398\.5px\]( |$)/);
    const parts = [...card.children];
    expect(parts).toHaveLength(6);
    for (const part of parts) expect(part.className).toMatch(/(^| )break-inside-avoid( |$)/);
  });

  // A scroll box clips sideways as well: the shadow (10px down, 44px blur, at most 1.2) needs
  // ~53px beside the card and ~65px under it before the screen's edge or its footer.
  it("keeps the card's shadow inside the screen", () => {
    render(mapScreen());
    const map = mapEl();
    expect(map.className).toMatch(/(^| )sm:pb-\[48px\]( |$)/);
    const row = map.parentElement!.parentElement!;
    expect(row.className).toMatch(/(^| )sm:pl-14( |$)/);
    expect(document.querySelector("h1")!.parentElement!.className).toMatch(/(^| )sm:pl-14( |$)/);
  });
});
