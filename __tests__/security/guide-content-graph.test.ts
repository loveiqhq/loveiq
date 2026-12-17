// The body confidence guide's paid copy reaches the browser only as the page sent to a reader who
// may read it. premium-content-bundle.test.ts checks what a "use client" file imports itself;
// this one follows the imports on, through every module a client file pulls in. Mira's coaches
// module, for one, is no client file, but client components import it, so a chain such as
// HomeSearch → content/coaches → content/guide → the guide's content would put the whole guide in
// the public bundle without either file breaking the first test.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const SOURCE_DIRS = ["app", "features", "shared", "data"];

/** The guide's paid copy, and Mira's server-side view of its practices made from it. */
const PAID = [/^features\/guides\/content\//, /^features\/mira\/content\/guide\.ts$/];

const rel = (abs: string) => relative(ROOT, abs).replaceAll("\\", "/");

function listCode(dir: string): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules" || e.name.startsWith(".")) return [];
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return listCode(path);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(e.name) && !/\.d\.ts$/.test(e.name) ? [path] : [];
  });
}

const directive = (src: string, name: string) =>
  new RegExp(String.raw`^\s*["']${name}["'];?\s*$`, "m").test(
    src.split("\n").slice(0, 10).join("\n")
  );

/** Comments out, so a sentence about an import isn't read as one. */
const code = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");

/** Every module a file loads when it runs: static imports and re-exports (not `import type`), side-effect imports, import(). */
export function runtimeImports(src: string): string[] {
  const text = code(src);
  const specs: string[] = [];
  const stat =
    /(?:^|[;\s])(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"'\n]+)["']/g;
  for (const m of text.matchAll(stat)) if (!m[1]) specs.push(m[2]!);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"'\n]+)["']\s*\)/g)) specs.push(m[1]!);
  return specs;
}

function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@features/")) base = `features/${spec.slice("@features/".length)}`;
  else if (spec.startsWith("@shared/")) base = `shared/${spec.slice("@shared/".length)}`;
  else if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = rel(join(ROOT, dirname(from), spec));
  else return null; // a package
  for (const ext of [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    "/index.ts",
    "/index.tsx",
    "/index.js",
  ]) {
    const abs = join(ROOT, base + ext);
    if (existsSync(abs) && statSync(abs).isFile()) return rel(abs);
  }
  return null;
}

/** From each client file, every module it brings into the browser, with the chain that got there. */
function browserReach(): Map<string, string[]> {
  const files = SOURCE_DIRS.flatMap(listCode);
  const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
  const chainTo = new Map<string, string[]>();
  const queue: string[] = [];
  for (const f of files) {
    if (directive(read(f), "use client")) {
      chainTo.set(f, [f]);
      queue.push(f);
    }
  }
  while (queue.length) {
    const f = queue.shift()!;
    if (!/\.(ts|tsx|js|jsx|mjs)$/.test(f)) continue;
    const src = read(f);
    // A server action reaches the browser as a reference, never its code or its imports.
    if (chainTo.get(f)!.length > 1 && directive(src, "use server")) continue;
    for (const spec of runtimeImports(src)) {
      const to = resolve(f, spec);
      if (!to || chainTo.has(to)) continue;
      chainTo.set(to, [...chainTo.get(f)!, to]);
      queue.push(to);
    }
  }
  return chainTo;
}

describe("the guide's paid copy and the browser", () => {
  const reach = browserReach();

  it("reads imports as the bundler does", () => {
    expect(
      runtimeImports(`import type { A } from "a";
import { b,
  type C } from "b";
export * from "c";
export type { D } from "d";
import "e";
// import { f } from "f";
const g = await import("g");`)
    ).toEqual(["b", "c", "e", "g"]);
  });

  it("follows client files into what they import (the walk isn't empty)", () => {
    // Mira's coaches module is no client file: only following a client file's imports finds it.
    const chain = reach.get("features/mira/content/coaches.ts");
    expect(chain?.length).toBeGreaterThan(1);
    expect(chain?.[0]).toMatch(/^features\/mira\/ui\//);
  });

  it("brings none of the guide's paid copy into the browser, at any depth", () => {
    const leaks = [...reach.entries()]
      .filter(([f]) => PAID.some((p) => p.test(f)))
      .map(([, chain]) => chain.join(" → "));
    expect(leaks).toEqual([]);
  });
});
