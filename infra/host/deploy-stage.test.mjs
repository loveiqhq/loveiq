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

// Upstash's replacement (6 Dec 2026): Redis behind serverless-redis-http (srh), started with the
// supporting services. Only srh can reach Redis, and compose needs SRH_TOKEN for every command.
test("Redis runs with the supporting services, reachable only through srh", () => {
  assert.match(src, /\ndc up -d --no-build cron vector google-token caddy redis srh\n/);
  assert.match(src, /grep -q '\^SRH_TOKEN=\.' <<<"\$HOST_KV" \|\| die /);
  const compose = readFileSync(new URL("./docker-compose.yml", import.meta.url), "utf8");
  const block = (name) =>
    compose.split(/\n {2}(?=[a-z][a-z0-9_-]*:\n)/).find((b) => b.startsWith(`${name}:\n`)) ?? "";
  assert.match(block("redis"), /image: redis:[^@\s]+@sha256:[0-9a-f]{64}\n/);
  assert.match(block("redis"), /networks: \[kv\]\n/);
  assert.doesNotMatch(block("redis"), /ports:/);
  assert.match(block("srh"), /image: hiett\/serverless-redis-http:[^@\s]+@sha256:[0-9a-f]{64}\n/);
  assert.match(block("srh"), /networks: \[default, kv\]\n/);
  assert.match(block("srh"), /SRH_TOKEN: \$\{SRH_TOKEN:\?\}\n/);
  assert.match(compose, /\nnetworks:\n(?: {2}#.*\n)* {2}kv:\n {4}internal: true\n/);
});

// The Supabase projects were deleted on 6 Dec 2026, so the gateway's pass-through mode can only fail.
test("the database gateway runs only in local mode", () => {
  const modeCheck = src
    .split("\n")
    .find((l) => l.trim().startsWith("[[ $DB_UPSTREAM == local ]] ||"));
  assert.ok(modeCheck, "gateway mode check missing");
  const run = (mode) =>
    spawnSync("bash", ["-c", `die() { exit 1; }; DB_UPSTREAM=${mode}; ${modeCheck}`]).status;
  assert.equal(run("local"), 0);
  for (const bad of ["supabase", "local-x", "''"]) assert.equal(run(bad), 1, bad);
  const compose = readFileSync(new URL("./docker-compose.yml", import.meta.url), "utf8");
  assert.doesNotMatch(compose + src, /SUPABASE_ORIGIN/);
  assert.throws(() => readFileSync(new URL("./gateway/Caddyfile.supabase", import.meta.url)));
});

// Nothing behind Caddy speaks WebSocket: the header goes before the first thing that proxies.
test("Caddy passes no upgrade on", () => {
  const caddyfile = readFileSync(new URL("./caddy/Caddyfile", import.meta.url), "utf8");
  const drop = caddyfile.search(/^\s*request_header -Upgrade$/m);
  assert.ok(drop > 0 && drop < caddyfile.indexOf("import /etc/caddy/active/api-host.caddy"));
});
