import { test, expect, type Page } from "@playwright/test";

import { surveyQuestions } from "../data/survey-data";
import { isHidden } from "../features/survey/questionFlags";
import { orderAskedQuestions } from "../features/survey/ui/questionOrder";
import { instantScroll } from "./fixtures/instant-scroll";
import { sheetRows, tapEvents, tapped, tapSheetRows } from "./fixtures/sheet-events";

/**
 * Survey 2.0 (Mark's survey review, behind the `survey_2` switch) in a real browser, through the
 * `?order=survey2` preview (the production build allows it only where the test server sets
 * SURVEY_SHEETS_PREVIEW=1, see playwright.config.ts): its short guide and two-tick consent, then
 * every one of its 61 screens in Mark's order with the six sheets at his spots, the one-page
 * details screen, and what the submission carries. Then each version of the test of its last
 * questions (`survey_2_details`, through `?details=a|b`, which the same server allows): the same
 * screens, then the version's own last ones, with no country or postal code. Then the micro-rewards
 * test (`survey_2_micro_rewards`, through `?rewards=on|off`, which the same server allows): each
 * statistic at its question and how it goes, the half without them, and a whole run with them.
 *
 * NOTHING IS WRITTEN. Every survey write is answered locally.
 */

const SCREENS = orderAskedQuestions(surveyQuestions, "survey2").filter((q) => !isHidden(q.qId));
type Screen = (typeof SCREENS)[number];
/** A version's screens: today's first 60, then its own last ones. */
const versionScreens = (details: "a" | "b") =>
  orderAskedQuestions(surveyQuestions, "survey2", details).filter((q) => !isHidden(q.qId));

const DETAILS = "Last step to your report to become a more intelligent lover";
const NAME = "E2E";
const EMAIL = "e2e-survey2@loveiq.org";
// A Berlin browser wherever the walk runs: the details page sends the browser's own time zone
// (survey_submission.time_zone, for the newsletter), checked against this at the submit.
test.use({ timezoneId: "Europe/Berlin" });
/** The newsletter switch under the email (Mark's board 2b). */
const SWITCH = "Keep learning after your report";

const WRITES = [
  "**/api/survey-partial",
  "**/api/survey-tracking",
  "**/api/analytics-event",
  "**/api/funnel-event",
  "**/api/survey-sheet-event",
];

async function quietWrites(page: Page): Promise<void> {
  for (const p of WRITES) {
    await page.route(p, (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "{}" })
    );
  }
}

/** The submission, answered as the server would; returns what it carried. */
async function catchSubmit(page: Page): Promise<() => Record<string, unknown> | null> {
  let body: Record<string, unknown> | null = null;
  await page.route("**/api/survey", async (route) => {
    body = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, reportToken: "stub", submissionId: 1 }),
    });
  });
  return () => body;
}

const next = (page: Page) => page.getByRole("button", { name: "Next", exact: true });
const progress = (page: Page) => page.locator('[role="progressbar"][aria-label="Survey progress"]');
const continueCard = (page: Page) =>
  page
    .getByRole("button", { name: /continue to next slide/i })
    .filter({ visible: true })
    .first();

/**
 * A sheet between questions, read past as a person would (it ignores taps for 400 ms): its id,
 * or null when none is open.
 */
async function pastSheet(page: Page): Promise<string | null> {
  const sheet = page.locator("[data-survey-sheet]").first();
  if (!(await sheet.isVisible().catch(() => false))) return null;
  const id = await sheet.getAttribute("data-survey-sheet");
  await page.waitForTimeout(450);
  const keepGoing = sheet.locator("[data-sheet-keep-going]");
  await ((await keepGoing.count()) ? keepGoing : sheet.getByRole("button", { name: /^next$/i }))
    .first()
    .click();
  return id ?? "?";
}

/** Presses the first option, opening its group first where the group starts closed. */
async function pressFirst(page: Page, role: "radio" | "checkbox"): Promise<void> {
  const option = page.locator(`[role="${role}"]`).first();
  const closed = await option.evaluate((el) => el.closest("[inert]")?.id ?? null);
  if (closed) await page.locator(`button[aria-controls="${closed}"]`).click();
  await option.click();
}

/**
 * Answers the screens in order and stops on `last`, unanswered, reading past every sheet: which
 * sheet opened after which screen.
 */
async function walk(
  page: Page,
  screens: readonly Screen[],
  last: string
): Promise<Array<[string, string]>> {
  const opened: Array<[string, string]> = [];
  let answered = "";
  for (const [i, q] of screens.entries()) {
    // A title's line break reads as a space (QuestionHeading).
    const name = q.question.replace(/\s+/g, " ");
    const heading = page.getByRole("heading", { name, exact: true });
    // A sheet after the last screen's question holds the move: read past it first.
    for (let tries = 0; !(await heading.isVisible().catch(() => false)); tries += 1) {
      const sheet = await pastSheet(page);
      if (sheet) opened.push([answered, sheet]);
      else await page.waitForTimeout(300);
      if (tries > 60) throw new Error(`screen ${i + 1} (${q.qId}) never appeared`);
    }
    if (q.qId === last) break;
    await answer(page, q);
    await next(page).click();
    answered = q.qId;
  }
  return opened;
}

/** A fresh run of the survey at `path`, past its guide and consent, every write answered here. */
async function openSurvey(page: Page, path: string): Promise<() => Record<string, unknown> | null> {
  await quietWrites(page);
  const submitted = await catchSubmit(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("loveiq-survey-consent", new Date().toISOString());
    window.sessionStorage.setItem("loveiq-survey-step", "6");
  });
  await instantScroll(page);
  await page.goto(path);
  // `next dev` only: its badge sits over the bottom-left corner and takes the taps there.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  return submitted;
}

async function answer(page: Page, q: Screen): Promise<void> {
  if (q.answerType === "scale") {
    await page.getByRole("button", { name: "4 of 7", exact: true }).click();
  } else if (q.answerType === "single") {
    await pressFirst(page, "radio");
  } else if (q.answerType === "multiple") {
    await pressFirst(page, "checkbox");
  } else if (q.answerType === "open") {
    const boxes = page.getByRole("textbox");
    for (let b = 0, n = await boxes.count(); b < n; b += 1) await boxes.nth(b).fill("e2e");
  }
}

test.describe("Survey 2.0", () => {
  test("opens on the short guide, and its consent asks for the 18+ and the answers apart", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await quietWrites(page);
    await instantScroll(page);
    await page.goto("/survey?order=survey2");
    await page.locator("html[data-hydrated]").waitFor({ state: "attached" });

    await expect(
      page.getByRole("heading", { name: "Three rules to increase your report quality:" })
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("1 / 3")).toBeVisible();
    await continueCard(page).click();
    await expect(
      page.getByRole("heading", { name: "Answer from the perspective of today" })
    ).toBeVisible();
    await continueCard(page).click();
    await expect(page.getByRole("heading", { name: "Your Privacy Matters" })).toBeVisible();
    await continueCard(page).click();

    await expect(page.getByRole("heading", { name: /before we begin/i })).toBeVisible({
      timeout: 10_000,
    });
    const [age, data] = [page.getByRole("checkbox").first(), page.getByRole("checkbox").nth(1)];
    await expect(age).toContainText("I’m 18 years of age or older.");
    await expect(data).toContainText("including about my sex life");
    await expect(page.getByText(/By continuing, you accept our/)).toBeVisible();
    const agree = page.getByRole("button", { name: /i agree/i });
    await expect(agree).toBeDisabled();
    await age.click();
    await data.locator("div").first().click();
    await agree.click();

    await expect(
      page.getByRole("heading", { name: SCREENS[0]!.question, exact: true })
    ).toBeVisible({ timeout: 15_000 });
  });

  test("asks its 61 screens in Mark's order, with the sheets, and submits the details page's answers", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    // `&price=1`: Choose your price runs, the only page the report map speaks of (8 Dec 2026).
    const submitted = await openSurvey(page, "/survey?order=survey2&sheets=all&price=1");

    expect(SCREENS.map((q) => q.qId)).toHaveLength(61);
    // Which sheet opened after which screen.
    const opened = await walk(page, SCREENS, "00010");
    // Mark's spots. The Trustpilot sheet opens only where the site's Trustpilot numbers are set.
    // Sheet 4 (halfway, after 14021) is out of the survey since 25 Nov 2026; the premium survey
    // upsell opens there now (Mark's card, 9 Dec 2026), passed with standard picked.
    expect(opened.filter(([, id]) => id !== "trustpilot")).toEqual([
      ["02004", "science"],
      ["03012", "expert"],
      ["14021", "upsell"],
      ["16005", "desire"],
      ["17002", "reportMap"],
    ]);
    for (const [after, id] of opened) if (id === "trustpilot") expect(after).toBe("03013");

    // The details page: the name, then the email with the newsletter switch under it, off. No
    // country or postal code since 19 Dec 2026: the Next that leaves the email submits.
    await expect(page.getByRole("heading", { name: DETAILS })).toBeVisible();
    await page.getByLabel("Name or nickname").fill(NAME);
    await next(page).click();
    await page.getByLabel("Email", { exact: true }).fill(EMAIL);
    const optIn = page.getByRole("switch", { name: SWITCH });
    await expect(optIn).toHaveAttribute("aria-checked", "false");
    await expect(page.getByPlaceholder(/search for a country/i)).toHaveCount(0);
    // Left off, Next opens the "Sure you want to miss out?" sheet once: Not now keeps the No.
    await next(page).click();
    const missOut = page.getByRole("dialog", { name: "Sure you want to miss out?" });
    await expect(missOut).toBeVisible();
    await page.waitForTimeout(450);
    await missOut.getByRole("button", { name: "Not now" }).click();
    await expect(missOut).toBeHidden();

    await expect.poll(() => submitted(), { timeout: 20_000 }).not.toBeNull();
    const body = submitted()!;
    const answers = body.answers as Record<string, unknown>;
    expect(body).toMatchObject({ email: EMAIL, firstName: NAME });
    expect(answers).toMatchObject({
      "00001": NAME,
      "00000": EMAIL,
      "17001": 4,
      "17002": 4,
    });
    expect(String(answers["16015"]).toLowerCase()).toMatch(/^no/);
    // Today's last page is in no version of the test of the last questions.
    expect(body).not.toHaveProperty("detailsArm");
    expect(answers["17003"]).toBeTruthy();
    // Its own two screens are never submitted; 16009 is not asked, nor the expert question any more.
    expect(answers).not.toHaveProperty("16016a");
    expect(answers).not.toHaveProperty("00010");
    expect(answers).not.toHaveProperty("16009");
    expect(answers).not.toHaveProperty("17004");
    // No country or postal code: the server takes the country from the network, and the browser
    // sends its time zone for the newsletter.
    expect(answers).not.toHaveProperty("15001");
    expect(answers).not.toHaveProperty("15002");
    expect(body.timeZone).toBe("Europe/Berlin");
  });
});

// Mark's test of the last questions (card "New Survey 2.0 iteration", boards of 17 Dec 2026).
test.describe("Survey 2.0's last questions, versions A and B", () => {
  const NEWSLETTER = "Would you like to receive free LoveIQ hints and insights?";
  const NEWSLETTER_HELP =
    "This includes insights on sexuality, intimacy, research papers, news and future advanced tests.";
  const NAME_QUESTION = surveyQuestions.find((q) => q.qId === "00001")!.question;

  /**
   * What a version's submission carries, and what it never asks: its version, which its answers
   * can't show (the server keeps it on survey_submission.details_arm), beside the time zone.
   */
  function expectVersionAnswers(
    body: Record<string, unknown>,
    optIn: RegExp,
    details: "a" | "b"
  ): void {
    expect(body).toMatchObject({
      email: EMAIL,
      firstName: NAME,
      timeZone: "Europe/Berlin",
      detailsArm: details,
    });
    const answers = body.answers as Record<string, unknown>;
    expect(answers).toMatchObject({ "00000": EMAIL, "00001": NAME });
    expect(String(answers["16015"])).toMatch(optIn);
    for (const unasked of ["15001", "15002", "00010", "00011"])
      expect(answers).not.toHaveProperty(unasked);
  }

  test("A asks the email, the newsletter question and then the name, each on its own", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const submitted = await openSurvey(page, "/survey?order=survey2&details=a");
    const screens = versionScreens("a");
    expect(screens.map((q) => q.qId).slice(-3)).toEqual(["00000", "16015", "00001"]);
    await walk(page, screens, "00000");

    // The email on its own, in Mark's words; the counter counts A's 63 screens.
    await expect(
      page.getByRole("heading", { name: "What’s your email? Feel free to use an anonymous one." })
    ).toBeVisible();
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 61 of 63/);
    await page.getByPlaceholder("e.g. nickname@example.com").fill(EMAIL);
    await next(page).click();

    // The newsletter question on its own, without the line on opens and clicks. A No opens the
    // miss-out sheet; Not now keeps it, and the name comes next, not the submit.
    await expect(page.getByRole("heading", { name: NEWSLETTER })).toBeVisible();
    await expect(page.getByText(NEWSLETTER_HELP, { exact: true })).toBeVisible();
    await expect(page.getByText(/opened and which links are clicked/)).toHaveCount(0);
    await page.getByRole("radio", { name: /^No, I am not interested/ }).click();
    await next(page).click();
    const missOut = page.getByRole("dialog", { name: "Sure you want to miss out?" });
    await expect(missOut).toBeVisible();
    await page.waitForTimeout(450);
    await missOut.getByRole("button", { name: "Not now" }).click();

    await expect(page.getByRole("heading", { name: NAME_QUESTION })).toBeVisible();
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 63 of 63/);
    expect(submitted()).toBeNull();
    await page.getByPlaceholder("e.g. Banana Bandit").fill(NAME);
    await next(page).click();

    await expect.poll(() => submitted(), { timeout: 20_000 }).not.toBeNull();
    expectVersionAnswers(submitted()!, /^No/, "a");
  });

  test("B asks the name and the email on one page, then the newsletter question", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    const submitted = await openSurvey(page, "/survey?order=survey2&details=b");
    const screens = versionScreens("b");
    expect(screens.map((q) => q.qId).slice(-2)).toEqual(["00011", "16015"]);
    await walk(page, screens, "00011");

    // Today's page with only the name and email rows and its own line; the counter counts 62.
    await expect(page.getByRole("heading", { name: DETAILS })).toBeVisible();
    await expect(
      page.getByText("We use these to send your personalised report to you.", { exact: true })
    ).toBeVisible();
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 61 of 62/);
    await page.getByLabel("Name or nickname").fill(NAME);
    await next(page).click();
    await page.getByLabel("Email", { exact: true }).fill(EMAIL);
    // No newsletter switch and no country: the email's Next leaves the page.
    await expect(page.getByRole("switch")).toHaveCount(0);
    await next(page).click();

    await expect(page.getByRole("heading", { name: NEWSLETTER })).toBeVisible();
    await expect(page.getByPlaceholder(/search for a country/i)).toHaveCount(0);
    await page.getByRole("radio", { name: /^Yes, I want to keep learning/ }).click();
    await next(page).click();

    await expect.poll(() => submitted(), { timeout: 20_000 }).not.toBeNull();
    expectVersionAnswers(submitted()!, /^Yes/, "b");
  });
});

/** Gets through today's details page: name, email, the newsletter left off, country, postal code. */
async function passDetailsPage(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: DETAILS })).toBeVisible();
  await page.getByLabel("Name or nickname").fill(NAME);
  await next(page).click();
  await page.getByLabel("Email", { exact: true }).fill(EMAIL);
  await next(page).click();
  const missOut = page.getByRole("dialog", { name: "Sure you want to miss out?" });
  await expect(missOut).toBeVisible();
  await page.waitForTimeout(450);
  await missOut.getByRole("button", { name: "Not now" }).click();
  await page.getByPlaceholder(/search for a country/i).fill("Germany");
  await page.getByRole("option", { name: "Germany" }).first().click();
  await page.getByLabel(/^Postal code in Germany/).fill("101");
  await next(page).click();
}

// Mark's six micro-rewards (card "Six micro-rewards in survey", boards P3-* of 16 Dec 2026).
test.describe("Survey 2.0's micro-rewards", () => {
  /** The order with micro-rewards: 01002, 03010 and 09013 come later. */
  const WITH = orderAskedQuestions(surveyQuestions, "survey2", null, "on").filter(
    (q) => !isHidden(q.qId)
  );
  const BARS = "How 2,960 people answered this";
  const RESPOND = "The other person starts things — I respond to them";

  function indexIn(screens: readonly Screen[], qId: string): number {
    const i = screens.findIndex((q) => q.qId === qId);
    if (i < 0) throw new Error(`${qId} is not asked`);
    return i;
  }
  const after = (qId: string) => WITH[indexIn(WITH, qId) + 1]!;
  const headingOf = (page: Page, q: Screen) =>
    page.getByRole("heading", { name: q.question.replace(/\s+/g, " "), exact: true });
  /** Echo A's card as it shows (its words are also read out, from a region out of sight). */
  const card = (page: Page, words: string) =>
    page.locator("p:not(.sr-only)").filter({ hasText: words });
  const announced = (page: Page, words: string) =>
    page.locator('p.sr-only[aria-live="polite"]').filter({ hasText: words });
  /** The fill that runs across Next while a statistic shows: no text, so its name stays "Next". */
  const fill = (page: Page) => next(page).locator(".origin-left");
  /** Each answer's share, as the answers show it, smallest first. */
  const shares = (page: Page) =>
    page
      .locator('[role="radio"]')
      .evaluateAll((els) =>
        els
          .map((el) => Number([...(el.textContent ?? "").matchAll(/(\d+)%/g)].pop()?.[1]))
          .sort((a, b) => a - b)
      );

  /**
   * A statistic shown and closed `via`, as PostHog is sent it, and as our own survey_sheet_event
   * keeps it where the page holds its CSRF cookie: WebKit refuses that Secure cookie on
   * http://localhost and sends nothing (production is https), as e2e/survey-sheets.spec.ts says.
   */
  async function expectKept(page: Page, sheet: string, qId: string, via: string): Promise<void> {
    const shown = expect.objectContaining({ sheet, question_id: qId });
    const closed = expect.objectContaining({ sheet, question_id: qId, via });
    await expect.poll(() => tapped(page, "survey_sheet_shown")).toEqual([shown]);
    await expect.poll(() => tapped(page, "survey_sheet_closed")).toEqual([closed]);
    const rows = await sheetRows(page);
    if (!(await page.evaluate(() => document.cookie.includes("csrf")))) {
      expect(rows).toEqual([]);
      return;
    }
    expect(rows).toEqual([
      expect.objectContaining({ sheet, question_id: qId, event: "shown" }),
      expect.objectContaining({ sheet, question_id: qId, event: "closed", via }),
    ]);
  }

  /**
   * A run resumed on `qId` with `answers` in, with micro-rewards or without. Seeded once per tab,
   * so a reload resumes the same run.
   */
  async function resumeOn(
    page: Page,
    qId: string,
    answers: Record<string, unknown>,
    rewards: "on" | "off" = "on"
  ): Promise<Screen> {
    const screens = rewards === "on" ? WITH : SCREENS;
    const index = indexIn(screens, qId);
    await quietWrites(page);
    await tapSheetRows(page);
    await tapEvents(page);
    await page.addInitScript(
      ({ currentIndex, seeded, rewardsArm }) => {
        window.localStorage.setItem("loveiq-survey-consent", new Date().toISOString());
        window.sessionStorage.setItem("loveiq-survey-step", "6");
        if (window.sessionStorage.getItem("e2e-seeded")) return;
        window.sessionStorage.setItem("e2e-seeded", "1");
        window.localStorage.setItem(
          "loveiq-survey-answers",
          JSON.stringify({
            answers: seeded,
            currentIndex,
            startedAt: new Date().toISOString(),
            prefilled: [],
            orderArm: "survey2",
            rewardsArm,
          })
        );
      },
      { currentIndex: index, seeded: answers, rewardsArm: rewards }
    );
    await instantScroll(page);
    await page.goto(`/survey?order=survey2&rewards=${rewards}&sheets=all`);
    const q = screens[index]!;
    await expect(headingOf(page, q)).toBeVisible({ timeout: 20_000 });
    // `next dev` only: its badge sits over the bottom-left corner and takes the taps there.
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    return q;
  }

  test("a scale answer turns its screen into the statistic for 4 seconds, then the next question comes", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const q = await resumeOn(page, "11003", { "11003": 6 });
    const words = "64% put their partner’s pleasure first too.";
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 2 of 61/);
    await expect(fill(page)).toHaveCount(0);

    const pressed = Date.now();
    await next(page).click();
    // The words for 5 to 7, on the same screen: its heading and count stay, the answers lock,
    // Next fills, and a screen reader hears them.
    await expect(card(page, words)).toBeVisible();
    await expect(announced(page, words)).toHaveCount(1);
    await expect(headingOf(page, q)).toBeVisible();
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 2 of 61/);
    await expect(page.getByRole("button", { name: "6 of 7", exact: true })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await expect(fill(page)).toHaveCount(1);

    await expect(headingOf(page, after("11003"))).toBeVisible({ timeout: 10_000 });
    expect(Date.now() - pressed).toBeGreaterThanOrEqual(3_900);
    await expect(card(page, words)).toHaveCount(0);
    // Kept as a sheet's opening and closing, closed by its 4 seconds.
    await expectKept(page, "microReward1", "11003", "timer");
  });

  for (const [qId, answer, words, asked] of [
    ["01002", 4, "17% feel somewhere in between, like you.", 25],
    ["09013", 2, "40% say this isn’t them either.", 49],
  ] as const) {
    test(`${qId}, asked as question ${asked}, picks its words by the answer (${answer} of 7)`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await resumeOn(page, qId, { [qId]: answer });
      await expect(progress(page)).toHaveAttribute(
        "aria-valuetext",
        new RegExp(`Question ${asked} of 61`)
      );
      await next(page).click();
      await expect(card(page, words)).toBeVisible();
    });
  }

  test("Next pressed again during a statistic moves on at once", async ({ page }) => {
    test.setTimeout(90_000);
    await resumeOn(page, "11001", { "11001": "Not sure / depends on the situation" });
    await next(page).click();
    await expect(page.getByRole("heading", { name: BARS, exact: true })).toBeVisible();
    // A press a reader means: the first 0.4 s after the statistic opens take a press for a
    // double tap's (OPEN_GUARD_MS).
    await page.waitForTimeout(500);
    await next(page).click();
    await expect(headingOf(page, after("11001"))).toBeVisible();
    // Closed by the tap: its 4 seconds would have said "timer".
    await expectKept(page, "microReward2", "11001", "keep_going");
  });

  test("a double click on Next keeps the statistic", async ({ page }) => {
    test.setTimeout(90_000);
    const q = await resumeOn(page, "11001", { "11001": "Not sure / depends on the situation" });
    await next(page).dblclick();
    await expect(page.getByRole("heading", { name: BARS, exact: true })).toBeVisible();
    await expect(headingOf(page, q)).toBeVisible();
  });

  for (const [qId, answer, asked, picked, expected] of [
    [
      "11001",
      "Being the one in charge — leading, directing, setting the pace",
      4,
      9,
      [7, 8, 9, 38, 38],
    ],
    ["02004", RESPOND, 12, 37, [6, 12, 37, 45]],
    ["03010", "A balance of familiar and new", 37, 31, [12, 18, 19, 21, 31]],
  ] as const) {
    test(`${qId}, asked as question ${asked}, shows each answer's share and no sheet after them`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await resumeOn(page, qId, { [qId]: answer });
      await expect(progress(page)).toHaveAttribute(
        "aria-valuetext",
        new RegExp(`Question ${asked} of 61`)
      );
      await next(page).click();
      await expect(page.getByRole("heading", { name: BARS, exact: true })).toBeVisible();
      expect(await shares(page)).toEqual(expected);
      // The picked answer is the darker one; every answer is locked while they show.
      await expect(page.locator('[role="radio"][aria-checked="true"]')).toContainText(`${picked}%`);
      for (const option of await page.locator('[role="radio"]').all())
        await expect(option).toHaveAttribute("aria-disabled", "true");
      // Without micro-rewards the Science sheet opens after 02004; this half shows its shares instead.
      await next(page).click();
      await expect(headingOf(page, after(qId))).toBeVisible({ timeout: 10_000 });
      await expect(page.locator("[data-survey-sheet]")).toHaveCount(0);
    });
  }

  test("Previous closes the statistic, and it shows once per run", async ({ page }) => {
    test.setTimeout(90_000);
    const first = WITH[0]!;
    const answered = first.answerType === "scale" ? 4 : first.options?.[0];
    const q = await resumeOn(page, "11003", { [first.qId]: answered, "11003": 2 });
    await next(page).click();
    const words = card(page, "Only 14% see it like you. You’re in rarer company.");
    await expect(words).toBeVisible();

    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(headingOf(page, first)).toBeVisible();
    await expect(words).toHaveCount(0);
    await next(page).click();
    await expect(headingOf(page, q)).toBeVisible();
    await next(page).click();
    await expect(headingOf(page, after("11003"))).toBeVisible();
    await expect(words).toHaveCount(0);
    await expectKept(page, "microReward1", "11003", "previous");
  });

  test("a reload resumes on the question without the statistic", async ({ page }) => {
    test.setTimeout(90_000);
    const q = await resumeOn(page, "01002", { "01002": 6 });
    await next(page).click();
    const words = card(page, "40% feel satisfied right now too.");
    await expect(words).toBeVisible();

    await page.reload();
    await expect(headingOf(page, q)).toBeVisible({ timeout: 20_000 });
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 25 of 61/);
    await expect(words).toHaveCount(0);
    await next(page).click();
    await expect(headingOf(page, after("01002"))).toBeVisible();
    await expect(words).toHaveCount(0);
  });

  test("the half without them sees Survey 2.0 as it is: no statistic, the Science sheet after 02004", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await resumeOn(page, "02004", { "02004": RESPOND }, "off");
    await expect(progress(page)).toHaveAttribute("aria-valuetext", /Question 13 of 61/);
    await next(page).click();
    await expect(page.locator('[data-survey-sheet="science"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: BARS })).toHaveCount(0);
  });

  test("a run with micro-rewards asks its 61 screens in their order and submits", async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const submitted = await openSurvey(page, "/survey?order=survey2&rewards=on&sheets=all&price=1");
    expect(WITH.map((q) => q.qId)).toHaveLength(61);
    const opened = await walk(page, WITH, "00010");
    // No Science sheet in this half; the others open after their own questions.
    expect(opened.filter(([, id]) => id !== "trustpilot")).toEqual([
      ["03012", "expert"],
      ["14021", "upsell"],
      ["16005", "desire"],
      ["17002", "reportMap"],
    ]);
    await passDetailsPage(page);

    await expect.poll(() => submitted(), { timeout: 20_000 }).not.toBeNull();
    const answers = submitted()!.answers as Record<string, unknown>;
    for (const qId of ["11003", "11001", "02004", "01002", "03010", "09013"])
      expect(answers).toHaveProperty(qId);
  });
});
