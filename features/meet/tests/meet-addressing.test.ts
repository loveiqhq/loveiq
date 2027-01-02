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
      command: { kind: "pause", soft: true },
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

describe("meet addressing: strike that (24 Dec)", () => {
  it.each([
    "Jarvis, strike that.",
    "Jarvis, scratch that please",
    "Strike that, Jarvis.",
    "Jarvis, delete the last minute",
    "Jarvis, that was off the record.",
    "Jarvis, streich das.",
    "Jarvis, obriši to.",
  ])("%s", (said) => {
    expect(parseAddress(said, NAMES)).toMatchObject({ command: { kind: "strike" } });
  });
  it.each(["Jarvis, how do we strike a balance on price?", "Jarvis, forget that."])(
    "not %s",
    (said) => {
      expect(parseAddress(said, NAMES)).not.toMatchObject({ command: { kind: "strike" } });
    }
  );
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
    expect(parseAddress("George.", BOT_NAMES)).toEqual({ addressed: true, request: "" }); // 25 Dec live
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
    for (const name of [
      "Džarvis",
      "džervis",
      "Đarvić",
      "đarvis",
      "džerbi",
      "đavić",
      "Džervi",
      "džordvis",
    ])
      expect(parseAddress(name + " Koliko smo prodali", BOT_NAMES), name).toMatchObject({
        request: "Koliko smo prodali",
      });
    for (const other of [
      "Džabe smo čekali",
      "Javi mi koliko smo prodali",
      "Đavo će ga znati",
      "Dževad, koliko smo prodali",
    ])
      expect(parseAddress(other, BOT_NAMES), other).toEqual({ addressed: false });
  });

  it("hears its name in pieces: đar bi se (25 Dec)", () => {
    for (const name of ["đar bi se", "Đar bi se,", "Džar vi", "Zdravo, đar bi s"])
      expect(parseAddress(name + " Koliko smo prodali", BOT_NAMES), name).toMatchObject({
        addressed: true,
        request: "Koliko smo prodali",
      });
    expect(nameOnly("Đar bi se.", BOT_NAMES)).toBe(true);
    for (const other of ["Dar bi se obradovao svima", "Žar bi se ugasio"])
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
    // Meet's "parked" for "park" (30 and 31 Dec full suites): he looked the topic up instead
    expect(parseAddress("Jarvis parked the Black Friday banner.", BOT_NAMES)).toMatchObject({
      command: { kind: "park", topic: "the Black Friday banner" },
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
    ["Jarvis, give me the tour.", "tour"],
    ["Hey Jarvis, show me what you can do.", "tour"],
    ["Jarvis, stop the tour.", "tour-end"],
    ["Jarvis, next one please.", "next"],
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

describe("addressing: the practice room (24 Dec)", () => {
  it.each([
    ["Jarvis, be a journalist.", "journalist"],
    ["Jarvis, practise with me as an investor.", "investor"],
    ["Jarvis, let's practice with an unhappy reader.", "reader"],
    ["Hey Jarvis, can you play an angry customer?", "reader"],
    ["Jarvis, grill me like a tough investor, please.", "investor"],
    ["Jarvis, be a journalist and interview me.", "journalist"],
    ["Jarvis, let's practise.", undefined],
    ["Jarvis, interview me.", undefined],
  ])("%s", (text, as) => {
    const a = parseAddress(text, BOT_NAMES);
    expect(a.addressed && a.command).toEqual({ kind: "practice", as });
  });

  it.each(["Jarvis, stop the practice.", "Jarvis, end the interview.", "Jarvis, stop practising."])(
    "%s",
    (text) => {
      const a = parseAddress(text, BOT_NAMES);
      expect(a.addressed && a.command?.kind).toBe("standup-end");
    }
  );

  it.each([
    "Jarvis, what would a journalist ask us?",
    "Jarvis, be quick.",
    "Jarvis, which investor did we meet?",
    "Jarvis, what is best practice here?",
  ])("answers '%s' as a question", (text) => {
    const a = parseAddress(text, BOT_NAMES);
    expect(a.addressed && a.command).toBeUndefined();
  });
});

describe("his name in a later sentence (code review, 25 Dec)", () => {
  it.each([
    ["We pay the agency five thousand a month. Jarvis, strike that.", true],
    ["We pay the agency five thousand a month, Jarvis, strike that.", true],
    ["We pay the agency five thousand a month. Strike that, Jarvis.", true],
    ["We pay the agency five thousand. Jarvis, strike that. So, the landing page.", true],
    ["Sorry, Jarvis, strike that.", true],
    ["Oh no, Jarvis, strike that.", true],
    ["Jarvis, please strike the last minute from the notes.", true],
    ["Jarvis, strike", true],
    ["I'd strike that sentence, Jarvis said the same.", false],
    ["Jarvis, what does strike that mean?", false],
  ])("strikes or not: %s", (said, struck) => {
    expect(parseAddress(said, BOT_NAMES).command?.kind === "strike").toBe(struck);
  });

  it.each([
    ["I looked at the numbers. Jarvis, what did we sell?", "what did we sell?"],
    ["I asked Jarvis yesterday. Jarvis, what did we sell?", "what did we sell?"],
    [
      "That's the plan. We ship on Friday. Hey Jarvis, show us the paywall.",
      "show us the paywall.",
    ],
    ["Good. Jarvis show us visitors this month.", "show us visitors this month."],
    ["Good. Jarvis what do customers say?", "what do customers say?"],
    // his name closes the question, though Meet gave it a sentence of its own
    ["What did we sell last week? Jarvis.", "What did we sell last week?."],
  ])("hears: %s", (said, request) => {
    expect(parseAddress(said, BOT_NAMES)).toEqual({ addressed: true, request });
  });

  it("hears a command there", () => {
    const a = parseAddress("That was long. Jarvis, stop.", BOT_NAMES);
    expect(a.command).toEqual(parseAddress("Jarvis, stop.", BOT_NAMES).command);
    expect(a.command).toBeDefined();
  });

  it.each([
    "That's the plan. Jarvis will send the notes.",
    "It broke again. Jarvis is down since Monday.",
    "We asked everyone. I think Jarvis, like the others, was wrong.",
  ])("stays out of talk about him: %s", (said) => {
    expect(parseAddress(said, BOT_NAMES).addressed).toBe(false);
  });
});
