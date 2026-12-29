import type { Page } from "@playwright/test";

/**
 * The controls that show the browser's own focus ring, which changes colour from one browser to the
 * next, instead of ours (tailwind.config.js, `.mira-root`).
 */
export const browserFocusRings = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main a[href], main button")]
      .filter((control) => {
        control.focus({ preventScroll: true });
        return (
          control.matches(":focus-visible") && getComputedStyle(control).outlineStyle === "auto"
        );
      })
      .map((control) => control.getAttribute("aria-label") ?? control.textContent?.trim() ?? "")
  );
