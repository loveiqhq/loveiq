/**
 * Ajna's Notion Funding Tracker (data source 38bcb17f-6569-4469-94ba-2ff2e7638840): how a row
 * becomes page properties, and how her own columns are read back.
 *
 * Her columns stay hers: Instrument (the name she gave it), Status, Owner, Notes, Our deadline,
 * Score, Eligibility, Effort, Start-date rule. The radar writes its own columns (RADAR_PROPS), and
 * fills her factual ones (Amount, Funding rate, Source, Level, Type, Last verified) only where they
 * are empty, so nothing she verified is overwritten.
 */
import { effectiveStatus, nameKey, similarNames, urlKey } from "./merge";
import { label } from "./sheet";
import { isRuledOut, slugId, type HumanFields, type OpportunityRow } from "./types";

export const NOTION_DATA_SOURCE_ID = "38bcb17f-6569-4469-94ba-2ff2e7638840";
export const NOTION_DATABASE_ID = "8d9badab-3b59-4a38-858c-0e3e6e683020";

/** The radar's own columns, added to the tracker on 28 Nov 2026. */
export const RADAR_PROPS = {
  id: "Radar ID",
  category: "Category",
  applyUntil: "Apply until",
  open: "Open?",
  canApply: "Can we apply?",
  why: "Why (eligibility)",
  unlockedBy: "Fits once we build",
  fit: "Fit (0-10)",
  whyFits: "Why it fits",
  whatWeGet: "What we get",
  value: "Value (max €)",
  whatWeNeed: "What we need",
  applyHere: "Apply here",
  deadlineNote: "Deadline note",
  evidence: "Evidence",
  lastChecked: "Last checked",
  firstSeen: "First seen",
  latestChange: "Latest change",
} as const;

/** Ajna's columns: Status, Owner, Notes and Our deadline were hers already; Applied on is new. */
export const HUMAN_PROPS: Record<keyof HumanFields, string> = {
  ajna_status: "Status",
  owner: "Owner",
  notes: "Notes",
  our_deadline: "Our deadline",
  applied_on: "Applied on",
};

const TYPE_FOR: Partial<Record<OpportunityRow["category"], string>> = {
  grant: "Grant",
  tax_credit: "Tax credit",
  loan: "Loan",
  subsidy: "Advisory subsidy",
  voucher: "Advisory subsidy",
  competition_prize: "Prize",
  cloud_ai_credits: "In kind",
  software_perks: "In kind",
  accelerator_non_dilutive: "In kind",
  research_collaboration: "In kind",
};

const LEVEL_FOR: Record<string, string> = {
  eu: "EU",
  germany_federal: "Federal",
  berlin: "Berlin",
  private: "Private",
  germany_other_state: "Germany (other state)",
  austria: "Austria",
  bosnia_herzegovina: "Bosnia and Herzegovina",
  western_balkans: "Western Balkans",
  international: "International",
};

/** Notion caps a rich-text piece at 2,000 characters. */
const richText = (s: string | null | undefined) => ({
  rich_text: s ? [{ type: "text", text: { content: s.slice(0, 2000) } }] : [],
});
const select = (name: string | null | undefined) => ({ select: name ? { name } : null });
const date = (start: string | null | undefined) => ({ date: start ? { start } : null });
const num = (n: number | null | undefined) => ({ number: n ?? null });
const url = (u: string | null | undefined) => ({ url: u || null });

const latestChange = (r: OpportunityRow) => {
  const c = r.change_log?.[r.change_log.length - 1];
  return c
    ? `${c.at.slice(0, 10)}: ${c.field.replace(/_/g, " ")} ${c.from ?? "none"} → ${c.to ?? "none"}${c.via ? ` (${c.via})` : ""}`
    : "";
};

/** The radar's own columns, written on every sync. */
export function radarProperties(r: OpportunityRow, now: Date): Record<string, unknown> {
  return {
    [RADAR_PROPS.id]: richText(r.id),
    [RADAR_PROPS.category]: select(label(r.category)),
    [RADAR_PROPS.applyUntil]: date(r.deadline_at),
    [RADAR_PROPS.open]: select(label(effectiveStatus(r, now))),
    [RADAR_PROPS.canApply]: select(label(r.eligibility)),
    [RADAR_PROPS.why]: richText(r.eligibility_reason),
    [RADAR_PROPS.unlockedBy]: richText(r.unlocked_by),
    [RADAR_PROPS.fit]: num(r.fit_score),
    [RADAR_PROPS.whyFits]: richText(r.fit_reason),
    [RADAR_PROPS.whatWeGet]: richText(r.what_we_get),
    [RADAR_PROPS.value]: num(r.value_eur_max),
    [RADAR_PROPS.whatWeNeed]: richText(r.what_we_need),
    [RADAR_PROPS.applyHere]: url(r.apply_url),
    [RADAR_PROPS.deadlineNote]: richText(r.deadline_note),
    [RADAR_PROPS.evidence]: richText(r.evidence),
    [RADAR_PROPS.lastChecked]: date((r.last_checked_at ?? r.checked_on)?.slice(0, 10)),
    [RADAR_PROPS.firstSeen]: date(r.first_seen_at.slice(0, 10)),
    [RADAR_PROPS.latestChange]: richText(latestChange(r)),
  };
}

/**
 * Whether a row earns a page in Ajna's tracker: shown, could fit us, not closed. The rest stay in
 * the Sheet (greyed at the bottom), and get a page the day that changes.
 */
export function wantsPage(r: OpportunityRow, now: Date): boolean {
  return (
    r.active &&
    !isRuledOut(r) &&
    r.eligibility !== "not_eligible" &&
    effectiveStatus(r, now) !== "closed"
  );
}

/** Ajna's columns for a page the radar creates: the radar's suggestion until she changes them. */
export function humanProperties(h: HumanFields): Record<string, unknown> {
  return {
    [HUMAN_PROPS.ajna_status]: select(h.ajna_status),
    [HUMAN_PROPS.owner]: richText(h.owner),
    [HUMAN_PROPS.notes]: richText(h.notes),
    [HUMAN_PROPS.our_deadline]: date(h.our_deadline),
    [HUMAN_PROPS.applied_on]: date(h.applied_on),
  };
}

/** Her factual columns, filled only where the page has nothing yet (or on a new page). */
export function fillIfEmpty(r: OpportunityRow, page: NotionPage | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const empty = (name: string) => !page || isEmptyProp(page.properties[name]);
  if (empty("Amount") && r.value_text) out.Amount = richText(r.value_text);
  if (empty("Funding rate") && r.funding_rate) out["Funding rate"] = richText(r.funding_rate);
  if (empty("Source") && r.source_url) out.Source = url(r.source_url);
  if (empty("Level") && r.level && LEVEL_FOR[r.level]) out.Level = select(LEVEL_FOR[r.level]);
  if (empty("Type") && TYPE_FOR[r.category]) out.Type = select(TYPE_FOR[r.category]);
  if (empty("Effort") && r.effort) out.Effort = select(label(r.effort));
  return out;
}

/** Properties the radar overwrites every hour, and her columns (checked on the row instead). */
const RADAR_OWNS = new Set<string>([...Object.values(RADAR_PROPS), ...Object.values(HUMAN_PROPS)]);
const COMPUTED = new Set([
  "formula",
  "rollup",
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "unique_id",
  "button",
]);

/** What the radar writes only once, on a new page (her tracker's own columns, filled if empty). */
const onceValues = (r: OpportunityRow): Record<string, string | null> => ({
  Instrument: r.name.slice(0, 2000),
  Amount: r.value_text,
  "Funding rate": r.funding_rate,
  Source: r.source_url,
  Level: r.level ? (LEVEL_FOR[r.level] ?? null) : null,
  Type: TYPE_FOR[r.category] ?? null,
  Effort: r.effort ? label(r.effort) : null,
});
const ONCE = new Set(Object.keys(onceValues({ name: "" } as OpportunityRow)));

/** A value in a property the radar never writes: a person put it there. */
export function foreignValue(page: NotionPage): boolean {
  return Object.entries(page.properties).some(([name, p]) => {
    if (!p || RADAR_OWNS.has(name) || ONCE.has(name) || COMPUTED.has(p.type)) return false;
    const v = (p as unknown as Record<string, unknown>)[p.type];
    if (v == null || v === false) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "string") return v.trim().length > 0;
    return true;
  });
}

/**
 * A property the radar writes only once (the name, Amount, Funding rate, Source, Level, Type,
 * Effort) holding another value now: a person's change, or the radar's own facts moved on since.
 */
export function onceChanged(page: NotionPage, r: OpportunityRow): boolean {
  const once = onceValues(r);
  return Object.entries(once).some(([name, radar]) => {
    const now = propText(page.properties[name]);
    return !!now && now !== (radar?.trim() || null);
  });
}

/** Whether anything on a page the radar made may be a person's (security review, 29 Nov 2026). */
export const personTouched = (page: NotionPage, r: OpportunityRow) =>
  foreignValue(page) || onceChanged(page, r);

/** A page as the Notion API returns it, reduced to what the sync reads. */
export interface NotionPage {
  id: string;
  last_edited_time?: string;
  created_by?: { id?: string };
  last_edited_by?: { id?: string };
  archived?: boolean;
  in_trash?: boolean;
  properties: Record<string, NotionProp | undefined>;
}
export interface NotionProp {
  type: string;
  title?: { plain_text?: string }[];
  rich_text?: { plain_text?: string }[];
  select?: { name?: string } | null;
  date?: { start?: string } | null;
  url?: string | null;
  number?: number | null;
}

export function isEmptyProp(p: NotionProp | undefined): boolean {
  if (!p) return true;
  switch (p.type) {
    case "title":
      return !(p.title ?? []).some((t) => t.plain_text?.trim());
    case "rich_text":
      return !(p.rich_text ?? []).some((t) => t.plain_text?.trim());
    case "select":
      return !p.select?.name;
    case "date":
      return !p.date?.start;
    case "url":
      return !p.url;
    case "number":
      return p.number == null;
    default:
      return true;
  }
}

export function propText(p: NotionProp | undefined): string | null {
  if (!p) return null;
  const parts = p.type === "title" ? p.title : p.type === "rich_text" ? p.rich_text : null;
  if (parts)
    return (
      parts
        .map((t) => t.plain_text ?? "")
        .join("")
        .trim() || null
    );
  if (p.type === "select") return p.select?.name ?? null;
  if (p.type === "date") return p.date?.start?.slice(0, 10) ?? null;
  if (p.type === "url") return p.url ?? null;
  if (p.type === "number") return p.number == null ? null : String(p.number);
  return null;
}

/** Ajna's columns as the page holds them now. */
export function readHumanProps(page: NotionPage): HumanFields {
  return {
    ajna_status: propText(page.properties[HUMAN_PROPS.ajna_status]),
    owner: propText(page.properties[HUMAN_PROPS.owner]),
    notes: propText(page.properties[HUMAN_PROPS.notes]),
    our_deadline: propText(page.properties[HUMAN_PROPS.our_deadline]),
    applied_on: propText(page.properties[HUMAN_PROPS.applied_on]),
  };
}

/** The page's Radar ID, if the radar has claimed it. */
export const radarIdOf = (page: NotionPage) => propText(page.properties[RADAR_PROPS.id]);
/** The name Ajna gave the instrument (the title). */
export const instrumentOf = (page: NotionPage) => propText(page.properties.Instrument);

// ---- Linking pages and rows -----------------------------------------------------------------

export interface Linked {
  /** Row id -> its page. */
  pageFor: Map<string, NotionPage>;
  /** Pages the radar has not claimed and no row matches: Ajna's own additions. */
  orphans: NotionPage[];
  /** Row id -> page id, for rows that were matched to a page this run (to remember the link). */
  newLinks: Map<string, string>;
}

/**
 * Which page is which row: the page id the row remembers, else the page's Radar ID, else (for a
 * page the radar never claimed, like the 34 Ajna made by hand) the same name or official page.
 */
export function linkPages(rows: readonly OpportunityRow[], pages: readonly NotionPage[]): Linked {
  const pageFor = new Map<string, NotionPage>();
  const newLinks = new Map<string, string>();
  const used = new Set<string>();
  const byPageId = new Map(pages.map((p) => [p.id, p]));
  const claim = (row: OpportunityRow, page: NotionPage) => {
    pageFor.set(row.id, page);
    used.add(page.id);
    if (row.notion_page_id !== page.id) newLinks.set(row.id, page.id);
  };
  for (const r of rows) {
    const p = r.notion_page_id ? byPageId.get(r.notion_page_id) : undefined;
    if (p) claim(r, p);
  }
  for (const p of pages) {
    if (used.has(p.id)) continue;
    const rid = radarIdOf(p);
    const r = rid ? rows.find((x) => x.id === rid && !pageFor.has(x.id)) : undefined;
    if (r) claim(r, p);
  }
  for (const p of pages) {
    if (used.has(p.id) || radarIdOf(p)) continue;
    const title = instrumentOf(p) ?? "";
    const name = nameKey(title);
    const src = urlKey(propText(p.properties.Source));
    const r = rows.find(
      (x) =>
        !pageFor.has(x.id) &&
        ((name.length >= 6 && nameKey(x.name) === name) ||
          (src != null && urlKey(x.source_url) === src && similarNames(x.name, title)))
    );
    if (r) claim(r, p);
  }
  const orphans = pages.filter((p) => !used.has(p.id) && !radarIdOf(p) && instrumentOf(p));
  return { pageFor, orphans, newLinks };
}

const CATEGORY_FOR_TYPE: Record<string, OpportunityRow["category"]> = {
  Grant: "grant",
  "Grant + loan": "grant",
  "Tax credit": "tax_credit",
  Loan: "loan",
  Mezzanine: "loan",
  "Advisory subsidy": "subsidy",
  Prize: "competition_prize",
};

/** A row for a page Ajna added by hand; the night's run checks its facts. */
export function rowFromPage(
  page: NotionPage,
  taken: ReadonlySet<string>,
  now: Date
): Record<string, unknown> {
  const name = instrumentOf(page)!;
  const base = slugId(name) || "item";
  let id = base.length >= 3 ? base : `${base}-ajna`;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  const level =
    Object.entries(LEVEL_FOR).find(([, v]) => v === propText(page.properties.Level))?.[0] ?? null;
  const effort = propText(page.properties.Effort)?.toLowerCase();
  const source = propText(page.properties.Source);
  return {
    id,
    name,
    category: CATEGORY_FOR_TYPE[propText(page.properties.Type) ?? ""] ?? "other",
    level,
    value_text: propText(page.properties.Amount),
    funding_rate: propText(page.properties["Funding rate"]),
    effort: effort === "low" || effort === "medium" || effort === "high" ? effort : null,
    source_url: source && /^https?:\/\//i.test(source) ? source : null,
    discovered_via: "ajna (notion)",
    notion_page_id: page.id,
    ...readHumanProps(page),
    first_seen_at: now.toISOString(),
    // Her own: never announced to her as new.
    alerted_new_at: now.toISOString(),
  };
}

// ---- Writing only what changed ----------------------------------------------------------------

type Desired = {
  rich_text?: { text: { content: string } }[];
  title?: { text: { content: string } }[];
  select?: { name: string } | null;
  date?: { start: string } | null;
  number?: number | null;
  url?: string | null;
};

const sameInstant = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a || !b) return !a && !b;
  if (a.includes("T") || b.includes("T")) return Date.parse(a) === Date.parse(b);
  return a.slice(0, 10) === b.slice(0, 10);
};

/** Whether the page already shows the value the radar would write. */
export function propMatches(desired: unknown, current: NotionProp | undefined): boolean {
  const d = desired as Desired;
  if ("rich_text" in d || "title" in d) {
    const want = (d.rich_text ?? d.title ?? [])
      .map((t) => t.text.content)
      .join("")
      .trim();
    return want === (propText(current) ?? "");
  }
  if ("select" in d) return (d.select?.name ?? null) === (current?.select?.name ?? null);
  if ("date" in d) return sameInstant(d.date?.start, current?.date?.start);
  if ("number" in d) return (d.number ?? null) === (current?.number ?? null);
  if ("url" in d) return (d.url ?? null) === (current?.url ?? null);
  return false;
}

/** The properties that differ from the page, so an unchanged row costs no write. */
export function changedProps(
  desired: Record<string, unknown>,
  page: NotionPage
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(desired).filter(([k, v]) => !propMatches(v, page.properties[k]))
  );
}
