import { describe, expect, it } from "vitest";
import { judged } from "../../scripts/pr-gate/prove.mjs";
import { answer } from "../../scripts/pr-gate/try-it.mjs";
import { comment, joined, proven } from "../../scripts/pr-gate/verdict.mjs";

describe("pr-gate try_it", () => {
  const ask = (method: string, params = {}) =>
    answer({ id: 1, method, params }, ({ spec }: { spec: string }) => {
      if (!spec) throw new Error("no test");
      return [{ type: "text", text: `ran ${spec}` }];
    });

  it("speaks enough of the protocol for Claude to find and use its one tool", () => {
    expect(ask("initialize", { protocolVersion: "2025-06-18" }).result.protocolVersion).toBe(
      "2025-06-18"
    );
    expect(ask("tools/list").result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "try_it",
    ]);
    expect(ask("tools/call", { name: "try_it", arguments: { spec: "a" } }).result).toEqual({
      content: [{ type: "text", text: "ran a" }],
    });
    expect(answer({ method: "notifications/initialized" }, () => [])).toBeUndefined();
    expect(ask("resources/list").error.code).toBe(-32601);
  });

  it("tells Claude what went wrong instead of stopping", () => {
    expect(ask("tools/call", { arguments: {} }).result).toMatchObject({
      isError: true,
      content: [{ text: "no test" }],
    });
  });
});

describe("pr-gate proof", () => {
  const fails = (why: string) => ({ status: "unexpected", why });
  const passes = { status: "expected", why: "" };
  const gone = fails("Error: expect(locator).toBeVisible() failed\nLocator: summary");

  it("believes only what shows every time, by what the test expects", () => {
    // As Playwright writes it, in colour.
    const coloured = fails(
      "Error: \u001b[2mexpect(\u001b[22m\u001b[31mlocator\u001b[39m).toBeVisible() failed"
    );
    expect(judged([coloured, coloured], [passes])).toBe("new");
    expect(judged([gone, gone], [passes])).toBe("new");
    expect(judged([gone, passes], [passes])).toBeUndefined();
    expect(judged([], [])).toBeUndefined();
    expect(judged([fails("SyntaxError: Unexpected token")], [])).toBeUndefined();
    expect(judged([fails("Test timeout of 30000ms exceeded.")], [])).toBeUndefined();
  });

  it("calls a problem old only when the code before fails in the same way", () => {
    expect(judged([gone], [gone, gone])).toBe("old");
    expect(judged([gone], [gone, passes])).toBe("new");
    expect(
      judged([gone], [fails("Error: expect(locator).toBeVisible() failed\nLocator: button")])
    ).toBe("new");
  });

  it("takes the problems from the tester and only yes or no from the proof", () => {
    const finding = {
      severity: "bug",
      file: "a.tsx",
      line: 1,
      secret: false,
      proof: "p",
      project: "Mobile Safari",
      spec: "s",
    };
    const tester = {
      status: "ok",
      opened: ["a", "b"],
      findings: [
        { ...finding, claim: "one" },
        { ...finding, claim: "two" },
        { ...finding, claim: "three" },
        { ...finding, claim: "hidden", secret: true, severity: "blocker" },
      ],
    };
    const row = (words: unknown) => comment({ use: joined([proven(tester, words)]) }, "abc");
    const text = row(["new", "old", "", ""]);
    expect(text).toContain(
      "| Claude used the app | 2 to look at, 1 from before, 2 screens opened, 1 more could not be repeated |"
    );
    // What this pull request did stands on top, the worst first. What was there before is folded away.
    expect(text).toMatch(
      /1\. [^\n]*hidden[^]*2\. [^\n]*one[^]*<details>[^]*1\. [^\n]*two[^]*<\/details>/
    );
    expect(text).not.toContain("three");
    // The walks run the pull request's code, so nothing they call themselves puts them above Claude.
    const loud = { ...finding, severity: "blocker", claim: "loud", old: undefined };
    const both = comment(
      {
        small: joined([{ status: "ok", findings: [loud] }]),
        use: joined([proven(tester, ["new"])]),
      },
      "abc"
    );
    expect(both).toMatch(/1\. [^\n]*hidden[^]*2\. [^\n]*one[^]*3\. [^\n]*loud/);
    // Without an answer from the proof nothing is quietly dropped.
    expect(row(undefined)).toContain(
      "its findings could not be repeated, 1 to look at, 2 screens opened, 3 more"
    );
    expect(row({ findings: [] })).toContain("its findings could not be repeated");
  });
});
