/**
 * The AI robots: the crawlers that read pages to train AI models or to ground their answers,
 * and the fetchers an assistant sends when a person asks it about a page. proxy.ts counts their
 * fetches per page and day (ai_robot_fetch), the GEO signal no search console shows: which
 * pages the AI tools read, and how often.
 *
 * Every one is also a bot (BOT_UA_REGEX, held to it in tests): none is ever counted as a visit.
 * Search engines' own crawlers (Googlebot, bingbot) are not here: Search Console and Bing
 * Webmaster Tools count those.
 */
export const AI_ROBOTS: ReadonlyArray<readonly [name: string, token: string]> = [
  // OpenAI: training, ChatGPT search, and a page a person asked ChatGPT about.
  ["GPTBot", "gptbot"],
  ["OAI-SearchBot", "oai-searchbot"],
  ["ChatGPT-User", "chatgpt-user"],
  // Anthropic: training, Claude's search, and a page a person asked Claude about.
  ["ClaudeBot", "claudebot"],
  ["Claude-SearchBot", "claude-searchbot"],
  ["Claude-User", "claude-user"],
  // Perplexity: its index, and a page a person asked it about.
  ["PerplexityBot", "perplexitybot"],
  ["Perplexity-User", "perplexity-user"],
  ["MistralAI-User", "mistralai-user"],
  ["DuckAssistBot", "duckassistbot"],
  // Meta AI: training, and a page a person asked it about.
  ["meta-externalagent", "meta-externalagent"],
  ["meta-externalfetcher", "meta-externalfetcher"],
  // Siri, Alexa, ByteDance's models and Common Crawl (the open crawl most models train on).
  ["Applebot", "applebot"],
  ["Amazonbot", "amazonbot"],
  ["Bytespider", "bytespider"],
  ["CCBot", "ccbot"],
];

/** The AI robot a user agent names, by AI_ROBOTS's name; null for anyone else. */
export function aiRobotOf(userAgent: string | null): string | null {
  const ua = (userAgent ?? "").toLowerCase();
  if (!ua) return null;
  for (const [name, token] of AI_ROBOTS) if (ua.includes(token)) return name;
  return null;
}

/**
 * Pages whose path names one reader (a report's token, an answer to the feedback email) or a
 * step of a flow: an AI robot's fetch of one is counted under the prefix only, so the table
 * never stores a token. Rules are prefixes, as in robots.txt: /report covers the preview pages.
 */
export const PRIVATE_PREFIXES = [
  "/report",
  "/libido-blueprint",
  "/why",
  "/survey",
  "/checkout",
  "/login",
  "/admin",
  "/api",
  "/jarvis",
  "/mira",
];

/** A path that is plainly a page's: letters, digits and . _ ~ - between slashes. */
const PAGE_PATH = /^\/[A-Za-z0-9._~\-/]{0,119}$/;

/** A path as an AI robot's fetch of it is counted: see PRIVATE_PREFIXES; anything odd is (other). */
export function aiRobotPath(pathname: string): string {
  for (const prefix of PRIVATE_PREFIXES) {
    if (pathname === prefix) return prefix;
    if (pathname.startsWith(prefix)) return `${prefix}/*`;
  }
  if (!PAGE_PATH.test(pathname) || pathname.includes("..") || pathname.includes("//")) {
    return "(other)";
  }
  return pathname;
}
