import type { Page } from "@playwright/test";

/**
 * How far the page's content reaches past the right edge of the screen, in px (0 or less: it fits).
 *
 * The site clips sideways overflow on `<html>` and `<body>` (`overflow-x: clip`, app/globals.css),
 * so `document.documentElement.scrollWidth` always equals the screen's width and a check on it
 * cannot fail, while the content past the edge is cut off on the phone. On 13 Dec 2026 /about's
 * orbit diagram reached 469px on a 390px phone and that check still read 390. This lifts the clip
 * for one synchronous read (nothing paints in between) and puts it back.
 */
export async function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const els = [document.documentElement, document.body];
    const saved = els.map((el) => el.style.getPropertyValue("overflow-x"));
    for (const el of els) el.style.setProperty("overflow-x", "visible", "important");
    const width = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    els.forEach((el, i) => {
      if (saved[i]) el.style.setProperty("overflow-x", saved[i]);
      else el.style.removeProperty("overflow-x");
    });
    return width - document.documentElement.clientWidth;
  });
}
