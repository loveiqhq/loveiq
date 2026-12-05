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

test("a changed Vector config restarts Vector (a running one never re-reads it)", () => {
  assert.match(
    src,
    /cmp -s "\$DIR\/vector\/vector\.yaml" "\$RUN\/vector\/vector\.yaml" \|\| vector_changed=1/
  );
  assert.match(src, /if \[\[ \$vector_changed == 1 \]\]; then .*dc restart vector/);
  // The check must come before install, or it always sees identical files.
  assert.ok(
    src.indexOf('cmp -s "$DIR/vector/vector.yaml"') <
      src.indexOf('install -m 0644 "$DIR/vector/vector.yaml"')
  );
});

test("the cron container's user (nobody) can read its crontab and secret, under umask 077", () => {
  assert.match(src, /^umask 077$/m);
  assert.match(src, /chown 65534:65534 "\$RUN\/crontab\.d" "\$RUN\/cron-secrets"; chmod 0500/);
  // Owner and mode are set on write_atomic's temp file before the rename, so supercronic (which
  // watches its crontab) never sees it root-only (it logged "fatal: permission denied", 5 Dec 2026).
  assert.match(src, /write_atomic "\$RUN\/crontab\.d\/crontab" 65534:65534 0400/);
  assert.match(src, /write_atomic "\$RUN\/cron-secrets\/cron-auth" 65534:65534 0400/);
  assert.match(src, /chown "\$2" "\$tmp"; chmod "\$3" "\$tmp"; fi\n\s*mv "\$tmp" "\$dst"/);
});
