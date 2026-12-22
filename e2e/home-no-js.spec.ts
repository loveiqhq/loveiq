import { test, expect, type Page } from "@playwright/test";

/**
 * The home page in a browser with JavaScript off: switched off by its reader, or a tool that
 * renders pages without running scripts. Its scroll reveals (`.animate-on-scroll`, shown when
 * ScrollAnimator's observer adds `.animate`) sat at opacity 0 there until December 2026. The
 * fallback is CSS, `@media (scripting: none)`, so a browser that runs JavaScript reveals on
 * scroll as before: the last test holds that.
 */

/** The reveals drawn see-through: below opacity 1 on themselves or on an ancestor. */
const seeThroughReveals = (page: Page) =>
  page.locator(".animate-on-scroll").evaluateAll((elements) =>
    elements.flatMap((element) => {
      let lowest = 1;
      for (let node: Element | null = element; node; node = node.parentElement) {
        lowest = Math.min(lowest, Number(getComputedStyle(node).opacity));
      }
      return lowest < 1 ? [`${lowest}: ${(element.textContent ?? "").trim().slice(0, 40)}`] : [];
    })
  );

test.describe("Home page — readable without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  // "pain_point_c" is the page every visitor and crawler gets since round 4 ended (proxy.ts);
  // "video" (the same page as "white_video", round 3's value) stays for `?variant=`.
  for (const variant of ["white_video", "video", "pain_point_c"]) {
    test(`every scroll reveal shows on ?variant=${variant}`, async ({ page }) => {
      await page.goto(`/?variant=${variant}`);
      await expect(page.locator(".animate-on-scroll").first()).toBeAttached();
      // Polled, not read once: CSS animations run without JavaScript too, so anything that
      // fades in on load reads below 1 for its first moments.
      await expect.poll(() => seeThroughReveals(page)).toEqual([]);
    });
  }

  // The white page's arousal curve (WFindOut) draws itself once its card has `.animate`;
  // without JavaScript it shows its end state instead of an empty chart.
  for (const variant of ["white_video", "video"]) {
    test(`the arousal curve is drawn on ?variant=${variant}`, async ({ page }) => {
      await page.goto(`/?variant=${variant}`);
      await expect(page.locator(".w-draw-line")).toHaveCSS("stroke-dashoffset", /^0(px)?$/);
      await expect(page.locator(".w-draw-dot")).toHaveCSS("opacity", "1");
    });
  }
});

test.describe("Home page — with JavaScript the fallback stays off", () => {
  test("a reveal far below the fold waits at opacity 0 for the scroll", async ({ page }) => {
    await page.goto("/?variant=white_video");
    await expect(page.locator(".animate-on-scroll").last()).toHaveCSS("opacity", "0");
  });
});
