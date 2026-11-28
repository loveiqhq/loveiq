import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// @ts-expect-error -- a plain .mjs script, no type declarations
import { assignShards, durationsFromLogs, specFiles } from "../../scripts/e2e-shard.mjs";

const SHARDS = {
  "Desktop Chrome": 3,
  "Desktop Firefox": 3,
  "Desktop Safari": 5,
  "Mobile Chrome": 3,
  "Mobile Safari": 5,
} as const;

const measured: Record<string, Record<string, number>> = JSON.parse(
  readFileSync("e2e/shard-durations.json", "utf8")
);

describe("e2e shards, balanced by time (scripts/e2e-shard.mjs)", () => {
  it("lists every spec CI runs, and not the visual-regression one it excludes", () => {
    const files: string[] = specFiles();
    expect(files.length).toBeGreaterThan(25);
    expect(files).not.toContain("visual-regression.spec.ts");
    expect(files).toContain("survey.spec.ts");
  });

  // A spec CI never ran would pass the E2E check unseen, so the list is Playwright's own default:
  // any folder depth, .spec or .test, ts or js.
  it("finds every file Playwright would, in subfolders and under .test names too", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-shard-"));
    mkdirSync(join(dir, "nested", "deeper"), { recursive: true });
    mkdirSync(join(dir, "fixtures"));
    for (const f of [
      "a.spec.ts",
      "b.test.ts",
      "c.spec.tsx",
      "d.spec.mjs",
      "visual-regression.spec.ts",
      "nested/e.spec.ts",
      "nested/deeper/f.test.js",
      "fixtures/helpers.ts",
      "notes.md",
    ])
      writeFileSync(join(dir, f), "");
    expect(specFiles(dir)).toEqual([
      "a.spec.ts",
      "b.test.ts",
      "c.spec.tsx",
      "d.spec.mjs",
      "nested/deeper/f.test.js",
      "nested/e.spec.ts",
    ]);
  });

  it("runs each file exactly once per project, the same split on every shard", () => {
    const files: string[] = specFiles();
    for (const [project, total] of Object.entries(SHARDS)) {
      const { shards } = assignShards(files, measured[project] ?? {}, total);
      const flat = shards.flat();
      expect(flat.sort()).toEqual([...files].sort());
      expect(shards.every((s: string[]) => s.length > 0)).toBe(true);
      expect(assignShards(files, measured[project] ?? {}, total).shards).toEqual(shards);
    }
  });

  it("keeps the shards within 15% of each other on the measured times", () => {
    for (const [project, total] of Object.entries(SHARDS)) {
      const { load } = assignShards(specFiles(), measured[project] ?? {}, total);
      expect(Math.max(...load) / Math.min(...load), project).toBeLessThan(1.15);
    }
  });

  it("gives a spec with no measurement yet the median weight, so it still runs", () => {
    const { shards, load } = assignShards(
      ["a.spec.ts", "b.spec.ts", "new.spec.ts"],
      { "a.spec.ts": 10, "b.spec.ts": 30 },
      2
    );
    expect(shards.flat().sort()).toEqual(["a.spec.ts", "b.spec.ts", "new.spec.ts"]);
    expect(load.reduce((x: number, y: number) => x + y, 0)).toBe(70);
  });

  it("reads each file's seconds from Playwright's list reporter in a CI log", () => {
    const log = [
      "2026-11-28T19:22:48Z   ✓   2 [Desktop Firefox] › e2e/a11y.spec.ts:149:7 › /survey — no critical violations (9.8s)",
      "2026-11-28T19:22:49Z   ✓   3 [Desktop Firefox] › e2e/a11y.spec.ts:150:7 › /glossary (200ms)",
      "2026-11-28T19:22:50Z   ✘   4 [Mobile Safari] › e2e/survey.spec.ts:12:3 › walks to the end (1.5m)",
      "2026-11-28T19:22:52Z   ✓   5 [Mobile Safari] › e2e/flows/pay.test.ts:3:3 › pays (4s)",
      "2026-11-28T19:22:51Z   Running 80 tests using 2 workers",
    ].join("\n");
    expect(durationsFromLogs(log)).toEqual({
      "Desktop Firefox": { "a11y.spec.ts": 10 },
      "Mobile Safari": { "survey.spec.ts": 90, "flows/pay.test.ts": 4 },
    });
  });
});
