import { test, expect, type Locator, type Page } from "@playwright/test";
import { browserFocusRings } from "./fixtures/focus-ring";
import { instantScroll } from "./fixtures/instant-scroll";
import { pageOverflow } from "./fixtures/page-width";

/**
 * The guides on a phone, as Mark's review of 3 Dec asked for it: the standard
 * logo, the theory's parts and the practices as strips that land where they're sent (on iPhones
 * a tap used to stop half way, or slide back to the card it left), each roadmap stage's weeks,
 * and the typical rows as toggles, the first open, an open row's chips in a strip that swipes
 * (Mark, 4 Dec: back to the toggles, after every row open on 3 Dec).
 *
 * The strips (features/guides/ui/useSwipeTrack.ts) run as the report's decks run theirs: the
 * strip leads, a tap scrolls it, and nothing the page renders scrolls it back. jsdom has no
 * layout, so only a browser can tell a glide that lands from one that stops; the unit tests
 * (features/guides/tests) cover the reading and the holding.
 *
 * Phones only: wider screens show one card at a time, with no strip.
 */

/** How far the strip is from card i's place: centred, as the cards snap, within its ends. */
const offCard = (strip: Locator, i: number) =>
  strip.evaluate((el, i) => {
    const card = el.children[i] as HTMLElement;
    const max = el.scrollWidth - el.clientWidth;
    const rest = Math.max(
      0,
      Math.min(max, card.offsetLeft - (el.clientWidth - card.offsetWidth) / 2)
    );
    return Math.abs(el.scrollLeft - rest);
  }, i);

/** The strip glides to card i and stays there (the old strip slid back after it landed). */
async function landsOn(page: Page, strip: Locator, i: number) {
  await expect.poll(() => offCard(strip, i), { timeout: 5000 }).toBeLessThanOrEqual(2);
  await page.waitForTimeout(400);
  expect(await offCard(strip, i)).toBeLessThanOrEqual(2);
}

/** The new card's top shows, just under the guide's sticky header (72px). */
async function topInView(strip: Locator) {
  await expect
    .poll(() => strip.evaluate((el) => Math.round(el.getBoundingClientRect().top)))
    .toBeGreaterThanOrEqual(0);
  expect(await strip.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(200);
}

const GUIDES = [
  {
    name: "The body confidence guide",
    path: "/mira/guide",
    parts: 4,
    partsLabel: "Why it happens, in four parts",
    practices: 7,
    weeks: ["Weeks 1–3", "Weeks 3–5", "Weeks 4–8 and beyond"],
  },
  {
    name: "The Novelty and Play guide",
    path: "/guides/novelty-and-play/read",
    parts: 5,
    partsLabel: "What’s happening, in five parts",
    practices: 6,
    weeks: ["Weeks 1–2", "Weeks 2–3", "Weeks 3–4 and beyond"],
  },
];

for (const { name, path, parts, partsLabel, practices, weeks: stageWeeks } of GUIDES)
  test.describe(`${name} on a phone (Mark's review, 3 Dec)`, () => {
    test.beforeEach(async ({ page, isMobile }) => {
      test.skip(!isMobile, "the strips are phones' layout; wider screens show one card at a time");
      // A cookie banner would sit over the bottom of a phone's screen, where the strips' controls
      // are; these cases are about the strips, so it is kept out (as in pay-to-start.spec.ts).
      await page.route("**/cdn-cookieyes.com/**", (route) => route.abort());
      await page.route("**/api/mira/event", (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: "{}" })
      );
      await instantScroll(page);
      await page.goto(path);
      await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
    });

    test("the theory: Next steps through its parts, each stays put and opens at its top", async ({
      page,
    }) => {
      const why = page.locator("#why");
      const strip = why.locator(".m-wtrack");
      const pills = why.getByRole("navigation", { name: partsLabel });
      // Fitted to its first part: the strip's own code has run (a tap before that does nothing).
      await expect(strip).toHaveAttribute("style", /height/);
      const next = why.getByRole("button", { name: "Next part" });
      await next.scrollIntoViewIfNeeded();
      // Under a part longer than the screen, as a reader who has read it to its end.
      await expect(pills).not.toBeInViewport();
      for (let k = 1; k < parts; k++) {
        await next.click();
        await landsOn(page, strip, k);
        await expect(
          why.getByRole("button", { name: new RegExp(`^Part ${k + 1}:`) })
        ).toHaveAttribute("aria-current", "step");
        // The page glides back up to the new part's top, its pills.
        await expect(pills).toBeInViewport();
      }
      await expect(next).toHaveAttribute("aria-disabled", "true");
      // The last part's pill has come into view inside its row (the row is wider than the screen).
      const pill = pills.getByRole("button").nth(parts - 1);
      await expect
        .poll(async () => {
          const [p, row] = [await pill.boundingBox(), await pills.boundingBox()];
          return !!p && !!row && p.x >= row.x && p.x + p.width <= row.x + row.width + 1;
        })
        .toBe(true);
    });

    test("the theory: a dot glides past the parts between, to its own", async ({ page }) => {
      const why = page.locator("#why");
      const strip = why.locator(".m-wtrack");
      await expect(strip).toHaveAttribute("style", /height/);
      const dot = (n: number) => why.getByRole("button", { name: new RegExp(`^Part ${n}:`) });
      await dot(parts).click();
      await landsOn(page, strip, parts - 1);
      await expect(dot(parts)).toHaveAttribute("aria-current", "step");
      await dot(2).click();
      await landsOn(page, strip, 1);
      await expect(dot(2)).toHaveAttribute("aria-current", "step");
    });

    test("the practices: a dot and the card's own Next land on their practice, top in view", async ({
      page,
    }) => {
      const strip = page.locator("#practice-detail");
      const nav = page.locator(".pcar-nav");
      await expect(strip).toHaveAttribute("style", /height/);
      const dot = (n: number) => nav.getByRole("button", { name: new RegExp(`^Practice ${n}:`) });
      await nav.scrollIntoViewIfNeeded();
      const before = practices - 1;
      await dot(before).click();
      await landsOn(page, strip, before - 1);
      await expect(dot(before)).toHaveAttribute("aria-current", "step");
      await topInView(strip);

      const onward = page.locator(`#practice-${before}`).getByRole("button", { name: /^Next: / });
      await onward.scrollIntoViewIfNeeded();
      await onward.click();
      await landsOn(page, strip, practices - 1);
      await expect(dot(practices)).toHaveAttribute("aria-current", "step");
      await topInView(strip);
    });

    test("a #practice-N link, as Mira's replies send, opens on its card at that card's height", async ({
      page,
    }) => {
      // A fresh load: the browser's own jump to the anchor moves the strip before the page wakes.
      await page.goto("about:blank");
      await page.goto(`${path}#practice-${practices}`);
      await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
      const strip = page.locator("#practice-detail");
      await landsOn(page, strip, practices - 1);
      await expect(
        page
          .locator(".pcar-nav")
          .getByRole("button", { name: new RegExp(`^Practice ${practices}:`) })
      ).toHaveAttribute("aria-current", "step");
      // The last card is whole, with the room under it the board leaves under every card (guide.css: the
      // content-box strip gets its padding twice). A strip that kept the first card's height cut
      // the card off.
      const offRoom = () =>
        strip.evaluate((el, last) => {
          const cs = getComputedStyle(el);
          const room = parseFloat(cs.paddingTop) + 2 * parseFloat(cs.paddingBottom);
          const below =
            el.getBoundingClientRect().bottom - el.children[last]!.getBoundingClientRect().bottom;
          return Math.round(Math.abs(below - room));
        }, practices - 1);
      await expect.poll(offRoom).toBeLessThanOrEqual(1);
      // Its top is clear of the sticky header (give or take the few pixels the strip allows itself).
      const underHeader = await page
        .locator(`#practice-${practices}`)
        .evaluate(
          (card) =>
            document.querySelector("header")!.getBoundingClientRect().bottom -
            card.getBoundingClientRect().top
        );
      expect(underHeader).toBeLessThan(8);
      expect(await browserFocusRings(page)).toEqual([]);
    });

    test("the standard logo, each stage's weeks, the typical rows as toggles, nothing sideways", async ({
      page,
    }) => {
      const home = page.locator('header a[href="/"]').first();
      await expect(home.locator('img[src*="loveiq-mark"]')).toBeVisible();
      await expect(home.getByRole("img", { name: "LoveIQ" })).toBeVisible();

      const roadmap = page.locator(".rmt");
      for (const weeks of stageWeeks) {
        await expect(roadmap.getByText(weeks, { exact: true })).toBeVisible();
      }

      // The rows as toggles, the first open; an open row's chips in a strip that swipes.
      const forYou = page.locator("#for-you");
      const rows = forYou.locator("button[aria-expanded]:visible");
      expect(await rows.count()).toBeGreaterThanOrEqual(3);
      await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
      await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "false");
      const strips = forYou.getByRole("group");
      await expect(strips).toHaveCount(1);
      expect(await strips.first().evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      await rows.nth(1).click();
      await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "true");
      await expect(strips).toHaveCount(2);
      expect(await strips.nth(1).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
