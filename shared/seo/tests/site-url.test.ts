import { afterEach, describe, expect, it, vi } from "vitest";

// site-url.ts reads NEXT_PUBLIC_SITE_URL when the module loads, so each case re-imports it.
async function siteUrlFor(value: string): Promise<string> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", value);
  return (await import("@shared/seo/site-url")).siteUrl;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("siteUrl", () => {
  it("falls back to the production address when the variable is empty", async () => {
    expect(await siteUrlFor("")).toBe("https://www.loveiq.org");
  });

  it("trims trailing slashes, so `${siteUrl}/path` never doubles one", async () => {
    expect(await siteUrlFor("https://staging.loveiq.org//")).toBe("https://staging.loveiq.org");
  });

  it("trims stray whitespace, as the production-analytics gate does", async () => {
    // A pasted value with a newline would otherwise put "\n" into every canonical, and robots.ts
    // would read production as not production and tell every crawler "Disallow: /".
    expect(await siteUrlFor(" https://www.loveiq.org/\n")).toBe("https://www.loveiq.org");
  });

  it("keeps the address it is given, so staging and local builds name themselves", async () => {
    expect(await siteUrlFor("http://localhost:3142")).toBe("http://localhost:3142");
  });
});
