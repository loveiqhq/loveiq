import { describe, expect, it } from "vitest";
import { createTranscript, newWords } from "@features/meet/server/transcript";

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

  it("lets the end-of-turn model end a sure turn sooner and hold an unsure one (20 Dec)", () => {
    const scores: Record<string, number> = {
      "Tell me about the pricing test.": 0.97,
      "So the price": 0.02,
      "Jarvis, how many?": 0.99,
    };
    const t = createTranscript({
      settleMs: 900,
      questionSettleMs: 450,
      endOfTurn: (text) => scores[text],
    });
    t.push(snap("b1", "Mark", "Tell me about the pricing test.", 0));
    expect(t.tick(250).map((u) => u.text)).toEqual(["Tell me about the pricing test."]);
    t.push(snap("b2", "Eman", "So the price", 1000));
    expect(t.tick(2000)).toEqual([]);
    expect(t.tick(2700).map((u) => u.text)).toEqual(["So the price"]);
    // a question mark after "many" is Meet's guess mid-sentence: a sure score does not end it
    t.push(snap("b3", "Mark", "Jarvis, how many?", 3000));
    expect(t.tick(3500)).toEqual([]);
  });

  it("waits for the rest of a German or Bosnian sentence left on a joining word (20 Dec)", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Marcus", "Wir haben die Preise geändert und die", 0));
    expect(t.tick(1000)).toEqual([]);
    expect(t.tick(1600).map((u) => u.text)).toEqual(["Wir haben die Preise geändert und die"]);
    t.push(snap("b2", "Eman", "Mislim da bi trebalo jer", 2000));
    expect(t.tick(3000)).toEqual([]);
    expect(t.tick(3600).map((u) => u.text)).toEqual(["Mislim da bi trebalo jer"]);
    t.push(snap("b3", "Eman", "Koliko smo prodali?", 4000));
    expect(t.tick(4500).map((u) => u.text)).toEqual(["Koliko smo prodali?"]);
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
    expect(t.live()).toEqual([
      { id: "b1", speaker: "Mark", text: "Jarvis, what was", changedAt: 0 },
    ]);
    t.tick(1600);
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

  it("keeps a question whole that opens like the one before it (24 Dec)", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Eman", "Jarvis, how many reports did we sell in October?", 0));
    t.tick(1000);
    // all at once, when Meet's captions lag
    t.push(snap("b2", "Eman", "Jarvis, how many reports did we sell in November?", 9000));
    expect(t.tick(10_000).map((u) => u.text)).toEqual([
      "Jarvis, how many reports did we sell in November?",
    ]);
    // and in two pieces, with a pause after the words that were the same
    t.push(snap("b3", "Eman", "Jarvis, how many reports did we", 20_000));
    expect(t.tick(23_000)).toEqual([]);
    t.push(snap("b3", "Eman", "Jarvis, how many reports did we give away last week?", 23_500));
    expect(t.tick(25_000).map((u) => u.text)).toEqual([
      "Jarvis, how many reports did we give away last week?",
    ]);
  });

  it("drops an old sentence, and keeps a new one that opens like the old one after it (24 Dec)", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Eman", "Jarvis, how are you? Jarvis, what did we decide on the price?", 0));
    t.tick(1000);
    t.push(
      snap("b2", "Eman", "Jarvis, how are you? Jarvis, what did we believe in October?", 9000)
    );
    expect(t.tick(10_000).map((u) => u.text)).toEqual(["Jarvis, what did we believe in October?"]);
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

  it("does not hear a short line again when Meet shows it in a new block (review, 23 Dec)", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "Jarvis, how are you?", 0));
    expect(t.tick(2000)).toHaveLength(1);
    t.push(snap("b2", "Mark", "Jarvis, how are you?", 3000));
    expect(t.live()).toEqual([]);
    expect(t.tick(6000)).toEqual([]);
  });

  it("hears a word said twice as said twice (review, 23 Dec)", () => {
    const t = createTranscript({ settleMs: 1000 });
    t.push(snap("b1", "Mark", "Stop.", 0));
    expect(t.tick(2000)).toHaveLength(1);
    t.push(snap("b1", "Mark", "Stop. Stop.", 3000));
    expect(t.live().map((l) => l.text)).toEqual(["Stop."]);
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

describe("meet transcript: Meet's late fixes to words already said (19 Dec debug call)", () => {
  it("does not count a late fix of the last word as new speech", () => {
    expect(newWords("Thanks! It's good. How's your?", "Thanks! It's good. How's yours?")).toBe("");
  });

  it("still counts the words that come after the fix", () => {
    expect(
      newWords(
        "Thanks! It's good. How's your?",
        "Thanks! It's good. How's yours, Jarvis? How many reports?"
      )
    ).toBe("Jarvis? How many reports?");
  });

  it("answers once when Meet turns 'your?' into 'yours?' twenty seconds later", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Admin", "Thanks! It's good. How's your?", 0));
    // a sentence left open ("your?") waits 1.6 s before it counts as said
    expect(t.tick(1600).map((u) => u.text)).toEqual(["Thanks! It's good. How's your?"]);
    t.push(snap("b1", "Admin", "Thanks! It's good. How's yours?", 20_000));
    expect(t.tick(20_600)).toEqual([]);
  });

  it("answers once when Meet adds the end of a sentence it already showed, when they talk again", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Admin", "Thanks! It's good! How's", 0));
    expect(t.tick(1600).map((u) => u.text)).toEqual(["Thanks! It's good! How's"]);
    t.push(
      snap("b1", "Admin", "Thanks! It's good! How's yours, Jarvis? How many reports?", 20_000)
    );
    expect(t.tick(20_600).map((u) => u.text)).toEqual(["How many reports?"]);
  });

  it("keeps the rest of a sentence said after a short pause", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Mark", "Jarvis, what was", 0));
    expect(t.tick(1600).map((u) => u.text)).toEqual(["Jarvis, what was"]);
    t.push(snap("b1", "Mark", "Jarvis, what was the revenue?", 2500));
    expect(t.tick(3000).map((u) => u.text)).toEqual(["the revenue?"]);
  });

  it("keeps a new sentence after an unfinished one", () => {
    const t = createTranscript({ settleMs: 900 });
    t.push(snap("b1", "Mark", "We should update the pricing page", 0));
    t.tick(1000);
    t.push(snap("b1", "Mark", "We should update the pricing page Yes.", 20_000));
    expect(t.tick(21_000).map((u) => u.text)).toEqual(["Yes."]);
  });
});

describe("meet transcript: Meet moves its own question mark (19 Dec self-test)", () => {
  it("answers 'last month' once when Meet first heard 'last?'", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Admin", "How many reports did we sell last?", 0));
    expect(t.tick(1600).map((u) => u.text)).toEqual(["How many reports did we sell last?"]);
    t.push(snap("b1", "Admin", "How many reports did we sell last month and?", 20_000));
    expect(t.tick(20_600)).toEqual([]);
    t.push(
      snap("b1", "Admin", "How many reports did we sell last month and the month before?", 21_000)
    );
    expect(t.tick(21_600).map((u) => u.text)).toEqual(["the month before?"]);
  });
});

describe("meet transcript: the call's audio says when a turn is over", () => {
  it("waits while someone is still making a sound, however still the captions are", () => {
    // Meet's captions stalled on "How many?" while the question went on (19 Dec self-test)
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Sam", "Jarvis, how many?", 0));
    expect(t.tick(600, 100)).toEqual([]);
    t.push(snap("b1", "Sam", "Jarvis, how many reports did we sell last month?", 1200));
    expect(t.tick(1700, 100)).toEqual([]);
    expect(t.tick(1750, 450).map((u) => u.text)).toEqual([
      "Jarvis, how many reports did we sell last month?",
    ]);
  });

  it("in a noisy room, words that have stood still long enough are a finished turn", () => {
    const t = createTranscript({ settleMs: 900 });
    t.push(snap("b1", "Sam", "What did we sell", 0));
    expect(t.tick(2000, 0)).toEqual([]);
    expect(t.tick(2500, 0).map((u) => u.text)).toEqual(["What did we sell"]);
  });

  it("waits for the rest when the voice ran on past the words on screen (23 Dec live)", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450, endOfTurn: () => 0.94 });
    // they spoke until 760 ms; Meet showed the rest 4.9 s after these words
    t.push(snap("b1", "Sam", "Jarvis, what was?", 0));
    for (const at of [1_260, 2_600, 4_800]) expect(t.tick(at, at - 760)).toEqual([]);
    t.push(snap("b1", "Sam", "Jarvis, what was our revenue last month?", 4_900));
    expect(t.tick(5_400, 4_640).map((u) => u.text)).toEqual([
      "Jarvis, what was our revenue last month?",
    ]);
  });

  it("gives up on the rest after six seconds, and sooner when the voice stopped with the words", () => {
    const t = createTranscript({ settleMs: 900 });
    t.push(snap("b1", "Sam", "Jarvis, what was?", 0));
    expect(t.tick(5_900, 5_140)).toEqual([]);
    expect(t.tick(6_000, 5_240).map((u) => u.text)).toEqual(["Jarvis, what was?"]);
    t.push(snap("b2", "Ana", "So I'd go with the", 10_000));
    expect(t.tick(11_600, 1_200).map((u) => u.text)).toEqual(["So I'd go with the"]);
  });

  it("without the call's audio, the captions alone decide", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Sam", "How many reports did we sell?", 0));
    expect(t.tick(450).map((u) => u.text)).toEqual(["How many reports did we sell?"]);
  });
});

describe("meet transcript: a sentence left open waits longer", () => {
  it("waits on a turn that stops on a word nobody ends on", () => {
    // Meet showed "How's" for a second before "yours?" (19 Dec self-test)
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Sam", "Thanks! It's good! How's", 0));
    expect(t.tick(1000)).toEqual([]);
    t.push(snap("b1", "Sam", "Thanks! It's good! How's yours?", 1200));
    expect(t.tick(1650).map((u) => u.text)).toEqual(["Thanks! It's good! How's yours?"]);
  });

  it("waits on a question mark Meet put after half a question", () => {
    // "How many?" became "How many reports did we sell last month?" (19 Dec self-test)
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Sam", "Jarvis, how many?", 0));
    expect(t.tick(900)).toEqual([]);
    t.push(snap("b1", "Sam", "Jarvis, how many reports did we sell last?", 1100));
    expect(t.tick(2000)).toEqual([]);
    t.push(snap("b1", "Sam", "Jarvis, how many reports did we sell last month?", 2100));
    expect(t.tick(2550).map((u) => u.text)).toEqual([
      "Jarvis, how many reports did we sell last month?",
    ]);
  });

  it("does not hold a whole question that ends on a preposition", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Sam", "What is it for?", 0));
    expect(t.tick(450).map((u) => u.text)).toEqual(["What is it for?"]);
  });

  it("still takes a short question that is whole, a little later", () => {
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450 });
    t.push(snap("b1", "Sam", "Jarvis, how many?", 0));
    expect(t.tick(1600).map((u) => u.text)).toEqual(["Jarvis, how many?"]);
  });
});

describe("meet transcript: the bot's name alone opens a turn (20 Dec full suite)", () => {
  it("waits for the question after a name Meet cut short, however sure the end-of-turn model is", () => {
    // "Jar." went out alone in 200 ms and the question after it lost its name
    const t = createTranscript({
      settleMs: 900,
      questionSettleMs: 450,
      endOfTurn: () => 0.99,
      opensTurn: (words) => /^jar\W*$/i.test(words),
    });
    t.push(snap("b1", "Sam", "Jar.", 0));
    expect(t.tick(300)).toEqual([]);
    t.push(snap("b1", "Sam", "Jar. What do you think about this page?", 900));
    expect(t.tick(1200).map((u) => u.text)).toEqual(["Jar. What do you think about this page?"]);
  });

  it("still lets the name go out alone when nothing follows", () => {
    const t = createTranscript({ settleMs: 900, opensTurn: (words) => /^jarvis\W*$/i.test(words) });
    t.push(snap("b1", "Sam", "Jarvis.", 0));
    expect(t.tick(1000)).toEqual([]);
    expect(t.tick(1700).map((u) => u.text)).toEqual(["Jarvis."]);
  });

  // 25 Dec live: Meet's captions held at "payw." for a third of a second, and that was the turn
  it("mends a turn taken at half a word, and hands over the whole word once", () => {
    const t = createTranscript({ settleMs: 900, endOfTurn: () => 0.92 });
    t.push(snap("b1", "Eman", "Jarvis show me the payw.", 0));
    expect(t.tick(250).map((u) => u.text)).toEqual(["Jarvis show me the payw."]);
    t.push(snap("b1", "Eman", "Jarvis show me the paywall.", 330));
    expect(t.tick(340)).toEqual([
      { speaker: "Eman", text: "paywall.", startedAt: 0, endedAt: 330, grown: true },
    ]);
    expect(t.history().map((u) => u.text)).toEqual(["Jarvis show me the paywall."]);
    t.push(snap("b1", "Eman", "Jarvis show me the paywall. On a phone.", 700));
    expect(t.tick(950)).toEqual([
      { speaker: "Eman", text: "On a phone.", startedAt: 700, endedAt: 700 },
    ]);
  });

  it("leaves a turn alone when Meet has moved its words", () => {
    const t = createTranscript({ settleMs: 900, endOfTurn: () => 0.92 });
    t.push(snap("b1", "Eman", "please check out the price for all", 0));
    t.tick(1000);
    t.push(snap("b1", "Eman", "please checkout the price for all allowed plans", 1200));
    expect(t.tick(2200).map((u) => u.text)).toEqual(["allowed plans"]);
    expect(t.history()[0]!.text).toBe("please check out the price for all");
  });

  it("mends a number that grows in steps", () => {
    const t = createTranscript({ settleMs: 900, endOfTurn: () => 0.92 });
    t.push(snap("b1", "Eman", "how many did we sell in 20.", 0));
    t.tick(250);
    t.push(snap("b1", "Eman", "how many did we sell in 202.", 330));
    expect(t.tick(340).map((u) => u.text)).toEqual(["202."]);
    t.push(snap("b1", "Eman", "how many did we sell in 2026?", 660));
    expect(t.tick(670).map((u) => u.text)).toEqual(["2026?"]);
    expect(t.history().map((u) => u.text)).toEqual(["how many did we sell in 2026?"]);
  });

  it("waits on an article Meet closed with a question mark", () => {
    // "what's the?" was answered as a whole question; "weather in Sarajevo tomorrow?" followed
    const t = createTranscript({ settleMs: 900, questionSettleMs: 450, endOfTurn: () => 0.99 });
    t.push(snap("b1", "Sam", "Jarvis, what's the?", 0));
    expect(t.tick(500)).toEqual([]);
    t.push(snap("b1", "Sam", "Jarvis, what's the weather in Sarajevo tomorrow?", 1100));
    expect(t.tick(1400).map((u) => u.text)).toEqual([
      "Jarvis, what's the weather in Sarajevo tomorrow?",
    ]);
  });
});
