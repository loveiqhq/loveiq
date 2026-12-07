import type { Metadata } from "next";
import { siteUrl } from "@shared/seo/site-url";

/** The home page's title and description, and the defaults for any page that sets none. */
export const SITE_TITLE = "LoveIQ | Science-backed sexual psychology assessment";
export const SITE_DESCRIPTION =
  "Take LoveIQ's science-backed sexual psychology assessment to understand your desires, attachment patterns, and intimacy styles.";

/** The picture every link preview shows, unless a page has one of its own. */
export const SITE_IMAGE = {
  url: `${siteUrl}/images/og-image.png`,
  width: 1200,
  height: 630,
  alt: "LoveIQ - Science-backed sexual psychology assessment",
};

/**
 * A page's title, description, canonical and link preview (Open Graph and Twitter), built from its
 * path so that the page names itself.
 *
 * Next merges metadata one level deep. A page that sets no openGraph keeps its parent's whole
 * block, address included; a page that sets one replaces its parent's whole, picture included. So
 * this always returns the full preview, with the picture and the site name.
 *
 * `path: null` gives the preview without an address. The root layout uses it for the defaults it
 * hands down, so a page that forgets its own tags names no canonical rather than the home page.
 * The 404 page uses it because it shows at every address that doesn't exist.
 */
export function pageMetadata(page: {
  path: `/${string}` | null;
  title: string;
  description: string;
}): Metadata {
  const { path, title, description } = page;
  // Trailing slashes trimmed, so "/" gives the bare site address, the way Next prints a root URL.
  const url = path === null ? null : `${siteUrl}${path.replace(/\/+$/, "")}`;
  return {
    title,
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      title,
      description,
      ...(url ? { url } : {}),
      siteName: "LoveIQ",
      type: "website",
      locale: "en_US",
      images: [SITE_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [SITE_IMAGE.url],
    },
  };
}
