/**
 * The Funding Radar's tables (supabase/migrations/20261128220000_funding_radar.sql), through
 * PostgREST with the service role. Every failure throws: a radar that silently loses a write
 * would show Ajna stale deadlines as if they were checked.
 */
import { supabaseFetch } from "@features/admin/server/supabase";

import type { DraftBlock, FactRecord } from "../logic/draft";
import type { MailChunk } from "../logic/outcomes";
import type { OpportunityRow } from "../logic/types";

const ROWS = "/rest/v1/funding_opportunity";
const RUNS = "/rest/v1/funding_run";
const WATCH = "/rest/v1/funding_watch";
/** PostgREST's row cap; the radar is far below it, and reaching it must be loud. */
const MAX_ROWS = 1000;
const MINIMAL = { Prefer: "return=minimal" };

async function must(res: Response, what: string): Promise<Response> {
  if (!res.ok) {
    throw new Error(`${what}_${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  }
  return res;
}

export async function loadRows(): Promise<OpportunityRow[]> {
  const res = await must(
    await supabaseFetch(`${ROWS}?select=*&order=id.asc&limit=${MAX_ROWS}`),
    "funding_rows"
  );
  const rows = (await res.json()) as OpportunityRow[];
  if (rows.length >= MAX_ROWS) throw new Error("funding_rows_at_cap");
  return rows;
}

export async function insertRow(row: Record<string, unknown>): Promise<void> {
  await must(
    await supabaseFetch(ROWS, { method: "POST", body: JSON.stringify(row), headers: MINIMAL }),
    "funding_insert"
  );
}

/** `onlyIf`: a further PostgREST filter ("&draft=is.null"); a row it doesn't match is left alone. */
export async function patchRow(
  id: string,
  patch: Record<string, unknown>,
  onlyIf = ""
): Promise<void> {
  await must(
    await supabaseFetch(`${ROWS}?id=eq.${encodeURIComponent(id)}${onlyIf}`, {
      method: "PATCH",
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
      headers: MINIMAL,
    }),
    "funding_patch"
  );
}

/** A grant's first draft (logic/draft.ts). One that has one, waiting or on its page, keeps it. */
export const saveDraft = (id: string, blocks: readonly DraftBlock[]): Promise<void> =>
  patchRow(id, { draft: JSON.stringify(blocks) }, "&draft=is.null&draft_published_at=is.null");

export async function startRun(kind: "scout" | "sync" | "audit"): Promise<number | null> {
  const res = await supabaseFetch(RUNS, {
    method: "POST",
    body: JSON.stringify({ kind }),
    headers: { Prefer: "return=representation" },
  });
  if (!res.ok) return null;
  const [row] = (await res.json()) as { id: number }[];
  return row?.id ?? null;
}

export async function finishRun(
  id: number | null,
  ok: boolean,
  counts: Record<string, unknown>,
  error?: string
): Promise<void> {
  if (id == null) return;
  await supabaseFetch(`${RUNS}?id=eq.${id}`, {
    method: "PATCH",
    body: JSON.stringify({
      finished_at: new Date().toISOString(),
      ok,
      counts,
      error: error?.slice(0, 1000) ?? null,
    }),
    headers: MINIMAL,
  });
}

/**
 * Whether today's daily email (a Berlin day, YYYY-MM-DD) went out already: Ajna's (`daily_email`)
 * or Eman's (`tech_daily_email`).
 */
export async function dailyEmailSent(
  day: string,
  key: "daily_email" | "tech_daily_email" = "daily_email"
): Promise<boolean> {
  const res = await must(
    await supabaseFetch(
      `${RUNS}?select=id&kind=eq.sync&counts->>${key}=eq.${encodeURIComponent(day)}&limit=1`
    ),
    "funding_runs"
  );
  return ((await res.json()) as unknown[]).length > 0;
}

export interface WatchRow {
  url: string;
  opportunity_id: string | null;
  content_hash: string | null;
  last_fetched_at: string | null;
  last_changed_at: string | null;
  last_status: number | null;
  title: string | null;
  dismissed_reason: string | null;
}

export async function loadWatch(): Promise<WatchRow[]> {
  const res = await must(
    await supabaseFetch(`${WATCH}?select=*&limit=${MAX_ROWS}`),
    "funding_watch"
  );
  return (await res.json()) as WatchRow[];
}

export async function saveWatch(rows: WatchRow[]): Promise<void> {
  // One row per page: an upsert that names a page twice is refused whole.
  rows = [...new Map(rows.map((r) => [r.url, r])).values()];
  if (!rows.length) return;
  await must(
    await supabaseFetch(`${WATCH}?on_conflict=url`, {
      method: "POST",
      body: JSON.stringify(rows),
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    }),
    "funding_watch_save"
  );
}

// ---- The coverage grid ---------------------------------------------------------------------

const CELLS = "/rest/v1/funding_cell";

export interface CellRow {
  key: string;
  line: string;
  geo: string;
  last_searched_at: string | null;
  searches: number;
  found: number;
}

export async function loadCells(): Promise<CellRow[]> {
  const res = await must(
    await supabaseFetch(`${CELLS}?select=*&limit=${MAX_ROWS}`),
    "funding_cells"
  );
  return (await res.json()) as CellRow[];
}

/** New cells (a new line of business) join the grid unsearched; existing ones are left alone. */
export async function addCells(cells: { key: string; line: string; geo: string }[]): Promise<void> {
  if (!cells.length) return;
  await must(
    await supabaseFetch(`${CELLS}?on_conflict=key`, {
      method: "POST",
      body: JSON.stringify(cells),
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    }),
    "funding_cells_add"
  );
}

export async function markCellSearched(cell: CellRow, found: number, at: string): Promise<void> {
  await must(
    await supabaseFetch(`${CELLS}?key=eq.${encodeURIComponent(cell.key)}`, {
      method: "PATCH",
      body: JSON.stringify({
        last_searched_at: at,
        searches: cell.searches + 1,
        found: cell.found + found,
      }),
      headers: MINIMAL,
    }),
    "funding_cell_mark"
  );
}

// ---- Funders' own feeds, pages and newsletters -----------------------------------------------

const SOURCES = "/rest/v1/funding_source";

export interface SourceRow {
  url: string;
  kind: "rss" | "listing" | "newsletter";
  geo: string | null;
  area: string | null;
  language: string | null;
  sender: string | null;
  added_by: string;
  active: boolean;
  seen: string[];
  last_fetched_at: string | null;
  last_status: number | null;
  last_error: string | null;
  items_found: number;
  last_found_at: string | null;
}

export async function loadSources(): Promise<SourceRow[]> {
  const res = await must(
    await supabaseFetch(`${SOURCES}?select=*&limit=${MAX_ROWS}`),
    "funding_sources"
  );
  return (await res.json()) as SourceRow[];
}

export async function patchSource(url: string, patch: Partial<SourceRow>): Promise<void> {
  await must(
    await supabaseFetch(`${SOURCES}?url=eq.${encodeURIComponent(url)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
      headers: MINIMAL,
    }),
    "funding_source_patch"
  );
}

/** New sources only: one already known keeps its memory of what it showed. */
export async function addSources(
  rows: {
    url: string;
    kind: string;
    geo: string | null;
    area: string | null;
    language: string | null;
    sender: string | null;
    added_by: string;
  }[]
): Promise<void> {
  const unique = [...new Map(rows.map((r) => [r.url, r])).values()];
  if (!unique.length) return;
  await must(
    await supabaseFetch(`${SOURCES}?on_conflict=url`, {
      method: "POST",
      body: JSON.stringify(unique),
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    }),
    "funding_sources_add"
  );
}

// ---- "Check by hand": the person's own columns --------------------------------------------

const MANUAL = "/rest/v1/funding_manual";

export interface ManualRow {
  url: string;
  checked_on: string | null;
  note: string | null;
}

export async function loadManual(): Promise<ManualRow[]> {
  const res = await must(
    await supabaseFetch(`${MANUAL}?select=url,checked_on,note&limit=${MAX_ROWS}`),
    "funding_manual"
  );
  return (await res.json()) as ManualRow[];
}

export async function saveManual(rows: ManualRow[]): Promise<void> {
  const unique = [...new Map(rows.map((r) => [r.url, r])).values()];
  if (!unique.length) return;
  await must(
    await supabaseFetch(`${MANUAL}?on_conflict=url`, {
      method: "POST",
      body: JSON.stringify(unique.map((r) => ({ ...r, updated_at: new Date().toISOString() }))),
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    }),
    "funding_manual_save"
  );
}

/** The team's mail Jarvis indexed since a time (threads, newest part last), for funders' replies. */
export async function loadMail(since: string): Promise<MailChunk[]> {
  const res = await must(
    await supabaseFetch(
      `/rest/v1/brain_chunk?select=source_id,title,body,meta&source=eq.gmail&updated_at=gte.${encodeURIComponent(since)}&order=updated_at.desc&limit=800`
    ),
    "funding_mail"
  );
  return (await res.json()) as MailChunk[];
}

/** The brain's records a draft's facts name ("<source>/<id>"); one that isn't there is left out. */
export async function loadRecords(ids: readonly string[]): Promise<FactRecord[]> {
  const out: FactRecord[] = [];
  for (const id of ids) {
    const slash = id.indexOf("/");
    const res = await must(
      await supabaseFetch(
        `/rest/v1/brain_chunk?select=title,url,body,period_end,updated_at&source=eq.${encodeURIComponent(id.slice(0, slash))}&source_id=eq.${encodeURIComponent(id.slice(slash + 1))}&limit=1`
      ),
      "funding_records"
    );
    const [found] = (await res.json()) as Omit<FactRecord, "id">[];
    if (found) out.push({ id, ...found });
  }
  return out;
}
