import { describe, expect, it } from "vitest";

import { AI_ROBOTS, aiRobotOf, aiRobotPath } from "@shared/http/ai-robot";
import { BOT_UA_REGEX } from "@shared/http/bot-user-agent";

/**
 * Each AI robot's user agent as its company documents it (checked Nov 2026). Every robot in
 * AI_ROBOTS has one here, so a new name can't go in untested.
 */
const DOCUMENTED: Record<string, string> = {
  GPTBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot",
  "OAI-SearchBot":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  "ChatGPT-User":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  ClaudeBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  "Claude-SearchBot":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)",
  "Claude-User":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
  PerplexityBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  "Perplexity-User":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
  "MistralAI-User":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; MistralAI-User/1.0; +https://docs.mistral.ai/robots)",
  DuckAssistBot: "DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)",
  "meta-externalagent":
    "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  "meta-externalfetcher":
    "meta-externalfetcher/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  Applebot:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  Amazonbot:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_10_1) AppleWebKit/600.2.5 (KHTML, like Gecko) Version/8.0.2 Safari/600.2.5 (Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)",
  Bytespider:
    "Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)",
  CCBot: "CCBot/2.0 (https://commoncrawl.org/faq/)",
};

/** People's browsers, and search engines' own crawlers: none is an AI robot. */
const NOT_AI = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36",
];

describe("AI robots, by user agent", () => {
  it("names each robot from the user agent its company documents", () => {
    for (const [name, ua] of Object.entries(DOCUMENTED)) {
      expect(aiRobotOf(ua), name).toBe(name);
    }
  });

  it("has a documented user agent here for every robot it knows", () => {
    expect(AI_ROBOTS.map(([name]) => name).sort()).toEqual(Object.keys(DOCUMENTED).sort());
  });

  it("names no robot for a person's browser or a search engine's crawler", () => {
    for (const ua of NOT_AI) expect(aiRobotOf(ua), ua).toBeNull();
    expect(aiRobotOf("")).toBeNull();
    expect(aiRobotOf(null)).toBeNull();
  });

  it("counts every AI robot as a bot, so none is ever a visit", () => {
    for (const [name, ua] of Object.entries(DOCUMENTED)) {
      expect(BOT_UA_REGEX.test(ua), name).toBe(true);
    }
  });
});

describe("the page an AI robot fetched, as counted", () => {
  it("keeps a public page's own path", () => {
    for (const path of [
      "/",
      "/glossary",
      "/glossary/attachment-style",
      "/about",
      "/trust-zone",
      "/sexual-archetype/initial",
      "/llms.txt",
      "/robots.txt",
      "/sitemap.xml",
    ]) {
      expect(aiRobotPath(path)).toBe(path);
    }
  });

  it("counts a private page under its prefix only, so no report token or reader is stored", () => {
    expect(aiRobotPath("/report/3f9c2a7b1e5d4c8a")).toBe("/report/*");
    expect(aiRobotPath("/report")).toBe("/report");
    // robots.txt rules are prefixes, and so is this: /report covers the preview pages too.
    expect(aiRobotPath("/report-v4-preview")).toBe("/report/*");
    expect(aiRobotPath("/why/a1b2c3")).toBe("/why/*");
    expect(aiRobotPath("/survey/continue")).toBe("/survey/*");
    expect(aiRobotPath("/checkout/return")).toBe("/checkout/*");
    expect(aiRobotPath("/login")).toBe("/login");
    // The Libido Blueprint's reports have their own address, and its start page keeps its name.
    expect(aiRobotPath("/libido-blueprint/report/Qm9k-3_fA7bC2dE5gH8jK1lM4nP6rS0t")).toBe(
      "/libido-blueprint/*"
    );
    expect(aiRobotPath("/libido-blueprint")).toBe("/libido-blueprint");
  });

  it("puts an odd or overlong path under (other)", () => {
    expect(aiRobotPath("/<script>alert(1)</script>")).toBe("(other)");
    expect(aiRobotPath("/wp-admin/../../etc")).toBe("(other)");
    expect(aiRobotPath(`/${"a".repeat(200)}`)).toBe("(other)");
    expect(aiRobotPath("")).toBe("(other)");
  });

  it("gives the same answer when it reads its own answer", () => {
    for (const path of ["/glossary/desire", "/report/abc", "(other)", "/"]) {
      expect(aiRobotPath(aiRobotPath(path))).toBe(aiRobotPath(path));
    }
  });
});
