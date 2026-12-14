/**
 * The production mirror's staging boards (screens.mjs `staging: true`): Mira signed in, and
 * Stripe's checkout page. Neither can be captured from www.loveiq.org without writing to it, so
 * they come from staging, which runs the same code, with a sample account and Stripe's test mode.
 *
 *   STAGING_PASSWORD=… npx tsx scripts/production-mirror/staging.mjs mira tmp/stg
 *   STAGING_PASSWORD=… npx tsx scripts/production-mirror/staging.mjs stripe
 *
 * mira: asks Mira for a sign-in code for ec+mira-sample@loveiq.org (put the emailed code in
 * tmp/stg/code.txt when it says so), starts a sample chat and writes tmp/stg/state.json, the sample
 * account's sign-in (a credential: keep it out of git), and prints the chat's id.
 * stripe: submits a sample survey (its emails go to SES's mailbox simulator), opens its price gate's
 * checkout and saves it as stills in tmp/production-mirror/_stripe.
 * Then capture the boards (the skill loveiq-design-artifacts has the command).
 */
import { chromium } from "@playwright/test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { surveyQuestions } from "../../data/survey-data.ts";
import { stagingCookies } from "../probes/staging-cookie.mjs";
import { DEVICES } from "./screens.mjs";

const STG = "https://staging.loveiq.org";
const [mode, dir = "tmp/stg"] = process.argv.slice(2);
if (!process.env.STAGING_PASSWORD || !["mira", "stripe"].includes(mode)) {
  console.error("usage: STAGING_PASSWORD=… staging.mjs mira|stripe [dir]");
  process.exit(2);
}
const cookies = [
  ...stagingCookies(STG),
  {
    name: "cookieyes-consent",
    value:
      "consentid:production-mirror,consent:no,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no",
    domain: "staging.loveiq.org",
    path: "/",
    secure: true,
    sameSite: "Strict",
  },
];
const browser = await chromium.launch();
const open = async (opts = {}) => {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
    timezoneId: "Europe/Berlin",
    ...opts,
  });
  await ctx.addCookies(cookies);
  return { ctx, page: await ctx.newPage() };
};

if (mode === "mira") {
  mkdirSync(dir, { recursive: true });
  const { ctx, page } = await open();
  // Mira checks only a code it emailed itself, so the code comes from the inbox.
  await page.goto(STG + "/mira/start", { waitUntil: "networkidle", timeout: 60000 });
  await page.locator("input[type=email]").fill("ec+mira-sample@loveiq.org");
  await page.getByRole("checkbox", { name: /18 or older/i }).check({ force: true });
  await page.getByRole("checkbox", { name: /terms of use/i }).check({ force: true });
  await page.getByRole("button", { name: /send me a code/i }).click();
  await page.getByText(/we sent a sign-in code/i).waitFor({ timeout: 30000 });
  const codeFile = join(dir, "code.txt");
  console.log("Code sent: put it in " + codeFile);
  for (let i = 0; i < 900 && !existsSync(codeFile); i++) await page.waitForTimeout(1000);
  await page
    .locator("input[autocomplete=one-time-code]")
    .fill(readFileSync(codeFile, "utf8").trim());
  await page.getByRole("button", { name: /verify and continue/i }).click();
  await page.waitForTimeout(6000);
  if (
    await page
      .getByText(/about you/i)
      .first()
      .isVisible()
      .catch(() => false)
  ) {
    await page.getByPlaceholder("Name or nickname").fill("Alex");
    await page
      .locator("select")
      .first()
      .selectOption({ label: "Germany" })
      .catch(() => {});
    await page
      .getByRole("button", { name: /^continue$/i })
      .first()
      .click();
    await page.waitForTimeout(5000);
  }
  await page.goto(STG + "/mira", { waitUntil: "networkidle" });
  const box = page.getByPlaceholder(/ask mira anything/i);
  await box.fill("I get self-conscious about my body during sex. Where do I start?");
  await box.press("Enter");
  await page.waitForURL(/chat=/, { timeout: 60000 });
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(1000);
    const writing = await page
      .getByRole("button", { name: /^stop/i })
      .isVisible()
      .catch(() => false);
    if (i > 3 && !writing) break;
  }
  await page.waitForTimeout(6000);
  await ctx.storageState({ path: join(dir, "state.json") });
  chmodSync(join(dir, "state.json"), 0o600);
  console.log("MIRROR_STAGING_CHAT=" + new URL(page.url()).searchParams.get("chat"));
}

if (mode === "stripe") {
  const out = "tmp/production-mirror/_stripe";
  mkdirSync(out, { recursive: true });
  const { page } = await open();
  // Stripe's test mode places the buyer by the address (+location_DE): Germany and euros, wherever
  // this runs. The simulator accepts and discards the report emails.
  const email = "success+location_DE@simulator.amazonses.com";
  const answers = {};
  for (const q of surveyQuestions) {
    if (q.answerType === "scale") answers[q.qId] = 4;
    else if (q.answerType === "single")
      answers[q.qId] = q.options[Math.min(1, q.options.length - 1)];
    else if (q.answerType === "multiple") answers[q.qId] = [q.options[0]];
    else if (q.answerType === "country") answers[q.qId] = "Germany";
    else if (q.answerType === "open") answers[q.qId] = q.inputType === "email" ? email : "Alex";
  }
  await page.goto(STG + "/survey", { waitUntil: "networkidle" });
  const res = await page.evaluate(
    async (body) => {
      const row = document.cookie.split("; ").find((r) => /^(__Host-csrf|__csrf)=/.test(r)) || "";
      const r = await fetch("/api/survey", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": row.slice(row.indexOf("=") + 1),
        },
        body: JSON.stringify(body),
      });
      return r.json();
    },
    {
      email,
      firstName: "Alex",
      answers,
      startedAt: new Date(Date.now() - 600000).toISOString(),
      durationMs: 600000,
    }
  );
  await page.goto(STG + "/report/" + res.reportToken, { waitUntil: "networkidle" });
  await page.waitForTimeout(4000);
  await page
    .getByRole("button", { name: /^unlock for/i })
    .first()
    .click({ timeout: 20000 });
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 45000 });
  const checkout = page.url();
  for (const device of ["phone", "desktop"]) {
    const { label, ...dev } = DEVICES[device];
    const { ctx: shot, page: p } = await open(dev);
    await p.goto(checkout, { waitUntil: "networkidle", timeout: 60000 });
    await p.waitForTimeout(3000);
    await p.screenshot({ path: join(out, "report-" + device + ".png"), fullPage: true });
    const w = dev.viewport.width;
    writeFileSync(
      join(out, "report-" + device + ".html"),
      '<!doctype html><meta name="viewport" content="width=' +
        w +
        '"><body style="margin:0">' +
        '<img src="report-' +
        device +
        '.png" style="display:block;width:' +
        w +
        'px" alt="Stripe checkout"></body>'
    );
    await shot.close();
  }
  console.log("Stripe stills in " + out);
}
await browser.close();
