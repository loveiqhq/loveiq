import { describe, expect, it } from "vitest";
import { createPolicy, type Flag } from "@features/meet/server/policy";

const flag = (over: Partial<Flag> = {}): Flag => ({
  id: "f1",
  claim: "Pricing 3.0 started on 16 October",
  correction: "Pricing 3.0 started on 6 October, not 16 October.",
  quote: "Pricing 3.0: arms A3/B3 from 2026-10-06",
  source: "decision/decision:2026-10-06-abc",
  keys: ["6 October", "October 6"],
  at: 0,
  ...over,
});

describe("meet policy: when a correction may be said", () => {
  it("waits two more turns so people can fix it themselves", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag());
    expect(p.due({ now: 10_000, silentForMs: 5_000 })).toBeNull();
    p.heard({ speaker: "Mark", text: "anyway, next topic" });
    expect(p.due({ now: 11_000, silentForMs: 5_000 })).toBeNull();
    p.heard({ speaker: "Eman", text: "what about the newsletter" });
    expect(p.due({ now: 12_000, silentForMs: 2_500 })).toEqual({
      action: "speak",
      flag: expect.objectContaining({ id: "f1" }),
    });
  });

  it("drops the correction when someone already said the right fact", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag());
    p.heard({ speaker: "Eman", text: "Sorry, it was 6 October." });
    p.heard({ speaker: "Mark", text: "right" });
    p.heard({ speaker: "Mark", text: "ok" });
    expect(p.due({ now: 12_000, silentForMs: 9_000 })).toBeNull();
  });

  it("waits for a pause in the conversation before speaking", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag());
    p.heard({ speaker: "Mark", text: "a" });
    p.heard({ speaker: "Mark", text: "b" });
    expect(p.due({ now: 12_000, silentForMs: 1_000 })).toBeNull();
    expect(p.due({ now: 13_000, silentForMs: 2_000 })).toMatchObject({ action: "speak" });
  });

  it("posts in the chat in suggest mode, without waiting for a pause", () => {
    const p = createPolicy({ mode: "suggest" });
    p.flag(flag());
    p.heard({ speaker: "Mark", text: "a" });
    p.heard({ speaker: "Mark", text: "b" });
    expect(p.due({ now: 12_000, silentForMs: 0 })).toMatchObject({ action: "chat" });
  });

  it("never corrects in answer or quiet mode", () => {
    for (const mode of ["answer", "quiet"] as const) {
      const p = createPolicy({ mode });
      p.flag(flag());
      p.heard({ speaker: "Mark", text: "a" });
      p.heard({ speaker: "Mark", text: "b" });
      expect(p.due({ now: 12_000, silentForMs: 9_000 })).toBeNull();
    }
  });

  it("leaves three minutes between interruptions and stops after five", () => {
    const p = createPolicy({ mode: "correct" });
    let now = 0;
    const deliver = () => {
      p.flag(flag({ id: "f" + now, at: now }));
      p.heard({ speaker: "Mark", text: "a" });
      p.heard({ speaker: "Mark", text: "b" });
      return p.due({ now, silentForMs: 9_000 });
    };
    expect(deliver()).not.toBeNull();
    now = 60_000;
    expect(deliver()).toBeNull();
    for (let i = 0; i < 4; i++) {
      now += 181_000;
      expect(deliver()).not.toBeNull();
    }
    now += 181_000;
    expect(deliver()).toBeNull();
  });

  it("forgets a correction once the conversation has moved on", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag({ at: 0 }));
    p.heard({ speaker: "Mark", text: "a" });
    p.heard({ speaker: "Mark", text: "b" });
    expect(p.due({ now: 200_000, silentForMs: 9_000 })).toBeNull();
  });
});

describe("meet policy: turns said while the fact was being checked", () => {
  it("counts them, so a slow check does not wait for two more turns", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag(), [
      { speaker: "Eman", text: "hmm okay" },
      { speaker: "Mark", text: "let's move on" },
    ]);
    expect(p.due({ now: 12_000, silentForMs: 2_500 })).toMatchObject({ action: "speak" });
  });

  it("drops the correction when one of them already said the right fact", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag(), [
      { speaker: "Eman", text: "no, it was October 6" },
      { speaker: "Mark", text: "right" },
    ]);
    expect(p.due({ now: 12_000, silentForMs: 9_000 })).toBeNull();
  });
});

describe("meet policy: challenges", () => {
  it("speak up after one more turn, not two", () => {
    const p = createPolicy({ mode: "correct" });
    p.flag(flag({ kind: "challenge", minTurns: 1, keys: [] }));
    p.heard({ speaker: "Eman", text: "sounds good" });
    expect(p.due({ now: 12_000, silentForMs: 2_500 })).toMatchObject({
      action: "speak",
      flag: { kind: "challenge" },
    });
  });
});

describe("meet policy: stop talking when someone talks over the bot", () => {
  it("yields after a second of someone else's speech, not for an okay", () => {
    const p = createPolicy({ mode: "answer" });
    expect(p.shouldYield({ humanSpeechMs: 600 })).toBe(false);
    expect(p.shouldYield({ humanSpeechMs: 1_100 })).toBe(true);
  });
});
