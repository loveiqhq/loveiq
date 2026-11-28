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

import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

import { nameKey, urlKey } from "../logic/merge";
import { isPublicWebUrl, type OpportunityRow } from "../logic/types";
import type { WatchRow } from "./store";

export interface Lead {
  source: "eu" | "fdb" | "watch";
  title: string;
  url: string;
  note: string;
  /** For a changed page: the row it belongs to. */
  knownId?: string;
  /** For sorting: the soonest deadline the source states, if any. */
  deadline?: string;
}

const UA = "Mozilla/5.0 (compatible; FundingRadar/1.0)";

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
  counts: Record<string, number>;
  errors: string[];
}

export async function collectLeads(
  rows: readonly OpportunityRow[],
  watch: readonly WatchRow[],
  now: Date,
  opts: { maxWatch?: number } = {}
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
  counts.new_leads = fresh.length;

  // Tracked pages, re-read for changed dates, amounts and status words.
  const byUrl = new Map(watch.map((w) => [w.url, w]));
  const pages = pagesToWatch(rows, watch, now, opts.maxWatch ?? 80);
  const at = now.toISOString();
  const read = await pool(pages, 6, async (p) => {
    try {
      const res = await fetchWithTimeout(p.url, {
        headers: { "User-Agent": UA },
        timeoutMs: 12_000,
        redirect: "follow",
      });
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
  return { leads: [...changed, ...fresh], watch: saved, counts, errors };
}
