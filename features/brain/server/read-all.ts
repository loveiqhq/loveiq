import { supabaseFetch } from "@features/admin/server/supabase";

/**
 * Every row a PostgREST query matches, a page at a time: one read returns at most 1,000
 * rows and says nothing about the rest. Null when a page fails, or past the ceiling, so a
 * partial read is never passed off as the whole. `path` is a full `/rest/v1/...?` query
 * with a stable `order=`, or pages can repeat and skip rows. `onFail` hears which of the two
 * it was: to the caller both are the same null.
 */
export async function readAll<T>(
  path: string,
  maxRows = 20_000,
  onFail?: (why: string) => void
): Promise<T[] | null> {
  const rows: T[] = [];
  for (let offset = 0; offset < maxRows; offset += 1000) {
    const res = await supabaseFetch(`${path}&limit=1000&offset=${offset}`);
    const batch = res.ok ? ((await res.json().catch(() => null)) as T[] | null) : null;
    if (!Array.isArray(batch)) {
      onFail?.(`the page from row ${offset.toLocaleString("en-US")} on answered ${res.status}`);
      return null;
    }
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
  onFail?.(`${maxRows.toLocaleString("en-US")} rows or more, past this read's limit`);
  return null;
}
