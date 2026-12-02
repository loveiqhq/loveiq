// vercel.json `crons` -> supercronic crontab. The bearer token is read by curl from a header file
// (deploy.sh renders it), so it never appears on a command line or in the process list.
// Vercel schedules are UTC; the cron container sets TZ=UTC.
// Usage: node gen-crontab.mjs [path/to/vercel.json] > crontab
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SCHEDULE_RE = /^[0-9*/,-]+( [0-9*/,-]+){4}$/;
const PATH_RE = /^\/api\/cron\/[A-Za-z0-9_/-]+$/;
// Vercel capped these functions; on AWS only curl's wait is bounded (the work is not killed).
const DEFAULT_MAX_DURATION_S = 300;
const SLACK_S = 30;

export function generateCrontab(vercelConfig) {
  const crons = vercelConfig.crons ?? [];
  const functions = vercelConfig.functions ?? {};
  const lines = ["# Generated from vercel.json by gen-crontab.mjs. Do not edit.", ""];
  for (const { path, schedule } of crons) {
    // The path lands in a shell command: only the shape our cron routes have.
    if (!PATH_RE.test(path ?? "")) throw new Error(`bad cron path: ${path}`);
    if (!SCHEDULE_RE.test(schedule ?? ""))
      throw new Error(`bad cron schedule for ${path}: ${schedule}`);
    const max = functions[`app${path}/route.ts`]?.maxDuration ?? DEFAULT_MAX_DURATION_S;
    lines.push(
      `${schedule} curl -fsS -o /dev/null -m ${max + SLACK_S} -H @/run/secrets/cron-auth http://jobs:3000${path}`
    );
  }
  return `${lines.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? "vercel.json";
  process.stdout.write(generateCrontab(JSON.parse(readFileSync(file, "utf8"))));
}
