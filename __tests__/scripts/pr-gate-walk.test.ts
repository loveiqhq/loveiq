import { describe, expect, it } from "vitest";
import { comment, joined } from "../../scripts/pr-gate/verdict.mjs";
import { caused, noticed, reason, results } from "../../scripts/pr-gate/walk.mjs";

const test = (key: string, status: string) => ({ key, status });

describe("pr-gate walk", () => {
  it("reads every run of every test of a nested Playwright report", () => {
    const note = { type: "gate covered | /", description: "the banner covers it" };
    const annotations = [{ type: "slow" }, note];
    const tests = [
      { status: "unexpected", annotations, results: [{}] },
      { status: "expected", results: [{}] },
    ];
    const spec = { title: "opens", file: "a.spec.ts", line: 7, tests };
    const report = {
      suites: [{ title: "a.spec.ts", suites: [{ title: "the sheet", specs: [spec] }] }],
    };
    const key = "a.spec.ts > the sheet > opens";
    const read = { key, file: "e2e/a.spec.ts", line: 7, status: "unexpected", notes: [note] };
    expect(results(report)).toMatchObject([read, { key, status: "expected", notes: [] }]);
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

  it("says when a check, or a part of it, could not run, and never calls that fine", () => {
    const fine = { status: "ok", findings: [], ran: 80, stuck: 2 };
    const lanes = {
      read: joined([{ status: "ok", findings: [] }]),
      banner: joined([fine, undefined, fine]),
      small: joined([fine, fine, fine]),
      flat: joined([undefined]),
    };
    const text = comment(lanes, "0123456789abcdef");
    expect(text).toContain("| Claude read the code | nothing found |");
    const part =
      "1 of 3 parts could not run, 160 tests, 4 of them fail here with and without this change";
    expect(text).toContain(`| Phone, cookie banner open | ${part} |`);
    expect(text).toContain("| Phone, 320px wide | nothing found, 240 tests, 6 of them fail here");
    expect(text).toContain("| Phone, held sideways | could not run |");
    expect(text).toContain("| Laptop, 200% zoom | could not run |");
    expect(text).toContain("It blocks nothing yet. Checked at `012345678`.");
  });

  it("writes a problem once, notifies nobody and lets no tag, link or number through", () => {
    const claim = "@someone <b>loses</b> it, see #12 and https://example.com";
    const part = {
      status: "ok",
      findings: [{ ...finding, claim }],
      skipped: ["a.png"],
      cut: ["b.ts"],
    };
    const text = comment({ small: joined([part]), flat: joined([part]) }, "abc");
    const where = "(Phone, 320px wide; Phone, held sideways)";
    expect(text).toContain(
      `1. **bug** \`a.tsx:3\` (at)someone b loses /b it, see # 12 and https: //example.com ${where}\n   \`x @you\``
    );
    expect(text).not.toContain("2. **bug**");
    expect(text).toContain("Not read by Claude: `b.ts` (only in part)");
  });

  it("takes only numbers as counts: the walks run the pull request's code", () => {
    const odd = { status: "ok", findings: [], ran: "[x](https://example.com)", stuck: {} };
    expect(comment({ small: joined([odd]) }, "abc")).toContain(
      "| Phone, 320px wide | nothing found |"
    );
  });

  it("names what it left out, and stays within what GitHub takes", () => {
    const skipped = Array.from({ length: 30 }, (_, n) => `${n}.png`);
    expect(comment({ read: joined([{ status: "ok", findings: [], skipped }]) }, "abc")).toContain(
      "and 10 more"
    );
    const findings = Array.from({ length: 500 }, (_, n) => ({
      ...finding,
      claim: `${n} ${"x".repeat(200)}`,
    }));
    const long = comment({ read: joined([{ status: "ok", findings }]) }, "abc");
    expect(long.length).toBeLessThan(65_536);
    expect(long).toMatch(/And \d+ more, too many for one comment\./);
  });
});
