import { describe, expect, it } from "vitest";
import { fitDiff, judge, redact, shown, strangers } from "../../scripts/pr-gate/review.mjs";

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
