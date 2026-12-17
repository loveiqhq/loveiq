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
    "**/api/survey-sheet-event",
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

/**
 * The rows sent to our own survey_sheet_event (app/api/survey-sheet-event), read where the page
 * sends them: its beacon, which every engine routes alike.
 */
async function tapSheetRows(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __sheetRows: Record<string, unknown>[] };
    w.__sheetRows = [];
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      if (String(url).includes("/api/survey-sheet-event"))
        w.__sheetRows.push(JSON.parse(String(data)));
      return send(url, data);
    };
  });
}
const sheetRows = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __sheetRows: Record<string, unknown>[] }).__sheetRows
  );

type Tapped = { name: string; props: Record<string, unknown> };

/**
 * Events read where PostHog is sent them (`window.__loveiqEventTap`, the persona walks' hook), as
 * e2e/report-gate-back.spec.ts reads them.
 */
async function tapEvents(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __tapped: Tapped[];
      __loveiqEventTap: (name: string, props: Record<string, unknown>) => void;
    };
    w.__tapped = [];
    w.__loveiqEventTap = (name, props) => w.__tapped.push({ name, props });
  });
}
const tapped = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      (window as unknown as { __tapped: Tapped[] }).__tapped
        .filter((e) => e.name === n)
        .map((e) => e.props),
    name
  );

/** Where the question's top row and footer sit: its two pills, Previous, Next and the count. */
async function chromeBoxes(scope: Page | Locator, count: string) {
  const parts = {
    autoAdvance: scope.getByRole("button", { name: "Auto-advance", exact: true }),
    pause: scope.getByRole("button", { name: "Pause", exact: true }),
    previous: scope.getByRole("button", { name: "Previous" }),
    next: scope.getByRole("button", { name: "Next", exact: true }),
    count: scope.getByText(count, { exact: true }),
  };
  const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {};
  for (const [name, part] of Object.entries(parts)) boxes[name] = (await part.boundingBox())!;
  return boxes;
}

/** Within `tolerance` px of the expected length. */
function near(actual: number, expected: number, tolerance = 0.5) {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);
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

  // Mark's card "Upsell Survey Instruments" (9 Dec 2026), his board "Halfway · Premium upsell ·
  // free first · A" (390 x 892): sheet 7 after question 31, a full screen with the question's own
  // top row and footer. Nothing is sold: Next carries on either way and says which was picked.
  test("upsell: Mark's board at 390px, in the question's own top row and footer", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 892 });
    const at = indexOf("11001");
    expect(at + 1).toBe(31);
    await onQuestion(page, at);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await animationsDone(page.locator("body"));
    const count = `${at + 1}/${ASKED.length}`;
    const question = await chromeBoxes(page, count);
    await next(page).click();
    const root = sheetRoot(page, "upsell");
    const dialog = root.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await animationsDone(root);

    // A phone keeps the pills, Previous, Next and the count where question 31 had them.
    const screen = await chromeBoxes(root, count);
    for (const [name, box] of Object.entries(question)) {
      for (const side of ["x", "y", "width", "height"] as const) {
        near(screen[name]![side], box[side], 0.5);
      }
    }

    // The board: the body 20px in under a 56px top row, then 12, 16, 8 and 18px between blocks.
    const box = async (l: Locator) => (await l.boundingBox())!;
    const panel = await box(dialog);
    near(panel.width, 390);
    const heading = await box(dialog.getByRole("heading", { level: 1 }));
    near(heading.y - panel.y, 76);
    near(heading.x - panel.x, 20);
    near(heading.width, 350);
    const helper = await box(root.locator("[data-upsell-helper]"));
    near(helper.y - (heading.y + heading.height), 12);
    near(helper.height, 22);
    const group = await box(root.getByRole("radiogroup", { name: "Choose your survey" }));
    near(group.y - (helper.y + helper.height), 16);
    const premiumCard = root.locator('[data-upsell-option="premium"]');
    const standardCard = root.locator('[data-upsell-option="standard"]');
    const premium = await box(premiumCard);
    const standard = await box(standardCard);
    near(premium.width, 350);
    near(standard.y - (premium.y + premium.height), 8);
    const figure = root.locator("figure");
    const quote = await box(figure);
    near(quote.y - (standard.y + standard.height), 18);
    near(quote.width, 350);

    // Its type and colours, the board's own.
    const title = dialog.getByRole("heading", { level: 1 });
    await expect(title).toHaveCSS("font-size", "24px");
    await expect(title).toHaveCSS("font-weight", "500");
    // 1.2 x 24px: WebKit gives it back as 28.800001px.
    near(
      Number.parseFloat(await title.evaluate((el) => getComputedStyle(el).lineHeight)),
      28.8,
      0.01
    );
    await expect(title).toHaveCSS("color", "rgb(22, 16, 33)");
    expect(await title.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Lora/);
    await expect(title.locator("span")).toHaveCSS("font-weight", "600");
    await expect(root.locator("[data-upsell-helper]")).toHaveCSS("color", "rgb(167, 139, 250)");
    await expect(root.locator("[data-upsell-helper]")).toHaveCSS("font-size", "15px");
    // Standard picked: orange on peach; premium white with a grey edge.
    await expect(standardCard).toHaveCSS("border-top-color", "rgb(232, 84, 42)");
    await expect(standardCard).toHaveCSS("background-color", "rgb(255, 244, 239)");
    await expect(premiumCard).toHaveCSS("border-top-color", "rgb(230, 227, 235)");
    await expect(premiumCard).toHaveCSS("background-color", "rgb(255, 255, 255)");
    for (const card of [premiumCard, standardCard]) {
      await expect(card).toHaveCSS("border-top-left-radius", "14px");
      await expect(card).toHaveCSS("padding-top", "14px");
      const ring = await box(card.locator("span[aria-hidden]").first());
      near(ring.width, 20);
      near(ring.height, 20);
    }
    const dot = await box(standardCard.locator("span[aria-hidden] > span"));
    near(dot.width, 10);
    const price = premiumCard.getByText("€1.99", { exact: true });
    const free = standardCard.getByText("Free", { exact: true });
    await expect(price).toHaveCSS("background-color", "rgb(244, 239, 253)");
    await expect(price).toHaveCSS("color", "rgb(107, 91, 149)");
    await expect(free).toHaveCSS("background-color", "rgb(227, 243, 234)");
    await expect(free).toHaveCSS("color", "rgb(46, 125, 91)");
    near((await box(price)).height, 21);
    await expect(premiumCard.locator("svg")).toHaveCount(3);
    await expect(figure).toHaveCSS("background-color", "rgb(250, 248, 253)");
    await expect(figure).toHaveCSS("border-top-color", "rgb(236, 232, 243)");
    await expect(figure).toHaveCSS("padding-left", "16px");
    await expect(figure.locator("blockquote")).toHaveCSS("line-height", "23px");
    const portrait = await box(figure.locator("img"));
    near(portrait.width, 32);
    near(portrait.height, 32);
    await expect(root.getByRole("radio", { name: "Continue with standard Free" })).toBeChecked();
    await saveShot(page, "7-upsell");
  });

  test("upsell: the arrows pick premium; Next counts the click-through and goes on to question 32", async ({
    page,
  }) => {
    await tapEvents(page);
    await tapSheetRows(page);
    const at = indexOf("11001");
    await onQuestion(page, at);
    await next(page).click();
    const root = sheetRoot(page, "upsell");
    await expect(root.getByRole("dialog")).toBeVisible();
    await settle(page);
    const standard = root.getByRole("radio", { name: "Continue with standard Free" });
    const premium = root.getByRole("radio", { name: "Upgrade to premium survey €1.99" });
    await standard.focus();
    await page.keyboard.press("ArrowUp");
    await expect(premium).toBeChecked();
    await expect(premium).toBeFocused();
    // Enter is the radio group's, never the survey's Next.
    await page.keyboard.press("Enter");
    await expect(root.getByRole("dialog")).toBeVisible();
    await root.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
    expect(await tapped(page, "survey_sheet_shown")).toEqual([
      { sheet: "upsell", question_id: "11001" },
    ]);
    expect(await tapped(page, "survey_sheet_closed")).toEqual([
      expect.objectContaining({
        sheet: "upsell",
        question_id: "11001",
        via: "keep_going",
        ticked: true,
      }),
    ]);
    // Our own survey_sheet_event gets the same two, under the run's session (Eman, 17 Dec 2026),
    // where the page holds its CSRF cookie: WebKit refuses that Secure cookie on http://localhost
    // and sends nothing (production is https), as e2e/report-paygate-exit.spec.ts explains.
    const rows = await sheetRows(page);
    if (!(await page.evaluate(() => document.cookie.includes("csrf")))) {
      expect(rows).toEqual([]);
      return;
    }
    expect(rows).toEqual([
      expect.objectContaining({ sheet: "upsell", question_id: "11001", event: "shown" }),
      expect.objectContaining({
        sheet: "upsell",
        question_id: "11001",
        event: "closed",
        via: "keep_going",
        ticked: true,
      }),
    ]);
    expect(rows[0]!.session_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(rows[1]!.session_id).toBe(rows[0]!.session_id);
  });

  test("upsell: Previous goes back to question 31 with no click-through, and Next then goes on", async ({
    page,
  }) => {
    await tapEvents(page);
    const at = indexOf("11001");
    await onQuestion(page, at);
    await next(page).click();
    const root = sheetRoot(page, "upsell");
    await expect(root.getByRole("dialog")).toBeVisible();
    await settle(page);
    await root.getByText("Upgrade to premium survey", { exact: true }).click();
    await root.getByRole("button", { name: "Previous" }).click();
    await expect(root.getByRole("dialog")).toBeHidden();
    await expect(
      page.getByRole("heading", { name: ASKED[at]!.question, exact: true })
    ).toBeVisible();
    await next(page).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
    const closed = await tapped(page, "survey_sheet_closed");
    expect(closed).toEqual([expect.objectContaining({ sheet: "upsell", via: "previous" })]);
    expect(closed[0]).not.toHaveProperty("ticked");
    expect(await tapped(page, "survey_sheet_shown")).toHaveLength(1);
  });

  // On a 320px phone with the cookie banner still up (its height in --liq-consent-h): the body
  // scrolls under the top row, never sideways, and Previous and Next sit above the banner.
  test("upsell: fits a 320px phone and clears the cookie banner", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await onQuestion(page, indexOf("11001"));
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--liq-consent-h", "200px")
    );
    await next(page).click();
    const root = sheetRoot(page, "upsell");
    await expect(root.getByRole("dialog")).toBeVisible();
    // The top row wraps on a 320px phone, as question 31's does: the band grows with it, so
    // Pause sits above the heading, never on it.
    const pause = (await root.getByRole("button", { name: "Pause", exact: true }).boundingBox())!;
    const title = (await root.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(pause.y + pause.height).toBeLessThanOrEqual(title.y);
    const region = root.locator(".overflow-y-auto");
    const size = await region.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(size.scrollWidth).toBeLessThanOrEqual(size.clientWidth);
    expect(size.scrollHeight).toBeGreaterThan(size.clientHeight);
    const nextBox = (await root.getByRole("button", { name: "Next", exact: true }).boundingBox())!;
    expect(nextBox.y + nextBox.height).toBeLessThanOrEqual(568 - 200);
    await region.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(root.locator("figcaption")).toBeInViewport();
  });

  // No board for a desktop (Fatih's note for Mark): the map's 768px column, its content 60px in,
  // where question 31's card has its own, at the board's sizes. A laptop's window does not scroll.
  test("upsell on a desktop: the 768px column, nothing scrolls", async ({ page }) => {
    test.skip(page.viewportSize()!.width < 640, "a phone gets the board's own layout");
    await page.setViewportSize({ width: 1366, height: 650 });
    await onQuestion(page, indexOf("11001"));
    await next(page).click();
    const root = sheetRoot(page, "upsell");
    const dialog = root.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await animationsDone(root);
    const panel = (await dialog.boundingBox())!;
    near(panel.width, 768);
    const heading = (await dialog.getByRole("heading", { level: 1 }).boundingBox())!;
    near(heading.x - panel.x, 60);
    const size = await root
      .locator(".overflow-y-auto")
      .evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(size.scroll).toBeLessThanOrEqual(size.client);
  });

  test("upsell under reduced motion: nothing moves, axe finds nothing, standard and Next count no click", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await tapEvents(page);
    const at = indexOf("11001");
    await onQuestion(page, at);
    // From the keyboard: a click leaves the pointer where the screen's own Next opens, and that
    // button's hover shadow (a 150ms transition, every question's Next has it) would count here.
    await next(page).focus();
    await page.keyboard.press("Enter");
    const root = sheetRoot(page, "upsell");
    await expect(root.getByRole("dialog")).toBeVisible();
    expect(await sheetAnimations(page, "upsell")).toEqual([]);
    // The body: the top row and the footer are every question's own. Two of the board's colours
    // are under axe's 4.5:1 for small text, both left to Mark: "Select one option." in every
    // question's own purple (#a78bfa on white, 2.7:1) and the Free tag's green (#2e7d5b on
    // #e3f3ea, 4.35:1), the same tag as the wizard's report map.
    const freeTag = await root.getByText("Free", { exact: true }).getAttribute("id");
    const results = await new AxeBuilder({ page })
      .include('[data-survey-sheet="upsell"] [data-lenis-prevent]')
      .exclude("[data-upsell-helper]")
      .exclude(`[id="${freeTag}"]`)
      .analyze();
    expect(results.violations).toEqual([]);
    await settle(page);
    await root.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: ASKED[at + 1]!.question, exact: true })
    ).toBeVisible();
    expect(await tapped(page, "survey_sheet_closed")).toEqual([
      expect.objectContaining({ sheet: "upsell", via: "keep_going", ticked: false }),
    ]);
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
