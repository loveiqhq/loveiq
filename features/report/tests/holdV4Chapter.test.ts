/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdV4Chapter } from "@features/report/ui/v3/v4OpenChapter";

/**
 * A newsletter email's chapter link jumps to the chapter, then the page still grows above it for
 * about half a second (late images, deferred sections; WebKit has no scroll anchoring). The hold
 * keeps the chapter in view until the reader moves, or for three seconds.
 */

function page() {
  let grow = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        grow = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  document.body.innerHTML = '<section id="typical_beliefs"></section>';
  const scroll = vi.fn();
  document.getElementById("typical_beliefs")!.scrollIntoView = scroll;
  return { grow: () => grow(), disconnect, scroll };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("holdV4Chapter", () => {
  it("lands on the chapter again each time the page grows, until the reader scrolls", () => {
    vi.useFakeTimers();
    const p = page();
    holdV4Chapter("typical_beliefs");
    p.grow();
    p.grow();
    expect(p.scroll).toHaveBeenCalledTimes(2);
    expect(p.scroll).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
    window.dispatchEvent(new Event("wheel"));
    expect(p.disconnect).toHaveBeenCalledTimes(1);
  });

  it("lets go after its time, and at a tap or a key", () => {
    vi.useFakeTimers();
    const timed = page();
    holdV4Chapter("typical_beliefs", 3000);
    vi.advanceTimersByTime(2999);
    expect(timed.disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(timed.disconnect).toHaveBeenCalledTimes(1);
    for (const input of ["touchstart", "pointerdown", "keydown"]) {
      const p = page();
      holdV4Chapter("typical_beliefs");
      window.dispatchEvent(new Event(input));
      expect(p.disconnect, input).toHaveBeenCalledTimes(1);
    }
  });
});
