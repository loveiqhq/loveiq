"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

/** Phones, where the board's tracks swipe (guide.css draws them as strips below 641px). */
export const PHONE = "(max-width: 640px)";

const phone = () => window.matchMedia?.(PHONE).matches === true;
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/**
 * How far past the halfway point a swipe must travel before the card on show changes: 60% of
 * the way each way, so a finger resting near the middle can't flick it to and fro (the report's
 * dimension deck, V3DimensionDeck's SWITCH_AT).
 */
const SWITCH_AT = 0.6;
/** Where an engine sends no scrollend: this long without a scroll, at a card, is resting. */
const QUIET_MS = 150;
/** Within this of a card's place, the strip is there (the report's pager allows the same). */
const NEAR_PX = 2;

/** Where the strip rests on card i: centred, as the cards snap, within the scroll's ends. */
function restAt(el: HTMLElement, i: number): number {
  const card = el.children[i] as HTMLElement | undefined;
  if (!card) return 0;
  const left = card.offsetLeft - (el.clientWidth - card.offsetWidth) / 2;
  return Math.max(0, Math.min(el.scrollWidth - el.clientWidth, left));
}

/** How far along the cards the strip is: 1.5 is halfway from the second card to the third. */
function position(el: HTMLElement): number {
  const x = el.scrollLeft;
  const count = el.children.length;
  for (let i = 0; i < count - 1; i++) {
    const from = restAt(el, i);
    const to = restAt(el, i + 1);
    if (x <= to) return to > from ? i + Math.max(0, (x - from) / (to - from)) : i + 1;
  }
  return Math.max(0, count - 1);
}

/** Whether the strip stands at a card's place, rather than between two. */
function atCard(el: HTMLElement): boolean {
  const at = Math.round(position(el));
  return Math.abs(el.scrollLeft - restAt(el, at)) <= NEAR_PX;
}

/**
 * A strip of cards on phones (the theory parts, the practices), run as the report's decks run
 * theirs (V3DimensionDeck, useSciPager) and the landing page's pain points (usePainTrack): a
 * native scroll-snap strip that a finger, a trackpad or the keyboard moves, and the card on show
 * is read from it.
 *
 * - A swipe leads. Its place is read once a frame, and the card on show changes 60% of the way
 *   to the next one (setIndex).
 * - A tap scrolls the strip itself (`glide`): smoothly, or at once for a reader who asks for less
 *   motion. Its card is marked at once by the component, and held while the strip glides past the
 *   others; the strip landing, or the reader taking over (a finger, a wheel, a key), hands the
 *   lead back to the strip.
 * - Nothing the page renders scrolls the strip. (It used to: an effect scrolled it to the card in
 *   state, and a reading that landed between a render and its effect sent the strip back to a
 *   card it had already left, which stopped glides half way on iPhones. Mark, 3 Dec.)
 * - Once the strip rests on a card it takes that card's height (the parts differ by up to 900px),
 *   never while it moves. And if the reader is further down than the new card's top, its top
 *   comes into view (`anchor`, or the strip itself).
 *
 * On wider screens one card shows at a time and none of this runs: `glide` only notes the card,
 * so a turn to portrait finds it at rest.
 */
export function useSwipeTrack(
  index: number,
  setIndex: (index: number) => void,
  anchor?: RefObject<HTMLElement | null>
) {
  const ref = useRef<HTMLDivElement>(null);
  /** The card the strip shows, as last read or tapped. */
  const shown = useRef(index);
  /** The card a tap is gliding to, until the strip gets there or the reader takes over. */
  const held = useRef<number | null>(null);
  /** The card the strip last rested on, so only a new one brings its top into view. */
  const rested = useRef(index);
  const pick = useRef(setIndex);
  useEffect(() => {
    pick.current = setIndex;
  }, [setIndex]);

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const card = el.children[shown.current] as HTMLElement | undefined;
    if (!card || !phone()) {
      el.style.height = "";
      return;
    }
    const cs = getComputedStyle(el);
    const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    el.style.height = `${card.offsetHeight + pad}px`;
  }, []);

  /** Scrolls the strip to card i, from a tap: the component marks the card itself. */
  const glide = useCallback(
    (i: number, smooth = true) => {
      const el = ref.current;
      if (!el || el.children.length === 0) return;
      const k = Math.max(0, Math.min(el.children.length - 1, i));
      shown.current = k;
      const left = phone() ? restAt(el, k) : null;
      if (left === null || Math.abs(el.scrollLeft - left) <= NEAR_PX) {
        // Nothing to glide: a wider screen shows the card at once, and the browser's own jump to
        // a #practice-N anchor may have put the strip there already. The card is at rest, so it
        // takes its height now, and a later rest on it (or a turn to portrait) moves nothing.
        held.current = null;
        rested.current = k;
        fit();
        return;
      }
      held.current = k;
      const behavior: ScrollBehavior = smooth && !reduced() ? "smooth" : "auto";
      if (typeof el.scrollTo === "function") el.scrollTo({ left, behavior });
      else el.scrollLeft = left;
    },
    [fit]
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    // Its own flag, set before the frame is asked for (a frame run at once, as in a test, would
    // otherwise clear a guard that is then set, and the reading would stop for good).
    let queued = false;
    let quiet = 0;
    let lift = 0;

    const read = () => {
      queued = false;
      if (!phone() || el.clientWidth === 0) return;
      if (held.current !== null) {
        if (Math.abs(el.scrollLeft - restAt(el, held.current)) > NEAR_PX) return;
        held.current = null;
      }
      const at = position(el);
      const last = el.children.length - 1;
      const next =
        Math.abs(at - shown.current) < SWITCH_AT
          ? shown.current
          : Math.max(0, Math.min(last, Math.round(at)));
      if (next === shown.current) return;
      shown.current = next;
      pick.current(next);
    };

    const toTop = () => {
      const a = anchor?.current ?? el;
      // The guide's anchors land under its sticky header (scroll-margin-top); a few pixels'
      // grace keeps a card that is already there from being nudged.
      const line = (parseFloat(getComputedStyle(a).scrollMarginTop) || 0) - 8;
      if (a.getBoundingClientRect().top >= line) return;
      a.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" });
    };

    const settle = () => {
      window.clearTimeout(quiet);
      if (!phone()) {
        el.style.height = "";
        return;
      }
      held.current = null;
      read();
      fit();
      if (shown.current === rested.current) return;
      rested.current = shown.current;
      // A frame later, not now: when the strip's scrollend came before the frame that read its
      // last move, Playwright's WebKit dropped a page scroll started here and the page stayed at
      // the foot of the part left (13 Dec 2026: 14 of 100 Mobile Safari test runs, 0 after).
      // iOS 18.7 Safari in the Simulator kept it either way, even with the Mac's CPU saturated.
      cancelAnimationFrame(lift);
      lift = requestAnimationFrame(toTop);
    };

    const onScroll = () => {
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        if (atCard(el)) settle();
      }, QUIET_MS);
      if (queued) return;
      queued = true;
      frame = requestAnimationFrame(read);
    };
    const release = () => {
      held.current = null;
    };

    // A new width moves every card's place: the strip goes back to its card at once and takes
    // its height. (A phone's address bar coming and going changes only the height.)
    let width = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      held.current = null;
      if (phone()) el.scrollLeft = restAt(el, shown.current);
      fit();
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("scrollend", settle);
    const takeover = ["pointerdown", "wheel", "keydown"] as const;
    takeover.forEach((type) => el.addEventListener(type, release, { passive: true }));
    window.addEventListener("resize", onResize);
    // Fitted once the cards are laid out, and again once the fonts are in.
    const first = requestAnimationFrame(fit);
    void document.fonts?.ready.then(fit);
    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("scrollend", settle);
      takeover.forEach((type) => el.removeEventListener(type, release));
      window.removeEventListener("resize", onResize);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(first);
      cancelAnimationFrame(lift);
      window.clearTimeout(quiet);
    };
  }, [anchor, fit]);

  return { ref, glide };
}
