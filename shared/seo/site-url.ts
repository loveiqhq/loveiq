/**
 * The site's own address, for every page and SEO surface: canonical links, og:url, the JSON-LD
 * graph, the sitemap, llms.txt and robots.txt.
 *
 * Read straight from NEXT_PUBLIC_SITE_URL, so a staging or local build names itself under its own
 * host. (Emails use getEmailSiteUrl in shared/emails/site-url.ts, which falls back to production
 * instead.) Trailing slashes are trimmed, so `${siteUrl}/path` never doubles one.
 */
export const siteUrl = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.loveiq.org"
).replace(/\/+$/, "");
