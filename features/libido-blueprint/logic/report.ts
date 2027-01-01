/**
 * The Libido Blueprint report: a person's scores and answers in, every result, reason and report text
 * out. A line-by-line port of Sanjin's reference engine (Engine · Final, engine.py, 18 Dec 2026), which
 * follows Manual · Final and Text Library · Final; `expected/` in that zip is the answer key.
 *
 * The report texts (the Text Library's Blocks and Rarity table) are not in this public repo: they come
 * in as `ReportTexts` from the private `libido_blueprint_text` table. The engine itself never touches a
 * database or a model, so the same function runs on the server and in the checks.
 */
import { hasPartner, type Answers } from "./items";
import type { DesireStyle, LibidoResult } from "./score";

export type Z = "ACC" | "BRK" | "A1" | "A2" | "A3" | "B1" | "B2" | "B3" | "P" | "O" | "S";
type Src = "A1" | "A2" | "A3" | "B1" | "B2" | "B3";
type L3 = "low" | "middle" | "high";

/** One person's input to the engine (engine.py's profile), in the survey's own answer codes. */
export interface EngineProfile {
  /** W, M, or O for another gender (texts say "people" and use the women's version). */
  gender: "W" | "M" | "O";
  age: number;
  partner: boolean;
  /** Years together in a relationship (INT.R), null without a relationship. */
  years: number | null;
  z: Record<Z, number>;
  /** Item z of every SESII-W/M statement (reversals applied). */
  items: Readonly<Record<string, number>>;
  style: DesireStyle;
  C1: string;
  C2: string;
  C6: readonly string[];
  C7: number;
  D1item: number | null;
  PHQ2: number;
  GAD2: number;
  PSS4: number;
  G1: number;
  G2: number;
  G3: string;
  /** Part 6, with a partner only. R3 and R4 are null when the person wants sex as much as the partner. */
  R: {
    R1: number;
    R2: string;
    R3: number | null;
    R4: string | null;
    R5: string;
    R6: string;
  } | null;
}

/** A Text Library row: the women's text, and the men's where it differs (a cell in brackets is a note). */
export interface TextRow {
  w: string;
  m?: string | null;
  /** Another gender's version, where the row has one (a `:people` key; S1, 19 Dec 2026). */
  o?: string | null;
}
/** A Rarity table row (key `Women|18-39|low/middle`): its share in % and its text. */
export interface RarityRow {
  share: number;
  text: string;
}
/** One row of the Text Library's Evidence sheet: its id, the citation and where it is used. */
export interface EvidenceRow {
  id: string;
  source: string;
  usedIn: string;
}
export interface ReportTexts {
  blocks: ReadonlyMap<string, TextRow>;
  rarity: ReadonlyMap<string, RarityRow>;
  /** The Evidence sheet in its own order (story 16's sources); absent where no rows were loaded. */
  evidence?: readonly EvidenceRow[];
  /** The Evidence column of the myths' TRUE blocks, by block id ("E-M2-1 · E-M2-3 (W)"). */
  mythEvidence?: ReadonlyMap<string, string>;
}

// ---------- tables (engine.py) ----------

/** kind name: [source, items, block key, short phrase, verb] */
type KindRow = readonly [Src, readonly string[], string, string, "get" | "draw" | null];
export const TURN_ON: Readonly<Record<string, KindRow>> = {
  "Your imagination": ["A1", ["A1.1", "A1.2"], "IMAG", "a passing thought or fantasy", "get"],
  Words: ["A1", ["A1.3"], "WORDS", "hearing that you’re wanted", "get"],
  Chemistry: ["A1", ["A1.4"], "CHEM", "that pull when someone catches your eye", "get"],
  "Closeness and touch": ["A1", ["A1.5"], "TOUCH", "being held and touched", "get"],
  "What they’re good at": [
    "A2",
    ["A2.1", "A2.2"],
    "SKILL",
    "seeing a partner at their best",
    "draw",
  ],
  "How they care": ["A2", ["A2.3", "A2.5"], "CARE", "being looked after", "draw"],
  "How they are with others": [
    "A2",
    ["A2.4"],
    "OTHERS",
    "how they shine around other people",
    "draw",
  ],
  "A thrill": ["A3", ["A3.3"], "THRILL", "a little risk", "get"],
  "A new place": ["A3", ["A3.4"], "PLACE", "somewhere new", "get"],
  "Letting go": ["A3", ["A3.1", "A3.2"], "LETGO", "letting go of who might see or hear", "get"],
};
/** Short phrases written so a close-second line never repeats a name or a word (engine.py). */
export const TURN_OFF: Readonly<Record<string, KindRow>> = {
  "Worrying about performing": [
    "B1",
    ["B1.4", "B1.8"],
    "PERF",
    "worrying whether you’ll please a partner",
    null,
  ],
  "Time pressure": ["B1", ["B1.6"], "TIME", "feeling rushed to get there", null],
  "Feeling self-conscious": ["B1", ["B1.3"], "SELF", "thoughts about how you look", null],
  "A busy head": ["B1", ["B1.1", "B1.7"], "BUSY", "a head that won’t switch off", null],
  "Everything has to be right": ["B1", ["B1.5"], "RIGHT", "a moment that isn’t quite right", null],
  "Not knowing where you stand": [
    "B2",
    ["B2.1"],
    "STAND",
    "not knowing what a partner wants",
    null,
  ],
  "Missed signals": ["B2", ["B2.2"], "MISSED", "being rushed before you’re ready", null],
  "One-sidedness": ["B2", ["B2.3"], "ONESIDE", "sex that feels one-sided", null],
  "Doubts about trust": ["B3", ["B3.4", "B3.5"], "TRUST", "the fear of getting hurt", null],
  "Uncertainty about where it’s going": [
    "B3",
    ["B3.2", "B3.3"],
    "WHERE",
    "not knowing what you are to each other",
    null,
  ],
  "Feeling it’s only about sex": [
    "B3",
    ["B3.1"],
    "ONLYSEX",
    "being wanted just for your body",
    null,
  ],
};
export const SRC_NAME: Readonly<Record<Src, string>> = {
  A1: "Your own mind",
  A2: "Who a partner is",
  A3: "Something new",
  B1: "Pressure in your head",
  B2: "Out of sync",
  B3: "Needing to feel safe",
};
export const SRC_KEY: Readonly<Record<Src, string>> = {
  A1: "MIND",
  A2: "PARTNER",
  A3: "NEW",
  B1: "HEAD",
  B2: "SYNC",
  B3: "SAFE",
};
const LINK_PAIRS: ReadonlyMap<string, string> = new Map([
  ["Closeness and touch|Feeling self-conscious", "C08-LINK-TOUCH-SELF"],
  ["Closeness and touch|Time pressure", "C08-LINK-TOUCH-TIME"],
  ["Words|Missed signals", "C08-LINK-WORDS-MISSED"],
  ["How they care|Doubts about trust", "C08-LINK-CARE-TRUST"],
  ["Your imagination|A busy head", "C08-LINK-IMAG-BUSY"],
  ["A thrill|Doubts about trust", "C08-LINK-NEW-TRUST"],
  ["A new place|Doubts about trust", "C08-LINK-NEW-TRUST"],
]);
/** C6 answers that count as health (engine.py HEALTH), in the survey's codes. */
const HEALTH = new Set([
  "medication",
  "illness_pain",
  "pregnancy_birth",
  "hormonal",
  "arousal_trouble",
  "alcohol",
]);

export type Reason =
  | "D0"
  | "D1"
  | "D2"
  | "D3"
  | "D4"
  | "D5"
  | "D6"
  | "D7"
  | "D8"
  | "D9"
  | "D10"
  | "D11"
  | "D12"
  | "D13"
  | "D16"
  | "D17"
  | "D18";
export const REASON_NAMES: Readonly<Record<Reason, string>> = {
  D1: "Watching instead of feeling",
  D17: "Pressure to perform",
  D2: "Time pressure",
  D3: "Desire that follows",
  D18: "Desire that feels wrong",
  D16: "Ready when someone’s there",
  D4: "Sex as something you owe",
  D5: "Not feeling met",
  D6: "Desire that waits for safety",
  D7: "Familiar, not faded",
  D8: "Distance between you",
  D9: "Running on empty",
  D10: "How you’ve been feeling",
  D11: "Your body may need a check",
  D12: "A naturally quieter desire",
  D13: "Wanting more, finding a pace",
  D0: "Desire that keeps going",
};
type Group = "Mind" | "Between" | "Life" | "Who";
const GROUP: Readonly<Partial<Record<Reason, Group>>> = {
  D1: "Mind",
  D17: "Mind",
  D2: "Mind",
  D3: "Mind",
  D18: "Mind",
  D16: "Between",
  D4: "Between",
  D5: "Between",
  D6: "Between",
  D7: "Between",
  D8: "Between",
  D9: "Life",
  D10: "Life",
  D11: "Life",
  D12: "Who",
  D13: "Who",
};
/** The last tie-break (Manual 7.2). */
const ORDER: readonly Reason[] = [
  "D1",
  "D17",
  "D2",
  "D3",
  "D18",
  "D16",
  "D4",
  "D5",
  "D6",
  "D7",
  "D8",
  "D9",
  "D12",
  "D13",
];
/** The product per reason (engine.py GUIDE). */
const GUIDE: Readonly<Partial<Record<Reason, string>>> = {
  D1: "Body Confidence in Sex",
  D3: "Novelty and Play in Sex",
  D5: "Novelty and Play in Sex",
  D7: "Novelty and Play in Sex",
  D13: "Novelty and Play in Sex",
  D0: "Novelty and Play in Sex",
  D17: "Mira, our AI coach",
  D2: "Mira, our AI coach",
};

// ---------- helpers ----------

/** Standard normal CDF via erfc (Numerical Recipes, fractional error below 1.2e-7), as score.ts. */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const poly =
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
                            t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))));
  const tail = (t * Math.exp(poly)) / 2;
  return z >= 0 ? 1 - tail : tail;
}
/** Half up (Manual 3.1). */
const rhu = (x: number): number => Math.floor(x + 0.5);
export const pct = (z: number): number => rhu(100 * phi(z));
/** Python's round(x, 3), half to even on exact ties: how the engine stores its signals. */
function round3(x: number): number {
  const s = x * 1000;
  const f = Math.floor(s);
  const r = Math.abs(s - f - 0.5) < 1e-9 ? (f % 2 === 0 ? f : f + 1) : Math.round(s);
  return r / 1000 + 0; // + 0 turns -0 into 0
}
const band3 = (z: number): L3 => (z < -0.5 ? "low" : z > 0.5 ? "high" : "middle");
const level3 = (z: number): L3 => (z <= -0.5 ? "low" : z >= 0.5 ? "high" : "middle");
function band5i(z: number): number {
  if (z < -1) return 0;
  if (z < -0.5) return 1;
  if (z <= 0.5) return 2;
  if (z <= 1) return 3;
  return 4;
}
const BAND5 = ["Less than most", "Slightly less", "Average", "Slightly more", "More than most"];
const ageGroup = (a: number) => (a < 40 ? "18-39" : a < 55 ? "40-54" : "55+");
/** Manual 2.1 and 7.1: under 1 = 0.5, 1 to 3 = 2, 3 to 5 = 4, 5 to 10 = 7, 10+ = 12, missing = 5. */
function yearsCat(y: number | null): number {
  if (y === null) return 5;
  if (y < 1) return 0.5;
  if (y < 3) return 2;
  if (y < 5) return 4;
  if (y < 10) return 7;
  return 12;
}
function wants(R: EngineProfile["R"]): "less" | "more" | "same" | null {
  if (!R) return null;
  const v = R.R2;
  return v.includes("less")
    ? "less"
    : v.includes("more")
      ? "more"
      : v.includes("same")
        ? "same"
        : null;
}
const gte = (v: number | null | undefined, n: number) => typeof v === "number" && v >= n;
const replaceAll = (s: string, a: string, b: string) => s.split(a).join(b);
/** For a reader without a partner: "your partner" reads "a partner" (the Manual's chapter 4 rule). */
export const forSingles = (t: string): string =>
  replaceAll(replaceAll(t, "your partner", "a partner"), "Your partner", "A partner");
function joinAnd(xs: readonly string[]): string {
  if (xs.length === 1) return xs[0]!;
  if (xs.length === 2) return `${xs[0]} and ${xs[1]}`;
  return `${xs.slice(0, -1).join(", ")}, and ${xs[xs.length - 1]}`;
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const low1 = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

type Vars = Readonly<Record<string, string | number>>;

/** Another gender is compared with women and men together: "other people" (Sanjin, 19 Dec 2026, S1). */
const peopleWord = (g: EngineProfile["gender"]) =>
  g === "W" ? "women" : g === "M" ? "men" : "other people";

/**
 * One Text Library row for this person: the men's version where it differs (a cell in brackets is a
 * note, not a text), {women_men} filled, then the placeholders. Throws on a missing row.
 */
export function resolveText(
  gender: EngineProfile["gender"],
  texts: ReportTexts,
  id: string,
  vars: Vars = {}
): string {
  const row = texts.blocks.get(id);
  if (!row) throw new Error(`Libido Blueprint text missing: ${id}`);
  let t = row.w;
  if (gender === "M" && row.m && !row.m.startsWith("(")) t = row.m;
  if (gender === "O" && row.o && !row.o.startsWith("(")) t = row.o;
  t = replaceAll(t, "{women_men}", peopleWord(gender));
  for (const [k, v] of Object.entries(vars)) t = replaceAll(t, `{${k}}`, String(v));
  return t;
}

/** One person's report, every text filled in (engine.py's `rep`, with the same keys). */
/** The research rows chapter 3 shows for a desire style (C03-RES-L1 to L6), as run.py and gen.py pick them. */
export function stylePool(P: Pick<EngineProfile, "style" | "gender">): string[] {
  return {
    S1: ["L4", "L1"],
    S2: ["L4", "L2"],
    S3: ["L1", "L2"],
    S4: ["L3", "L2"],
    S5: ["L1", "L3"],
    S0: P.gender === "W" ? ["L5", "L6"] : ["L5", "L2"],
  }[P.style];
}

export function buildReport(P: EngineProfile, texts: ReportTexts) {
  const people = peopleWord(P.gender);
  // D13 has two kinds of readers: a gap with the partner, or a desire that feels too high to
  // themselves. The second kind reads the rows marked ":high", once those are loaded (S9 a).
  const gap13 = P.partner && wants(P.R) === "more" && gte(P.R?.R3, 3);
  const high13 = !gap13 && texts.blocks.has("C09-D13-WH:high");
  const T = (id: string, vars: Vars = {}): string => {
    // Without a partner, a row marked ":single" stands in for the couple's (S9 d).
    const own = [high13 && `${id}:high`, !P.partner && `${id}:single`].find(
      (k) => k && texts.blocks.has(k)
    );
    const t = resolveText(P.gender, texts, own || id, vars);
    return P.partner ? t : forSingles(t);
  };

  // ---------- scores to results (engine.py score) ----------
  const z = P.z;
  const iz = (k: string) => P.items[k] ?? 0;
  const kinds = (table: Readonly<Record<string, KindRow>>, src: Src): [number, string][] => {
    const names = Object.keys(table).filter((k) => table[k]![0] === src);
    return names
      .map((k): [number, string] => [Math.max(...table[k]![1].map(iz)), k])
      .sort((a, b) => b[0] - a[0] || names.indexOf(a[1]) - names.indexOf(b[1]));
  };
  const K: Record<Src, [number, string][]> = {
    A1: kinds(TURN_ON, "A1"),
    A2: kinds(TURN_ON, "A2"),
    A3: kinds(TURN_ON, "A3"),
    B1: kinds(TURN_OFF, "B1"),
    B2: kinds(TURN_OFF, "B2"),
    B3: kinds(TURN_OFF, "B3"),
  };
  // Python's sorted is stable: equal z keep the source order.
  const bySize = (ss: Src[]) => [...ss].sort((a, b) => z[b] - z[a]);
  const onSources = bySize(["A1", "A2", "A3"]);
  const offSources = bySize(["B1", "B2", "B3"]);
  // Python's max over (score, name): a tie on the score goes to the later name.
  const best = (ss: Src[]) =>
    ss
      .map((s) => K[s][0]!)
      .reduce((m, x) => (x[0] > m[0] || (x[0] === m[0] && x[1] > m[1]) ? x : m));
  const topOnKind = best(["A1", "A2", "A3"])[1];
  const topOffKind = best(["B1", "B2", "B3"])[1];
  const topOnSrc = onSources[0]!;
  const topOffSrc = offSources[0]!;
  const topsrcOnKind = K[topOnSrc][0]![1];
  const z5 = ["ACC", "BRK", "P", "O", "S"] as const;
  const pssHigh = P.PSS4 >= 10;
  const health = P.C6.filter((c) => HEALTH.has(c));
  const lifeSignals: [string, boolean][] = [
    ["stress", pssHigh],
    ["sleep", P.C6.includes("poor_sleep")],
    ["change", P.C6.includes("big_change")],
    ["busy", Math.max(iz("B1.1"), iz("B1.7")) >= 1],
  ];
  const life = lifeSignals.filter(([, ok]) => ok).map(([x]) => x);
  const results = {
    agegroup: ageGroup(P.age),
    pct: Object.fromEntries(Object.entries(z).map(([k, v]) => [k, pct(v)])),
    band3: Object.fromEntries(z5.map((k) => [k, band3(z[k])])),
    band5: Object.fromEntries(z5.map((k) => [k, BAND5[band5i(z[k])]!])),
    kinds: K,
    on_sources: onSources,
    off_sources: offSources,
    top_on_src: topOnSrc,
    top_off_src: topOffSrc,
    top_on_kind: topOnKind,
    top_off_kind: topOffKind,
    topsrc_on_kind: topsrcOnKind,
    topsrc_off_kind: K[topOffSrc][0]![1],
    level3: Object.fromEntries(
      (["A1", "A2", "A3", "B1", "B2", "B3", "P", "O", "S"] as const).map((k) => [k, level3(z[k])])
    ),
    band5i: Object.fromEntries(z5.map((k) => [k, band5i(z[k])])),
    years_cat: P.partner ? yearsCat(P.years) : null,
    pss_high: pssHigh,
    health,
    life,
  };

  // ---------- reasons (Manual 7) ----------
  const R = P.R;
  const partner = P.partner;
  const { P: Pz, O: Oz, S: Sz, ACC, BRK } = z;
  const w = wants(R);
  const yrs = yearsCat(P.years);
  const fire: Partial<Record<Reason, { strength: 1 | 2; signal: number }>> = {};
  const add = (code: Reason, ok: boolean, clearly: boolean, signal: number) => {
    if (ok) fire[code] = { strength: clearly ? 2 : 1, signal: round3(signal) };
  };
  const responsive = P.style === "S4" || P.style === "S5";
  add(
    "D1",
    iz("B1.3") >= 1 && (P.C7 >= 2 || Pz <= -0.5),
    P.C7 >= 3 || iz("B1.3") >= 1.5,
    iz("B1.3") - 1
  );
  const perf = Math.max(iz("B1.4"), iz("B1.8"));
  add(
    "D17",
    perf >= 1 &&
      (topOffSrc === "B1" || BRK >= 0.5) &&
      (Pz <= -0.5 || Sz <= -0.5 || P.C1 === "too_low"),
    perf >= 1.5 || topOffKind === "Worrying about performing",
    perf - 1
  );
  add(
    "D2",
    iz("B1.6") >= 1 && (topsrcOnKind === "Closeness and touch" || responsive),
    ACC <= -0.5 || iz("B1.6") >= 1.5,
    iz("B1.6") - 1
  );
  add(
    "D3",
    responsive && (P.C1 === "too_low" || (P.D1item ?? 0) >= 4) && BRK < 0.5,
    ACC <= -0.5 || Pz <= -0.5,
    Math.max(-0.5 - ACC, -0.5 - Pz, 0)
  );
  add(
    "D18",
    (P.G1 >= 3 || P.G2 >= 3) && (Sz <= -0.5 || z.B1 >= 0.5),
    (P.G1 >= 3 && P.G2 >= 3) || P.G3 === "negative" || P.G3 === "not_talked" || Sz <= -1,
    Math.max(-0.5 - Sz, z.B1 - 0.5)
  );
  add("D16", !partner && Pz <= -0.5 && Sz > -0.5, Oz > -0.5, -0.5 - Pz);
  if (partner && R) {
    add(
      "D4",
      w === "less" && gte(R.R3, 3) && (Pz <= -0.5 || BRK >= 0.5),
      R.R4 === "sometimes" || R.R4 === "often",
      Math.max(-0.5 - Pz, BRK - 0.5)
    );
    add(
      "D5",
      topOffSrc === "B2" &&
        (Pz <= -0.5 || R.R1 <= 3 || topsrcOnKind === "Words" || topsrcOnKind === "How they care"),
      K.B2[0]![1] === "Missed signals",
      z.B2
    );
    add(
      "D6",
      topOffSrc === "B3" && (Pz <= -0.5 || R.R1 <= 3 || yrs < 1 || R.R6 === "a_lot"),
      K.B3[0]![1] === "Doubts about trust",
      z.B3
    );
    add(
      "D7",
      (Pz <= -0.5 || Oz - Pz >= 1) && (yrs >= 3 || topOnSrc === "A3") && P.C2 !== "always",
      R.R1 >= 4,
      Math.max(-0.5 - Pz, Oz - Pz - 1)
    );
    const n8 = [R.R1 <= 2, R.R5 === "often", R.R6 === "a_lot"].filter(Boolean).length;
    add("D8", Pz <= -0.5 && n8 >= 1, n8 >= 2 || gte(R.R3, 4), -0.5 - Pz);
  } else {
    add(
      "D5",
      topOffSrc === "B2" &&
        ((Pz <= -0.5 && z.B2 >= 0.5) ||
          topsrcOnKind === "Words" ||
          topsrcOnKind === "How they care"),
      K.B2[0]![1] === "Missed signals",
      z.B2
    );
    add(
      "D6",
      topOffSrc === "B3" && Pz <= -0.5 && z.B3 >= 0.5,
      K.B3[0]![1] === "Doubts about trust",
      z.B3
    );
  }
  add(
    "D9",
    life.length >= 1 && Pz <= -0.5 && Sz <= -0.5 && P.C2 !== "always",
    life.length >= 2,
    -0.5 - Math.max(Pz, Sz)
  );
  add(
    "D10",
    (P.PHQ2 >= 3 || P.GAD2 >= 3) && Math.min(Pz, Sz, Oz) <= -0.5,
    (Pz <= -0.5 && Sz <= -0.5) || P.C2 !== "always",
    0
  );
  add(
    "D11",
    health.length >= 1 && ((Pz <= -0.5 && Sz <= -0.5) || (P.C2 === "past_year" && Pz <= -0.5)),
    P.C2 === "past_year",
    0
  );
  add(
    "D12",
    P.C2 === "always" && Pz <= -0.5 && Sz <= -0.5,
    P.C1 === "about_right",
    -0.5 - Math.max(Pz, Sz)
  );
  add(
    "D13",
    (Pz >= 0.5 || Sz >= 0.5) && (gap13 || P.C1 === "too_high"),
    !!R && gte(R.R3, 4),
    Math.max(Pz, Sz) - 0.5
  );
  const regularFired = (Object.keys(fire) as Reason[])
    .filter((c) => c !== "D10" && c !== "D11")
    .sort(
      (a, b) =>
        fire[b]!.strength - fire[a]!.strength ||
        fire[b]!.signal - fire[a]!.signal ||
        ORDER.indexOf(a) - ORDER.indexOf(b)
    );
  const safety = (["D10", "D11"] as const).filter((c) => fire[c]);
  const cap = Math.min(safety.length ? 4 - safety.length : 3, 3);
  let shown: Reason[] = [];
  const perGroup: Partial<Record<Group, number>> = {};
  for (const c of regularFired) {
    const g = GROUP[c]!;
    if ((perGroup[g] ?? 0) >= 2) continue;
    if (shown.length >= cap) break;
    shown.push(c);
    perGroup[g] = (perGroup[g] ?? 0) + 1;
  }
  shown = [...shown, ...safety];
  if (!shown.length) shown = ["D0"];
  const onlyD0 = shown.length === 1 && shown[0] === "D0";
  const has = (c: Reason) => shown.includes(c);

  // ---------- chapter 2 ----------
  const styleCard = responsive
    ? "Responsive"
    : P.style === "S1" || P.style === "S2"
      ? "Spontaneous"
      : P.style === "S3"
        ? "Both"
        : "Neither";
  const ageLabel = { "18-39": "18 to 39", "40-54": "40 to 54", "55+": "55 and over" }[
    results.agegroup
  ];
  const ch2 = {
    style_card: styleCard,
    on_rank: onSources.map((s) => [s, SRC_NAME[s], z[s], pct(z[s])] as const),
    off_rank: offSources.map((s) => [s, SRC_NAME[s], z[s], pct(z[s])] as const),
    norm_label: `Compared with ${people} aged ${ageLabel}`,
  };

  // ---------- chapter 3 ----------
  const mix = band3(ACC)[0]!.toUpperCase() + band3(BRK)[0]!.toUpperCase();
  const st = P.style;
  const pool = stylePool(P);
  const rar = rarity(P, results.agegroup, texts, people);
  const ch3 = {
    head: T(`C03-HEAD-${st}`),
    dial: T(`C03-DIAL-${mix}`),
    key: T(`C03-KEY-${mix}`),
    rarity: rar.text,
    rarity_key: rar.key,
    style_line: T(`C03-STYLE-${st}`),
    card_spon: T("C03-CARD-SPON"),
    card_resp: T("C03-CARD-RESP"),
    highlight: styleCard,
    expl: T(`C03-EXPL-${st}`),
    research: pool.map((l) => T(`C03-RES-${l}`)),
    pointer: T(`C03-PTR-${st}`),
    tip: T(`C03-TIP-${st === "S2" || st === "S3" || st === "S4" ? "BOTH" : st}`),
  };

  // ---------- chapter 4 ----------
  const pt = pattern(z);
  const head = T(`C04-HEAD-P${pt}`);
  const pb = (["low", "low", "middle", "high", "high"] as const)[band5i(Pz)]!;
  // "10 in 10" can't be right (Fatih's fix list, item 5): the count stops at 9.
  const nIn10 = (zz: number) => Math.min(9, zz < 0 ? rhu((100 - pct(zz)) / 10) : rhu(pct(zz) / 10));
  let num =
    pb === "low"
      ? T("C04-NUM-LOW", { N: nIn10(Pz) })
      : pb === "high"
        ? T("C04-NUM-HIGH", { N: nIn10(Pz) })
        : T("C04-NUM-MID");
  const lvl = (zz: number) =>
    T({ low: "C04-LVL-LOW", middle: "C04-LVL-MID", high: "C04-LVL-HIGH" }[level3(zz)]);
  const lo = level3(Oz);
  const ls = level3(Sz);
  let others: string;
  if (pb === "middle" && lo === "middle" && ls === "middle") {
    num = T("C04-NUM-ALL-MID");
    others = "";
  } else {
    const too = (l: L3, zz: number) => (l === pb ? T("C04-LVL-TOO", { level: lvl(zz) }) : lvl(zz));
    if (lo === ls) others = T("C04-OTHERS-SAME", { level: too(lo, Oz) });
    else {
      const lsTxt = ls === pb ? `it’s ${too(ls, Sz)}` : lvl(Sz);
      others = T("C04-OTHERS-DIFF", { level_others: too(lo, Oz), level_solo: lsTxt });
    }
  }
  const chgId = new Map([
    ["always", "C04-CHG-ALWAYS"],
    ["past_year", "C04-CHG-YEAR"],
    ["longer_ago", "C04-CHG-LONGER"],
  ]);
  let gap: string | null = null;
  if (partner && R) {
    const ab = R.R2.includes("much") ? "much" : "a bit";
    if (w === "less" && (R.R4 === "sometimes" || R.R4 === "often")) gap = T("C04-GAP-PEACE");
    else if (w === "less" && gte(R.R3, 3)) gap = T("C04-GAP-LESS-T", { a_bit_much: ab });
    else if (w === "less") gap = T("C04-GAP-LESS", { a_bit_much: ab });
    else if (w === "more" && gte(R.R3, 3)) gap = T("C04-GAP-MORE-T", { a_bit_much: ab });
    else if (w === "more") gap = T("C04-GAP-MORE", { a_bit_much: ab });
    else if (w === "same" && Pz <= -0.5) gap = T("C04-GAP-SAME-LOW");
  }
  let rel: string | null = null;
  if (partner && R && Pz <= -0.5) {
    if (R.R1 <= 2) rel = T("C04-REL-UNHAPPY");
    else if (R.R1 === 3) rel = T("C04-REL-MIXED");
    else if (yearsCat(P.years) < 1) rel = T("C04-REL-NEW");
    else rel = T("C04-REL-HAPPY");
  }
  const ch4 = {
    pattern: pt,
    head,
    normal_q: T("C04-NORMAL-Q"),
    normal_a: T("C04-NORMAL-A"),
    num,
    others,
    changed: T(chgId.get(P.C2)!),
    love: partner && pb === "low" ? T("C04-LOVE") : null,
    myth: pickMyth(P, topOffSrc, T),
    gap,
    rel,
    bridge: T(onlyD0 ? "C04-BRIDGE-D0" : "C04-BRIDGE-REASONS"),
  };

  // ---------- chapter 5 ----------
  const line = (id: string) => T(id, { prefix: "{prefix}" });
  let lines = shown.map((c) => line(`C05-LINE-${c}`));
  if (!onlyD0) {
    if (lines.length < 3) lines.push(line("C05-LINE-FILL-OFF"));
    if (lines.length < 3) lines.push(line("C05-LINE-FILL-ON"));
  } else lines.push(line("C05-LINE-FILL-OFF"), line("C05-LINE-FILL-ON"));
  const pre =
    lines.length === 3 ? ["One", "Another", "And one"] : ["One", "Another", "A third", "And one"];
  lines = lines.slice(0, pre.length).map((l, i) => replaceAll(l, "{prefix}", pre[i]!));
  const ch5 = {
    head: T(onlyD0 ? "C05-HEAD-D0" : "C05-HEAD-REASONS"),
    intro: T(onlyD0 ? "C05-INTRO-D0" : "C05-INTRO-REASONS"),
    lines,
    close: T("C05-CLOSE"),
  };

  // ---------- chapters 7 and 8 ----------
  const kindText = (
    src: Src,
    overallTop: string,
    table: Readonly<Record<string, KindRow>>,
    prefix: "C07" | "C08"
  ): [string, string, string | null] => {
    const [s1, k1] = K[src][0]!;
    const [s2, k2] = K[src][1]!;
    const top = k1 === overallTop;
    const scored = (k: string) => table[k]![1].some((i) => i in P.items);
    if (
      s1 - s2 <= 0.25 + 1e-9 &&
      k1 !== "Letting go" &&
      k2 !== "Letting go" &&
      scored(k1) &&
      scored(k2)
    ) {
      const end = top ? "more than anything else" : "most";
      const verb =
        prefix === "C08"
          ? "turn you off"
          : table[k1]![4] === "draw"
            ? "draw you in"
            : "get you going";
      return [
        `**${k1}**, with ${low1(k2)} a close second. ${cap1(table[k1]![3])}, and ${table[k2]![3]}, ${verb} ${end}.`,
        k1,
        k2,
      ];
    }
    const key = table[k1]![2];
    if (key === "LETGO") return [T("C07-KIND-LETGO"), k1, null];
    return [T(`${prefix}-KIND-${key}${top ? "-TOP" : ""}`), k1, null];
  };
  const boxes = (srcs: Src[], table: Readonly<Record<string, KindRow>>, prefix: "C07" | "C08") =>
    srcs.map((s, i) => {
      const bl = { middle: "SAME", low: "LESS", high: "MORE" }[level3(z[s])];
      const [kt, k1, k2] = kindText(s, prefix === "C07" ? topOnKind : topOffKind, table, prefix);
      let ptr: string;
      if (prefix === "C07") {
        ptr = s === "A1" ? T(`C07-PTR-MIND-${table[k1]![2]}`) : T(`C07-PTR-${SRC_KEY[s]}`);
      } else {
        ptr = T(`C08-PTR-${SRC_KEY[s]}`);
        const link = i === 0 ? LINK_PAIRS.get(`${topOnKind}|${topOffKind}`) : undefined;
        if (link) ptr = T(link);
      }
      return {
        src: s,
        name: SRC_NAME[s],
        z: z[s],
        pct: pct(z[s]),
        band: level3(z[s]),
        src_line: T(`${prefix}-SRC-${SRC_KEY[s]}-${bl}`),
        kind_text: kt,
        kind: k1,
        second: k2,
        research: [1, 2].map((n) => T(`${prefix}-RES-${SRC_KEY[s]}-${n}`)),
        pointer: ptr,
      };
    });
  const ch7 = {
    head: T("C07-HEAD"),
    intro: T("C07-INTRO"),
    boxes: boxes(onSources, TURN_ON, "C07"),
  };
  const ch8 = {
    head: T("C08-HEAD"),
    intro: T("C08-INTRO"),
    boxes: boxes(offSources, TURN_OFF, "C08"),
  };

  // ---------- reason pages ----------
  const SLOTS = ["WH", "MTR", "WI", "WHY", "R1", "R2", "NUDGE", "HR", "PROD"] as const;
  const reasonPages = shown.map((c) => {
    const g: Record<string, string> = Object.fromEntries(SLOTS.map((k) => [k, T(`C09-${c}-${k}`)]));
    if (c === "D7") g.DIAG = T("C09-D7-DIAG");
    if (c === "D8") {
      // One library cell holds both: "Partly: … Clearly: …".
      const [partly = "", clearly = ""] = T("C09-D8-PROD").split(" Clearly: ");
      g.PROD = fire.D8!.strength === 1 ? partly.replace("Partly: ", "") : clearly;
    }
    const strong = c === "D13" && high13;
    // Nothing of ours fits these readers: the page and "Your next step" lead to the other assessments.
    if (strong || (!partner && (c === "D0" || c === "D5"))) g.PROD = "";
    const f = fire[c];
    return {
      code: c,
      name: strong
        ? `A strong ${P.gender === "M" ? "sex drive" : "desire"}, finding a pace`
        : REASON_NAMES[c],
      texts: g,
      meter: f ? (f.strength === 2 ? "High" : "Medium") : null,
      safety: c === "D10" || c === "D11",
      strength: f?.strength ?? null,
      // Its own page has its own studies (sources.ts).
      ...(strong && { high: true }),
    };
  });

  // ---------- chapter 12 ----------
  const ro: string[] = [];
  if ((Sz >= -0.5 || Oz >= -0.5) && !has("D12")) ro.push("C12-RO-LIBIDO");
  if (!health.length && Sz >= -0.5 && !has("D11")) ro.push("C12-RO-BODY");
  if (P.PHQ2 <= 1 && P.GAD2 <= 1 && !has("D10")) ro.push("C12-RO-MOOD");
  if (
    partner &&
    R &&
    R.R1 >= 4 &&
    R.R5 !== "often" &&
    R.R6 !== "a_lot" &&
    !(["D8", "D6", "D5", "D4"] as const).some(has)
  )
    ro.push("C12-RO-REL");
  if (!pssHigh && !P.C6.includes("poor_sleep") && !P.C6.includes("big_change") && !has("D9"))
    ro.push("C12-RO-STRESS");
  const ruledOut = ro.slice(0, 4);
  const word = (n: number) => ({ 2: "two", 3: "three", 4: "four" })[n] ?? "";
  const ph = (c: Reason) => {
    if (c !== "D13") return T(`C12-PH-${c}`);
    return T(gap13 ? "C12-PH-D13-GAP" : "C12-PH-D13-HIGH");
  };
  const close12 = () => {
    const reg = shown.filter((c) => c !== "D10" && c !== "D11" && c !== "D0").map(ph);
    const saf = shown.filter((c) => c === "D10" || c === "D11").map(ph);
    if (!saf.length) return T("C12-CLOSE-WORK", { phrases: joinAnd(reg) });
    const deserve = saf.length === 1 ? "deserves" : "deserve";
    if (!reg.length) return T("C12-CLOSE-SAFE-ONLY", { safety: joinAnd(saf), deserve });
    return T("C12-CLOSE-WORK-SAFE", { phrases: reg.join(", "), safety: joinAnd(saf), deserve });
  };
  const ch12 = {
    skip: ruledOut.length === 0,
    head: T("C12-HEAD"),
    intro: T("C12-INTRO"),
    count:
      ruledOut.length === 1
        ? T("C12-COUNT-1")
        : T("C12-COUNT-N", { two_three_four: word(ruledOut.length) }),
    items: ruledOut.map((x) => T(x)),
    item_ids: ruledOut,
    close_fix: onlyD0 ? null : T("C12-CLOSE-FIX"),
    close_2: onlyD0 ? null : close12(),
  };

  // ---------- chapter 13 ----------
  let ch13: {
    head: string;
    intro: string;
    lines: string[];
    gn_head: string;
    gn_body: string;
  } | null = null;
  if (!onlyD0) {
    const cl = shown.map((c) => T(`C13-GN-${c}`));
    const body =
      cl.length === 1
        ? cl[0]!
        : cl.length === 2
          ? `${cl[0]}, and ${cl[1]}`
          : `${cl.slice(0, -1).join(", ")} and ${cl[cl.length - 1]}`;
    ch13 = {
      head: T("C13-HEAD"),
      intro:
        shown.length === 1
          ? T("C13-INTRO-1")
          : T("C13-INTRO-N", { two_three_four: word(shown.length) }),
      lines: shown.map((c) => T(`C13-LINE-${c}`)),
      gn_head: shown.every((c) => c === "D12" || c === "D16")
        ? T("C13-GN-HEAD-NOFIX")
        : T("C13-GN-HEAD"),
      gn_body: `${cap1(body)}.`,
    };
  }

  // ---------- chapter 6, the paywall: it counts the pages after it ----------
  const pagesAfter = 2 + reasonPages.length + (ch12.skip ? 0 : 1) + (ch13 ? 1 : 0) + 3;
  const ch6 = {
    pages_after: pagesAfter,
    title: T("C06-COUNT", { n: pagesAfter }),
    subtitle: T("C06-HEAD"),
    intro: T("C06-INTRO"),
    // The third names chapter 12. The Manual lists it for everyone; we sell it only where it is.
    list: (ch12.skip ? [1, 2, 4] : [1, 2, 3, 4]).map((i) => T(`C06-LIST-${i}`)),
    button: T("C06-BUTTON"),
  };

  const guides: [string, Reason][] = [];
  for (const c of shown) {
    const gname = c === "D8" && fire.D8!.strength === 1 ? "Novelty and Play in Sex" : GUIDE[c];
    if (gname && !guides.some(([g]) => g === gname)) guides.push([gname, c]);
  }

  return {
    results,
    fired: fire,
    shown,
    ch2,
    ch3,
    ch4,
    ch5,
    ch7,
    ch8,
    reason_pages: reasonPages,
    ch12,
    ch13,
    ch6,
    guides,
  };
}

export type LibidoReport = ReturnType<typeof buildReport>;

/** Manual 4.1: the first pattern that fits the three desire lines. */
function pattern(z: Record<Z, number>): number {
  const { P, O, S } = z;
  if (P <= -0.5 && S <= -0.5) return 1;
  if (O - P >= 1) return 2;
  if (S >= 0.5 && P <= -0.5) return 3;
  if (P <= -0.5) return 4;
  if (P >= 0.5 && S >= 0.5) return 5;
  if (P >= 0.5 && O >= 0.5) return 6;
  if (P > -0.5 && S <= -0.5) return 7;
  return 8;
}

/** Manual 4.3: the first myth whose situation fits, most specific first, M2 for everyone else. */
function pickMyth(
  P: EngineProfile,
  topOffSrc: Src,
  T: (id: string) => string
): [string, string, string] {
  const z = P.z;
  const iz = (k: string) => P.items[k] ?? 0;
  const lines = [z.P, z.O, z.S];
  const has = P.partner;
  const inrel = P.years !== null;
  const yrs = P.years ?? 0;
  const R1 = P.R?.R1 ?? 0;
  const resp = P.style === "S4" || P.style === "S5";
  const trig: [string, boolean][] = [
    ["M7", inrel && yrs >= 3 && z.O - z.P >= 1],
    ["M6", has && z.P <= -0.5 && R1 >= 4],
    ["G", P.G1 >= 3 || P.G2 >= 3],
    ["P1", Math.max(iz("B1.4"), iz("B1.8")) >= 1],
    ["S1", has && iz("B1.2") >= 1],
    ["S2", iz("B1.5") >= 1],
    ["M10", z.P <= -0.5 && z.S > -0.5],
    ["M3", resp],
    ["M8", topOffSrc === "B1" && resp],
    ["H1", P.C1 === "too_high" || Math.max(...lines) > 1],
    ["H2", has && wants(P.R) === "more"],
    ["H3", P.gender === "W" && Math.max(...lines) > 1],
    ["H4", inrel && Math.max(...lines) > 1 && R1 >= 4],
    ["M5", P.age >= 40 && Math.min(...lines) <= -0.5],
    [
      "M4",
      (P.gender === "W" && Math.max(...lines) > 0.5) ||
        (P.gender === "M" && Math.min(...lines) <= -0.5),
    ],
    ["M2", z.P <= -0.5],
    ["M9", (P.D1item ?? 0) >= 3 && P.C1 === "too_low"],
    ["M2", true],
  ];
  const [code] = trig.find(([, ok]) => ok)!;
  const tid =
    code === "M6" && inrel && yrs >= 3 ? "C04-MYTH-M6-TRUE-LONG" : `C04-MYTH-${code}-TRUE`;
  return [code, T(`C04-MYTH-${code}-X`), T(tid)];
}

/**
 * R4, from the Text Library's Rarity table. Another gender reads the mean of the women's and men's
 * shares (Survey Spec R4), in the table's own words, for "other people" (S1, 19 Dec 2026).
 */
function rarity(
  P: EngineProfile,
  agegroup: string,
  texts: ReportTexts,
  people: string
): { text: string; key: string } {
  const za = P.z.ACC;
  const zb = P.z.BRK;
  const key =
    Math.abs(za) > 1 && Math.abs(zb) > 1
      ? `on ${za > 0 ? "high" : "low"} · off ${zb > 0 ? "high" : "low"} (both beyond ±1 SD)`
      : `${band3(za)}/${band3(zb)}`;
  const row = (g: string) => {
    const r = texts.rarity.get(`${g}|${agegroup}|${key}`);
    if (!r) throw new Error(`Libido Blueprint rarity row missing: ${g}|${agegroup}|${key}`);
    return r;
  };
  if (P.gender !== "O") {
    return {
      text: replaceAll(row(P.gender === "W" ? "Women" : "Men").text, "{women_men}", people),
      key,
    };
  }
  const w = row("Women");
  const m = row("Men");
  const share = (w.share + m.share) / 2;
  // "your age" stays only when both rows are this age group's own (an all-ages row leaves it out).
  const ofAge = w.text.includes("your age") && m.text.includes("your age") ? " your age" : "";
  const n = (x: number) => (x < 20 ? rhu(x) : x <= 50 ? rhu(x / 5) * 5 : rhu(x / 10) * 10);
  const text = key.includes("beyond")
    ? `This mix is rare. Only about 1 in ${n(100 / share)} ${people}${ofAge} have it.`
    : share < 10
      ? `This mix is less common. About 1 in ${n(100 / share)} ${people}${ofAge} have it.`
      : share < 20
        ? `About 1 in ${n(100 / share)} ${people}${ofAge} have this mix.`
        : `This mix is common. About ${rhu(share / 10)} in 10 ${people}${ofAge} have it.`;
  return { text, key };
}

/**
 * The engine's input from a finished survey: the server's own scores plus the answers its rules read,
 * in the survey's codes (too_low, past_year, a_lot).
 */
export function engineProfile(answers: Answers, result: LibidoResult): EngineProfile {
  const g = answers["INT.G"];
  const num = (id: string) => answers[id] as number;
  const str = (id: string) => answers[id] as string;
  const partner = hasPartner(answers);
  return {
    gender: g === "woman" ? "W" : g === "man" ? "M" : "O",
    age: num("INT.A"),
    partner,
    years: answers["INT.S"] === "yes" ? result.yearsTogether : null,
    z: {
      ACC: result.acc.z,
      BRK: result.brk.z,
      A1: result.sources.A1.z,
      A2: result.sources.A2.z,
      A3: result.sources.A3.z,
      B1: result.sources.B1.z,
      B2: result.sources.B2.z,
      B3: result.sources.B3.z,
      P: result.lines.P.z,
      O: result.lines.O.z,
      S: result.lines.S.z,
    },
    items: result.itemZ,
    style: result.desireStyle,
    C1: str("C1"),
    C2: str("C2"),
    C6: ((answers.C6 as readonly string[] | undefined) ?? []).filter((c) => c !== "none"),
    C7: num("C7"),
    D1item: typeof answers["D.1"] === "number" ? num("D.1") : null,
    PHQ2: result.context.phq2,
    GAD2: result.context.gad2,
    PSS4: result.context.pss4,
    G1: num("G1"),
    G2: num("G2"),
    G3: str("G3"),
    R: partner
      ? {
          R1: num("R1"),
          R2: str("R2"),
          R3: typeof answers.R3 === "number" ? num("R3") : null,
          R4: typeof answers.R4 === "string" ? str("R4") : null,
          R5: str("R5"),
          R6: str("R6"),
        }
      : null,
  };
}
