import crisisJson from "../content/crisis-lines.json";

/**
 * Support lines by country (content/crisis-lines.json), from Sanjin's draft, each line checked
 * on its operator's own site on 20 Nov 2026. The country is the account's "Where you're based",
 * else the visitor's location from Vercel's edge header, else the fallback list.
 */
export type CrisisLine = {
  type: "crisis" | "sexual_violence" | "directory";
  name: string;
  who?: string;
  phone?: string;
  text?: string;
  keyword?: string;
  hours?: string;
  note?: string;
  url?: string;
};
export type CrisisCountry = { code: string; name: string; lines: CrisisLine[]; emergency?: string };

type CrisisData = { countries: CrisisCountry[]; fallback: CrisisCountry };

const DATA = crisisJson as unknown as CrisisData;

export const CRISIS_COUNTRIES = DATA.countries;

export function crisisFor(country: string | null | undefined): CrisisCountry {
  const code = country?.toUpperCase();
  return DATA.countries.find((c) => c.code === code) ?? DATA.fallback;
}

/**
 * The visitor's country (two letters), when present. Each hosting platform sets ONE trusted
 * header and overwrites a visitor's copy of it: Vercel's `x-vercel-ip-country`, CloudFront's
 * `cloudfront-viewer-country` (AWS move, Nov 2026). The platform's own header is read first,
 * so a visitor can't choose their crisis list by sending the other platform's header.
 */
export function requestCountry(request: Request): string | null {
  return headerCountry(request.headers);
}

/** requestCountry from a page's own headers (next/headers): the guide's Mira preview. */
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
