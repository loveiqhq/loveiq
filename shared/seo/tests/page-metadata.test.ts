import type { Metadata } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";

// page-metadata.ts reads the site address when it loads: pin it, so every expected value below is
// a literal rather than something computed by the code under test.
async function load(): Promise<typeof import("@shared/seo/page-metadata")> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  return import("@shared/seo/page-metadata");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

// Metadata types openGraph and twitter as unions; these read back the fields the helper sets.
type OpenGraphFields = { title?: string; description?: string; url?: string; images?: unknown };
const openGraphOf = (metadata: Metadata) => metadata.openGraph as OpenGraphFields;
const twitterOf = (metadata: Metadata) => metadata.twitter as { title?: string; images?: unknown };

const SHARE_IMAGE = {
  url: "https://www.loveiq.org/images/og-image.png",
  width: 1200,
  height: 630,
  alt: "LoveIQ - Science-backed sexual psychology assessment",
};

describe("pageMetadata", () => {
  it("names the page as its own canonical and og:url", async () => {
    const { pageMetadata } = await load();
    const metadata = pageMetadata({
      path: "/imprint",
      title: "Imprint | LoveIQ",
      description: "d",
    });

    expect(metadata.alternates?.canonical).toBe("https://www.loveiq.org/imprint");
    expect(openGraphOf(metadata).url).toBe("https://www.loveiq.org/imprint");
    expect(metadata.title).toBe("Imprint | LoveIQ");
    expect(openGraphOf(metadata).title).toBe("Imprint | LoveIQ");
    expect(twitterOf(metadata).title).toBe("Imprint | LoveIQ");
    expect(metadata.description).toBe("d");
    expect(openGraphOf(metadata).description).toBe("d");
  });

  it("gives the home page the bare site address, as Next prints a root URL", async () => {
    const { pageMetadata } = await load();
    const home = pageMetadata({ path: "/", title: "t", description: "d" });

    expect(home.alternates?.canonical).toBe("https://www.loveiq.org");
    expect(openGraphOf(home).url).toBe("https://www.loveiq.org");
    expect(
      pageMetadata({ path: "/about/", title: "t", description: "d" }).alternates?.canonical
    ).toBe("https://www.loveiq.org/about");
  });

  it("without a path: a preview, but no address", async () => {
    const { pageMetadata } = await load();
    const metadata = pageMetadata({
      path: null,
      title: "Page Not Found | LoveIQ",
      description: "d",
    });

    expect(metadata).not.toHaveProperty("alternates");
    expect(openGraphOf(metadata)).not.toHaveProperty("url");
    expect(openGraphOf(metadata).title).toBe("Page Not Found | LoveIQ");
    expect(openGraphOf(metadata).images).toEqual([SHARE_IMAGE]);
    expect(twitterOf(metadata).images).toEqual(["https://www.loveiq.org/images/og-image.png"]);
  });

  it("carries the share image and site name, because a page's openGraph replaces the layout's whole", async () => {
    const { pageMetadata } = await load();
    const metadata = pageMetadata({ path: "/cookies", title: "t", description: "d" });

    expect(metadata.openGraph).toMatchObject({
      siteName: "LoveIQ",
      type: "website",
      locale: "en_US",
      images: [SHARE_IMAGE],
    });
    expect(metadata.twitter).toMatchObject({
      card: "summary_large_image",
      images: ["https://www.loveiq.org/images/og-image.png"],
    });
  });
});
