import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const UI = "features/guides/ui";

/**
 * Tailwind turns an arbitrary `bg-[…]` gradient into `background-image`, and a layer that names a
 * box (padding-box, border-box) is not a valid background-image, so the browser drops the rule
 * without a word. That is how the three step rings and the help icon lost their gradient ring and
 * the line ran through them (Mark, 3 Dec). Layers with a box go in the `background` shorthand:
 * `[background:…_padding-box,…_border-box]`.
 */
/**
 * The phones' card strips (the theory's parts, the practices) behave as the report's decks do
 * (reportV3.css, "Horizontal decks"): a swipe past either end stays in the strip, rather than
 * chaining to the page or to iOS's edge-back gesture, and a thumb that lands on a strip can still
 * scroll the page up and down (both axes allowed, so the browser reads the direction).
 */
describe("the phones' card strips", () => {
  it("keep a swipe to themselves and let the page scroll through them", () => {
    const css = readFileSync(`${UI}/guide.css`, "utf8");
    const phone = css.slice(css.indexOf("@media (max-width: 640px) {"));
    const rule = /:where\(\.bcg :is\(\.m-wtrack, \.m-ptrack\)\) \{([^}]*)\}/.exec(phone)?.[1] ?? "";
    expect(rule).toContain("overscroll-behavior-x: contain;");
    expect(rule).toContain("touch-action: pan-x pan-y pinch-zoom;");
    expect(rule).toContain("scroll-padding: 0 16px;");
  });
});

describe("the guide's class names", () => {
  it("never name a box inside a bg-[…] value", () => {
    const hits = readdirSync(UI)
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) =>
        [...readFileSync(`${UI}/${f}`, "utf8").matchAll(/bg-\[[^\]"'`\s]*-box[^\]"'`\s]*\]/g)].map(
          (m) => `${f}: ${m[0].slice(0, 48)}`
        )
      );
    expect(hits).toEqual([]);
  });
});
