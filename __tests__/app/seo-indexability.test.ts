import { readFileSync } from "node:fs";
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

  it.each(LEGAL_ROUTES)("/%s declares a self-referencing canonical", (route) => {
    expect(read(route)).toMatch(new RegExp(`canonical:\\s*\`\\$\\{siteUrl\\}/${route}\``));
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
