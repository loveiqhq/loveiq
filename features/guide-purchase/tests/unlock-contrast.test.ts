import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, gradientColours } from "@shared/testing/contrast";

/**
 * The guide's paywall draws its two Unlock buttons with the report paywall's styles, a little
 * darker, as the landing page's buttons (Mark, 5 Dec 2026): their white words read at 4.5:1 on
 * every colour of the gradient (WCAG 2.2 AA). Only the guide's paywall (.gup) changes; the report's
 * own paywall keeps its colours. jsdom applies no stylesheet, so these checks read the CSS.
 */
const read = (file: string) =>
  readFileSync(join(process.cwd(), file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const OWN = read("features/guide-purchase/ui/guide-unlock.css");
const SHARED = [
  "features/report/ui/paygate.css",
  "features/report/ui/gate/initial-unlock-gate.css",
].map(read);

/** What the rules naming exactly this selector declare, in their order (a later one wins). */
function declared(css: string | string[], selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  const text = [css].flat().join("\n");
  for (const [, selectors, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors!.split(",").some((s) => s.trim() === selector)) continue;
    for (const declaration of body!.split(";")) {
      const [name, value] = declaration.split(/:(.*)/s).map((part) => part.trim());
      if (name && value) out[name] = value;
    }
  }
  return out;
}

const LANDING = read("features/guide-landing/ui/guide-landing.css");

const BUTTONS = [".rpg-card__cta--filled", ".iug-sticky__cta"];

describe("the guide's paywall buttons", () => {
  it.each(BUTTONS)("%s: white words on colours that read at 4.5:1 or more", (button) => {
    expect(declared(SHARED, button).color).toBe("#ffffff");
    const own = declared(OWN, `.gup ${button}`);
    expect(own.color).toBeUndefined();
    const colours = gradientColours(own.background ?? "");
    expect(colours.length).toBeGreaterThanOrEqual(2);
    for (const colour of colours)
      expect(contrast("#ffffff", colour), colour).toBeGreaterThanOrEqual(4.5);
  });

  it.each(BUTTONS)("%s: lifts on hover without the brightening that lightens it", (button) => {
    expect(declared(OWN, `.gup ${button}:hover:not(:disabled)`).filter).toBe("none");
  });
});

/**
 * Mark, 7 Dec 2026: "Main CTA doesn't look like it matches how our CTAs normally look." The
 * paywall's main button is drawn as the landing page's offer button, the one a reader pressed
 * to get here: the same ramp, shadow, words and height. The sticky bar keeps its size and takes
 * the same ramp and shadow.
 */
describe("the guide's paywall buttons look like the guide's other buttons", () => {
  const offer = declared(LANDING, ".glp .glp-offer__cta");

  it("the main button: the landing page's offer button", () => {
    const own = declared(OWN, ".gup .rpg-card__cta--filled");
    for (const property of [
      "background",
      "box-shadow",
      "font-size",
      "font-weight",
      "line-height",
      "padding",
      "gap",
    ]) {
      expect(own[property], property).toBe(offer[property]);
    }
    // The report paywall's card sets 45px (46px on a phone) at a stronger selector.
    const height = declared(OWN, ".gup .iug-page .iug-card .rpg-card__cta--filled");
    expect(height.height).toBe("auto");
    expect(height["min-height"]).toBe(offer["min-height"]);
  });

  it("the sticky bar's button: the same colours and shadow, at its own size", () => {
    const own = declared(OWN, ".gup .iug-sticky__cta");
    expect(own.background).toBe(offer.background);
    expect(own["box-shadow"]).toBe(offer["box-shadow"]);
  });

  it("'one time payment' is not underlined on the guide's paywall; the report's keeps its line", () => {
    expect(declared(OWN, ".gup .iug-card .iug-card__suffix::after").content).toBe("none");
    expect(declared(SHARED, ".iug-card .iug-card__suffix::after").content).toBe('""');
  });
});
