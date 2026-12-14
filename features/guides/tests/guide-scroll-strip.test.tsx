// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { ScrollStrip } from "@features/guides/ui/ScrollStrip";

/**
 * The guide's sideways strips (the library's cards up to 720px, the specialists' tiles, a
 * typical row's chips, the theory's parts on phones) hold nothing a keyboard can stop on, so the
 * strip itself is the stop, while it scrolls (WCAG 2.1.1; axe's scrollable-region-focusable).
 */

/** jsdom does no layout: the strip's widths are set by hand, and a resize asks again. */
const size = (el: HTMLElement, scrollWidth: number, clientWidth: number) => {
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
};
const resize = () =>
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });

afterEach(cleanup);

it("is a tab stop while it scrolls sideways, and no stop otherwise", () => {
  const { container } = render(
    <ScrollStrip className="strip">
      <span>a</span>
      <span>b</span>
    </ScrollStrip>
  );
  const strip = container.firstElementChild as HTMLElement;
  expect(strip).toHaveClass("strip");
  expect(strip).toHaveTextContent("ab");
  // A stop as drawn, so it is one in the server's HTML, before any script measures it.
  expect(strip).toHaveAttribute("tabindex", "0");

  // Wider content that shows past the edge (overflow visible) doesn't scroll.
  size(strip, 900, 300);
  resize();
  expect(strip).not.toHaveAttribute("tabindex");

  strip.style.overflowX = "auto";
  resize();
  expect(strip).toHaveAttribute("tabindex", "0");

  // Everything fits again.
  size(strip, 300, 300);
  resize();
  expect(strip).not.toHaveAttribute("tabindex");

  // Clipped, as the library's cards are on wide screens: its arrows move it, no keyboard scroll.
  strip.style.overflowX = "hidden";
  size(strip, 900, 300);
  resize();
  expect(strip).not.toHaveAttribute("tabindex");
});
