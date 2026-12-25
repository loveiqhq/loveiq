import { describe, expect, it } from "vitest";
import { LOOK_COOKIES, onlyLooks, sitePage } from "@features/meet/server/site-page";
import { CONSENT_CATEGORIES, CONSENT_COOKIE, consentCookieValue } from "@shared/consent/consent";
import type { ConsentCategories } from "@shared/consent/consent";
import { PROBE_COOKIE } from "@shared/http/probe-cookie";

describe("sitePage: what 'show me' opens", () => {
  it.each([
    ["show me the paywall on a phone", "the paywall", true],
    ["Show us the pay wall.", "the paywall", true],
    ["can you show us the landing page on a laptop?", "the landing page", false],
    ["please pull up our home page", "the landing page", true],
    ["let's see what the wizard looks like on mobile", "the wizard after the survey", true],
    ["open the survey on desktop please", "the survey", false],
    ["show me the live report", "the report before anyone pays", true],
  ])("%s", (words, name, phone) => {
    expect(sitePage(words)).toMatchObject({ name, phone });
  });

  it.each([
    "show me a draft of the paywall",
    "show me visitors on the landing page",
    "show us the landing page numbers",
    "show me how a simpler paywall could look",
    "show me the paywall and the survey drop-off",
    "what does the paywall say",
    "show me the checkout",
    "show me the money",
  ])("leaves '%s' to the rest of him", (words) => {
    expect(sitePage(words)).toBeNull();
  });
});

describe("a look writes nothing", () => {
  const page = "https://www.loveiq.org/survey";
  it("lets out only what the page is drawn from", () => {
    expect(onlyLooks(page, "GET", "document", page)).toBe(true);
    expect(onlyLooks(page, "GET", "script", "https://www.loveiq.org/_next/static/a.js")).toBe(true);
    expect(onlyLooks(page, "GET", "image", "https://www.loveiq.org/_next/image?url=a")).toBe(true);
    for (const [method, type, url] of [
      ["POST", "fetch", "https://www.loveiq.org/api/survey-tracking"],
      ["POST", "ping", "https://www.loveiq.org/e/"],
      ["POST", "document", "https://www.loveiq.org/survey"],
      ["GET", "fetch", "https://www.loveiq.org/api/funnel-event"],
      ["GET", "image", "https://www.loveiq.org/api/pixel"],
      ["GET", "script", "https://www.googletagmanager.com/gtag/js"],
      ["GET", "document", "https://js.stripe.com/v3/"],
      ["GET", "script", "http://www.loveiq.org/_next/static/a.js"],
    ] as const)
      expect(onlyLooks(page, method, type, url), url).toBe(false);
  });

  it("carries the probes' cookie and the banner's no, as the site reads them", () => {
    const none = Object.fromEntries(CONSENT_CATEGORIES.map((c) => [c, false]));
    expect(LOOK_COOKIES).toEqual({
      [PROBE_COOKIE]: "1",
      [CONSENT_COOKIE]: consentCookieValue("jarvis", none as ConsentCategories),
    });
  });
});
