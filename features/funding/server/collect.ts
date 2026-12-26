/**
 * The nightly scout's leads, before any model runs:
 * - the EU Funding & Tenders portal's open and forthcoming calls, cascade "open calls" included;
 * - Germany's Förderdatenbank (federal, EU and Berlin programmes);
 * - the official pages of what the radar already tracks, re-read for changed dates, amounts or
 *   status words.
 * A lead is only a pointer: the research agent checks it on the funder's page before it becomes
 * a row (scout.ts). Leads already tracked or already set aside are dropped here.
 */
import { createHash } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import { decodeEntities } from "@shared/format/html-escape";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

import { nameKey, urlKey } from "../logic/merge";
import {
  classifyBlock,
  dropBlocks,
  embeddedLinks,
  isFunderNewsletter,
  sitemapLinks,
  listingLinks,
  parseFeed,
  unseen,
  type Link,
} from "../logic/sources";
import { isPublicWebUrl, type OpportunityRow } from "../logic/types";
import { supabaseFetch } from "@features/admin/server/supabase";
import type { SourceRow, WatchRow } from "./store";

export interface Lead {
  source: "eu" | "fdb" | "watch" | "feed" | "listing" | "newsletter";
  title: string;
  url: string;
  note: string;
  /** For a changed page: the row it belongs to. */
  knownId?: string;
  /** For sorting: the soonest deadline the source states, if any. */
  deadline?: string;
  /** For a feed or listing lead: the source it came from, marked read once a pass has had it. */
  from?: string;
}

const UA = "Mozilla/5.0 (compatible; FundingRadar/1.0)";

/** An IPv4 address that is not a public unicast one: private, loopback, link-local, CGNAT,
 * documentation, benchmarking, IETF protocol assignments, multicast or reserved. */
function privateV4(a: number, b: number, c: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/** The 16 bytes of an IPv6 address in any notation (with "::", or an IPv4 tail), or null. */
function v6Bytes(ip: string): number[] | null {
  let v = ip.toLowerCase().split("%")[0]!;
  const tail = v.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const q = tail[1]!.split(".").map(Number);
    if (q.length !== 4 || q.some((n) => !(n >= 0 && n <= 255))) return null;
    v =
      v.slice(0, -tail[1]!.length) +
      `${((q[0]! << 8) | q[1]!).toString(16)}:${((q[2]! << 8) | q[3]!).toString(16)}`;
  }
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.flatMap((g) => {
    const n = parseInt(g, 16);
    return [n >> 8, n & 255];
  });
}

/**
 * Whether an address is anything but a public unicast one. IPv6 forms that carry an IPv4 address
 * (mapped, compatible, NAT64, 6to4) are judged by the address they carry; Teredo and the
 * documentation range are refused outright.
 */
export function isPrivateAddress(ip: string): boolean {
  if (!ip.includes(":")) {
    const q = ip.split(".").map(Number);
    if (q.length !== 4 || q.some((n) => !(n >= 0 && n <= 255))) return true;
    return privateV4(q[0]!, q[1]!, q[2]!);
  }
  const b = v6Bytes(ip);
  if (!b) return true;
  const zeros = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4At = (i: number) => privateV4(b[i]!, b[i + 1]!, b[i + 2]!);
  if (zeros(0, 15) && (b[15] === 0 || b[15] === 1)) return true; // :: and ::1
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return v4At(12); // ::ffff:a.b.c.d
  if (zeros(0, 12)) return v4At(12); // ::a.b.c.d (compatible)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return v4At(12); // 64:ff9b::/96
  if (b[0] === 0x20 && b[1] === 0x02) return v4At(2); // 2002::/16, 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return true; // Teredo
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentation
  if ((b[0]! & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (b[0] === 0xff) return true; // multicast
  return false;
}

/** A DNS lookup that refuses private addresses, so the connection uses only the address checked. */
function guardedLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number
  ) => void
): void {
  dnsLookup(hostname, { all: true }, (err, addrs) => {
    if (err) return callback(err, []);
    const list = (Array.isArray(addrs) ? addrs : []) as LookupAddress[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
      return callback(
        Object.assign(new Error("resolves to a private address"), { code: "EPRIVATE" }),
        []
      );
    }
    if (options.all) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

export interface Fetched {
  ok: boolean;
  status: number;
  url: string;
  text: () => Promise<string>;
}

const MAX_BODY = 4_000_000;

/** One GET through Node's own client, its DNS answer checked and pinned (no second lookup). */
function pinnedGet(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ status: number; location: string | null; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const send = u.protocol === "https:" ? httpsRequest : httpRequest;
    const timer = setTimeout(() => req.destroy(new Error("timeout")), timeoutMs);
    const req = send(u, { method: "GET", headers, lookup: guardedLookup }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) req.destroy(new Error("page too large"));
        else chunks.push(c);
      });
      res.on("end", () => {
        clearTimeout(timer);
        const charset = /charset=([\w-]+)/i
          .exec(String(res.headers["content-type"] ?? ""))?.[1]
          ?.toLowerCase();
        const legacy =
          charset === "iso-8859-1" || charset === "windows-1252" || charset === "latin1";
        const raw = Buffer.concat(chunks);
        resolve({
          status: res.statusCode ?? 0,
          location: typeof res.headers.location === "string" ? res.headers.location : null,
          body: legacy ? new TextDecoder("windows-1252").decode(raw) : raw.toString("utf8"),
        });
      });
      res.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end();
  });
}

/**
 * A fetch for an address the radar did not choose itself (a page an agent reported, a source it
 * added): public web addresses only, the host's addresses checked and the connection pinned to
 * them, every redirect hop checked the same way. The risk is a request into the runner's own
 * network; what comes back is only fingerprinted, read for links, or read by a model that has no
 * tools (readPage).
 */
async function safeFetch(
  url: string,
  init: { headers: Record<string, string>; timeoutMs: number }
): Promise<Fetched> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    if (!isPublicWebUrl(current)) throw new Error("not a public web address");
    const res = await pinnedGet(current, init.headers, init.timeoutMs);
    if (res.status >= 300 && res.status < 400 && res.location) {
      current = new URL(res.location, current).toString();
      continue;
    }
    const at = current;
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      url: at,
      text: async () => res.body,
    };
  }
  throw new Error("too many redirects");
}

// ---- What is known already ------------------------------------------------------------------

export function knownIndex(rows: readonly OpportunityRow[], watch: readonly WatchRow[]) {
  const urls = new Set<string>();
  const names = new Set<string>();
  const haystack: string[] = [];
  for (const r of rows) {
    for (const u of [r.source_url, r.apply_url]) {
      const k = urlKey(u);
      if (k) urls.add(k);
    }
    names.add(nameKey(r.name));
    haystack.push(
      `${r.source_url ?? ""} ${r.apply_url ?? ""} ${r.name} ${r.deadline_note ?? ""}`.toLowerCase()
    );
  }
  for (const w of watch) {
    const k = urlKey(w.url);
    if (k) urls.add(k);
    if (w.title) names.add(nameKey(w.title));
  }
  return {
    has(lead: { url: string; title: string; code?: string }) {
      const k = urlKey(lead.url);
      if (k && urls.has(k)) return true;
      const n = nameKey(lead.title);
      if (n.length >= 6 && names.has(n)) return true;
      const code = lead.code?.toLowerCase();
      return Boolean(code && code.length >= 6 && haystack.some((h) => h.includes(code)));
    },
  };
}

// ---- EU Funding & Tenders portal ------------------------------------------------------------

const EU_API = "https://api.tech.ec.europa.eu/search-api/prod/rest/search";
const EU_TOPIC =
  "https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/topic-details/";
/** Searched every night; the portal ranks by relevance, 50 per term. */
export const EU_TERMS = [
  "mental health",
  "psychology",
  "well-being",
  "relationships",
  "loneliness",
  "sexual health",
  "digital health",
  "artificial intelligence",
  "SME",
  "startup",
  "social innovation",
  "gender equality",
  "behavioural science",
  "open call",
];
/** 1: call topics, 2: calls for tenders, 8: cascade calls run by EU projects. 31094501/2: forthcoming/open. */
const EU_QUERY = {
  bool: {
    must: [{ terms: { type: ["1", "2", "8"] } }, { terms: { status: ["31094501", "31094502"] } }],
  },
};

interface EuResult {
  url?: string;
  metadata?: Record<string, string[] | undefined>;
}

/** The leads in one portal answer: calls whose deadline is still ahead (the status field lags). */
export function euLeadsFrom(results: readonly EuResult[], now: Date): Lead[] {
  const out: Lead[] = [];
  for (const r of results) {
    const m = r.metadata ?? {};
    const code = m.identifier?.[0]?.trim();
    const title = (m.title?.[0] ?? m.callTitle?.[0] ?? "").trim();
    if (!code || !title) continue;
    const future = (m.deadlineDate ?? [])
      .map((d) => Date.parse(d))
      .filter((t) => t > now.getTime());
    const forthcoming = m.status?.[0] === "31094501" && (m.deadlineDate ?? []).length === 0;
    if (!future.length && !forthcoming) continue;
    const url = r.url && !r.url.includes("/data/topicDetails/") ? r.url : `${EU_TOPIC}${code}`;
    const deadline = future.length ? new Date(Math.min(...future)).toISOString() : undefined;
    out.push({
      source: "eu",
      title: `${title} (${code})`,
      url,
      note: `EU portal, ${m.status?.[0] === "31094501" ? "forthcoming" : "open"}${deadline ? `, next deadline ${deadline.slice(0, 10)}` : ""}`,
      deadline,
    });
  }
  return out;
}

async function euSearch(term: string): Promise<EuResult[]> {
  const form = new FormData();
  form.append("query", new Blob([JSON.stringify(EU_QUERY)], { type: "application/json" }));
  form.append("languages", new Blob([JSON.stringify(["en"])], { type: "application/json" }));
  const res = await fetchWithTimeout(
    `${EU_API}?apiKey=SEDIA&text=${encodeURIComponent(term)}&pageSize=50&pageNumber=1`,
    { method: "POST", body: form, headers: { "User-Agent": UA }, timeoutMs: 20_000 }
  );
  if (!res.ok) throw new Error(`eu_search_${res.status}`);
  const json = (await res.json()) as { results?: EuResult[] };
  return json.results ?? [];
}

// ---- Förderdatenbank -------------------------------------------------------------------------

const FDB = "https://www.foerderdatenbank.de/";
export const FDB_TERMS = [
  "Digitalisierung",
  "Innovation",
  "Gründung",
  "Forschung und Entwicklung",
  "Künstliche Intelligenz",
  "Gesundheit",
  "Beratung",
  "Start-up",
  "Software",
  "Psychologie",
  "Personal",
  "Messe",
  "Export",
  "Gründerinnen",
  "Kultur- und Kreativwirtschaft",
];

const decode = (s: string) =>
  s
    // A tag never spans another "<", so the scan is linear whatever the page.
    .replace(/<[^<>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

/** The programme cards of one search page: federal, EU and Berlin programmes only. */
export function fdbLeadsFrom(html: string): Lead[] {
  const out: Lead[] = [];
  for (const card of html.split('class="card card--horizontal card--fundingprogram"').slice(1)) {
    const link = card.match(
      /card--title">\s*<a[^<>]{0,2000}href="([^"<>]{1,2000})"[^<>]{0,2000}>([\s\S]{0,2000}?)<\/a>/
    );
    if (!link) continue;
    const path = link[1]!;
    if (!/Foerderprogramm\/(Bund|EU|Land\/Berlin)\//.test(path)) continue;
    const status = card.match(/subtitle--text">\s*<strong>([\s\S]{0,2000}?)<\/strong>/);
    out.push({
      source: "fdb",
      title: decode(link[2]!),
      url: new URL(path, FDB).toString(),
      note: `Förderdatenbank${status ? `: ${decode(status[1]!)}` : ""}`,
    });
  }
  return out;
}

async function fdbSearch(term: string): Promise<string> {
  const res = await fetchWithTimeout(
    // eslint-disable-next-line no-secrets/no-secrets -- a search URL, not a secret
    `${FDB}SiteGlobals/FDB/Forms/Suche/Startseitensuche_Formular.html?filterCategories=FundingProgram&submit=Suchen&templateQueryString=${encodeURIComponent(term)}`,
    { headers: { "User-Agent": UA, "Accept-Language": "de" }, timeoutMs: 20_000 }
  );
  if (!res.ok) throw new Error(`fdb_search_${res.status}`);
  // The database sits behind a bot check that answers with a redirect to a captcha.
  // (The captcha's address carries the original one as a parameter, so compare the host.)
  if (!new URL(res.url).hostname.endsWith("foerderdatenbank.de")) throw new Error("fdb_bot_check");
  return res.text();
}

// ---- Changed pages ---------------------------------------------------------------------------

const MONTHS =
  // eslint-disable-next-line no-secrets/no-secrets -- month names, not a secret
  "January|February|March|April|May|June|July|August|September|October|November|December|Januar|Februar|März|Mai|Juni|Juli|Oktober|Dezember|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Okt|Nov|Dec|Dez";
const TOKENS = new RegExp(
  [
    String.raw`\b\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}\b`,
    String.raw`\b\d{4}-\d{2}-\d{2}\b`,
    String.raw`\b\d{1,2}(?:st|nd|rd|th)?\.?\s+(?:${MONTHS})\.?\s+\d{4}\b`,
    String.raw`\b(?:${MONTHS})\.?\s+\d{1,2},?\s+\d{4}\b`,
    String.raw`(?:€|EUR|USD|\$)\s?\d[\d.,]*(?:\s?(?:Mio|Millionen|million|k|Tsd))?`,
    String.raw`\b\d[\d.,]*\s?(?:€|EUR|Euro|USD)\b`,
    String.raw`\b(?:closed|opens?|deadline|paused|suspended|geschlossen|ausgesetzt|antragsstopp|eingestellt|beendet|ausgeschöpft|no longer)\b`,
  ].join("|"),
  "gi"
);

const visibleText = (html: string) =>
  decode(dropBlocks(html.slice(0, 1_000_000), ["script", "style", "noscript"]));

/**
 * What matters on a programme page: its dates, amounts and status words, in order. A page that
 * only changed its news teaser or a counter keeps its fingerprint, so it is not re-checked.
 */
export function pageFingerprint(html: string): string {
  const text = visibleText(html);
  const tokens = [
    ...new Set((text.match(TOKENS) ?? []).map((t) => t.toLowerCase().replace(/\s+/g, " "))),
  ];
  return createHash("sha256").update(tokens.join("|")).digest("hex").slice(0, 32);
}

/**
 * The words on a call's page, for the draft of its application (logic/draft.ts). Null when they
 * can't be read: no answer, refused, a captcha, a PDF, or a page only a browser fills.
 */
export async function readPage(url: string): Promise<string | null> {
  try {
    const res = await safeFetch(url, { headers: { "User-Agent": UA }, timeoutMs: 20_000 });
    const html = await res.text();
    const text = decodeEntities(visibleText(html));
    const read = res.ok && !classifyBlock(res.status, res.url, html, 1) && !html.startsWith("%PDF");
    return read && text.length >= 1000 ? text : null;
  } catch {
    return null;
  }
}

/** The pages worth re-reading tonight: tracked, shown, with a page, and not finished for good. */
export function pagesToWatch(
  rows: readonly OpportunityRow[],
  watch: readonly WatchRow[],
  now: Date,
  max: number
) {
  const fetched = new Map(
    watch.map((w) => [w.url, w.last_fetched_at ? Date.parse(w.last_fetched_at) : 0])
  );
  return (
    rows
      // A page the agent reported is untrusted: only plain public addresses are fetched. The answer
      // is only fingerprinted, never stored or shown, so a bad address learns nothing.
      .filter(
        (r) =>
          r.active && r.source_url && isPublicWebUrl(r.source_url) && r.deadline_kind !== "closed"
      )
      .filter((r) => now.getTime() - (fetched.get(r.source_url!) ?? 0) > 20 * 3_600_000)
      .sort((a, b) => (fetched.get(a.source_url!) ?? 0) - (fetched.get(b.source_url!) ?? 0))
      // One fetch per page: a funder's brochure can be the source of twenty programmes.
      .reduce(
        (pages, r) => {
          const page = pages.find((p) => p.url === r.source_url);
          if (page) page.rows.push({ id: r.id, name: r.name });
          else pages.push({ url: r.source_url!, rows: [{ id: r.id, name: r.name }] });
          return pages;
        },
        [] as { url: string; rows: { id: string; name: string }[] }[]
      )
      .slice(0, max)
  );
}

async function pool<T, R>(
  items: readonly T[],
  size: number,
  work: (t: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]!);
      }
    })
  );
  return out;
}

// ---- All of it -------------------------------------------------------------------------------

export interface Collected {
  leads: Lead[];
  watch: WatchRow[];
  /** What each funder source showed tonight, to save once the leads are in hand. */
  sourceUpdates: { url: string; patch: Partial<SourceRow> }[];
  /** The newsletters read tonight, marked done once the check pass has read them. */
  newsletterKeys: string[];
  counts: Record<string, number>;
  errors: string[];
}

/** Jarvis's index of hr@: bulk mail only (newsletters), never the applications. */
/* eslint-disable no-secrets/no-secrets -- a REST path, not a secret */
const NEWSLETTER_QUERY =
  "/rest/v1/brain_chunk?select=source_id,title,body,meta&source=eq.gmail&meta->>mailbox=eq.hr@loveiq.org&meta->>bulk=eq.true";
/* eslint-enable no-secrets/no-secrets */

/** At most this many leads from one source a night; the rest stay unread for the next. */
const PER_SOURCE = 15;
/** News searches (Google News feeds) are secondhand: fewer a night, read after funders' own pages. */
const isNews = (url: string) => /^https:\/\/news\.google\.com\//.test(url);
const PER_NEWS_SOURCE = 5;

/**
 * Funders' own feeds and listing pages: what is new since last night. A link becomes a lead
 * only when the radar does not know it; links held back by the per-source cap stay unread, so
 * they come up the next night instead of being lost.
 */
async function sourceLeads(
  sources: readonly SourceRow[],
  known: ReturnType<typeof knownIndex>,
  now: Date
): Promise<{
  leads: Lead[];
  updates: { url: string; patch: Partial<SourceRow> }[];
  errors: string[];
}> {
  const at = now.toISOString();
  const readable = sources
    .filter((s) => s.active && s.kind !== "newsletter" && isPublicWebUrl(s.url))
    .sort((a, b) => Number(isNews(a.url)) - Number(isNews(b.url)));
  const results = await pool(readable, 6, async (src) => {
    try {
      const res = await safeFetch(src.url, {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,*/*",
        },
        timeoutMs: 15_000,
      });
      const body = await res.text();
      let links = res.ok
        ? src.kind === "rss"
          ? parseFeed(body, res.url)
          : listingLinks(body, res.url)
        : [];
      // No <a> tags with calls: the list may be in the page's own data (a JSON block a script
      // draws from), read without a browser.
      if (res.ok && src.kind === "listing" && !links.length) links = embeddedLinks(body, res.url);
      // A sitemap kept as a feed: its pages changed in the last 30 days that read like calls.
      if (res.ok && src.kind === "rss" && !links.length && /<urlset\b/i.test(body.slice(0, 4000)))
        links = sitemapLinks(body, res.url, now);
      // What stopped us, if anything: these go on the "Check by hand" list for a person.
      const blocker = classifyBlock(res.status, res.url, body, links.length);
      // A script-built page an agent or the audit added is not a curated list of calls (often a
      // single vendor page whose programme the radar tracks anyway): switched off, not a to-do.
      if (blocker === "needs a browser" && src.added_by !== "seed") {
        return {
          src,
          status: res.status,
          links: null as Link[] | null,
          error: "refused: a script-built page, not a list of calls",
        };
      }
      if (blocker) {
        return {
          src,
          status: res.status,
          links: null as Link[] | null,
          error: `${blocker}: http ${res.status}`,
        };
      }
      // A source a researcher verified as a list of calls that shows us no links: we cannot parse
      // it (often a list drawn after the page loads), so a person checks it.
      if (!links.length && src.added_by === "seed") {
        return {
          src,
          status: res.status,
          links: null as Link[] | null,
          error: `needs a browser: no call links in the page as fetched`,
        };
      }
      return { src, status: res.status, links, error: links.length ? null : "no call links" };
    } catch (err) {
      const msg = String(err).slice(0, 100);
      // An address that resolves privately is no funder's page: switched off, not a to-do.
      const error = /private address|not a public web address/.test(msg)
        ? `refused: ${msg}`
        : `unreachable: ${msg}`;
      return { src, status: 0, links: null, error };
    }
  });
  const leads: Lead[] = [];
  const updates: { url: string; patch: Partial<SourceRow> }[] = [];
  const errors: string[] = [];
  for (const { src, status, links, error } of results) {
    if (!links) {
      errors.push(`${src.url}: ${error}`);
      updates.push({
        url: src.url,
        patch: {
          last_fetched_at: at,
          last_status: status,
          last_error: error,
          ...(error?.startsWith("refused:") ? { active: false } : {}),
        },
      });
      continue;
    }
    // A page an agent or the audit added that shows no call links and is not a script-built page
    // is not a list of calls (often a single vendor page): switched off, so it is not noise.
    if (!links.length && src.added_by !== "seed") {
      updates.push({
        url: src.url,
        patch: {
          last_fetched_at: at,
          last_status: status,
          last_error: "no call links: switched off",
          active: false,
        },
      });
      continue;
    }
    const before = src.seen ?? [];
    // The first read is a baseline: what a source shows already is remembered, not proposed.
    // The research seed and the grid cover what exists; this diff is for what is new.
    if (!before.length) {
      updates.push({
        url: src.url,
        patch: {
          last_fetched_at: at,
          last_status: status,
          last_error: error,
          seen: unseen(links, []).seen,
        },
      });
      continue;
    }
    const { fresh } = unseen(links, before);
    const unknown = fresh.filter((l) => !known.has({ url: l.url, title: l.title }));
    // Remembered now: only what the radar already knows. A lead is marked read by the scout once
    // a pass has actually had it, so a link held back by tonight's caps comes up tomorrow.
    const knownNow = fresh.filter((l) => !unknown.includes(l));
    for (const l of unknown.slice(0, isNews(src.url) ? PER_NEWS_SOURCE : PER_SOURCE)) {
      leads.push({
        source: src.kind === "rss" ? "feed" : "listing",
        // Another site's words: kept short, and marked as data in the prompt.
        title: l.title.slice(0, 160),
        url: l.url,
        note: src.area ?? "a funder's own announcements",
        from: src.url,
      });
    }
    updates.push({
      url: src.url,
      patch: {
        last_fetched_at: at,
        last_status: status,
        last_error: error,
        seen: unseen(knownNow, before).seen,
      },
    });
  }
  return { leads, updates, errors };
}

/**
 * Funder newsletters that reached hr@ (the hiring inbox, which Jarvis reads in full) in the last
 * three days: bulk mail whose sender name is a funder's. Applications never match, so no
 * applicant's details reach the scout.
 */
async function newsletterLeads(
  watch: readonly WatchRow[],
  now: Date
): Promise<{ leads: Lead[]; keys: string[] }> {
  const since = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const res = await supabaseFetch(
    `${NEWSLETTER_QUERY}&updated_at=gte.${encodeURIComponent(since)}&limit=100`
  );
  if (!res.ok) return { leads: [], keys: [] };
  const chunks = (await res.json()) as {
    source_id: string;
    title: string;
    body: string;
    meta: { participants?: string[]; bulk?: boolean };
  }[];
  const done = new Set(watch.map((w) => w.url));
  const leads: Lead[] = [];
  const keys: string[] = [];
  for (const c of chunks) {
    const key = `newsletter:${c.source_id}`;
    if (done.has(key) || keys.includes(key)) continue;
    if (!isFunderNewsletter(c.meta?.participants ?? [], c.title ?? "", c.meta?.bulk === true))
      continue;
    keys.push(key);
    if (leads.length >= 10) break;
    const excerpt = (c.body ?? "").replace(/\s+/g, " ").slice(0, 800);
    leads.push({
      source: "newsletter",
      title: c.title,
      url: key,
      note: `a funder's newsletter; find each call it announces on the funder's site. Text: ${excerpt}`,
    });
  }
  return { leads, keys };
}

export async function collectLeads(
  rows: readonly OpportunityRow[],
  watch: readonly WatchRow[],
  now: Date,
  opts: { maxWatch?: number; sources?: readonly SourceRow[] } = {}
): Promise<Collected> {
  const known = knownIndex(rows, watch);
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  const fresh: Lead[] = [];
  const add = (l: Lead, code?: string) => {
    const k = urlKey(l.url) ?? l.url;
    if (seen.has(k) || known.has({ url: l.url, title: l.title, code })) return;
    seen.add(k);
    fresh.push(l);
  };

  for (const term of EU_TERMS) {
    try {
      const results = await euSearch(term);
      counts.eu_results = (counts.eu_results ?? 0) + results.length;
      for (const l of euLeadsFrom(results, now)) add(l, l.title.match(/\(([^()]+)\)$/)?.[1]);
    } catch (err) {
      errors.push(`eu "${term}": ${String(err).slice(0, 120)}`);
    }
  }
  for (const term of FDB_TERMS) {
    try {
      const cards = fdbLeadsFrom(await fdbSearch(term));
      counts.fdb_results = (counts.fdb_results ?? 0) + cards.length;
      for (const l of cards) add(l);
    } catch (err) {
      errors.push(`fdb "${term}": ${String(err).slice(0, 120)}`);
    }
  }
  // Funders' own feeds and listing pages, then their newsletters in hr@.
  const fromSources = await sourceLeads(opts.sources ?? [], known, now);
  for (const l of fromSources.leads) add(l);
  errors.push(...fromSources.errors.slice(0, 10));
  counts.source_leads = fromSources.leads.length;
  counts.sources_failing = fromSources.errors.length;
  const letters = await newsletterLeads(watch, now).catch(() => ({
    leads: [] as Lead[],
    keys: [] as string[],
  }));
  fresh.push(...letters.leads);
  counts.newsletters = letters.leads.length;
  counts.new_leads = fresh.length;

  // Tracked pages, re-read for changed dates, amounts and status words.
  const byUrl = new Map(watch.map((w) => [w.url, w]));
  const pages = pagesToWatch(rows, watch, now, opts.maxWatch ?? 80);
  const at = now.toISOString();
  const read = await pool(pages, 6, async (p) => {
    try {
      const res = await safeFetch(p.url, { headers: { "User-Agent": UA }, timeoutMs: 12_000 });
      const html = await res.text();
      // 499 is the radar's own mark for a captcha page: it answered, but not with the programme.
      if (classifyBlock(res.status, res.url, html, 1) === "captcha")
        return { p, status: 499, hash: null };
      return { p, status: res.status, hash: res.ok ? pageFingerprint(html) : null };
    } catch {
      return { p, status: 0, hash: null };
    }
  });
  const changed: Lead[] = [];
  const saved: WatchRow[] = [];
  for (const { p, status, hash } of read) {
    const prev = byUrl.get(p.url);
    const moved = hash != null && prev?.content_hash != null && prev.content_hash !== hash;
    // A page that stopped answering is worth a look too: programmes move or end.
    const gone = status >= 400 && (prev?.last_status ?? 200) < 400;
    for (const r of moved || gone ? p.rows : []) {
      changed.push({
        source: "watch",
        title: r.name,
        url: p.url,
        note: moved
          ? "its dates, amounts or status words changed since the last check"
          : `the page now answers ${status}`,
        knownId: r.id,
      });
    }
    saved.push({
      url: p.url,
      opportunity_id: p.rows[0]!.id,
      content_hash: hash ?? prev?.content_hash ?? null,
      last_fetched_at: at,
      last_changed_at: moved ? at : (prev?.last_changed_at ?? null),
      last_status: status,
      title: prev?.title ?? null,
      dismissed_reason: prev?.dismissed_reason ?? null,
    });
  }
  counts.pages_read = read.length;
  counts.pages_changed = changed.length;
  if (errors.length)
    logger.warn({ errors: errors.slice(0, 5) }, "funding collect: some sources failed");
  return {
    leads: [...changed, ...fresh],
    watch: saved,
    sourceUpdates: fromSources.updates,
    newsletterKeys: letters.keys,
    counts,
    errors,
  };
}
