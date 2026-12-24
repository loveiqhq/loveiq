/**
 * The Monday meeting-health report (20 Dec): last week's calls with Jarvis, from the bot's own logs,
 * as counts only, never anything anyone said: how many calls and how long, who spoke how much, the
 * decisions noted, the topics parked and Jarvis's reply gap.
 */
export type CallStats = {
  /** When the call started (ISO). */
  at: string;
  topic: string;
  minutes: number;
  /** Words each person said, from the captions; empty for a call off the record. */
  words: Record<string, number>;
  decisions: number;
  parked: number;
  questions: number;
  medianGapMs: number | null;
};

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Europe/Berlin",
  });

/** The report for Notion, in plain lines; null for a week without calls. */
export function healthReport(calls: CallStats[], week: string): string | null {
  if (!calls.length) return null;
  const sum = (f: (c: CallStats) => number) => calls.reduce((t, c) => t + f(c), 0);
  // a Map: the names come from Meet, and one could be "constructor"
  const words = new Map<string, number>();
  for (const c of calls)
    for (const [k, v] of Object.entries(c.words)) words.set(k, (words.get(k) ?? 0) + v);
  const total = [...words.values()].reduce((t, v) => t + v, 0);
  const ranked = [...words.entries()].sort((a, b) => b[1] - a[1]);
  const share = (v: number) => Math.round((100 * v) / total);
  const gaps = calls.flatMap((c) => (c.medianGapMs === null ? [] : [c.medianGapMs]));
  const long = calls.filter((c) => c.minutes > 60).length;
  const hints = [
    ranked.length >= 2 && share(ranked[0]![1]) > 60
      ? `${ranked[0]![0]} said ${share(ranked[0]![1])}% of the words: others may not get the room.`
      : "",
    long ? `${long} call${long === 1 ? "" : "s"} ran over an hour.` : "",
    calls.length >= 3 && sum((c) => c.decisions) === 0 ? "No decision was noted in any call." : "",
  ].filter(Boolean);
  const summary = [
    `Week of ${week}: ${calls.length} call${calls.length === 1 ? "" : "s"} with Jarvis, ${Math.round(sum((c) => c.minutes))} minutes in all.`,
    total
      ? `Who spoke: ${ranked.map(([k, v]) => `${k} ${share(v)}%`).join(", ")} (share of the words in the captions).`
      : "",
    `Decisions noted: ${sum((c) => c.decisions)}. Topics parked: ${sum((c) => c.parked)}. Questions to Jarvis: ${sum((c) => c.questions)}.`,
    gaps.length ? `Jarvis's reply gap: ${(median(gaps) / 1000).toFixed(1)} s median.` : "",
    hints.length ? "Worth a look: " + hints.join(" ") : "",
  ].filter(Boolean);
  const list = calls
    .slice()
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(
      (c) =>
        `• ${day(c.at)}, ${c.topic}: ${Math.round(c.minutes)} min, ${c.decisions} decision${c.decisions === 1 ? "" : "s"}, ${c.parked} parked`
    );
  return [...summary, "", "Calls:", ...list].join("\n");
}
