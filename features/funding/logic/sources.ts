/**
 * Reading funders' own announcements (Eman, 29 Nov 2026): RSS and Atom feeds, listing pages
 * whose links are compared night to night, and funder newsletters that reach hr@. Pure: the
 * collector (server/collect.ts) fetches, these decide what is new.
 */
import { urlKey } from "./merge";
import { isPublicWebUrl } from "./types";

export interface Link {
  title: string;
  url: string;
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();

const absolute = (href: string, base: string): string | null => {
  try {
    const u = new URL(decode(href), base);
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
};

/** The items of an RSS or Atom feed. */
export function parseFeed(xml: string, base: string): Link[] {
  const out: Link[] = [];
  // Bounded: a hostile or broken feed must not make the scan quadratic.
  for (const block of xml.slice(0, 2_000_000).match(/<(item|entry)\b[\s\S]{0,20000}?<\/\1>/gi) ??
    []) {
    const title = decode(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const link =
      block.match(/<link\b[^>]*href="([^"]+)"/i)?.[1] ??
      block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ??
      block.match(/<guid\b[^>]*>(https?:[\s\S]*?)<\/guid>/i)?.[1];
    const url = link ? absolute(link.trim(), base) : null;
    if (title && url && isPublicWebUrl(url)) out.push({ title, url });
  }
  return out;
}

/**
 * Words that mark a call, a programme or a prize, in the languages of the places we look:
 * English, German, Portuguese, Bosnian/Croatian/Serbian.
 */
export const CALL_WORDS =
  /\b(call|calls|grant|grants|funding|fund|programme|program|prize|award|competition|challenge|accelerator|incubator|voucher|bonus|scholarship|fellowship|tender|open call|ausschreibung|ausschreibungen|förder\w*|foerder\w*|programm|preis|wettbewerb|stipendium|zuschuss|aviso|avisos|concurso|candidatura|apoio|incentivo|programa|prémio|premio|javni poziv|poziv|konkurs|natječaj|natjecaj|grantov\w*|poticaj\w*|subvencij\w*)\b/i;

const NAV =
  /\/(impressum|imprint|datenschutz|privacy|cookie|kontakt|contact|login|logout|search|suche|sitemap|newsletter|presse|press|jobs|karriere|career)(\/|$|\?)/i;

/**
 * The links of a listing page that look like calls: on the same site, not navigation, and
 * either named like a call or filed under the listing's own path.
 */
export function listingLinks(html: string, pageUrl: string): Link[] {
  const page = new URL(pageUrl);
  const host = page.hostname.replace(/^www\./, "");
  const prefix = page.pathname.replace(/\/[^/]*$/, "/");
  const seen = new Set<string>();
  const out: Link[] = [];
  // Bounded: the first megabyte, and no block longer than 200 kB, so the scan stays linear.
  const clean = html
    .slice(0, 1_000_000)
    .replace(/<(script|style|noscript|nav|footer|header)\b[\s\S]{0,200000}?<\/\1>/gi, " ");
  for (const m of clean.matchAll(/<a\b[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = absolute(m[1]!, pageUrl);
    const title = decode(m[2]!);
    if (!url || !isPublicWebUrl(url) || title.length < 12) continue;
    const u = new URL(url);
    if (!u.hostname.replace(/^www\./, "").endsWith(host) || NAV.test(u.pathname)) continue;
    if (u.pathname === page.pathname) continue;
    const callLike =
      CALL_WORDS.test(title) ||
      CALL_WORDS.test(decodeURIComponent(u.pathname).replace(/[-_/]/g, " "));
    if (!callLike && !(prefix.length > 1 && u.pathname.startsWith(prefix))) continue;
    const key = urlKey(url) ?? url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, url });
  }
  return out;
}

/** Links not read before, and the updated memory of what was (newest first, capped). */
export function unseen(
  links: readonly Link[],
  seen: readonly string[],
  cap = 600
): { fresh: Link[]; seen: string[] } {
  const known = new Set(seen);
  const fresh = links.filter((l) => !known.has(urlKey(l.url) ?? l.url));
  const keys = links.map((l) => urlKey(l.url) ?? l.url);
  return { fresh, seen: [...new Set([...keys, ...seen])].slice(0, cap) };
}

/**
 * Funder newsletters in hr@, the hiring inbox: bulk mail whose sender NAME is a funder's.
 * Applications and job-board notices never match, so no applicant reaches the scout.
 */
export const NEWSLETTER_SENDERS =
  /\b(ibb|investitionsbank|berlin partner|technologiestiftung|ffg|austria wirtschaftsservice|aws|eit health|eit digital|european commission|funding (&|and) tenders|eic|european innovation council|eurostars|eureka|enterprise europe|startup portugal|iapmei|portugal 2030|ani|f6s|fundingbox|eu4business|ebrd|undp|giz|bmftr|bmbf|bmwe|bmwk|foerderinfo|förderinfo|kfw|bafa|sprind|dlr|vdi\/vde|ptj|projektträger|horizon europe|interreg|wb edif|innovation fund)\b/i;

/** A job application or a job-board notice, by subject ("Application for Design intern"). */
export const looksLikeApplication = (title: string) =>
  /\b(application for|bewerbung|prijava za|curriculum|cv|resume|résumé|lebenslauf|candidate|kandidat|interview|job alert)\b/i.test(
    title
  );

export function isFunderNewsletter(
  participants: readonly string[],
  title: string,
  bulk: boolean
): boolean {
  return (
    bulk && !looksLikeApplication(title) && participants.some((p) => NEWSLETTER_SENDERS.test(p))
  );
}

/** Why a page could not be read by the radar, for the "Check by hand" list. */
export type Blocker = "captcha" | "blocked" | "needs a browser" | "unreachable";

const CAPTCHA_HOSTS =
  /(^|\.)(perfdrive\.com|captcha\.|hcaptcha\.com|recaptcha\.net|challenges\.cloudflare\.com)$/i;
const CAPTCHA_TEXT =
  /radware captcha|captcha page|cf-chl|just a moment\.\.\.|attention required|are you a robot|verify you are human|hcaptcha|g-recaptcha/i;
const JS_ONLY_TEXT =
  /enable javascript|javascript is required|javascript must be enabled|<noscript>[^<]{0,200}javascript|ng-version=|id="__next"|data-reactroot|<app-root|id="root"><\/div>/i;

/**
 * What stopped the radar: a captcha (by the host it was sent to, or the page's words), a block on
 * robots (401, 403, 429), a page whose list is drawn by JavaScript (it answered, but with no
 * links and the marks of a script-built page), or a site that did not answer. Null: it was read.
 */
export function classifyBlock(
  status: number,
  finalUrl: string,
  body: string,
  linksFound: number
): Blocker | null {
  let host = "";
  try {
    host = new URL(finalUrl).hostname;
  } catch {
    // An address that does not parse was never reached.
  }
  // Only the page's start is read: enough to tell, and bounded whatever the page is.
  const head = body.slice(0, 50_000);
  if (CAPTCHA_HOSTS.test(host) || CAPTCHA_TEXT.test(head.slice(0, 20_000))) return "captcha";
  if (status === 401 || status === 403 || status === 429) return "blocked";
  if (status === 0 || status >= 500) return "unreachable";
  if (status >= 200 && status < 300 && linksFound === 0) {
    const text = head
      .replace(/<(script|style)\b[\s\S]{0,50000}?<\/\1>/gi, " ")
      .replace(/<[^<>]{0,2000}>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (JS_ONLY_TEXT.test(head) || text.length < 1500) return "needs a browser";
  }
  return null;
}
