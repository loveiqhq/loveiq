import { test, expect } from "@playwright/test";

/**
 * The About page's vision diagram in a browser with JavaScript off. Its three labels (Identity,
 * Needs, Pattern) take turns by CSS keyframes, which until December 2026 reached the page only
 * once JavaScript ran (the component's <style jsx>), so without it every label stayed at opacity
 * 0. The keyframes are in the stylesheet now: the labels cycle with or without JavaScript.
 */

/** The label's own block, the element the keyframes fade in and out. */
const opacityOf = (label: ReturnType<import("@playwright/test").Page["getByText"]>) =>
  label.evaluate((el) => Number(getComputedStyle(el.parentElement!).opacity));

test.describe("About page — the vision diagram without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("each label comes into view in turn", async ({ page }) => {
    await page.goto("/about");
    // Each label is fully shown for about 2.4 of the cycle's 12 seconds, Identity from 1.8 s.
    for (const word of ["Identity", "Needs", "Pattern"]) {
      const label = page.getByText(word, { exact: true });
      await expect.poll(() => opacityOf(label), { timeout: 14_000 }).toBeGreaterThan(0.95);
    }
  });
});
