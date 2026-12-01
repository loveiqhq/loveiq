import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const src = readFileSync(new URL("./deploy.sh", import.meta.url), "utf8");
const stageCheck = src.split("\n").find((l) => l.startsWith("case $STAGE in"));

// CDK stages are prod/staging; "production" is only the GitHub workflow's input label.
test("deploy.sh validates STAGE strictly", () => {
  assert.ok(stageCheck, "stage check missing");
  const run = (stage) =>
    spawnSync("bash", ["-c", `die() { exit 1; }; STAGE=${stage}; ${stageCheck}`]).status;
  assert.equal(run("prod"), 0);
  assert.equal(run("staging"), 0);
  for (const bad of ["production", "dev", "prod-x", "''"]) assert.equal(run(bad), 1, bad);
});

test("prod-only checks compare against prod, never production", () => {
  assert.doesNotMatch(src, /STAGE\s*!=\s*production/);
  assert.match(src, /STAGE != prod \]\]/);
});
