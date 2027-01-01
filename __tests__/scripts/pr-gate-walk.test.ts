import { describe, expect, it } from "vitest";
import { comment, joined } from "../../scripts/pr-gate/verdict.mjs";
import { caused, noticed, reason, results } from "../../scripts/pr-gate/walk.mjs";

const test = (key: string, status: string) => ({ key, status });

describe("pr-gate walk", () => {
  it("reads every test of a nested Playwright report", () => {
    const note = { type: "gate covered | /", description: "the banner covers it" };
    const annotations = [{ type: "slow" }, note];
    const tests = [{ status: "unexpected", annotations, results: [{}] }];
    const spec = { title: "opens", file: "a.spec.ts", line: 7, tests };
    const report = {
      suites: [{ title: "a.spec.ts", suites: [{ title: "the sheet", specs: [spec] }] }],
    };
    const key = "a.spec.ts > the sheet > opens";
    const read = { key, file: "e2e/a.spec.ts", line: 7, status: "unexpected", notes: [note] };
    expect(results(report)).toMatchObject([read]);
  });

  it("reports only what the pull request causes", () => {
    const now = [
      test("broke", "unexpected"),
      test("was broken", "unexpected"),
      test("new, covered here", "unexpected"),
      test("new, broken everywhere", "unexpected"),
      test("fine", "expected"),
      test("passed the second time", "flaky"),
    ];
    const before = [test("broke", "expected"), test("was broken", "unexpected")];
    const plain = [
      test("new, covered here", "expected"),
      test("new, broken everywhere", "unexpected"),
    ];
    expect(caused(now, before, plain).map((t) => t.key)).toEqual(["broke", "new, covered here"]);
  });

  it("counts a test that passed the second time as fine before", () => {
    expect(caused([test("a", "unexpected")], [test("a", "flaky")], [])).toHaveLength(1);
  });

  it("reports what was seen once, and not if it was there before", () => {
    const saw = (key: string, ...types: string[]) => ({
      key,
      notes: types.map((type) => ({ type, description: type })),
    });
    const now = [
      saw("a", "covered", "flat"),
      saw("b", "flat"),
      saw("new", "covered", "cut"),
      saw("c", "zoom"),
    ];
    const before = [saw("a"), saw("b", "covered"), saw("c", "zoom")];
    const found = noticed(now, before, [saw("new", "cut")]);
    // Covered is old, whichever of the old tests saw it, but not on the new test's way.
    expect(found.map(({ key, note }) => [key, note.type])).toEqual([
      ["a", "flat"],
      ["new", "covered"],
    ]);
  });

  it("names what covered the button", () => {
    const message =
      "\u001b[31mTimeoutError\u001b[39m: click\nCall log:\n  - <div>Cookies</div> intercepts pointer events\n  - retrying";
    expect(reason(message)).toBe("- <div>Cookies</div> intercepts pointer events");
    expect(reason("Error: a\nb\nc\nd")).toBe("Error: a b c");
  });
});

describe("pr-gate verdict", () => {
  const finding = {
    severity: "bug",
    file: "a.tsx",
    line: 3,
    claim: "@someone <b>loses</b> it",
    proof: "`x` @you",
  };

  it("says when a check, or a part of it, could not run", () => {
    const fine = { status: "ok", findings: [] };
    const lanes = {
      read: joined([fine]),
      banner: joined([fine, undefined, fine]),
      small: joined([undefined]),
    };
    const text = comment(lanes, "0123456789abcdef");
    expect(text).toContain("| Claude read the code, twice | nothing found |");
    expect(text).toContain(
      "| Phone, cookie banner open | 1 of 3 parts could not run, nothing found |"
    );
    expect(text).toContain("| Phone, 320px wide | could not run, nothing found |");
    expect(text).toContain("| Laptop, 200% zoom | could not run, nothing found |");
    expect(text).toContain("It blocks nothing yet. Checked at `012345678`.");
  });

  it("writes a problem once, notifies nobody and lets no tag through", () => {
    const part = { status: "ok", findings: [finding], skipped: ["a.png"] };
    const text = comment({ small: joined([part]), flat: joined([part]) }, "abc");
    const where = "(Phone, 320px wide; Phone, held sideways)";
    expect(text).toContain(
      `1. **bug** \`a.tsx:3\` (at)someone b loses /b it ${where}\n   \`x @you\``
    );
    expect(text).not.toContain("2. **bug**");
    expect(text).toContain("Not read by Claude: `a.png`");
  });
});
