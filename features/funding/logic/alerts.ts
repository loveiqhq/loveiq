/**
 * Which emails Ajna gets, and when (Eman, 28 Nov 2026):
 * - once a day, only on days with something to say: what is new, and every deadline that has
 *   just entered 14, 7 or 3 days left;
 * - a last call 24 hours before a deadline (checked every hour).
 * Nothing is sent for an item she is done with (DONE_STATUSES), one the radar judged not
 * eligible, or a closed one. A moved deadline starts its reminders again.
 */
import { repliesDue } from "./outcomes";
import { effectiveStatus } from "./merge";
import { DONE_STATUSES, type ChangeEntry, type OpportunityRow } from "./types";

const DAY_MS = 86_400_000;

/** The reminder steps, in days; 1 is the 24-hour last call. */
export const BUCKETS = [14, 7, 3, 1] as const;
export type Bucket = (typeof BUCKETS)[number];

/** The tightest step the time left has reached, or null when it is more than 14 days away or past. */
export function bucketFor(deadlineIso: string, now: Date): Bucket | null {
  const left = Date.parse(deadlineIso) - now.getTime();
  if (!(left > 0)) return null;
  for (const b of [...BUCKETS].reverse()) if (left <= b * DAY_MS) return b;
  return null;
}

/** Statuses that say Ajna is working on it: her reminders then come whatever the radar thinks. */
const WORKING: ReadonlySet<string> = new Set(["Researching", "Gate pending", "Drafting"]);

/** A long shot: only another entity could apply, or the radar rates it 2 or less. */
const longShot = (row: OpportunityRow) =>
  row.eligibility === "needs_other_entity" || (row.fit_score != null && row.fit_score <= 2);

/** Still something for Ajna to do, and a reason to remind her. */
export function wantsReminders(row: OpportunityRow, now: Date): boolean {
  if (!row.active) return false;
  if (row.ajna_status && DONE_STATUSES.has(row.ajna_status)) return false;
  if (row.eligibility === "not_eligible") return false;
  if (longShot(row) && !(row.ajna_status && WORKING.has(row.ajna_status))) return false;
  return effectiveStatus(row, now) !== "closed";
}

/** The step to announce now for this row's deadline, if a tighter one than last time. */
export function dueBucket(row: OpportunityRow, now: Date): Bucket | null {
  if (!row.deadline_at || !wantsReminders(row, now)) return null;
  const bucket = bucketFor(row.deadline_at, now);
  if (!bucket) return null;
  const sameDeadline =
    row.deadline_alert_for != null &&
    Date.parse(row.deadline_alert_for) === Date.parse(row.deadline_at);
  const sent = sameDeadline ? row.deadline_bucket_sent : null;
  return sent == null || bucket < sent ? bucket : null;
}

/** Fits, or could fit: worth a "new" line in the email. Long shots wait in the Sheet. */
export function worthAnnouncing(row: OpportunityRow, now: Date): boolean {
  return (
    row.active &&
    row.eligibility !== "not_eligible" &&
    !longShot(row) &&
    effectiveStatus(row, now) !== "closed"
  );
}

export interface DailyEmail {
  newItems: OpportunityRow[];
  closing: { row: OpportunityRow; bucket: Exclude<Bucket, 1> }[];
  /** Her own target dates ("Our deadline") within three days. */
  targets?: OpportunityRow[];
  /** Waiting on a gate for two weeks with nothing changed. */
  nudges?: OpportunityRow[];
  /** Pages only a person can check, not checked for a week (Mondays). */
  manualDue?: number;
  /** Funders' replies read in the team's mail since her last email about them. */
  replies?: { row: OpportunityRow; change: ChangeEntry }[];
}

const berlinToday = (now: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(now);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Her own target dates within three days (Berlin days), each reminded once per date. */
export function targetsDue(rows: readonly OpportunityRow[], now: Date): OpportunityRow[] {
  const today = berlinToday(now);
  const last = addDays(today, 3);
  return rows
    .filter(
      (r) =>
        r.active &&
        r.our_deadline != null &&
        r.our_deadline >= today &&
        r.our_deadline <= last &&
        !(r.ajna_status && DONE_STATUSES.has(r.ajna_status)) &&
        r.target_alert_for !== r.our_deadline
    )
    .sort((a, b) => a.our_deadline!.localeCompare(b.our_deadline!));
}

/** Items waiting on a gate for 14 days with nothing changed, nudged at most every 14 days. */
export function nudgesDue(rows: readonly OpportunityRow[], now: Date): OpportunityRow[] {
  const days = (iso: string | null) =>
    iso ? (now.getTime() - Date.parse(iso)) / DAY_MS : Infinity;
  return rows.filter(
    (r) =>
      r.active &&
      r.ajna_status === "Gate pending" &&
      days(r.human_updated_at ?? r.first_seen_at) >= 14 &&
      days(r.nudged_at ?? null) >= 14 &&
      effectiveStatus(r, now) !== "closed"
  );
}

/**
 * Today's email, or null when there is nothing to say. New items are those not announced yet;
 * deadlines are those entering 14, 7 or 3 days (the 24-hour step belongs to the hourly last call).
 */
export function dailyEmail(rows: readonly OpportunityRow[], now: Date): DailyEmail | null {
  const newItems = rows
    .filter((r) => r.alerted_new_at == null && worthAnnouncing(r, now))
    .sort((a, b) => (b.fit_score ?? -1) - (a.fit_score ?? -1) || a.name.localeCompare(b.name));
  const closing = rows
    .map((row) => ({ row, bucket: dueBucket(row, now) }))
    .filter(
      (x): x is { row: OpportunityRow; bucket: Exclude<Bucket, 1> } =>
        x.bucket != null && x.bucket !== 1
    )
    .sort((a, b) => Date.parse(a.row.deadline_at!) - Date.parse(b.row.deadline_at!));
  const targets = targetsDue(rows, now);
  const nudges = nudgesDue(rows, now);
  const replies = repliesDue(rows);
  return newItems.length || closing.length || targets.length || nudges.length || replies.length
    ? { newItems, closing, targets, nudges, replies }
    : null;
}

/** The items whose 24-hour last call is due this hour. */
export function lastCalls(rows: readonly OpportunityRow[], now: Date): OpportunityRow[] {
  return rows
    .filter((r) => dueBucket(r, now) === 1)
    .sort((a, b) => Date.parse(a.deadline_at!) - Date.parse(b.deadline_at!));
}
