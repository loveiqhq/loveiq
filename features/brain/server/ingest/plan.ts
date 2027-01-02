import {
  healthChunkBody,
  planHealth,
  weekChunkBody,
  type PlanItem,
} from "@features/brain/server/plan";
import { syncSource, type BrainRow, type IngestResult } from "./upsert";

/**
 * What is open on the board, and what has not moved.
 *
 * The Notion board is the team's system of record by recorded decision, and every task
 * already carries `state`, `assignee`, `due` and `edited` in `brain_chunk`. Nothing read
 * them together, so "what is slipping" was a question the corpus held the answer to and
 * could not be asked: a task could sit untouched for eleven weeks and the only way to
 * notice was for a person to scroll past it.
 *
 * ONE CHUNK, REBUILT EACH RUN — the `ingestPeople` shape, for the same reason it was
 * chosen there: the questions are "what is slipping" and "what is everyone on", and each
 * needs the whole board in view rather than one task at a time. Individual tasks are
 * already indexed separately and searchable on their own words.
 *
 * WRITTEN EVEN WHEN NOTHING IS SLIPPING. A chunk that vanishes on a healthy week makes
 * "is anything slipping" unanswerable exactly when the answer is "no" — and an absent
 * record reads as an unasked question rather than as a clean bill of health.
 */
const SOURCE = "plan";

const peopleOf = (items: PlanItem[]): string[] => [
  ...new Set(items.flatMap((i) => i.assignee?.split(/,\s*/) ?? [])),
];

export async function ingestPlan(stampedAt: string): Promise<IngestResult> {
  const health = await planHealth();
  // A board that could not be READ must not sweep the last good answer away and leave
  // the corpus silent — silence here reads as "nothing is slipping".
  if (health.unavailable) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: `board-unreadable` };
  }

  const row: BrainRow = {
    source: SOURCE,
    source_id: "plan:board-health",
    // Titled the way the question is asked, because titles are weighted double.
    title: "What is open on the board, what is overdue, and what has not moved",
    url: null,
    body: healthChunkBody(health),
    meta: {
      kind: "board-health",
      open: health.openCount,
      stale: health.stale.length,
      overdue: health.overdue.length,
      // The person spine joins this to everything else they are named in.
      people: peopleOf([...health.stale, ...health.overdue]),
    },
    updated_at: stampedAt,
    // Describes now, not a past period — same as the roster.
    period_end: null,
  };

  const week: BrainRow = {
    ...row,
    source_id: "plan:board-week",
    title:
      "What is on the board this week and next week: what is due, and what is up for discussion",
    body: weekChunkBody(health),
    meta: { kind: "board-week", people: peopleOf(health.weeks.flatMap((w) => w.due)) },
  };

  return { source: SOURCE, ...(await syncSource(SOURCE, [row, week])) };
}
