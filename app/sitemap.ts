import type { MetadataRoute } from "next";
import { GLOSSARY_REVISED, glossaryTerms } from "@/data/glossary-data";
import { siteUrl } from "@shared/seo/site-url";

// The home page is written as Next prints its canonical, the bare address. With or without the
// slash it is the same URL; one spelling keeps the sitemap and the canonical exactly equal, which
// is what e2e/crawler-tags.spec.ts compares.
const pageUrl = (path: string) => (path === "/" ? siteUrl : `${siteUrl}${path}`);

// Each page carries the day its own content last changed: its text, its links, its structured
// data, its title or its description. Parts every page shares (header, footer, cookie banner,
// the company markup in the root layout) don't count, and neither do the share tags, the
// canonical, style-only edits or refactors that print the same page. Otherwise every page would
// move together on every release, and search engines trust lastmod only while it stays accurate.
// Change a page's content, change its date here in the same PR. The next production deploy tells
// IndexNow which dates moved (scripts/indexnow.mjs).
type Page = { path: string; lastModified: string };

const corePages: Page[] = [{ path: "/", lastModified: "2026-12-04" }];

// A term's lastmod is its own `updated` day, or the glossary's last full revision.
const termLastModified = (term: { updated?: string }) => term.updated ?? GLOSSARY_REVISED;
const later = (a: string, b: string) => (a > b ? a : b);
const newestTermDay = glossaryTerms.map(termLastModified).reduce(later, GLOSSARY_REVISED);

// /survey and /report are intentionally excluded — disallowed in robots.ts.
// Mira, the AI coach: its chat (indexed since 3 Dec 2026). Its body confidence guide is left out:
// while it sells, only a buyer reads it (Mark, 8 Dec 2026) and everyone else, a crawler too, is
// redirected to its landing page.
const mainPages: Page[] = [
  { path: "/about", lastModified: "2026-07-05" },
  // The index lists every term, so a term's edit changes it too.
  { path: "/glossary", lastModified: later("2026-12-04", newestTermDay) },
  { path: "/trust-zone", lastModified: "2026-11-05" },
  { path: "/mira", lastModified: "2026-12-03" },
];

// Legal pages are indexable on purpose: they are original text, people search
// for them by name, and an accessible privacy policy / terms set is a trust
// signal for a site that takes payments and handles sensitive data. They sit at
// a low priority so they never compete with real content.
const legalPages: Page[] = [
  { path: "/privacy-policy", lastModified: "2026-12-06" },
  { path: "/terms-of-use", lastModified: "2026-11-20" },
  { path: "/terms-and-conditions", lastModified: "2026-11-20" },
  { path: "/digital-content-terms", lastModified: "2026-11-20" },
  { path: "/medical-disclaimer", lastModified: "2026-11-20" },
  { path: "/cookies", lastModified: "2026-12-04" },
  { path: "/imprint", lastModified: "2026-10-29" },
];

type ChangeFrequency = NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;

const entriesFor = (pages: Page[], changeFrequency: ChangeFrequency, priority: number) =>
  pages.map(({ path, lastModified }) => ({
    url: pageUrl(path),
    lastModified,
    changeFrequency,
    priority,
  }));

export default function sitemap(): MetadataRoute.Sitemap {
  const glossaryEntries = glossaryTerms.map((term) => ({
    url: `${siteUrl}/glossary/${term.slug}`,
    lastModified: termLastModified(term),
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }));

  return [
    ...entriesFor(corePages, "weekly", 1.0),
    ...entriesFor(mainPages, "monthly", 0.8),
    ...entriesFor(legalPages, "yearly", 0.3),
    ...glossaryEntries,
  ];
}
