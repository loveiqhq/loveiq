/**
 * The visitor's country (two letters, ISO 3166-1), from the one trusted header the hosting
 * platform sets and overwrites a visitor's copy of: Vercel's `x-vercel-ip-country`, CloudFront's
 * `cloudfront-viewer-country` (AWS move, Nov 2026). The platform's own header is read first, so a
 * visitor can't pick a country by sending the other platform's header. Null without one (local
 * dev, or a request that never went through the platform).
 */
export function headerCountry(headers: Pick<Headers, "get">): string | null {
  const order =
    process.env.VERCEL === "1"
      ? ["x-vercel-ip-country", "cloudfront-viewer-country"]
      : ["cloudfront-viewer-country", "x-vercel-ip-country"];
  for (const name of order) {
    const code = headers.get(name);
    if (code && /^[A-Z]{2}$/.test(code)) return code;
  }
  return null;
}

/** headerCountry from a request: Mira's crisis list, and the survey's country since 19 Dec 2026. */
export function requestCountry(request: Request): string | null {
  return headerCountry(request.headers);
}
