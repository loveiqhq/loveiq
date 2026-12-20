/**
 * AP's pages run in the browser, so nothing they import may reach the server's code. Round 4 (13
 * Dec 2026): the Survey page read the sheets' days from server/ap/posthog.ts and so took in the
 * logger (pino) and crypto, whose polyfill runs `Function(…)` as it loads: every engine's CSP
 * blocked it, and Firefox logged the error on each load. The days now live in sheet-days.ts.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { expect, it } from "vitest";

const ROOT = process.cwd();
const ALIASES: Array<[string, string]> = [
  ["@features/", "features/"],
  ["@shared/", "shared/"],
  ["@data/", "data/"],
  ["@/", ""],
];

function file(from: string, spec: string): string | null {
  const alias = ALIASES.find(([a]) => spec.startsWith(a));
  if (!spec.startsWith(".") && !alias) return null;
  const base = alias
    ? join(ROOT, alias[1] + spec.slice(alias[0].length))
    : resolve(dirname(from), spec);
  for (const ext of ["", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx"]) {
    if (existsSync(base + ext) && statSync(base + ext).isFile()) return base + ext;
  }
  return null;
}

/** Every package a file imports at run time, and the chain of files that brought it in. */
function packagesFrom(entries: string[]): Map<string, string> {
  const from = new Map<string, string | null>(entries.map((e) => [e, null]));
  const found = new Map<string, string>();
  const queue = [...entries];
  const chain = (f: string | null): string[] =>
    f ? [...chain(from.get(f) ?? null), relative(ROOT, f)] : [];
  for (let f = queue.shift(); f; f = queue.shift()) {
    const src = readFileSync(f, "utf8");
    // A type-only import leaves nothing in the bundle.
    const specs = src.matchAll(
      /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^;]*?\s+from\s+)?["']([^"']+)["']/g
    );
    for (const [, typeOnly, spec] of specs) {
      if (typeOnly) continue;
      const next = file(f, spec!);
      if (!next) {
        if (!found.has(spec!)) found.set(spec!, chain(f).join(" → "));
      } else if (!from.has(next)) {
        from.set(next, f);
        queue.push(next);
      }
    }
  }
  return found;
}

it("keeps AP's pages free of the server's code: no logger, no crypto, no database client", () => {
  const dir = join(ROOT, "features/admin/ui/ap");
  const pages = readdirSync(dir)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join(dir, f));
  const packages = packagesFrom(pages);
  const server = [...packages].filter(([p]) =>
    /^(pino|crypto|node:|@supabase\/supabase-js$)/.test(p)
  );
  expect(server).toEqual([]);
  // The walk does reach the packages the pages use.
  expect(packages.has("react")).toBe(true);
  expect(packages.has("posthog-js")).toBe(true);
});
