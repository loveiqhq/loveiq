import type { MetadataRoute } from "next";
import { getAllSlugs } from "@/data/glossary-data";
import { siteUrl } from "@shared/seo/site-url";

// The home page is written as Next prints its canonical, the bare address. With or without the
// slash it is the same URL; one spelling keeps the sitemap and the canonical exactly equal, which
// is what e2e/crawler-tags.spec.ts compares.
const pageUrl = (path: string) => (path === "/" ? siteUrl : `${siteUrl}${path}`);

const coreRoutes = ["/"];

// /survey and /report are intentionally excluded — disallowed in robots.ts.
// Mira, the AI coach: its chat and its body confidence guide (indexed since 3 Dec 2026).
const mainRoutes = ["/about", "/glossary", "/trust-zone", "/mira", "/mira/guide"];

// Legal pages are indexable on purpose: they are original text, people search
// for them by name, and an accessible privacy policy / terms set is a trust
// signal for a site that takes payments and handles sensitive data. They sit at
// a low priority so they never compete with real content.
const legalRoutes = [
  "/privacy-policy",
  "/terms-of-use",
  "/terms-and-conditions",
  "/digital-content-terms",
  "/medical-disclaimer",
  "/cookies",
  "/imprint",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const siteLastModified = new Date();

  const coreEntries = coreRoutes.map((path) => ({
    url: pageUrl(path),
    lastModified: siteLastModified,
    changeFrequency: "weekly" as const,
    priority: 1.0,
  }));

  const mainEntries = mainRoutes.map((path) => ({
    url: pageUrl(path),
    lastModified: siteLastModified,
    changeFrequency: "monthly" as const,
    priority: 0.8,
  }));

  const legalEntries = legalRoutes.map((path) => ({
    url: pageUrl(path),
    lastModified: siteLastModified,
    changeFrequency: "yearly" as const,
    priority: 0.3,
  }));

  // The day the term pages' content last changed. Google uses lastmod only while it
  // stays accurate, so bump it with real content edits, not on every deploy.
  // 2026-11-03: the template card left every page; filler examples and duplicates went.
  const glossaryLastModified = new Date("2026-11-03");

  const glossaryEntries = getAllSlugs().map((slug) => ({
    url: `${siteUrl}/glossary/${slug}`,
    lastModified: glossaryLastModified,
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }));

  return [...coreEntries, ...mainEntries, ...legalEntries, ...glossaryEntries];
}
