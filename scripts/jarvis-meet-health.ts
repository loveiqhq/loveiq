/**
 * Monday's meeting-health report (20 Dec): last week's calls from the bot's own logs, counts only,
 * filed in Notion below "Jarvis call notes". org.loveiq.jarvis-meet.health runs it on Mondays at 08:05.
 *
 *   npx tsx scripts/jarvis-meet-health.ts [--dry]
 */
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { NOTES_PAGE } from "@features/meet/server/agent";
import { createBrainClient } from "@features/meet/server/brain";
import { healthReport, type CallStats } from "@features/meet/server/health";

const LOG_DIR = join(homedir(), ".local", "share", "jarvis-meet");
const DIR = join(homedir(), ".config", "jarvis-meet");
type Event = Record<string, unknown> & { t?: string; type?: string };

// `--now 2026-12-21` reports on the week before that day (a check by hand)
const nowArg = process.argv.indexOf("--now");
const now = new Date(nowArg > 0 ? process.argv[nowArg + 1]! : Date.now());
const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
const from = monday.getTime() - 7 * 86_400_000;
const week = new Date(from).toLocaleDateString("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const calls: CallStats[] = [];
// the bot's logs of calls it joined; its test calls are "-new", and a tester's log has no start
for (const name of readdirSync(LOG_DIR).filter(
  (n) => /^\d{4}-.+\.jsonl$/.test(n) && !n.endsWith("-new.jsonl")
)) {
  const events = readFileSync(join(LOG_DIR, name), "utf8")
    .split("\n")
    .flatMap((l): Event[] => {
      try {
        return [JSON.parse(l) as Event];
      } catch {
        return [];
      }
    });
  const start = events.find((e) => e.type === "start");
  const end = events.find((e) => e.type === "end");
  if (!start?.t || !end?.t || start.test === true) continue;
  const at = Date.parse(start.t);
  if (at < from || at >= monday.getTime()) continue;
  const talk = events.find((e) => e.type === "talk") as
    | { words?: Record<string, number>; decisions?: number; parked?: number; guests?: boolean }
    | undefined;
  const answers = events.filter((e) => e.type === "answer");
  const gaps = answers.flatMap((a) => (typeof a.turnGapMs === "number" ? [a.turnGapMs] : []));
  calls.push({
    at: start.t,
    // a call with someone from outside: neither its title nor anyone's name in Notion
    topic: talk?.guests
      ? "A call with a guest"
      : typeof start.topic === "string" && start.topic
        ? start.topic
        : "Call",
    minutes: (Date.parse(end.t) - at) / 60_000,
    words: talk?.words ?? {},
    decisions: talk?.decisions ?? events.filter((e) => e.type === "decision_noted").length,
    parked: talk?.parked ?? events.filter((e) => e.type === "parked").length,
    questions: answers.length,
    medianGapMs: gaps.length ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]! : null,
  });
}

const report = healthReport(calls, week);
async function file(text: string) {
  const brain = createBrainClient({
    url: "https://www.loveiq.org/api/mcp",
    token: readFileSync(join(DIR, "brain-token"), "utf8").trim(),
    timeoutMs: 30_000,
  });
  const reply = await brain.call("write_to_notion", {
    parent: NOTES_PAGE,
    title: `Meeting health, week of ${week}`,
    content: text,
  });
  console.info(`filed: ${reply.slice(0, 160)}`);
}
if (!report) console.info(`no calls in the week of ${week}`);
else if (process.argv.includes("--dry")) console.info(report);
else
  file(report).catch((err: unknown) => {
    console.error(`not filed: ${String(err).slice(0, 200)}`);
    process.exitCode = 1;
  });
