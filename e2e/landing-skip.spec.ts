import { test, expect, type Page } from "@playwright/test";

import { surveyQuestions } from "../data/survey-data";
import { askedScreens } from "../features/survey/ui/questionOrder";

/**
 * "Skip the landing page" (proxy.ts, shared/experiments/landingVariant.ts) in a real browser: the
 * version that goes straight to the survey, and its way back to the page it skipped, and the one
 * that skips the wizard too. Opened with `?variant=`, which works whatever the test's switch says;
 * who is dealt which version is shared/auth/tests/proxy.test.ts's. `guide=all` shows the three
 * cards everyone gets on the site, whose switch this server has no database to read from.
 */
async function quietWrites(page: Page): Promise<void> {
  for (const api of ["survey-partial", "survey-tracking", "funnel-event", "analytics-event"]) {
    await page.route(`**/api/${api}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
    );
  }
}

test("the version that skips the landing page starts on the survey and can still reach the page", async ({
  page,
  browserName,
}) => {
  await quietWrites(page);
  const landingPage = page.getByTestId("pp-hero");
  const firstCard = page.getByRole("button", { name: "Skip Intro" });

  await page.goto("/?variant=lp_skipped&guide=all&utm_source=e2e");
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
  const address = new URL(page.url());
  expect(address.pathname).toBe("/survey");
  expect(address.searchParams.get("utm_source")).toBe("e2e");
  await expect(firstCard).toBeVisible();

  // Our logo, on this version's cards only. WebKit refuses a Secure cookie over http, so a
  // production build on localhost can't tell it which version it is.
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

test("the version that skips the wizard too opens on question 1 and asks for the consent after the name", async ({
  page,
  isMobile,
}) => {
  await quietWrites(page);
  await page.context().clearCookies({ name: "cookieyes-consent" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  // What reaches us: the drafts on the way, and the submission.
  const drafts: Array<{ answers: Record<string, unknown>; currentIndex: number }> = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/survey-partial")) drafts.push(request.postDataJSON());
  });
  let submitted: { answers: Record<string, unknown> } | null = null;
  await page.route("**/api/survey", async (route) => {
    submitted = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, reportToken: "stub", submissionId: 1 }),
    });
  });

  // Version A of Survey 2.0's last questions: the email, the newsletter, and the name at the end.
  const screens = askedScreens(surveyQuestions, "survey2", [], [], "a");
  const question = (index: number) =>
    page.getByRole("heading", { name: screens[index]!.question.replace(/\s+/g, " "), exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });
  const consent = page.getByRole("heading", { name: "Before we continue" });

  await page.goto("/?variant=lp_wizard_skipped&order=survey2&details=a");
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
  expect(new URL(page.url()).pathname).toBe("/survey");
  await expect(question(0)).toBeVisible();

  // Our logo leads to the page it skipped, with a full page load as on the wizard's cards.
  const load = page.waitForRequest((request) => request.isNavigationRequest());
  await page.getByRole("link", { name: "LoveIQ" }).click();
  expect(new URL((await load).url()).pathname).toBe("/");
  await expect(page.getByTestId("pp-hero")).toBeVisible({ timeout: 15_000 });
  await page.goBack();
  await expect(question(0)).toBeVisible();

  // A first visit has the cookie box up: on a phone the whole question stands above it, with
  // nothing over an answer, down to a 360x640 window.
  await expect(page.locator("[data-consent-banner]")).toBeVisible();
  for (const [width, height] of isMobile
    ? [
        [390, 660],
        [360, 640],
      ]
    : [[1280, 585]]) {
    await page.setViewportSize({ width: width!, height: height! });
    const covered = await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = document.querySelector("[data-consent-banner]")!.getBoundingClientRect();
      const answers = [...document.querySelectorAll('button[aria-label$=" of 7"]')];
      return answers.filter((answer) => {
        const { left, right, top, bottom } = answer.getBoundingClientRect();
        const onTop = document.elementFromPoint((left + right) / 2, bottom - 4);
        return bottom > box.top || top < 0 || !answer.contains(onTop);
      }).length;
    });
    expect(covered, `answers covered at ${width}x${height}`).toBe(0);
  }

  await page.getByRole("button", { name: "4 of 7" }).click();
  await next.click();
  await expect(question(1)).toBeVisible();
  await expect.poll(() => drafts.length).toBeGreaterThan(0);

  // On to the name, the way a reader who closed the tab there comes back.
  await page.evaluate((last) => {
    const key = "loveiq-survey-answers";
    const draft = JSON.parse(localStorage.getItem(key)!);
    draft.answers["00000"] = "e2e-skip@loveiq.org";
    localStorage.setItem(key, JSON.stringify({ ...draft, currentIndex: last }));
  }, screens.length - 1);
  await page.reload();
  await expect(question(screens.length - 1)).toBeVisible();
  await page.getByRole("textbox").fill("E2E");
  await next.click();
  await expect(consent).toBeVisible();
  await expect(question(screens.length - 1)).toBeHidden();

  // The cookie box answered, it fits the lowest screens, as the wizard's own consent page does.
  await page.getByRole("button", { name: "Reject all" }).click();
  for (const [width, height] of isMobile
    ? [
        [360, 660],
        [360, 640],
        [375, 548],
      ]
    : [[1280, 551]]) {
    await page.setViewportSize({ width: width!, height: height! });
    const scrolls = () =>
      page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight
      );
    await expect.poll(scrolls, `the consent page at ${width}x${height}`).toBe(0);
  }

  // Back is the question it was asked over, as the reader left it.
  await page.goBack();
  await expect(consent).toBeHidden();
  await expect(page.getByRole("textbox")).toHaveValue("E2E");
  await next.click();
  await expect(consent).toBeVisible();

  // Not one answer has left the browser so far.
  expect(drafts.map((draft) => draft.answers)).toEqual(drafts.map(() => ({})));
  expect(submitted).toBeNull();

  await page.getByRole("checkbox").first().click();
  await page.getByRole("checkbox").nth(1).locator("div").first().click();
  await page.getByRole("button", { name: "I agree" }).click();
  await expect.poll(() => submitted?.answers["00001"], { timeout: 15_000 }).toBe("E2E");
  await expect(consent).toBeHidden();
});
