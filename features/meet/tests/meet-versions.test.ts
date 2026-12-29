import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { afterTest, copyVersion, versionOf } from "@features/meet/server/versions";

/** Only tested versions (Eman, 24 Dec 2026): what a nightly full test does to the running code. */
describe("meet versions: after the nightly test", () => {
  const run = (ver: string, ...failed: string[]) =>
    JSON.stringify({
      suite: "full",
      ver,
      pass: !failed.length,
      result: failed.length ? `fail: full suite (${failed.join("; ")})` : "pass: full suite",
    });

  it("keeps a version that passes", () => {
    expect(afterTest([run("b", "it parked a topic"), run("b")], "b", "a")).toBe("keep");
  });

  it("tests a new version again before it blames it, then goes back when the same check fails", () => {
    const first = run("b", "it parked a topic", "it answered the weather");
    expect(afterTest([run("a"), first], "b", "a")).toBe("again");
    expect(afterTest([first, run("b", "it answered the weather")], "b", "a")).toBe("back");
    // another check each time is a flaky night, not a broken version
    expect(afterTest([first, run("b", "it stopped when talked over")], "b", "a")).toBe("");
  });

  it("goes back when a whole run fails twice before its checks", () => {
    const dead = JSON.stringify({ suite: "full", ver: "b", pass: false, result: "fail: no link" });
    expect(afterTest([dead, dead], "b", "a")).toBe("back");
  });

  it("leaves the good version alone, and one there is nothing to go back to", () => {
    const bad = [run("a", "it parked a topic"), run("a", "it parked a topic")];
    expect(afterTest(bad, "a", "a")).toBe("");
    expect(afterTest(bad, "a", "")).toBe("");
  });

  it("counts only this version's full runs, and skips a broken line", () => {
    const daily = JSON.stringify({ suite: "daily", ver: "b", pass: false, result: "fail: it (x)" });
    const lines = [run("a", "it parked a topic"), daily, '{"suite', run("b", "it parked a topic")];
    expect(afterTest(lines, "b", "a")).toBe("again");
  });

  it("copies the code and its version, and nothing else", () => {
    const [from, to] = ["from", "to"].map((n) => mkdtempSync(join(tmpdir(), n)));
    for (const [root, text] of [
      [from!, "good"],
      [to!, "new"],
    ] as const) {
      mkdirSync(join(root, "features/meet"), { recursive: true });
      mkdirSync(join(root, "scripts"));
      writeFileSync(join(root, "features/meet/agent.ts"), text);
      writeFileSync(join(root, "scripts/run.ts"), text);
      writeFileSync(join(root, "VERSION"), text + "\n");
      writeFileSync(join(root, "package.json"), text);
    }
    copyVersion(from!, to!);
    const read = (p: string) => readFileSync(join(to!, p), "utf8");
    expect([read("features/meet/agent.ts"), read("scripts/run.ts"), versionOf(to!)]).toEqual([
      "good",
      "good",
      "good",
    ]);
    expect(read("package.json")).toBe("new");
    expect(versionOf(join(to!, "nowhere"))).toBe("");
  });
});
