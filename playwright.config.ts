import { createHash } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { loadEnvConfig } from "@next/env";

// Load .env.local so E2E tests can access env vars (e.g. STAGING_PASSWORD)
loadEnvConfig(process.cwd());

/**
 * What the suite points at. `PLAYWRIGHT_BASE_URL` runs it against a deployed
 * environment instead of a local build.
 *
 * The visual-regression workflow has always passed this variable, and until now
 * nothing read it: `baseURL` was hardcoded to localhost, so its `target_url` input
 * did nothing and every run silently tested a local build. That was the safer of
 * the two outcomes — staging is password-gated, so a run that HAD honoured it would
 * have screenshotted the login page — which is why the dead knob went unnoticed.
 */
const baseURL = process.env.PLAYWRIGHT_BASE_URL?.trim() || "http://localhost:3000";
const targetHost = new URL(baseURL).hostname;
const isLocalTarget = targetHost === "localhost" || targetHost === "127.0.0.1";

/**
 * Cookies every context starts with.
 *
 * No landing page cookie. Until round 4's test ended (21 Dec 2026) a local run pinned the
 * video page here, because `/` was a coin flip between two pages; since then a bare "/" is the
 * new pain-point page. Its next split, "Skip the landing page", needs a switch
 * (`landing_skip_test`) that no local or CI run turns on; on a deployed site that has it on,
 * open `/?variant=pain_point_c` instead. A spec for another page opens `/?variant=video` (or
 * another value), the override the middleware honours on every target, as the visual
 * baselines, the a11y list and the landing specs do.
 */
const stagingPassword = process.env.STAGING_PASSWORD;
const startingCookies = [
  /**
   * The cookie banner, already answered with "Reject all". Our own banner (4 Dec 2026)
   * shows on every host, where CookieYes's never rendered off www.loveiq.org, so without
   * this every spec would meet it over the page's bottom edge. "Reject all" keeps the
   * consent state every spec ran under before: no analytics or ad consent. The banner's
   * own spec (e2e/consent-banner.spec.ts) starts from an empty cookie jar.
   */
  {
    name: "cookieyes-consent",
    value:
      "consentid:e2eStartingCookie000,consent:no,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no",
    domain: targetHost,
    path: "/",
    expires: -1,
    httpOnly: false,
    secure: false,
    sameSite: "Lax" as const,
  },
  /**
   * Past the staging gate. proxy.ts compares `staging_session` against the hex
   * SHA-256 of STAGING_PASSWORD, so the cookie can be minted directly — no login
   * round-trip. Without it, every screenshot is of the login page.
   *
   * Keyed on the PASSWORD being set, NOT on the target being remote. The gate is
   * proxy.ts reading `process.env.STAGING_PASSWORD`, so a LOCALLY built server with
   * that variable present is gated too. This was originally `!isLocalTarget &&`,
   * which broke the moment the visual-regression workflow started passing the
   * secret: CI built locally, the gate switched on, no cookie was carried, and all
   * seven regenerated baselines came back 1280x720 — the login page, not the pages
   * under test.
   */
  ...(stagingPassword
    ? [
        {
          name: "staging_session",
          value: createHash("sha256").update(stagingPassword).digest("hex"),
          domain: targetHost,
          path: "/",
          expires: -1,
          httpOnly: true,
          // http on localhost drops a Secure cookie, so this must follow the target.
          secure: !isLocalTarget,
          sameSite: "Strict" as const,
        },
      ]
    : []),
];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  /**
   * FOUR IN CI, NOT ONE, and the difference is the whole feasibility of the gate.
   *
   * Measured 2026-09-21 on the full suite, five browser projects:
   *   1 worker  — about 45 minutes, extrapolated from 8m54s for one project
   *   4 workers — 5m53s, 315 passed, against a local build
   *
   * Nobody would accept the first on every push, and that is presumably why this
   * never became a gate. A GitHub standard runner has 4 vCPU.
   *
   * Locally 3, so Firefox's cold start does not compete with five simultaneous
   * browser launches on a machine that is also being used.
   */
  workers: process.env.CI ? 4 : 3,
  reporter: "html",
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
    },
  },
  use: {
    baseURL,
    // Every run is recorded; a failed attempt and every retry keep theirs. `on-first-retry`
    // kept only the retry, so a first attempt that failed and a retry that passed left
    // nothing to read: Desktop Safari lost the intro's first "Continue" that way on
    // 2026-09-23. Measured 2026-09-29 on the 102 Mobile Safari tests: 311s of test time
    // without recording, 317s with it (+2%), wall time unchanged.
    trace: "retain-on-failure-and-retries",
    screenshot: "only-on-failure",
    video: "on-first-retry",
    // See `startingCookies` above: the answered cookie banner plus the staging-gate
    // session when a remote target needs one. For another landing page, use `?variant=`.
    storageState: { cookies: startingCookies, origins: [] },
  },
  projects: [
    { name: "Desktop Chrome", use: { ...devices["Desktop Chrome"] } },
    {
      name: "Desktop Firefox",
      use: { ...devices["Desktop Firefox"] },
      timeout: 60_000, // Firefox cold-start is slower than Chrome/WebKit when running in parallel
    },
    { name: "Desktop Safari", use: { ...devices["Desktop Safari"] } },
    { name: "Mobile Chrome", use: { ...devices["Pixel 7"] } },
    { name: "Mobile Safari", use: { ...devices["iPhone 15 Pro"] } },
  ],
  // Only build and serve locally when the target IS local. Pointing at a deployed
  // environment and then also building a local server would waste minutes and, worse,
  // leave it ambiguous which of the two was actually measured.
  webServer: isLocalTarget
    ? {
        // CI builds in its own step first (E2E_PREBUILT, ci.yml), so here it only starts it.
        command:
          process.env.E2E_PREBUILT === "1" ? "npm run start" : "npm run build && npm run start",
        url: baseURL,
        // The survey's `?sheets=` preview, which production refuses, works on this test
        // server only (e2e/survey-sheets.spec.ts); no spec without the parameter sees a sheet.
        // Pay to start's switch is pinned on: off, proxy.ts sends both offer pages to /survey
        // (retired 27 Nov 2026), and pay-to-start.spec.ts and the a11y list open those pages.
        env: {
          ...process.env,
          SURVEY_SHEETS_PREVIEW: "1",
          SYSTEM_FLAG_pay_to_start_checkout: "true",
        } as Record<string, string>,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        stdout: "ignore",
        stderr: "pipe",
      }
    : undefined,
});
