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
