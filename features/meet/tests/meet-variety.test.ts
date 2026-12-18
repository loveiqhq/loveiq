import { describe, expect, it } from "vitest";
import {
  answerSystemPrompt,
  FILLERS,
  freshLine,
  THINK_FILLERS,
} from "@features/meet/server/prompts";

// Eman, 18 Dec: "it always says ready when you are ... it's repeating, give it more freedom".
describe("she doesn't repeat herself (18 Dec)", () => {
  it("has no stock line to copy in her instructions", () => {
    const p = answerSystemPrompt("2026-12-18");
    expect(p).not.toMatch(/ready when you are/i);
    expect(p).not.toMatch(/"per the dashboard"/i);
    expect(p).toMatch(/own words/i);
  });

  it("never picks the same filler twice in a row", () => {
    let last: string | null = null;
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const next = freshLine(FILLERS, last);
      expect(next).not.toBe(last);
      seen.add(next);
      last = next;
    }
    expect(seen.size).toBe(FILLERS.length);
  });

  it("has a real choice of things to say while she looks something up", () => {
    expect(new Set(FILLERS).size).toBeGreaterThanOrEqual(4);
    expect(new Set(THINK_FILLERS).size).toBeGreaterThanOrEqual(3);
  });

  it("still answers with the only line there is", () => {
    expect(freshLine(["Yes?"], "Yes?")).toBe("Yes?");
  });
});
