#!/usr/bin/env node
/**
 * PR gate, the proof: the tests the tester wrote run again, without any AI, on the pull request and on the code
 * before it. Only a problem that shows twice is reported, and the report says if it was there before.
 *
 * USAGE  node scripts/pr-gate/prove.mjs --found tester.json --pr <checkout> --base <checkout> --out <file>
 *
 * It runs the pull request's code and tests an AI wrote about it, so its job must hold no secret.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BROWSER, prepare, reason, walk } from "./walk.mjs";

/** A test proves something only by what it expects. A typing error or a slow server fails it too. */
const shows = (run) => run.status === "unexpected" && /\bexpect\b/.test(run.why);

/**
 * What the runs say about one problem: undefined if it does not show every time, else whether it is old. The
 * same failure on the code before means old. Another failure there means that the screen was not there yet.
 */
export function judged(here, before) {
  if (!here.length || !here.every(shows)) return undefined;
  const same = (run) => shows(run) && reason(run.why) === reason(here[0].why);
  return before.length > 0 && before.every(same) ? "old" : "new";
}

function main() {
  const names = ["found", "pr", "base", "out"];
  const options = Object.fromEntries(names.map((name) => [name, { type: "string" }]));
  const { found, out, ...dirs } = parseArgs({ options }).values;
  const [pr, base] = [resolve(dirs.pr), resolve(dirs.base)];
  const { status, why, opened, findings } = JSON.parse(readFileSync(found, "utf8"));

  // What a stranger could use is not described in public, so its test is not run here either.
  const open = findings.filter(({ secret, project }) => !secret && BROWSER[project]);
  const browsers = [...new Set(open.map(({ project }) => BROWSER[project]))];
  const run = (dir, n) => {
    const { project, spec } = open[n];
    const name = `e2e/zz-prove-${n}.spec.ts`;
    writeFileSync(join(dir, name), spec);
    try {
      return walk(dir, "plain", project, [name], { times: 2 });
    } catch {
      return [];
    }
  };
  if (open.length) prepare(pr, ...browsers);
  const here = open.map((_, n) => run(pr, n));
  const real = open.map((finding, n) => ({ finding, n })).filter(({ n }) => judged(here[n], []));
  if (real.length) prepare(base, ...browsers);
  const proven = real.map(({ finding: { spec: _spec, project, ...finding }, n }) => ({
    ...finding,
    claim:
      judged(here[n], run(base, n)) === "old"
        ? `${finding.claim} (It was there before.)`
        : finding.claim,
    proof: `${project}: ${finding.proof}`,
  }));
  const secrets = findings.filter(({ secret }) => secret);
  const counts = { opened: opened.length, unproven: open.length - real.length };
  const result = { status, ...(why && { why }), findings: [...proven, ...secrets], ...counts };
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(`${status}: ${JSON.stringify(counts)}, ${proven.length} proven`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
