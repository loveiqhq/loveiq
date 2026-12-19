/**
 * Libido Blueprint: Sanjin's Checks sheet (Mia) reproduced to three decimals, the show/skip rules,
 * and the rarity table against its own rounding rule (Survey Spec · Final, version 1.5, 17 Dec 2026).
 */
import { describe, expect, it } from "vitest";

import {
  ITEM,
  ITEMS,
  WHY,
  guideKey,
  invalidAnswers,
  isShown,
  optionsFor,
  pruneHidden,
  textOf,
  toggleNone,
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
  /** Questions in Parts 1 to 6, as the Flow sheet counts them: no intake, no AI questions. */
  const shown = (a: Answers) =>
    ITEMS.filter((i) => isShown(i, a) && !["intake", "ai1", "ai2", "closing"].includes(i.part))
      .length;
  const single = { ...MIA, "INT.S": "no", "INT.P": "no" };

  it("counts match the Flow sheet: 61, 65 with a partner, 67 with a partner and a gap", () => {
    expect(shown(single)).toBe(61);
    expect(shown({ ...MIA, R2: "same" })).toBe(65);
    expect(shown(MIA)).toBe(67);
  });

  it("a regular sexual partner opens Part 6, and INT.P is yes or no (L3, L4, L5)", () => {
    expect(shown({ ...single, "INT.P": "yes", R2: "same" })).toBe(65);
    expect(invalidAnswers({ ...single, "INT.P": "sometimes" })).toEqual(["INT.P"]);
    expect(invalidAnswers({ ...MIA, R2: "na" })).toEqual(["R2"]);
  });

  it("every question is required except the AI questions (L12, 9 Dec 2026)", () => {
    const optional = ITEMS.filter((i) => !i.required).map((i) => i.id);
    expect(optional).toEqual(["AI.1", "AI.1.M", "AI.2", "AI.2.M"]);
    for (const id of ["INT.R", "C6", "R4"]) {
      const { [id]: _, ...missing } = MIA;
      expect(invalidAnswers(missing)).toEqual([id]);
    }
    expect(ITEM.has("C.14")).toBe(false);
  });

  it("Mira's follow-up shows only once she has asked it, and goes with the answer it was for (L16)", () => {
    const followUp = ITEM.get("AI.1.M")!;
    expect(isShown(followUp, { ...MIA, "AI.1": "It worries me." })).toBe(false);
    const asked = { ...MIA, "AI.1": "It worries me.", "AI.1.M_question": "Where does it lead?" };
    expect(isShown(followUp, asked)).toBe(true);
    const { ["AI.1"]: _, ...skipped } = { ...asked, "AI.1.M": "Somewhere sad." };
    expect(pruneHidden(skipped)).not.toHaveProperty("AI.1.M_question");
    expect(pruneHidden(skipped)).not.toHaveProperty("AI.1.M");
  });

  it("an AI answer is text up to 500 characters, and scoring never reads it", () => {
    expect(invalidAnswers({ ...MIA, "AI.2": "x".repeat(500) })).toEqual([]);
    expect(invalidAnswers({ ...MIA, "AI.2": "x".repeat(501) })).toEqual(["AI.2"]);
    expect(invalidAnswers({ ...MIA, "AI.2": "   " })).toEqual(["AI.2"]);
    expect(scoreLibidoBlueprint({ ...MIA, "AI.1": "anything" })).toEqual(scoreLibidoBlueprint(MIA));
  });

  it("each screen has its answer line, and our own questions their guide line (Survey Spec v1.5)", () => {
    for (const i of ITEMS) {
      expect(i.format, i.id).toBeTruthy();
      // The spec gives AI questions, the age and END.1 no guide line.
      if (!i.licensed && !["ai1", "ai2"].includes(i.part) && !["INT.A", "END.1"].includes(i.id))
        expect(i.guide, i.id).toBeTruthy();
    }
    expect(WHY.intake).toBeNull();
    expect(WHY.closing).toBeNull();
    for (const part of [
      "sesii",
      "sdi2",
      "desire",
      "body",
      "lately",
      "relationship",
      "ai1",
      "ai2",
    ] as const)
      expect(WHY[part], part).toBeTruthy();
  });

  it("dots are one size except on C.9 and C.13, and Part 1 labels every dot", () => {
    const wide = ITEMS.filter((i) => i.scale && !i.scale.uniform).map((i) => i.id);
    expect(wide).toEqual(["C.9", "C.13"]);
    const wording = new Map([
      ["A2.3", { text: "Statement", labels: ["SD", "D", "A", "SA"] }],
      [guideKey("A2.3"), { text: "Go with your first reaction.", labels: null }],
    ]);
    const [a23] = withWording(
      ITEMS.filter((i) => i.id === "A2.3"),
      wording
    );
    expect(a23!.scale!.pointLabels).toEqual(["SD", "D", "A", "SA"]);
    expect(a23!.guide).toBe("Go with your first reaction.");
  });

  it("changing an answer drops what is no longer shown (L11)", () => {
    const after = pruneHidden({ ...MIA, "INT.S": "no" });
    for (const id of ["INT.R", "R1", "R2", "R3", "R4", "R5", "R6"])
      expect(after).not.toHaveProperty(id);
    expect(pruneHidden({ ...MIA, R2: "same" })).not.toHaveProperty("R3");
  });

  it('"none" clears the other C6 options and the others clear "none" (L7)', () => {
    expect(toggleNone(["poor_sleep", "alcohol"], "none")).toEqual(["none"]);
    expect(toggleNone(["none"], "poor_sleep")).toEqual(["poor_sleep"]);
  });

  it("required items cannot be skipped and under 18 ends the survey (L1, L12)", () => {
    expect(invalidAnswers(MIA)).toEqual([]);
    const { ["B1.4"]: _, ...missing } = MIA;
    expect(invalidAnswers(missing)).toEqual(["B1.4"]);
    expect(invalidAnswers({ ...MIA, "A1.1": 5 })).toEqual(["A1.1"]);
    expect(() => scoreLibidoBlueprint({ ...MIA, "INT.A": 17 })).toThrow(/Under 18/);
  });
});

describe("closing questions (Survey Spec v1.5, L12, L17, L18)", () => {
  const end6 = ITEM.get("END.6")!;
  const end7 = ITEM.get("END.7")!;
  const single = { ...MIA, "INT.S": "no", "INT.P": "no" };
  const closing = (a: Answers) =>
    ITEMS.filter((i) => i.part === "closing" && isShown(i, a)).map((i) => i.id);

  it("four in this order, END.7 skipped after “Nothing, I’m just curious” (L17)", () => {
    expect(closing(MIA)).toEqual(["END.6", "END.7", "END.1", "END.3"]);
    expect(closing({ ...MIA, "END.6": "nothing" })).toEqual(["END.6", "END.1", "END.3"]);
    expect(pruneHidden({ ...MIA, "END.6": "nothing" })).not.toHaveProperty("END.7");
    const { ["END.7"]: _, ...unrated } = MIA;
    expect(invalidAnswers(unrated)).toEqual(["END.7"]);
    expect(invalidAnswers({ ...unrated, "END.6": "nothing" })).toEqual([]);
  });

  it("END.7 names the change chosen in END.6, in men's words too (L17)", () => {
    const asked = (a: Answers) => textOf(end7, { ...MIA, ...a });
    expect(asked({ "END.6": "less_pressure" })).toBe(
      "How important is it to you to feel less pressure around sex?"
    );
    expect(asked({ "END.6": "more_desire" })).toBe(
      "How important is it to you to feel more desire?"
    );
    expect(asked({ "INT.G": "man", "END.6": "more_desire" })).toBe(
      "How important is it to you to have more sex drive?"
    );
    expect(asked({ "END.6": "match_partner" })).toBe(
      "How important is it to you to want sex about as much as your partner does?"
    );
  });

  it("the partner option shows only with a partner, and men read “Have more sex drive” (L18)", () => {
    const labels = (a: Answers) => optionsFor(end6, a).map((o) => o.label);
    expect(labels(MIA)).toEqual([
      "Feel more desire",
      "Feel less pressure around sex",
      "Want sex about as much as my partner does",
      "Understand my desire better",
      "Feel better in my body during sex",
      "Nothing, I’m just curious",
    ]);
    expect(labels(single)).not.toContain("Want sex about as much as my partner does");
    expect(labels({ ...MIA, "INT.G": "man" })[0]).toBe("Have more sex drive");
    expect(invalidAnswers({ ...single, "END.6": "match_partner" })).toEqual(["END.6"]);
    // Going back and leaving the partner drops that choice, so END.6 is asked again (L11).
    expect(pruneHidden({ ...single, "END.6": "match_partner" })).not.toHaveProperty("END.6");
  });

  it("are required, END.1 takes several answers, and scoring never needs them", () => {
    for (const id of ["END.6", "END.1", "END.3"]) {
      const { [id]: _, ...missing } = MIA;
      expect(invalidAnswers(missing)).toEqual([id]);
    }
    expect(invalidAnswers({ ...MIA, "END.1": ["guide", "ai_coach"] })).toEqual([]);
    expect(toggleNone(["guide", "ai_coach"], "none")).toEqual(["none"]);
    const scoredOnly = Object.fromEntries(
      Object.entries(MIA).filter(([id]) => !id.startsWith("END."))
    );
    expect(scoreLibidoBlueprint(scoredOnly)).toEqual(scoreLibidoBlueprint(MIA));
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

describe("another gender (L8; Sanjin, 19 Dec 2026)", () => {
  it("dial norms, desire lines and rarity are the mean of women's and men's, worded as other people", () => {
    expect(dialNorms("other", "18-39").acc).toEqual({
      mean: (2.45 + 2.65) / 2,
      sd: (0.39 + 0.35) / 2,
    });
    // Desire lines too (Sanjin, 19 Dec): partner 37.08 (10.43), other people 9.28 (3.87), on your own
    // 16.57 (8.11), his numbers rounded from the same means.
    const lines = lineNorms("other");
    for (const [line, mean, sd] of [
      ["P", 37.08, 10.43],
      ["O", 9.28, 3.87],
      ["S", 16.57, 8.11],
    ] as const) {
      expect(lines[line].mean, line).toBeCloseTo(mean, 1);
      expect(lines[line].sd, line).toBeCloseTo(sd, 1);
    }
    // Mia as another gender: high/high, not a rare corner. Women 18-39 7.3%, men all ages 4.8% (R4 fallback).
    expect(scoreLibidoBlueprint({ ...MIA, "INT.G": "other" }).rarity).toMatchObject({
      share: expect.closeTo(6.05),
      n: 17,
      allAges: true,
      text: "This mix is less common: about 1 in 17 other people have it.",
    });
    // Sanjin's example (2 Dec): women 1 in 30, men 1 in 50 → about 1 in 40 other people your age.
    expect(rarityLine((100 / 30 + 100 / 50) / 2, false, false, "other people").text).toBe(
      "This mix is less common: about 1 in 40 other people your age have it."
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
        labels:
          i.part === "sesii"
            ? sesiiLabels
            : i.scale
              ? ["low", "high"]
              : i.options!.map((_, k) => `label ${k}`),
      },
    ])
  );

  it("fills every licensed question, its labels and its scale ends, and leaves our own items alone", () => {
    const items = withWording(ITEMS, wording);
    expect(items.find((i) => i.id === "A3.1")).toMatchObject({ text: "text A3.1", reverse: 5 });
    expect(items.find((i) => i.id === "A3.1")!.scale!.pointLabels).toEqual(sesiiLabels);
    expect(items.find((i) => i.id === "C.3")!.scale).toEqual({
      min: 0,
      max: 8,
      uniform: true,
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
