import { describe, expect, it } from "vitest";
import { createSentenceSplitter, playUntil } from "@features/meet/server/speech";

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

it("never finishes a sentence he was stopped in, though more of it still comes in (review, 25 Dec)", async () => {
  let stopped = false;
  let more = () => {};
  let closed = false;
  async function* voice() {
    try {
      yield "Our runway";
      await new Promise<void>((r) => (more = r));
      yield " is down to";
      yield " four months.";
    } finally {
      closed = true;
    }
  }
  const heard: string[] = [];
  const saying = playUntil(
    () => stopped,
    voice(),
    async (part) => void heard.push(part)
  );
  await new Promise((r) => setTimeout(r, 5));
  stopped = true;
  more();
  await saying;
  expect(heard).toEqual(["Our runway"]);
  expect(closed).toBe(true);
});
