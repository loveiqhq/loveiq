import { describe, expect, it } from "vitest";

import { BOT_UA_REGEX, isCrawler, isNamedRobot } from "@shared/http/bot-user-agent";

describe("bots, by user agent", () => {
  it("knows Google's inspection and research crawlers, Lighthouse and Claude-User (from 4 Dec 2026)", () => {
    // Each used to get a random landing arm and count as a visit.
    for (const ua of [
      "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; Google-InspectionTool/1.0;)",
      "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; GoogleOther)",
      "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
    ]) {
      expect(BOT_UA_REGEX.test(ua), ua).toBe(true);
    }
  });

  it("still counts a person's browser, Google's own app included", () => {
    for (const ua of [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/343.0.695551749 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    ]) {
      expect(BOT_UA_REGEX.test(ua), ua).toBe(false);
    }
  });
});

describe("isCrawler: what AP-Analytics and the visit counter leave out", () => {
  it("knows crawlers, link previewers, headless browsers and plain HTTP clients", () => {
    for (const ua of [
      "AdsBot-Google (+http://www.google.com/adsbot.html)",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "WhatsApp/2.23.20.0",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0",
      "curl/8.4.0",
      "python-requests/2.31.0",
      "okhttp/4.12.0",
      "node-fetch/1.0",
    ]) {
      expect(isCrawler(ua), ua).toBe(true);
    }
  });

  // The app's own browser names itself: one reader opened their report in it (28 Jul 2026).
  it("tells Pinterest's app, a reader's browser, from its crawler", () => {
    for (const ua of [
      "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]",
      "Mozilla/5.0 (Linux; Android 14; SM-S911B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 [Pinterest/Android]",
    ]) {
      expect(isCrawler(ua), ua).toBe(false);
    }
    for (const ua of [
      "Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)",
      "Pinterest/0.2 (+http://www.pinterest.com/bot.html)",
    ]) {
      expect(isCrawler(ua), ua).toBe(true);
    }
  });

  it("lets a person's browser through, and a request with none", () => {
    expect(
      isCrawler(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15"
      )
    ).toBe(false);
    expect(isCrawler(null)).toBe(false);
  });
});

describe("isNamedRobot: who is never given a report", () => {
  it("knows Google's ad crawler, search crawlers and AI fetchers by name", () => {
    for (const ua of [
      "AdsBot-Google (+http://www.google.com/adsbot.html)",
      "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; AdsBot-Google-Mobile; +http://www.google.com/mobile/adsbot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      "Mediapartners-Google",
      "Google-Read-Aloud",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; MicrosoftPreview/2.0) Chrome/131.0.0.0 Safari/537.36",
    ]) {
      expect(isNamedRobot(ua), ua).toBe(true);
    }
  });

  it("gives every reader their report: a Cubot phone, our headless tests, no user agent", () => {
    for (const ua of [
      "Mozilla/5.0 (Linux; Android 9; CUBOT_X18_Plus) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; Android 13; CUBOT KINGKONG POWER) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      null,
      undefined,
    ]) {
      expect(isNamedRobot(ua), String(ua)).toBe(false);
    }
  });
});
