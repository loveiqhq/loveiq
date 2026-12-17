"use client";

import { useState, type ReactNode } from "react";
import { FOCUS_RING } from "./kit";

/**
 * A row that glides sideways on its own (2 Dec 2026, Eman: "make the testimonials move", and the
 * starter prompts above the box on phones), within WCAG 2.2.2: it stops while a pointer rests on it
 * or anything in it has the keyboard's focus, its Pause button (unless `pauseButton` is off) stops it until pressed again, and it
 * never moves for anyone who asks for less motion (the row then scrolls by hand, as before). The
 * items are drawn twice so the loop has no seam; the copy is hidden from screen readers and the tab
 * order (`render(true)` leaves its buttons out of it), but a tap on it works like the original.
 * `phoneOnly`: it moves only below the sm breakpoint, and from sm up the row is the original alone.
 */
export function Marquee({
  label,
  seconds,
  render,
  rowClassName,
  fadeClassName = "[mask-image:linear-gradient(to_right,transparent,#000_24px,#000_calc(100%-24px),transparent)]",
  phoneOnly = false,
  list = false,
  pauseButton = true,
  className = "",
}: {
  label: string;
  /** One full loop. */
  seconds: number;
  render: (copy: boolean) => ReactNode;
  /** The original row's own layout (gap, wrapping from sm up). */
  rowClassName: string;
  /** The edges fading out, on the moving area only. */
  fadeClassName?: string;
  phoneOnly?: boolean;
  /** The items are `<li>`s: both rows are lists, so a screen reader says how many there are. */
  list?: boolean;
  /** Off: no visible Pause button; the whole row is an invisible toggle instead (a tap, a click,
   * or Enter) that alone stops and starts it (no hover or focus pause, so the next tap always
   * starts it again), and it stays still for reduced motion. */
  pauseButton?: boolean;
  className?: string;
}) {
  const [paused, setPaused] = useState(false);
  const moves = phoneOnly
    ? "max-sm:motion-safe:animate-mira-marquee"
    : "motion-safe:animate-mira-marquee";
  const Row = list ? "ul" : "div";
  return (
    <div className={`group/marquee relative ${className}`}>
      <section
        aria-label={label}
        tabIndex={0}
        className={`overflow-hidden outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ap-purple motion-reduce:overflow-x-auto motion-reduce:[scrollbar-width:none] ${fadeClassName}`}
      >
        <div
          style={{
            animationDuration: `${seconds}s`,
            // Inline, so a pause always wins: the animation's own shorthand reset a class's
            // play-state to running, and the Pause button only seemed to work while it held the
            // focus (found 2 Dec 2026).
            animationPlayState: paused ? "paused" : undefined,
          }}
          className={`flex w-max ${phoneOnly ? "sm:w-auto" : ""} ${moves} ${pauseButton ? "group-hover/marquee:[animation-play-state:paused] group-focus-within/marquee:[animation-play-state:paused]" : ""}`}
        >
          <Row className={rowClassName}>{render(false)}</Row>
          <Row
            aria-hidden="true"
            className={`${rowClassName} motion-reduce:hidden ${phoneOnly ? "sm:hidden" : ""}`}
          >
            {render(true)}
          </Row>
        </div>
      </section>
      {pauseButton ? (
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? `Play: ${label}` : `Pause: ${label}`}
          title={paused ? "Play" : "Pause"}
          className={`absolute right-0 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-ap-line bg-white/95 text-ap-body shadow-sm motion-reduce:hidden ${phoneOnly ? "sm:hidden" : ""} ${FOCUS_RING}`}
        >
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
            {paused ? (
              <path d="M3 1.5v9l7.5-4.5z" />
            ) : (
              <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" />
            )}
          </svg>
        </button>
      ) : (
        // No visible button (2 Dec 2026, Eman): the whole row is the toggle, so a tap or a click
        // stops it until the next one, and Enter or Space does the same (WCAG 2.2.2).
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? `Play: ${label}` : `Pause: ${label}`}
          title={paused ? "Play" : "Pause"}
          className={`absolute inset-0 cursor-pointer rounded-[18px] motion-reduce:hidden ${FOCUS_RING}`}
        />
      )}
    </div>
  );
}
