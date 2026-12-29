import type { CSSProperties, ReactNode } from "react";
import tokens from "@features/mira/ui/theme-tokens.js";
import "./guide.css";

/** "#161021" → "22 16 33", the form Mira's `rgb(var(--ap-x) / alpha)` colours read. */
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");

/**
 * Mira's light palette, set again on the guide: the board's tints (#fff1ea, #f3ecff…) are drawn
 * for white, so the guide stays light whichever theme Mira is set to. Her text size still applies.
 */
const LIGHT = Object.fromEntries(
  Object.entries(tokens.AP_LIGHT as Record<string, string>).map(([k, v]) => [
    `--ap-${k}`,
    channels(v),
  ])
) as CSSProperties;

const STOPS = (
  <>
    <stop offset="0" stopColor="#fe6839" />
    <stop offset="0.5" stopColor="#bf66d9" />
    <stop offset="1" stopColor="#958ef6" />
  </>
);

/**
 * The guide's page root: the board's look (guide.css, under .bcg) and the two gradients its line
 * icons are stroked with (url(#lgb) for 24px icons, url(#lgp) for the hero's people).
 * `sentenceLabels` writes the small labels as they're typed, not in capitals (Mark, 14 Dec 2026,
 * for every design since).
 */
export function GuideRoot({
  children,
  sentenceLabels = false,
}: {
  children: ReactNode;
  sentenceLabels?: boolean;
}) {
  return (
    <div
      className={sentenceLabels ? "bcg sentence-labels" : "bcg"}
      style={{ ...LIGHT, colorScheme: "light" }}
    >
      <svg aria-hidden="true" width="0" height="0" className="absolute w-0 h-0 overflow-hidden">
        <defs>
          <linearGradient id="lgb" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            {STOPS}
          </linearGradient>
          <linearGradient id="lgp" x1="6" y1="19" x2="32" y2="19" gradientUnits="userSpaceOnUse">
            {STOPS}
          </linearGradient>
        </defs>
      </svg>
      {children}
    </div>
  );
}
