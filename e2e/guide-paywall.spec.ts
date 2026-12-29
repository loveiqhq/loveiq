import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

import { browserFocusRings } from "./fixtures/focus-ring";
import { instantScroll } from "./fixtures/instant-scroll";

/**
 * Each guide's paywall on a real build (features/guide-purchase): who the guide opens for, its
 * paywall, and the page Stripe returns buyers to. Stripe and the guide's two
 * checkout APIs are stood in for with page.route, so nothing is charged and no database is needed.
 *
 * Whether the guide is sold is the server's switch: `guide_paywall`, on for every non-production
 * deploy and off in production until it is switched on. CI's build counts as production, so there
 * the switch-off case runs and the paywall's cases skip; pointed at a dev server or staging
 * (PLAYWRIGHT_BASE_URL), the paywall's cases run and the switch-off case skips. The return page
 * reads only its status route, so its cases run everywhere.
 */
const GUIDES = [
  {
    guide: "body_confidence",
    name: "Body confidence guide",
    GUIDE: "/mira/guide",
    UNLOCK: "/mira/guide/unlock",
    LANDING: "/guides/body-confidence",
    RETURN: "/mira/guide/checkout",
    last: 7,
  },
  {
    guide: "novelty_play",
    name: "Novelty and Play guide",
    GUIDE: "/guides/novelty-and-play/read",
    UNLOCK: "/guides/novelty-and-play/unlock",
    LANDING: "/guides/novelty-and-play",
    RETURN: "/guides/novelty-and-play/checkout",
    last: 6,
  },
];
const BOUGHT = "Already bought it? Use the link in your confirmation email.";
const SESSION = "cs_test_e2eGuideAbcdefghijk";

const ends = (path: string) => new RegExp(`${path.replaceAll("/", "\\/")}$`);

async function go(page: Page, path: string) {
  await page.goto(path);
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
}

/** True where this server sells the guide: its paywall stays where it is. */
async function guideIsSold(page: Page, unlock: string): Promise<boolean> {
  await go(page, unlock);
  return new URL(page.url()).pathname === unlock;
}

/** The status route answers `paid`; every request's session id is kept for the test to read. */
async function stubPaidStatus(page: Page, name: string, asked: string[] = []) {
  const purchase = {
    value: 3.99,
    currency: "EUR",
    transaction_id: SESSION,
    item_name: name,
    isTest: true,
  };
  await page.route("**/api/stripe/guide/status**", (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("session_id") ?? "");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ state: "paid", purchase }),
    });
  });
}

/**
 * The guide itself, stood in for. It opens only with a paid purchase's cookie (Mark, 8 Dec 2026:
 * anyone else is sent to its landing page), which the stubbed status route never sets; these
 * cases are about the way to it.
 */
async function stubGuide(page: Page, guide: string) {
  await page.route(ends(guide), (route) =>
    route.request().resourceType() === "document"
      ? route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<!doctype html><html lang=en><title>The guide</title><main>The guide</main></html>",
        })
      : route.fallback()
  );
}

async function blockingViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .exclude("#cookieyes-root") // third-party consent banner
    .exclude(".bg-clip-text") // gradient text: axe cannot evaluate variable-contrast gradients
    .exclude(".rpg-gradient") // the gate's gradient words, for the same reason
    .exclude(".iug-hero__emph")
    .exclude(".glp-grad") // the landing page's gradient words, for the same reason
    .analyze();
  return results.violations
    .filter((v) => v.impact === "critical" || v.impact === "serious")
    .map((v) => `${v.id}: ${v.description} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
}

test.beforeEach(async ({ page }) => {
  await instantScroll(page);
  // The banner would sit over the sticky bar on a phone; these cases are about the pages.
  await page.route("**/cdn-cookieyes.com/**", (route) => route.abort());
  await page.route("**/api/funnel-event", (route) => route.fulfill({ status: 204, body: "" }));
  await page.route("**/api/mira/event", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
  );
});

for (const { guide, name, GUIDE, UNLOCK, LANDING, RETURN, last } of GUIDES) {
  test.describe(`${name}, while it isn't sold`, () => {
    test("its paywall sends readers to the whole guide, free", async ({ page }) => {
      test.skip(await guideIsSold(page, UNLOCK), "this server sells the guide");
      await expect(page).toHaveURL(ends(GUIDE));
      await expect(page.locator(`a[href="${UNLOCK}"]`)).toHaveCount(0);
      await expect(page.locator(`#practice-${last}`)).toBeAttached();
    });
  });

  test.describe(`${name}, while it's sold`, () => {
    // Mark, 8 Dec 2026: no part of the guide is readable without paying.
    test("sends a reader who hasn't bought it to its landing page, none of the guide shown", async ({
      page,
    }) => {
      test.skip(!(await guideIsSold(page, UNLOCK)), "this server gives the guide away");
      // Mira's links to a practice too: the browser keeps their #practice-N across the redirect.
      await go(page, `${GUIDE}#practice-${last}`);
      await expect(page).toHaveURL(new RegExp(`${LANDING}(#practice-${last})?$`));
      await expect(page.locator(`#practice-${last}`)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Get my guide/ })).toBeVisible();
      await expect(page.getByText(BOUGHT)).toBeVisible();
    });

    test("tells a buyer on its paywall where their guide is", async ({ page }) => {
      test.skip(!(await guideIsSold(page, UNLOCK)), "this server gives the guide away");
      await expect(page.locator("#offer").getByText(BOUGHT)).toBeVisible();
    });

    test("its sticky button opens checkout for the price shown, then the guide", async ({
      page,
    }) => {
      test.skip(!(await guideIsSold(page, UNLOCK)), "this server gives the guide away");
      const posts: Array<{ method: string; body: Record<string, unknown> }> = [];
      await page.route("**/api/stripe/guide", (route) => {
        const request = route.request();
        posts.push({
          method: request.method(),
          body: (request.postDataJSON() ?? {}) as Record<string, unknown>,
        });
        // As Stripe's success_url would land.
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            state: "redirect",
            url: new URL(`${RETURN}?session_id=${SESSION}`, page.url()).href,
          }),
        });
      });
      await stubPaidStatus(page, name);
      await stubGuide(page, GUIDE);
      await go(page, UNLOCK);
      const sticky = page.getByRole("button", { name: /Unlock for €3\.99 now/ });
      await expect(sticky).toBeInViewport();
      await sticky.click();

      await expect(page).toHaveURL(new RegExp(RETURN));
      await expect(page.getByText("Payment complete.")).toBeVisible();
      await page.waitForURL(ends(GUIDE));
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        method: "POST",
        body: { guide, displayedPriceCents: 399 },
      });
    });

    // Mark, 9 Dec 2026: "Clicking on the main CTA should go to the payment page and not scroll
    // down to the paywall element on the landing page".
    test("the landing page's main button opens checkout where the reader is, without scrolling down to the offer", async ({
      page,
    }) => {
      test.skip(!(await guideIsSold(page, UNLOCK)), "this server gives the guide away");
      const posts: Array<Record<string, unknown>> = [];
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      await page.route("**/api/stripe/guide", async (route) => {
        posts.push((route.request().postDataJSON() ?? {}) as Record<string, unknown>);
        // Held, so the page can be read while its checkout opens.
        await answered;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            state: "redirect",
            url: new URL(`${RETURN}?session_id=${SESSION}`, page.url()).href,
          }),
        });
      });
      await stubPaidStatus(page, name);
      await stubGuide(page, GUIDE);
      await go(page, LANDING);
      const main = page.locator(".glp-hero").getByRole("link", { name: "Get my guide · €3.99" });
      await main.scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => window.scrollY);
      await main.click();

      await expect(main).toHaveAttribute("aria-busy", "true");
      // Lenis (anchors: true) would glide to #offer in its 0.7s: give it longer than that.
      await page.waitForTimeout(1000);
      expect(await page.evaluate(() => window.scrollY)).toBe(before);
      expect(new URL(page.url()).hash).toBe("");
      answer();

      await expect(page).toHaveURL(new RegExp(RETURN));
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ guide, displayedPriceCents: 399 });
    });

    test("the landing page and the paywall have no serious accessibility violations", async ({
      page,
    }) => {
      test.skip(!(await guideIsSold(page, UNLOCK)), "this server gives the guide away");
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const path of [LANDING, UNLOCK]) {
        await go(page, path);
        expect(await blockingViolations(page), path).toEqual([]);
      }
    });
  });

  test.describe(`${name}, the page Stripe returns buyers to`, () => {
    test("opens the guide once the payment is in, the session gone from the address", async ({
      page,
    }) => {
      const asked: string[] = [];
      await stubPaidStatus(page, name, asked);
      await stubGuide(page, GUIDE);
      await go(page, `${RETURN}?session_id=${SESSION}`);
      await expect(page.getByText("Payment complete.")).toBeVisible();
      await expect(page).toHaveURL(ends(RETURN));
      await page.waitForURL(ends(GUIDE));
      expect(new Set(asked)).toEqual(new Set([SESSION]));
    });

    test("asks nothing without a session, and has no serious accessibility violations", async ({
      page,
    }) => {
      const asked: string[] = [];
      await stubPaidStatus(page, name, asked);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await go(page, RETURN);
      await expect(
        page.getByText("We couldn’t find your checkout.", { exact: false })
      ).toBeVisible();
      expect(asked).toEqual([]);
      expect(await browserFocusRings(page)).toEqual([]);
      expect(await blockingViolations(page)).toEqual([]);
    });
  });
}
