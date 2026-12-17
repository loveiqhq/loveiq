import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const vector = readFileSync(new URL("./vector.yaml", import.meta.url), "utf8");
const compose = readFileSync(new URL("../docker-compose.yml", import.meta.url), "utf8");
const service = compose.slice(compose.indexOf("\n  vector:"));

// Vector 0.62 sends ${VAR} literally unless interpolation is enabled (the token went out as
// "${AXIOM_TOKEN}" and every event was refused, 1 Dec 2026).
test("a config that uses ${VAR} runs with interpolation enabled", () => {
  assert.match(vector, /\$\{[A-Z_]+\}/);
  assert.match(service, /VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION: "true"/);
});

// Logs live in CloudWatch since 4 Dec 2026 (Eman): this stage's own group, nothing to Axiom.
test("ships to this stage's CloudWatch group only", () => {
  assert.match(vector, /type: aws_cloudwatch_logs/);
  assert.match(vector, /group_name: \/loveiq\/\$\{STAGE\}\/app/);
  assert.doesNotMatch(vector, /axiom/i);
  assert.doesNotMatch(service, /AXIOM/);
  // The sink's self-check calls DescribeLogGroups, an account-wide read the host role doesn't get:
  // it fails at every start while events flow. Off; arriving events are the check.
  assert.match(vector, /healthcheck:\n\s+enabled: false/);
});

// CloudWatch bills bytes, and ~70% of every event was not the line (15 Dec 2026): ~1.2 KB of Docker
// labels, the container id and start time, and the line twice (raw .message and parsed .log).
test("an event carries its line once and no Docker metadata", () => {
  for (const field of ["label", "container_id", "container_created_at", "source_type"]) {
    assert.match(vector, new RegExp(`del\\(\\.${field}\\)`));
  }
  assert.match(vector, /if is_object\(\.log\) \{ del\(\.message\) \}/);
});
