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
 * A test that got a new name or a new file counts as new. A test that sets its own screen size runs on that one.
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
export const APP = {
  E2E_PREBUILT: "1",
  E2E_SKIP_TYPECHECK: "1",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  NEXT_PUBLIC_RECAPTCHA_SITE_KEY: "dummy",
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_SERVICE_ROLE_KEY: "no-database-in-e2e",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "no-database-in-e2e",
};
const ENV = { ...process.env, CI: "1", ...APP };

/** The projects of playwright.config.ts, and the browser each one needs. */
export const BROWSER = {
  "Mobile Safari": "webkit",
  "Desktop Safari": "webkit",
  "Mobile Chrome": "chromium",
  "Desktop Chrome": "chromium",
  "Desktop Firefox": "firefox",
};

/** Every run of every test of a Playwright JSON report: its name, how it ended, why it failed, what it passed. */
export function results({ suites = [] }, above = []) {
  return suites.flatMap((suite) => [
    ...(suite.specs ?? []).flatMap((spec) =>
      spec.tests.map((run) => ({
        key: [...above, suite.title, spec.title].join(" > "),
        title: spec.title,
        file: `e2e/${spec.file}`,
        line: spec.line,
        status: run.status,
        why: run.results.at(-1)?.error?.message ?? "",
        notes: (run.annotations ?? []).filter(({ type }) => type.startsWith("gate ")),
      }))
    ),
    ...results(suite, [...above, suite.title]),
  ]);
}

const passed = (test) => ["expected", "flaky"].includes(test?.status);
const byKey = (list, { key }) => list.find((test) => test.key === key);

/** The failures this pull request causes: fine before it, or new and fine on an ordinary screen. */
export const caused = (now, before, plain) =>
  now.filter(
    (test) => test.status === "unexpected" && passed(byKey(before, test) ?? byKey(plain, test))
  );

/**
 * What was seen on the way, each once, and not before the pull request. `before` is the old code with its own
 * tests: what any of them saw is old. `same` is the old code with the new tests. A new test counts by itself,
 * because a new way into an old sheet can be what makes it a problem.
 */
export function noticed(now, before, same) {
  const types = (test) => test?.notes.map((note) => note.type) ?? [];
  const old = before.flatMap(types);
  const told = new Set();
  return now.flatMap((test) => {
    const known = byKey(before, test) ? old : types(byKey(same, test));
    return test.notes
      .filter(({ type }) => !known.includes(type) && !told.has(type) && told.add(type))
      .map((note) => ({ ...test, note }));
  });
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
export function prepare(dir, ...browsers) {
  const here = dirname(fileURLToPath(import.meta.url));
  const run = (...args) =>
    execFileSync(...args, { cwd: dir, env: ENV, stdio: ["ignore", "ignore", "inherit"] });
  run("npm", ["ci"]);
  run("npm", ["run", "build"]);
  const deps = process.platform === "linux" ? ["--with-deps"] : [];
  run("npx", ["playwright", "install", ...deps, ...browsers]);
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

/** Playwright's own arguments for just these tests. */
const only = (tests) => [
  "--grep",
  tests.map((test) => test.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  ...new Set(tests.map((test) => test.file)),
];

/** Runs tests of a checkout in one mode and on one device, and returns how each run ended. */
export function walk(dir, mode, device, which, { times = 1, retries = 0 } = {}) {
  const report = join(mkdtempSync(join(tmpdir(), "walk-")), "report.json");
  const gate = { PR_GATE_MODE: mode, PR_GATE_ON: device, PR_GATE_RETRIES: String(retries) };
  const env = { ...ENV, ...gate, PLAYWRIGHT_JSON_OUTPUT_NAME: report };
  const args = [
    "playwright",
    "test",
    "-c",
    `${GATE}/walk.config.ts`,
    `--repeat-each=${times}`,
    ...which,
  ];
  spawnSync("npx", args, { cwd: dir, env, stdio: ["ignore", "ignore", "inherit"] });
  const ended = JSON.parse(readFileSync(report, "utf8"));
  // A server that doesn't start or a file that doesn't load is no answer: nothing ran, so nothing was fine.
  const broke = ended.errors.find(({ message }) => !message?.includes("No tests found"));
  if (broke) throw new Error(reason(broke.message ?? "the tests did not start"));
  return results(ended);
}

function main() {
  const names = ["mode", "part", "pr", "base", "out"];
  const options = Object.fromEntries(names.map((name) => [name, { type: "string" }]));
  const { mode, part, out, ...dirs } = parseArgs({ options }).values;
  const [pr, base] = [resolve(dirs.pr), resolve(dirs.base)];
  const device = mode === "zoom" ? "Desktop Chrome" : "Mobile Safari";

  // What failed or was seen once is asked again, with a second chance; what counts has to happen every time.
  const again = (dir, tests, { as = mode, times = 1 } = {}) =>
    tests.length ? walk(dir, as, device, only(tests), { times, retries: times > 1 ? 0 : 1 }) : [];

  prepare(pr, BROWSER[device]);
  const now = walk(pr, mode, device, [`--shard=${part}`, "--grep-invert", "Visual Regression"]);
  if (!now.length) throw new Error("no test ran");
  const odd = now.filter((test) => test.status === "unexpected" || test.notes.length);
  if (odd.length) prepare(base, BROWSER[device]);
  const before = again(base, odd);
  const isNew = odd.filter((test) => !byKey(before, test));
  const plain = again(
    pr,
    isNew.filter((test) => test.status === "unexpected"),
    { as: "plain" }
  );
  const broken = caused(now, before, plain).map((test) => ({
    ...test,
    old: Boolean(byKey(before, test)),
    isBad: (run) => run.status === "unexpected",
  }));
  const oldFails = again(
    base,
    broken.filter((test) => test.old),
    { times: 5 }
  );

  // The pull request's own steps, on the code before it: was this there already?
  cpSync(join(pr, "e2e"), join(base, "e2e"), { recursive: true });
  // File by file, because one can need code that only the pull request has. Then nobody can tell, and what its
  // tests saw counts as old.
  const backThen = (tests, options) =>
    Object.values(Object.groupBy(tests, (test) => test.file)).flatMap((list) => {
      try {
        return again(base, list, options);
      } catch {
        return list;
      }
    });
  const same = backThen(isNew.filter((test) => test.notes.length));
  const seen = noticed(now, before, same).map((test) => ({
    ...test,
    isBad: (run) => run.notes.some(({ type }) => type === test.note.type),
  }));
  const oldSights = backThen(seen, { times: 5 });

  // A slow machine fails a test now and then, and a look can come a moment early: what counts must happen
  // again twice here, and in none of five runs before.
  const here = again(pr, [...broken, ...seen], { times: 2 });
  const runs = (list, { key }) => list.filter((run) => run.key === key);
  const real = (test, past) =>
    runs(here, test).length > 0 &&
    runs(here, test).every(test.isBad) &&
    !runs(past, test).some(test.isBad);
  const findings = [
    ...broken
      .filter((test) => real(test, oldFails))
      .map((test) => ({
        ...test,
        claim: `${test.old ? "No longer works here" : "Works, but not here"}: ${test.title}`,
        proof: reason(test.why),
      })),
    ...seen
      .filter((test) => real(test, oldSights))
      .map((test) => ({ ...test, claim: test.note.description, proof: `seen in: ${test.title}` })),
  ].map(({ file, line, claim, proof }) => ({
    id: "WALK",
    file,
    line,
    severity: "bug",
    claim,
    proof,
  }));

  const failing = odd.filter((test) => test.status === "unexpected").length;
  const count = {
    ran: now.length,
    stuck: failing - broken.length,
    unsure: broken.length + seen.length - findings.length,
  };
  writeFileSync(out, JSON.stringify({ status: "ok", findings, ...count }, null, 2));
  console.log(
    `${mode} ${part}: ${JSON.stringify(count)}, ${findings.length} caused by this pull request`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
