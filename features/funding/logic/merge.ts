/**
 * How a night's findings become rows: the radar's facts are updated, Ajna's own columns are never
 * touched, a fact the run did not report is kept (a partial check must not erase what we knew),
 * and every change that matters to her (deadline, status, value, eligibility, link) is logged.
 */
import {
  addedByPerson,
  isTech,
  untouchedByAjna,
  type ChangeEntry,
  type Finding,
  type OpportunityRow,
} from "./types";

/** The radar's columns a finding fills. */
export const FACT_FIELDS = [
  "name",
  "funder",
  "category",
  "level",
  "what_we_get",
  "value_text",
  "value_eur_max",
  "funding_rate",
  "deadline_at",
  "deadline_kind",
  "deadline_note",
  "radar_status",
  "eligibility",
  "eligibility_reason",
  "unlocked_by",
  "fit_score",
  "fit_reason",
  "effort",
  "what_we_need",
  "apply_url",
  "source_url",
  "evidence",
  "checked_on",
] as const;
type FactField = (typeof FACT_FIELDS)[number];
export type Facts = Partial<Record<FactField, string | number | null>>;

/** The changes worth telling Ajna about; the rest (wording, evidence) just update. */
export const TRACKED_FIELDS: readonly FactField[] = [
  "deadline_at",
  "deadline_kind",
  "radar_status",
  // The number, not the wording: "€500k" and "EUR 500,000" are no change for Ajna.
  "value_eur_max",
  "eligibility",
  "apply_url",
];

/** At most this many change entries are kept per row, newest last. */
const MAX_LOG = 40;

export function findingFacts(f: Finding): Facts {
  return {
    name: f.name,
    funder: f.funder ?? null,
    category: f.category,
    level: f.level ?? null,
    what_we_get: f.what_we_get ?? null,
    value_text: f.value_text ?? null,
    value_eur_max: f.value_eur_max ?? null,
    funding_rate: f.funding_rate ?? null,
    deadline_at: f.deadline_at ?? null,
    deadline_kind: f.deadline_kind,
    deadline_note: f.deadline_note ?? null,
    radar_status: f.status,
    eligibility: f.eligibility_for_us,
    eligibility_reason: f.eligibility_reason ?? null,
    unlocked_by: f.unlocked_by ?? null,
    fit_score: f.fit_score ?? null,
    fit_reason: f.fit_reason ?? null,
    effort: f.effort ?? null,
    what_we_need: f.what_we_need ?? null,
    apply_url: f.apply_url ?? null,
    source_url: f.source_url,
    evidence: f.evidence ?? null,
    checked_on: f.checked_on ?? null,
  };
}

const same = (a: unknown, b: unknown) => {
  if (a == null && b == null) return true;
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  // Timestamps arrive in different spellings of the same instant.
  if (typeof a === "string" && typeof b === "string" && /^\d{4}-\d{2}-\d{2}T/.test(a)) {
    return Date.parse(a) === Date.parse(b);
  }
  return a === b;
};

/** "unknown" says nothing new, so it never overwrites a known status, eligibility or kind. */
const UNINFORMATIVE: Partial<Record<FactField, string>> = {
  radar_status: "unknown",
  eligibility: "unknown",
  deadline_kind: "unknown",
};

export interface Merged {
  /** The columns to write: the facts that changed, plus the bookkeeping. */
  patch: Record<string, unknown>;
  changes: ChangeEntry[];
  isNew: boolean;
}

export function mergeFinding(
  existing: OpportunityRow | undefined,
  finding: Finding,
  now: Date,
  via: string
): Merged {
  const at = now.toISOString();
  const facts = findingFacts(finding);
  if (!existing) {
    return {
      patch: {
        id: finding.id,
        ...facts,
        discovered_via: via,
        first_seen_at: at,
        last_checked_at: at,
        last_changed_at: at,
        ajna_status: "New",
      },
      changes: [],
      isNew: true,
    };
  }
  const patch: Record<string, unknown> = { last_checked_at: at };
  const changes: ChangeEntry[] = [];
  for (const field of FACT_FIELDS) {
    const next = facts[field];
    if (next == null) continue;
    if (UNINFORMATIVE[field] === next && existing[field] != null) continue;
    // A vaguer name for the same programme ("Transfer BONUS") keeps the more specific one.
    if (field === "name" && nameKey(String(existing.name)).includes(nameKey(String(next))))
      continue;
    // Rows a person typed in keep the name they gave them (a page of hers can be a whole category).
    if (field === "name" && addedByPerson(existing)) continue;
    // A row a person typed in or works on stays on that person's desk: a re-read never moves it
    // between Ajna's and Eman's Sheets (an edit made in the old Sheet that hour would be lost).
    if (
      field === "category" &&
      !untouchedByAjna(existing) &&
      isTech({ category: String(next), funder: existing.funder }) !== isTech(existing)
    )
      continue;
    const prev = existing[field] as string | number | null;
    if (same(prev, next)) continue;
    // The same page written differently (case, a trailing slash) is no new link.
    if (field === "apply_url" && prev != null && urlKey(String(prev)) === urlKey(String(next)))
      continue;
    patch[field] = next;
    if (TRACKED_FIELDS.includes(field)) changes.push({ at, field, from: prev ?? null, to: next });
  }
  if (changes.length) {
    patch.last_changed_at = at;
    patch.change_log = [...(existing.change_log ?? []), ...changes].slice(-MAX_LOG);
  }
  return { patch, changes, isNew: false };
}

/** A name compared loosely: case, accents, punctuation and filler words aside. */
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/\b(the|programme|program|for|der|die|das|und|and|von|des)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 80);
}

/** A page compared loosely: scheme, www, query, fragment and a trailing slash aside. */
export function urlKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "").toLowerCase();
    // A site's home page names the funder, not one programme, so it never matches alone.
    if (path === "" || path === "/index.html") return null;
    return `${u.hostname.replace(/^www\./, "").toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

const words = (name: string) =>
  new Set(
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/ß/g, "ss")
      .split(/[^a-z0-9]+/)
      .filter(
        (w) => w.length >= 3 && !/^(the|for|and|der|die|das|und|von|des|programme|program)$/.test(w)
      )
  );

/**
 * Two names for the same programme: equal, one inside the other ("Forschungszulage" and
 * "Forschungszulage (BSFZ)"), or one's words all in the other ("EIT Health Catapult" and "EIT
 * Health Catapult start-up competition"). A word on each side that the other lacks means two
 * programmes: "Transfer BONUS Wissenschaft" and "... Gamification", or Google's "Start tier" and
 * "Scale tier", share a page and most words and are still different.
 */
export function similarNames(a: string, b: string): boolean {
  const ka = nameKey(a);
  const kb = nameKey(b);
  if (ka === kb) return ka.length > 0;
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (short.length >= 8 && long.includes(short)) return true;
  const wa = words(a);
  const wb = words(b);
  const [small, big] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
  return small.size >= 2 && [...small].every((w) => big.has(w));
}

/**
 * Which existing row a finding is about: its own id, else the same official page under a similar
 * name, else the same name. A research run that coins a second id for a programme we already
 * track would otherwise show it twice; one page (a funder's brochure) can describe many.
 */
export function matchExisting(
  finding: Finding,
  rows: readonly OpportunityRow[]
): OpportunityRow | undefined {
  const byId = rows.find((r) => r.id === finding.id);
  if (byId) return byId;
  const url = urlKey(finding.source_url);
  if (url) {
    const byUrl = rows.find(
      (r) => urlKey(r.source_url) === url && similarNames(r.name, finding.name)
    );
    if (byUrl) return byUrl;
  }
  const key = nameKey(finding.name);
  if (key.length >= 6) return rows.find((r) => nameKey(r.name) === key);
  return undefined;
}

/**
 * The status shown, from the facts and the clock: a fixed deadline that has passed is closed,
 * whatever the last check said.
 */
export function effectiveStatus(
  row: Pick<OpportunityRow, "radar_status" | "deadline_at" | "deadline_kind">,
  now: Date
): OpportunityRow["radar_status"] {
  if (
    row.deadline_at &&
    Date.parse(row.deadline_at) <= now.getTime() &&
    row.deadline_kind !== "rolling"
  ) {
    return "closed";
  }
  return row.radar_status;
}
