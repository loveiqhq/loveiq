import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * Our own cookie banner (shared/ui/consent/ConsentBanner.tsx), which replaced CookieYes on
 * 4 Dec 2026. Every other spec starts with a stored "Reject all" (playwright.config.ts); these
 * start from an empty cookie jar, as a first-time visitor does.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const banner = (page: Page) => page.locator("[data-consent-banner]");
const dialog = (page: Page) => page.locator("dialog[data-consent-dialog]");
const consentCookie = async (page: Page) =>
  decodeURIComponent(
    (await page.context().cookies()).find((c) => c.name === "cookieyes-consent")?.value ?? ""
  );

/** The answers posted for the proof of consent, answered here and never sent anywhere. */
async function captureConsentLog(page: Page) {
  const posts: Array<{ body: Record<string, unknown>; csrf: string | null }> = [];
  await page.route("**/api/consent", async (route) => {
    posts.push({
      body: JSON.parse(route.request().postData() ?? "{}"),
      csrf: route.request().headers()["x-csrf-token"] ?? null,
    });
    await route.fulfill({ status: 204 });
  });
  return posts;
}

test.describe("cookie banner", () => {
  test("asks a first-time visitor, with equal Reject and Accept, and passes axe", async ({
    page,
  }) => {
    await page.goto("/cookies");
    await expect(banner(page)).toBeVisible();
    const reject = banner(page).getByRole("button", { name: "Reject all" });
    const accept = banner(page).getByRole("button", { name: "Accept all" });
    const [r, a] = [await reject.boundingBox(), await accept.boundingBox()];
    expect(Math.abs(r!.height - a!.height)).toBeLessThanOrEqual(1);
    await expect(banner(page).getByRole("link", { name: "Cookie policy" })).toHaveAttribute(
      "href",
      "/cookies"
    );
    const results = await new AxeBuilder({ page }).include("[data-consent-banner]").analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });

  test("takes less than half a phone's screen, as CookieYes's did, and the page makes room for it", async ({
    page,
  }) => {
    await page.goto("/cookies");
    const box = await banner(page).boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.height).toBeLessThan(viewport.height / 2);
    expect(Math.round(box!.y + box!.height)).toBe(viewport.height);
    const padding = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.body).paddingBottom)
    );
    expect(Math.abs(padding - box!.height)).toBeLessThanOrEqual(1);
  });

  test("Reject all is stored, logged and remembered on the next page", async ({ page }) => {
    const posts = await captureConsentLog(page);
    await page.goto("/cookies");
    await banner(page).getByRole("button", { name: "Reject all" }).click();
    await expect(banner(page)).toBeHidden();
    const value = await consentCookie(page);
    expect(value).toMatch(/action:yes/);
    expect(value).toMatch(/analytics:no/);
    expect(value).toMatch(/advertisement:no/);
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]!.body).toMatchObject({
      choice: "reject_all",
      analytics: false,
      path: "/cookies",
    });
    // The header carries the CSRF cookie. WebKit drops that Secure cookie on http://localhost (CI),
    // so compare with the cookie as the browser holds it rather than requiring a value.
    const csrfCookie =
      (await page.context().cookies()).find((c) => /csrf$/.test(c.name))?.value ?? "";
    expect(posts[0]!.csrf ?? "").toBe(csrfCookie);
    await page.goto("/about");
    await expect(page.locator("main").first()).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom))
    ).toBe(0);
  });

  test("Accept all turns on every category", async ({ page }) => {
    await captureConsentLog(page);
    await page.goto("/cookies");
    await banner(page).getByRole("button", { name: "Accept all" }).click();
    await expect(banner(page)).toBeHidden();
    const value = await consentCookie(page);
    for (const category of ["functional", "analytics", "performance", "advertisement", "other"]) {
      expect(value).toContain(`${category}:yes`);
    }
  });

  test("Settings stores exactly the switches the visitor set", async ({ page }) => {
    const posts = await captureConsentLog(page);
    await page.goto("/cookies");
    await banner(page).getByRole("button", { name: "Settings" }).click();
    await expect(dialog(page)).toBeVisible();
    const analytics = dialog(page).getByRole("switch", { name: /Analytics/ });
    const ads = dialog(page).getByRole("switch", { name: /Advertising/ });
    await expect(analytics).not.toBeChecked();
    await expect(ads).not.toBeChecked();
    const results = await new AxeBuilder({ page }).include("dialog[data-consent-dialog]").analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
    await analytics.click();
    await dialog(page).getByRole("button", { name: "Save choices" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(banner(page)).toBeHidden();
    const value = await consentCookie(page);
    expect(value).toMatch(/analytics:yes/);
    expect(value).toMatch(/advertisement:no/);
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]!.body).toMatchObject({
      choice: "custom",
      analytics: true,
      advertisement: false,
    });
  });

  test("Cookie settings in the footer reopens the choice; Escape closes it", async ({ page }) => {
    await captureConsentLog(page);
    await page.goto("/cookies");
    await banner(page).getByRole("button", { name: "Accept all" }).click();
    await page.getByRole("contentinfo").getByRole("button", { name: "Cookie settings" }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("switch", { name: /Analytics/ })).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    // Withdrawing: switch analytics off and save.
    await page.getByRole("contentinfo").getByRole("button", { name: "Cookie settings" }).click();
    await dialog(page)
      .getByRole("switch", { name: /Analytics/ })
      .click();
    await dialog(page).getByRole("button", { name: "Save choices" }).click();
    expect(await consentCookie(page)).toMatch(/analytics:no/);
  });

  test("works from the keyboard alone", async ({ page }) => {
    await captureConsentLog(page);
    await page.goto("/cookies");
    await banner(page).getByRole("button", { name: "Reject all" }).focus();
    await page.keyboard.press("Enter");
    await expect(banner(page)).toBeHidden();
    expect(await consentCookie(page)).toMatch(/action:yes/);
  });
});
