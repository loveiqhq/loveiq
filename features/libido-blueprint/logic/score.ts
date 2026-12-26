/**
 * Scores a finished Libido Blueprint: answers in, the result to store out (Sanjin's
 * "Libido-Blueprint-Survey-Spec-v1.2", sheets Scoring and Main results, rules S1 to S17 and R1 to R11).
 */
import { ITEM, hasPartner, invalidAnswers, isAdult, type Answers } from "./items";
import {
  N4B,
  ageGroup,
  dialNorms,
  itemNorm,
  lineNorms,
  type AgeGroup,
  type Gender,
  type Line,
  type MixLevel,
  type Norm,
  type Source,
} from "./norms";

export type Band = "lower_than_most" | "lower_side" | "middle" | "higher_side" | "higher_than_most";
export type Level = "less" | "same" | "more";
export type DesireStyle = "S0" | "S1" | "S2" | "S3" | "S4" | "S5";

export const BAND_LABELS: Record<Band, string> = {
  lower_than_most: "Lower than most",
  lower_side: "Lower side of usual",
  middle: "The middle",
  higher_side: "Higher side of usual",
  higher_than_most: "Higher than most",
};

const range = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}.${i + 1}`);

export const SOURCES: Record<Source, { label: string; items: readonly string[] }> = {
  A1: { label: "Your own mind", items: range("A1", 5) },
  A2: { label: "Who a partner is", items: range("A2", 5) },
  A3: { label: "Something new", items: range("A3", 4) },
  B1: { label: "Pressure in your head", items: range("B1", 8) },
  B2: { label: "Out of sync", items: range("B2", 3) },
  B3: { label: "Needing to feel safe", items: range("B3", 5) },
};
const ON: Source[] = ["A1", "A2", "A3"];
const OFF: Source[] = ["B1", "B2", "B3"];

export interface Kind {
  id: string;
  label: string;
  items: readonly string[];
}

/** R7: each source's items grouped into kinds, in the order that breaks ties (S17). B1.2 is in no kind. */
export const KINDS: Record<Source, readonly Kind[]> = {
  A1: [
    { id: "imagination", label: "Imagination", items: ["A1.1", "A1.2"] },
    { id: "words", label: "Words", items: ["A1.3"] },
    { id: "chemistry", label: "Chemistry", items: ["A1.4"] },
    { id: "closeness_touch", label: "Closeness and touch", items: ["A1.5"] },
  ],
  A2: [
    { id: "good_at", label: "What they’re good at", items: ["A2.1", "A2.2"] },
    { id: "care", label: "How they care", items: ["A2.3", "A2.5"] },
    { id: "with_others", label: "How they are with others", items: ["A2.4"] },
  ],
  A3: [
    { id: "thrill", label: "A thrill", items: ["A3.3"] },
    { id: "new_place", label: "A new place", items: ["A3.4"] },
    { id: "letting_go", label: "Letting go", items: ["A3.1", "A3.2"] },
  ],
  B1: [
    { id: "performing", label: "Worrying about performing", items: ["B1.4", "B1.8"] },
    { id: "time_pressure", label: "Time pressure", items: ["B1.6"] },
    { id: "self_conscious", label: "Feeling self-conscious", items: ["B1.3"] },
    { id: "busy_head", label: "A busy head", items: ["B1.1", "B1.7"] },
    { id: "just_right", label: "Everything has to be right", items: ["B1.5"] },
  ],
  B2: [
    { id: "where_you_stand", label: "Not knowing where you stand", items: ["B2.1"] },
    { id: "missed_signals", label: "Missed signals", items: ["B2.2"] },
    { id: "one_sided", label: "One-sidedness", items: ["B2.3"] },
  ],
  B3: [
    { id: "trust", label: "Doubts about trust", items: ["B3.4", "B3.5"] },
    { id: "where_going", label: "Uncertainty about where it’s going", items: ["B3.2", "B3.3"] },
    { id: "only_sex", label: "Feeling it’s only about sex", items: ["B3.1"] },
  ],
};

/** Standard normal CDF via erfc (Numerical Recipes, fractional error below 1.2e-7). */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const tail =
    (t *
      Math.exp(
        -x * x -
          1.26551223 +
          t *
            (1.00002368 +
              t *
                (0.37409196 +
                  t *
                    (0.09678418 +
                      t *
                        (-0.18628806 +
                          t *
                            (0.27886807 +
                              t *
                                (-1.13520398 +
                                  t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
      )) /
    2;
  return z >= 0 ? 1 - tail : tail;
}

/** S9. Comparisons use unrounded values (S12). */
export const band = (z: number): Band =>
  z < -1
    ? "lower_than_most"
    : z < -0.5
      ? "lower_side"
      : z <= 0.5
        ? "middle"
        : z <= 1
          ? "higher_side"
          : "higher_than_most";
/** S11. */
export const level = (z: number): Level => (z <= -0.5 ? "less" : z < 0.5 ? "same" : "more");
/** R3. */
export const mixLevel = (z: number): MixLevel => (z < -0.5 ? "low" : z <= 0.5 ? "middle" : "high");
/** S10: percentile = 100 Φ(z), rounded half up. */
export const percentile = (z: number): number => Math.round(100 * phi(z));
/** Half up, like ROUND in Sheets (S12, R4). The nudge stops float noise (37.4999…) from rounding a .5 down. */
const roundHalfUp = (x: number): number => Math.round(x + 1e-9);
/** R4: N in "1 in N", to the unit under 20, to 5 from 20 to 50, to 10 above 50. */
export const roundRarity = (n: number): number =>
  n < 20 ? roundHalfUp(n) : n <= 50 ? roundHalfUp(n / 5) * 5 : roundHalfUp(n / 10) * 10;

/**
 * R4: the rarity line. Rare corners read "rare"; otherwise under 10% reads "less common" and 20% or more
 * "common". The 10 and 20 cut-offs are read off N4b: the tests rebuild all 78 of its texts with this.
 */
export function rarityLine(share: number, rareCorner: boolean, allAges: boolean, who: string) {
  const n = roundRarity(100 / share);
  const whom = allAges ? who : `${who} your age`;
  const [frame, text] = rareCorner
    ? (["rare", `This mix is rare: only about 1 in ${n} ${whom} have it.`] as const)
    : share < 10
      ? (["less_common", `This mix is less common: about 1 in ${n} ${whom} have it.`] as const)
      : share < 20
        ? (["plain", `About 1 in ${n} ${whom} have this mix.`] as const)
        : ([
            "common",
            `This mix is common: about ${roundHalfUp(share / 10)} in 10 ${whom} have it.`,
          ] as const);
  return { share, n, allAges, frame, text };
}

export interface Scored {
  score: number;
  z: number;
  percentile: number;
}
export interface Banded extends Scored {
  band: Band;
  /** "N in 10 have more than you" (S10). */
  nIn10: number;
}

function scored(score: number, n: Norm): Scored {
  const z = (score - n.mean) / n.sd;
  return { score, z, percentile: percentile(z) };
}

function banded(score: number, n: Norm): Banded {
  const s = scored(score, n);
  return { ...s, band: band(s.z), nIn10: Math.round((100 - s.percentile) / 10) };
}

/** First of `keys` with the highest value: ties go to the earlier key (S17). */
function top<K>(keys: readonly K[], value: (k: K) => number): K {
  return keys.reduce((best, k) => (value(k) > value(best) ? k : best));
}

const YEARS: Record<string, number> = { "<1": 0.5, "1-3": 2, "3-5": 4, "5-10": 7, "10+": 12 };
const HEALTH = [
  "medication",
  "illness_pain",
  "pregnancy_birth",
  "hormonal",
  "arousal_trouble",
  "alcohol",
];
const LIFE = ["poor_sleep", "big_change"];

export interface KindResult {
  /** Kind score = the highest item z in the kind (R8). */
  scores: Record<string, number>;
  top: string;
  /** The next kind within 0.25 of the top one, else null (R8). */
  closeSecond: string | null;
}

export interface LibidoResult {
  normGender: Gender;
  ageGroup: AgeGroup;
  hasPartner: boolean;
  yearsTogether: number | null;
  acc: Banded;
  brk: Banded;
  sources: Record<Source, Scored & { level: Level }>;
  itemZ: Record<string, number>;
  lines: Record<Line, Banded & { level: Level }>;
  topOnSource: Source;
  topOffSource: Source;
  kinds: Record<Source, KindResult>;
  topOnKind: { source: Source; kind: string; score: number };
  topOffKind: { source: Source; kind: string; score: number };
  mix: { on: MixLevel; off: MixLevel; rareCorner: boolean };
  /** R4. Null only if N4b lacks the mix, which the tests rule out. */
  rarity: {
    share: number;
    n: number;
    allAges: boolean;
    frame: "rare" | "less_common" | "common" | "plain";
    text: string;
  } | null;
  desireStyle: DesireStyle;
  context: {
    phq2: number;
    gad2: number;
    pss4: number;
    flagPhq: boolean;
    flagGad: boolean;
    highStress: boolean;
    bothered: boolean;
    changed: boolean;
    changedRecently: boolean;
    healthTick: boolean;
    lifeTick: boolean;
    wantsLess: boolean;
    wantsMore: boolean;
    gap: boolean;
  };
}

export function scoreLibidoBlueprint(answers: Answers): LibidoResult {
  if (!isAdult(answers)) throw new Error("Under 18: the survey ends and nothing is scored (L1)");
  // The closing questions are not scored, so answers without them still score (the engine checks).
  const invalid = invalidAnswers(answers).filter((id) => ITEM.get(id)!.part !== "closing");
  if (invalid.length) throw new Error(`Missing or invalid answers: ${invalid.join(", ")}`);

  const num = (id: string) => answers[id] as number;
  const gender: Gender =
    answers["INT.G"] === "woman" ? "women" : answers["INT.G"] === "man" ? "men" : "other";
  const age = ageGroup(num("INT.A"));

  // S1: reversed SESII-W/M items first.
  const sesii = (id: string) => {
    const r = ITEM.get(id)!.reverse;
    return r ? r - num(id) : num(id);
  };

  // S2 to S5: sources, dials, their z, and item z.
  const norms = dialNorms(gender, age);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const srcScore = Object.fromEntries(
    (Object.keys(SOURCES) as Source[]).map((s) => [s, mean(SOURCES[s].items.map(sesii))])
  ) as Record<Source, number>;
  const sources = Object.fromEntries(
    (Object.keys(SOURCES) as Source[]).map((s) => {
      const r = scored(srcScore[s], norms[s]);
      return [s, { ...r, level: level(r.z) }];
    })
  ) as LibidoResult["sources"];
  const acc = banded(mean(ON.map((s) => srcScore[s])), norms.acc);
  const brk = banded(mean(OFF.map((s) => srcScore[s])), norms.brk);
  const itemZ = Object.fromEntries(
    Object.values(SOURCES)
      .flatMap((s) => s.items)
      .map((id) => {
        const n = itemNorm(id, gender, age);
        return [id, (sesii(id) - n.mean) / n.sd];
      })
  );

  // S6 to S8: desire lines. Frequency items as answered; the rest add 1. C.14 is not scored.
  const sdi = (id: string) => (["C.1", "C.2", "C.10"].includes(id) ? num(id) : num(id) + 1);
  const sum = (ids: string[]) => ids.reduce((s, id) => s + sdi(id), 0);
  const ln = lineNorms(gender);
  const line = (score: number, n: Norm) => {
    const b = banded(score, n);
    return { ...b, level: level(b.z) };
  };
  const lines = {
    P: line(sum(["C.1", "C.2", "C.3", "C.6", "C.7", "C.8", "C.9"]), ln.P),
    O: line(sum(["C.4", "C.5"]), ln.O),
    S: line(sum(["C.10", "C.11", "C.12", "C.13"]), ln.S),
  };

  // R6 to R8: top sources and kinds.
  const kinds = Object.fromEntries(
    (Object.keys(KINDS) as Source[]).map((s) => {
      const scores = Object.fromEntries(
        KINDS[s].map((k) => [k.id, Math.max(...k.items.map((id) => itemZ[id]!))])
      );
      const ids = KINDS[s].map((k) => k.id);
      const best = top(ids, (k) => scores[k]!);
      const rest = ids.filter((k) => k !== best);
      const second = top(rest, (k) => scores[k]!);
      return [
        s,
        { scores, top: best, closeSecond: scores[best]! - scores[second]! <= 0.25 ? second : null },
      ];
    })
  ) as Record<Source, KindResult>;
  const topKind = (group: Source[]) => {
    const all = group.flatMap((source) =>
      KINDS[source].map((k) => ({ source, kind: k.id, score: kinds[source].scores[k.id]! }))
    );
    return top(all, (k) => k.score);
  };

  // R3, R4: dial mix and how common it is.
  const mix = {
    on: mixLevel(acc.z),
    off: mixLevel(brk.z),
    rareCorner: Math.abs(acc.z) > 1 && Math.abs(brk.z) > 1,
  };
  // Another gender: the mean of the women's and men's shares, and "other people" in the line (L8, R4;
  // Sanjin, 19 Dec 2026, S1).
  const rows = N4B.filter(
    (r) =>
      (gender === "other" || r.gender === gender) &&
      r.age === age &&
      r.on === mix.on &&
      r.off === mix.off &&
      r.rareCorner === mix.rareCorner
  );
  const rarity = rows.length
    ? rarityLine(
        rows.reduce((sum, r) => sum + r.share, 0) / rows.length,
        mix.rareCorner,
        rows.some((r) => r.allAges),
        gender === "other" ? "other people" : gender
      )
    : null;

  // R10: how desire starts.
  const ds1 = num("DS1");
  const ds2 = num("DS2");
  const d = ds1 - ds2;
  const desireStyle: DesireStyle =
    ds1 <= 1 && ds2 <= 1
      ? "S0"
      : d >= 2
        ? "S1"
        : d === 1
          ? "S2"
          : d === 0
            ? "S3"
            : d === -1
              ? "S4"
              : "S5";

  // S13 to S16: context totals and flags. A skipped C6 counts as none, a skipped R4 as not answered (L9).
  const phq2 = num("PHQ-2.1") + num("PHQ-2.2");
  const gad2 = num("GAD-2.1") + num("GAD-2.2");
  const pss4 = num("PSS.1") + (4 - num("PSS.2")) + (4 - num("PSS.3")) + num("PSS.4");
  const c6 = (answers.C6 as readonly string[] | undefined) ?? [];
  const partner = hasPartner(answers);
  const r2 = partner ? answers.R2 : undefined;
  const wantsLess = r2 === "much_less" || r2 === "bit_less";
  const wantsMore = r2 === "bit_more" || r2 === "much_more";

  return {
    normGender: gender,
    ageGroup: age,
    hasPartner: partner,
    yearsTogether: answers["INT.S"] === "yes" ? (YEARS[answers["INT.R"] as string] ?? 5) : null,
    acc,
    brk,
    sources,
    itemZ,
    lines,
    topOnSource: top(ON, (s) => sources[s].z),
    topOffSource: top(OFF, (s) => sources[s].z),
    kinds,
    topOnKind: topKind(ON),
    topOffKind: topKind(OFF),
    mix,
    rarity,
    desireStyle,
    context: {
      phq2,
      gad2,
      pss4,
      flagPhq: phq2 >= 3,
      flagGad: gad2 >= 3,
      highStress: pss4 >= 10,
      bothered: num("D.1") >= 4,
      changed: answers.C2 !== "always",
      changedRecently: answers.C2 === "past_year",
      healthTick: c6.some((c) => HEALTH.includes(c)),
      lifeTick: c6.some((c) => LIFE.includes(c)),
      wantsLess,
      wantsMore,
      gap: wantsLess || wantsMore,
    },
  };
}
