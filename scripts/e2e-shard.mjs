#!/usr/bin/env node
/**
 * Which spec files one E2E shard runs, balanced by how long each file takes, not by test count.
 *
 *   node scripts/e2e-shard.mjs "<project>" <shard> <total>   → prints that shard's files
 *   node scripts/e2e-shard.mjs --from-logs <dir>               → rebuilds e2e/shard-durations.json
 *
 * Playwright's own --shard cuts the test list into equal COUNTS in file-name order, so every
 * project's last shard got all the survey walks and ran 7.9 min while its siblings ended near 4
 * (CI, 28 Nov 2026). Here each file goes, longest first, to the shard with the least work so far
 * (e2e/shard-durations.json: seconds per file per project, from a CI run's list reporter). Every
 * shard computes the same split, so each file runs exactly once; a file with no measurement yet
 * weighs the project's median, so a new spec is never left out. visual-regression.spec.ts is
 * left out because CI excludes it (`--grep-invert "Visual Regression"`).
 *
 * Refresh the weights after big test changes: download a CI run's E2E job logs into one folder
 * (`gh run view --job <id> --log > <dir>/<job>.log` for each E2E job) and run --from-logs.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const E2E_DIR = "e2e";
const DURATIONS = join(E2E_DIR, "shard-durations.json");
const NOT_IN_CI = new Set(["visual-regression.spec.ts"]);
/** Playwright's default testMatch (playwright.config.ts sets none): any depth, .spec or .test. */
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

/** Every test file Playwright finds under e2e/ that CI runs, relative to e2e/, in a stable order. */
export function specFiles(dir = E2E_DIR) {
  return readdirSync(dir, { recursive: true })
    .map((f) => String(f).split("\\").join("/"))
    .filter((f) => TEST_FILE.test(f) && !NOT_IN_CI.has(f.split("/").pop()))
    .sort();
}

/** Longest first onto the least-loaded shard; ties by name, so every shard agrees. */
export function assignShards(files, seconds, total) {
  const known = Object.values(seconds).sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 60;
  const weight = (f) => seconds[f] ?? fallback;
  const load = Array.from({ length: total }, () => 0);
  const shards = Array.from({ length: total }, () => []);
  const order = [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
  for (const file of order) {
    let lightest = 0;
    for (let i = 1; i < total; i++) if (load[i] < load[lightest]) lightest = i;
    load[lightest] += weight(file);
    shards[lightest].push(file);
  }
  return { shards: shards.map((s) => s.sort()), load };
}

/** Seconds per spec file per project, summed from Playwright list-reporter lines. */
export function durationsFromLogs(text) {
  const line =
    /[✓✘]\s+\d+\s+\[([^\]]+)\]\s+›\s+(?:e2e\/)?([\w./-]+\.(?:spec|test)\.[cm]?[jt]sx?):\d+:\d+\s+›.*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/;
  const out = {};
  for (const raw of text.split("\n")) {
    const m = line.exec(raw.trimEnd());
    if (!m) continue;
    const [, project, file, value, unit] = m;
    const secs = (Number(value) / (unit === "ms" ? 1000 : 1)) * (unit === "m" ? 60 : 1);
    out[project] ??= {};
    out[project][file] = (out[project][file] ?? 0) + secs;
  }
  return out;
}

function main(argv) {
  if (argv[0] === "--from-logs") {
    const dir = argv[1];
    const text = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n");
    const measured = durationsFromLogs(text);
    const rounded = Object.fromEntries(
      Object.entries(measured)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([project, files]) => [
          project,
          Object.fromEntries(
            Object.entries(files)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([f, s]) => [f, Math.round(s)])
          ),
        ])
    );
    writeFileSync(DURATIONS, `${JSON.stringify(rounded, null, 2)}\n`);
    console.log(`${DURATIONS}: ${Object.keys(rounded).join(", ")}`);
    return 0;
  }
  const [project, shardArg, totalArg] = argv;
  const shard = Number(shardArg);
  const total = Number(totalArg);
  if (
    !project ||
    !Number.isInteger(shard) ||
    !Number.isInteger(total) ||
    shard < 1 ||
    shard > total
  ) {
    console.error('usage: node scripts/e2e-shard.mjs "<project>" <shard> <total>');
    return 2;
  }
  const seconds = JSON.parse(readFileSync(DURATIONS, "utf8"))[project] ?? {};
  const { shards } = assignShards(specFiles(), seconds, total);
  if (shards[shard - 1].length === 0) {
    console.error(`shard ${shard}/${total} of ${project} got no spec files`);
    return 1;
  }
  console.log(shards[shard - 1].map((f) => `${E2E_DIR}/${f}`).join(" "));
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
