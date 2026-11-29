// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AfterReveal,
  RevealText,
  moves,
  revealMs,
  stepMs,
  wordsIn,
} from "@features/mira/ui/reveal";

/** Mira's words, word by word (29 Nov 2026), with motion on as in a browser that allows it. */
function motionAllowed(reduce = false) {
  vi.spyOn(Navigator.prototype, "userAgent", "get").mockReturnValue("Mozilla/5.0 Chrome/130");
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce") }));
}
beforeEach(() => motionAllowed());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a reply arriving", () => {
  it("moves only where the person allows it, and never in the tests' simulated browser", () => {
    expect(moves()).toBe(true);
    motionAllowed(true);
    expect(moves()).toBe(false);
    vi.restoreAllMocks(); // jsdom's own user agent again
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(moves()).toBe(false);
  });

  it("is paced so a short reply takes about half a second and a long one about two", () => {
    expect(revealMs(0)).toBe(0);
    expect(revealMs(10)).toBe(9 * 24 + 380);
    expect(revealMs(300)).toBe(Math.round(299 * stepMs(300) + 380));
    expect(revealMs(300)).toBeLessThan(3200);
    expect(stepMs(1000)).toBe(9);
  });

  it("puts each word in its own span, later than the one before, and keeps the spaces as text", () => {
    const { container } = render(
      <p>
        <RevealText delayMs={100}>
          {["Hello there,\nfriend.", <strong key="l">guide</strong>]}
        </RevealText>
      </p>
    );
    const spans = [...container.querySelectorAll("p > span")];
    expect(spans.map((s) => s.textContent)).toEqual(["Hello", "there,", "friend.", "guide"]);
    const delays = spans.map((s) => parseInt((s as HTMLElement).style.animationDelay, 10));
    expect(delays[0]).toBe(100);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(container.querySelector("p")!.textContent).toBe("Hello there,\nfriend.guide");
    expect(container.querySelector("p strong")).toHaveTextContent("guide");
    expect(wordsIn(["Hello there,\nfriend.", <a key="l">guide</a>])).toBe(4);
  });

  it("starts over when its place is reused: with nothing to wait for, it shows at once", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <AfterReveal afterMs={900}>
        <button type="button">Helpful</button>
      </AfterReveal>
    );
    expect(screen.queryByRole("button", { name: "Helpful" })).toBeNull();
    rerender(
      <AfterReveal afterMs={0}>
        <button type="button">Helpful</button>
      </AfterReveal>
    );
    expect(screen.getByRole("button", { name: "Helpful" })).toBeInTheDocument();
  });

  it("brings what follows only once the words are in, never before", () => {
    vi.useFakeTimers();
    render(
      <AfterReveal afterMs={900}>
        <button type="button">Helpful</button>
      </AfterReveal>
    );
    expect(screen.queryByRole("button", { name: "Helpful" })).toBeNull();
    act(() => vi.advanceTimersByTime(899));
    expect(screen.queryByRole("button", { name: "Helpful" })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("button", { name: "Helpful" })).toBeInTheDocument();
    cleanup();
    render(
      <AfterReveal afterMs={0}>
        <button type="button">Helpful</button>
      </AfterReveal>
    );
    expect(screen.getByRole("button", { name: "Helpful" })).toBeInTheDocument();
  });
});
