/**
 * Read a page the way a crawler that runs no JavaScript does (GPTBot, ClaudeBot): the raw HTML,
 * with its tags dropped and nothing put in their place. e2e/crawler-tags.spec.ts uses these on
 * every page in the sitemap; __tests__/e2e/crawl-html.test.ts tests them.
 *
 * Plain functions with no Playwright import, so vitest can run them too.
 */

/** Text a crawler never reads as the page: comments, scripts and styles. */
const NOT_CONTENT = /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi;

/** The inner HTML of every <h1> on the page. A page should have exactly one. */
export function mainHeadings(html: string): string[] {
  return [...html.replace(NOT_CONTENT, "").matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(
    (m) => m[1]!
  );
}

/**
 * Where two words meet at a line break or a block with no space between them: "your<br/>desire"
 * reads as "yourdesire" once the tags are dropped. A <span> is never flagged, because a heading
 * that animates letter by letter puts one around each letter and keeps real spaces between words.
 */
const BREAKING_TAG =
  /<\/?(?:br|div|p|li|ul|ol|h[1-6]|section|article|header|footer|main|nav|aside|blockquote|figure|figcaption|table|tr|td|th|dl|dt|dd|hr)\b/i;

export function gluedWords(innerHtml: string): string[] {
  return [...innerHtml.matchAll(/([\p{L}\p{N}]+)((?:<[^>]*>)+)(?=([\p{L}\p{N}]+))/gu)]
    .filter((m) => BREAKING_TAG.test(m[2]!))
    .map((m) => `${m[1]}${m[2]}${m[3]}`);
}

/** The production site's hosts: a link written with one of them is a link to this site too. */
const SITE_HOSTS = new Set(["loveiq.org", "www.loveiq.org"]);

/** "/about/" and "/about" are one page; "/" stays the home page. */
const normalPath = (pathname: string) => pathname.replace(/\/+$/, "") || "/";

/**
 * The pages of this site that a page links to, as paths without query or hash, its own path left
 * out: what a crawler follows from it.
 */
export function linkedPaths(html: string, pageUrl: string): Set<string> {
  const page = new URL(pageUrl);
  const own = normalPath(page.pathname);
  const paths = new Set<string>();
  const anchors = html
    .replace(NOT_CONTENT, "")
    .matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi);
  for (const m of anchors) {
    const href = (m[1] ?? m[2] ?? m[3] ?? "").replace(/&amp;/g, "&");
    let url: URL;
    try {
      url = new URL(href, page);
    } catch {
      continue;
    }
    const sameSite =
      url.origin === page.origin || (url.protocol === "https:" && SITE_HOSTS.has(url.hostname));
    if (!sameSite) continue;
    const path = normalPath(url.pathname);
    if (path !== own) paths.add(path);
  }
  return paths;
}
