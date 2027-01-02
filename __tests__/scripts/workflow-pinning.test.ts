/**
 * Every GitHub Action is pinned to a commit, never to a tag.
 *
 * A tag is a movable pointer: whoever controls the action repository can make
 * `@v4` mean different code tomorrow, and that code runs with our repository
 * secrets. A commit SHA cannot move.
 *
 * Fifteen of the sixteen workflows already did this. `survey-db-sync.yml` did
 * not, and nothing would have said so — found by hand on 2026-09-19, which is
 * exactly the kind of check that should not depend on someone looking.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const DIR = resolve(process.cwd(), ".github/workflows");

describe("GitHub Actions are pinned to commits", () => {
  it("has no workflow trusting a movable tag", () => {
    const offenders: string[] = [];
    for (const name of readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))) {
      const lines = readFileSync(join(DIR, name), "utf8").split("\n");
      for (const [i, line] of lines.entries()) {
        // Commented-out examples are not executed, so they are not a risk —
        // but a `uses:` that runs must carry a 40-character SHA.
        if (/^\s*#/.test(line)) continue;
        const m = /^\s*(-\s*)?uses:\s*(\S+)/.exec(line);
        if (!m) continue;
        const ref = m[2];
        // A local action (./path) has no ref to pin.
        if (ref.startsWith("./")) continue;
        // Our own workflow as it is on main, which is protected: pr-gate.yml calls the reading job this
        // way, so that a pull request can't change the one job that gets access to Claude.
        if (/^loveiqhq\/loveiq\/\.github\/workflows\/[\w-]+\.yml@main$/.test(ref)) continue;
        if (!/@[0-9a-f]{40}$/.test(ref)) offenders.push(`${name}:${i + 1} ${ref}`);
      }
    }
    expect(offenders, `these run third-party code from a movable tag`).toEqual([]);
  });

  /**
   * The commit pin covers the action's own code, not a container it pulls.
   * TruffleHog's action runs `docker run <image>:<version>` with `version`
   * defaulting to `latest`, so a pinned SHA still scanned with whatever image
   * `latest` pointed at that day. Found by audit on 2026-10-04.
   */
  it("pins the image TruffleHog's action pulls to a digest", () => {
    const steps: string[] = [];
    for (const name of readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))) {
      const text = readFileSync(join(DIR, name), "utf8");
      // A `uses:` line plus the `with:` block that follows it, up to the next step.
      for (const m of text.matchAll(
        /^\s*(?:-\s*)?uses:\s*trufflesecurity\/trufflehog@[^\n]*\n(?:(?!\s*-\s)[^\n]*\n)*/gm
      )) {
        steps.push(`${name}\n${m[0]}`);
      }
    }
    expect(steps.length, "no TruffleHog step found, so this test checks nothing").toBeGreaterThan(
      0
    );
    for (const step of steps) {
      expect(step, "TruffleHog's `version` must name a digest, not a tag").toMatch(
        /^\s*version:\s*"?[\w.-]+@sha256:[0-9a-f]{64}"?\s*$/m
      );
    }
  });
});
