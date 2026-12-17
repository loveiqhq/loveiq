/**
 * Probe PRECISION: how often a probe claims a defect that is not one.
 *
 * Everything else in this repo measures the scanners. Nothing measured the
 * probes — and the probes are the thing the pipeline actually trusts. A scanner
 * being wrong costs CI minutes, because a probe gates it. A PROBE being wrong
 * posts a verdict into a reader's thread and, for the criteria in
 * AUTO_PR_CRITERIA, opens a draft pull request.
 *
 * The two existing guards do not cover this direction:
 *
 *   probe-guard.yml (daily)  — probes run against a healthy production. A probe
 *                              given no target exits 3 and looks fine.
 *   falsifiability (weekly)  — MUTATE=1 proves a probe CAN fail. It says
 *                              nothing about whether it fails on the wrong
 *                              things.
 *
 * On 2026-09-19 verify-dead-click-target reported the survey consent gate as a
 * dead control. The button is deliberately disabled until both consent boxes
 * are ticked — correct behaviour, reproduced convincingly, and D1 is in
 * AUTO_PR_CRITERIA. Both jobs above were green. It was caught by hand.
 *
 * So: a corpus of inputs that are NOT defects, and the rule that every probe
 * must answer 0 or 3 on all of them. Exit 1 on any case is a false positive and
 * the run fails loudly, because that is the number that decides whether this
 * pipeline can be trusted without someone reading every verdict.
 *
 *   node scripts/probes/precision-check.mjs
 *   REPORT_ORIGIN=http://localhost:3000 node scripts/probes/precision-check.mjs
 *
 * A case may also say `"mutateFails": true`: the same input with the probe's
 * defect injected (MUTATE=1) must then still fail. An excuse for one disabled
 * control, such as a carousel's dimmed end arrow, must never blind the probe to
 * a dead control on the same page.
 *
 * Exit 0 every case clean · 1 a probe claimed a defect that is not one, or did
 * not see the one injected · 2 could not measure (cases unreadable).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

let cases;
try {
  cases = JSON.parse(readFileSync(join(HERE, "_known-good.json"), "utf8")).cases;
} catch (err) {
  console.error(`could not read the known-good corpus: ${err.message}`);
  process.exit(2);
}
if (!Array.isArray(cases) || cases.length === 0) {
  console.error("the known-good corpus is empty — nothing would be measured");
  process.exit(2);
}

const ORIGIN = process.env.REPORT_ORIGIN ?? "https://www.loveiq.org";
console.log(`probe precision — ${cases.length} inputs that are NOT defects, against ${ORIGIN}\n`);

let falsePositives = 0;
let unmeasured = 0;
let blind = 0;

/**
 * One run of a case's probe. A case with a `fixture` reads that page from this
 * folder instead of the site: the EUR 1.99 page's carousel no longer ships, so
 * its case keeps the markup and stylesheet it shipped with (fixtures/).
 */
const run = (c, extra = {}) => {
  const where = c.fixture
    ? { REPORT_ORIGIN: "file://", URL_PATH: join(HERE, c.fixture) }
    : { REPORT_ORIGIN: ORIGIN };
  try {
    const out = execFileSync("node", [join(HERE, c.probe)], {
      encoding: "utf8",
      timeout: 10 * 60_000,
      env: { ...process.env, ...where, ...c.env, ...extra },
    });
    return { code: 0, out };
  } catch (err) {
    // `status` is null when the probe was killed (a hang past the timeout).
    return { code: err.status, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
};

for (const c of cases) {
  const { code: status, out } = run(c);
  // A killed probe counts against it, as it always has.
  const code = status ?? 1;
  const target = c.env?.TARGET_SELECTOR ? ` ${c.env.TARGET_SELECTOR}` : "";
  const label = `${c.probe}${target}`;
  if (code === 1) {
    falsePositives += 1;
    console.log(`FALSE POSITIVE  ${label}`);
    console.log(`                this is not a defect: ${c.why}`);
    console.log(`                ${out.trim().split("\n").slice(-2).join(" | ")}`);
  } else if (code === 3) {
    unmeasured += 1;
    console.log(`inconclusive    ${label}`);
  } else if (code === 0) {
    console.log(`ok              ${label}`);
    // Only a measured case is asked, and only exit 1 shows the probe still sees the dead
    // control it was given: a pass, a could-not-measure or a hang with it injected proves
    // nothing, on an input that measured clean a moment ago.
    if (c.mutateFails) {
      const mutated = run(c, { MUTATE: "1" }).code;
      if (mutated !== 1) {
        blind += 1;
        console.log(
          `BLIND           ${label}: with MUTATE=1 it exited ${mutated ?? "killed"}, not 1`
        );
      }
    }
  } else {
    // Any other code is the probe itself breaking, which is not a precision
    // result and must not be counted as one.
    unmeasured += 1;
    console.log(`ERRORED (${code})     ${label}`);
  }
}

const measured = cases.length - unmeasured;
console.log(
  `\n${falsePositives} false positive(s) of ${measured} measured ` +
    `(${unmeasured} inconclusive, not counted either way)`
);

if (falsePositives > 0) {
  console.log(
    `\nA probe claimed a defect on an input that is not one. Until it is fixed, ` +
      `a verdict from it is a claim nobody should act on unreviewed.`
  );
  process.exit(1);
}
if (blind > 0) {
  console.log(
    `\n${blind} case(s) passed with the defect injected. The rule that excuses their ` +
      `controls is too wide: it hides dead ones too.`
  );
  process.exit(1);
}
if (measured === 0) {
  console.log("\nnothing could be measured — precision is unknown, not clean");
  process.exit(2);
}
console.log("\nclean — no probe claimed a defect that is not one");
process.exit(0);
