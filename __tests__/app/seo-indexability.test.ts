import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import sitemap from "@/app/sitemap";

// Noindex written out, or through the shared private-page metadata (shared/seo/private-page.ts;
// __tests__/app/private-pages.test.ts checks what those pages actually export).
const NOINDEX = /robots:\s*\{[^}]*index:\s*false|\.\.\.PRIVATE_PAGE_METADATA\b/;
const read = (route: string) =>
  readFileSync(path.join(process.cwd(), "app", route, "page.tsx"), "utf8");

// Indexable on purpose. These carry original text, people search for them by
// name, and a reachable privacy policy / terms set is a trust signal for a site
// that takes payments. They were noindex until 2026-08-18, which also put them
// in conflict with their own self-referencing canonical tag and showed up in
// Search Console as "Excluded by 'noindex' tag".
const LEGAL_ROUTES = [
  "privacy-policy",
  "terms-of-use",
  "terms-and-conditions",
  "digital-content-terms",
  "medical-disclaimer",
  "cookies",
  "imprint",
];

// Must stay out of the index: per-user, transactional or operator-only.
const PRIVATE_ROUTES = [
  "report",
  "report/[token]",
  "checkout",
  "checkout/return",
  "login",
  "admin/login",
  "admin/ap",
  // Pay to start: an ad's landing pages, sold to, never searched for, and their checkout status.
  "sexual-archetype",
  "sexual-archetype/initial",
  "sexual-archetype/checkout",
  // The Novelty and Play guide: a buyer's page (29 Dec 2026).
  "guides/novelty-and-play/read",
  "why",
  // Mira, the AI coach: its private pages, with link previews of their own. The chat and the guide
  // are indexed (MIRA_ROUTES below).
  "mira/start",
  "mira/home",
  "mira/settings",
  "mira/feedback",
  "mira/nudges",
  "mira/privacy",
];

describe("legal pages are indexable", () => {
  it.each(LEGAL_ROUTES)("/%s does not set noindex", (route) => {
    expect(read(route)).not.toMatch(NOINDEX);
  });

  // Through the shared helper (shared/seo/page-metadata.ts): its canonical, og:url, title and
  // description all name this page. e2e/crawler-tags.spec.ts checks what the built page sends.
  it.each(LEGAL_ROUTES)("/%s names itself through pageMetadata", (route) => {
    expect(read(route)).toMatch(new RegExp(`pageMetadata\\(\\{\\s*path:\\s*"/${route}"`));
  });

  it("lists every legal page in the sitemap", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    for (const route of LEGAL_ROUTES) expect(urls).toContain(`/${route}`);
  });
});

// Mira's chat and its body confidence guide are indexed (Eman, 3 Dec 2026: "whether /mira should
// show in Google yes"); its other pages stay private (PRIVATE_ROUTES).
const MIRA_ROUTES = ["mira", "mira/guide"];

describe("Mira's chat and guide are indexable", () => {
  it.each(MIRA_ROUTES)("/%s does not set noindex", (route) => {
    expect(read(route)).not.toMatch(NOINDEX);
  });

  it("lists the chat in the sitemap", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    expect(urls).toContain("/mira");
  });

  // Mark, 8 Dec 2026: the guide opens only for buyers. Everyone else, a crawler too, is sent to
  // its landing page, so the sitemap would list a page that only ever redirects.
  it("leaves the guide out of the sitemap, now that it opens only for buyers", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    expect(urls).not.toContain("/mira/guide");
  });
});

describe("private pages stay out of the index", () => {
  it.each(PRIVATE_ROUTES)("/%s sets noindex", (route) => {
    expect(read(route)).toMatch(NOINDEX);
  });

  it("keeps per-user and transactional routes out of the sitemap", () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname);
    for (const route of [
      "/report",
      "/survey",
      "/checkout",
      "/login",
      "/admin",
      "/sexual-archetype",
      "/sexual-archetype/initial",
      "/why",
    ]) {
      expect(urls).not.toContain(route);
    }
  });
});

// Every page the app serves, as its route ("" for the home page, "glossary/[slug]" for a term
// page) and its file. A "(group)" folder is not part of the URL.
function pageRoutes(): { route: string; file: string }[] {
  const appDir = path.join(process.cwd(), "app");
  return readdirSync(appDir, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "page.tsx")
    .map((file) => ({
      route: path
        .dirname(file)
        .split(path.sep)
        .filter((segment) => segment !== "." && !(segment.startsWith("(") && segment.endsWith(")")))
        .join("/"),
      file: path.join(appDir, file),
    }));
}

// "[...slug]" stands for one or more segments, "[slug]" for exactly one.
function routePattern(route: string): RegExp {
  const segments = route
    .split("/")
    .map((segment) =>
      segment.startsWith("[...")
        ? ".+"
        : segment.startsWith("[")
          ? "[^/]+"
          : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    );
  return new RegExp(`^/${segments.join("/")}$`);
}

// Of the routes that match one address, the one Next serves it from: a fixed segment beats
// "[slug]", which beats "[...slug]". So /mira/guide is mira/guide's, not mira/[...missing]'s.
const segmentRank = (segment: string) =>
  segment.startsWith("[...") ? 0 : segment.startsWith("[") ? 1 : 2;
function servingRoute(routes: string[]): string | undefined {
  return [...routes].sort((a, b) => {
    const ra = a.split("/").map(segmentRank);
    const rb = b.split("/").map(segmentRank);
    for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
      if (ra[i] !== rb[i]) return rb[i]! - ra[i]!;
    }
    return rb.length - ra.length;
  })[0];
}

// Pages outside the sitemap that set no noindex, each with its reason.
const NOT_LISTED = new Map([
  ["practice-preview", "404s on production: a preview for staging"],
  // Mark, 8 Dec 2026: only a buyer reads the guide. Everyone else, a crawler too, is redirected
  // to its landing page (/guides/body-confidence), so search never sees this page's tags.
  ["mira/guide", "buyers only: everyone else is redirected to its landing page"],
]);

describe("every page is either in the sitemap or kept out of search", () => {
  const pages = pageRoutes();
  const routes = pages.map((page) => page.route);
  const source = new Map(pages.map((page) => [page.route, readFileSync(page.file, "utf8")]));
  const listed = new Set(
    sitemap().map((entry) => {
      const pathname = new URL(entry.url).pathname;
      return servingRoute(routes.filter((route) => routePattern(route).test(pathname)));
    })
  );

  it("every address in the sitemap is served by a page", () => {
    const orphans = sitemap()
      .map((entry) => new URL(entry.url).pathname)
      // The home page's route is "", so look for undefined, not a falsy value.
      .filter(
        (pathname) =>
          servingRoute(routes.filter((route) => routePattern(route).test(pathname))) === undefined
      );
    expect(orphans).toEqual([]);
  });

  it("every page is in the sitemap, or sets noindex", () => {
    // The walk found the app's pages, so an empty result below means something.
    expect(routes).toEqual(
      expect.arrayContaining(["", "about", "imprint", "glossary/[slug]", "mira/guide"])
    );
    const problems = routes
      .filter(
        (route) => !listed.has(route) && !NOINDEX.test(source.get(route)!) && !NOT_LISTED.has(route)
      )
      .map(
        (route) =>
          `/${route}: add it to app/sitemap.ts (e2e/crawler-tags.spec.ts then checks its tags) or spread PRIVATE_PAGE_METADATA into its metadata`
      );
    expect(problems).toEqual([]);
  });

  it("no page in the sitemap sets noindex", () => {
    const noindexed = routes.filter(
      (route) => listed.has(route) && NOINDEX.test(source.get(route)!)
    );
    expect(noindexed.map((route) => `/${route}`)).toEqual([]);
  });
});
