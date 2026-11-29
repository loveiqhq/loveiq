import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateCrontab } from "./gen-crontab.mjs";

test("one curl line per cron, timeout from maxDuration plus slack", () => {
  const out = generateCrontab({
    crons: [
      { path: "/api/cron/a", schedule: "8 * * * *" },
      { path: "/api/cron/b", schedule: "13,43 */2 * * 1-5" },
    ],
    functions: { "app/api/cron/a/route.ts": { maxDuration: 50 } },
  });
  const lines = out.split("\n").filter((l) => l && !l.startsWith("#"));
  assert.equal(lines.length, 2);
  assert.equal(
    lines[0],
    '8 * * * * curl -fsS -o /dev/null -m 80 -H "Authorization: Bearer $CRON_SECRET" http://jobs:3000/api/cron/a'
  );
  assert.match(lines[1], /^13,43 \*\/2 \* \* 1-5 curl .* -m 330 .*\/api\/cron\/b$/);
});

test("rejects anything that could inject into the shell line", () => {
  assert.throws(() =>
    generateCrontab({ crons: [{ path: "/api/cron/a;rm -rf /", schedule: "* * * * *" }] })
  );
  assert.throws(() => generateCrontab({ crons: [{ path: "/api/other", schedule: "* * * * *" }] }));
  assert.throws(() => generateCrontab({ crons: [{ path: "/api/cron/a", schedule: "* * * *" }] }));
  assert.throws(() => generateCrontab({ crons: [{ path: "/api/cron/a", schedule: "@daily" }] }));
});

test("the real vercel.json converts and every cron appears", () => {
  const cfg = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
  const lines = generateCrontab(cfg)
    .split("\n")
    .filter((l) => l && !l.startsWith("#"));
  assert.equal(lines.length, cfg.crons.length);
});
