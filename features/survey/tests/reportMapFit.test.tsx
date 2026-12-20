// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import ReportMapScreen, {
  FIT_SLACK,
  MAP_ZOOM_MAX,
  MAP_ZOOM_MIN,
  fitMapZoom,
} from "@features/survey/ui/sheets/ReportMapScreen";

/**
 * Mark at the sync, 10 Dec 2026, on the map in two columns: "we've had versions where this entire
 * element with all the chapters was in one view … now it's like move to two columns. It's quite
 * confusing now." He asked for one column, not scrollable, and the shadow as it is ("The shadow
 * looks great"). So from 640px the card is production's one column again and takes the height
 * under the heading: up to 1.2 (his 12 Nov size), down to 0.46, where its chapter names are as
 * small as the report wizard draws the same list on a short window. A fit to the pixel can round
 * over by one and show a scroll bar with nothing to scroll, so a little is left spare.
 */
describe("fitMapZoom", () => {
  const natural = 800;

  it("draws the map at the height left to it, a little spare", () => {
    expect(fitMapZoom(560 + FIT_SLACK, natural)).toBeCloseTo(0.7);
    expect(FIT_SLACK).toBeGreaterThan(0);
  });

  it("stops at 1.2 on a big window", () => {
    expect(fitMapZoom(2000, natural)).toBe(MAP_ZOOM_MAX);
    expect(MAP_ZOOM_MAX).toBe(1.2);
  });

  it("goes down to 0.46 before the screen scrolls", () => {
    expect(fitMapZoom(400 + FIT_SLACK, natural)).toBeCloseTo(0.5);
    expect(fitMapZoom(300, natural)).toBe(MAP_ZOOM_MIN);
    expect(MAP_ZOOM_MIN).toBe(0.46);
  });

  it("keeps 1.2 while the map has no size to go by", () => {
    expect(fitMapZoom(300, 0)).toBe(MAP_ZOOM_MAX);
  });
});

/** jsdom lays nothing out, so the screen's region, its map and a ResizeObserver are played. */
const NATURAL_HEIGHT = 800; // the map at zoom 1, the room under its card included
const MAP_TOP = 150; // the band, the heading and the row's top margin
let regionHeight = 700;
let naturalHeight = NATURAL_HEIGHT;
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
    naturalHeight = NATURAL_HEIGHT;
    wide = true;
    short = false;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element
    ) {
      if (this instanceof HTMLElement && this.hasAttribute("data-report-map")) {
        const zoom = zoomOf(this);
        return rect(MAP_TOP, 214 * zoom, naturalHeight * zoom);
      }
      return rect(0, 0, 0);
    });
    // The card's own height, which its scale leaves as it is: the map's natural height less the
    // 48px under it, inside its scale (the shadow's room from 640px).
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
      this: HTMLElement
    ) {
      return this.parentElement?.hasAttribute("data-report-map") ? naturalHeight - 48 : 0;
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return this.getAttribute("role") === "region" ? regionHeight : 0;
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
    delete (document as { fonts?: unknown }).fonts;
  });

  // Hana's card asks first for a family of its own ("Plus Jakarta Sans Variable"), which loads
  // only once the sheet draws it. Until it arrives a fallback draws the card, and where Arial is
  // missing (Linux; CI on 11 Dec) the fallback is Manrope, which wraps a part label differently:
  // the map fitted in Manrope was 5px too tall once Jakarta came. So it is fitted again then.
  it("fits again once a font has loaded, which can change the map's height", () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    render(mapScreen());
    expect(zoomSet(mapEl())).toBeCloseTo((700 - MAP_TOP - FIT_SLACK) / NATURAL_HEIGHT, 4);
    naturalHeight = NATURAL_HEIGHT + 13; // a part label on a second line, at zoom 1
    act(() => {
      fonts.dispatchEvent(new Event("loadingdone"));
    });
    expect(zoomSet(mapEl())).toBeCloseTo((700 - MAP_TOP - FIT_SLACK) / (NATURAL_HEIGHT + 13), 4);
  });

  it("stops listening for fonts once the screen closes", () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    const add = vi.spyOn(fonts, "addEventListener");
    const remove = vi.spyOn(fonts, "removeEventListener");
    const { rerender } = render(mapScreen());
    expect(add).toHaveBeenCalledWith("loadingdone", expect.any(Function));
    rerender(mapScreen(false));
    expect(remove).toHaveBeenCalledWith("loadingdone", add.mock.calls[0]![1]);
  });

  it("takes the height the heading and the footer leave it, less the spare, so nothing scrolls", () => {
    render(mapScreen());
    expect(zoomSet(mapEl())).toBeCloseTo((700 - MAP_TOP - FIT_SLACK) / NATURAL_HEIGHT);
  });

  it("fits again when the window changes, from 0.46 up to 1.2", () => {
    render(mapScreen());
    regionHeight = 1400;
    act(() => resize!());
    expect(zoomSet(mapEl())).toBe(MAP_ZOOM_MAX);
    regionHeight = 300;
    act(() => resize!());
    expect(zoomSet(mapEl())).toBe(MAP_ZOOM_MIN);
  });

  it("on a phone on its side, which scrolls as production did, keeps the class's 1.2", () => {
    short = true;
    regionHeight = 300;
    render(mapScreen());
    expect(mapEl().style.getPropertyValue("--map-zoom")).toBe("");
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

  // Mark's 198px card needed 4px more on a desktop, where Chrome cut two chapter names under 0.7.
  // Hana's is 214px (11 Dec), and measured with the real fonts from 0.46 to 1.2 no name is cut,
  // so the desktop draws the phone's card.
  it("keeps one column at every width, the card as wide on a desktop as on a phone", () => {
    render(mapScreen());
    const card = mapEl().firstElementChild!;
    expect(card.className).toMatch(/(^| )w-\[214px\]( |$)/);
    expect(card.className).not.toMatch(/(^| )sm:w-/);
    expect(card.className).not.toMatch(/columns-/);
    expect(card.children).toHaveLength(6);
  });

  // Real iOS Safari does not shrink text under CSS zoom (an iPhone 17e on iOS 18.7, 13 Dec 2026):
  // in a card drawn at 0.7872 the 10px chapter names stayed 10px and five were cut. The card is
  // scaled with a transform, and the box around it takes the drawn size.
  it("scales the card with a transform and gives the box around it the drawn size", () => {
    render(mapScreen());
    const map = mapEl();
    const card = map.firstElementChild as HTMLElement;
    expect(card.className).toContain("[transform:scale(var(--map-s))]");
    expect(card.className).toMatch(/(^| )origin-top-left( |$)/);
    expect(map.className).not.toMatch(/\[zoom:/);
    expect(map.className).toContain("w-[calc(214px*var(--map-s))]");
    expect(map.className).toContain("h-[calc(var(--map-h,730px)*var(--map-s))]");
    expect(map.style.getPropertyValue("--map-h")).toBe(`${NATURAL_HEIGHT - 48}px`);
  });

  it("measures the card on a phone too, where the classes set its scale", () => {
    wide = false;
    render(mapScreen());
    expect(mapEl().style.getPropertyValue("--map-h")).toBe(`${NATURAL_HEIGHT - 48}px`);
    expect(mapEl().style.getPropertyValue("--map-zoom")).toBe("");
  });

  // Mark at the sync, 10 Dec, seeing a scroll bar that barely moved: "Why is it scrollable
  // again?" A window shorter than the smallest map needs (about 600px) is a few pixels taller
  // than its screen, and Chrome then draws a whole bar for them. Where the map is fitted no bar
  // is drawn; a screen 500px tall or less, which does scroll, keeps it.
  it("draws no scroll bar wherever the map is fitted to the window", () => {
    render(mapScreen());
    const region = document.querySelector('[role="region"]')!;
    const fitted = "[@media(min-width:640px)_and_(min-height:501px)]";
    expect(region.className).toContain(`${fitted}:[scrollbar-width:none]`);
    expect(region.className).toContain(`${fitted}:[&::-webkit-scrollbar]:hidden`);
    expect(region.className).toMatch(/(^| )overflow-y-auto( |$)/);
  });

  // A scroll box clips sideways as well: the shadow (10px down, 44px blur, at most 1.2) needs
  // ~53px beside the card and ~65px under it before the screen's edge or its footer.
  it("keeps the card's shadow inside the screen", () => {
    render(mapScreen());
    const map = mapEl();
    expect(map.className).toContain("sm:h-[calc((var(--map-h,730px)_+_48px)*var(--map-s))]");
    const row = map.parentElement!.parentElement!;
    expect(row.className).toMatch(/(^| )sm:pl-14( |$)/);
    expect(document.querySelector("h1")!.parentElement!.className).toMatch(/(^| )sm:pl-14( |$)/);
  });
});
