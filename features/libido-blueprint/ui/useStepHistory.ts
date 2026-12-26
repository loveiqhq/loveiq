"use client";

/**
 * One history entry for every screen the reader moves on to, so that Back (a phone's button, the
 * browser's, an iPhone's edge swipe) shows the screen before. While the whole survey shared one
 * entry, Back left it and took every answer along (seen on real phones, 25 Dec 2026). The main
 * survey does the same for its questions (SurveyEngine).
 *
 * `onBack` shows the screen before. A jump over several entries (the browser's own list) counts as
 * one step back; Forward is taken back again, as it would pass over what Next checks.
 */
import { useCallback, useEffect, useRef } from "react";

/** In an entry's state: how many of the survey's own entries lie under it. */
const STEP = "libidoStep";

export function useStepHistory(onBack: () => void) {
  const depth = useRef(0);
  /** Runs when back() found no entry to go to. */
  const fallback = useRef<ReturnType<typeof setTimeout>>(undefined);

  /**
   * Takes the last `count` entries off, all of them by default, and leaves the screen as it is.
   * Resolves once the browser has gone there. Never further than it can go: Chrome and Firefox keep
   * 50 entries, and a run has more.
   */
  const unwind = useCallback(async (count = depth.current) => {
    const n = Math.min(count, depth.current, window.history.length - 1);
    depth.current = count < depth.current ? depth.current - count : 0;
    if (n < 1) return;
    await new Promise((done) => {
      window.addEventListener("popstate", done, { once: true });
      setTimeout(done, 500);
      window.history.go(-n);
    });
  }, []);

  // Loaded on a later screen's entry (a reload, Forward from the report): to the start's own.
  useEffect(() => {
    depth.current = window.history.state?.[STEP] ?? 0;
    void unwind();
  }, [unwind]);

  // Every screen opens at its top, which the survey sees to. Left to itself the browser puts an
  // entry's old position back: a sheet closing over a new question sent the page as far down as the
  // question before had been read (Android on its side, 25 Dec 2026).
  useEffect(() => {
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = "auto";
    };
  }, []);

  // On every render, so that `onBack` knows the screen on show.
  useEffect(() => {
    const onPop = () => {
      // An in-page link's entry (the site's "Skip to main content") has no state. Left there, the
      // entries pushed after it go without Next.js's own mark, and Next.js loads the page again when
      // Back meets one: every answer gone (a walk by keyboard, 25 Dec 2026). So it goes at once.
      if (!window.history.state) {
        window.history.back();
        return;
      }
      const at = window.history.state[STEP];
      // Without the mark it isn't ours: a sheet's entry.
      if (typeof at !== "number") return;
      clearTimeout(fallback.current);
      if (at === depth.current) return;
      if (at > depth.current) {
        window.history.go(depth.current - at);
        return;
      }
      depth.current = at;
      onBack();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  });

  /** The reader moves on: a new entry, for the screen about to show. */
  const forward = () => {
    // The start's own entry is marked too, so that one without the mark is never taken for it.
    if (depth.current === 0) window.history.replaceState({ [STEP]: 0 }, "");
    depth.current += 1;
    window.history.pushState({ [STEP]: depth.current }, "");
  };

  /** What Previous does: the same as Back, also where no entry of ours is left to go back to. */
  const back = () => {
    const from = depth.current;
    if (from === 0) {
      onBack();
      return;
    }
    window.history.back();
    // Past the entries the browser keeps, back() does nothing: move without it.
    clearTimeout(fallback.current);
    fallback.current = setTimeout(() => {
      depth.current = from - 1;
      onBack();
    }, 500);
  };

  return { forward, back, unwind };
}
