/**
 * The calls the Meet bot joined, as AP shows them: one row per call in meet_bot_call, written by
 * the bot when a call ends, through the brain's record_meet_call tool. Counts and timings only,
 * never anything anyone said.
 */
export type MeetCall = {
  started_at: string;
  meeting: string;
  questions: number;
  answers: number;
  median_first_sound_ms: number | null;
  remarks: number;
  liked: number;
  disliked: number;
  errors: number;
  version: string | null;
};

const COUNTS = ["questions", "answers", "remarks", "liked", "disliked", "errors"] as const;
type Count = (typeof COUNTS)[number];
const isCount = (v: unknown) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : null;
};

/** record_meet_call's arguments, checked: the row to write, or why it is refused. */
export function meetCallRow(args: Record<string, unknown>): { row: MeetCall } | { error: string } {
  const started = typeof args.started_at === "string" ? Date.parse(args.started_at) : NaN;
  if (!Number.isFinite(started))
    return { error: "started_at must be a time like 2026-12-16T09:00:00Z." };
  const meeting = typeof args.meeting === "string" ? args.meeting.trim().slice(0, 200) : "";
  if (!meeting) return { error: "Give the meeting's title, or 'ad hoc'." };
  for (const k of COUNTS)
    if (args[k] !== undefined && !isCount(args[k]))
      return { error: `${k} must be a whole number from 0 to 10000.` };
  const ms = args.median_first_sound_ms;
  if (
    ms !== undefined &&
    ms !== null &&
    !(Number.isInteger(ms) && (ms as number) >= 0 && (ms as number) <= 600_000)
  )
    return { error: "median_first_sound_ms must be whole milliseconds." };
  const n = (k: Count) => (args[k] as number | undefined) ?? 0;
  if (n("answers") > n("questions")) return { error: "answers can't be more than questions." };
  return {
    row: {
      started_at: new Date(started).toISOString(),
      meeting,
      questions: n("questions"),
      answers: n("answers"),
      median_first_sound_ms: (ms as number | null | undefined) ?? null,
      remarks: n("remarks"),
      liked: n("liked"),
      disliked: n("disliked"),
      errors: n("errors"),
      version: typeof args.version === "string" ? args.version.slice(0, 40) : null,
    },
  };
}

/** AP's numbers for a period: calls, how many questions got an answer, how fast, its remarks and how they were taken. */
export function meetBotKpis(rows: MeetCall[]) {
  const sum = (k: Count) => rows.reduce((t, r) => t + r[k], 0);
  const questions = sum("questions");
  const answers = sum("answers");
  return {
    calls: rows.length,
    questions,
    answers,
    answerRate: questions ? answers / questions : null,
    medianFirstSoundMs: median(
      rows.map((r) => r.median_first_sound_ms).filter((v): v is number => v !== null)
    ),
    remarks: sum("remarks"),
    liked: sum("liked"),
    disliked: sum("disliked"),
    errors: sum("errors"),
  };
}

/** The summary the bot sends when a call ends, from its own log events. */
export function callSummary(
  events: Record<string, unknown>[],
  meeting: string,
  startedAt: string,
  version?: string
): MeetCall {
  const count = (...types: string[]) => events.filter((e) => types.includes(String(e.type))).length;
  const sounds = events
    .filter((e) => e.type === "answer" && typeof e.firstSoundMs === "number")
    .map((e) => e.firstSoundMs as number);
  return {
    started_at: startedAt,
    meeting: meeting.trim().slice(0, 200) || "ad hoc",
    questions: count("answer", "written_answer", "answer_error", "refused_outsiders"),
    answers: count("answer", "written_answer"),
    median_first_sound_ms: median(sounds),
    remarks: count("correction", "challenge", "reminder"),
    liked: events.filter((e) => e.type === "feedback" && e.score === 1).length,
    disliked: events.filter((e) => e.type === "feedback" && e.score === -1).length,
    errors: count("answer_error", "tick_error"),
    version: version ?? null,
  };
}
