import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

import { buildInitialGateFixture, buildPricingQuote, mockReport } from "./fixtures/report";

const criticalRoutes = [
  // Both live landing arms by name: the video page (A) and, since 26 Nov 2026, the
  // pain-point page's version C (B, paused, is the same page with another hero question).
  // A bare "/" would be a coin flip in CI's production build (see playwright.config.ts).
  "/?variant=video",
  "/?variant=pain_point_c",
  "/about",
  "/glossary",
  "/glossary/abandonment-insecurity",
  "/trust-zone",
  "/survey",
  "/privacy-policy",
  "/terms-of-use",
  "/terms-and-conditions",
  "/medical-disclaimer",
  "/digital-content-terms",
  "/cookies",
  "/imprint",
  // Pay to start: the pages an ad sends to, and where Stripe returns (no session: the
  // page says so, which is still a page to read).
  "/sexual-archetype",
  "/sexual-archetype/initial",
  "/sexual-archetype/checkout",
  // Mira's body confidence guide (2 Dec 2026): public and noindexed. Its menu, share panel
  // and share sheet open on a click, so features/guides/tests check those by role.
  "/mira/guide",
];

/**
 * Wait for entrance animations to finish before measuring contrast.
 *
 * axe samples the colours that are on screen AT THAT MOMENT. The landing's
 * `.animate-on-load` elements fade in, so measuring immediately after `goto`
 * reads a blended mid-transition colour and reports a contrast violation that
 * no user ever sees — `/` failed on `.animate-on-load > .uppercase` at 0ms and
 * 500ms, and passed at 1500ms, every time.
 *
 * The spec already excluded `.reveal-on-scroll` and `.col-anim` for exactly
 * this. Waiting is better than excluding: the elements stay under test, and a
 * real contrast regression in them still fails.
 */
async function settleAnimations(page: import("@playwright/test").Page) {
  await page
    .waitForFunction(
      () =>
        document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
      undefined,
      { timeout: 5000 }
    )
    .catch(() => {
      // An infinite decorative animation never finishes; fall through to the
      // fixed settle below rather than failing the a11y check on a spinner.
    });
  await page.waitForTimeout(600);
}

/**
 * KNOWN RED — `/survey`, and it is not a flake.
 *
 * The start CTA is white on the brand orange `#fe6839`: 2.90:1 where AA wants
 * 4.5:1. `c5e00ce8` decided the brand orange "stays on fills, borders and
 * buttons" and moved only TEXT to a darker tone, so this is a trade-off the
 * team took knowingly; there are 16 such fills across 10 files and changing one
 * would just make the set inconsistent. Bumping the label to WCAG "large text"
 * does not rescue it either — 2.90 is still under the 3:1 floor that applies
 * there. Passing it needs a darker fill (#CC4718 = 4.69:1, #C2410C = 5.18:1)
 * applied to all sixteen, which is a design call, deferred on 2026-09-14.
 *
 * Deliberately NOT excluded: an exclusion would hide any FUTURE contrast
 * regression on those buttons too.
 *
 * It is PINNED instead, as of 2026-09-21, because this suite now gates every push
 * (`ci.yml` job `e2e`) and a permanently-red test blocks every merge — which is how
 * a team learns to ignore red. The pin is deliberately narrow in all three
 * directions that matter:
 *
 *   - by NODE, not by violation. axe groups every offending element on a page into
 *     ONE `color-contrast` violation, so dropping the violation would drop a second,
 *     unrelated contrast bug sitting in the same object. Only nodes whose measured
 *     pair is exactly white-on-#fe6839 are forgiven.
 *   - by ROUTE. The other twelve routes are untouched; this is `/survey` only.
 *   - by PRESENCE. If the gap is ever fixed the pin fails LOUDLY, because an
 *     allowance nobody notices has outlived its subject is how dead cruft survives.
 *     That last check runs on DESKTOP CHROME ONLY, and the reason is measured: on
 *     Mobile Chrome and Desktop Safari axe intermittently reports no contrast
 *     violation on this page at all — the button carries a 700ms entrance animation
 *     and those two engines sometimes sample it before it settles. Asserting presence
 *     on every engine therefore reddened CI on browser variance rather than on
 *     anything about the button (measured: 1 failed, 2 flaky, all three of them this
 *     assertion). Forgiveness still applies on every engine; only the ratchet is
 *     scoped, and one engine is all a ratchet needs.
 */
const KNOWN_GAP = { route: "/survey", id: "color-contrast", fg: "#ffffff", bg: "#fe6839" };

/**
 * Mira's body confidence guide: the text colours Mark's board "MVP v2" draws below AA (built
 * 2 Dec 2026). They stay as drawn until Mark rules on them; any other contrast miss still fails.
 */
const BOARD_COLOURS = {
  route: "/mira/guide",
  pairs: [
    { fg: "#bf66d9", bg: "#ffffff" }, // the numbered points' numbers, 3.43:1
    { fg: "#8a8494", bg: "#ffffff" }, // the label beside a practice's thumbs, 3.61:1
    { fg: "#ffffff", bg: "#866fce" }, // the lead tile's answers (white/10 over purple), 4.05:1
    { fg: "#2e7d5b", bg: "#f3ecff" }, // the Mira preview's status line, 4.34:1
    { fg: "#797582", bg: "#ffffff" }, // the research figures at 70% opacity, 4.48:1
  ],
};

/**
 * THE BUTTON THE PIN IS ABOUT HAS ITS OWN ENTRANCE: a 700ms inline animation that
 * can start AFTER settleAnimations has looked, when the button mounts late. Part-way
 * through it the orange is translucent over the page's gradient, and axe files the
 * button as `incomplete` ("bgGradient") instead of a violation, so the ratchet
 * counted no known nodes and said the gap was GONE. That was #324's Desktop Chrome
 * run on 2026-09-25, attempt and retry both; a rerun passed.
 *
 * Measured on production, 10 runs each: axe run as the button appears filed it
 * incomplete 8 times; after this wait it was a violation 10 times of 10. So on this
 * route, wait for every white-on-orange element to be fully opaque, with no finite
 * animation running on it or on anything above it.
 */
async function settleKnownGap(page: import("@playwright/test").Page) {
  await page
    .waitForFunction(
      ({ fg, bg }) => {
        const toHex = (css: string) => {
          const parts = css.match(/\d+/g);
          if (!parts || parts.length < 3) return "";
          return `#${parts
            .slice(0, 3)
            .map((n) => Number(n).toString(16).padStart(2, "0"))
            .join("")}`;
        };
        const buttons = [...document.querySelectorAll("*")].filter((el) => {
          const cs = getComputedStyle(el);
          return toHex(cs.backgroundColor) === bg && toHex(cs.color) === fg;
        });
        if (buttons.length === 0) return false;
        return buttons.every((el) => {
          for (let n: Element | null = el; n; n = n.parentElement) {
            if (Number(getComputedStyle(n).opacity) < 1) return false;
            const moving = n
              .getAnimations()
              .some(
                (a) =>
                  a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity
              );
            if (moving) return false;
          }
          return true;
        });
      },
      { fg: KNOWN_GAP.fg, bg: KNOWN_GAP.bg },
      { timeout: 10_000 }
    )
    // Not settling is not a failure here: the painted check and the ratchet below
    // then say what they saw.
    .catch(() => {});
}
for (const route of criticalRoutes) {
  test(`${route} — no critical accessibility violations`, async ({ page }, testInfo) => {
    await page.goto(route);
    await settleAnimations(page);
    if (route === KNOWN_GAP.route) await settleKnownGap(page);

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .exclude("#cookieyes-root") // third-party consent banner
      .exclude(".g-recaptcha") // third-party reCAPTCHA widget
      .exclude(".bg-clip-text") // gradient text — axe cannot evaluate variable-contrast gradients
      .exclude('[style*="clip-path"]') // clip-path inline style creates GPU compositing layer on Safari, causing axe to misreport text colors (false positive)
      .exclude(".col-anim") // will-change:clip-path GPU compositing layer causes axe to misreport text colors mid-animation (false positive, same as clip-path exclusion above)
      .exclude(".reveal-on-scroll") // opacity:0 + transform start state — IntersectionObserver triggers mid-transition on mobile viewports, causing axe to measure blended mid-transition colors (false positive)
      .analyze();

    // Only fail on critical or serious violations (minor/moderate are tracked, not blocking)
    const blocking = results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious"
    );

    let knownNodes = 0;
    const unexpected = blocking
      .map((v) => {
        if (route !== KNOWN_GAP.route || v.id !== KNOWN_GAP.id) return v;
        const nodes = v.nodes.filter((n) => {
          const isKnown = n.any.some(
            (c) => c.data?.fgColor === KNOWN_GAP.fg && c.data?.bgColor === KNOWN_GAP.bg
          );
          if (isKnown) knownNodes += 1;
          return !isKnown;
        });
        return { ...v, nodes };
      })
      .map((v) => {
        if (route !== BOARD_COLOURS.route || v.id !== "color-contrast") return v;
        const nodes = v.nodes.filter(
          (n) =>
            !n.any.some((c) =>
              BOARD_COLOURS.pairs.some((p) => c.data?.fgColor === p.fg && c.data?.bgColor === p.bg)
            )
        );
        return { ...v, nodes };
      })
      .filter((v) => v.nodes.length > 0);

    expect(
      unexpected,
      `Critical/serious a11y violations on ${route}: ${unexpected.map((v) => `${v.id}: ${v.description}`).join("; ")}`
    ).toHaveLength(0);

    if (route === KNOWN_GAP.route && testInfo.project.name === "Desktop Chrome") {
      /**
       * A PAGE THAT DID NOT RENDER CANNOT TELL YOU THE GAP WAS FIXED.
       *
       * The ratchet below counts nodes measured at white-on-#fe6839 and fails
       * when there are none, on the reasoning that zero means somebody fixed
       * it. Zero has a second cause: the button was never painted. E2E points
       * Supabase at `http://127.0.0.1:9`, so on a slow runner the circuit
       * breaker opens, `/survey` degrades, and axe finds nothing to measure —
       * and the run then reports "the gap is GONE. Delete KNOWN_GAP, this
       * assertion, and the KNOWN RED comment above."
       *
       * That is the worst possible false signal: it is an instruction to
       * delete a standing a11y pin, issued because the page failed to load.
       * Observed on 2026-09-22 (#241, Desktop Chrome), while a branch carrying
       * the identical code passed — the difference was the web server, not the
       * button.
       *
       * The comment above already scopes this to one engine for BROWSER
       * variance. This is a different cause with the same symptom, so it needs
       * its own check: confirm the colour is on the page at all, and fail
       * saying THAT when it is not.
       */
      const painted = await page.evaluate((bg) => {
        const toHex = (css: string) => {
          const parts = css.match(/\d+/g);
          if (!parts || parts.length < 3) return "";
          return `#${parts
            .slice(0, 3)
            .map((n) => Number(n).toString(16).padStart(2, "0"))
            .join("")}`;
        };
        return [...document.querySelectorAll("*")].some(
          (el) => toHex(getComputedStyle(el).backgroundColor) === bg.toLowerCase()
        );
      }, KNOWN_GAP.bg);

      expect(
        painted,
        `Nothing on ${KNOWN_GAP.route} is painted ${KNOWN_GAP.bg}, so this run measured ` +
          "NOTHING about the contrast gap. The page probably did not render — check the " +
          "web server log for a circuit-breaker error. Do NOT delete KNOWN_GAP over this."
      ).toBe(true);

      expect(
        knownNodes,
        `The white-on-${KNOWN_GAP.bg} contrast gap on ${KNOWN_GAP.route} is GONE. ` +
          "Delete KNOWN_GAP, this assertion, and the KNOWN RED comment above."
      ).toBeGreaterThan(0);
    }
  });
}

/**
 * The EUR 1.99 gate (Pre-unlock), which only a gated reader reaches: its /api/report answer
 * mocked as e2e/report-initial-unlock-gate.spec.ts does. Under reduced motion, so the
 * sections that fly in on scroll are measured as a reader sees them, not mid-fade.
 */
test("/report (the EUR 1.99 gate) — no critical accessibility violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/report?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildInitialGateFixture("rpt_e2eGateAbCdEfGhIjKlM")),
    });
  });
  await page.goto("/report/rpt_e2eGateAbCdEfGhIjKlM");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .exclude("#cookieyes-root") // third-party consent banner
    .exclude(".bg-clip-text") // gradient text — axe cannot evaluate variable-contrast gradients
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    blocking,
    `Critical/serious a11y violations on the gate: ${blocking.map((v) => `${v.id}: ${v.description}`).join("; ")}`
  ).toHaveLength(0);
});

/**
 * The paygate's exit pages (28.10): the gate's, `?leave=pre`, with the gate mocked as above,
 * and the full report's for a EUR 1.99 holder, `?leave=full`, its dialog over the report (the
 * report under it inert, so only the dialog is measured). Under reduced motion, as the gate.
 */
test("/report?leave=pre (the gate's exit page) — no critical accessibility violations", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/report?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildInitialGateFixture("rpt_e2eExitGateAbCdEfGhIj")),
    });
  });
  await page.goto("/report/rpt_e2eExitGateAbCdEfGhIj?leave=pre");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .exclude("#cookieyes-root") // third-party consent banner
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    blocking,
    `Critical/serious a11y violations on the gate's exit page: ${blocking.map((v) => `${v.id}: ${v.description}`).join("; ")}`
  ).toHaveLength(0);
});

test("/report?leave=full (the full report's exit page) — no critical accessibility violations", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockReport(page, 0, {
    initialUnlock: true,
    initialUnlockSource: "paid",
    pricingQuotes: {
      full_report: {
        ...buildPricingQuote("full_report", 0),
        currentPriceCents: 1999,
        chargedPriceCents: 1999,
        upgradeCreditCents: 1000,
        creditKind: "initial",
      },
      all_reports: buildPricingQuote("all_reports", 0),
    },
  });
  await page.goto("/report/rpt_e2eExitFullAbCdEfGhIj?leave=full");
  await expect(page.getByRole("dialog", { name: "Your Full Report" })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .include(".pge-layer")
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    blocking,
    `Critical/serious a11y violations on the full report's exit page: ${blocking.map((v) => `${v.id}: ${v.description}`).join("; ")}`
  ).toHaveLength(0);
});
