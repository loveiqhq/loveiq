import type { Browser } from "@playwright/test";

/** The cookies he opens a page with: one of our own probes, which nothing counts as a visitor, and
 *  the cookie banner answered with a no. Written out because only this folder goes to the Studio; a
 *  test holds them equal to shared/http/probe-cookie.ts and shared/consent/consent.ts. */
export const LOOK_COOKIES = {
  loveiq_probe: "1",
  "cookieyes-consent":
    "consentid:jarvis,consent:no,action:yes,necessary:yes,functional:no,analytics:no,performance:no,advertisement:no,other:no",
};
/** What a page needs to be drawn. Our own calls, beacons and analytics are none of these. */
const DRAWN = new Set(["document", "stylesheet", "script", "image", "font", "media"]);

/** May this request go out while a page is drawn? */
export function onlyLooks(page: string, method: string, type: string, url: string): boolean {
  const u = new URL(url);
  return (
    method === "GET" &&
    DRAWN.has(type) &&
    u.origin === new URL(page).origin &&
    !u.pathname.startsWith("/api/")
  );
}

/** A page of ours "Jarvis, show me …" can open. */
export interface SitePage {
  /** As he says it: "Here's the paywall on a phone." */
  name: string;
  url: string;
  /** The button that opens it, for a page inside another one. */
  tap?: RegExp;
  phone: boolean;
}

const WWW = "https://www.loveiq.org";
/** What a visitor only meets inside their own report has a preview on staging. */
const STAGING = "https://staging.loveiq.org";

const PAGES: [words: string, name: string, url: string, tap?: RegExp][] = [
  ["pay ?wall", "the paywall", STAGING + "/report-v4-preview", /unlock/i],
  ["report", "the report before anyone pays", STAGING + "/report-v4-preview"],
  ["(?:report )?wizard", "the wizard after the survey", STAGING + "/wizard-preview"],
  ["survey", "the survey", WWW + "/survey"],
  ["landing|home ?page|web ?site|site|home", "the landing page", WWW + "/"],
  ["about(?: us)?", "the about page", WWW + "/about"],
  ["mira(?:'s chat)?", "Mira", WWW + "/mira"],
  ["glossary", "the glossary", WWW + "/glossary"],
  ["trust(?: zone)?", "the trust page", WWW + "/trust-zone"],
];

/** "Show me the paywall on a phone": the page and the device, or null for anything that asks more
 *  than to see a page of ours (a draft, a number, a question). Most readers come on phones. */
export function sitePage(request: string): SitePage | null {
  for (const [words, name, url, tap] of PAGES) {
    const m = new RegExp(
      "^(?:please |ok(?:ay)? |now |(?:can|could) (?:you|we) )*(?:show (?:me|us)|pull up|bring up|open(?: up)?|let'?s (?:see|look at)|see) " +
        `(?:how |what )?(?:the |our |your )?(?:live |current |real )?(?:${words})(?: page| popup| screen)?(?: looks?(?: like)?)?` +
        "(?: (?:on|for) (?:a |an |the |my )?(phone|mobile|i ?phone|desktop|laptop|computer))?" +
        "(?: (?:please|now|right now|live|again))*$",
      "i"
    ).exec(
      request
        .replace(/[.,?!]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    );
    if (m) return { name, url, tap, phone: !/desktop|laptop|computer/i.test(m[1] ?? "") };
  }
  return null;
}

/**
 * The page as a visitor's own browser draws it: three screens of it on a phone, the first on a
 * computer (JPEG, base64). A look only: signed out, marked as one of our probes, and nothing goes
 * out but the files the page is drawn from: no call to our API, none to analytics.
 */
export async function photograph(
  browser: Browser,
  page: SitePage,
  stagingSession?: string
): Promise<string[]> {
  const ctx = await browser.newContext(
    page.phone
      ? {
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
          reducedMotion: "reduce",
        }
      : { viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }
  );
  try {
    const cookies: Record<string, string> = {
      ...LOOK_COOKIES,
      ...(stagingSession && page.url.startsWith(STAGING)
        ? { staging_session: stagingSession }
        : {}),
    };
    await ctx.addCookies(
      Object.entries(cookies).map(([name, value]) => ({ name, value, url: page.url }))
    );
    await ctx.route("**/*", (route) => {
      const r = route.request();
      return onlyLooks(page.url, r.method(), r.resourceType(), r.url())
        ? route.continue()
        : route.abort();
    });
    const tab = await ctx.newPage();
    const answer = await tab.goto(page.url, { waitUntil: "load", timeout: 20_000 });
    // a closed staging gate answers with its password page
    if (!answer?.ok() || new URL(tab.url()).pathname !== new URL(page.url).pathname) return [];
    await tab.waitForTimeout(1500);
    if (page.tap) {
      await tab.getByRole("button", { name: page.tap }).first().click({ timeout: 5000 });
      await tab.waitForTimeout(1200);
    }
    /** How far the page, or a popup on it, is scrolled: the same again means its end. */
    const scrolled = () =>
      tab.evaluate(() => [...document.querySelectorAll("*")].reduce((n, e) => n + e.scrollTop, 0));
    const shots: string[] = [];
    for (let i = 0; i < (page.phone ? 3 : 1); i++) {
      if (i) {
        const before = await scrolled();
        await tab.mouse.wheel(0, 760);
        await tab.waitForTimeout(700);
        if ((await scrolled()) === before) break;
      }
      shots.push((await tab.screenshot({ type: "jpeg", quality: 80 })).toString("base64"));
    }
    return shots;
  } finally {
    await ctx.close().catch(() => {});
  }
}
