import { COMPANY_HOSTS } from "@shared/env/company-site";

/**
 * The address a visitor used, for redirects and absolute links: Stripe's return pages, email
 * links, sign-in hand-overs, passkey origins.
 *
 * On Vercel and in `next dev`, `request.url` already is that address. Behind AWS (CloudFront →
 * Caddy → Next's standalone server) it is not: Next builds it from the address the server listens
 * on, https://0.0.0.0:3000 (next-server.js, whenever the server starts with a hostname and a
 * port). There Caddy forwards only allow-listed visitor hosts and passes the visitor's as `Host`
 * (infra/host/caddy/Caddyfile). Only our own hosts are taken from it, so a forged Host can never
 * become a redirect target; anything else (a cron call over the bridge sends "jobs:3000") gets the
 * site's own address.
 */
const LISTEN_HOSTS = new Set(["0.0.0.0", "[::]"]);
const OUR_HOSTS = new Set(["www.loveiq.org", "loveiq.org", "staging.loveiq.org", ...COMPANY_HOSTS]);

export function publicUrl(request: Pick<Request, "url" | "headers">): URL {
  const url = new URL(request.url);
  if (!LISTEN_HOSTS.has(url.hostname)) return url;
  const host = request.headers.get("host")?.toLowerCase() ?? "";
  const origin = OUR_HOSTS.has(host)
    ? `https://${host}`
    : process.env.NEXT_PUBLIC_SITE_URL || url.origin;
  return new URL(url.pathname + url.search, origin);
}
