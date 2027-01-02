import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  copyOf,
  fitDiff,
  gitIn,
  judge,
  partOf,
  READERS,
  redact,
  review,
  shown,
  strangers,
  unanswered,
} from "../../scripts/pr-gate/review.mjs";

describe("pr-gate review", () => {
  it("cuts only the files that don't fit, and keeps every file's name", () => {
    const small = "diff --git a/small b/small\n" + "+a\n".repeat(50);
    const big = "diff --git a/big b/big\n" + "+b\n".repeat(5000);
    const { diff: fitted, cut } = fitDiff(small + big, 2000);
    expect(cut).toEqual(["big"]);
    expect(fitted.length).toBeLessThanOrEqual(2000);
    expect(fitted).toContain(small);
    expect(fitted).toContain("diff --git a/big b/big");
    expect(fitted).toContain("[cut]");
  });

  it("leaves a diff that fits as it is", () => {
    const diff = "diff --git a/x b/x\n+one\n";
    expect(fitDiff(diff, 2000)).toEqual({ diff, cut: [] });
  });

  it("gives every part of the checklist to exactly one reader", () => {
    const checklist = readFileSync("scripts/pr-gate/checklist.md", "utf8");
    const titles = [...checklist.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    const shared = ["How to use", "Needs a run, not a read"];
    const parts = READERS.flatMap((reader) => reader.parts);
    expect([...parts, ...shared].sort()).toEqual(titles.sort());
    const own = partOf(checklist, READERS[0].parts);
    expect(own).toContain("### T1.");
    expect(own).not.toContain("### S1.");
    const all = unanswered(own, []);
    expect(all).toContain("T1");
    expect(
      unanswered(
        own,
        all.slice(1).map((id) => ({ id }))
      )
    ).toEqual(["T1"]);
  });

  it("drops a finding only on one clear no", () => {
    const findings = ["a", "b", "c", "d"].map((claim) => ({ claim }));
    const verdicts = [
      { n: 0, stands: true, why: "right" },
      { n: 1, stands: false, why: "guarded elsewhere" },
      { n: 3, stands: false, why: "no" },
      { n: 3, stands: true, why: "yes" },
    ];
    const { kept, dropped } = judge(findings, verdicts);
    expect(kept.map((f) => f.claim)).toEqual(["a", "c", "d"]);
    expect(dropped).toEqual([{ claim: "b", why_dropped: "guarded elsewhere" }]);
  });

  it("stops a package that isn't the one of that name on npm", () => {
    const lock = (name: string, resolved: string) =>
      JSON.stringify({
        packages: { "": {}, [`node_modules/${name}`]: { version: "4.0.0", resolved } },
      });
    const own = "https://registry.npmjs.org/zod/-/zod-4.0.0.tgz";
    expect(strangers("package-lock.json", "", lock("zod", own))).toEqual([]);
    const without = lock("zod", own).replace(/,"resolved":"[^"]+"/, "");
    expect(strangers("package-lock.json", lock("zod", own), without)).toHaveLength(1);
    const trick = "4.0.0/../../../other/-/other-1.0.0";
    const other = `https://registry.npmjs.org/zod/-/zod-${trick}.tgz`;
    const disguised = lock("zod", other).replace('"4.0.0"', JSON.stringify(trick));
    expect(strangers("package-lock.json", "", disguised)).toHaveLength(1);
    const bundled = lock("zod", "https://example.com/zod.tgz").replace(
      '"version"',
      '"inBundle":true,"version"'
    );
    expect(strangers("package-lock.json", "", bundled)).toHaveLength(1);
    const alone = without.replace('"version"', '"inBundle":true,"version"');
    expect(strangers("package-lock.json", "", alone)).toHaveLength(1);
    const inside = alone.replace("node_modules/zod", "node_modules/a/node_modules/zod");
    expect(strangers("package-lock.json", "", inside)).toEqual([]);
    for (const trick of [
      inside.replace('"inBundle"', '"name":"other","inBundle"'),
      inside.replace("a/node_modules/zod", "a/node_modules/../../scripts/zod"),
    ]) {
      expect(strangers("package-lock.json", "", trick)).toHaveLength(1);
    }
    for (const other of [
      "https://registry.npmjs.org.example.com/zod/-/zod-4.0.0.tgz",
      "https://registry.npmjs.org/z0d/-/z0d-4.0.0.tgz",
      "git+ssh://git@github.com/a/zod.git",
    ]) {
      expect(strangers("package-lock.json", "", lock("zod", other))).toHaveLength(1);
      expect(strangers("package-lock.json", lock("zod", other), lock("zod", other))).toEqual([]);
    }
    for (const unreadable of ["", "{", '{"lockfileVersion":1,"dependencies":{}}']) {
      expect(strangers("package-lock.json", lock("zod", own), unreadable)).toHaveLength(1);
    }
  });

  it("gives Claude a copy without what would configure it, and without links", () => {
    // As inside the pre-push hook, where git names the repository that is being pushed.
    vi.stubEnv("GIT_DIR", "/nowhere");
    const repo = mkdtempSync(join(tmpdir(), "pr-gate-test-"));
    const git = gitIn(repo);
    git("init", "--quiet");
    for (const name of [
      "a.ts",
      "CLAUDE.md",
      "x/claude.md",
      "x/.claude/settings.json",
      ".mcp.json",
    ]) {
      mkdirSync(dirname(join(repo, name)), { recursive: true });
      writeFileSync(join(repo, name), "{}");
    }
    symlinkSync("/etc/hosts", join(repo, "out"));
    git("add", "--all");
    const who = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    git(...who, "commit", "--quiet", "--message", "all");
    const copy = copyOf(repo, git("rev-parse", "HEAD").trim());
    const files = readdirSync(copy, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name !== ".git")
      .map((entry) => relative(copy, join(entry.parentPath, entry.name)));
    expect(files.sort()).toEqual([
      "a.ts",
      "configuration/CLAUDE_md.txt",
      "configuration/_mcp_json.txt",
      "configuration/x/_claude/settings_json.txt",
      "configuration/x/claude_md.txt",
      "out",
    ]);
    expect(readFileSync(join(copy, "out"), "utf8")).toBe("/etc/hosts");
    vi.unstubAllEnvs();
  });

  it("keeps what the readers found when the second opinion fails", () => {
    const repo = mkdtempSync(join(tmpdir(), "pr-gate-test-"));
    const git = gitIn(repo);
    git("init", "--quiet");
    const commits = ["one", "two"].map((text) => {
      writeFileSync(join(repo, "a.ts"), text);
      git("add", "--all");
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "commit",
        "--quiet",
        "--message",
        text
      );
      return git("rev-parse", "HEAD").trim();
    });
    // A stand-in for Claude: as a reader it answers every item and finds one thing, as the judge it fails.
    const bin = mkdtempSync(join(tmpdir(), "pr-gate-bin-"));
    const claude = `#!/usr/bin/env node
      const ids = [...require("fs").readFileSync(0, "utf8").matchAll(/^### (\\w+)\\./gm)].map((match) => match[1]);
      const finding = { id: ids[0], file: "a.ts", line: 1, severity: "bug", secret: false, claim: ids[0], proof: "p" };
      const items = ids.map((id) => ({ id, matches: id === ids[0], looked_at: "" }));
      const failed = { is_error: true, subtype: "error_max_budget_usd" };
      const read = { total_cost_usd: 1, structured_output: { items, findings: [finding] } };
      console.log(JSON.stringify(process.argv.join().includes("verdicts") ? failed : read));`;
    writeFileSync(join(bin, "claude"), claude, { mode: 0o755 });
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    const result = review({ repo, base: commits[0], head: commits[1] });
    vi.unstubAllEnvs();
    // Three readers: the one for screens stays away from a change without any.
    expect(result).toMatchObject({ status: "partial", cost: 3, checked: ["T1", "L1", "C1"] });
    expect(result.findings.map((f: { claim: string }) => f.claim)).toEqual(["T1", "L1", "C1"]);
    expect(result.why).toContain("second opinion: no answer: error_max_budget_usd");
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
  });

  it("does not describe a security problem in public", () => {
    const words = { claim: "how to", proof: "steps", why_dropped: "reasons" };
    const finding = { secret: true, file: "a.ts", line: 3, ...words };
    expect(JSON.stringify(shown(finding))).not.toMatch(/how to|steps|reasons/);
    expect(shown({ ...finding, secret: false }).claim).toBe("how to");
  });

  it("takes keys out of anything that will be public", () => {
    const made = (...parts: string[]) => parts.join("");
    const keys = [
      made("sk-ant-", "api03-AbC_9dEfGhIjKl"),
      made("ghs", "_12ab"),
      made("rk_live", "_x9"),
      made("whsec", "_q1"),
      made("AKIA", "ABCDEFGHIJKLMNOP"),
      made("eyJhbGci", ".eyJzdWIi", ".c2ln"),
    ];
    for (const key of keys) expect(redact(`a ${key} b`, {})).toBe("a [removed] b");
    expect(redact("the plain-value-123 is out", { MY_TOKEN: "plain-value-123" })).toBe(
      "the [removed] is out"
    );
    expect(redact("nothing secret here", {})).toBe("nothing secret here");
  });
});
