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
    // "what was" can't end a sentence, so it waits longer for the rest (18 Dec) before it settles
    t.tick(4400);
    expect(t.live()).toEqual([]);
  });
});

describe("meet transcript: split sentences and old text in new blocks (15 Dec live test)", () => {
  it("does not say again old text Meet puts in a new block", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Eman", "Jarvis, how are you?", 0));
    t.push(snap("b1", "Eman", "Jarvis, how are you? Jarvis, tell us a joke.", 600));
    expect(t.tick(2000).map((u) => u.text)).toEqual([
      "Jarvis, how are you? Jarvis, tell us a joke.",
    ]);
    t.push(snap("b2", "Eman", "Jarvis, how are you? Jarvis tell us a joke.", 3000));
    expect(t.tick(5000)).toEqual([]);
    t.push(
      snap(
        "b2",
        "Eman",
        "Jarvis, how are you? Jarvis tell us a joke. Jarvis, what about this page?",
        6000
      )
    );
    expect(t.tick(8000).map((u) => u.text)).toEqual(["Jarvis, what about this page?"]);
  });

  it("does not say the end of an old sentence as a new one", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Eman", "Jarvis, what do you think about this page?", 0));
    t.tick(1000);
    t.push(snap("b2", "Eman", "Jarvis, what do you think about this", 2000));
    t.push(
      snap(
        "b2",
        "Eman",
        "Jarvis, what do you think about this page? Jarvis, can you sketch a simpler checkout?",
        2300
      )
    );
    expect(t.tick(4000).map((u) => u.text)).toEqual(["Jarvis, can you sketch a simpler checkout?"]);
  });

  it("keeps only the new words when Meet rewrites the last word it showed", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Eman", "Jarvis, can you sketch a simpler checkout?", 0));
    t.tick(1000);
    t.push(snap("b1", "Eman", "Jarvis, can you sketch a simpler check out? Yes, go ahead.", 2000));
    expect(t.tick(3500).map((u) => u.text)).toEqual(["Yes, go ahead."]);
  });

  it("says a turn once, whole, when Meet carries it on in a new block", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Eman", "Jarvis, what do you think", 0));
    t.push(snap("b2", "Eman", "Jarvis, what do you think about this page?", 300));
    expect(t.tick(1000).map((u) => u.text)).toEqual(["Jarvis, what do you think about this page?"]);
    expect(t.tick(3000)).toEqual([]);
  });

  it("still hears a question asked again, word by word", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Eman", "Jarvis, how many reports did we sell?", 0));
    t.tick(2000);
    t.push(snap("b2", "Eman", "Jarvis,", 3000));
    t.push(snap("b2", "Eman", "Jarvis, how many reports did we sell?", 3800));
    expect(t.tick(5000).map((u) => u.text)).toEqual(["Jarvis, how many reports did we sell?"]);
  });

  it("joins one sentence that Meet split across two blocks", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Eman", "Jarvis, what do you think", 0));
    t.push(snap("b1", "Eman", "Jarvis, what do you think about", 300));
    t.push(snap("b2", "Eman", "this page?", 500));
    expect(t.tick(1000)).toEqual([
      {
        speaker: "Eman",
        text: "Jarvis, what do you think about this page?",
        startedAt: 0,
        endedAt: 500,
      },
    ]);
    expect(t.tick(3000)).toEqual([]);
  });

  it("does not hold a finished sentence back for the next one", () => {
    const t = createTranscript({ settleMs: 900 });
    t.push(snap("b1", "Eman", "We sold 29 reports.", 0));
    t.push(snap("b2", "Eman", "Most", 300));
    expect(t.tick(1000).map((u) => u.text)).toEqual(["We sold 29 reports."]);
  });
});

describe("meet transcript: a sentence cut after a word that can't end it (18 Dec self-test)", () => {
  it("waits for 'yours?' after 'How's', and says it as one sentence", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Admin", "Thanks! It's good! How's", 0));
    // 1.1 s of quiet: an ordinary statement would be finished, this one is not
    expect(t.tick(1100)).toEqual([]);
    t.push(snap("b2", "Admin", "yours?", 1300));
    expect(t.tick(1800)).toEqual([
      { speaker: "Admin", text: "Thanks! It's good! How's yours?", startedAt: 0, endedAt: 1300 },
    ]);
  });

  it("joins the other half even when Meet takes 3 s to show it", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Admin", "Thanks! It's good! How's", 0));
    expect(t.tick(2500)).toEqual([]);
    t.push(snap("b2", "Admin", "yours, Jarvis?", 3000));
    expect(t.tick(3500)).toEqual([
      {
        speaker: "Admin",
        text: "Thanks! It's good! How's yours, Jarvis?",
        startedAt: 0,
        endedAt: 3000,
      },
    ]);
  });

  it("still lets it go on its own when nothing follows", () => {
    const t = createTranscript({ settleMs: 900 });
    t.push(snap("b1", "Admin", "Can you check the numbers for the", 0));
    expect(t.tick(1100)).toEqual([]);
    expect(t.tick(4400)).toEqual([
      { speaker: "Admin", text: "Can you check the numbers for the", startedAt: 0, endedAt: 0 },
    ]);
  });

  it("answers an ordinary statement as quickly as before", () => {
    const t = createTranscript({ settleMs: 900 });
    t.push(snap("b1", "Admin", "Thanks, that helps", 0));
    expect(t.tick(950)).toEqual([
      { speaker: "Admin", text: "Thanks, that helps", startedAt: 0, endedAt: 0 },
    ]);
  });
});
