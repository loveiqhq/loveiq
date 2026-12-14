import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * PostgREST runs a request's transaction again for as long as it fails with SQLSTATE 40001
 * (serialization_failure). A function that raises it on purpose never answers, and the loop holds
 * one of PostgREST's pool connections: the coach studio's out-of-date save rolled back about 200
 * transactions a second on staging until the backend was ended by hand (13 Dec 2026). Refuse with
 * a PTxyz code instead, which PostgREST answers at once with HTTP xyz (PT409: 409). Read from each
 * function's latest definition: a migration that was applied is never edited.
 */
const DIR = path.join(process.cwd(), "supabase", "migrations");
const DEFINITION = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([\w."]+)\s*\(/gi;

describe("migrations' functions", () => {
  it("never raise 40001, which PostgREST retries without end", () => {
    const latest = new Map<string, { file: string; text: string }>();
    for (const file of readdirSync(DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      const sql = readFileSync(path.join(DIR, file), "utf8").replace(/--[^\n]*/g, "");
      const starts = [...sql.matchAll(DEFINITION)];
      starts.forEach((m, i) => {
        const name = m[1]!
          .replace(/"/g, "")
          .replace(/^public\./i, "")
          .toLowerCase();
        latest.set(name, { file, text: sql.slice(m.index, starts[i + 1]?.index ?? sql.length) });
      });
    }
    // The reader found the functions: an empty map would pass anything.
    expect(latest.size).toBeGreaterThan(100);
    const retried = [...latest]
      .filter(([, d]) => /'40001'|serialization_failure/i.test(d.text))
      .map(([name, d]) => `${name} (${d.file})`);
    expect(retried).toEqual([]);
  });
});
