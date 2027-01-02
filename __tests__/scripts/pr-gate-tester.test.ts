import { describe, expect, it } from "vitest";
import { judged } from "../../scripts/pr-gate/prove.mjs";
import { answer } from "../../scripts/pr-gate/try-it.mjs";
import { comment, joined } from "../../scripts/pr-gate/verdict.mjs";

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

  it("says how much of the app it opened", () => {
    const lanes = { use: joined([{ status: "ok", findings: [], opened: 7 }]) };
    expect(comment(lanes, "abc")).toContain(
      "| Claude used the app | nothing found, 7 screens opened |"
    );
  });
});
