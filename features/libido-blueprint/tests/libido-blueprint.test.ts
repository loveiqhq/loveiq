/**
 * Libido Blueprint: Sanjin's Checks sheet (Mia) reproduced to three decimals, the show/skip rules,
 * and the rarity table against its own rounding rule (spec v1.2, 2 Dec 2026).
 */
import { describe, expect, it } from "vitest";

import {
  ITEMS,
  invalidAnswers,
  isShown,
  pruneHidden,
  toggleC6,
  withWording,
  type Answers,
} from "@features/libido-blueprint/logic/items";
import { N4B, dialNorms, lineNorms } from "@features/libido-blueprint/logic/norms";
import {
  band,
  level,
  mixLevel,
  rarityLine,
  roundRarity,
  scoreLibidoBlueprint,
} from "@features/libido-blueprint/logic/score";

import { MIA } from "./mia";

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
  it("dial norms are the mean of women's and men's, desire lines use women's, rarity is the mean share", () => {
    expect(dialNorms("other", "18-39").acc).toEqual({
      mean: (2.45 + 2.65) / 2,
      sd: (0.39 + 0.35) / 2,
    });
    expect(lineNorms("other")).toEqual(lineNorms("women"));
    // Mia as another gender: high/high, not a rare corner. Women 18-39 7.3%, men all ages 4.8% (R4 fallback).
    expect(scoreLibidoBlueprint({ ...MIA, "INT.G": "other" }).rarity).toMatchObject({
      share: expect.closeTo(6.05),
      n: 17,
      allAges: true,
      text: "This mix is less common: about 1 in 17 people have it.",
    });
    // Sanjin's example (2 Dec): women 1 in 30, men 1 in 50 → about 1 in 40 people your age.
    expect(rarityLine((100 / 30 + 100 / 50) / 2, false, false, "people").text).toBe(
      "This mix is less common: about 1 in 40 people your age have it."
    );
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

  it("rarityLine rebuilds every N4b text: rare corners, under 10% less common, 20% or more common", () => {
    for (const row of N4B)
      expect(rarityLine(row.share, row.rareCorner, row.allAges, row.gender).text).toBe(
        row.text.replace("{women_men}", row.gender)
      );
  });

  it("each gender and age group has the nine mixes and the four rare corners", () => {
    expect(N4B).toHaveLength(78);
  });
});

describe("licensed wording joined by id (withWording)", () => {
  const sesiiLabels = ["Strongly disagree", "Disagree", "Agree", "Strongly agree"];
  const wording = new Map(
    ITEMS.filter((i) => i.licensed).map((i) => [
      i.id,
      {
        text: `text ${i.id}`,
        labels: i.scale
          ? ["low", "high"]
          : i.options!.map((_, k) => sesiiLabels[k] ?? `label ${k}`),
      },
    ])
  );

  it("fills every licensed question, its labels and its scale ends, and leaves our own items alone", () => {
    const items = withWording(ITEMS, wording);
    expect(items.find((i) => i.id === "A3.1")).toMatchObject({ text: "text A3.1", reverse: 5 });
    expect(items.find((i) => i.id === "A3.1")!.options![0]).toEqual({
      value: 1,
      label: "Strongly disagree",
    });
    expect(items.find((i) => i.id === "C.3")!.scale).toEqual({
      min: 0,
      max: 8,
      minLabel: "low",
      maxLabel: "high",
    });
    expect(items.find((i) => i.id === "INT.G")).toBe(ITEMS.find((i) => i.id === "INT.G"));
  });

  it("refuses to render with any wording missing", () => {
    const partial = new Map(wording);
    partial.delete("B2.2");
    expect(() => withWording(ITEMS, partial)).toThrow(/B2\.2/);
  });
});
