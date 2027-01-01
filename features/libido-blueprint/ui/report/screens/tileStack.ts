/**
 * Where the tiles of stories 7 and 8 stand at a scroll position: the boards' own script
 * (Report-Mia-07 and -08), where one tile is always open and closes over 300 px of scroll while the
 * next one opens. The boards' tiles all fit their window; in a smaller one an open tile is first
 * read to its end, and the next one opens from there.
 */
import { clamp } from "./profile-parts";

/** The boards' numbers, in px: the scroll per tile and the scroll left after the last one opens. */
const PER_TILE = 300;
const REST = 40;
/** Between two tiles, and between a tile's head and its texts. */
const GAP = 14;
/** How far under the window's top the second and third tiles come to stand. */
const TOP = 12;

export interface TileSizes {
  /** The window's height. */
  view: number;
  /** Where the first tile starts. */
  first: number;
  /** Each tile's height when closed. */
  heads: number[];
  /** The height of each tile's texts. */
  bodies: number[];
}

export function tileStack(scroll: number, { view, first, heads, bodies }: TileSizes) {
  /** How far each open tile, and the gap under it, reaches past the window. */
  const past = heads.map((head, k) =>
    Math.max(0, (k ? TOP : first) + head + GAP + bodies[k]! + GAP - view)
  );
  const starts = [0];
  while (starts.length < heads.length)
    starts.push(starts.at(-1)! + past[starts.length - 1]! + PER_TILE);

  // Tile i is open, or closing while the next one opens.
  const i = Math.max(
    0,
    starts.findLastIndex((at) => scroll >= at)
  );
  const into = scroll - starts[i]!;
  const read = clamp(into, 0, past[i]!);
  const x = i + 1 < heads.length ? clamp(((into - read) / PER_TILE - 0.12) / 0.76, 0, 1) : 0;
  const t = x * x * (3 - 2 * x);
  const open = heads.map((_, k) => (k === i ? 1 - t : k === i + 1 ? t : 0));

  /** The stack's place with tile k open: those above it closed, but for the gap one still has. */
  const place = (k: number) =>
    k
      ? heads
          .slice(0, k)
          .reduce((y, head, j) => y + head + GAP * Math.min(1, open[j]! * 4) + GAP, first) - TOP
      : 0;
  const from = place(i) + read;
  return {
    /** How open each tile is, 0 to 1. */
    open,
    /** How far the stack has moved up. */
    shift: from + (t ? (place(i + 1) - from) * t : 0),
    /** The scroll at which each tile stands open. */
    starts,
    /** The story's whole height, the window included. */
    height: view + starts.at(-1)! + past.at(-1)! + REST,
  };
}
