import { test, expect, type APIRequestContext } from "@playwright/test";

import { gluedWords, linkedPaths, mainHeadings } from "./crawl-html";

/**
 * What a crawler that runs no JavaScript reads on every page in the sitemap.
 *
 * GPTBot and ClaudeBot take the raw HTML. Next.js renders metadata into <head> up front only for
 * the bots on its own list (HTML_LIMITED_BOT_UA_RE), and neither is on it, so only the built site
 * can show what they get. Each page must name itself (its canonical and og:url are its own address),
 * carry a title and description no other page has, and keep its title and canonical inside <head>.
 * It must also have one main heading that reads as words, and a link from another page, so a
 * crawler can find it (GEO/SEO phase 1, the new-page skill, December 2026).
 *
 * Until December 2026 the legal pages' link previews showed the home page's address and title,
 * inherited from the root layout, and the 404 page named the home page as its canonical.
 *
 * Desktop Chrome only: the crawl reads raw HTML, so one browser project is enough. Local builds
 * only: on a deployed site every GPTBot request here would count as a robot fetch (proxy.ts).
 */

const GPTBOT_UA =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)";
const CLAUDEBOT_UA =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)";

interface Tags {
  head: string | null;
  title: string | null;
  canonicals: string[];
  description: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  ogUrl: string | null;
  twitterTitle: string | null;
}

/** The fields no two pages may share, with the tag each one comes from. */
const OWN_FIELDS = [
  ["title", "title"],
  ["description", "description"],
  ["ogTitle", "og:title"],
  ["ogDescription", "og:description"],
  ["twitterTitle", "twitter:title"],
] as const;

const canonicalsIn = (html: string) =>
  [...html.matchAll(/<link rel="canonical" href="([^"]*)"/g)].map((m) => m[1]!);

const metaIn = (html: string, name: string) =>
  html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1] ?? null;

function tagsOf(html: string): Tags {
  const end = html.indexOf("</head>");
  const head = end === -1 ? null : html.slice(0, end);
  return {
    head,
    // Searched inside <head> only: icons in the body carry <title> elements of their own.
    title: head?.match(/<title>([^<]*)<\/title>/)?.[1] ?? null,
    canonicals: canonicalsIn(html),
    description: metaIn(html, "description"),
    ogTitle: metaIn(html, "og:title"),
    ogDescription: metaIn(html, "og:description"),
    ogUrl: metaIn(html, "og:url"),
    twitterTitle: metaIn(html, "twitter:title"),
  };
}

async function sitemapUrls(request: APIRequestContext): Promise<string[]> {
  const response = await request.get("/sitemap.xml");
  await expect(response).toBeOK();
  return [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
}

/** The path to request on the test server: the sitemap's addresses carry the site's own origin. */
const pathOf = (loc: string) => {
  const { pathname, search } = new URL(loc);
  return pathname + search;
};

async function inBatches<T, R>(
  items: readonly T[],
  size: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    results.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return results;
}

async function crawl(request: APIRequestContext, userAgent: string) {
  const locs = await sitemapUrls(request);
  return inBatches(locs, 6, async (loc) => {
    const response = await request.get(pathOf(loc), { headers: { "user-agent": userAgent } });
    const html = await response.text();
    return { loc, status: response.status(), tags: tagsOf(html), html };
  });
}

/**
 * Pages that can't pass a check below yet, by path, each with its reason. A listed page that
 * passes, or that the sitemap no longer lists, fails the test until it comes off its list. Nothing
 * here stops an entry being added, so a new one is a review finding: new pages pass these checks.
 */
const HEADING_EXCEPTIONS = new Map<string, string>([
  [
    "/",
    "The hero's two <br>s glue 'Determine Your' and 'Sexual Personality'. A space before each is " +
      "invisible, but the home page is in the landing-page test until 18 Dec 2026, so it waits.",
  ],
]);
const LINK_EXCEPTIONS = new Map<string, string>([
  [
    "/mira",
    "Mira's chat is indexed (3 Dec 2026), but only Mira's own private pages link to it. A link " +
      "from the menu or the footer is a visible change, so it waits for the design (14 Dec 2026).",
  ],
]);

/** Listed paths the crawl never reached: an entry outlives its page and would excuse a new one. */
const notCrawled = (exceptions: Map<string, string>, pages: { loc: string }[]) => {
  const crawled = new Set(pages.map(({ loc }) => pathOf(loc)));
  return [...exceptions.keys()].filter((path) => !crawled.has(path));
};

test.describe("What crawlers read", () => {
  test.beforeEach(({ baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "Desktop Chrome", "The crawl runs on Desktop Chrome only");
    const host = new URL(baseURL ?? "http://localhost").hostname;
    test.skip(
      host !== "localhost" && host !== "127.0.0.1",
      "As GPTBot the crawl would count robot fetches on a deployed site"
    );
  });

  test("the sitemap lists the pages to check, with no trailing slashes", async ({ request }) => {
    const locs = await sitemapUrls(request);
    const paths = locs.map((loc) => new URL(loc).pathname);
    const problems: string[] = [];

    // Mira's chat, not its guide: the guide opens only for buyers (Mark, 8 Dec 2026), so it left
    // the sitemap, and everyone else, a crawler too, is redirected to its noindex landing page.
    for (const path of ["/", "/about", "/privacy-policy", "/imprint", "/mira"]) {
      if (!paths.includes(path)) problems.push(`${path} is missing from the sitemap`);
    }
    if (!paths.includes("/glossary/aftercare")) problems.push("/glossary/aftercare is missing");
    for (const loc of locs) {
      if (loc.endsWith("/")) problems.push(`${loc} ends in a slash`);
      if (loc.replace(/^https?:\/\//, "").includes("//")) problems.push(`${loc} doubles a slash`);
    }

    expect(problems).toEqual([]);
  });

  test("every page names itself and has its own title and description", async ({ request }) => {
    test.setTimeout(300_000);
    const pages = await crawl(request, GPTBOT_UA);
    const problems: string[] = [];

    for (const { loc, status, tags } of pages) {
      if (status !== 200) problems.push(`${loc}: status ${status}`);
      if (tags.canonicals.length !== 1 || tags.canonicals[0] !== loc) {
        problems.push(`${loc}: canonical ${JSON.stringify(tags.canonicals)}`);
      }
      if (tags.ogUrl !== loc) problems.push(`${loc}: og:url ${tags.ogUrl}`);
      for (const [field, tag] of OWN_FIELDS) {
        if (!tags[field])
          problems.push(`${loc}: no ${tag}${field === "title" ? " in <head>" : ""}`);
      }
      if (canonicalsIn(tags.head ?? "").length === 0) {
        problems.push(`${loc}: canonical not inside <head>`);
      }
    }

    for (const [field, tag] of OWN_FIELDS) {
      const pagesByValue = new Map<string, string[]>();
      for (const { loc, tags } of pages) {
        const value = tags[field];
        if (value) pagesByValue.set(value, [...(pagesByValue.get(value) ?? []), pathOf(loc)]);
      }
      for (const [value, paths] of pagesByValue) {
        if (paths.length > 1) problems.push(`${tag} "${value}" is on ${paths.join(", ")}`);
      }
    }

    expect(problems).toEqual([]);
  });

  test("ClaudeBot finds the title and the canonical inside <head> too", async ({ request }) => {
    test.setTimeout(300_000);
    const pages = await crawl(request, CLAUDEBOT_UA);
    const problems: string[] = [];

    for (const { loc, status, tags } of pages) {
      if (status !== 200) problems.push(`${loc}: status ${status}`);
      if (!tags.title) problems.push(`${loc}: no title inside <head>`);
      const inHead = canonicalsIn(tags.head ?? "");
      if (inHead.length !== 1 || inHead[0] !== loc) {
        problems.push(`${loc}: canonical inside <head> ${JSON.stringify(inHead)}`);
      }
    }

    expect(problems).toEqual([]);
  });

  test("a filtered glossary link names the plain glossary as canonical", async ({ request }) => {
    const glossary = (await sitemapUrls(request)).find((loc) => pathOf(loc) === "/glossary");
    expect(glossary).toBeTruthy();

    const response = await request.get("/glossary?q=aftercare", {
      headers: { "user-agent": GPTBOT_UA },
    });
    await expect(response).toBeOK();
    expect(tagsOf(await response.text()).canonicals).toEqual([glossary]);
  });

  test("a wrong address answers 404 with no canonical and no address", async ({ request }) => {
    // A 404 shows at every address that doesn't exist, so it names none as its own.
    const problems: string[] = [];

    // Mira's addresses have a not-found page of their own (app/mira/not-found.tsx).
    for (const path of ["/no-such-page", "/glossary/no-such-term", "/mira/no-such-page"]) {
      const response = await request.get(path, { headers: { "user-agent": GPTBOT_UA } });
      const tags = tagsOf(await response.text());
      if (response.status() !== 404) problems.push(`${path}: status ${response.status()}`);
      if (tags.canonicals.length > 0) {
        problems.push(`${path}: canonical ${JSON.stringify(tags.canonicals)}`);
      }
      if (tags.ogUrl !== null) problems.push(`${path}: og:url ${tags.ogUrl}`);
      // Its link preview is the 404's own, never the home page's.
      if (!/^Page not found \| LoveIQ$/i.test(tags.title ?? "")) {
        problems.push(`${path}: title ${tags.title}`);
      }
      if (tags.ogTitle !== tags.title) problems.push(`${path}: og:title ${tags.ogTitle}`);
      if (tags.twitterTitle !== tags.title) {
        problems.push(`${path}: twitter:title ${tags.twitterTitle}`);
      }
    }

    expect(problems).toEqual([]);
  });

  test("every page has one main heading, and it reads as words", async ({ request }) => {
    // Search engines and AI answers take a page's topic from its <h1>. A crawler drops the tags
    // without putting a space in their place, so "your<br/>desire" reaches it as "yourdesire".
    // This reads the HTML, not the CSS: words parted only by spans and a gap or margin pass here,
    // so the skill and the reviewer agent check those in the code.
    test.setTimeout(300_000);
    const pages = await crawl(request, GPTBOT_UA);
    const problems: string[] = [];

    for (const { loc, html } of pages) {
      const headings = mainHeadings(html);
      const found = [
        ...(headings.length === 1 ? [] : [`${headings.length} <h1> tags`]),
        ...headings.flatMap(gluedWords).map((glued) => `the <h1> glues "${glued}"`),
      ];
      const path = pathOf(loc);
      if (HEADING_EXCEPTIONS.has(path)) {
        if (found.length === 0) problems.push(`${path} passes now: take it off HEADING_EXCEPTIONS`);
        continue;
      }
      problems.push(...found.map((problem) => `${loc}: ${problem}`));
    }
    for (const path of notCrawled(HEADING_EXCEPTIONS, pages)) {
      problems.push(`${path} is not in the sitemap: take it off HEADING_EXCEPTIONS`);
    }

    expect(problems).toEqual([]);
  });

  test("every page in the sitemap is linked from another page", async ({ request }) => {
    // A crawler finds a page by following links. One that only the sitemap names is found late,
    // and counts for little.
    test.setTimeout(300_000);
    const pages = await crawl(request, GPTBOT_UA);
    const linked = new Set(pages.flatMap(({ loc, html }) => [...linkedPaths(html, loc)]));
    const problems: string[] = [];

    for (const { loc } of pages) {
      const path = pathOf(loc);
      if (path === "/") continue;
      if (LINK_EXCEPTIONS.has(path)) {
        if (linked.has(path)) problems.push(`${path} passes now: take it off LINK_EXCEPTIONS`);
        continue;
      }
      if (!linked.has(path)) problems.push(`${loc}: no other page in the sitemap links to it`);
    }
    for (const path of notCrawled(LINK_EXCEPTIONS, pages)) {
      problems.push(`${path} is not in the sitemap: take it off LINK_EXCEPTIONS`);
    }

    expect(problems).toEqual([]);
  });
});
