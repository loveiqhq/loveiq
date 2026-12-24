#!/usr/bin/env tsx

/**
 * Is there room for this job in the Claude seat's week? brain-daily.yml asks before every job.
 *
 * WHY. Every job shares one seat, and in the week of 17 December 2026 it ran into its limit, so
 * the morning brief failed along with the jobs that could have waited. Now the least important
 * ones wait first, whenever the allowance is used up faster than the week goes by.
 *
 * Usage: npx tsx scripts/brain-budget.ts <job>
 * Exits 0 to run the job and 3 to skip it. Any other exit means this check broke, and the
 * workflow runs the job then too: a broken check never holds work back.
 *
 * A SKIPPED JOB IS NOT STARTED AGAIN THAT DAY. The clock (features/cron/server/github-jobs.ts)
 * looks only at the hour, so the job waits for its next slot (COMPANY_BRAIN.md, "Whose seat").
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cliBinary, cliEnv } from "@features/brain/server/llm";
import { recordCronRun } from "@shared/observability/slack-alert-dedup";

const WEEK_MS = 7 * 86_400_000;

/**
 * How far ahead of its week the seat may run before a job waits. Pace is the used share of the
 * week's allowance divided by the share of the week that has passed. A job that isn't listed
 * never waits for the week.
 */
const MAX_PACE: Record<string, number> = {
  "brain-slack-media": 1,
  "brain-funding-audit": 1,
  "brain-night-shift": 1.2,
  "brain-funding": 1.2,
};

/** Early in the week a small use gives a wild pace, so below this nothing waits for the week. */
const MIN_USED = 0.2;

/** With less than 5% of the five-hour window left, only these two still run. */
const FIVE_HOURS_FULL = 0.95;
const RUN_ANYWAY = ["brain-brief", "brain-health"];

interface Window {
  /** Used share, 0 to 1. */
  utilization: number;
  /** Unix seconds. */
  resetsAt: number;
}

/** The seat's windows, from the last rate-limit line the CLI printed. */
function windowsIn(stdout: string): { five_hour?: Window; seven_day?: Window } {
  const line = stdout
    .split("\n")
    .filter((l) => l.includes('"rate_limit_event"'))
    .pop();
  try {
    return JSON.parse(line ?? "").rate_limit_info.unifiedWindows ?? {};
  } catch {
    return {};
  }
}

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Should this job wait? With the figures behind the answer. */
export function budget(job: string, stdout: string, nowMs: number): { skip: boolean; why: string } {
  const { five_hour: five, seven_day: week } = windowsIn(stdout);
  const said: string[] = [];
  if (five) {
    const why = `${pct(five.utilization)} of the Claude seat's five-hour window is used`;
    if (five.utilization > FIVE_HOURS_FULL && !RUN_ANYWAY.includes(job)) return { skip: true, why };
    said.push(why);
  }
  if (week) {
    const passed = 1 - (week.resetsAt * 1000 - nowMs) / WEEK_MS;
    const pace = week.utilization / passed;
    const why =
      `${pct(week.utilization)} of the Claude seat's week is used and ${pct(passed)} of it ` +
      `has passed (pace ${pace.toFixed(2)})`;
    if (week.utilization >= MIN_USED && pace > (MAX_PACE[job] ?? Infinity)) {
      return { skip: true, why };
    }
    said.push(why);
  }
  return { skip: false, why: said.join("; ") || "the Claude seat's allowance could not be read" };
}

/** Reads the seat, says what it decided, and returns the exit code. */
export async function main(job: string): Promise<number> {
  const startedAtMs = Date.now();
  // In an empty folder, or this repo's CLAUDE.md, hooks and MCP servers load with every reading.
  // The exit code is not looked at: a call that failed may still have printed the reading.
  const { stdout } = spawnSync(
    cliBinary() ?? "claude",
    [
      "-p",
      "--model",
      "haiku",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--strict-mcp-config",
      "Say ok",
    ],
    {
      cwd: mkdtempSync(join(tmpdir(), "brain-budget-")),
      env: cliEnv(process.env),
      input: "",
      encoding: "utf8",
      timeout: 60_000,
      // The CLI handles SIGTERM itself and can outlive it.
      killSignal: "SIGKILL",
    }
  );
  const { skip, why } = budget(job, stdout ?? "", startedAtMs);
  const line = `${job} ${skip ? "skipped" : "runs"}: ${why}`;
  console.log(skip ? `::notice::${line}` : line);
  if (!skip) return 0;

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  }
  // Without a row the stall watcher reports the job as dead. The radar runs inside the miner's
  // job, so it was skipped with it.
  for (const name of job === "brain-mine" ? [job, "brain-radar"] : [job]) {
    await recordCronRun(name, startedAtMs, "success", `skipped: ${why}`);
  }
  return 3;
}

if (process.argv[1]?.endsWith("brain-budget.ts")) {
  void main(process.argv[2] ?? "").then((code) => {
    process.exitCode = code;
  });
}
