import { afterEach, describe, expect, it, vi } from "vitest";
import type * as GlossaryData from "@/data/glossary-data";

// A sitemap date is a calendar day, YYYY-MM-DD, that names a real day. 2026-02-30 and 2026-13-01
// fail here instead of throwing.
function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

// sitemap.ts reads NEXT_PUBLIC_SITE_URL when the module loads, so each case re-imports it.
async function loadSitemap(siteUrl = "https://www.loveiq.org") {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", siteUrl);
  return (await import("@/app/sitemap")).default;
}

async function sitemapFor(siteUrl: string): Promise<string[]> {
  return (await loadSitemap(siteUrl))().map((entry) => entry.url);
}

// The sitemap built from these terms in place of the real glossary, as url → lastmod.
async function sitemapWithTerms(terms: Array<{ slug: string; updated?: string }>) {
  vi.doMock("@/data/glossary-data", async (importOriginal) => ({
    ...(await importOriginal<typeof GlossaryData>()),
    glossaryTerms: terms,
  }));
  const entries = (await loadSitemap())();
  return new Map(entries.map(({ url, lastModified }) => [url, lastModified]));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.doUnmock("@/data/glossary-data");
});

describe("sitemap.xml", () => {
  it("lists the home page as the bare site address, as its canonical prints it", async () => {
    // Next prints a root canonical as the bare origin. The root with a slash is the same URL,
    // but one spelling keeps the sitemap and the canonical exactly equal.
    const urls = await sitemapFor("https://www.loveiq.org");
    expect(urls[0]).toBe("https://www.loveiq.org");
  });

  it("never ends a URL in a slash or doubles one, even when the env var ends in one", async () => {
    const urls = await sitemapFor("https://www.loveiq.org/");
    expect(urls.filter((url) => url.endsWith("/"))).toEqual([]);
    expect(urls.filter((url) => url.slice("https://".length).includes("//"))).toEqual([]);
    expect(urls).toContain("https://www.loveiq.org/about");
  });
});

// Search engines trust lastmod only while it stays accurate: a date that moves with every
// deploy, unchanged page or not, teaches them to ignore it.
describe("lastmod", () => {
  it("gives every page the same date on every run", async () => {
    const sitemap = await loadSitemap();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    const first = sitemap();
    vi.setSystemTime(new Date("2027-06-01T12:00:00Z"));
    const second = sitemap();
    expect(second).toEqual(first);
  });

  it("dates every page with a calendar day, never the future", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const notADay = (await loadSitemap())()
      .filter(({ lastModified }) => !isCalendarDay(lastModified) || lastModified > today)
      .map(({ url, lastModified }) => `${url}: ${String(lastModified)}`);
    expect(notADay).toEqual([]);
  });
});

describe("glossary lastmod", () => {
  it("dates a term by its updated day, and the glossary index by the newest term", async () => {
    const lastmod = await sitemapWithTerms([
      { slug: "a-term", updated: "2026-12-05" },
      { slug: "b-term" },
    ]);
    expect(lastmod.get("https://www.loveiq.org/glossary/a-term")).toBe("2026-12-05");
    expect(lastmod.get("https://www.loveiq.org/glossary/b-term")).toBe("2026-11-03");
    expect(lastmod.get("https://www.loveiq.org/glossary")).toBe("2026-12-05");
  });

  it("keeps the index's own date while no term is newer", async () => {
    const lastmod = await sitemapWithTerms([{ slug: "a-term" }, { slug: "b-term" }]);
    expect(lastmod.get("https://www.loveiq.org/glossary")).toBe("2026-12-04");
  });
});
