// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ExpertSheet } from "@features/survey/ui/sheets/InfoSheets";
import { ReportMapSheet } from "@features/libido-blueprint/ui/LibidoSheets";

/**
 * A sheet's words scroll when they don't fit, so its button stays in reach. It was the window's
 * height that decided, and the cookie banner takes room too: with the banner still up on a phone,
 * the Libido test's report map lay over "Keep going" and nobody could go on (25 Dec 2026).
 */
const WORDS = 500;
let room = WORDS;

beforeEach(() => {
  room = WORDS;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private look: () => void) {}
      observe() {
        this.look();
      }
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement
  ) {
    return this.hasAttribute("data-sheet-body") ? room : WORDS;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const swipeDown = (on: Element) => {
  fireEvent.pointerDown(on, { pointerId: 1, clientY: 100, pointerType: "touch" });
  fireEvent.pointerMove(on, { pointerId: 1, clientY: 400, pointerType: "touch" });
  fireEvent.pointerUp(on, { pointerId: 1, clientY: 400, pointerType: "touch" });
};

describe.each([
  [
    "the live survey's sheets",
    (close: () => void) => <ExpertSheet open onKeepGoing={close} onDismiss={close} />,
  ],
  ["the Libido test's sheets", (close: () => void) => <ReportMapSheet open onClose={close} />],
])("%s", (_name, sheet) => {
  const words = () => screen.getByRole("dialog").querySelector("[data-sheet-body]")!;
  const heading = () => screen.getByRole("heading", { level: 2 });

  it("scroll their words when they don't fit, with the button below in reach", () => {
    room = 300;
    const close = vi.fn();
    render(sheet(close));

    expect(words()).toHaveClass("overflow-y-auto", "[touch-action:pan-y]");
    expect(words()).toContainElement(heading());
    expect(words()).not.toContainElement(screen.getByRole("button", { name: "Keep going" }));

    // The finger scrolls there: it must not drag the sheet away with it.
    swipeDown(heading());
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").style.transform).toBe("");
  });

  it("don't scroll while everything fits, and a swipe down on the words closes", async () => {
    const close = vi.fn();
    render(sheet(close));

    expect(words()).not.toHaveClass("overflow-y-auto");
    swipeDown(heading());
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
  });
});
