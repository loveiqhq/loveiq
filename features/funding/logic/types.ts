/**
 * Funding Radar: the shapes shared by the nightly scout, the hourly sync, the Sheet and Notion.
 *
 * A "finding" is what a research run reports about one programme (features/funding/server/scout.ts,
 * or the seed research): checked on the funder's own page, with a quote as evidence. A "row" is
 * what funding_opportunity keeps: the radar's facts plus Ajna's own columns (status, owner, notes,
 * target date, applied on), which only she edits, in the Sheet or in Notion.
 */
import { z } from "zod";

export const CATEGORIES = [
  "grant",
  "tax_credit",
  "subsidy",
  "loan",
  "voucher",
  "competition_prize",
  "accelerator_non_dilutive",
  "equity_investment",
  "cloud_ai_credits",
  "software_perks",
  "research_collaboration",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * Eman's section (2 Dec 2026: "claude api credits, credits promotions free for startups, nvidia
 * and so on"): AI, cloud and software credits and perks, and tech companies' own startup
 * programmes (NVIDIA Inception, Microsoft for Startups, Google for Startups, store-fee tiers, ad
 * credits) live in his own Sheet and emails (FUNDING_TECH_SHEET_ID, FUNDING_TECH_ALERT_TO).
 * Grants stay Ajna's whoever funds them, as does everything else.
 */
export const TECH_CATEGORIES: ReadonlySet<string> = new Set(["cloud_ai_credits", "software_perks"]);
const TECH_FUNDER =
  /\b(nvidia|microsoft|google|amazon|anthropic|openai|meta|apple|ibm|oracle|cloudflare|vercel|supabase|github|stripe|notion|figma|elevenlabs|posthog|salesforce|hubspot|intel|samsung|zoom|mistral|hugging ?face|databricks|snowflake|mongodb|atlassian|twilio|shopify|adobe|tiktok|linkedin)\b/i;
export const isTech = (r: { category: string; funder?: string | null }) =>
  TECH_CATEGORIES.has(r.category) ||
  ((r.category === "accelerator_non_dilutive" || r.category === "other") &&
    TECH_FUNDER.test(r.funder ?? ""));

export const LEVELS = [
  "eu",
  "germany_federal",
  "berlin",
  "germany_other_state",
  "austria",
  "bosnia_herzegovina",
  "western_balkans",
  "international",
  "private",
] as const;
export type Level = (typeof LEVELS)[number];

export const DEADLINE_KINDS = [
  "fixed",
  "cutoffs",
  "rolling",
  "annual",
  "closed",
  "unknown",
] as const;
export const RADAR_STATUSES = ["open", "forthcoming", "closed", "unknown"] as const;
export const ELIGIBILITIES = [
  "clear",
  "likely",
  "gated",
  "needs_other_entity",
  "not_eligible",
  "unknown",
] as const;
export const EFFORTS = ["low", "medium", "high"] as const;

export type DeadlineKind = (typeof DEADLINE_KINDS)[number];
export type RadarStatus = (typeof RADAR_STATUSES)[number];
export type Eligibility = (typeof ELIGIBILITIES)[number];
export type Effort = (typeof EFFORTS)[number];

/**
 * Ajna's statuses: her Notion Funding Tracker's own, plus "New" for what the radar finds and she
 * has not looked at yet.
 */
export const AJNA_STATUSES = [
  "New",
  "Not started",
  "Researching",
  "Gate pending",
  "Drafting",
  "Submitted",
  "Won",
  // The funder said no (Eman, 29 Nov 2026: track results), so the Monday report has a win rate.
  "Rejected",
  "Later 2027",
  "Ruled out",
] as const;

/** Nothing is left to do before the deadline, so no deadline email for these. */
export const DONE_STATUSES: ReadonlySet<string> = new Set([
  "Submitted",
  "Won",
  "Rejected",
  "Later 2027",
  "Ruled out",
]);

export const ID_RE = /^[a-z0-9][a-z0-9-]{1,118}[a-z0-9]$/;

/** A stable id from a name: "GründungsBONUS Plus" → "grundungsbonus-plus". */
export function slugId(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/g, "");
}

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const text = (max: number) =>
  z.preprocess(blankToNull, z.string().trim().max(max).nullable().optional());
/**
 * A fact field the agent could not verify comes back as words ("unknown (the page answers 403)",
 * "not stated"). That is no fact: it must not replace one we know (merge.ts keeps a known value
 * when the new one is null).
 */
const fact = (max: number) =>
  z.preprocess(
    (v) =>
      typeof v === "string" &&
      /^\s*(unknown|not (verified|stated|published|found)|n\/a|none|tbd|unclear)\b/i.test(v)
        ? null
        : blankToNull(v),
    z.string().trim().max(max).nullable().optional()
  );
const enumOr = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess(
    (v) =>
      typeof v === "string"
        ? v
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, "_")
        : v,
    z.enum(values).catch(fallback)
  );
/**
 * A link the radar may show Ajna or fetch: a plain public web address. The research agent reads
 * hostile pages too, so a link it reports is untrusted: no embedded login, no IP address, no
 * local or internal host, no unusual port (a phishing or SSRF shape).
 */
export function isPublicWebUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password || u.port) return false;
  // A trailing dot is the same host ("localhost." is localhost). Numeric forms (0x7f.1,
  // 2130706433) arrive here already normalised to dotted decimal by the URL parser.
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("["))
    return false;
  return !/(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(host);
}

/** Stored as the URL parser writes it back, so no control character or line break survives. */
const httpUrl = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .refine(isPublicWebUrl, "a public web address")
    .transform((u) => new URL(u).toString())
);

/**
 * One programme as a research run reports it. Lenient where models slip (a decimal fit score,
 * "Not eligible" for not_eligible, a date without seconds) and strict where it matters: an id
 * we can key on, a name, a category, and the official page the facts were checked on.
 */
export const findingSchema = z.object({
  id: z.preprocess((v) => (typeof v === "string" ? slugId(v) : v), z.string().regex(ID_RE)),
  name: z.string().trim().min(2).max(300),
  funder: text(300),
  category: z.preprocess(
    (v) =>
      typeof v === "string"
        ? v
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, "_")
        : v,
    z.enum(CATEGORIES)
  ),
  level: z.preprocess(blankToNull, enumOr(LEVELS, "private").nullable().optional()),
  what_we_get: fact(800),
  value_text: fact(400),
  value_eur_max: z.preprocess(
    (v) => (typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) || null : v),
    z.number().nonnegative().finite().nullable().optional()
  ),
  funding_rate: fact(300),
  deadline_at: z.preprocess((v) => {
    const s = blankToNull(v);
    if (typeof s !== "string") return s ?? null;
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }, z.string().nullable().optional()),
  deadline_kind: enumOr(DEADLINE_KINDS, "unknown").default("unknown"),
  deadline_note: fact(600),
  status: enumOr(RADAR_STATUSES, "unknown").default("unknown"),
  eligibility_for_us: enumOr(ELIGIBILITIES, "unknown").default("unknown"),
  eligibility_reason: text(1200),
  /** Which of our plans would make us eligible (e.g. "Patient Hub"); null when it fits today. */
  unlocked_by: text(200),
  fit_score: z.preprocess(
    (v) => (typeof v === "string" ? Number(v) : v),
    z
      .number()
      .min(0)
      .max(10)
      .transform((n) => Math.round(n))
      .nullable()
      .optional()
  ),
  fit_reason: text(1200),
  effort: z.preprocess(blankToNull, enumOr(EFFORTS, "medium").nullable().optional()),
  what_we_need: fact(2000),
  apply_url: httpUrl.nullable().optional().catch(null),
  source_url: httpUrl,
  evidence: text(3000),
  checked_on: z.preprocess(
    blankToNull,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional()
      .catch(null)
  ),
});
export type Finding = z.infer<typeof findingSchema>;

/** Parse a research run's array: good items kept, bad ones reported by position and reason. */
export function parseFindings(raw: unknown): {
  findings: Finding[];
  rejected: { index: number; reason: string }[];
} {
  const findings: Finding[] = [];
  const rejected: { index: number; reason: string }[] = [];
  if (!Array.isArray(raw)) return { findings, rejected: [{ index: -1, reason: "not an array" }] };
  raw.forEach((item, index) => {
    const parsed = findingSchema.safeParse(item);
    if (parsed.success) findings.push(parsed.data);
    else
      rejected.push({
        index,
        reason: parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join(".") || "item"}: ${i.message}`)
          .join("; "),
      });
  });
  return { findings, rejected };
}

/** Ajna's own columns, the same in both surfaces. */
export interface HumanFields {
  ajna_status: string | null;
  owner: string | null;
  notes: string | null;
  our_deadline: string | null;
  applied_on: string | null;
}
export const HUMAN_KEYS = ["ajna_status", "owner", "notes", "our_deadline", "applied_on"] as const;

/** A funding_opportunity row as the app reads it. */
export interface OpportunityRow extends HumanFields {
  id: string;
  name: string;
  funder: string | null;
  category: Category;
  level: string | null;
  what_we_get: string | null;
  value_text: string | null;
  value_eur_max: number | null;
  funding_rate: string | null;
  deadline_at: string | null;
  deadline_kind: DeadlineKind;
  deadline_note: string | null;
  radar_status: RadarStatus;
  eligibility: Eligibility;
  eligibility_reason: string | null;
  unlocked_by: string | null;
  fit_score: number | null;
  fit_reason: string | null;
  effort: Effort | null;
  what_we_need: string | null;
  apply_url: string | null;
  source_url: string | null;
  evidence: string | null;
  checked_on: string | null;
  discovered_via: string | null;
  human_updated_at: string | null;
  human_source: string | null;
  notion_page_id: string | null;
  published_human: Partial<HumanFields>;
  published_at: string | null;
  change_log: ChangeEntry[];
  first_seen_at: string;
  last_checked_at: string | null;
  last_changed_at: string | null;
  alerted_new_at: string | null;
  deadline_alert_for: string | null;
  deadline_bucket_sent: number | null;
  deadline_alert_at: string | null;
  target_alert_for?: string | null;
  nudged_at?: string | null;
  reviewed_at?: string | null;
  /** The last funder reply (an email-made change) her email told her about. */
  status_alerted_at?: string | null;
  /**
   * The first draft of its application (logic/draft.ts) until the sync puts it on its page: Notion
   * blocks as JSON in a text column, because the team's data export refuses keys it doesn't know.
   */
  draft?: string | null;
  /** When the draft went onto the page. From then on it is a person's, never written again. */
  draft_published_at?: string | null;
  active: boolean;
}

/** A row a person typed in: Ajna in her Sheet or Notion, Eman in his Sheet. */
export const addedByPerson = (r: { discovered_via?: string | null }) =>
  /^(ajna|eman)\b/.test(r.discovered_via ?? "");

/**
 * Ajna has not touched it: not a row she added, no status of her own, no edit in the Sheet or in
 * Notion, and none of her other columns filled (the radar never suggests those).
 */
export const untouchedByAjna = (r: OpportunityRow) =>
  !addedByPerson(r) &&
  (!r.ajna_status || r.ajna_status === "New") &&
  !r.human_updated_at &&
  !r.owner &&
  !r.notes &&
  !r.our_deadline &&
  !r.applied_on;

/**
 * The radar's verdict that none of us can apply to a row she has not touched: not eligible, fit
 * 0, an equity investment, or another company we would have to found for almost nothing (fit 1). Kept, so nobody
 * researches it again, and shown on the Ruled out tab only (Eman, 29 Nov 2026: "remove stuff we
 * cannot apply to"). Her own "Ruled out" stays on the Radar tab, hers to change.
 */
export const isRuledOut = (r: OpportunityRow) =>
  untouchedByAjna(r) &&
  (!r.active ||
    // No equity, ever (Eman, 29 Nov 2026).
    r.category === "equity_investment" ||
    r.eligibility === "not_eligible" ||
    r.fit_score === 0 ||
    (r.eligibility === "needs_other_entity" && r.fit_score != null && r.fit_score <= 1));

export interface ChangeEntry {
  at: string;
  field: string;
  from: string | number | null;
  to: string | number | null;
  /** Where the change came from, when not the funder's page: "email <date>: <their words>". */
  via?: string;
}
