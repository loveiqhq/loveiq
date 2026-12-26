/**
 * Only tested versions (Eman, 24 Dec 2026): the code that last passed the nightly full test is kept
 * beside the running one, and a newer version that fails the same check twice goes back to it.
 */
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The commit a copy of the code came from, "" when there is none. */
export const versionOf = (root: string): string => {
  const file = join(root, "VERSION");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
};

/** Files the other version added stay: nothing calls them, and a copy cut short never leaves a hole. */
export function copyVersion(from: string, to: string) {
  mkdirSync(to, { recursive: true });
  for (const part of ["features", "scripts", "VERSION"])
    cpSync(join(from, part), join(to, part), { recursive: true });
}

/**
 * What the last full run (the last line of selftest-history.jsonl) means for the code that ran it. One
 * failed run proves little: on most nights a single check fails, and passes the next time.
 * ponytail: a change in Meet itself fails every version, so it can send a new one back for nothing.
 */
export function afterTest(
  lines: string[],
  ver: string,
  good: string
): "keep" | "again" | "back" | "" {
  const runs = lines.flatMap((l) => {
    try {
      const r = JSON.parse(l) as { suite: string; ver?: string; pass: boolean; result: string };
      return r.suite === "full" && r.ver === ver ? [r] : [];
    } catch {
      return [];
    }
  });
  if (runs.at(-1)?.pass) return "keep";
  if (!good || good === ver) return "";
  const [before, last] = [runs.at(-2), runs.at(-1)].map(
    (r) => r && (/\((.+)\)$/.exec(r.result)?.[1]?.split("; ") ?? [r.result])
  );
  if (!before) return "again";
  return before.some((c) => last!.includes(c)) ? "back" : "";
}
