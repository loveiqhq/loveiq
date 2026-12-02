/**
 * The Google Sheet "LoveIQ Funding Radar": what each column shows, and how Ajna's own columns are
 * read back. The "Radar" tab holds every row; the other tabs are views of it built with FILTER
 * formulas, so she edits in one place only. The sync rewrites the radar's columns every hour and
 * keeps hers: it reads them first and writes them back with the rest.
 */
import { effectiveStatus } from "./merge";
import { AJNA_STATUSES, isRuledOut, type HumanFields, type OpportunityRow } from "./types";

export const RADAR_TAB = "Radar";
export const RULED_OUT_TAB = "Ruled out";
export const BEST_VALUE_TAB = "Best value";
export const UNLOCKS_TAB = "What unlocks most";

const BERLIN = "Europe/Berlin";

/** "Fri 31 Jan 2027, 23:59" in Berlin time. */
export function berlinTime(iso: string): string {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: BERLIN,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: BERLIN,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${date.replace(",", "")}, ${time}`;
}

/** Whole days left, rounded down; 0 on the last day; null when there is no deadline or it passed. */
export function daysLeft(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const left = Date.parse(iso) - now.getTime();
  return left > 0 ? Math.floor(left / 86_400_000) : null;
}

const LABEL: Record<string, string> = {
  grant: "Grant",
  tax_credit: "Tax credit",
  subsidy: "Subsidy",
  loan: "Loan",
  voucher: "Voucher",
  competition_prize: "Prize / competition",
  accelerator_non_dilutive: "Programme (no equity)",
  equity_investment: "Equity (takes shares)",
  cloud_ai_credits: "AI / cloud credits",
  software_perks: "Software perks",
  research_collaboration: "Research collaboration",
  other: "Other",
  eu: "EU",
  germany_federal: "Germany (federal)",
  berlin: "Berlin",
  germany_other_state: "Germany (other state)",
  austria: "Austria",
  bosnia_herzegovina: "Bosnia and Herzegovina",
  western_balkans: "Western Balkans",
  international: "International",
  private: "Private",
  open: "Open",
  forthcoming: "Opens soon",
  closed: "Closed",
  unknown: "Unknown",
  clear: "We qualify",
  likely: "Likely",
  gated: "Depends (see why)",
  needs_other_entity: "Needs another company",
  not_eligible: "Not eligible",
  low: "Low",
  medium: "Medium",
  high: "High",
  fixed: "Fixed date",
  cutoffs: "Cut-off dates",
  rolling: "Rolling",
  annual: "Every year",
};
export const label = (v: string | null | undefined) => (v ? (LABEL[v] ?? v) : "");

type Cell = string | number;
interface Column {
  header: string;
  /** Ajna's own column: read back before every rewrite. */
  human?: keyof HumanFields;
  width: number;
  value: (r: OpportunityRow, now: Date) => Cell;
}

const latestChange = (r: OpportunityRow) => {
  const c = r.change_log?.[r.change_log.length - 1];
  if (!c) return "";
  const show = (v: string | number | null) =>
    v == null
      ? "none"
      : typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)
        ? berlinTime(v)
        : String(v);
  return `${c.at.slice(0, 10)}: ${c.field.replace(/_/g, " ")} ${show(c.from)} → ${show(c.to)}`;
};

/** The Radar tab's columns, left to right. The ID stays last: it is what the sync keys on. */
export const COLUMNS: readonly Column[] = [
  { header: "Name", width: 260, value: (r) => r.name },
  { header: "Funder", width: 170, value: (r) => r.funder ?? "" },
  { header: "Type", width: 150, value: (r) => label(r.category) },
  { header: "What we get", width: 320, value: (r) => r.what_we_get ?? "" },
  { header: "Value (max €)", width: 110, value: (r) => r.value_eur_max ?? "" },
  { header: "Amount (as stated)", width: 220, value: (r) => r.value_text ?? "" },
  {
    header: "Apply until (Berlin time)",
    width: 190,
    value: (r) => (r.deadline_at ? berlinTime(r.deadline_at) : label(r.deadline_kind)),
  },
  { header: "Days left", width: 80, value: (r, now) => daysLeft(r.deadline_at, now) ?? "" },
  { header: "Deadline note", width: 260, value: (r) => r.deadline_note ?? "" },
  { header: "Open?", width: 100, value: (r, now) => label(effectiveStatus(r, now)) },
  { header: "Can we apply?", width: 150, value: (r) => label(r.eligibility) },
  { header: "Why", width: 320, value: (r) => r.eligibility_reason ?? "" },
  { header: "Fits once we build", width: 200, value: (r) => r.unlocked_by ?? "" },
  { header: "Fit (0-10)", width: 80, value: (r) => r.fit_score ?? "" },
  { header: "Why it fits", width: 320, value: (r) => r.fit_reason ?? "" },
  { header: "Effort", width: 80, value: (r) => label(r.effort) },
  { header: "What we need to apply", width: 320, value: (r) => r.what_we_need ?? "" },
  { header: "Apply here", width: 220, value: (r) => r.apply_url ?? "" },
  { header: "Official page", width: 220, value: (r) => r.source_url ?? "" },
  { header: "Funding rate", width: 180, value: (r) => r.funding_rate ?? "" },
  { header: "Where", width: 140, value: (r) => label(r.level) },
  { header: "Your status", human: "ajna_status", width: 130, value: (r) => r.ajna_status ?? "" },
  { header: "Owner", human: "owner", width: 110, value: (r) => r.owner ?? "" },
  { header: "Your notes", human: "notes", width: 300, value: (r) => r.notes ?? "" },
  {
    header: "Your target date",
    human: "our_deadline",
    width: 120,
    value: (r) => r.our_deadline ?? "",
  },
  { header: "Applied on", human: "applied_on", width: 110, value: (r) => r.applied_on ?? "" },
  { header: "First seen", width: 100, value: (r) => r.first_seen_at.slice(0, 10) },
  {
    header: "Last checked",
    width: 100,
    value: (r) => (r.last_checked_at ?? r.checked_on ?? "").slice(0, 10),
  },
  { header: "Latest change", width: 300, value: (r) => latestChange(r) },
  { header: "Evidence (funder's words)", width: 360, value: (r) => r.evidence ?? "" },
  { header: "ID", width: 200, value: (r) => r.id },
];

export const HEADERS = COLUMNS.map((c) => c.header);
export const ID_COLUMN = COLUMNS.length - 1;
export const STATUS_OPTIONS = [...AJNA_STATUSES];

/**
 * The order Ajna reads in: open things with a deadline first (soonest first), then open rolling
 * ones by fit, then the rest; closed and not-eligible last. What none of us can apply to is on the
 * Ruled out tab instead.
 */
export function sortForSheet(
  rows: readonly OpportunityRow[],
  now: Date,
  keep: (r: OpportunityRow) => boolean = () => false
): OpportunityRow[] {
  const tier = (r: OpportunityRow) => {
    const status = effectiveStatus(r, now);
    if (status === "closed" || r.eligibility === "not_eligible") return 3;
    if (r.deadline_at) return 0;
    return status === "forthcoming" ? 2 : 1;
  };
  return [...rows]
    .filter((r) => (r.active && !isRuledOut(r)) || keep(r))
    .sort(
      (a, b) =>
        tier(a) - tier(b) ||
        (tier(a) === 0 ? Date.parse(a.deadline_at!) - Date.parse(b.deadline_at!) : 0) ||
        (b.fit_score ?? -1) - (a.fit_score ?? -1) ||
        a.name.localeCompare(b.name)
    );
}

/** A row with a value in one of her own columns stays on the Radar tab, so the value is kept. */
export const keptBy =
  (extras: Extras) =>
  (r: OpportunityRow): boolean =>
    (extras.byId.get(r.id) ?? []).some((v) => String(v ?? "").trim() !== "");

const BRING_BACK = "Bring back? (type yes)";
export const RULED_OUT_HEADERS = [
  "Programme",
  "Funder",
  "Why we can't apply",
  "Link",
  BRING_BACK,
  "ID",
] as const;

/**
 * The Ruled out tab: the radar's verdicts that none of us can apply, and why, so nobody
 * researches them again. Anything typed in "Bring back" makes the row hers: back on the Radar.
 */
export function ruledOutValues(
  rows: readonly OpportunityRow[],
  keep: (r: OpportunityRow) => boolean = () => false
): Cell[][] {
  return [
    [...RULED_OUT_HEADERS],
    ...rows
      .filter((r) => isRuledOut(r) && !keep(r))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => [
        r.name,
        r.funder ?? "",
        r.eligibility_reason || r.fit_reason || "",
        r.apply_url || r.source_url || "",
        "",
        r.id,
      ]),
  ];
}

/** The IDs she asked to bring back: any value in the Ruled out tab's "Bring back" column. */
export function readBringBack(values: readonly (readonly unknown[])[]): string[] {
  const head = (values[0] ?? []).map((v) => String(v ?? "").trim());
  const ask = head.indexOf(BRING_BACK);
  const id = head.indexOf("ID");
  if (ask < 0 || id < 0) return [];
  return values
    .slice(1)
    .filter((row) => String(row[ask] ?? "").trim() !== "")
    .map((row) => String(row[id] ?? "").trim())
    .filter(Boolean);
}

/** Columns Ajna added herself: kept, by ID, after the radar's own. */
export interface Extras {
  headers: string[];
  byId: Map<string, string[]>;
}

/** The Radar tab's values: the header row, then one row per opportunity, her own columns last. */
export function radarValues(
  rows: readonly OpportunityRow[],
  now: Date,
  extras: Extras = { headers: [], byId: new Map() }
): Cell[][] {
  return [
    [...HEADERS, ...extras.headers],
    ...sortForSheet(rows, now, keptBy(extras)).map((r) => [
      ...COLUMNS.map((c) => c.value(r, now)),
      ...extras.headers.map((_, i) => extras.byId.get(r.id)?.[i] ?? ""),
    ]),
  ];
}

const cellText = (v: unknown) => (v == null ? "" : String(v).trim());

/** The columns she added (any header the radar does not write), with their values by ID. */
export function extraColumns(values: readonly (readonly unknown[])[]): Extras {
  const header = (values[0] ?? []).map(cellText);
  const idAt = header.indexOf("ID");
  const at = header.flatMap((h, i) => (h && !HEADERS.includes(h) ? [i] : []));
  const byId = new Map<string, string[]>();
  if (idAt >= 0) {
    for (const line of values.slice(1)) {
      const id = cellText(line[idAt]);
      if (id)
        byId.set(
          id,
          at.map((i) => cellText(line[i]))
        );
    }
  }
  return { headers: at.map((i) => header[i]!), byId };
}

/** A row she typed into the Radar tab herself: a name, no ID yet. */
export interface ManualRow {
  name: string;
  url: string | null;
  human: HumanFields;
  extra: string[];
}

export function readManualRows(values: readonly (readonly unknown[])[]): ManualRow[] {
  const header = (values[0] ?? []).map(cellText);
  const at = (h: string) => header.indexOf(h);
  if (at("Name") < 0) return [];
  const extraAt = header.flatMap((h, i) => (h && !HEADERS.includes(h) ? [i] : []));
  const cell = (line: readonly unknown[], h: string) => (at(h) >= 0 ? cellText(line[at(h)]) : "");
  const out: ManualRow[] = [];
  for (const line of values.slice(1)) {
    const name = cell(line, "Name");
    if (!name || cell(line, "ID")) continue;
    const url = [cell(line, "Official page"), cell(line, "Apply here")].find((u) =>
      /^https?:\/\/\S+$/i.test(u)
    );
    const human = {
      ajna_status: null,
      owner: null,
      notes: null,
      our_deadline: null,
      applied_on: null,
    } as HumanFields;
    for (const c of COLUMNS) if (c.human) human[c.human] = cell(line, c.header) || null;
    out.push({ name, url: url ?? null, human, extra: extraAt.map((i) => cellText(line[i])) });
  }
  return out;
}

/**
 * Ajna's own columns as the Sheet holds them now, by ID. Rows without an ID are skipped (a row
 * she typed in by hand is picked up as a suggestion elsewhere); unknown headers are ignored, so a
 * column she added does not break the sync.
 */
export function readHumanColumns(
  values: readonly (readonly unknown[])[]
): Map<string, HumanFields> {
  const out = new Map<string, HumanFields>();
  const header = (values[0] ?? []).map(cellText);
  const idAt = header.indexOf("ID");
  if (idAt < 0) return out;
  const at = (h: string) => header.indexOf(h);
  const humanCols = COLUMNS.filter((c) => c.human).map((c) => ({ key: c.human!, i: at(c.header) }));
  for (const line of values.slice(1)) {
    const id = cellText(line[idAt]);
    if (!id) continue;
    const fields = {
      ajna_status: null,
      owner: null,
      notes: null,
      our_deadline: null,
      applied_on: null,
    } as HumanFields;
    for (const { key, i } of humanCols) fields[key] = i >= 0 ? cellText(line[i]) || null : null;
    out.set(id, fields);
  }
  return out;
}

/**
 * The view tabs: each a FILTER over the Radar tab, so they follow it without being written. Eman's
 * tech Sheet holds only credits and perks, so it has no "Credits & perks" view.
 */
export function viewFormulas(tech = false): { tab: string; note: string; formula: string }[] {
  const col = (header: string) => colLetter(HEADERS.indexOf(header));
  const range = (header: string) => `${RADAR_TAB}!${col(header)}2:${col(header)}`;
  const all = `${RADAR_TAB}!A2:${colLetter(COLUMNS.length - 1)}`;
  const views = [
    {
      tab: "Closing soon",
      note: "Open, not done, deadline within 30 days. Edit your columns in the Radar tab.",
      formula: `=IFERROR(FILTER(${all}, ${range("Days left")}<>"", ${range("Days left")}<=30, ${range("Open?")}<>"Closed", ${range("Can we apply?")}<>"Not eligible", ${range("Your status")}<>"Submitted", ${range("Your status")}<>"Won", ${range("Your status")}<>"Ruled out"), "Nothing closes in the next 30 days.")`,
    },
    {
      tab: "New this week",
      note: "First seen in the last 7 days. Edit your columns in the Radar tab.",
      formula: `=IFERROR(FILTER(${all}, ${range("First seen")}>=TEXT(TODAY()-7,"yyyy-mm-dd")), "Nothing new this week.")`,
    },
    {
      tab: "Unlocked by our plans",
      note: "What we could apply for once a plan (Patient Hub, Mira, new assessments...) is built. Edit your columns in the Radar tab.",
      formula: `=IFERROR(SORT(FILTER(${all}, ${range("Fits once we build")}<>"", ${range("Open?")}<>"Closed"), ${HEADERS.indexOf("Fit (0-10)") + 1}, FALSE), "Nothing yet.")`,
    },
    {
      tab: "Credits & perks",
      note: "AI, cloud and software credits and perks. Edit your columns in the Radar tab.",
      formula: `=IFERROR(FILTER(${all}, (${range("Type")}="AI / cloud credits")+(${range("Type")}="Software perks")), "None yet.")`,
    },
    {
      tab: "Best fit, open now",
      note: "Open or opening soon, we qualify or likely do, fit 7 or more. Edit your columns in the Radar tab.",
      formula: `=IFERROR(SORT(FILTER(${all}, ${range("Fit (0-10)")}>=7, ${range("Open?")}<>"Closed", (${range("Can we apply?")}="We qualify")+(${range("Can we apply?")}="Likely")), ${HEADERS.indexOf("Fit (0-10)") + 1}, FALSE), "None yet.")`,
    },
  ];
  return tech ? views.filter((v) => v.tab !== "Credits & perks") : views;
}

export function colLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
