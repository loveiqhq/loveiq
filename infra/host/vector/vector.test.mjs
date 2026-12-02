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

test("ships to the EU edge ingest path, not the legacy one", () => {
  assert.match(vector, /^\s+region: eu-central-1\.aws\.edge\.axiom\.co$/m);
  assert.doesNotMatch(vector, /^\s+url: /m);
});
