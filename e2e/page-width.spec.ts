import { test, expect, type Locator, type Page } from "@playwright/test";
import { pageOverflow } from "./fixtures/page-width";

/**
 * No page is wider than a phone (13 Dec 2026). /about's orbit diagram reached 469px on a 390px
 * phone and the body confidence guide's hero card 340px on a 320px one, and every width check
 * passed: they read `document.documentElement.scrollWidth`, which the site's `overflow-x: clip`
 * holds at the screen's width. These measure with `pageOverflow`, which lifts the clip.
 */

/** Where the orbit's pills and icons reach, with every spin paused `ms` into its turn. */
const pillEdges = (diagram: Locator, ms: number) =>
  diagram.evaluate((root, ms) => {
    for (const a of document.getAnimations()) {
      const target = (a.effect as KeyframeEffect | null)?.target;
      if (target instanceof Element && root.contains(target)) {
        a.pause();
        a.currentTime = ms;
      }
    }
    let left = Infinity;
    let right = -Infinity;
    for (const el of root.querySelectorAll(".cursor-pointer")) {
      const r = el.getBoundingClientRect();
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
    return { left, right };
  }, ms);

test.describe("/about's orbit diagram on a phone", () => {
  // It shrinks below 480px; 480px is where it is back to full size.
  for (const width of [320, 360, 375, 390, 430, 480]) {
    test(`stays on a ${width}px screen through a whole turn`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/about");
      const diagram = page.getByTestId("orbit-diagram");
      await diagram.scrollIntoViewIfNeeded();
      // The outer ring turns once in 120s: 24 stops, 5s apart.
      for (let ms = 0; ms < 120_000; ms += 5_000) {
        const { left, right } = await pillEdges(diagram, ms);
        expect(left, `left edge at ${ms}ms`).toBeGreaterThanOrEqual(0);
        expect(right, `right edge at ${ms}ms`).toBeLessThanOrEqual(width);
        expect(await pageOverflow(page), `page at ${ms}ms`).toBeLessThanOrEqual(0);
      }
    });
  }
});

test.describe("/about's contact form on a phone", () => {
  for (const width of [320, 360, 390]) {
    test(`the captcha box stays inside the card at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/about");
      const box = page.locator("#contact .g-recaptcha");
      await box.scrollIntoViewIfNeeded();
      const { captcha, card } = await box.evaluate((el) => {
        // Google draws its checkbox 304x78px in this box; without a site key, a stand-in that size.
        if (!el.firstElementChild) {
          const stand = document.createElement("div");
          stand.style.cssText = "width:304px;height:78px";
          el.appendChild(stand);
        }
        let card = el.parentElement;
        while (card && parseFloat(getComputedStyle(card).borderLeftWidth) === 0) {
          card = card.parentElement;
        }
        // Its drawn width (the box is scaled) against the card's inside, border excluded.
        return { captcha: el.getBoundingClientRect().width, card: card!.clientWidth };
      });
      expect(captcha, "the captcha box's width").toBeLessThanOrEqual(card);
    });
  }
});

test.describe("/about's contact form on a tablet", () => {
  // From 768px the form puts the message and this row side by side; until 1280px the row's half
  // of the card was too narrow for the 304px captcha and the button, so Submit landed off the card.
  for (const width of [768, 820, 1024, 1180, 1280]) {
    test(`Submit stays inside the card at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/about");
      const submit = page.locator("#contact button[type=submit]");
      await submit.scrollIntoViewIfNeeded();
      const { button, card } = await submit.evaluate((btn) => {
        // Google draws its checkbox 304x78px; without a site key, a stand-in that size.
        const box = document.querySelector("#contact .g-recaptcha");
        if (box && !box.firstElementChild) {
          const stand = document.createElement("div");
          stand.style.cssText = "width:304px;height:78px";
          box.appendChild(stand);
        }
        let card = btn.parentElement;
        while (card && parseFloat(getComputedStyle(card).borderLeftWidth) === 0) {
          card = card.parentElement;
        }
        const b = btn.getBoundingClientRect();
        const c = card!.getBoundingClientRect();
        return { button: { left: b.left, right: b.right }, card: { left: c.left, right: c.right } };
      });
      expect(button.left, "Submit's left edge").toBeGreaterThanOrEqual(card.left);
      expect(button.right, "Submit's right edge").toBeLessThanOrEqual(Math.min(card.right, width));
    });
  }
});

test.describe("Mira's sign-in code screen on a 1024px screen", () => {
  // Beside the 460px panel, Firefox kept the form column at its widest content: 56px too wide.
  test("fits the screen", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.addInitScript(() => {
      sessionStorage.setItem(
        "mira.signin.code.v1",
        JSON.stringify({ email: "alex@example.com", useAssessment: false, at: Date.now() })
      );
    });
    await page.goto("/mira/start");
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
});

/**
 * Words too wide for where they stand: gradient words past their box (the box is their colour, so
 * the rest isn't drawn), and list items past the edge of their card, unless they're in a strip that
 * swipes.
 */
const cutWords = (page: Page) =>
  page.evaluate(() => {
    const gradients = [...document.querySelectorAll(".bg-clip-text")].filter(
      (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth
    );
    const items = [...document.querySelectorAll("li")].filter((li) => {
      const card = li.closest('[class*="rounded-["]');
      const right = li.getBoundingClientRect().left + li.scrollWidth;
      const swipes = li.closest(".overflow-x-auto");
      return card && card !== li && !swipes && right > card.getBoundingClientRect().right;
    });
    return [...gradients, ...items].map((el) => el.textContent);
  });

for (const { name, guide, landing, figure } of [
  {
    name: "the body confidence guide",
    guide: "/mira/guide",
    landing: "/guides/body-confidence",
    figure: "Almost half",
  },
  {
    name: "the Novelty and Play guide",
    guide: "/guides/novelty-and-play/read",
    landing: "/guides/novelty-and-play",
    figure: "4 in 10",
  },
])
  test.describe(`${name} on a small screen`, () => {
    // The guide itself (?preview=1 opens it outside production, sold or not): "Almost half" can't
    // wrap, and at 44px its card was wider than the screen below 340px. On a phone and on a tablet
    // the Novelty and Play guide's "4 months" was wider than its third of the card.
    for (const width of [320, 340, 360, 768]) {
      test(`fits a ${width}px screen`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${guide}?preview=1`);
        await expect(page.getByText(figure).first()).toBeVisible();
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
        expect(await cutWords(page)).toEqual([]);
      });
    }

    // The page that sells it: its money-back line was 334px wide, past a 320px phone's column.
    for (const width of [320, 340]) {
      test(`its sales page's guarantee stays in its column at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(landing);
        const line = page.locator(".glp-hero__guarantee");
        test.skip(
          !(await line.count()),
          "this server doesn't sell the guide, so it shows the guide"
        );
        const { right, column } = await line.evaluate((el) => ({
          right: el.getBoundingClientRect().right,
          column: el.parentElement!.getBoundingClientRect().right,
        }));
        expect(right, "the guarantee's right edge").toBeLessThanOrEqual(column + 0.5);
      });
    }
  });

/**
 * The top bar's wordmark, "Start test now" button and menu button, as drawn. A wordmark kept for
 * screen readers only (sr-only, absolutely placed) counts as not drawn.
 */
async function expectBarFits(page: Page) {
  const parts = await page
    .locator("header nav")
    .first()
    .evaluate((nav) => {
      const span = (el: Element | null | undefined) => {
        if (!el || getComputedStyle(el).position === "absolute") return null;
        const r = el.getBoundingClientRect();
        return r.width > 2 ? { left: r.left, right: r.right } : null;
      };
      const cta = [...nav.querySelectorAll("a")].find((a) =>
        /Start test now/.test(a.textContent ?? "")
      );
      return {
        bar: span(nav)!,
        word: span(nav.querySelector('[aria-label="LoveIQ"]')),
        cta: span(cta)!,
        menu: span(nav.querySelector("button[aria-label$='menu']"))!,
      };
    });
  const { bar, word, cta, menu } = parts;
  if (word) expect(word.right, "the wordmark runs under the button").toBeLessThanOrEqual(cta.left);
  expect(menu.right, "the menu button leaves the bar").toBeLessThanOrEqual(bar.right);
  expect(menu.right - menu.left, "the menu button is squeezed").toBeGreaterThanOrEqual(39);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
}

test.describe("the site's top bar on a small phone", () => {
  // Below 360px the word, the button and the menu didn't fit: the word ran under the button and
  // the menu was squeezed and poked out of the bar. One bar serves these pages and the landing.
  for (const path of ["/about", "/privacy-policy"]) {
    for (const width of [320, 340, 350, 359]) {
      test(`fits a ${width}px screen on ${path}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 700 });
        await page.goto(path);
        await expectBarFits(page);
      });
    }
  }
});

test.describe("the 404 page's bar on a small phone", () => {
  // Below 375px its button's word and the wordmark collided and the menu button left the bar.
  for (const width of [320, 340, 360, 370]) {
    test(`fits a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.goto("/this-page-does-not-exist");
      await expectBarFits(page);
    });
  }
});
