import { describe, expect, it } from "vitest";
import { createTranscript } from "@features/meet/server/transcript";

const snap = (blockId: string, speaker: string, text: string, at: number) => ({
  blockId,
  speaker,
  text,
  at,
});

describe("meet transcript: caption snapshots become finished utterances", () => {
  it("emits a speaker's turn once the caption has been still for the settle time", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "So the price", 0));
    t.push(snap("b1", "Mark", "So the price test ended", 400));
    expect(t.tick(1300)).toEqual([]);
    expect(t.tick(1400)).toEqual([
      { speaker: "Mark", text: "So the price test ended", startedAt: 0, endedAt: 400 },
    ]);
    expect(t.tick(5000)).toEqual([]);
  });

  it("keeps Meet's late corrections to words already on screen", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "we sold to nine reports", 0));
    t.push(snap("b1", "Mark", "We sold 29 reports.", 600));
    expect(t.tick(1600).map((u) => u.text)).toEqual(["We sold 29 reports."]);
  });

  it("emits only the new words when a turn continues after a pause", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "We sold 29 reports.", 0));
    t.tick(1000);
    t.push(snap("b1", "Mark", "We sold 29 reports. Most were the 1.99 start.", 3000));
    expect(t.tick(4000)).toEqual([
      { speaker: "Mark", text: "Most were the 1.99 start.", startedAt: 3000, endedAt: 3000 },
    ]);
  });

  it("does not repeat words that scrolled out of the caption box", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "one two three four five", 0));
    t.tick(1000);
    t.push(snap("b1", "Mark", "four five six seven", 2000));
    expect(t.tick(3000).map((u) => u.text)).toEqual(["six seven"]);
  });

  it("does not repeat a sentence when Meet rewrites one word of it later", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "we sold 29 reports", 0));
    t.tick(1000);
    t.push(snap("b1", "Mark", "we sold 39 reports most were cheap", 2000));
    expect(t.tick(3000).map((u) => u.text)).toEqual(["most were cheap"]);
  });

  it("keeps each speaker's words apart when two people talk", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "I think it was October", 0));
    t.push(snap("b2", "Eman", "No, November", 300));
    expect(t.tick(1000).map((u) => u.speaker + ": " + u.text)).toEqual([
      "Mark: I think it was October",
    ]);
    expect(t.tick(1300).map((u) => u.speaker + ": " + u.text)).toEqual(["Eman: No, November"]);
    expect(t.history().map((u) => u.speaker)).toEqual(["Mark", "Eman"]);
  });

  it("finishes a question sooner than a statement", () => {
    const t = createTranscript({ settleMs: 1000, questionSettleMs: 400 });
    t.push(snap("b1", "Mark", "Jarvis, how many did we sell?", 0));
    t.push(snap("b2", "Eman", "We sold some", 0));
    expect(t.tick(400).map((u) => u.speaker)).toEqual(["Mark"]);
    expect(t.tick(1000).map((u) => u.speaker)).toEqual(["Eman"]);
  });

  it("reports who is talking right now, before their words settle", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "Jarvis, what was", 0));
    expect(t.live()).toEqual([{ speaker: "Mark", text: "Jarvis, what was", changedAt: 0 }]);
    t.tick(1000);
    expect(t.live()).toEqual([]);
  });
});
