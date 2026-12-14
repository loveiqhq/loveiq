/**
 * Where an untagged visit came from, by the referring site's host: the rules classifySource
 * applies and the info cards' queries spell out. Regular expressions that Postgres (`~`),
 * ClickHouse (`match`) and JavaScript read the same way; our own sites (OWN_HOST) are never a
 * referrer (the tracker and the PostHog reader drop them).
 */

/**
 * Search engines: Google in every country and its Android app, Bing, DuckDuckGo, Ecosia, Qwant,
 * Startpage, Yandex, Yahoo search and Brave Search. Gmail on the web opens links through
 * google.com, so an untagged click in an email read there looks like organic search.
 */
export const SEARCH_HOST = String.raw`^(www\.)?google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$|^com\.google\.android\.googlequicksearchbox$|(^|\.)(bing\.com|duckduckgo\.com|ecosia\.org|qwant\.com|startpage\.com|ya\.ru|yandex\.[a-z.]+)$|(^|\.)search\.yahoo\.(com|co\.jp|[a-z]{2})$|^search\.brave\.com$`;

/**
 * AI assistants, as their own pages link out. DeepSeek, Grok, Meta AI and Mistral's Le Chat from
 * 4 Dec 2026 (GEO phase 1): their visits read as Referral before.
 */
export const AI_HOST = String.raw`(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|copilot\.com|claude\.ai|deepseek\.com|grok\.com|meta\.ai|mistral\.ai)$`;

/**
 * Email: the Gmail app, webmail (mail., email., webmail. hosts, Outlook, iCloud) and the link
 * checkers mail providers send clicks through (GMX and web.de, Mimecast).
 */
export const EMAIL_HOST = String.raw`^com\.google\.android\.gm$|^(mail|email|webmail)\.|(^|\.)(outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|icloud\.com|temp-mail\.org|ui-deref\.de|deref-gmx\.net|deref-web\.de|mimecastprotect\.com)$`;

/** Social sites and messengers, on the web or as their Android apps (com.facebook.katana). */
export const SOCIAL_HOST = String.raw`(^|\.)(facebook|instagram|telegram|whatsapp|linkedin|reddit|tiktok|pinterest|youtube|threads|twitter)\.|^(t\.co|x\.com|t\.me|lnkd\.in)$`;

/**
 * The tags' names, as classifySource reads utm_source (and utm_medium): our own probes, AI
 * assistants, paid media, Meta's names for itself, and search engines tagged organic.
 */
/** Our own test traffic: probes and verification runs tag themselves. */
export const TEST_SOURCES = new Set([
  "prod-verification",
  "prod-e2e-check",
  "staging-e2e-check",
  "verify",
]);
export const AI_SOURCES = new Set([
  "chatgpt.com",
  "chatgpt",
  "chat.openai.com",
  "openai",
  "perplexity",
  "perplexity.ai",
  "gemini",
  "gemini.google.com",
  "copilot",
  "copilot.com",
  "copilot.microsoft.com",
  "claude.ai",
]);
export const PAID_MEDIA = new Set(["cpc", "ppc", "paid", "ads"]);
/** Meta's names for itself, its {{site_source_name}} values (fb, ig, msg, an) among them. */
export const META_SOURCES = new Set([
  "facebook",
  "instagram",
  "meta",
  "fb",
  "ig",
  "messenger",
  "msg",
  "an",
  "audience_network",
  "audiencenetwork",
  "audience-network",
]);
export const META_PAID_MEDIA = new Set([...PAID_MEDIA, "paid_social", "paidsocial", "cpm"]);
export const SEARCH_SOURCES = new Set([
  "google",
  "bing",
  "duckduckgo",
  "yahoo",
  "ecosia",
  "yandex",
  "brave",
]);

/** Our own sites: a visit from one of them has no referrer of its own. */
export const OWN_HOST = String.raw`(^|\.)(loveiq\.org|stripe\.com)$`;

/**
 * Our redirect domains (infra/lib/config.ts redirectDomains, production's). A visit-log row one of
 * them referred is a hop through it, not a person's visit: 764 on 4-11 Dec 2026, none followed by
 * a survey step. ap_facts leaves them out (20261213003000), and so does every card's query.
 */
export const REDIRECT_HOSTS = [
  "loveiq.org",
  "loveiq.de",
  "www.loveiq.de",
  "myloveiq.org",
  "www.myloveiq.org",
  "tryloveiq.com",
  "www.tryloveiq.com",
  "loveiqreport.com",
  "www.loveiqreport.com",
];

/** A visit-log row no redirect domain referred, in SQL (`col`: its referrer_host, as the query names it). */
export const notRedirected = (col = "referrer_host") =>
  `coalesce(${col}, '') NOT IN (${REDIRECT_HOSTS.map((h) => `'${h}'`).join(", ")})`;

/** A rule as it is written inside a HogQL string, where a backslash escapes. */
export const inHogql = (re: string) => re.replaceAll("\\", "\\\\");
