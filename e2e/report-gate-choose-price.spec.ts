import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * The EUR 1.99 page's price test (Marcus's RFD, 24 Nov 2026; board "Paygate · €1,99 (Figma
 * recreation) copy 2", then his hotfix of 27 Nov, "copy 3" and "Custom €0,00 · Are you sure?"):
 * the half that met the Core Archetype page picks its price instead, EUR 1.99, 6.99, 19.99 or its
 * own amount, EUR 0 only as an own amount it confirms. Behind `report_gate_choose_price` in
 * production; the preview's `&price=1` draws it (app/api/report/preview/route.ts), and a
 * preview's buttons open the preview of the report after the unlock, with nothing bought.
 *
 * From the picker test (Marcus, 7 Dec 2026; board "Paygate · €1,99 (Figma recreation) copy 4")
 * that page is today's picker, and the half that met the EUR 1.99 page gets Marcus's: EUR 6.99
 * first, EUR 3.99 in EUR 1.99's place. `&price=2` draws his.
 */
const URL = "/report?preview=1&v4=1&gate=1&price=1&archetype=spark-seeker";
const URL_399 = "/report?preview=1&v4=1&gate=1&price=2&archetype=spark-seeker";

const card = (page: Page) => page.locator(".iug-card--choose");
const cardCta = (page: Page) => card(page).locator(".rpg-card__cta");
const stickyCta = (page: Page) => page.getByTestId("iug-sticky").getByRole("button");
const zeroSheet = (page: Page) =>
  page.getByRole("dialog", { name: "Are You Sure? €0.00 Means Free." });
const tiles = (page: Page) => card(page).locator(".iug-choose__tile");

test.describe("The EUR 1.99 page's Choose your price half", () => {
  test("draws the board: the headline, four tiles with EUR 6.99 picked, and the box", async ({
    page,
  }) => {
    await page.goto(URL);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Unlock Your Sexual Archetypes"
    );
    await expect(
      page.getByRole("heading", { name: "Pay What Is Fair to You, Choose a Price." })
    ).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(4);
    await expect(page.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
    await expect(cardCta(page)).toContainText("Unlock for €6.99");
    await expect(stickyCta(page)).toContainText("Unlock for €6.99 now");
    await expect(page.getByRole("heading", { name: "Why You Choose the Price" })).toBeVisible();
    await expect(
      page.getByRole("table", { name: "A fair guide by monthly net income" })
    ).toBeVisible();
    // EUR 1.99 if money is tight in the EUR 0 tile's place (27 Nov).
    await expect(card(page)).toContainText("If money is tight");
    await expect(card(page)).not.toContainText("Paying nothing is fair");

    // The page never scrolls sideways at phone width.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("the card's button and the bar follow the pick, the own amount included", async ({
    page,
  }) => {
    await page.goto(URL);
    await page.getByText("If money is tight", { exact: true }).click();
    await expect(cardCta(page)).toContainText("Unlock for €1.99");
    await expect(stickyCta(page)).toContainText("Unlock for €1.99 now");
    await page.getByText("Support our research", { exact: true }).click();
    await expect(cardCta(page)).toContainText("Unlock for €19.99");

    const amount = page.getByLabel("Your own amount in euros");
    await amount.fill("4,50");
    await expect(page.getByRole("radio", { name: "Or set your own" })).toBeChecked();
    await expect(cardCta(page)).toContainText("Unlock for €4.50");
    await amount.fill("0,20");
    await expect(cardCta(page)).toContainText("Enter your amount");
    await expect(card(page)).toContainText("Your own amount can be from €0.50 to €100.");
    // Nothing to charge: the bar's button sends the reader to the field instead.
    await stickyCta(page).click();
    await expect(amount).toBeFocused();
    await expect(page).toHaveURL(/price=1/);
  });

  test("an own amount of EUR 0 asks “Are you sure?” first, and only its last button takes it free", async ({
    page,
  }) => {
    await page.goto(URL);
    const amount = page.getByLabel("Your own amount in euros");
    await amount.fill("0");
    await expect(cardCta(page)).toContainText("Get my result for free");
    await expect(stickyCta(page)).toContainText("Get my result for free");
    await expect(card(page)).not.toContainText("Your own amount can be from");

    await cardCta(page).click();
    const sheet = zeroSheet(page);
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "€6.99", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await sheet.getByRole("button", { name: "€19.99", exact: true }).click();
    await expect(sheet.getByRole("button", { name: "Unlock for €19.99" })).toBeVisible();
    await expect(
      sheet.getByRole("table", { name: "A fair guide by monthly net income" })
    ).toBeVisible();
    // It fits a phone's screen, its last button in reach.
    await expect(sheet.getByRole("button", { name: "Yes, continue for free" })).toBeInViewport();

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(cardCta(page)).toBeFocused();
    await expect(page).toHaveURL(/price=1/);

    await cardCta(page).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Yes, continue for free" }).click();
    // A preview has nothing to buy: it opens the preview of the report after the unlock.
    await expect(page).toHaveURL(/plan=initial/);
  });

  // Review of #799: the sheet opens under the finger, and a double tap's second tap took EUR 0
  // from "Yes, continue for free", which opens where the bar's button was.
  test("a double tap on the bar's button stays on “Are you sure?”, taking nothing", async ({
    page,
  }) => {
    await page.goto(URL);
    await page.getByLabel("Your own amount in euros").fill("0");
    await expect(stickyCta(page)).toContainText("Get my result for free");
    // The second tap, 250 ms on, goes to whatever is under the finger by then. Timed in the
    // page, so a busy machine can't stretch the gap past the shield's 400 ms.
    await stickyCta(page).evaluate(async (button: HTMLElement) => {
      const r = button.getBoundingClientRect();
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (under instanceof HTMLElement) under.click();
    });
    await expect(zeroSheet(page)).toBeVisible();
    await page.waitForTimeout(500);
    await expect(zeroSheet(page)).toBeVisible();
    await expect(page).not.toHaveURL(/plan=initial/);
  });

  test("sits above the cookie banner while the banner is up", async ({ page }) => {
    // The real banner: a first visit, with no answer stored.
    await page.context().clearCookies({ name: "cookieyes-consent" });
    await page.goto(URL);
    await expect(page.locator("[data-consent-banner]")).toBeVisible();
    await page.getByLabel("Your own amount in euros").fill("0");
    await stickyCta(page).click();
    const free = zeroSheet(page).getByRole("button", { name: "Yes, continue for free" });
    await free.scrollIntoViewIfNeeded();
    // Playwright's own hit test: the button, not the banner, takes a tap there.
    await free.click({ trial: true, timeout: 5_000 });
  });

  test("its exit page names no EUR 1.99, and its buttons lead back to the picker", async ({
    page,
  }) => {
    await page.goto(URL);
    await page.getByRole("link", { name: /not ready to unlock yet/i }).click();
    await expect(page).toHaveURL(/leave=pre/);
    // The exit page's own words: the gate under it (hidden) has its EUR 1.99 tile since 27 Nov.
    await expect(page.locator(".pge-page")).not.toContainText("1.99");
    const choose = page.getByRole("button", { name: /^Choose your price/ });
    await expect(choose).toHaveCount(2);
    await choose.first().click();
    await expect(page).not.toHaveURL(/leave=pre/);
    await expect(page.getByRole("radio", { name: /€6\.99/ })).toBeFocused();
  });

  // Marcus, 9 Dec 2026 (board "Main-c07s"): the exit page's €0 card, on both halves. Its button
  // takes nothing itself: back on the gate, "Are you sure?" opens, and only its "Yes, continue
  // for free" takes EUR 0.
  for (const [half, url, prices] of [
    ["today's picker", URL, ["€1.99", "€6.99", "€19.99"]],
    ["the EUR 3.99 picker", URL_399, ["€3.99", "€6.99", "€19.99"]],
  ] as const) {
    test(`its exit page's €0 card opens “Are you sure?” on the gate, which takes EUR 0 (${half})`, async ({
      page,
    }) => {
      await page.goto(url);
      await page.getByRole("link", { name: /not ready to unlock yet/i }).click();
      await expect(page).toHaveURL(/leave=pre/);
      const zero = page.locator(".pge-zero");
      await expect(zero.getByRole("heading", { name: "Can’t afford it right now?" })).toBeVisible();
      // Under the guarantee, over the box about the results, as drawn.
      const [safe, box, results] = await Promise.all(
        [page.locator(".pge-safe"), zero, page.locator(".pge-credit")].map(
          async (l) => (await l.boundingBox())!
        )
      );
      expect(box!.y).toBeGreaterThan(safe!.y + safe!.height);
      expect(results!.y).toBeGreaterThan(box!.y + box!.height);

      await zero.getByRole("button", { name: "Unlock for €0" }).click();
      await expect(page).not.toHaveURL(/leave=pre/);
      const sheet = zeroSheet(page);
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("button", { name: /^€\d/ })).toHaveText([...prices]);
      await sheet.getByRole("button", { name: "Yes, continue for free" }).click();
      // A preview has nothing to buy: it opens the preview of the report after the unlock.
      await expect(page).toHaveURL(/plan=initial/);
    });
  }

  test("closing the sheet the exit page's €0 card opened leaves the reader at the card's button", async ({
    page,
  }) => {
    await page.goto(URL);
    await page.getByRole("link", { name: /not ready to unlock yet/i }).click();
    await page.getByRole("button", { name: "Unlock for €0" }).click();
    await expect(zeroSheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(zeroSheet(page)).toBeHidden();
    await expect(cardCta(page)).toBeFocused();
    await expect(cardCta(page)).toBeInViewport();
    await expect(page.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
    await expect(page).toHaveURL(/price=1/);
  });

  // A reader who read on and pressed Back, which opens the exit page (gate/useGateBack.ts), comes
  // back further down than the card. On a phone Lenis is off and the page glides, and the sheet's
  // scroll lock must not stop the glide where it began (reviewer, 9 Dec 2026). The desktops jump
  // under Lenis.
  test("closing the sheet the exit page's €0 card opened, after Back from further down, leaves the reader at the card's button", async ({
    page,
  }) => {
    await page.goto(URL);
    await expect(card(page)).toBeVisible();
    // The Back catch's entry is on top, or Back would step past the page.
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean((window.history.state as { __loveiqOverlay?: boolean } | null)?.__loveiqOverlay)
        )
      )
      .toBe(true);
    await page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })
    );
    await expect(cardCta(page)).not.toBeInViewport();
    await page.goBack();
    await expect(page).toHaveURL(/leave=pre/);
    await page.getByRole("button", { name: "Unlock for €0" }).click();
    await expect(zeroSheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(zeroSheet(page)).toBeHidden();
    await expect(cardCta(page)).toBeFocused();
    await expect(cardCta(page)).toBeInViewport();
  });

  // Fatih, 18 Dec 2026: I1's "Open it for €0" links with `&free=1`. The page opens with “Are you
  // sure?” already up, on both halves; the address loses `free=1` and keeps the rest.
  for (const [half, url, kept, prices] of [
    ["today's picker", URL, /price=1/, ["€1.99", "€6.99", "€19.99"]],
    ["the EUR 3.99 picker", URL_399, /price=2/, ["€3.99", "€6.99", "€19.99"]],
  ] as const) {
    test(`I1's €0 link opens the page with “Are you sure?” up, which takes EUR 0 (${half})`, async ({
      page,
    }) => {
      await page.goto(`${url}&free=1`);
      const sheet = zeroSheet(page);
      await expect(sheet).toBeVisible();
      await expect(page).not.toHaveURL(/free=/);
      await expect(page).toHaveURL(kept);
      await expect(sheet.getByRole("button", { name: /^€\d/ })).toHaveText([...prices]);
      await sheet.getByRole("button", { name: "Yes, continue for free" }).click();
      await expect(page).toHaveURL(/plan=initial/);
    });
  }

  test("closing the sheet I1's €0 link opened leaves the reader at the card's button, EUR 6.99 picked, and a reload opens nothing", async ({
    page,
  }) => {
    await page.goto(`${URL}&free=1`);
    await expect(zeroSheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(zeroSheet(page)).toBeHidden();
    await expect(cardCta(page)).toBeFocused();
    await expect(cardCta(page)).toBeInViewport();
    await expect(page.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
    await page.reload();
    await expect(cardCta(page)).toBeVisible();
    await expect(zeroSheet(page)).toBeHidden();
  });

  test("passes axe on its exit page's €0 card", async ({ page }) => {
    await page.goto(URL);
    await page.getByRole("link", { name: /not ready to unlock yet/i }).click();
    await expect(page.locator(".pge-zero")).toBeVisible();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined))
      )
    );
    const results = await new AxeBuilder({ page }).include(".pge-zero").analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)
    ).toEqual([]);
  });

  test("passes axe on the card and the box", async ({ page }) => {
    await page.goto(URL);
    await expect(card(page)).toBeVisible();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished)
      )
    );
    const results = await new AxeBuilder({ page })
      .include(".iug-card--choose")
      .include(".iug-why-choose")
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)
    ).toEqual([]);
  });

  test("passes axe on the “Are you sure?” sheet", async ({ page }) => {
    await page.goto(URL);
    await page.getByLabel("Your own amount in euros").fill("0");
    await cardCta(page).click();
    await expect(zeroSheet(page)).toBeVisible();
    // An animation the sheet cut short (the page behind goes inert) rejects its `finished`.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined))
      )
    );
    const results = await new AxeBuilder({ page }).include(".iug-zero__sheet").analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)
    ).toEqual([]);
  });
});

test.describe("Marcus's EUR 3.99 picker, for the half that met the EUR 1.99 page", () => {
  // His board "copy 4" of 9 Dec 2026: this half's headline, badge and card title say up front
  // that the reader sets the price.
  test("draws his board: its own headline and card title, EUR 6.99 “Most fair” top left and picked, EUR 3.99 top right", async ({
    page,
  }) => {
    await page.goto(URL_399);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Choose a Price Fair to You");
    await expect(
      card(page).getByRole("heading", { level: 2, name: "Pick Any Price or Set One" })
    ).toBeVisible();
    await expect(card(page).locator(".iug-card__badge")).toHaveText("Unlock your report");
    await expect(tiles(page)).toHaveCount(4);
    await expect(tiles(page).nth(0)).toContainText("€6.99");
    await expect(tiles(page).nth(0)).toContainText("Most fair");
    await expect(tiles(page).nth(1)).toContainText("€3.99");
    await expect(tiles(page).nth(1)).toContainText("If the money is tight");
    await expect(tiles(page).nth(2)).toContainText("€19.99");
    await expect(tiles(page).nth(2)).toContainText("Support our research");
    await expect(tiles(page).nth(3)).toContainText("Or set your own");
    // Two rows of two, as drawn: EUR 6.99 and 3.99 on top, 19.99 and the own amount below.
    const [a, b, c, d] = await Promise.all(
      [0, 1, 2, 3].map(async (i) => (await tiles(page).nth(i).boundingBox())!)
    );
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
    expect(b!.x).toBeGreaterThan(a!.x + a!.width - 2);
    expect(c!.y).toBeGreaterThan(a!.y + a!.height - 2);
    expect(Math.abs(c!.x - a!.x)).toBeLessThan(2);
    expect(Math.abs(d!.y - c!.y)).toBeLessThan(2);
    await expect(page.getByRole("radio", { name: /€6\.99/ })).toBeChecked();
    await expect(cardCta(page)).toContainText("Unlock for €6.99");
    await expect(stickyCta(page)).toContainText("Unlock for €6.99 now");
    // EUR 3.99 in EUR 1.99's place on the whole page: the box and its income guide too.
    await expect(
      page.getByRole("table", { name: "A fair guide by monthly net income" })
    ).toContainText("€3.99");
    expect(await page.locator("body").innerText()).not.toContain("€1.99");
  });

  test("picking EUR 3.99 moves the card's button and the bar", async ({ page }) => {
    await page.goto(URL_399);
    await page.getByText("If the money is tight", { exact: true }).click();
    await expect(page.getByRole("radio", { name: /€3\.99/ })).toBeChecked();
    await expect(cardCta(page)).toContainText("Unlock for €3.99");
    await expect(stickyCta(page)).toContainText("Unlock for €3.99 now");
  });

  test("“Are you sure?” lists EUR 3.99, 6.99 and 19.99, with EUR 6.99 picked", async ({ page }) => {
    await page.goto(URL_399);
    await page.getByLabel("Your own amount in euros").fill("0");
    await cardCta(page).click();
    const sheet = zeroSheet(page);
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: /^€\d/ })).toHaveText([
      "€3.99",
      "€6.99",
      "€19.99",
    ]);
    await expect(sheet.getByRole("button", { name: "€6.99", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(sheet).not.toContainText("€1.99");
  });

  test("“Are you sure?” scrolls on a short screen instead of squeezing its guide and button", async ({
    page,
  }) => {
    for (const size of [
      { width: 568, height: 320 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(size);
      await page.goto(URL_399);
      await page.getByLabel("Your own amount in euros").fill("0");
      await cardCta(page).click();
      const sheet = zeroSheet(page);
      await expect(sheet).toBeVisible();
      const unlock = sheet.getByRole("button", { name: /^Unlock for/ });
      expect((await unlock.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      // All three rows of the guide, none cut off by its box.
      const guide = sheet.locator(".iug-why-choose__guide");
      await expect(guide.getByRole("row")).toHaveCount(3);
      expect(await guide.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
        1
      );
    }
  });

  test("passes axe on the card and the box", async ({ page }) => {
    await page.goto(URL_399);
    await expect(card(page)).toBeVisible();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished)
      )
    );
    const results = await new AxeBuilder({ page })
      .include(".iug-card--choose")
      .include(".iug-why-choose")
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)
    ).toEqual([]);
  });
});
