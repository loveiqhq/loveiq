/**
 * The facts for the AI paragraph on each reason page, "How it shows up for you" (AI Prompt · Final
 * §3 to §8; Text Library · Final, sheet "AI · Reason material"). Code picks the sheet's rows whose
 * rule fits this person and builds three things from them: the card the model writes from, the
 * shape it writes in (A, B and C by page order, the safety shape for D10 and D11, D0's own), and the
 * stand-in, the card's own sentences in the shape's order, shown until the paragraph is written and
 * for good when it fails the checks three times. The AI never decides what is shown.
 *
 * Like buildReport it never touches a database or a model. The sheet's wording is private: it comes
 * in with the report texts as "ai|<row id>" (the women's cell) and "ai|<row id>:men" (the men's cell:
 * a full text, a "…your sex drive…" fragment of the women's text, or a note in brackets). Where the
 * sheet has no row for a person, the card is incomplete: the model is not asked and the stand-in
 * shows.
 */
import { ITEM } from "./items";
import {
  forSingles,
  TURN_OFF,
  type EngineProfile,
  type LibidoReport,
  type Reason,
  type ReportTexts,
} from "./report";

export type Shape = "A" | "B" | "C" | "S" | "D0";
type Kind = "proof" | "cause" | "illustration";
type Tone = "heavier" | "explains" | "lighter";
type Gender = EngineProfile["gender"];

export interface ReasonFacts {
  code: Reason;
  shape: Shape;
  /** The sheet's rows on the card, in card order. */
  ids: string[];
  /** What the model reads, line by line, as in Sanjin's ai.json. */
  card: string;
  /** Our own sentences in the shape's order ("" when the sheet's rows aren't loaded). */
  standIn: string;
  /** The fixed closing line code adds after the paragraph (D10, D11). */
  closing: string | null;
  /** The shape's own instructions for D10, D11 and D0, from the sheet (A, B and C are in the prompt). */
  shapeText: string | null;
  /** The example paragraph for this reason and shape, sent after the card. */
  example: string | null;
  /** Every slot has a row, and the card holds enough to write from: only then is the model asked. */
  complete: boolean;
  gender: Gender;
  partner: boolean;
}

/** A proof or an extra whose rule holds. `key` is the answer it uses (§5: never an answer that belongs to another reason on the report). */
interface Cand {
  id: string;
  kind: Kind;
  tone: Tone | null;
  key: string;
  /** D10's medication extra: "connector fixed" in the sheet, as the medicine may not be the cause. */
  connector?: string;
}
interface Plan {
  about: string;
  /** The trigger's rows: parts joined for D8, D9 and D13, the connections for D11. None for D16. */
  trigger: string[];
  /** Answers the trigger is built on: they belong to this reason. */
  owns: readonly string[];
  /** In the sheet's order: the first whose rule holds and whose answer is free wins. */
  proofs: Cand[];
  /** null when no row of the sheet fits these desire lines. */
  pattern: string | null;
  /** null for a strong desire without a gap: its page isn't the model's. */
  conclusion: string | null;
  /** The line whose height turns "about as strong as" into "stronger than" (the sheet's 9 Dec note). */
  highZ?: number;
  /** "…, which is why it can feel too low right now.": once per report, on the first page it fits. */
  addOn?: { id: string; type: "low" | "right" | "high" };
  extras: Cand[];
}

/** A cell in brackets is a note, not a text ("(no link)", "(not shown for men)"). */
const NOTE = /^\([\s\S]*\)$/;
const TONES: readonly Tone[] = ["heavier", "explains", "lighter"];
/** C6's health ticks and their D11 connection rows, in the survey's order (alcohol last: "…dampen it further"). */
const CONN: Readonly<Record<string, string>> = {
  medication: "meds",
  illness_pain: "illness",
  pregnancy_birth: "birth",
  hormonal: "horm",
  arousal_trouble: "arousal",
  alcohol: "subst",
};
const C6_OPTIONS = ITEM.get("C6")?.options ?? [];
/** The survey's own label for a C6 tick, without its "(e.g. …)" ("hormonal changes"). */
const tickLabel = (c: string) =>
  String(C6_OPTIONS.find((o) => o.value === c)?.label ?? c).replace(/\s*\(e\.g\.[^)]*\)/, "");
/** D9-CON-A: "Code fills {what} from the signals: stress, short nights, a big change, a busy head". */
const WHAT: Readonly<Record<string, string>> = {
  stress: "stress",
  sleep: "short nights",
  change: "a big change",
  busy: "a busy head",
};
/** D0-PROTECT-1 to -10 by turn-on kind. D0-WAYPHRASE and D0-CREEP follow the engine's TURN_OFF order. */
const PROTECT = [
  "Closeness and touch",
  "Words",
  "Chemistry",
  "Your imagination",
  "What they’re good at",
  "How they care",
  "How they are with others",
  "A thrill",
  "A new place",
  "Letting go",
];
const OFF_KINDS = Object.keys(TURN_OFF);

const people = (g: Gender) => (g === "W" ? "women" : g === "M" ? "men" : "other people");
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const low1 = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "a", "a and b", "a, b and c": the sheet's lists have no comma before "and". */
const list = (xs: readonly string[]) =>
  xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
/** A clause the sheet writes as "…, which is why …", onto the sentence before it. */
const addClause = (s: string, clause: string) =>
  s.replace(/\.\s*$/, "") + clause.replace(/^…\s*/, "");
/** "If the line is high (above +0.5), the card says “stronger than” … and “higher” instead of “about the same”". */
const stronger = (s: string) =>
  s
    .split("about as strong as")
    .join("stronger than")
    .split("about as strong")
    .join("stronger")
    .split("about the same as")
    .join("higher than")
    .split("about the same")
    .join("higher");

/** Time only the card may state: how long they've been together, and a change in the past year. */
const TIME = [
  /\byears\b|\blong-term\b|\blong relationships?\b|\blong (?:time )?together\b|\btogether (?:for|(?:a|so) long)\b/i,
  /\b(?:past|last|this|a) year\b|\b(?:twelve|12) months\b/i,
];
/**
 * Whether a text says something about time that the card doesn't. The sheet's examples are written for
 * couples of some years, and other readers get them too (Sanjin, 28 Dec 2026, S9 b).
 */
export const addsTime = (text: string, card: string): boolean =>
  TIME.some((t) => t.test(text) && !t.test(card));

/** A men's cell such as "…your sex drive…" changes only those words of the women's text. */
function menFragments(w: string, m: string): string {
  let t = w;
  for (const f of m
    .split("…")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const women = new RegExp(escapeRe(f.split("sex drive").join("desire")), "gi");
    t = t.replace(women, (hit) => (hit[0] === hit[0]?.toUpperCase() ? cap1(f) : low1(f)));
  }
  return t;
}

/** One row of the sheet for this person, {women_men} filled; null when missing or a note. */
function rowText(texts: ReportTexts, g: Gender, id: string): string | null {
  const row = texts.blocks.get(`ai|${id}`);
  const w = row?.w?.trim();
  if (!w || NOTE.test(w)) return null;
  const m = row?.m?.trim();
  const o = row?.o?.trim();
  const t =
    g === "M" && m && !m.startsWith("(")
      ? m.includes("…")
        ? menFragments(w, m)
        : m
      : g === "O" && o && !o.startsWith("(")
        ? o
        : w;
  return t.split("{women_men}").join(people(g));
}

/** The facts for every reason page of one report, in page order. */
export function aiFacts(
  P: EngineProfile,
  report: Pick<LibidoReport, "shown" | "results" | "reason_pages">,
  texts: ReportTexts
): ReasonFacts[] {
  const g = P.gender;
  const z = P.z;
  const R = P.R;
  const y = P.years;
  const res = report.results;
  const topOn = res.top_on_kind;
  const iz = (k: string) => P.items[k] ?? 0;
  const low = (v: number) => v <= -0.5;
  const has = (c: Reason) => report.shown.includes(c);
  const c6 = (c: string) => P.C6.includes(c);
  const responsive = P.style === "S4" || P.style === "S5";
  const [pL, sL] = [low(z.P), low(z.S)];
  const ticks = C6_OPTIONS.map((o) => String(o.value)).filter((c) => c in CONN && c6(c));

  const proof = (id: string, key: string, ok: boolean): Cand[] =>
    ok ? [{ id, kind: "proof", tone: null, key }] : [];
  const extra = (
    id: string,
    kind: Kind,
    tone: Tone,
    key: string,
    ok: boolean,
    connector?: string
  ): Cand[] => (ok ? [{ id, kind, tone, key, ...(connector ? { connector } : {}) }] : []);
  /** A turn-on link (§5: used on one page of a report only). */
  const link = (id: string, tone: Tone, ok: boolean) =>
    extra(id, "illustration", tone, "turn-on", ok);
  const lowAddOn = (id: string, ok = true) =>
    P.C1 === "too_low" && ok ? { id, type: "low" as const } : undefined;
  /** A pattern and its conclusion; `con` where the pattern shares another one's (S2). */
  const pair = (code: Reason, v: string, highZ?: number, con = v) => ({
    pattern: `${code}-PAT-${v}`,
    conclusion: `${code}-CON-${con}`,
    ...(highZ === undefined ? {} : { highZ }),
  });

  function plan(code: Reason): Plan | null {
    switch (code) {
      case "D1": {
        const v = pL ? (sL ? "B" : "A") : "C";
        return {
          about: P.C7 >= 2 ? "D1-ABOUT-body" : "D1-ABOUT-watched",
          trigger: [iz("B1.3") >= 1.5 ? "D1-TRIG-2" : "D1-TRIG-1"],
          owns: [],
          proofs: proof(`D1-PROOF-${P.C7 - 1}`, "C7", P.C7 >= 2 && P.C7 <= 4),
          ...pair(code, v, v === "A" ? z.S : v === "C" ? z.P : undefined),
          addOn: lowAddOn("D1-CON-ADD-low"),
          extras: [
            ...link("D1-LINK-touch", "heavier", topOn === "Closeness and touch"),
            ...link("D1-LINK-words", "heavier", topOn === "Words"),
            ...link("D1-LINK-imagination", "heavier", topOn === "Your imagination"),
            ...link("D1-LINK-chemistry", "heavier", topOn === "Chemistry"),
            ...link("D1-LINK-lettinggo", "heavier", topOn === "Letting go"),
            ...link("D1-LINK-new", "heavier", topOn === "A new place" || topOn === "A thrill"),
            ...extra(
              "D1-CTX-birth",
              "cause",
              "explains",
              "C6:pregnancy_birth",
              c6("pregnancy_birth") && g !== "M" && !has("D11")
            ),
            ...extra(
              "D1-CTX-hormonal",
              "cause",
              "heavier",
              "C6:hormonal",
              c6("hormonal") && !has("D11")
            ),
            ...extra(
              "D1-CTX-illness",
              "cause",
              "heavier",
              "C6:illness_pain",
              c6("illness_pain") && !has("D11")
            ),
          ],
        };
      }
      case "D17": {
        const [lover, orgasm] = [iz("B1.8"), iz("B1.4")];
        const n = (x: number) => (x >= 1.5 ? 2 : 1);
        const t =
          lover >= 1 && orgasm >= 1
            ? `both-${n(Math.max(lover, orgasm))}`
            : lover >= 1
              ? `lover-${n(lover)}`
              : `orgasm-${n(orgasm)}`;
        const v = pL ? (sL ? "B" : "A") : sL ? "D" : "C";
        return {
          about: "D17-ABOUT",
          trigger: [`D17-TRIG-${t}`],
          owns: [],
          proofs: proof(
            "D17-PROOF-arousal",
            "C6:arousal_trouble",
            c6("arousal_trouble") && !has("D11")
          ),
          // PAT-C speaks of both lines: "stronger than" only when both are high.
          ...pair(
            code,
            v,
            { A: z.S, B: undefined, C: Math.min(z.P, z.S), D: z.P }[v],
            v === "D" ? "B" : v
          ),
          addOn: lowAddOn("D17-CON-ADD-low", v !== "C"),
          extras: [
            ...link("D17-LINK-lettinggo", "heavier", topOn === "Letting go"),
            ...link("D17-LINK-imagination", "heavier", topOn === "Your imagination"),
            ...extra("D17-CTX-worry", "cause", "heavier", "worry", P.GAD2 >= 3 && !has("D10")),
            ...extra("D17-CTX-new", "cause", "lighter", "years", y !== null && y < 1),
          ],
        };
      }
      case "D2": {
        const v = pL ? (sL ? "B" : "A") : "C";
        return {
          about: "D2-ABOUT",
          trigger: [iz("B1.6") >= 1.5 ? "D2-TRIG-2" : "D2-TRIG-1"],
          owns: [],
          proofs: [
            ...proof("D2-PROOF-style", "style", responsive),
            ...proof("D2-PROOF-slow", "ACC", low(z.ACC)),
          ],
          ...pair(code, v, v === "C" ? z.P : undefined),
          addOn: lowAddOn("D2-CON-ADD-low"),
          extras: [
            ...extra("D2-CTX-stress", "cause", "heavier", "stress", P.PSS4 >= 10 && !has("D9")),
            ...extra("D2-CTX-sleep", "cause", "heavier", "sleep", c6("poor_sleep") && !has("D9")),
            ...link("D2-LINK-touch", "heavier", topOn === "Closeness and touch"),
          ],
        };
      }
      case "D3": {
        const v = pL ? "A" : "B";
        return {
          about: "D3-ABOUT",
          trigger: [P.style === "S5" ? "D3-TRIG-S5" : "D3-TRIG-S4"],
          owns: ["style"],
          proofs: proof("D3-PROOF-slow", "ACC", low(z.ACC)),
          ...pair(code, v, v === "B" ? z.P : undefined),
          addOn: lowAddOn("D3-CON-ADD-low", v === "A"),
          extras: [
            ...extra("D3-CTX-long", "cause", "lighter", "years", y !== null && y >= 5),
            ...link("D3-LINK-touch", "lighter", topOn === "Closeness and touch"),
          ],
        };
      }
      case "D18": {
        const v = sL ? "A" : "B";
        const b1 = res.kinds.B1[0]?.[1];
        // "Extras only with pattern B, and only if that pressure's own reason isn't on the report."
        const head = (id: string, ok: boolean) =>
          extra(id, "illustration", "heavier", "turn-off", v === "B" && ok);
        return {
          about: "D18-ABOUT",
          trigger: [
            P.G1 >= 3 && P.G2 >= 3
              ? "D18-TRIG-both"
              : P.G1 >= 3
                ? "D18-TRIG-guilt"
                : "D18-TRIG-shame",
          ],
          owns: [],
          proofs: [
            ...proof("D18-PROOF-negative", "G3", P.G3 === "negative"),
            ...proof("D18-PROOF-silent", "G3", P.G3 === "not_talked"),
          ],
          ...pair(code, v),
          addOn: lowAddOn("D18-CON-ADD-low"),
          extras: [
            ...head("D18-LINK-selfconscious", b1 === "Feeling self-conscious" && !has("D1")),
            ...head("D18-LINK-busyhead", b1 === "A busy head" && !has("D9")),
            ...head("D18-LINK-performing", b1 === "Worrying about performing" && !has("D17")),
          ],
        };
      }
      case "D4": {
        if (!R) return null;
        const v = pL ? "A" : "B";
        return {
          about: "D4-ABOUT",
          trigger: [(R.R3 ?? 0) >= 4 ? "D4-TRIG-2" : "D4-TRIG-1"],
          owns: ["R2", "R3"],
          proofs: [
            ...proof("D4-PROOF-1", "R4", R.R4 === "sometimes"),
            ...proof("D4-PROOF-2", "R4", R.R4 === "often"),
          ],
          ...pair(code, v),
          addOn: lowAddOn("D4-CON-ADD-low"),
          extras: [
            ...extra("D4-CTX-hurt", "cause", "heavier", "R6", R.R6 === "a_lot" && !has("D8")),
            ...extra("D4-CTX-arguments", "cause", "heavier", "R5", R.R5 === "often" && !has("D8")),
            ...extra("D4-CTX-long", "cause", "lighter", "years", y !== null && y >= 5),
          ],
        };
      }
      case "D5": {
        const t = (
          {
            "Missed signals": "signals",
            "Not knowing where you stand": "stand",
            "One-sidedness": "onesided",
          } as Record<string, string>
        )[res.kinds.B2[0]?.[1] ?? ""];
        const v = !pL ? "B" : sL ? "C" : "A";
        return {
          about: "D5-ABOUT",
          trigger: t ? [`D5-TRIG-${t}`] : [],
          owns: [],
          proofs: proof("D5-PROOF-mixed", "R1", !!R && R.R1 <= 3 && !has("D8")),
          ...pair(code, v, { A: z.S, B: z.P, C: undefined }[v], v === "C" ? "A" : v),
          addOn: lowAddOn("D5-CON-ADD-low"),
          extras: [
            ...link("D5-LINK-words", "heavier", topOn === "Words"),
            ...link("D5-LINK-care", "heavier", topOn === "How they care"),
            ...extra("D5-CTX-arguments", "cause", "heavier", "R5", R?.R5 === "often" && !has("D8")),
          ],
        };
      }
      case "D6": {
        const t = (
          {
            "Doubts about trust": "trust",
            "Uncertainty about where it’s going": "going",
            "Feeling it’s only about sex": "onlysex",
          } as Record<string, string>
        )[res.kinds.B3[0]?.[1] ?? ""];
        const v = !P.partner ? "single" : !pL ? "B" : sL ? "C" : "A";
        return {
          about: "D6-ABOUT",
          trigger: t ? [`D6-TRIG-${t}`] : [],
          owns: [],
          proofs: proof(
            "D6-PROOF-hurt",
            "R6",
            !!R && (R.R6 === "a_little" || R.R6 === "a_lot") && !has("D8")
          ),
          ...pair(
            code,
            v,
            { A: z.S, B: z.P, C: undefined, single: undefined }[v],
            v === "C" ? "A" : v
          ),
          addOn: lowAddOn("D6-CON-ADD-low"),
          extras: [
            ...extra("D6-CTX-new", "cause", "lighter", "years", y !== null && y < 1),
            ...extra("D6-CTX-worry", "cause", "heavier", "worry", P.GAD2 >= 3 && !has("D10")),
            ...extra("D6-CTX-arguments", "cause", "heavier", "R5", R?.R5 === "often" && !has("D8")),
            ...link("D6-LINK-care", "lighter", topOn === "How they care"),
          ],
        };
      }
      case "D7": {
        const v = sL ? "B" : "A";
        // Years only for a relationship (INT.S): the engine's "missing = 5" is not a fact to state.
        const yrs = (id: string, ok: boolean) => proof(id, "years", y !== null && ok);
        return {
          about: "D7-ABOUT",
          trigger: ["D7-TRIG"],
          owns: [],
          proofs: [
            ...yrs("D7-PROOF-3", (y ?? 0) >= 3 && (y ?? 0) < 5),
            ...yrs("D7-PROOF-5", (y ?? 0) >= 5 && (y ?? 0) < 10),
            ...yrs("D7-PROOF-10", (y ?? 0) >= 10),
          ],
          ...pair(code, v, v === "A" ? z.S : undefined),
          addOn: lowAddOn("D7-CON-ADD-low"),
          // Two causes: the sheet's order decides "the stronger answer wins" (Fatih's fix list).
          extras: [
            ...extra("D7-CTX-happy", "cause", "lighter", "R1", !!R && R.R1 >= 4),
            ...extra("D7-CTX-follows", "cause", "heavier", "style", responsive && !has("D3")),
            ...link("D7-LINK-new", "heavier", res.top_on_src === "A3"),
          ],
        };
      }
      case "D8": {
        if (!R) return null;
        const parts = (
          [
            ["D8-TRIG-unhappy", "R1", R.R1 <= 2],
            ["D8-TRIG-arguments", "R5", R.R5 === "often"],
            ["D8-TRIG-hurt", "R6", R.R6 === "a_lot"],
          ] as const
        ).filter(([, , ok]) => ok);
        const v = sL ? "B" : "A";
        return {
          about: "D8-ABOUT",
          trigger: parts.map(([id]) => id),
          owns: parts.map(([, k]) => k),
          proofs: proof("D8-PROOF-gap", "R3", (R.R3 ?? 0) >= 3 && !has("D4")),
          ...pair(code, v, v === "A" ? z.S : undefined),
          addOn: lowAddOn("D8-CON-ADD-low"),
          extras: [
            ...extra("D8-CTX-stress", "cause", "heavier", "stress", P.PSS4 >= 10 && !has("D9")),
            ...extra(
              "D8-LINK-safety",
              "illustration",
              "heavier",
              "turn-off",
              res.top_off_src === "B3" && !has("D6")
            ),
          ],
        };
      }
      case "D16": {
        const v = low(z.O) ? "B" : "A";
        return {
          about: "D16-ABOUT",
          trigger: [],
          owns: [],
          proofs: proof("D16-PROOF", "single", true),
          ...pair(code, v, v === "A" ? z.O : z.S),
          addOn:
            P.C1 === "about_right"
              ? { id: "D16-CON-ADD-right", type: "right" }
              : lowAddOn("D16-CON-ADD-low"),
          extras: [],
        };
      }
      case "D9":
        return {
          about: "D9-ABOUT",
          trigger: res.life.map((s) => `D9-TRIG-${s}`),
          owns: res.life,
          proofs: proof("D9-PROOF-changed", "C2", P.C2 === "past_year"),
          pattern: "D9-PAT-A",
          conclusion: "D9-CON-A",
          addOn: lowAddOn("D9-CON-ADD-low"),
          extras: [],
        };
      case "D10": {
        const [mood, worry] = [P.PHQ2 >= 3, P.GAD2 >= 3];
        const t = mood && worry ? "both" : mood ? "mood" : "worry";
        return {
          about: "D10-ABOUT",
          trigger: [`D10-TRIG-${t}`],
          owns: [...(mood ? ["mood"] : []), ...(worry ? ["worry"] : [])],
          proofs: [],
          // D10-PAT lists the low lines, a partner's only for someone who has one.
          pattern: !P.partner && !sL && !low(z.O) ? "D10-PAT-single" : "D10-PAT",
          conclusion: `D10-CON-${t}`,
          extras: [
            ...extra("D10-PROOF-changed", "proof", "lighter", "C2", P.C2 === "past_year"),
            ...extra(
              "D10-CTX-meds",
              "cause",
              "explains",
              "C6:medication",
              c6("medication") && !has("D11"),
              "Part of the reason might be that"
            ),
            ...extra("D10-CTX-sleep", "cause", "heavier", "sleep", c6("poor_sleep") && !has("D9")),
          ],
        };
      }
      case "D11": {
        const v = pL && sL ? "A" : pL && P.C2 === "past_year" ? "B" : null;
        return {
          about: "D11-ABOUT",
          trigger: ["D11-TRIG", ...ticks.map((c) => `D11-CONN-${CONN[c]}`)],
          owns: ticks.map((c) => `C6:${c}`),
          proofs: [],
          pattern: v && `D11-PAT-${v}`,
          conclusion: "D11-CON",
          extras: [],
        };
      }
      case "D12":
        return {
          about: "D12-ABOUT",
          trigger: ["D12-TRIG"],
          owns: ["C2"],
          proofs: proof("D12-PROOF-dial", "ACC", low(z.ACC) && !has("D3")),
          pattern: "D12-PAT-A",
          conclusion: "D12-CON-A",
          addOn:
            P.C1 === "about_right"
              ? { id: "D12-CON-ADD-right", type: "right" }
              : lowAddOn("D12-CON-ADD-low"),
          extras: extra(
            "D12-CTX-gap",
            "illustration",
            "lighter",
            "R2",
            !!R && R.R2.includes("less")
          ),
        };
      case "D13": {
        const gap = !!R && R.R2.includes("more") && (R.R3 ?? 0) >= 3;
        return {
          about: gap ? "D13-ABOUT-gap" : "D13-ABOUT-high",
          trigger: gap ? ["D13-TRIG-gap", "D13-TRIG-tension"] : ["D13-TRIG-high"],
          owns: gap ? ["R2", "R3"] : [],
          proofs: [],
          pattern: `D13-PAT-${z.P >= 0.5 ? (z.S >= 0.5 ? "A" : "B") : "C"}`,
          // Without a gap the card has too few facts for 45 words: asked anyway, the model made up
          // feelings and gaps to fill them (25 runs, 28 Dec 2026). With no conclusion it isn't asked,
          // and the stand-in doesn't say the same as "What it is" right below it (D13-CON-high).
          conclusion: gap ? "D13-CON-gap" : null,
          addOn: gap && P.C1 === "too_high" ? { id: "D13-CON-ADD-high", type: "high" } : undefined,
          // "…makes the gap easier to work on": only where there is a gap.
          extras: extra("D13-CTX-happy", "illustration", "lighter", "R1", gap && (R?.R1 ?? 0) >= 4),
        };
      }
      case "D0":
        return {
          about: "D0-ABOUT",
          trigger: ["D0-TRIG"],
          owns: [],
          proofs: proof("D0-PROOF-happy", "R1", !!R && R.R1 >= 4),
          pattern: "D0-PAT",
          conclusion: "D0-CON",
          extras: [],
        };
    }
  }

  const plans = report.shown.map((code) => ({ code, p: plan(code) }));

  // An answer belongs to the reason whose trigger or proof is built on it: no other page uses it.
  const owner = new Map<string, Reason>();
  for (const { code, p } of plans)
    for (const k of p?.owns ?? []) if (!owner.has(k)) owner.set(k, code);
  const free = (key: string, code: Reason) => (owner.get(key) ?? code) === code;
  const proofs = plans.map(({ code, p }) => {
    const c = p?.proofs.find((x) => free(x.key, code)) ?? null;
    if (c && !owner.has(c.key)) owner.set(c.key, code);
    return c;
  });

  function assemble(
    code: Reason,
    shape: Shape,
    p: Plan | null,
    proofCand: Cand | null,
    extras: Cand[],
    addOn: Plan["addOn"]
  ): ReasonFacts {
    const ids: string[] = [];
    const T = (id: string) => {
      const single = `${id}:single`;
      const own = !P.partner && texts.blocks.has(`ai|${single}`) ? single : id;
      const t = rowText(texts, g, own);
      if (t !== null) ids.push(id);
      return t;
    };
    const raw = (id: string) => rowText(texts, "W", id);
    const solo = (t: string | null) => (t === null || P.partner ? t : forSingles(t));
    /** A row's text with what code fills in: lists, ticks, variants and phrases. */
    const fill = (id: string): string | null => {
      const t = T(id);
      if (t === null) return null;
      const lines = (pick: boolean[], s: string) => {
        const m = s.match(/\{([^}]*)\}/);
        if (!m) return s;
        const chosen = m[1]!.split(/,\s*/).filter((_, k) => pick[k]);
        return chosen.length ? s.replace(m[0], list(chosen)) : null;
      };
      const variant = (pickSecond: boolean) => {
        const vs = t.split(" / ");
        return (pickSecond ? vs[1] : vs[0]) ?? t;
      };
      switch (id) {
        case "D9-CON-A": {
          const what = res.life.map((s) => WHAT[s] ?? s);
          return t
            .split(" Code fills")[0]!
            .replace("{what} use(s)", `${list(what)} ${what.length === 1 ? "uses" : "use"}`);
        }
        // "Code lists the low lines (partner only if in a relationship)".
        case "D10-PAT":
          return lines([P.partner && low(z.P), low(z.S), low(z.O)], t);
        case "D11-TRIG":
          return t.replace("{ticks}", list(ticks.map(tickLabel)));
        case "D11-CONN-subst": {
          const [main = t, alone] = t.split(/\s*\(Alone:\s*/);
          return ticks.length === 1 && alone ? alone.replace(/\)\s*$/, "") : main;
        }
        case "D11-PAT-A":
          return P.C2 === "past_year" ? addClause(t, ", after changing in the past year.") : t;
        case "D13-TRIG-gap":
          return variant(R?.R2 === "much_more");
        case "D13-TRIG-tension":
          return variant((R?.R3 ?? 0) >= 4);
        case "D0-TRIG":
          return t.replace("{kind}", low1(topOn));
        case "D0-PAT": {
          // "Code picks “about as strong as” or “stronger than” and lists the lines": the high lines
          // when there are any, else those about average; a low line is never listed here.
          const lineZ = [P.partner ? z.P : -9, z.S, z.O];
          const high = lineZ.map((v) => v > 0.5);
          const strong = high.some(Boolean);
          const s = lines(
            strong ? high : lineZ.map((v) => !low(v) && v <= 0.5),
            t.replace(
              "about as strong as / stronger than",
              strong ? "stronger than" : "about as strong as"
            )
          );
          const add = P.C1 === "about_right" ? T("D0-PAT-ADD-right") : null;
          return s && add ? addClause(s, add) : s;
        }
        case "D0-WAY": {
          const phrase = T(`D0-WAYPHRASE-${OFF_KINDS.indexOf(res.top_off_kind) + 1}`);
          return phrase && t.replace("{turn-off phrase}", phrase);
        }
        case "D0-CON": {
          const protect = T(`D0-PROTECT-${PROTECT.indexOf(topOn) + 1}`);
          const creep = T(`D0-CREEP-${OFF_KINDS.indexOf(res.top_off_kind) + 1}`);
          if (!protect || !creep) return null;
          const is = /takes “is”/.test(protect);
          return cap1(
            t
              .replace("{protect phrase}", protect.replace(/\s*\(takes[^)]*\)\s*$/, ""))
              .replace("{is/are}", is ? "is" : "are")
              .replace("the one(s)", is ? "the one" : "the ones")
              .replace("{creep-in clause}", creep)
          );
        }
      }
      return t;
    };

    const about = p && solo(T(p.about));
    const parts = (p?.trigger ?? []).map((id) => solo(fill(id)));
    const triggerOk = parts.every((x) => x !== null) && (parts.length > 0 || code === "D16");
    const [first = "", ...rest] = triggerOk ? (parts as string[]) : [];
    // D13's tension part is a clause of its gap sentence; D11's ticks come with their connections.
    const trig = code === "D13" && rest[0] ? addClause(first, rest[0]) : [first, ...rest].join(" ");
    const trigger = code === "D11" && rest.length ? `${first} Connection: ${rest.join(" ")}` : trig;
    const proof = proofCand && solo(fill(proofCand.id));
    let pattern = p?.pattern ? solo(fill(p.pattern)) : null;
    if (pattern && p?.highZ !== undefined && p.highZ > 0.5) pattern = stronger(pattern);
    const way = code === "D0" ? solo(fill("D0-WAY")) : null;
    let conclusion = p?.conclusion ? solo(fill(p.conclusion)) : null;
    const add = addOn && solo(T(addOn.id));
    if (conclusion && add) conclusion = addClause(conclusion, add);
    const extraTexts = extras.map((c) => solo(fill(c.id)));

    const closing = shape === "S" ? raw(`${code}-CLOSE`) : null;
    const shapeText = shape === "S" || shape === "D0" ? raw(`${code}-SHAPE`) : null;
    let example = solo(
      raw(
        shape === "S"
          ? `${code}-EXAMPLE`
          : shape === "D0"
            ? `D0-EXAMPLE-${P.partner ? 1 : 2}`
            : `${code}-EXAMPLE-${shape}`
      )
    );
    // The closing line is ours, added after the paragraph: the model's example ends before it.
    if (example && closing && example.endsWith(closing))
      example = example.slice(0, -closing.length).trim();

    const complete =
      !!about &&
      triggerOk &&
      (!proofCand || !!proof) &&
      !!pattern &&
      !!conclusion &&
      (code !== "D0" || !!way) &&
      extraTexts.every(Boolean) &&
      !!example &&
      (shape === "S" || shape === "D0" ? !!shapeText : true) &&
      (shape === "S" ? !!closing : true);

    const extraLine = extras
      .map((c, k) =>
        extraTexts[k]
          ? `${cap1(c.kind)}. Tone ${c.tone}${c.connector ? `, connector fixed: “${c.connector}”` : ""}. ${extraTexts[k]}`
          : null
      )
      .filter(Boolean)
      .join(" ");
    const card = [
      `Reason: ${report.reason_pages.find((p) => p.code === code)!.name}`,
      `Person: ${g === "W" ? "a woman" : g === "M" ? "a man" : "a person"}`,
      `Mostly about: ${about ?? ""}`,
      ...(code === "D16" ? [] : [`Trigger: ${trigger}`]),
      `Proof: ${proof ?? "none"}`,
      `${code === "D16" ? "Pattern (also the trigger)" : "Pattern"}: ${pattern ?? ""}`,
      ...(code === "D0" ? [`Gets in the way: ${way ?? ""}`] : []),
      `Conclusion: ${conclusion ?? ""}`,
      `Extras: ${extraLine || "none"}`,
    ].join("\n");

    example &&= example
      .split(/(?<=\.) /)
      .filter((s) => !addsTime(s, card))
      .join(" ");

    // The stand-in: the card's own sentences in the shape's order, the labels dropped.
    const plain = (t: string | null | undefined) =>
      t ? t.replace(/\b(?:Connection|Meaning): (\S)/g, (_, c: string) => c.toUpperCase()) : null;
    const framing = about ? `For you, it’s mostly about ${about}.` : null;
    const ex = extraTexts;
    const order = {
      A: [framing, trig, proof, pattern, conclusion, ...ex],
      B: [proof, trig, pattern, conclusion, ...ex],
      C: [pattern, trig, proof, conclusion, ...ex],
      S: [trig, pattern, conclusion, ...ex],
      D0: [trig, proof, pattern, way, conclusion],
    }[shape];
    const standIn = order.map(plain).filter(Boolean).join(" ");

    return {
      code,
      shape,
      ids,
      card,
      standIn,
      closing,
      shapeText,
      example,
      complete,
      gender: g,
      partner: P.partner,
    };
  }

  const used = new Set<string>();
  let regular = 0;
  return plans.map(({ code, p }, i) => {
    const shape: Shape =
      code === "D10" || code === "D11"
        ? "S"
        : code === "D0"
          ? "D0"
          : ((["A", "B", "C"] as const)[regular++] ?? "C");
    const proofCand = proofs[i] ?? null;
    // At most two extras, the proof counted: one proof, one cause, one illustration, in that order;
    // same kind twice, the first in the sheet's order wins. Then heavier, explains, lighter.
    const open = (p?.extras ?? []).filter(
      (c) => free(c.key, code) && !(c.key === "turn-on" && used.has("turn-on"))
    );
    const extras = (["proof", "cause", "illustration"] as const)
      .flatMap((k) => open.find((c) => c.kind === k) ?? [])
      .slice(0, proofCand ? 1 : 2)
      .sort((a, b) => TONES.indexOf(a.tone!) - TONES.indexOf(b.tone!));
    for (const c of extras) if (c.key === "turn-on") used.add("turn-on");
    const addOn = p?.addOn && !used.has(p.addOn.type) ? p.addOn : undefined;
    if (addOn) used.add(addOn.type);
    return assemble(code, shape, p, proofCand, extras, addOn);
  });
}
