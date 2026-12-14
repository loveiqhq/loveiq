import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

import { surveyQuestions } from "../data/survey-data";
import { isHidden } from "../features/survey/questionFlags";
import { orderAskedQuestions } from "../features/survey/ui/questionOrder";
import { SCIENCE_SHARES } from "../features/survey/surveySheetsCopy";
import { pinSurveySession } from "./surveyArm";
import type { GateRevealArm } from "../shared/experiments/gateRevealArm";

/**
 * The sheets between questions (Mark's "Survey & Report Components", 11 Nov 2026) in a real
 * browser, through the `?sheets=all` preview, and `&price=1` for the report map, which opens only
 * while Choose your price runs (the production build allows both only where the test server sets
 * SURVEY_SHEETS_PREVIEW=1, see playwright.config.ts): each opens at its
 * question with the board's words and shape, Keep going carries on, it opens once per run,
 * its motion is finished within a second and is absent under reduced motion, and axe finds
 * nothing on it.
 *
 * The C13 test order (`variant`), where Mark's question numbers come from. Nothing is
 * written: every survey write is answered locally.
 *
 * SHEETS_SHOTS_DIR=<dir> also saves each sheet at rest, for the side-by-side with the boards.
 */

const ARM = "variant" as const;
const ASKED = orderAskedQuestions(surveyQuestions, ARM).filter((q) => !isHidden(q.qId));
type Question = (typeof ASKED)[number];

function indexOf(qId: string): number {
  const i = ASKED.findIndex((q) => q.qId === qId);
  if (i < 0) throw new Error(`${qId} is not asked in the ${ARM} order`);
  return i;
}

/** An answer each question type takes, so Next moves on. */
function answerFor(q: Question): unknown {
  if (q.answerType === "scale") return 4;
  if (q.answerType === "multiple") return [q.options?.[0] ?? "e2e"];
  if (q.answerType === "single") return q.options?.[0] ?? "e2e";
  return q.inputType === "email" ? "e2e-sheets@loveiq.org" : "e2e";
}

const RESPOND = "The other person starts things — I respond to them";

/**
 * A run resumed on the question at `index`, answered (with `answer` if given), in one half of
 * Mark's 50/50 of the new EUR 1.99 page (`gate`, the new page's unless named): the half decides
 * how the halfway sheet tells the offer (Mark, 16 Nov). `choosesPrice` previews Choose your
 * price (`?price=1`), the only page the report map speaks of (Mark's redraw, 8 Dec 2026).
 */
async function onQuestion(
  page: Page,
  index: number,
  answer?: unknown,
  gate: GateRevealArm = "reveal",
  choosesPrice = false
): Promise<void> {
  for (const p of [
    "**/api/survey-partial",
    "**/api/survey-tracking",
    "**/api/analytics-event",
    "**/api/funnel-event",
  ]) {
    await page.route(p, (r) =>
      r.fulfill({ status: 200, contentType: "application/json", body: "{}" })
    );
  }
  await pinSurveySession(page, ARM, gate);
  const q = ASKED[index]!;
  await page.addInitScript(
    ({ index: at, qId, value, arm }) => {
      const state = {
        answers: { [qId]: value },
        currentIndex: at,
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: arm,
      };
      window.localStorage.setItem("loveiq-survey-answers", JSON.stringify(state));
      window.localStorage.setItem("loveiq-survey-consent", new Date().toISOString());
      window.sessionStorage.setItem("loveiq-survey-step", "6");
    },
    { index, qId: q.qId, value: answer ?? answerFor(q), arm: ARM }
  );
  // Sheet 4 (halfway) is out of the survey since 25 Nov 2026; named, the preview still shows it.
  await page.goto(`/survey?sheets=all,halfway${choosesPrice ? "&price=1" : ""}`);
  await expect(page.getByRole("heading", { name: q.question, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  // `next dev` only: its badge sits over the bottom-left corner and takes the taps there.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
}

const next = (page: Page) => page.getByRole("button", { name: "Next", exact: true });
const keepGoing = (page: Page) => page.getByRole("button", { name: "Keep going", exact: true });
const sheetRoot = (page: Page, id: string) => page.locator(`[data-survey-sheet="${id}"]`);
/** A sheet ignores taps for its first 400 ms (OPEN_GUARD_MS). */
const settle = (page: Page) => page.waitForTimeout(450);

/** Every animation inside the sheet: none endless, each done within `budget` ms. */
async function sheetAnimations(page: Page, id: string) {
  return page.evaluate((sheetId) => {
    const root = document.querySelector(`[data-survey-sheet="${sheetId}"]`);
    return document
      .getAnimations()
      .filter((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        return !!(root && target instanceof Element && root.contains(target));
      })
      .map((a) => {
        const t = a.effect?.getComputedTiming();
        return {
          name: (a as CSSAnimation).animationName ?? "",
          end: Number(t?.endTime ?? 0),
          iterations: Number(t?.iterations ?? 1),
        };
      });
  }, id);
}

/** Each element's CSS animation-delay in ms, in document order (0 under reduced motion). */
async function animationDelays(elements: Locator) {
  return elements.evaluateAll((els) =>
    els.map((el) => Number.parseFloat(getComputedStyle(el).animationDelay) * 1000)
  );
}

/** Each element's CSS animation delay and duration in ms, in document order. */
async function animationTimes(elements: Locator) {
  return elements.evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      return {
        delay: Number.parseFloat(style.animationDelay) * 1000,
        duration: Number.parseFloat(style.animationDuration) * 1000,
      };
    })
  );
}

/**
 * Every finite animation in the sheet run to its end: axe then measures what the reader ends up
 * seeing, never a text still fading in (the #725 lesson on the EUR 1.99 page).
 */
async function animationsDone(root: Locator) {
  await root.evaluate((el) =>
    Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished)
    )
  );
}

/**
 * CI's Chromium on Linux spaces letters unlike a phone or a laptop does: each on a whole pixel,
 * and as wide at every weight as at 400 (CI, 11 Dec 2026). Firefox and WebKit there don't.
 */
function linuxChromium(browserName: string) {
  return browserName === "chromium" && process.platform === "linux";
}

/**
 * The chapter names the report map's card cuts short with its "…". Only "3 Highest Scoring
 * Archetypes" should be, as it was before Hana's design: its price tag takes the room.
 */
async function cutChapterNames(card: Locator) {
  const cut = await card
    .locator("[data-map-row] > span.truncate")
    .evaluateAll((spans) =>
      spans.filter((s) => s.scrollWidth > s.clientWidth).map((s) => s.textContent ?? "")
    );
  return cut.filter((name) => !name.startsWith("3 Highest Scoring"));
}

async function saveShot(page: Page, name: string) {
  const dir = process.env.SHEETS_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  // Every sheet has settled by 2.7s since Mark's third review (15 Nov): Trustpilot's quote last.
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(dir, `${name}-${test.info().project.name}.png`) });
}

test.describe("Survey: the sheets between questions", () => {
  test("science: Mark's message, the share counting up, then on to the next question", async ({
    page,
  }) => {
    const at = indexOf("02004");
    await onQuestion(page, at, RESPOND);
    await next(page).click();
    const dialog = page.getByRole("dialog", {
      name: "More people love to respond",
    });
    await expect(dialog).toBeVisible();
    // The 12% counts up too since Mark's second review (13 Nov): its digits are checked below.
    await expect(dialog).toContainText(
      "say their best sex starts when the other person makes the first move. Only"
    );
    await expect(dialog).toContainText("say it’s when they start.");
    // The motion budget: nothing endless, the CSS done by 1s, the sheet's own rise included (the
    // numbers count up in script, over 1.2s from 400ms: Mark's "more slowly", 12 Nov; the 12%
    // follows once the 36% is halfway: his second review, 13 Nov).
    for (const a of await sheetAnimations(page, "science")) {
      expect(a.iterations, a.name).not.toBe(Infinity);
      expect(a.end, a.name).toBeLessThanOrEqual(1000);
    }
    // Every sheet rises over 1s, so the reader sees it arrive (his third review, 15 Nov).
    const panel = sheetRoot(page, "science").getByRole("dialog");
    await expect(panel).toHaveCSS("animation-duration", "1s");
    // Flush with the bottom edge once it has risen, at most 480px wide from 640px (Fatih, 10 Nov).
    await panel.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
    });
    const viewport = page.viewportSize()!;
    const box = (await panel.boundingBox())!;
    expect(Math.abs(box.y + box.height - viewport.height)).toBeLessThanOrEqual(1);
    if (viewport.width >= 640) expect(box.width).toBeLessThanOrEqual(480);
    await expect(dialog.locator("[data-count-up]")).toHaveText([
      `${SCIENCE_SHARES.respond}%`,
      `${SCIENCE_SHARES.start}%`,
    ]);
    await saveShot(page, "1-science");

    await keepGoing(page).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
  });

  test("science: opens once per run; back on its question, Next just moves on", async ({
    page,
  }) => {
    const at = indexOf("02004");
    await onQuestion(page, at, RESPOND);
    await next(page).click();
    await settle(page);
    await keepGoing(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Previous" }).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at]!.question, exact: true })
    ).toBeVisible();
    await next(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
    await expect(sheetRoot(page, "science")).toHaveCount(0);
  });

  test("trustpilot: the TrustScore, the stars arriving in turn, one real review", async ({
    page,
  }) => {
    const at = indexOf("03008");
    await onQuestion(page, at);
    await next(page).click();
    const root = sheetRoot(page, "trustpilot");
    // Shown only where the site's Trustpilot switch and numbers are set.
    if ((await root.count()) === 0) {
      await expect(
        page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
      ).toBeVisible();
      return;
    }
    await expect(root.getByRole("dialog")).toBeVisible();
    await expect(root).toContainText("TrustScore");
    await expect(root).toContainText("Very interesting report, and personalised");
    // "Excellent", then the five stars one after another (Mark's review, 12 Nov).
    const starDelays = await animationDelays(root.locator("[data-tp-star]"));
    expect(starDelays).toHaveLength(5);
    for (let i = 1; i < starDelays.length; i++) {
      expect(starDelays[i]! - starDelays[i - 1]!).toBeGreaterThanOrEqual(100);
    }
    // The quote once every star has landed, fading in slower (Mark's third review, 15 Nov).
    const stars = await animationTimes(root.locator("[data-tp-star]"));
    const landed = Math.max(...stars.map((s) => s.delay + s.duration));
    const [quote] = await animationTimes(root.locator("[data-tp-quote]"));
    expect(quote!.delay).toBeGreaterThanOrEqual(landed);
    expect(quote!.duration).toBeGreaterThanOrEqual(700);
    await saveShot(page, "2-trustpilot");
    await settle(page);
    await keepGoing(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
  });

  test("expert: rises over 01005 as it arrives, and leaves the reader there", async ({ page }) => {
    const target = indexOf("01005");
    await onQuestion(page, target - 1);
    await next(page).click();
    const dialog = page.getByRole("dialog", { name: "Dr. Dijana Galijašević" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("all the dots connected");
    await saveShot(page, "3-expert");
    await settle(page);
    await keepGoing(page).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: ASKED[target]!.question, exact: true })
    ).toBeVisible();
  });

  test("halfway: the steps arrive one after another; minutes as the strip counts them", async ({
    page,
  }) => {
    const at = indexOf("11003");
    await onQuestion(page, at);
    await next(page).click();
    const root = sheetRoot(page, "halfway");
    await expect(root.getByRole("dialog")).toBeVisible();
    await expect(root).toContainText("Your Core Archetype is taking shape.");
    await expect(root.getByRole("img", { name: "First half done" })).toHaveCount(0);
    // One after another, at least 250ms apart (Mark's review, 12 Nov), at 1.5x since his second
    // review (13 Nov: "everything a bit slower"), so all settled by 2.3s.
    const stepDelays = await animationDelays(root.locator("[data-halfway-step]"));
    expect(stepDelays).toHaveLength(3);
    expect(stepDelays[1]! - stepDelays[0]!).toBeGreaterThanOrEqual(400);
    expect(stepDelays[2]! - stepDelays[1]!).toBeGreaterThanOrEqual(400);
    for (const a of await sheetAnimations(page, "halfway")) {
      expect(a.end, a.name).toBeLessThanOrEqual(2300);
    }
    await expect(root).toContainText("Your highest scored sexual personality and its motivation.");
    await expect(root).toContainText(/Only ~\d+ more minutes\./);
    await saveShot(page, "4-halfway");
    await settle(page);
    await keepGoing(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
  });

  test("State of Desire: the box starts unticked and ticks on a tap", async ({ page }) => {
    const at = indexOf("16005");
    await onQuestion(page, at);
    await next(page).click();
    const root = sheetRoot(page, "desire");
    await expect(root.getByRole("dialog")).toBeVisible();
    const box = root.getByRole("checkbox");
    await expect(box).not.toBeChecked();
    await expect(root.locator("label")).toContainText("Email me a 5€ off code.");
    // From 640px the line fits: no break before "5€ off" (Mark's review, 12 Nov).
    if (page.viewportSize()!.width >= 640) {
      const text = (await root.locator("label > span").last().boundingBox())!;
      expect(text.height).toBeLessThan(30);
    }
    await saveShot(page, "5-desire");
    await settle(page);
    await root.locator("label").click();
    await expect(box).toBeChecked();
    await keepGoing(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
  });

  test("report map: three questions left, the report's own 17 chapters", async ({
    page,
    browserName,
  }) => {
    const at = ASKED.length - 4;
    await onQuestion(page, at, undefined, "reveal", true);
    await next(page).click();
    const root = sheetRoot(page, "reportMap");
    await expect(root.getByRole("dialog")).toBeVisible();
    await expect(root).toContainText("3 questions left");
    await expect(root).toContainText("6 Parts,");
    await expect(root).toContainText("17 Chapters");
    // On a desktop one column, Hana's 214px at zoom 1, drawn as large as the window's height lets
    // it, 0.46 to 1.2 (Mark, 12 Nov and the sync of 10 Dec); her 169px on a phone.
    const card = root.locator("[data-report-map] > div");
    const map = (await card.boundingBox())!;
    if (page.viewportSize()!.width >= 640) {
      expect(map.width).toBeGreaterThanOrEqual(214 * 0.46 - 1);
      expect(map.width).toBeLessThanOrEqual(214 * 1.2 + 1);
    } else {
      expect(map.width).toBeGreaterThan(167.5);
      expect(map.width).toBeLessThanOrEqual(169);
    }
    expect(await cutChapterNames(card)).toEqual([]);
    // Hana sets the featured chapters medium (500), between the full report's regular and the
    // Light Report's semibold. The card's font must draw that weight, not fall back to 400. Only
    // its first family is loaded: document.fonts.load() fails when any face it matches fails, and
    // the list ends in local(Arial) faces that Linux, which has no Arial, can't load (CI, 11 Dec).
    const [regular, medium] = await card.evaluate(async (el) => {
      const family = getComputedStyle(el).fontFamily;
      await document.fonts.load(`500 100px ${family.split(",")[0]}`);
      return [400, 500].map((weight) => {
        const probe = document.createElement("span");
        probe.style.cssText = `position:absolute;white-space:nowrap;font:${weight} 100px ${family}`;
        probe.textContent = "Typical Beliefs";
        document.body.append(probe);
        const width = probe.getBoundingClientRect().width;
        probe.remove();
        return width;
      });
    });
    // Linux's Chromium draws the 500 heavier too, but as wide as the 400 (CI, 11 Dec).
    if (!linuxChromium(browserName)) expect(medium! - regular!).toBeGreaterThan(3);
    // Slower again since Mark's third review (15 Nov: "Slow down all the animations"): the
    // screen fades in over 0.45s, and the six parts arrive over 100ms apart, each over 0.5s.
    await expect(root.getByRole("dialog")).toHaveCSS("animation-duration", "0.45s");
    const parts = await animationTimes(root.locator("[data-report-map] .sheet-in"));
    expect(parts).toHaveLength(6);
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i]!.delay - parts[i - 1]!.delay).toBeGreaterThanOrEqual(100);
    }
    for (const part of parts) expect(part.duration).toBeGreaterThanOrEqual(500);
    await saveShot(page, "6-report-map");
    await settle(page);
    // Previous: back to the question on screen.
    await root.getByRole("button", { name: "Previous" }).click();
    await expect(root.getByRole("dialog")).toBeHidden();
    await expect(
      page.getByRole("heading", { name: ASKED[at]!.question, exact: true })
    ).toBeVisible();
  });

  // Mark's write-up of his 50/50 (16 Nov): the half that meets today's EUR 1.99 page, which shows
  // no archetype, gets his version of the halfway sheet, with the Core Archetype in the EUR 1.99
  // instead of free.
  test("halfway, today's page's half: one locked step sells the Core Archetype for €1.99", async ({
    page,
  }) => {
    const at = indexOf("11003");
    await onQuestion(page, at, undefined, "control");
    await next(page).click();
    const root = sheetRoot(page, "halfway");
    await expect(root.getByRole("dialog")).toBeVisible();
    await expect(root).toContainText("Your Core Archetype is taking shape.");
    await expect(root).toContainText("Unlock your Core Archetype for €1.99");
    await expect(root).toContainText("with a 14-day money-back guarantee");
    await expect(root.getByRole("img", { name: "Step 2, locked" })).toBeVisible();
    await expect(root.locator("[data-halfway-step]")).toHaveCount(2);
    await expect(root.getByText("Free", { exact: true })).toHaveCount(0);
    await expect(root).not.toContainText("Light Report");
    await saveShot(page, "4-halfway-today");
    await settle(page);
    await animationsDone(root);
    const results = await new AxeBuilder({ page })
      .include('[data-survey-sheet="halfway"]')
      .analyze();
    expect(results.violations).toEqual([]);
    await keepGoing(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
  });

  // On a 320px phone with the cookie banner still up (its height in --liq-consent-h): the map
  // never scrolls sideways, and its Previous and Next sit above the banner. Under 375px the map
  // keeps 156px, and its chapter names are as whole as at 169px.
  test("report map: fits a 320px phone and clears the cookie banner", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await onQuestion(page, ASKED.length - 4, undefined, "control", true);
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--liq-consent-h", "200px")
    );
    await next(page).click();
    const root = sheetRoot(page, "reportMap");
    await expect(root.getByRole("dialog")).toBeVisible();
    const body = await root
      .locator(".overflow-y-auto")
      .evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(body.scroll).toBeLessThanOrEqual(body.client);
    const card = root.locator("[data-report-map] > div");
    const map = (await card.boundingBox())!;
    expect(map.width).toBeGreaterThan(155);
    expect(map.width).toBeLessThanOrEqual(156.5);
    expect(await cutChapterNames(card)).toEqual([]);
    const nextBox = (await root.getByRole("button", { name: "Next", exact: true }).boundingBox())!;
    expect(nextBox.y + nextBox.height).toBeLessThanOrEqual(568 - 200);
  });

  // Mark, 9 Dec 2026, on a desktop: "It is scrollable and then the shadow cuts off on the left of
  // the element." At the sync on 10 Dec he asked for the map in one column, as it was, not
  // scrollable, with the shadow as it is. From 640px the card keeps the board's one column and
  // takes the height under the heading (0.46 to 1.2): a laptop's window does not scroll, and the
  // shadow has room.
  test("report map on a desktop: one column, no scroll, the shadow whole", async ({
    page,
    browserName,
  }) => {
    test.skip(page.viewportSize()!.width < 640, "a phone keeps the board's one column at its size");
    await page.setViewportSize({ width: 1366, height: 650 });
    await onQuestion(page, ASKED.length - 4, undefined, "control", true);
    await next(page).click();
    const root = sheetRoot(page, "reportMap");
    await expect(root.getByRole("dialog")).toBeVisible();
    // The card's own font is first asked for when the sheet draws it, and the map is fitted again
    // once it has loaded (on Linux it can re-wrap a part label). Measure the screen after that.
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const region = root.locator('[role="region"]');
    const card = root.locator("[data-report-map] > div");
    const fits = async () => {
      const box = await region.evaluate((el) => ({
        scroll: el.scrollHeight,
        client: el.clientHeight,
      }));
      expect(box.scroll).toBeLessThanOrEqual(box.client);
      const r = (await region.boundingBox())!;
      const c = (await card.boundingBox())!;
      const zoom = c.width / 214;
      expect(zoom).toBeGreaterThanOrEqual(0.45);
      expect(zoom).toBeLessThanOrEqual(1.21);
      // The shadow: its 44px blur beside the card, 10px down and 44px under it, at the zoom.
      expect(c.x - r.x).toBeGreaterThanOrEqual(44 * zoom);
      expect(r.y + r.height - (c.y + c.height)).toBeGreaterThanOrEqual(54 * zoom);
      // Every chapter name the phone shows whole is whole here too, however small. On Linux's
      // Chromium the longest of them may end in "…" (CI, 11 Dec: cut there at 1.2 only).
      const cut = await cutChapterNames(card);
      expect(
        linuxChromium(browserName)
          ? cut.filter((name) => name !== "Curiosity & Relationship Form")
          : cut
      ).toEqual([]);
      return zoom;
    };
    const small = await fits();
    // One column: part 5 starts under part 4, at its left.
    const parts = card.locator(":scope > .sheet-in");
    const fourth = (await parts.nth(3).boundingBox())!;
    const fifth = (await parts.nth(4).boundingBox())!;
    expect(Math.abs(fifth.x - fourth.x)).toBeLessThan(1);
    expect(fifth.y).toBeGreaterThanOrEqual(fourth.y + fourth.height - 1);
    // A 13-inch laptop's window draws it larger, and still nothing scrolls.
    await page.setViewportSize({ width: 1440, height: 790 });
    await expect
      .poll(async () => (await card.boundingBox())!.width)
      .toBeGreaterThan(214 * small + 10);
    await fits();
    // A big window: Mark's 12 Nov size, 1.2.
    await page.setViewportSize({ width: 1440, height: 1300 });
    await expect.poll(async () => (await card.boundingBox())!.width).toBeGreaterThan(214 * 1.19);
    await fits();
    // Mark at the sync, 10 Dec: "Why is it scrollable again?" At 1280x600 the smallest map is a
    // pixel taller than the screen, and where the map is fitted no scroll bar is drawn. A window
    // 500px tall or less scrolls the map at 1.2 and keeps its bar. Playwright's Firefox hides
    // every scroll bar itself (scrollbar-width "none" on any element), so it can't tell them apart.
    if (browserName === "firefox") return;
    const bar = () =>
      region.evaluate((el) => getComputedStyle(el).getPropertyValue("scrollbar-width"));
    await page.setViewportSize({ width: 1280, height: 600 });
    await expect.poll(bar).toBe("none");
    await page.setViewportSize({ width: 1280, height: 480 });
    await expect.poll(bar).toBe("auto");
  });

  // Mark's "How to read your report" (#all-loveiq, 8 Dec 2026): "replace the current one that
  // shows a price". The Light Report's chapters carry a price tag, and the legend says the reader
  // chooses the price.
  test("report map: no amount, a price tag on the Light Report's four chapters", async ({
    page,
  }) => {
    const at = ASKED.length - 4;
    await onQuestion(page, at, undefined, "control", true);
    await next(page).click();
    const root = sheetRoot(page, "reportMap");
    await expect(root.getByRole("dialog")).toBeVisible();
    await expect(root.getByRole("img", { name: "Choose your price" })).toHaveCount(4);
    // Hana's badges (11 Dec 2026): the featured chapters' filled one, the full report's lock.
    await expect(root.getByRole("img", { name: "Partly opens with your price" })).toHaveCount(4);
    await expect(root.getByRole("img", { name: "Locked", exact: true })).toHaveCount(11);
    await expect(root.locator('[data-map-row-id="core_archetype"]')).toHaveAttribute(
      "data-map-row",
      "priced"
    );
    await expect(root.locator('[data-map-row="free"]')).toHaveCount(0);
    await expect(root.getByText("Free", { exact: true })).toHaveCount(0);
    await expect(root).not.toContainText("€");
    await expect(root.getByText("You choose the price", { exact: true })).toBeVisible();
    await expect(root).toContainText(
      "Unlock your Light Report for what feels fair to you, even for free. It also opens part of each featured chapter."
    );
    await expect(root).toContainText("The full report unlocks all chapters.");
    await saveShot(page, "6-report-map-choose");
    await settle(page);
    await animationsDone(root);
    // The map and its legend: the footer below them is every question's own (progress strip,
    // Next), out of this sheet's hands.
    const results = await new AxeBuilder({ page })
      .include('[data-survey-sheet="reportMap"] [data-lenis-prevent]')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test("report map: stays closed while nobody chooses their price", async ({ page }) => {
    const at = ASKED.length - 4;
    await onQuestion(page, at);
    await next(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
    await expect(sheetRoot(page, "reportMap").getByRole("dialog")).toHaveCount(0);
  });

  test("under reduced motion nothing moves, the numbers stand, and axe finds nothing", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await onQuestion(page, indexOf("02004"), RESPOND);
    await next(page).click();
    const dialog = sheetRoot(page, "science").getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(await sheetAnimations(page, "science")).toEqual([]);
    await expect(dialog.locator("[data-count-up]")).toHaveText([
      `${SCIENCE_SHARES.respond}%`,
      `${SCIENCE_SHARES.start}%`,
    ]);
    const results = await new AxeBuilder({ page })
      .include('[data-survey-sheet="science"]')
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
