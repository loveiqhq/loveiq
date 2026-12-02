/**
 * "Check by hand" (Eman, 29 Nov 2026): every page the radar cannot read itself goes on a list for
 * a person, with what to look for. Rebuilt every hour from the sources and the watched programme
 * pages; the person's own columns (Checked on, Notes) are kept by address in funding_manual.
 */
import type { OpportunityRow } from "./types";

export const MANUAL_TAB = "Check by hand";

export interface ManualItem {
  url: string;
  what: string;
  why: string;
  lookFor: string;
  lastTried: string | null;
  checkedOn: string | null;
  note: string | null;
}

export interface ManualSource {
  url: string;
  kind: string;
  area: string | null;
  active: boolean;
  last_error: string | null;
  last_fetched_at: string | null;
}

export interface ManualWatch {
  url: string;
  opportunity_id: string | null;
  last_status: number | null;
  last_fetched_at: string | null;
}

const WHY: Record<string, string> = {
  captcha: "Captcha: robots are stopped",
  blocked: "The site blocks robots",
  "needs a browser": "The list is drawn by JavaScript: it needs a browser",
  unreachable: "The site did not answer",
};

/** The blocker a source recorded ("captcha: ...", "blocked: ..."), or null when it was read. */
export function blockerOf(lastError: string | null): string | null {
  const m = lastError?.match(/^(captcha|blocked|needs a browser|unreachable):/);
  return m ? m[1]! : null;
}

/** The status a watched page recorded, as a blocker: 499 is the radar's own mark for a captcha. */
export function blockerOfStatus(status: number | null): string | null {
  if (status == null || status < 400) return status === 0 ? "unreachable" : null;
  if (status === 499) return "captcha";
  if (status === 401 || status === 403 || status === 429) return "blocked";
  return "unreachable";
}

/** Every page to check by hand: blocked sources first, then programme pages we can no longer read. */
export function manualItems(
  sources: readonly ManualSource[],
  watch: readonly ManualWatch[],
  rows: readonly OpportunityRow[],
  kept: ReadonlyMap<string, { checked_on: string | null; note: string | null }>
): ManualItem[] {
  const out: ManualItem[] = [];
  for (const s of sources) {
    const b = blockerOf(s.last_error);
    if (!s.active || !b) continue;
    out.push({
      url: s.url,
      what: s.area ?? "A funder's announcements",
      why: WHY[b] ?? b,
      lookFor:
        s.kind === "rss"
          ? "New items in the feed since you last looked"
          : "New calls or programmes on this page since you last looked",
      lastTried: s.last_fetched_at,
      checkedOn: kept.get(s.url)?.checked_on ?? null,
      note: kept.get(s.url)?.note ?? null,
    });
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const w of watch) {
    const b = blockerOfStatus(w.last_status);
    const row = w.opportunity_id ? byId.get(w.opportunity_id) : undefined;
    if (!b || !row || !row.active) continue;
    out.push({
      url: w.url,
      what: `Programme page: ${row.name}`,
      why: WHY[b] ?? b,
      lookFor:
        "Is it still open, and are the deadline and the amount in the Radar tab still right?",
      lastTried: w.last_fetched_at,
      checkedOn: kept.get(w.url)?.checked_on ?? null,
      note: kept.get(w.url)?.note ?? null,
    });
  }
  return out;
}

export const MANUAL_HEADERS = [
  "What",
  "Link",
  "Why we can't read it",
  "What to look for",
  "Last tried",
  "Checked on (you)",
  "Notes (you)",
];

/** The tab's values: the header row, then the items, the least recently checked first. */
export function manualValues(items: readonly ManualItem[]): string[][] {
  const sorted = [...items].sort(
    (a, b) => (a.checkedOn ?? "").localeCompare(b.checkedOn ?? "") || a.what.localeCompare(b.what)
  );
  return [
    MANUAL_HEADERS,
    ...sorted.map((i) => [
      i.what,
      i.url,
      i.why,
      i.lookFor,
      i.lastTried?.slice(0, 10) ?? "",
      i.checkedOn ?? "",
      i.note ?? "",
    ]),
  ];
}

/** The person's own columns as the tab holds them now, by the Link column. */
export function readManualColumns(
  values: readonly (readonly unknown[])[]
): Map<string, { checked_on: string | null; note: string | null }> {
  const text = (v: unknown) => (v == null ? "" : String(v).trim());
  const header = (values[0] ?? []).map(text);
  const link = header.indexOf("Link");
  const checked = header.indexOf("Checked on (you)");
  const note = header.indexOf("Notes (you)");
  const out = new Map<string, { checked_on: string | null; note: string | null }>();
  if (link < 0) return out;
  for (const line of values.slice(1)) {
    const url = text(line[link]);
    if (!url) continue;
    out.set(url, {
      checked_on: checked >= 0 ? text(line[checked]) || null : null,
      note: note >= 0 ? text(line[note]) || null : null,
    });
  }
  return out;
}

/** Items nobody has checked in a week: the Monday email's reminder counts them. */
export const dueForCheck = (items: readonly ManualItem[], now: Date) =>
  items.filter(
    (i) => !i.checkedOn || now.getTime() - Date.parse(`${i.checkedOn}T12:00:00Z`) > 7 * 86_400_000
  );
