/**
 * appliedpsychometrics.org, the company's own site. Its CloudFront hands the Libido Blueprint's
 * addresses (/libido-blueprint…) to this app, so this app answers on two sites. The site's other
 * pages are static files in loveiqhq/appliedpsychometrics-website, with a privacy policy, a cookie
 * banner and analytics of their own.
 */
export const COMPANY_SITE = "https://appliedpsychometrics.org";

export const COMPANY_HOSTS: readonly string[] = [
  "appliedpsychometrics.org",
  "staging.appliedpsychometrics.org",
];

/** Is this the company's site? `host` as the browser or Caddy names it, without a port. */
export const onCompanySite = (host: string | null | undefined): boolean =>
  COMPANY_HOSTS.includes(host?.toLowerCase() ?? "");

/**
 * Where the company's static pages are for a reader on `host`: that same site, or the live one from
 * any other address (this app has no such pages).
 */
export const companyOrigin = (host: string): string =>
  onCompanySite(host) ? `https://${host.toLowerCase()}` : COMPANY_SITE;
