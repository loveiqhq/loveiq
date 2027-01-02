import type { MetadataRoute } from "next";
import { siteUrl } from "@shared/seo/site-url";

// Paths every crawler should skip, search engines excepted (see below):
//   /api/      — server-side endpoints with no public content
//   /admin     — internal, auth-gated dashboard (no public content, save crawl budget)
//   /report    — per-user reports (token-protected, no SEO/training value)
//   /survey    — interactive UX flow, indexable rendering would be misleading
//   /checkout  — transactional flow, no SEO value
//   /login     — auth/staging gate, no SEO value
//   /why       — one reader's answer to the unlock-feedback email, reached only from it
const SHARED_DISALLOW = [
  "/api/",
  "/admin",
  "/report",
  "/survey",
  "/checkout",
  "/login",
  "/why",
  "/email-preferences",
];

// Google and Bing may fetch the private pages above, and only so they can read each page's
// noindex. A page robots.txt blocks is never fetched, so its noindex is never seen, and Google
// can still list the bare URL from a link ("Indexed, though blocked by robots.txt"). Every page
// whose path starts with one of them (rules are prefixes: /report covers /report-v4-preview)
// carries the noindex; __tests__/app/private-pages.test.ts holds them to it.
// The report's data comes from /api/report, which stays closed, as does the dashboard.
const SEARCH_ENGINE_USER_AGENTS = ["Googlebot", "Bingbot"];
const SEARCH_ENGINE_DISALLOW = ["/api/", "/admin"];

// Google's ad crawlers ignore "*", so they are named. They check the pages our ads lead to, and
// stay out of every page that belongs to one reader. /survey stays open to them: an ad or the
// landing test can lead there, and Google disapproves an ad whose page its crawler may not fetch.
const AD_CRAWLER_USER_AGENTS = [
  "AdsBot-Google",
  "AdsBot-Google-Mobile",
  "AdsBot-Google-Mobile-Apps",
  "Mediapartners-Google",
];
const AD_CRAWLER_DISALLOW = ["/report", "/checkout", "/why", "/email-preferences"];

// Explicit allowlist for the major AI-training and AI-search crawlers, so
// our policy toward them is intentional rather than defaulted-to via the `*`
// wildcard. Each gets the same disallow set as everyone else. The search
// crawlers and the fetchers a person's question sends (OAI-SearchBot,
// Claude-SearchBot, Claude-User, Perplexity-User) joined on 4 Dec 2026 (GEO
// phase 1); proxy.ts counts their fetches per page (shared/http/ai-robot.ts).
const AI_USER_AGENTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "Google-Extended",
  "PerplexityBot",
  "Perplexity-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "meta-externalagent",
  "CCBot",
  "Applebot",
];

export default function robots(): MetadataRoute.Robots {
  // siteUrl comes with trailing slashes trimmed (shared/seo/site-url.ts), so
  // "https://www.loveiq.org/" still counts as production. Without the trim, that one
  // character would serve "Disallow: /" to every crawler.
  const isProduction = siteUrl === "https://www.loveiq.org";

  if (!isProduction) {
    // Staging / dev: keep the whole site closed to crawlers.
    return {
      rules: { userAgent: "*", disallow: "/" },
    };
  }

  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: SHARED_DISALLOW },
      ...SEARCH_ENGINE_USER_AGENTS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: SEARCH_ENGINE_DISALLOW,
      })),
      ...AD_CRAWLER_USER_AGENTS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: AD_CRAWLER_DISALLOW,
      })),
      ...AI_USER_AGENTS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: SHARED_DISALLOW,
      })),
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
