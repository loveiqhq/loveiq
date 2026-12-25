import { describe, expect, it } from "vitest";

import { compareSound } from "@features/meet/server/listen";

const RATE = 8_000;
/** A made-up voice: sound and silence in turn, in seconds. */
const voice = (parts: number[], loud = 0.2) =>
  Int16Array.from(
    parts.flatMap((s, i) =>
      Array.from({ length: s * RATE }, (_, n) =>
        i % 2 ? 0 : Math.round(Math.sin(n / 6) * loud * 32767)
      )
    )
  );
const SAID = [0.5, 0.7, 1.2, 1.5, 0.4, 0.8, 2.1, 1, 0.9, 0.6];

describe("the listening test: what a second device heard of him (25 Dec)", () => {
  it("finds all of it in a recording that began earlier, half as loud", () => {
    const s = compareSound(voice(SAID), voice([0, 3.3, ...SAID], 0.1), RATE);
    expect(s.seconds).toBeCloseTo(5.1, 1);
    expect(s.arrived).toBe(1);
    expect(s.loudness).toBeCloseTo(-23, 0);
  });

  it("leaves out what he said before the second device joined", () => {
    const s = compareSound(voice(SAID), voice([1.2, 1.5, 0.4, 0.8, 2.1, 1, 0.9, 0.6]), RATE);
    expect(s.seconds).toBeCloseTo(4.6, 1);
    expect(s.arrived).toBe(1);
  });

  it("counts from the first sound the second device got: it joined in the middle of a sentence", () => {
    const heard = voice(SAID);
    heard.fill(0, 0, 1.5 * RATE);
    const s = compareSound(voice(SAID), heard, RATE);
    expect(s.seconds).toBeCloseTo(4.3, 1);
    expect(s.arrived).toBe(1);
  });

  it("sees a word that never arrived", () => {
    const heard = voice(SAID);
    heard.fill(0, 6.5 * RATE, 7 * RATE);
    expect(compareSound(voice(SAID), heard, RATE).arrived).toBeCloseTo(1 - 0.5 / 5.1, 2);
  });

  it("follows a sentence that came a little late", () => {
    const heard = voice([0.5, 0.7, 1.2, 1.6, 0.4, 0.8, 2.1, 1, 0.9, 0.6]);
    expect(compareSound(voice(SAID), heard, RATE).arrived).toBe(1);
  });

  it("follows a delay that shrinks in the middle of a sentence", () => {
    // 0.7 s late from the start, made up for within the long sentence: the first minute of a real call
    const heard = voice([0, 0.7, 0.5, 0.7, 1.2, 1.5, 0.4, 0.8, 1.4, 1, 0.9, 0.6]);
    expect(compareSound(voice(SAID), heard, RATE).arrived).toBeGreaterThan(0.98);
  });

  it("still sees a lost word when the delay changes", () => {
    const heard = voice([0, 0.7, 0.5, 0.7, 1.2, 1.5, 0.4, 0.8, 1.4, 1, 0.9, 0.6]);
    heard.fill(0, 2.2 * RATE, 2.7 * RATE);
    const { seconds, arrived } = compareSound(voice(SAID), heard, RATE);
    expect((1 - arrived) * seconds).toBeCloseTo(0.5, 1);
  });

  it("counts silence, and no recording, as nothing heard", () => {
    expect(compareSound(voice(SAID), voice([0, 10]), RATE).arrived).toBe(0);
    expect(compareSound(voice(SAID), new Int16Array(), RATE).arrived).toBe(0);
    expect(compareSound(new Int16Array(), voice(SAID), RATE).arrived).toBe(0);
  });
});
