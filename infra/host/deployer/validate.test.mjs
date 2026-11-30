// Tests the REAL bash validators (deployer/validate.sh, common/common.sh) by running them.
// Run: cd infra/host && node --test   (needs bash and jq, both on CI's Ubuntu runners)
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const VALIDATE = join(here, "validate.sh");
const COMMON = join(here, "..", "common", "common.sh");

function bash(script, input) {
  return spawnSync("bash", ["-c", script], { encoding: "utf8", input });
}
const message = (text) => bash(`source "${VALIDATE}"; validate_message "$(cat)"`, text);

const COMMIT = "a".repeat(40);
const DIGEST = `sha256:${"b".repeat(64)}`;
const ok = { action: "deploy", commit: COMMIT, imageDigest: DIGEST };
const accepts = (obj) => {
  const r = message(typeof obj === "string" ? obj : JSON.stringify(obj));
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const rejects = (obj, reason) => {
  const r = message(typeof obj === "string" ? obj : JSON.stringify(obj));
  assert.equal(r.status, 1, `should be refused: ${JSON.stringify(obj)}`);
  if (reason) assert.match(r.stderr, reason);
  assert.equal(r.stdout, "");
};

test("a well-formed deploy and rollback message passes", () => {
  assert.equal(accepts(ok), `deploy ${COMMIT} ${DIGEST}`);
  assert.equal(accepts({ ...ok, action: "rollback" }), `rollback ${COMMIT} ${DIGEST}`);
});

test("base64 JSON is accepted too", () => {
  assert.equal(
    accepts(Buffer.from(JSON.stringify(ok)).toString("base64")),
    `deploy ${COMMIT} ${DIGEST}`
  );
});

test("commit must be exactly 40 lower-case hex", () => {
  for (const commit of [
    "a".repeat(39),
    "a".repeat(41),
    "A".repeat(40),
    "g".repeat(40),
    "",
    `${COMMIT}\n`,
    `\n${COMMIT}`,
    5,
  ]) {
    rejects({ ...ok, commit });
  }
});

test("imageDigest must be sha256: plus 64 lower-case hex", () => {
  for (const imageDigest of [
    "b".repeat(64),
    `sha256:${"b".repeat(63)}`,
    `sha256:${"b".repeat(65)}`,
    `sha256:${"B".repeat(64)}`,
    `sha512:${"b".repeat(64)}`,
    `${DIGEST}\n`,
    `evil.azurecr.io/x@${DIGEST}`,
  ]) {
    rejects({ ...ok, imageDigest });
  }
});

test("action must be deploy or rollback", () => {
  for (const action of ["Deploy", "deploy ", "rm", "", "deploy\nrollback", null])
    rejects({ ...ok, action });
});

test("exact shape: no extra keys, none missing, nothing but an object", () => {
  rejects({ ...ok, image: "x" });
  rejects({ action: "deploy", commit: COMMIT });
  rejects([ok]);
  rejects('"deploy"');
  rejects("not json at all %%%");
  rejects("");
});

test("an oversize message is refused", () => {
  rejects({ ...ok, pad: "x".repeat(5000) });
});

test("queue_field reads and unescapes Queue Storage XML", () => {
  const xml =
    '<?xml version="1.0"?><QueueMessagesList><QueueMessage><MessageId>1111</MessageId><PopReceipt>a/b+c==</PopReceipt><MessageText>{&quot;a&quot;:&quot;x&amp;y&quot;}</MessageText></QueueMessage></QueueMessagesList>';
  const r = bash(
    `source "${VALIDATE}"; x=$(cat); queue_field "$x" MessageText; queue_field "$x" PopReceipt`,
    xml
  );
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '{"a":"x&y"}\na/b+c==\n');
  const empty = bash(
    `source "${VALIDATE}"; queue_field "$(cat)" MessageId`,
    "<QueueMessagesList />"
  );
  assert.equal(empty.stdout.trim(), "");
});

test("redact_tail keeps only [deploy] lines and drops credential words", () => {
  const log = [
    "container noise Authorization: Bearer abc",
    "[deploy] starting web_blue",
    "[deploy] token refresh failed",
    "[deploy] done: web_blue serves image",
  ].join("\n");
  const r = bash(`source "${VALIDATE}"; redact_tail`, log);
  assert.equal(r.stdout, "[deploy] starting web_blue\n[deploy] done: web_blue serves image\n");
});

// --- host.env ---------------------------------------------------------------------------------
const GOOD_ENV = `# comment
STAGE=staging
ACR_NAME=acrloveiq
KEY_VAULT_NAME=kv-loveiq-staging
OPS_STORAGE_ACCOUNT=stloveiqops
DEPLOY_QUEUE=deploy-staging
RESULTS_QUEUE=deploy-staging-results
HOST_CLIENT_ID=11111111-2222-3333-4444-555555555555
FRONT_DOOR_ID=AAAAAAAA-2222-3333-4444-555555555555
AZURE_SUBSCRIPTION_ID=66666666-2222-3333-4444-555555555555
DNS_RESOURCE_GROUP=rg-loveiq-shared
ORIGIN_HOSTNAME=origin-staging.azure.loveiq.org
ALLOWED_HOSTS=staging.loveiq.org,www.staging.loveiq.org
`;
function loadEnv(text) {
  const dir = mkdtempSync(join(tmpdir(), "hostenv-"));
  const file = join(dir, "host.env");
  writeFileSync(file, text);
  return bash(
    `source "${COMMON}"; load_host_env "${file}" && echo "$FRONT_DOOR_ID $GOOGLE_WIF_RESOURCE $STAGE"`
  );
}

test("host.env: a good file loads, the Front Door ID is lower-cased, the Google resource defaults", () => {
  const r = loadEnv(GOOD_ENV);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout.trim(),
    "aaaaaaaa-2222-3333-4444-555555555555 api://loveiq-google-wif staging"
  );
});

test("host.env: bad values and code are refused, never executed", () => {
  const marker = join(mkdtempSync(join(tmpdir(), "pwn-")), "pwned");
  for (const bad of [
    `${GOOD_ENV}X=$(touch ${marker})\n`,
    `${GOOD_ENV}STAGE=prod;touch ${marker}\n`,
    GOOD_ENV.replace("STAGE=staging", "STAGE=production"),
    GOOD_ENV.replace("deploy-staging\n", "deploy-prod\n"),
    GOOD_ENV.replace("RESULTS_QUEUE=deploy-staging-results", "RESULTS_QUEUE=deploy-prod-results"),
    GOOD_ENV.replace("FRONT_DOOR_ID=AAAAAAAA-2222-3333-4444-555555555555", "FRONT_DOOR_ID=nope"),
    GOOD_ENV.replace("ACR_NAME=acrloveiq", "ACR_NAME=Evil.Registry"),
    GOOD_ENV.replace("ALLOWED_HOSTS=staging.loveiq.org,www.staging.loveiq.org", "ALLOWED_HOSTS="),
    GOOD_ENV.replace("staging.loveiq.org,www", "staging.loveiq.org,-bad..host,www"),
    GOOD_ENV.replace("ORIGIN_HOSTNAME=origin-staging.azure.loveiq.org\n", ""),
  ]) {
    assert.notEqual(loadEnv(bad).status, 0, bad);
  }
  assert.equal(bash(`test -e "${marker}"`).status, 1, "host.env content must never run");
});

// --- origin secret and Caddy header handling ---------------------------------------------------
test("the origin secret must be 32+ plain characters", () => {
  const check = (v) =>
    bash(`source "${COMMON}"; validate_origin_secret "$1"`.replace('"$1"', `'${v}'`)).status;
  assert.equal(check("a".repeat(32)), 0);
  assert.equal(check("Ab1._~-".repeat(5)), 0);
  for (const bad of [
    "",
    "a".repeat(31),
    `${"a".repeat(32)} x`,
    `${"a".repeat(32)}$`,
    `${"a".repeat(32)}"`,
    `${"a".repeat(32)}\``,
  ]) {
    assert.notEqual(check(bad), 0, bad);
  }
});

test("Caddyfile: Front Door ID and secret are both required, the secret is stripped before Next, nothing logs it", () => {
  const caddy = readFileSync(join(here, "..", "caddy", "Caddyfile"), "utf8");
  const block = caddy.match(/@verified \{\n([\s\S]*?)\n\t\}/)?.[1] ?? "";
  assert.match(block, /header X-Azure-FDID "\{\$AFD_FDID\}"/);
  assert.match(block, /\{http\.request\.header\.X-Origin-Verify\} == "\{\$ORIGIN_VERIFY\}"/);
  // The gate wraps everything; anything that does not pass it falls through to the 403.
  assert.match(caddy, /handle @verified \{[\s\S]*respond "Forbidden" 403\s*\}\s*\}\s*$/);
  // Stripped before any proxying.
  const strip = caddy.indexOf("request_header -X-Origin-Verify");
  assert.ok(
    strip > 0 && strip < caddy.indexOf("reverse_proxy"),
    "strip comes before reverse_proxy"
  );
  // All headers are removed from every log.
  assert.match(caddy, /request>headers delete/);
  // Real client address only from the trusted header, never from XFF.
  assert.match(caddy, /request_header X-Real-IP \{re\.sockip\.1\}/);
  assert.doesNotMatch(caddy.replace(/#.*$/gm, ""), /X-Forwarded-For|X-Azure-ClientIP/);
});

test("compose refuses an empty origin secret and the app never receives it", () => {
  const compose = readFileSync(join(here, "..", "docker-compose.yml"), "utf8");
  assert.match(compose, /ORIGIN_VERIFY: \$\{ORIGIN_VERIFY:\?/);
  const deploy = readFileSync(join(here, "..", "deploy.sh"), "utf8");
  assert.match(deploy, /select\(\.key != "ORIGIN_VERIFY_SECRET"\)/);
});
