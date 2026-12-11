"use client";

import { useEffect, type RefObject } from "react";

/**
 * Keeps a strip a tab stop only while it scrolls sideways (overflow-x auto or scroll, its content
 * wider than its box), so a keyboard can scroll what a finger swipes (WCAG 2.1.1). The strip is
 * drawn with tabIndex 0, so on phones the server's HTML is already right; where it doesn't
 * scroll (a wide screen, or clipped behind arrows) this takes the stop away. Checked once the
 * strip is drawn, again once the fonts are in, and on every resize.
 */
export function useScrollTabStop(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const scrolls =
        /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
      if (scrolls) el.tabIndex = 0;
      else el.removeAttribute("tabindex");
    };
    const frame = requestAnimationFrame(check);
    void document.fonts?.ready.then(check);
    window.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", check);
    };
  }, [ref]);
}
