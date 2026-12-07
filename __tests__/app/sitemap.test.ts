import { afterEach, describe, expect, it, vi } from "vitest";

// sitemap.ts reads NEXT_PUBLIC_SITE_URL when the module loads, so each case re-imports it.
async function sitemapFor(siteUrl: string): Promise<string[]> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", siteUrl);
  return (await import("@/app/sitemap")).default().map((entry) => entry.url);
}

afterEach(() => {
  vi.unstubAllEnvs();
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
