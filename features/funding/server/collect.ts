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
import { lookup } from "node:dns/promises";

import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

import { nameKey, urlKey } from "../logic/merge";
import { isFunderNewsletter, listingLinks, parseFeed, unseen, type Link } from "../logic/sources";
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
}

const UA = "Mozilla/5.0 (compatible; FundingRadar/1.0)";

/** Private, loopback, link-local, carrier-grade NAT, multicast and unique-local addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (ip.includes(":")) {
    const v = ip.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return (
      v === "::1" || v === "::" || /^fe[89ab]/.test(v) || /^f[cd]/.test(v) || v.startsWith("ff")
    );
  }
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/**
 * A fetch for an address the radar did not choose itself (a page an agent reported, a source it
 * added): public web addresses only, the host resolved and refused when any of its addresses is
 * private, and every redirect hop checked the same way. The risk is a request into the runner's
 * own network; what comes back is only fingerprinted or read for links.
 */
async function safeFetch(
  url: string,
  init: { headers: Record<string, string>; timeoutMs: number }
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    if (!isPublicWebUrl(current)) throw new Error("not a public web address");
    const addrs = await lookup(new URL(current).hostname, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
      throw new Error("resolves to a private address");
    }
    const res = await fetchWithTimeout(current, { ...init, redirect: "manual" });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return res;
    current = new URL(next, current).toString();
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
    .replace(/<[^>]+>/g, " ")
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
    const link = card.match(/card--title">\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const path = link[1]!;
    if (!/Foerderprogramm\/(Bund|EU|Land\/Berlin)\//.test(path)) continue;
    const status = card.match(/subtitle--text">\s*<strong>([\s\S]*?)<\/strong>/);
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

/**
 * What matters on a programme page: its dates, amounts and status words, in order. A page that
 * only changed its news teaser or a counter keeps its fingerprint, so it is not re-checked.
 */
export function pageFingerprint(html: string): string {
  const text = decode(html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " "));
  const tokens = [
    ...new Set((text.match(TOKENS) ?? []).map((t) => t.toLowerCase().replace(/\s+/g, " "))),
  ];
  return createHash("sha256").update(tokens.join("|")).digest("hex").slice(0, 32);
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
  const readable = sources.filter(
    (s) => s.active && s.kind !== "newsletter" && isPublicWebUrl(s.url)
  );
  const results = await pool(readable, 6, async (src) => {
    try {
      const res = await safeFetch(src.url, {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,*/*",
        },
        timeoutMs: 15_000,
      });
      if (!res.ok)
        return {
          src,
          status: res.status,
          links: null as Link[] | null,
          error: `http ${res.status}`,
        };
      const body = await res.text();
      const links = src.kind === "rss" ? parseFeed(body, res.url) : listingLinks(body, res.url);
      return { src, status: res.status, links, error: links.length ? null : "no links found" };
    } catch (err) {
      return { src, status: 0, links: null, error: String(err).slice(0, 120) };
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
        patch: { last_fetched_at: at, last_status: status, last_error: error },
      });
      continue;
    }
    const { fresh } = unseen(links, src.seen ?? []);
    const unknown = fresh.filter((l) => !known.has({ url: l.url, title: l.title }));
    const taken = unknown.slice(0, PER_SOURCE);
    // Remembered: what we pass on tonight and what the radar already knows. Held-back links stay unread.
    const read = new Set(
      [...taken, ...fresh.filter((l) => !unknown.includes(l))].map((l) => urlKey(l.url) ?? l.url)
    );
    const seenNow = unseen(
      links.filter((l) => read.has(urlKey(l.url) ?? l.url)),
      src.seen ?? []
    ).seen;
    for (const l of taken) {
      leads.push({
        source: src.kind === "rss" ? "feed" : "listing",
        // Another site's words: kept short, and marked as data in the prompt.
        title: l.title.slice(0, 160),
        url: l.url,
        note: src.area ?? "a funder's own announcements",
      });
    }
    updates.push({
      url: src.url,
      patch: {
        last_fetched_at: at,
        last_status: status,
        last_error: error,
        seen: seenNow,
        ...(taken.length
          ? { items_found: (src.items_found ?? 0) + taken.length, last_found_at: at }
          : {}),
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
      const html = res.ok ? await res.text() : "";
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
