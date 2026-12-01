/**
 * Ajna edits her columns (status, owner, notes, target date, applied on) in the Sheet or in
 * Notion. Each sync compares both with what was last published there: a column that differs was
 * edited by her and wins. Changed in both to different values: the Sheet wins (her main working
 * file, per her Grants Workbook) and the conflict is noted.
 */
import { HUMAN_KEYS, type HumanFields, type OpportunityRow } from "./types";

const norm = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  // A date cell may come back as "2027-01-31" or "2027-01-31T00:00:00.000Z".
  return /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(s) ? s.slice(0, 10) : s;
};

const DATE_KEYS: ReadonlySet<string> = new Set(["our_deadline", "applied_on"]);

/** A date as Ajna may type it: 2027-01-31, 31.01.2027 or 31/01/2027. Anything else: undefined. */
export function asDay(v: string | null): string | null | undefined {
  if (v == null) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return Number.isNaN(Date.parse(iso)) ? undefined : iso;
}

export interface Reconciled {
  human: HumanFields;
  /** Something Ajna edited since the last publish. */
  edited: boolean;
  source: "sheet" | "notion" | null;
  conflicts: string[];
}

export function reconcileHuman(
  row: OpportunityRow,
  sheet: HumanFields | undefined,
  notion: HumanFields | undefined
): Reconciled {
  const published = row.published_human ?? {};
  const human = {} as HumanFields;
  const conflicts: string[] = [];
  let edited = false;
  let source: Reconciled["source"] = null;
  for (const key of HUMAN_KEYS) {
    const base = norm(key in published ? published[key] : row[key]);
    let fromSheet = sheet ? norm(sheet[key]) : base;
    let fromNotion = notion ? norm(notion[key]) : base;
    if (DATE_KEYS.has(key)) {
      // Not a date (a typo, "next week"): ignored, and said so, rather than refused by the table.
      const day = (v: string | null, where: string) => {
        const d = asDay(v);
        if (d !== undefined) return d;
        conflicts.push(`${key}: "${v}" in ${where} is not a date, ignored`);
        return base;
      };
      fromSheet = day(fromSheet, "the Sheet");
      fromNotion = day(fromNotion, "Notion");
    }
    const sheetEdited = fromSheet !== base;
    const notionEdited = fromNotion !== base;
    let value = norm(row[key]);
    if (sheetEdited && notionEdited && fromSheet !== fromNotion) {
      conflicts.push(`${key}: Sheet "${fromSheet ?? ""}" kept over Notion "${fromNotion ?? ""}"`);
      value = fromSheet;
      source = "sheet";
    } else if (sheetEdited) {
      value = fromSheet;
      source ??= "sheet";
    } else if (notionEdited) {
      value = fromNotion;
      source ??= "notion";
    }
    if (value !== norm(row[key])) edited = true;
    human[key] = value;
  }
  return { human, edited, source, conflicts };
}
