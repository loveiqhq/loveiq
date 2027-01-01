import { test, expect } from "@playwright/test";

/**
 * "Skip the landing page" (proxy.ts, shared/experiments/landingVariant.ts) in a real browser: the
 * half that goes straight to the survey, and its way back to the page it skipped. Opened with
 * `?variant=lp_skipped`, which works whatever the test's switch says; who is dealt which half is
 * shared/auth/tests/proxy.test.ts's. `guide=all` shows the three cards everyone gets on the site,
 * whose switch this server has no database to read from.
 */
test("the half that skips the landing page starts on the survey and can still reach the page", async ({
  page,
  browserName,
}) => {
  for (const api of ["survey-partial", "survey-tracking", "funnel-event", "analytics-event"]) {
    await page.route(`**/api/${api}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
    );
  }
  const landingPage = page.getByTestId("pp-hero");
  const firstCard = page.getByRole("button", { name: "Skip Intro" });

  await page.goto("/?variant=lp_skipped&guide=all&utm_source=e2e");
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
  const address = new URL(page.url());
  expect(address.pathname).toBe("/survey");
  expect(address.searchParams.get("utm_source")).toBe("e2e");
  await expect(firstCard).toBeVisible();

  // Our logo, on this half's cards only. WebKit refuses a Secure cookie over http, so a
  // production build on localhost can't tell it which half it is.
  if (browserName !== "webkit") {
    // A full page load, so that a reload there stays on the page (SurveyGuide.tsx).
    const load = page.waitForRequest((request) => request.isNavigationRequest());
    await page.getByRole("link", { name: "LoveIQ" }).click();
    expect(new URL((await load).url()).pathname).toBe("/");
    await expect(landingPage).toBeVisible({ timeout: 15_000 });
    await page.goBack();
  }

  // The consent page's way out. It leads to the page, not round to the survey again.
  await firstCard.click();
  await page.getByRole("button", { name: "Return to site" }).click();
  await expect(landingPage).toBeVisible({ timeout: 15_000 });
  expect(new URL(page.url()).pathname).toBe("/");

  // And the page's own button opens the survey, as for everyone.
  await page
    .getByRole("link", { name: /- hero$/i })
    .filter({ visible: true })
    .first()
    .click();
  await page.waitForURL(/\/survey/);
});
