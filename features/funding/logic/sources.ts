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

// Every scan below is linear (security review, 29 Nov): no regex may run on to the end of the
// page once per tag, so a hostile page costs a few reads of itself, never one read per "<".

const decode = (s: string) =>
  s
    .split("<![CDATA[")
    .join("")
    .split("]]>")
    .join("")
    // A tag never spans another "<", so a page full of unclosed ones is read once.
    .replace(/<[^<>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    // A code point past Unicode would throw and lose the whole feed.
    .replace(/&#(\d{1,12});/g, (_, n: string) =>
      Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : " "
    )
    .replace(/\s+/g, " ")
    .trim();

/** Raw-text blocks: unclosed, they run to the end of the page, as in a browser. */
const RAW = new Set(["script", "style", "noscript"]);

/**
 * Each <tag ...>inner</tag> of a page, in order. An opener never spans another "<", each close
 * is searched for once from its opener, and a tag whose close is missing is not searched for
 * again, so the whole page is read a few times at most.
 */
function* elements(html: string, tags: string): Generator<{ attrs: string; inner: string }> {
  const open = new RegExp(`<(${tags})(?=[\\s>/])([^<>]{0,2000})>`, "gi");
  const unclosed = new Set<string>();
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1]!.toLowerCase();
    if (unclosed.has(tag)) continue;
    const close = new RegExp(`</${tag}\\s*>`, "gi");
    close.lastIndex = open.lastIndex;
    const c = close.exec(html);
    if (!c) {
      unclosed.add(tag);
      continue;
    }
    yield { attrs: m[2]!, inner: html.slice(open.lastIndex, c.index) };
    open.lastIndex = close.lastIndex;
  }
}

const first = (block: string, tag: string): string | null => {
  for (const e of elements(block, tag)) return e.inner;
  return null;
};

/** The page without the given blocks (scripts, menus...), read the same linear way. */
export function dropBlocks(html: string, tags: readonly string[]): string {
  const open = new RegExp(`<(${tags.join("|")})(?=[\\s>/])`, "gi");
  const unclosed = new Set<string>();
  let out = "";
  let at = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1]!.toLowerCase();
    if (unclosed.has(tag)) continue;
    const close = new RegExp(`</${tag}\\s*>`, "gi");
    close.lastIndex = open.lastIndex;
    if (close.exec(html)) {
      out += `${html.slice(at, m.index)} `;
      at = open.lastIndex = close.lastIndex;
    } else if (RAW.has(tag)) {
      return out + html.slice(at, m.index);
    } else {
      // A broken menu is left in, so it never hides the page's links.
      unclosed.add(tag);
    }
  }
  return out + html.slice(at);
}

/** A path with its %-escapes read; a malformed escape is kept as it stands. */
const unescapePath = (p: string) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};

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
  for (const { inner: block } of elements(xml.slice(0, 2_000_000), "item|entry")) {
    const title = decode(first(block, "title") ?? "");
    const guid = first(block, "guid")?.trim();
    const link =
      block.match(/<link\b[^<>]{0,2000}?href="([^"<>]{1,2000})"/i)?.[1] ??
      first(block, "link") ??
      (guid && /^https?:/i.test(guid) ? guid : undefined);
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
  const keep = callLinkFilter(pageUrl);
  const clean = dropBlocks(html.slice(0, 1_000_000), [
    "script",
    "style",
    "noscript",
    "nav",
    "footer",
    "header",
  ]);
  const out: Link[] = [];
  for (const { attrs, inner } of elements(clean, "a")) {
    const href = attrs.match(/href="([^"#][^"]*)"/i)?.[1];
    const link = href ? keep(href, decode(inner)) : null;
    if (link) out.push(link);
  }
  return out;
}

/**
 * A listing's rule for which links are calls: on the same site, not navigation, not the page
 * itself, and either named like a call or filed under the listing's own path. Each link once.
 */
function callLinkFilter(pageUrl: string): (href: string, title: string) => Link | null {
  const page = new URL(pageUrl);
  const host = page.hostname.replace(/^www\./, "");
  const prefix = page.pathname.replace(/\/[^/]*$/, "/");
  const seen = new Set<string>();
  return (href, title) => {
    const url = absolute(href, pageUrl);
    if (!url || !isPublicWebUrl(url) || title.length < 12) return null;
    const u = new URL(url);
    if (!u.hostname.replace(/^www\./, "").endsWith(host) || NAV.test(u.pathname)) return null;
    if (u.pathname === page.pathname) return null;
    const callLike =
      CALL_WORDS.test(title) || CALL_WORDS.test(unescapePath(u.pathname).replace(/[-_/]/g, " "));
    if (!callLike && !(prefix.length > 1 && u.pathname.startsWith(prefix))) return null;
    const key = urlKey(url) ?? url;
    if (seen.has(key)) return null;
    seen.add(key);
    return { title, url };
  };
}

const DATA_URL =
  /\\?"(?:url|href|link|path|permalink)\\?"\s*:\s*\\?"((?:[^"\\<>\s]|\\\/){1,400})/gi;
const DATA_TITLE = /\\?"(?:title|headline|linkText|heading|name)\\?"\s*:\s*\\?"([^"\\<>]{3,200})/i;

/**
 * Links a page keeps in its own data instead of in anchors (Eman, 29 Nov 2026: scraping): a list
 * drawn by JavaScript from a JSON block, like IBB's programme list, has no <a> tags to read until
 * a browser runs it, but its "url" values are in the HTML. Each is named by the first "title"
 * after it, before the next "url" (or the path's own words), then filtered like any listing.
 * Bounded: the first 2 MB, 3,000 links, and a title within 8 kB.
 */
export function embeddedLinks(html: string, pageUrl: string): Link[] {
  const text = html.slice(0, 2_000_000);
  const keep = callLinkFilter(pageUrl);
  const found: { href: string; at: number; end: number }[] = [];
  for (const m of text.matchAll(DATA_URL)) {
    found.push({ href: m[1]!.replace(/\\\//g, "/"), at: m.index, end: m.index + m[0].length });
    if (found.length >= 3000) break;
  }
  const out: Link[] = [];
  found.forEach((f, i) => {
    const until = Math.min(found[i + 1]?.at ?? text.length, f.end + 8000);
    const named = text.slice(f.end, until).match(DATA_TITLE)?.[1];
    const slug = unescapePath(f.href.replace(/[?#].*$/, "").replace(/\/+$/, ""))
      .split("/")
      .pop()!
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[-_]+/g, " ");
    const link = keep(f.href, decode(named ?? slug));
    if (link) out.push(link);
  });
  return out;
}

/**
 * New pages in a funder's sitemap (Eman, 29 Nov 2026: scraping): a programme page is in the
 * sitemap before any list links to it. Only pages changed in the last 30 days whose address reads
 * like a call, named by their address; read the same linear way as everything else.
 */
export function sitemapLinks(xml: string, base: string, now: Date): Link[] {
  const keep = callLinkFilter(base);
  const since = now.getTime() - 30 * 86_400_000;
  const out: Link[] = [];
  for (const { inner } of elements(xml.slice(0, 5_000_000), "url")) {
    const loc = first(inner, "loc")?.trim();
    const changed = Date.parse(first(inner, "lastmod")?.trim() ?? "");
    if (!loc || !(changed >= since)) continue;
    const words = unescapePath(loc.replace(/[?#].*$/, "").replace(/\/+$/, ""))
      .split("/")
      .pop()!
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[-_]+/g, " ");
    const link = keep(loc, decode(words));
    if (link) out.push(link);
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
  /\b(ibb|investitionsbank|berlin partner|technologiestiftung|ffg|austria wirtschaftsservice|aws|eit|eit health|eit digital|european commission|cnect newsroom|connect newsroom|eismea|shaping europe|wirtschaftsagentur|wellcome|deutsche forschungsgemeinschaft|dfg|stifterverband|deutsche-startups|deutsche startups|foerderberatung|förderberatung|funding (&|and) tenders|eic|european innovation council|eurostars|eureka|enterprise europe|startup portugal|iapmei|portugal 2030|ani|f6s|fundingbox|eu4business|ebrd|undp|giz|bmftr|bmbf|bmwe|bmwk|foerderinfo|förderinfo|kfw|bafa|sprind|dlr|vdi\/vde|ptj|projektträger|horizon europe|interreg|wb edif|innovation fund)\b/i;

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
    // The visible text of the first megabyte: a long inline script in the head is not text.
    const text = dropBlocks(body.slice(0, 1_000_000), ["script", "style"])
      .replace(/<[^<>]{0,2000}>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (JS_ONLY_TEXT.test(head) || text.length < 1500) return "needs a browser";
  }
  return null;
}
