// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ScrollAnimator from "@features/landing/ui/ScrollAnimator";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = () =>
  render(
    <>
      <p data-testid="first" className="animate-on-scroll" />
      <p data-testid="second" className="animate-on-scroll" />
      <ScrollAnimator />
    </>
  );

describe("ScrollAnimator", () => {
  it("reveals each element once it is in view, and then stops watching it", () => {
    const watched = new Set<Element>();
    let report: (entries: { isIntersecting: boolean; target: Element }[]) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(el: Element) {
          watched.add(el);
        }
        unobserve(el: Element) {
          watched.delete(el);
        }
        disconnect() {
          watched.clear();
        }
      }
    );
    page();
    const first = screen.getByTestId("first");
    const second = screen.getByTestId("second");
    expect(watched.size).toBe(2);

    act(() =>
      report([
        { isIntersecting: true, target: first },
        { isIntersecting: false, target: second },
      ])
    );
    expect(first.classList.contains("animate")).toBe(true);
    expect(second.classList.contains("animate")).toBe(false);
    expect([...watched]).toEqual([second]);
  });

  it("also signals a [data-reveal] group, whose children animate while it stays put", () => {
    // Landing page v2's cascades (Hana's pain-point board): one trigger for a row of cards or
    // tiles, so a row whose later items sit beside the screen still plays as one.
    const watched = new Set<Element>();
    let report: (entries: { isIntersecting: boolean; target: Element }[]) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe(el: Element) {
          watched.add(el);
        }
        unobserve(el: Element) {
          watched.delete(el);
        }
        disconnect() {
          watched.clear();
        }
      }
    );
    render(
      <>
        <div data-testid="group" data-reveal>
          <p data-testid="child" />
        </div>
        <ScrollAnimator />
      </>
    );
    const group = screen.getByTestId("group");
    expect([...watched]).toEqual([group]);
    act(() => report([{ isIntersecting: true, target: group }]));
    expect(group.classList.contains("animate")).toBe(true);
    expect(watched.size).toBe(0);
  });

  it("shows everything at once where there is no IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    page();
    expect(screen.getByTestId("first").classList.contains("animate")).toBe(true);
    expect(screen.getByTestId("second").classList.contains("animate")).toBe(true);
  });

  // Where no script runs at all (a browser with JavaScript off), ScrollAnimator never adds
  // `.animate`. The stylesheet shows every reveal then, on every page (e2e/home-no-js.spec.ts
  // checks it in browsers with JavaScript off).
  it("leaves nothing hidden where no script runs", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toMatch(
      /@media \(scripting: none\) \{\s*\.animate-on-scroll \{\s*opacity: 1;\s*transform: none;/
    );
  });

  // The white page's arousal curve (WFindOut) draws itself once its card has `.animate`. Where
  // no script runs, it shows its end state, as under reduced motion, not an empty chart.
  it("draws the arousal curve where no script runs", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\), \(scripting: none\) \{\s*\.w-draw-line \{\s*stroke-dashoffset: 0;/
    );
  });
});
