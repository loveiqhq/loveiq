/**
 * Where the plan and reality have come apart.
 *
 * The Notion board is the team's system of record by recorded decision, and it is already
 * in `brain_chunk` with `state`, `assignee`, `due`, `completed` and `edited` on every
 * task. Nothing read it for health — so a task could sit untouched for eleven weeks and
 * the only way to notice was for a person to scroll past it.
 *
 * EVERY THRESHOLD HERE WAS MEASURED, NOT CHOSEN. An alarm tuned by taste fires on healthy
 * work, and an alarm that fires on healthy work is muted inside a fortnight.
 */
import { supabaseFetch } from "@features/admin/server/supabase";
import { MAX_BODY_CHARS } from "./ingest/upsert";

/**
 * 21 days. MEASURED 2026-09-12 across the 25 open tasks: the average sits at 13 days
 * idle and the oldest at 78. At 21 days exactly FOUR are flagged — the genuine
 * stragglers — and nothing that is merely being worked on slowly.
 */
export const STALE_DAYS = 21;

export interface PlanItem {
  title: string;
  assignee: string | null;
  idleDays?: number;
  due?: string;
  status?: string;
  sourceId: string;
}

export interface PlanHealth {
  openCount: number;
  stale: PlanItem[];
  overdue: PlanItem[];
  /** This week and the next, Monday to Sunday, by due date. */
  weeks: { from: string; until: string; due: PlanItem[] }[];
  /** Up for discussion, with no date of its own. */
  toDiscuss: PlanItem[];
  /** Set when the board could not be read. An empty board and an unreadable one are not
   *  the same state, and a health check that reports "all clear" for the second is worse
   *  than one that reports nothing. */
  unavailable?: string;
}

/**
 * `due` IS NOT ALWAYS A DATE. 27 of the 205 due values on the board are RANGES
 * ("2025-12-19 to 2025-12-26"), because Notion lets a date property hold one. Casting
 * blindly throws; taking the last date is the deadline the range actually implies.
 */
export function dueDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parts = raw.split(/\s+to\s+/);
  const last = parts[parts.length - 1]?.trim() ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : null;
}

/** The Monday of a day's week, or of the one `weeks` later. */
function monday(day: string, weeks = 0): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 7 * weeks);
  return d.toISOString().slice(0, 10);
}
const dayBefore = (day: string): string =>
  new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);

interface TaskRow {
  source_id: string;
  title: string | null;
  meta: Record<string, unknown> | null;
}

export function assess(rows: TaskRow[], today: string, now: number): PlanHealth {
  // A long task is stored in parts, "task:<id>#2" after the first. And a task in review is open work, also
  // one stored before its state said so.
  const open = rows.filter(
    (r) =>
      !r.source_id.includes("#") &&
      (r.meta?.state === "open" || /\breview\b/i.test(String(r.meta?.status ?? "")))
  );
  const item = (r: TaskRow, extra: Partial<PlanItem> = {}): PlanItem => ({
    title: String(r.title ?? "(untitled)")
      .replace(/^Notion task:\s*/i, "")
      .slice(0, 110),
    assignee: typeof r.meta?.assignee === "string" ? r.meta.assignee : null,
    sourceId: `notion/${r.source_id}`,
    ...extra,
  });

  const stale = open
    .map((r) => {
      const edited = typeof r.meta?.edited === "string" ? Date.parse(r.meta.edited) : NaN;
      const idleDays = Number.isNaN(edited) ? null : Math.floor((now - edited) / 86_400_000);
      return idleDays !== null && idleDays >= STALE_DAYS ? item(r, { idleDays }) : null;
    })
    .filter((x): x is PlanItem => x !== null)
    .sort((a, b) => (b.idleDays ?? 0) - (a.idleDays ?? 0));

  /**
   * OVERDUE MEANS OPEN AND PAST ITS DATE, not "past its date with no completion stamp".
   * MEASURED: 169 board tasks are past a due date they still carry — 148 of them DONE
   * (4 without a completion date at all), 10 of them ideas nobody has started, and only
   * 11 genuinely open. Keying on the completion stamp would have flagged 25 and been
   * wrong about 14 of them, which is how a report stops being read.
   */
  const overdue = open
    .map((r) => {
      const due = dueDate(typeof r.meta?.due === "string" ? r.meta.due : null);
      return due && due < today ? item(r, { due }) : null;
    })
    .filter((x): x is PlanItem => x !== null)
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));

  const dated = open
    .map((r) => ({ r, due: dueDate(typeof r.meta?.due === "string" ? r.meta.due : null) }))
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  const status = (r: TaskRow) => String(r.meta?.status ?? "");
  const weeks = [0, 1].map((n) => {
    const [from, end] = [monday(today, n), monday(today, n + 1)];
    const due = dated.flatMap(({ r, due }) =>
      due && due >= from && due < end ? [item(r, { due, status: status(r) })] : []
    );
    return { from, until: dayBefore(end), due };
  });
  const toDiscuss = dated.flatMap(({ r, due }) =>
    !due && /\bdiscuss\b/i.test(status(r)) ? [item(r)] : []
  );

  return { openCount: open.length, stale, overdue, weeks, toDiscuss };
}

export async function planHealth(): Promise<PlanHealth> {
  const res = await supabaseFetch(
    `/rest/v1/brain_chunk?select=source_id,title,meta&source=eq.notion` +
      // done tasks are most of the board, and would soon fill the limit by themselves
      `&meta->>kind=eq.task&meta->>database=eq.Board&meta->>state=neq.done&limit=1000`
  );
  if (!res.ok) {
    return {
      openCount: 0,
      stale: [],
      overdue: [],
      weeks: [],
      toDiscuss: [],
      unavailable: `the board could not be read (${res.status})`,
    };
  }
  const rows = (await res.json()) as TaskRow[];
  return assess(rows, new Date().toISOString().slice(0, 10), Date.now());
}

/** One line for the daily brief, or null on a healthy day — silence is the point. */
export function briefLine(h: PlanHealth): string | null {
  if (h.unavailable) return null;
  if (h.stale.length === 0 && h.overdue.length === 0) return null;
  const bits: string[] = [];
  if (h.stale.length) {
    const worst = h.stale[0];
    bits.push(
      `${h.stale.length} open task${h.stale.length === 1 ? "" : "s"} untouched for ${STALE_DAYS}+ days` +
        (worst
          ? ` (longest: "${worst.title}" at ${worst.idleDays} days${worst.assignee ? `, ${worst.assignee}` : ""})`
          : "")
    );
  }
  if (h.overdue.length) bits.push(`${h.overdue.length} past its due date and still open`);
  return `On the board: ${bits.join("; ")}.`;
}

/**
 * The searchable version, so "what is slipping" is answerable without the brief.
 *
 * IT FITS UNDER THE WRITE PATH'S CUT, DEFINITION FIRST. `upsertChunks` cuts every body at
 * MAX_BODY_CHARS, and on 2026-10-05 the board had 21 overdue tasks: the body ran to 2,529
 * characters, and the cut removed the definition of "overdue" (then the last paragraph) and
 * the tail of the list, while the heading still claimed all 21. So the definition sits under
 * the count, and each list shows what fits and says how many it left out.
 */
export function healthChunkBody(h: PlanHealth): string {
  if (h.unavailable) return `The board could not be read: ${h.unavailable}.`;
  const stale = h.stale.map(
    (s) => `  ${s.idleDays} days idle — ${s.title}${s.assignee ? ` (${s.assignee})` : ""}`
  );
  const overdue = h.overdue.map(
    (s) => `  due ${s.due} — ${s.title}${s.assignee ? ` (${s.assignee})` : ""}`
  );
  const render = (nStale: number, nOverdue: number) =>
    [
      `${h.openCount} tasks are open on the Notion board.`,
      `"Open" is the derived state, not the raw Notion status, because the board renames its ` +
        `columns — it moved to per-person statuses in September and a filter on the old name ` +
        `matched one dead card. "Overdue" means open AND past its date: most tasks carrying a ` +
        `past date are simply finished, and counting those would make this unreadable.`,
      "",
      `Untouched for ${STALE_DAYS} days or more (${h.stale.length}):`,
      ...shown(stale, nStale, ["  none — every open task has moved recently"]),
      "",
      `Past their due date and still open (${h.overdue.length}):`,
      ...shown(overdue, nOverdue, ["  none"]),
    ].join("\n");

  return fitted([stale.length, overdue.length], ([a, b]) => render(a!, b!));
}

/** A list's first `n` lines, and how many it left out. */
const shown = (items: string[], n: number, empty: string[]): string[] =>
  items.length === 0
    ? empty
    : [...items.slice(0, n), ...(n < items.length ? [`  …and ${items.length - n} more`] : [])];

/** Drops entries from whichever list is showing most until the whole body fits. */
function fitted(counts: number[], render: (counts: number[]) => string): string {
  const n = [...counts];
  let body = render(n);
  // ponytail: re-renders per dropped entry (O(n²) on a list of tens); fine at board size.
  while (body.length > MAX_BODY_CHARS && n.some((x) => x > 0)) {
    n[n.indexOf(Math.max(...n))]! -= 1;
    body = render(n);
  }
  return body;
}

const weekday = (day: string): string =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

/** "What is on the board this week?": what is due this week and next, by day, and what waits for a talk. */
export function weekChunkBody(h: PlanHealth): string {
  if (h.unavailable) return `The board could not be read: ${h.unavailable}.`;
  const who = (i: PlanItem) => i.title + (i.assignee ? ` (${i.assignee})` : "");
  // counted here: read aloud from the list, three tasks of two people became one person's (2 Jan 2027)
  const perPerson = (items: PlanItem[]) => {
    const n = new Map<string, number>();
    for (const p of items.flatMap((i) => i.assignee?.split(/,\s*/) ?? ["nobody"]))
      n.set(p, (n.get(p) ?? 0) + 1);
    return n.size ? ": " + [...n].map(([p, c]) => `${p} ${c}`).join(", ") : "";
  };
  const lists = [
    ...h.weeks.map((w, i) => ({
      head: `Due ${i ? "next" : "this"} week, ${w.from} to ${w.until}`,
      people: perPerson(w.due),
      lines: w.due.map((t) => `  ${weekday(t.due!)} ${t.due}: ${who(t)}, ${t.status}`),
    })),
    {
      head: "To discuss, without a date",
      people: "",
      lines: h.toDiscuss.map((t) => `  ${who(t)}`),
    },
  ];
  return fitted(
    lists.map((l) => l.lines.length),
    (n) =>
      [
        "The team's Notion board by due date, without what is done or not started.",
        ...lists.flatMap((l, i) => [
          "",
          `${l.head} (${l.lines.length}${l.people}):`,
          ...shown(l.lines, n[i]!, ["  none"]),
        ]),
      ].join("\n")
  );
}
