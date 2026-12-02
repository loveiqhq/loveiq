/**
 * Libido Blueprint: Sanjin's Checks sheet (Mia) reproduced to three decimals, the show/skip rules,
 * and the rarity table against its own rounding rule (spec v1.1, 2 Dec 2026).
 */
import { describe, expect, it } from "vitest";

import {
  ITEMS,
  invalidAnswers,
  isShown,
  pruneHidden,
  toggleC6,
  type Answers,
} from "@features/libido-blueprint/logic/items";
import { N4B, dialNorms, lineNorms } from "@features/libido-blueprint/logic/norms";
import {
  band,
  level,
  mixLevel,
  roundRarity,
  scoreLibidoBlueprint,
} from "@features/libido-blueprint/logic/score";

/** Checks sheet: Mia, woman, 32, together 3 to 5 years. Context items are set to the totals the sheet gives. */
const MIA: Answers = {
  "INT.G": "woman",
  "INT.A": 32,
  "INT.S": "yes",
  "INT.R": "3-5",
  "A1.1": 3,
  "A1.2": 3,
  "A1.3": 4,
  "A1.4": 3,
  "A1.5": 4,
  "A2.1": 3,
  "A2.2": 3,
  "A2.3": 3,
  "A2.4": 2,
  "A2.5": 3,
  "A3.1": 3,
  "A3.2": 2,
  "A3.3": 2,
  "A3.4": 3,
  "B1.1": 3,
  "B1.2": 3,
  "B1.3": 4,
  "B1.4": 3,
  "B1.5": 3,
  "B1.6": 4,
  "B1.7": 3,
  "B1.8": 3,
  "B2.1": 3,
  "B2.2": 4,
  "B2.3": 3,
  "B3.1": 3,
  "B3.2": 3,
  "B3.3": 2,
  "B3.4": 3,
  "B3.5": 4,
  "C.1": 2,
  "C.2": 3,
  "C.3": 3,
  "C.4": 4,
  "C.5": 3,
  "C.6": 2,
  "C.7": 3,
  "C.8": 2,
  "C.9": 2,
  "C.10": 4,
  "C.11": 4,
  "C.12": 4,
  "C.13": 3,
  "C.14": 3,
  "D.1": 4,
  C1: "too_low",
  C2: "past_year",
  DS1: 2,
  DS2: 3,
  C7: 2,
  G1: 1,
  G2: 0,
  G3: "neutral",
  "PHQ-2.1": 1,
  "PHQ-2.2": 0,
  "GAD-2.1": 0,
  "GAD-2.2": 1,
  "PSS.1": 2,
  "PSS.2": 3,
  "PSS.3": 3,
  "PSS.4": 3,
  C6: ["none"],
  R1: 4,
  R2: "bit_less",
  R3: 3,
  R4: "rarely",
  R5: "sometimes",
  R6: "a_little",
};

describe("Checks sheet: Mia", () => {
  const r = scoreLibidoBlueprint(MIA);

  it.each([
    ["acc", r.acc, 2.9, 1.154, 88, "higher_than_most"],
    ["brk", r.brk, 3.261, 1.22, 89, "higher_than_most"],
    ["P", r.lines.P, 22, -1.243, 11, "lower_than_most"],
    ["O", r.lines.O, 9, 0.236, 59, "middle"],
    ["S", r.lines.S, 18, 0.368, 64, "middle"],
  ] as const)("%s: score, z, percentile and band", (_, got, score, z, pct, b) => {
    expect(got.score).toBeCloseTo(score, 3);
    expect(got.z).toBeCloseTo(z, 3);
    expect(got.percentile).toBe(pct);
    expect(got.band).toBe(b);
  });

  it.each([
    ["A1", 3.4, 1.528, 94],
    ["A2", 2.8, 0.615, 73],
    ["A3", 2.5, 0.391, 65],
    ["B1", 3.25, 1.49, 93],
    ["B2", 3.333, 0.918, 82],
    ["B3", 3.2, 0.609, 73],
  ] as const)("source %s: score, z and percentile", (s, score, z, pct) => {
    expect(r.sources[s].score).toBeCloseTo(score, 3);
    expect(r.sources[s].z).toBeCloseTo(z, 3);
    expect(r.sources[s].percentile).toBe(pct);
  });

  it("derived results", () => {
    expect([r.topOnSource, r.topOffSource]).toEqual(["A1", "B1"]);
    expect(r.kinds.A1.top).toBe("closeness_touch");
    expect(r.kinds.A1.scores.closeness_touch).toBeCloseTo(2.065, 2);
    expect(r.kinds.A1.closeSecond).toBe("words");
    expect(r.kinds.A1.scores.words).toBeCloseTo(1.892, 2);
    expect(r.kinds.B1.top).toBe("self_conscious");
    expect(r.kinds.B1.scores.self_conscious).toBeCloseTo(2.464, 2);
    expect(r.kinds.B1.scores.time_pressure).toBeCloseTo(1.741, 2);
    expect(r.kinds.B1.closeSecond).toBeNull();
    expect(r.mix).toEqual({ on: "high", off: "high", rareCorner: true });
    expect(r.rarity).toMatchObject({ n: 90, allAges: true, frame: "rare" });
    expect(r.rarity?.text).toBe("This mix is rare: only about 1 in 90 women have it.");
    expect(r.desireStyle).toBe("S4");
    expect(r.context).toMatchObject({
      pss4: 7,
      highStress: false,
      phq2: 1,
      gad2: 1,
      flagPhq: false,
      flagGad: false,
    });
    expect(r.context).toMatchObject({
      bothered: true,
      changed: true,
      changedRecently: true,
      wantsLess: true,
      gap: true,
    });
    expect([r.hasPartner, r.yearsTogether]).toEqual([true, 4]);
  });
});

describe("show/skip rules", () => {
  const shown = (a: Answers) => ITEMS.filter((i) => isShown(i, a) && i.part !== "intake").length;
  const single = { ...MIA, "INT.S": "no", "INT.P": "no" };

  it("counts match the Flow sheet: 62, 66 with a partner, 68 with a partner and a gap", () => {
    expect(shown(single)).toBe(62);
    expect(shown({ ...MIA, R2: "same" })).toBe(66);
    expect(shown(MIA)).toBe(68);
  });

  it("a regular partner, sometimes, opens Part 6 (L4, L5)", () => {
    expect(shown({ ...single, "INT.P": "sometimes", R2: "same" })).toBe(66);
  });

  it("changing an answer drops what is no longer shown (L11)", () => {
    const after = pruneHidden({ ...MIA, "INT.S": "no" });
    for (const id of ["INT.R", "R1", "R2", "R3", "R4", "R5", "R6"])
      expect(after).not.toHaveProperty(id);
    expect(pruneHidden({ ...MIA, R2: "same" })).not.toHaveProperty("R3");
  });

  it('"none" clears the other C6 options and the others clear "none" (L7)', () => {
    expect(toggleC6(["poor_sleep", "alcohol"], "none")).toEqual(["none"]);
    expect(toggleC6(["none"], "poor_sleep")).toEqual(["poor_sleep"]);
  });

  it("required items cannot be skipped and under 18 ends the survey (L1, L12)", () => {
    expect(invalidAnswers(MIA)).toEqual([]);
    const { ["B1.4"]: _, ...missing } = MIA;
    expect(invalidAnswers(missing)).toEqual(["B1.4"]);
    expect(invalidAnswers({ ...MIA, "A1.1": 5 })).toEqual(["A1.1"]);
    expect(() => scoreLibidoBlueprint({ ...MIA, "INT.A": 17 })).toThrow(/Under 18/);
  });
});

describe("bands, levels and mixes at their edges (S9, S11, R3)", () => {
  it.each([
    [-1.0001, "lower_than_most", "less", "low"],
    [-1, "lower_side", "less", "low"],
    [-0.5, "middle", "less", "middle"],
    [0.5, "middle", "more", "middle"],
    [0.5001, "higher_side", "more", "high"],
    [1, "higher_side", "more", "high"],
    [1.0001, "higher_than_most", "more", "high"],
  ] as const)("z %s", (z, b, l, m) => {
    expect([band(z), level(z), mixLevel(z)]).toEqual([b, l, m]);
  });
});

describe("another gender (L8)", () => {
  it("dial norms are the mean of women's and men's, desire lines use women's, rarity is left out", () => {
    expect(dialNorms("other", "18-39").acc).toEqual({
      mean: (2.45 + 2.65) / 2,
      sd: (0.39 + 0.35) / 2,
    });
    expect(lineNorms("other")).toEqual(lineNorms("women"));
    expect(scoreLibidoBlueprint({ ...MIA, "INT.G": "other" }).rarity).toBeNull();
  });
});

describe("rarity table (N4b) against its rounding rule (R4)", () => {
  it('every "1 in N" in the texts is round(100 / share)', () => {
    for (const row of N4B) {
      const common = row.text.match(/about (\d+) in 10 /);
      if (common) expect(Number(common[1])).toBe(Math.round(row.share / 10));
      else expect(row.text).toContain(`1 in ${roundRarity(100 / row.share)} `);
    }
  });

  it("each gender and age group has the nine mixes and the four rare corners", () => {
    expect(N4B).toHaveLength(78);
  });
});
