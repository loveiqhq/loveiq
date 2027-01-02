import { describe, expect, it } from "vitest";
import { createCutter, EARS_RATE, heardName, isMadeUp } from "@features/meet/server/ears";
import { BOT_NAMES, parseAddress } from "@features/meet/server/addressing";

/** Seconds of a tone as loud as someone speaking, or of silence. */
const sound = (seconds: number, level = 0.1) =>
  Int16Array.from({ length: Math.round(seconds * EARS_RATE) }, (_, i) =>
    Math.round(Math.sin(i / 8) * level * 32767)
  );
const join = (...parts: Int16Array[]) => Int16Array.from(parts.flatMap((p) => [...p]));
/** The stream as the page sends it: pieces of a quarter of a second. */
function cut(stream: Int16Array, piece = 4000) {
  const cutter = createCutter();
  const out = [];
  for (let i = 0; i < stream.length; i += piece)
    out.push(...cutter.push(stream.slice(i, i + piece)));
  return out;
}
const seconds = (n: number) => Math.round((n / EARS_RATE) * 10) / 10;

describe("his own ears cut sound into sentences", () => {
  it("one for each stretch of speech, and when it was said", () => {
    const found = cut(join(sound(1, 0), sound(1.5), sound(1, 0), sound(2), sound(1, 0)));
    expect(found.map((f) => [seconds(f.from), seconds(f.to)])).toEqual([
      [0.8, 2.5],
      [3.2, 5.5],
    ]);
  });

  it("the same, however the sound arrives", () => {
    const stream = join(sound(0.5, 0), sound(1.2), sound(0.7, 0));
    const times = (piece: number) => cut(stream, piece).map((f) => [f.from, f.to]);
    expect(times(37)).toEqual(times(16_000));
  });

  it("keeps a short breath inside a sentence, drops a click, and cuts a speech that never ends", () => {
    expect(cut(join(sound(1), sound(0.2, 0), sound(1), sound(1, 0)))).toHaveLength(1);
    expect(cut(join(sound(1, 0), sound(0.09), sound(1, 0)))).toHaveLength(0);
    expect(cut(sound(40)).map((f) => seconds(f.pcm.length))).toEqual([18, 18]);
  });
});

describe("what the model makes of it", () => {
  it("reads the ways it mishears Džarvis as his name, and no real name", () => {
    for (const said of [
      "Varvis, stani.",
      "Hej Barvis, koliko smo prodali?",
      "Javis, leave the call.",
    ])
      expect(parseAddress(heardName(said), BOT_NAMES).addressed, said).toBe(true);
    for (const other of [
      "Davis, can you take that one?",
      "Marvin said yes.",
      "Larvis is not a word",
    ])
      expect(parseAddress(heardName(other), BOT_NAMES).addressed, other).toBe(false);
  });

  it("drops what it makes up over silence", () => {
    for (const made of [
      "Thank you.",
      "Thanks for watching!",
      "Untertitel der Amara.org-Community",
      "[Music]",
      "you",
    ])
      expect(isMadeUp(made), made).toBe(true);
    for (const real of ["Jarvis, stop.", "Thank you, Jarvis, that helps.", "You go first."])
      expect(isMadeUp(real), real).toBe(false);
  });
});
