import { test, expect, type Page } from "@playwright/test";

/**
 * The screens before the questions, the short guide's three cards and the consent, fit the screen
 * they open on (Fatih, 30 Dec 2026): none scrolls, no text runs under Continue, and nothing waits
 * behind the cookie banner, which a first visit has up and most people leave up. From the most
 * common screens down to the lowest they have to fit; lower than that they scroll, so nothing is
 * ever out of reach.
 */
const SCREENS = {
  phone: { answered: ["390x695", "360x640", "375x548", "320x568"], up: ["390x695", "390x660"] },
  desktop: {
    answered: ["1536x695", "1280x551", "768x1024"],
    up: ["1536x695", "1366x633", "1280x551", "768x1024"],
  },
};

/** What runs over on a step at each screen size, in px. */
async function runsOver(page: Page, step: string, screens: string[]): Promise<string[]> {
  const wrong: string[] = [];
  await page.getByText(step, { exact: true }).waitFor({ state: "attached" });
  for (const screen of screens) {
    const [width, height] = screen.split("x").map(Number);
    await page.setViewportSize({ width: width!, height: height! });
    const over = await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      // Reduced motion shortens the entrances, not their delays.
      const entrances = [...document.querySelectorAll(".survey-animate")];
      await Promise.all(entrances.flatMap((el) => el.getAnimations()).map((a) => a.finished));
      const root = document.documentElement;
      const box = (el?: Element | null) => el?.getBoundingClientRect();
      const free = box(document.querySelector("[data-consent-banner]"))?.top ?? innerHeight;
      // The cards' button; the consent has its own inside its card.
      const next = [...document.querySelectorAll('[aria-label="Continue to next slide"]')]
        .map((el) => el.getBoundingClientRect())
        .find((r) => r.width > 0);
      const card = box(document.querySelector("main :is(h1, h2)")?.parentElement)!;
      // How high each control takes a tap, its `::before` or `::after` included.
      const taps = [...document.querySelectorAll("main :is(button, [role=checkbox])")]
        .filter((el) => box(el)!.width > 0)
        .map((el) => {
          const r = box(el)!;
          let high = 0;
          for (let y = Math.max(0, r.top - 22); y < r.bottom + 22; y++) {
            if (el.contains(document.elementFromPoint(r.left + r.width / 2, y))) high++;
          }
          return high;
        });
      return {
        scrolls: root.scrollHeight - root.clientHeight,
        "text hidden": card.bottom - (next?.top ?? free),
        "Continue hidden": (next?.bottom ?? 0) - free,
        "under 44px to tap": 43 - Math.min(...taps),
      };
    });
    for (const [what, px] of Object.entries(over)) {
      if (px > 0.5) wrong.push(`${step} at ${screen}: ${what} ${Math.round(px)}px`);
    }
  }
  return wrong;
}

for (const banner of ["answered", "up"] as const) {
  test(`every screen before the questions fits, the cookie banner ${banner}`, async ({
    page,
    isMobile,
  }) => {
    if (banner === "up") await page.context().clearCookies({ name: "cookieyes-consent" });
    for (const api of ["survey-partial", "survey-tracking", "funnel-event", "analytics-event"]) {
      await page.route(`**/api/${api}`, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
      );
    }
    // The entrances move and scale what is measured here.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/survey?order=survey2");
    await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
    await expect(page.locator("[data-consent-banner]")).toHaveCount(banner === "up" ? 1 : 0);

    const screens = SCREENS[isMobile ? "phone" : "desktop"][banner];
    const wrong: string[] = [];
    for (const step of ["1 / 3", "2 / 3", "3 / 3", "Before we begin"]) {
      wrong.push(...(await runsOver(page, step, screens)));
      if (step.includes("/")) {
        await page
          .getByRole("button", { name: "Continue to next slide" })
          .filter({ visible: true })
          .evaluate((button: HTMLElement) => button.click());
      }
    }
    expect(wrong).toEqual([]);

    // The classic survey's consent, a pay-to-start buyer's, which says more. The tab stays on it.
    await page.goto("/survey?order=control&guide=all");
    await page.getByText("We need your explicit consent").waitFor({ state: "attached" });
    expect(await runsOver(page, "Before we begin", screens.slice(0, 1))).toEqual([]);
  });
}

test("a browser without dvh (before Safari 15.4 and Chrome 108) keeps the full sizes", async ({
  page,
}) => {
  await page.route("**/*.css", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll("dvh", "zz") });
  });
  await page.goto("/survey?order=survey2");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-size", /^(26|28|44)px$/);
});
