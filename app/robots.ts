import type { MetadataRoute } from "next";

// Trailing slashes trimmed: "https://www.loveiq.org/" must still count as production
// below. Without the trim, that one character would serve "Disallow: /" to every crawler.
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.loveiq.org").replace(/\/+$/, "");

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
      ...AI_USER_AGENTS.map((userAgent) => ({
        userAgent,
        allow: "/",
        disallow: SHARED_DISALLOW,
      })),
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
