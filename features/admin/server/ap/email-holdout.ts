/**
 * Mark's holdout on the Choose to Pay emails, read out: each email's readers who got it against
 * the 2 in 10 kept back from it (features/email-journeys/logic/holdout.ts), by how many bought
 * what the email sells. The draw is random, so the gap between the two is the email's own doing. The
 * Libido Blueprint's emails that sell its report are read the same way, by the report each is about
 * (features/libido-blueprint/logic/journey.ts); those that sell nothing can't be.
 *
 * ONE CLOCK FOR BOTH. `claimed_at` is the hour the job sent the email or, for a reader kept back,
 * would have: a purchase counts in the GOAL_DAYS after it, in both groups. The counting is Every
 * email's (a paid purchase, a EUR 0 choice is none; only readers whose 7 days are over), so an
 * email's "Bought" is its Conversions there.
 *
 * The team and our probes are left out, as on every AP page.
 */
import { HELD_OUT_EMAILS } from "@features/email-journeys/logic/holdout";
import { MIN_CELL_COUNT, TINY_ARM, twoProportionSignal } from "@features/admin/server/statistics";
import { fetchAllRows } from "@features/admin/server/supabase";
import { reportingDayStart } from "@shared/time/reporting-day";

import type { Table } from "./common";
import { addDays } from "./days";
import { EMAILS, GOAL_DAYS, LIBIDO_HELD_OUT, type GoalKind, type Scope } from "./email-registry";
import { classifySource } from "./facts";
import { fetchEmailReaders } from "./libido-blueprint";
import { ratio } from "./metrics";
import { teamUserIds } from "./team";

/** One email's reader: whether it was kept from them, and what they did in its 7 days. */
export interface HoldoutReader {
  email: string;
  held: boolean;
  /** Their 7 days are over: a younger reader can't have missed the goal yet. */
  over: boolean;
  /** They bought what the email sells. */
  bought: boolean;
}

/** The plans a goal counts, as ap_emails counts them. */
const plansOf = (goal: GoalKind | undefined): readonly string[] =>
  goal === "buy_core" ? ["initial"] : goal === "buy_full" ? ["full_report", "all_reports"] : [];

const GOAL_MS = GOAL_DAYS * 86_400_000;

const defOf = (stage: string) => EMAILS.find((d) => d.stages.includes(stage));

const READ_OUT: readonly string[] = [...HELD_OUT_EMAILS, ...LIBIDO_HELD_OUT];

/** Every row, or a throw: an unread table must never read as nobody having bought. */
async function all<T>(path: string): Promise<T[]> {
  const rows = await fetchAllRows<T>(path);
  if (!rows) throw new Error(`AP email holdout: ${path.split("?")[0]} is unreadable`);
  return rows;
}

/** Our own probes and verification runs, by the survey's tracker (JSON text, or not JSON at all). */
function isProbe(tracker: string | null): boolean {
  try {
    const j = JSON.parse(tracker ?? "null") as {
      utm_source?: unknown;
      utm_medium?: unknown;
    } | null;
    const tag = (v: unknown) => (typeof v === "string" ? v : null);
    return (
      classifySource({ src: tag(j?.utm_source), med: tag(j?.utm_medium), ads: false }) === "test"
    );
  } catch {
    return false;
  }
}

export async function fetchHoldout(
  from: string,
  to: string,
  now: Date = new Date()
): Promise<HoldoutReader[]> {
  const log = await all<{
    email_key: string;
    status: "sent" | "held";
    claimed_at: string;
    /** Null for a Libido Blueprint reader: their claim's target names their report. */
    survey_submission_id: number | null;
    target: string;
  }>(
    `/rest/v1/email_journey_send?email_key=in.(${READ_OUT.join(",")})&status=in.(sent,held)` +
      `&claimed_at=gte.${reportingDayStart(from).toISOString()}` +
      `&claimed_at=lt.${reportingDayStart(addDays(to, 1)).toISOString()}` +
      "&select=email_key,status,claimed_at,survey_submission_id,target&order=id.asc"
  );
  if (log.length === 0) return [];

  const libidoReader = await fetchEmailReaders(
    log.filter((r) => LIBIDO_HELD_OUT.includes(r.email_key)).map((r) => r.target)
  );
  const team = await teamUserIds();
  const readers = new Set<number>();
  const buys = new Map<number, Array<{ plan: string | null; at: number }>>();
  const ids = [...new Set(log.flatMap((r) => r.survey_submission_id ?? []))];
  // 100 at a time, to keep the URLs short.
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100).join(",");
    const [submissions, reports] = await Promise.all([
      all<{ id: number; user_id: number | null; utm_tracker: string | null }>(
        `/rest/v1/survey_submission?id=in.(${some})&select=id,user_id,utm_tracker&order=id.asc`
      ),
      all<{ id: number; survey_submission_id: number }>(
        `/rest/v1/personal_report?survey_submission_id=in.(${some})&select=id,survey_submission_id&order=id.asc`
      ),
    ]);
    for (const s of submissions)
      if (!(s.user_id !== null && team.has(Number(s.user_id))) && !isProbe(s.utm_tracker))
        readers.add(s.id);
    const readerOf = new Map(reports.map((r) => [r.id, r.survey_submission_id]));
    if (readerOf.size === 0) continue;
    const payments = await all<{
      personal_report_id: number;
      plan: string | null;
      payment_date_time: string | null;
      created_date_time: string;
    }>(
      `/rest/v1/payment?is_test=is.false&status=eq.succeeded&amount=gt.0&personal_report_id=in.(${[...readerOf.keys()].join(",")})` +
        "&select=personal_report_id,plan:metadata->>plan,payment_date_time,created_date_time&order=id.asc"
    );
    for (const p of payments) {
      const reader = readerOf.get(p.personal_report_id)!;
      const at = Date.parse(p.payment_date_time ?? p.created_date_time);
      buys.set(reader, [...(buys.get(reader) ?? []), { plan: p.plan, at }]);
    }
  }

  return log.flatMap((r): HoldoutReader[] => {
    const went = Date.parse(r.claimed_at);
    const sid = r.survey_submission_id;
    let bought: boolean;
    if (sid === null) {
      const reader = libidoReader(r.target, r.claimed_at);
      if (!reader) return [];
      bought = reader.boughtAt !== null;
    } else {
      if (!readers.has(sid)) return [];
      const plans = plansOf(defOf(r.email_key)?.goalKind);
      bought = (buys.get(sid) ?? []).some(
        (b) => b.plan !== null && plans.includes(b.plan) && b.at >= went && b.at < went + GOAL_MS
      );
    }
    return [
      {
        email: r.email_key,
        held: r.status === "held",
        over: went + GOAL_MS <= now.getTime(),
        bought,
      },
    ];
  });
}

interface Group {
  n: number;
  /** Of them, those whose 7 days are over, and of those the buyers. */
  over: number;
  bought: number;
}

/** What the two groups say, by the rules every A/B readout here goes by (statistics.ts). */
function resultOf(sent: Group, held: Group): string {
  if (sent.n + held.n === 0) return "None in this range";
  if (held.over < TINY_ARM && held.over <= sent.over)
    return `Too early: ${held.over} of ${TINY_ARM} kept-back readers so far`;
  if (sent.over < TINY_ARM) return `Too early: ${sent.over} of ${TINY_ARM} sent readers so far`;
  switch (twoProportionSignal(held.over, held.bought, sent.over, sent.bought).significance) {
    case "insufficient-data":
      return `Too early: each group needs ${MIN_CELL_COUNT} who bought and ${MIN_CELL_COUNT} who didn’t`;
    case "significant-lift":
      return "More buy with it";
    case "significant-regression":
      return "Fewer buy with it";
    default:
      return "No clear difference yet";
  }
}

/**
 * Sent vs. kept back: a row per email with a holdout, listed before its first send too; on Assessment
 * A's own page, its emails alone.
 */
export function holdoutTable(readers: HoldoutReader[], scope: Scope = "overall"): Table {
  return {
    // Short headings, so the table fits a 1280 laptop beside AP's sidebar, scrollbar and all:
    // DataTable sizes each column by its heading (headWidth). ap-emails-ui.test.tsx pins it.
    columns: [
      { label: "Email", unit: "text" },
      { label: "Goal", unit: "text" },
      { label: "Sent", unit: "count" },
      { label: "Bought", unit: "count" },
      { label: "Rate", unit: "pct" },
      { label: "Kept back", unit: "count" },
      { label: "Bought anyway", unit: "count" },
      { label: "Rate anyway", unit: "pct" },
      { label: "Result", unit: "text" },
    ],
    rows: (scope === "overall" ? READ_OUT : HELD_OUT_EMAILS).map((stage) => {
      const groupOf = (held: boolean): Group => {
        const group = readers.filter((r) => r.email === stage && r.held === held);
        const over = group.filter((r) => r.over);
        return {
          n: group.length,
          over: over.length,
          bought: over.filter((r) => r.bought).length,
        };
      };
      const sent = groupOf(false);
      const held = groupOf(true);
      const def = defOf(stage);
      return {
        label: def?.name ?? stage,
        values: [
          def?.goal ?? null,
          sent.n,
          sent.bought,
          ratio(sent.bought, sent.over),
          held.n,
          held.bought,
          ratio(held.bought, held.over),
          resultOf(sent, held),
        ],
        muted: sent.n + held.n === 0,
      };
    }),
  };
}
