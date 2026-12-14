/**
 * Round 4, 13 Dec 2026 (axe, serious): Mira's retention cells wrote white on #947fd3 (3.4:1), and
 * Unlock feedback's segment heat wrote white from half way up (2.1:1 there; between 90% and 96%
 * purple neither white nor ink reached 4.5:1). Every shade's figure now reads 4.5:1 or more.
 */
import { describe, expect, it } from "vitest";

import { heat as miraHeat } from "@features/admin/ui/ap/ApMira";
import { heat as unlockHeat } from "@features/admin/ui/ap/ApUnlockFeedback";

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** An rgba() fill as it shows on the white card. */
const onWhite = (rgba: string) => {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  return [r!, g!, b!].map((c) => c * a! + 255 * (1 - a!));
};
const contrast = (fg: number[], bg: number[]) => {
  const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("a heat cell's figure", () => {
  it.each([
    ["Mira's retention and conversations", miraHeat, 1],
    ["Unlock feedback's reasons by segment", unlockHeat, 0.5],
  ] as const)("reads 4.5:1 or more on every shade: %s", (_name, heat, top) => {
    for (let i = 0; i <= 200; i++) {
      const cell = heat((i / 200) * top);
      expect(
        contrast(hex(cell.color), onWhite(cell.background)),
        `share ${(i / 200) * top}`
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
