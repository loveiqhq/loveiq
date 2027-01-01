#!/usr/bin/env node
/**
 * PR gate, the walking lane: a pull request's browser tests once more, on screens they were not written for
 * (walk.config.ts), with an eye on every page they pass (walk.fixture.ts).
 *
 * USAGE  node scripts/pr-gate/walk.mjs --mode banner --part 1/3 --pr <checkout> --base <checkout> --out <file>
 *
 * ONLY WHAT THE PULL REQUEST CAUSES IS REPORTED. A test that fails here runs again on the code before the pull
 * request: if it failed there too, the problem is old. A test that is new runs on an ordinary screen: if it
 * fails there too, CI already says so. What was seen on the way is looked for again with the same steps on the
 * code before.
 *
 * It runs the pull request's code, so its job must hold no secret.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, globSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const GATE = "scripts/pr-gate";

/** No database and no keys, as in ci.yml's E2E job: an address nobody answers, which also beats a .env.local. */
const ENV = {
  ...process.env,
  CI: "1",
  E2E_PREBUILT: "1",
  E2E_SKIP_TYPECHECK: "1",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  NEXT_PUBLIC_RECAPTCHA_SITE_KEY: "dummy",
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_SERVICE_ROLE_KEY: "no-database-in-e2e",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "no-database-in-e2e",
};

/** Every test of a Playwright JSON report: its full name, how it ended, why it failed, what it passed. */
export function results({ suites = [] }, above = []) {
  return suites.flatMap((suite) => [
    ...(suite.specs ?? []).map((spec) => ({
      key: [...above, suite.title, spec.title].join(" > "),
      title: spec.title,
      file: `e2e/${spec.file}`,
      line: spec.line,
      status: spec.tests[0]?.status ?? "skipped",
      why: spec.tests[0]?.results.at(-1)?.error?.message ?? "",
      notes: (spec.tests[0]?.annotations ?? []).filter(({ type }) => type.startsWith("gate ")),
    })),
    ...results(suite, [...above, suite.title]),
  ]);
}

/** The failures this pull request causes: fine before it, or new and fine on an ordinary screen. */
export function caused(now, before, plain) {
  const ended = (list, key) => list.find((test) => test.key === key)?.status;
  return now.filter(({ key, status }) => {
    if (status !== "unexpected") return false;
    return (ended(before, key) ?? ended(plain, key)) === "expected";
  });
}

/**
 * What was seen on the way, each once, unless the same test saw it before the pull request. By test, because
 * a new way into an old sheet can be what makes it a problem.
 */
export function noticed(now, before) {
  const known = new Set(before.flatMap((test) => test.notes.map((note) => test.key + note.type)));
  const told = new Set();
  return now.flatMap((test) =>
    test.notes
      .filter(({ type }) => !known.has(test.key + type) && !told.has(type) && told.add(type))
      .map(({ description }) => ({ ...test, description }))
  );
}

/** The line that says what was wrong, without Playwright's colours and call log around it. */
export function reason(message) {
  const lines = message
    .replace(/\u001b\[\d+m/g, "")
    .split("\n")
    .map((line) => line.trim());
  const covered = lines.find((line) => line.includes("intercepts pointer events"));
  return (covered ?? lines.slice(0, 3).join(" ")).slice(0, 300);
}

/** Installs and builds a checkout, and makes its tests take `test` from walk.fixture.ts. */
function prepare(dir, browser) {
  const here = dirname(fileURLToPath(import.meta.url));
  const run = (...args) =>
    execFileSync(...args, { cwd: dir, env: ENV, stdio: ["ignore", "ignore", "inherit"] });
  run("npm", ["ci"]);
  run("npm", ["run", "build"]);
  const deps = process.platform === "linux" ? ["--with-deps"] : [];
  run("npx", ["playwright", "install", ...deps, browser]);
  for (const name of ["walk.config.ts", "walk.fixture.ts"])
    cpSync(join(here, name), join(dir, GATE, name));
  listen(dir);
}

function listen(dir) {
  for (const spec of globSync("e2e/**/*.spec.ts", { cwd: dir })) {
    const fixture = relative(dirname(spec), `${GATE}/walk.fixture`);
    const text = readFileSync(join(dir, spec), "utf8");
    writeFileSync(join(dir, spec), text.replaceAll('from "@playwright/test"', `from "${fixture}"`));
  }
}

/** Runs the tests of a checkout in one mode: all of this part, or those with the given titles. */
function walk(dir, mode, browser, part, tests) {
  const report = join(mkdtempSync(join(tmpdir(), "walk-")), "report.json");
  const on = browser === "webkit" ? "Mobile Safari" : "Desktop Chrome";
  const env = { ...ENV, PR_GATE_MODE: mode, PR_GATE_ON: on, PLAYWRIGHT_JSON_OUTPUT_NAME: report };
  const args = [
    "playwright",
    "test",
    "-c",
    `${GATE}/walk.config.ts`,
    "--grep-invert",
    "Visual Regression",
  ];
  if (tests) {
    const titles = tests.map((test) => test.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    args.push("--grep", titles.join("|"), ...new Set(tests.map((test) => test.file)));
  } else args.push(`--shard=${part}`);
  spawnSync("npx", args, { cwd: dir, env, stdio: ["ignore", "ignore", "inherit"] });
  return results(JSON.parse(readFileSync(report, "utf8")));
}

function main() {
  const names = ["mode", "part", "pr", "base", "out"];
  const options = Object.fromEntries(names.map((name) => [name, { type: "string" }]));
  const { mode, part, out, ...dirs } = parseArgs({ options }).values;
  const [pr, base] = [resolve(dirs.pr), resolve(dirs.base)];
  const browser = mode === "zoom" ? "chromium" : "webkit";

  prepare(pr, browser);
  const now = walk(pr, mode, browser, part);
  if (!now.length) throw new Error("no test ran");
  const failed = now.filter((test) => test.status === "unexpected");
  const noting = now.filter((test) => test.notes.length);
  if (failed.length || noting.length) prepare(base, browser);
  const before = failed.length ? walk(base, mode, browser, part, failed) : [];
  const isNew = failed.filter((test) => !before.some((old) => old.key === test.key));
  const plain = isNew.length ? walk(pr, "plain", browser, part, isNew) : [];

  let seen = noticed(now, before);
  if (seen.length) {
    // The pull request's own steps, on the code before it: was this there already?
    cpSync(join(pr, "e2e"), join(base, "e2e"), { recursive: true });
    seen = noticed(now, [...before, ...walk(base, mode, browser, part, noting)]);
  }

  const place = ({ file, line }) => ({ id: "WALK", file, line, severity: "bug" });
  const findings = [
    ...caused(now, before, plain).map((test) => ({
      ...place(test),
      claim: `This no longer works: ${test.title}`,
      proof: reason(test.why),
    })),
    ...seen.map((test) => ({
      ...place(test),
      claim: test.description,
      proof: `seen in: ${test.title}`,
    })),
  ];
  const count = { ran: now.length, failed: failed.length, noting: noting.length };
  writeFileSync(out, JSON.stringify({ status: "ok", findings, ...count }, null, 2));
  console.log(
    `${mode} ${part}: ${JSON.stringify(count)}, ${findings.length} caused by this pull request`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
