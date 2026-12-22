import { describe, expect, it } from "vitest";
import { BOT_NAMES, nameOnly, parseAddress } from "@features/meet/server/addressing";

const NAMES = ["jarvis"];

describe("meet addressing: is the bot being spoken to, and what do they want", () => {
  it("hears its name at the start, with a greeting or without", () => {
    expect(parseAddress("Jarvis, what did we sell in November?", NAMES)).toEqual({
      addressed: true,
      request: "what did we sell in November?",
    });
    expect(parseAddress("Hey Jarvis what did we decide about pricing", NAMES)).toEqual({
      addressed: true,
      request: "what did we decide about pricing",
    });
  });

  it("hears its name at the end of a question", () => {
    expect(parseAddress("How many reports did we sell last week, Jarvis?", NAMES)).toEqual({
      addressed: true,
      request: "How many reports did we sell last week?",
    });
  });

  it("hears its name between commas in the middle", () => {
    expect(parseAddress("Can you check, Jarvis, what we decided on pricing", NAMES)).toEqual({
      addressed: true,
      request: "Can you check what we decided on pricing",
    });
  });

  it("forgives the captions' usual mishearings but not other names", () => {
    expect(parseAddress("Jervis, are you there?", NAMES).addressed).toBe(true);
    expect(parseAddress("Travis, are you there?", NAMES).addressed).toBe(false);
  });

  it("ignores its name in the middle of a sentence about it", () => {
    expect(
      parseAddress("Yesterday I asked Jarvis about the newsletter and it was right", NAMES)
        .addressed
    ).toBe(false);
    expect(parseAddress("Let's look at the numbers", NAMES).addressed).toBe(false);
  });

  it("turns short requests into commands", () => {
    expect(parseAddress("Jarvis, stop.", NAMES)).toEqual({
      addressed: true,
      request: "stop.",
      command: { kind: "pause" },
    });
    expect(parseAddress("Jarvis please leave the call", NAMES)).toMatchObject({
      command: { kind: "leave" },
    });
    expect(parseAddress("Jarvis, correct mode", NAMES)).toMatchObject({
      command: { kind: "mode", mode: "correct" },
    });
    expect(parseAddress("Jarvis, switch to chat mode", NAMES)).toMatchObject({
      command: { kind: "mode", mode: "suggest" },
    });
    expect(parseAddress("Jarvis you can talk again", NAMES)).toMatchObject({
      command: { kind: "resume" },
    });
  });

  it("does not mistake a question that mentions stopping for a command", () => {
    const a = parseAddress("Jarvis, when did we stop the Calendly calls and why?", NAMES);
    expect(a).toEqual({ addressed: true, request: "when did we stop the Calendly calls and why?" });
  });

  it("treats its bare name as a call for attention", () => {
    expect(parseAddress("Jarvis?", NAMES)).toEqual({ addressed: true, request: "" });
  });
});

describe("meet addressing: more commands", () => {
  it("repeats and shortens on request", () => {
    expect(parseAddress("Jarvis, repeat that", NAMES)).toMatchObject({
      command: { kind: "repeat" },
    });
    expect(parseAddress("Jarvis, say it shorter", NAMES)).toMatchObject({
      command: { kind: "shorter" },
    });
  });
});

describe("meet addressing: recap", () => {
  it("hears a request for a recap", () => {
    expect(parseAddress("Jarvis, recap", NAMES)).toMatchObject({ command: { kind: "recap" } });
    expect(parseAddress("Jarvis, sum it up", NAMES)).toMatchObject({ command: { kind: "recap" } });
  });
});

describe("meet addressing: the name as Meet's captions cut or spell it (20 Dec full suite)", () => {
  it("takes a cut-off name that opens the sentence", () => {
    expect(parseAddress("Jar. What do you think about this page?", BOT_NAMES)).toEqual({
      addressed: true,
      request: "What do you think about this page?",
    });
  });

  it("hears its name in Meet's 'Chavez' (22 Dec full suite: the draft was never asked for)", () => {
    expect(parseAddress("Chavez, can you sketch a simpler checkout?", BOT_NAMES)).toEqual({
      addressed: true,
      request: "can you sketch a simpler checkout?",
    });
    expect(parseAddress("Davis, can you take that one?", BOT_NAMES).addressed).toBe(false);
  });

  it("hears its name in Meet's 'John this' (22 Dec full suite)", () => {
    expect(parseAddress("John this show as a chart of visitors this month.", BOT_NAMES)).toEqual({
      addressed: true,
      request: "show as a chart of visitors this month.",
    });
    expect(parseAddress("John, this is the new page.", BOT_NAMES).addressed).toBe(false);
    expect(parseAddress("John this is the new page.", BOT_NAMES).addressed).toBe(false);
  });

  it("does not take the word jar anywhere else", () => {
    expect(parseAddress("Jar of honey for the office", BOT_NAMES).addressed).toBe(false);
    expect(parseAddress("I broke the jar. Sorry.", BOT_NAMES).addressed).toBe(false);
  });

  it("hears every spelling of Džarvis the Serbian captions have used (22 Dec: đavić, džerbi)", () => {
    for (const name of ["Džarvis", "džervis", "Đarvić", "đarvis", "džerbi", "đavić", "Džervi"])
      expect(parseAddress(name + " Koliko smo prodali", BOT_NAMES), name).toMatchObject({
        request: "Koliko smo prodali",
      });
    for (const other of ["Džabe smo čekali", "Javi mi koliko smo prodali", "Đavo će ga znati"])
      expect(parseAddress(other, BOT_NAMES), other).toEqual({ addressed: false });
  });

  it("hears the Serbian captions' Đarvić", () => {
    expect(parseAddress("đarvić Koliko smo izvještaja prodali prošlog mjeseca", BOT_NAMES)).toEqual(
      {
        addressed: true,
        request: "Koliko smo izvještaja prodali prošlog mjeseca",
      }
    );
  });

  it("knows a line that only calls it", () => {
    for (const s of ["Jar.", "Jarvis.", "Hey Jarvis,", "Džarvis", "Đar."])
      expect(nameOnly(s, BOT_NAMES)).toBe(true);
    for (const s of ["Jarvis, how many", "Jargon.", "Ja.", "Okay."])
      expect(nameOnly(s, BOT_NAMES)).toBe(false);
  });
});

describe("meet addressing: park it (20 Dec batch 1)", () => {
  it("parks what was just said, or the topic it names", () => {
    expect(parseAddress("Jarvis, park that.", BOT_NAMES)).toEqual({
      addressed: true,
      request: "park that.",
      command: { kind: "park" },
    });
    expect(
      parseAddress("Jarvis, park the Black Friday banner.", BOT_NAMES).addressed &&
        parseAddress("Jarvis, park the Black Friday banner.", BOT_NAMES)
    ).toMatchObject({
      command: { kind: "park", topic: "the Black Friday banner" },
    });
    expect(parseAddress("Džarvis, parkiraj to.", BOT_NAMES)).toMatchObject({
      command: { kind: "park" },
    });
    // Meet's comma after "park" (20 Dec full suite)
    expect(parseAddress("Jarvis, Park, the Black Friday banner.", BOT_NAMES)).toMatchObject({
      command: { kind: "park", topic: "the Black Friday banner" },
    });
  });
});

describe("addressing: the standup's commands (20 Dec)", () => {
  it.each([
    ["Jarvis, run the standup.", "standup"],
    ["Jarvis, run the stand up.", "standup"],
    ["Jarvis, start the stand-up.", "standup"],
    ["Jarvis, starte das Standup.", "standup"],
    ["Jarvis, next.", "next"],
    ["Džarvis, dalje.", "next"],
    ["Jarvis, end the standup.", "standup-end"],
    ["Jarvis, translate.", "translate"],
    ["Jarvis, weekly review.", "review"],
    ["Jarvis, how was last week?", "review"],
    ["Jarvis, übersetze bitte.", "translate"],
    ["Jarvis, stop translating.", "translate-off"],
  ])("%s", (text, kind) => {
    const a = parseAddress(text, BOT_NAMES);
    expect(a.addressed && a.command?.kind).toBe(kind);
  });
});
