import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Contrast on the landing page. Mark, 5 Dec 2026, said "Yes" to darkening the grey "Type how it
 * feels…" and the gradient buttons a little, so both reach the minimum: 4.5:1 for text (WCAG 2.2
 * AA). These checks read the stylesheet, since jsdom doesn't apply it.
 */
const css = readFileSync(join(__dirname, "../ui/guide-landing.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
);

/** The declarations of the first rule written for exactly this selector. */
function rule(selector: string): Record<string, string> {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return Object.fromEntries(
    body
      .split(";")
      .map((declaration) => declaration.split(/:(.*)/s).map((part) => part.trim()))
      .filter(([name, value]) => name && value)
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("contrast on the landing page", () => {
  // A gradient is never lighter between its colours than at the lighter of them, so its colours
  // are where white words read worst.
  it.each([".glp-cta", ".glp .glp-offer__cta", ".glp-final__cta", ".glp-mira__send"])(
    "%s: white on a gradient that reads at 4.5:1 or more at each of its colours",
    (selector) => {
      const declared = rule(selector);
      expect(declared.color).toBe("#ffffff");
      const colours = declared.background.match(/#[0-9a-f]{6}/gi) ?? [];
      expect(colours).toHaveLength(3);
      for (const colour of colours) {
        expect(contrast("#ffffff", colour), colour).toBeGreaterThanOrEqual(4.5);
      }
    }
  );

  it("Mira's 'Type how it feels…' reads at 4.5:1 or more on its white box", () => {
    expect(rule(".glp-mira__composer").background).toBe("#ffffff");
    const grey = rule(".glp-mira__placeholder").color;
    expect(contrast(grey, "#ffffff"), grey).toBeGreaterThanOrEqual(4.5);
  });
});
