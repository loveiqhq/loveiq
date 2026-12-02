"use client";

import { useCallback, useEffect, useRef } from "react";

/** Phones, where the board's tracks swipe (guide.css draws them as strips below 641px). */
export const PHONE = "(max-width: 640px)";

const phone = () => window.matchMedia(PHONE).matches;

/** The card nearest the middle of the strip, as the board's mIdx finds it. */
function nearest(el: HTMLElement): number {
  const middle = el.scrollLeft + el.clientWidth / 2;
  let best = 0;
  let bestDistance = Infinity;
  Array.from(el.children).forEach((child, i) => {
    const c = child as HTMLElement;
    const distance = Math.abs(c.offsetLeft + c.offsetWidth / 2 - middle);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  });
  return best;
}

/**
 * A strip of cards on phones (the theory parts, the practices), as the board's mGo / mFit / mIdx
 * run it: picking a card elsewhere (a tab, a dot, an arrow) scrolls the strip to it; swiping
 * picks the card that lands in the middle; and the strip is as tall as the card in view, so a
 * short card leaves no gap under it. On wider screens it does nothing: one card shows at a time.
 */
export function useSwipeTrack(index: number, setIndex: (index: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  /** The card the strip shows, so a swipe's own pick doesn't scroll it again. */
  const shown = useRef(index);

  const fit = useCallback((i: number) => {
    const el = ref.current;
    if (!el) return;
    const card = el.children[i] as HTMLElement | undefined;
    if (!card || !phone()) {
      el.style.height = "";
      return;
    }
    const cs = getComputedStyle(el);
    el.style.height = `${card.offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)}px`;
  }, []);

  const go = useCallback(
    (i: number, smooth: boolean) => {
      const el = ref.current;
      const card = el?.children[i] as HTMLElement | undefined;
      if (!el || !card) return;
      if (phone()) {
        const motion = smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollTo({
          left: card.offsetLeft - (el.clientWidth - card.offsetWidth) / 2,
          behavior: motion ? "smooth" : "auto",
        });
      }
      fit(i);
    },
    [fit]
  );

  useEffect(() => {
    if (shown.current === index) return;
    shown.current = index;
    go(index, true);
  }, [index, go]);

  // Fitted once the cards have their size, again once the fonts are in, and on a new width
  // (not on a phone's address bar coming and going, which changes only the height).
  useEffect(() => {
    let width = window.innerWidth;
    const settle = () => go(shown.current, false);
    const onResize = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      settle();
    };
    const t = window.setTimeout(settle, 60);
    void document.fonts?.ready.then(settle);
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("resize", onResize);
    };
  }, [go]);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el || !phone()) return;
    const i = nearest(el);
    if (i === shown.current) return;
    shown.current = i;
    setIndex(i);
    fit(i);
  }, [fit, setIndex]);

  return { ref, onScroll };
}
