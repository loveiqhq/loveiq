import { describe, expect, it } from "vitest";
import { createSentenceSplitter } from "@features/meet/server/speech";

describe("meet speech: the voice starts on the first full sentence", () => {
  it("hands over each sentence as soon as it is complete", () => {
    const s = createSentenceSplitter();
    expect(s.push("Paris is the capital. It has")).toEqual(["Paris is the capital."]);
    expect(s.push(" about two million people.")).toEqual([]);
    expect(s.flush()).toBe("It has about two million people.");
  });

  it("never ends a sentence inside a price or an abbreviation", () => {
    const s = createSentenceSplitter();
    expect(s.push("We sold 29 reports at €1.99 each. Then ")).toEqual([
      "We sold 29 reports at €1.99 each.",
    ]);
    expect(s.push("try a short test, e.g. the start page. Done ")).toEqual([
      "Then try a short test, e.g. the start page.",
    ]);
  });

  it("treats a line break as the end of a sentence", () => {
    const s = createSentenceSplitter();
    expect(s.push("Line one\nLine two\n")).toEqual(["Line one", "Line two"]);
    expect(s.flush()).toBe("");
  });
});
