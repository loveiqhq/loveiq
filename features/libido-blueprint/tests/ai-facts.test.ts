/**
 * The facts for the reason pages' AI paragraphs (logic/aiFacts.ts), without the private texts: every
 * row of the sheet "AI · Reason material" comes back as its own id, and the few behaviours that work on
 * wording are checked on made-up fakes, never the sheet's sentences. The seven test people must get the
 * rows, shapes and extras of Sanjin's example cards (Engine · Final, ai.json); the last block compares
 * every card word for word where the private files are (LIBIDO_REPORT_ROWS, LIBIDO_ENGINE).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { aiFacts, type ReasonFacts } from "@features/libido-blueprint/logic/aiFacts";
import { paragraphFailures } from "@features/libido-blueprint/logic/aiChecks";
import {
  buildReport,
  type EngineProfile,
  type ReportTexts,
  type TextRow,
} from "@features/libido-blueprint/logic/report";
import { reportTextsFromRows, type TextDbRow } from "@features/libido-blueprint/server/store";

import PEOPLE from "./fixtures/report-profiles.json";
import { ID_TEXTS } from "./reportFixture";

/** The sheet's rows as their ids, the engine's as theirs; `fakes` replace a row, `missing` drops one. */
function material(fakes: Record<string, TextRow> = {}, missing: string[] = []): ReportTexts {
  class Rows extends Map<string, TextRow> {
    override get(k: string): TextRow | undefined {
      if (!k.startsWith("ai|")) return ID_TEXTS.blocks.get(k);
      const id = k.slice(3);
      return missing.includes(id) ? undefined : (fakes[id] ?? { w: id, m: null });
    }
    override has(k: string): boolean {
      return k.startsWith("ai|") ? k.slice(3) in fakes : ID_TEXTS.blocks.has(k);
    }
  }
  return { blocks: new Rows(), rarity: ID_TEXTS.rarity };
}

type Person = keyof typeof PEOPLE;
const input = (name: Person, change: Partial<EngineProfile> = {}): EngineProfile => ({
  ...(PEOPLE[name].input as EngineProfile),
  ...change,
});
function factsOf(P: EngineProfile, texts = material()): ReasonFacts[] {
  return aiFacts(P, buildReport(P, ID_TEXTS), texts);
}
const byCode = (facts: ReasonFacts[]) => Object.fromEntries(facts.map((f) => [f.code, f]));

/** Sanjin's example cards (ai.json), as the sheet's row ids, in card order. */
const CARDS: Record<Person, Record<string, [string, string[]]>> = {
  Mia: {
    D1: [
      "A",
      [
        "D1-ABOUT-body",
        "D1-TRIG-2",
        "D1-PROOF-1",
        "D1-PAT-A",
        "D1-CON-A",
        "D1-CON-ADD-low",
        "D1-LINK-touch",
      ],
    ],
    D7: ["B", ["D7-ABOUT", "D7-TRIG", "D7-PROOF-3", "D7-PAT-A", "D7-CON-A", "D7-CTX-happy"]],
    D2: ["C", ["D2-ABOUT", "D2-TRIG-2", "D2-PROOF-style", "D2-PAT-A", "D2-CON-A"]],
  },
  Lena: {
    D3: [
      "A",
      [
        "D3-ABOUT",
        "D3-TRIG-S5",
        "D3-PROOF-slow",
        "D3-PAT-A",
        "D3-CON-A",
        "D3-CON-ADD-low",
        "D3-CTX-long",
      ],
    ],
    D4: ["B", ["D4-ABOUT", "D4-TRIG-2", "D4-PROOF-1", "D4-PAT-A", "D4-CON-A", "D4-CTX-long"]],
    D9: [
      "C",
      [
        "D9-ABOUT",
        "D9-TRIG-stress",
        "D9-TRIG-sleep",
        "D9-TRIG-busy",
        "D9-PROOF-changed",
        "D9-PAT-A",
        "D9-CON-A",
      ],
    ],
    D10: ["S", ["D10-ABOUT", "D10-TRIG-mood", "D10-PAT", "D10-CON-mood"]],
  },
  Jonas: {
    D17: ["A", ["D17-ABOUT", "D17-TRIG-both-2", "D17-PAT-A", "D17-CON-A", "D17-CON-ADD-low"]],
    D8: ["B", ["D8-ABOUT", "D8-TRIG-unhappy", "D8-TRIG-arguments", "D8-PAT-A", "D8-CON-A"]],
    D7: ["C", ["D7-ABOUT", "D7-TRIG", "D7-PROOF-5", "D7-PAT-A", "D7-CON-A"]],
    D11: ["S", ["D11-ABOUT", "D11-TRIG", "D11-CONN-arousal", "D11-PAT-B", "D11-CON"]],
  },
  Sara: {
    D18: ["A", ["D18-ABOUT", "D18-TRIG-both", "D18-PROOF-negative", "D18-PAT-A", "D18-CON-A"]],
    D12: [
      "B",
      ["D12-ABOUT", "D12-TRIG", "D12-PROOF-dial", "D12-PAT-A", "D12-CON-A", "D12-CON-ADD-right"],
    ],
  },
  Elif: {
    D6: ["A", ["D6-ABOUT", "D6-TRIG-trust", "D6-PROOF-hurt", "D6-PAT-A", "D6-CON-A", "D6-CTX-new"]],
  },
  Tom: {
    D13: [
      "A",
      [
        "D13-ABOUT-gap",
        "D13-TRIG-gap",
        "D13-TRIG-tension",
        "D13-PAT-C",
        "D13-CON-gap",
        "D13-CTX-happy",
      ],
    ],
  },
  Nina: {
    D0: [
      "D0",
      [
        "D0-ABOUT",
        "D0-TRIG",
        "D0-PROOF-happy",
        "D0-PAT",
        "D0-PAT-ADD-right",
        "D0-WAY",
        "D0-WAYPHRASE-2",
        "D0-CON",
        "D0-PROTECT-1",
        "D0-CREEP-2",
      ],
    ],
  },
};

describe("the seven test people get Sanjin's example cards (ai.json)", () => {
  it.each(Object.keys(CARDS) as Person[])("%s", (name) => {
    const facts = factsOf(input(name));
    expect(Object.fromEntries(facts.map((f) => [f.code, [f.shape, f.ids]]))).toEqual(CARDS[name]);
    for (const f of facts) {
      expect(f.complete).toBe(true);
      expect(f.example).toBe(
        f.shape === "S"
          ? `${f.code}-EXAMPLE`
          : f.shape === "D0"
            ? "D0-EXAMPLE-1"
            : `${f.code}-EXAMPLE-${f.shape}`
      );
      expect(f.closing).toBe(f.shape === "S" ? `${f.code}-CLOSE` : null);
      expect(f.shapeText).toBe(f.shape === "S" || f.shape === "D0" ? `${f.code}-SHAPE` : null);
    }
  });

  it("writes the card as ai.json does: the reason, the person, then the slots", () => {
    const d1 = factsOf(input("Mia"))[0]!;
    expect(d1.card).toBe(
      [
        "Reason: Watching instead of feeling",
        "Person: a woman",
        "Mostly about: D1-ABOUT-body",
        "Trigger: D1-TRIG-2",
        "Proof: D1-PROOF-1",
        "Pattern: D1-PAT-A",
        "Conclusion: D1-CON-A" + "D1-CON-ADD-low",
        "Extras: Illustration. Tone heavier. D1-LINK-touch",
      ].join("\n")
    );
    const d0 = factsOf(input("Nina"))[0]!;
    expect(d0.card).toContain("\nGets in the way: D0-WAY\n");
    expect(factsOf(input("Jonas"))[3]!.card).toContain(
      "Trigger: D11-TRIG Connection: D11-CONN-arousal"
    );
    expect(factsOf(input("Lena"))[3]!.card).toContain("Proof: none\n");
  });

  it("the stand-in joins the card's own sentences in the shape's order, the labels dropped", () => {
    const [d1, d7, d2] = factsOf(
      input("Mia"),
      material({ "D1-LINK-touch": { w: "Fake turn-on. Connection: fake link." } })
    );
    expect(d1!.standIn).toBe(
      "For you, it’s mostly about D1-ABOUT-body. D1-TRIG-2 D1-PROOF-1 D1-PAT-A D1-CON-AD1-CON-ADD-low Fake turn-on. Fake link."
    );
    expect(d7!.standIn).toBe("D7-PROOF-3 D7-TRIG D7-PAT-A D7-CON-A D7-CTX-happy");
    expect(d2!.standIn).toBe("D2-PAT-A D2-TRIG-2 D2-PROOF-style D2-CON-A");
    expect(factsOf(input("Lena"))[3]!.standIn).toBe("D10-TRIG-mood D10-PAT D10-CON-mood");
  });
});

describe("the rules code applies (AI Prompt · Final §3, §5; the sheet's “used when”)", () => {
  it("never uses an answer that belongs to another reason on the report", () => {
    // Lena: “changed in the past year” is Running on empty's proof, poor sleep its trigger.
    const lena = byCode(factsOf(input("Lena")));
    expect(lena.D10!.card).toContain("Extras: none");
    // Without Running on empty (her solo line not low), How you've been feeling keeps both.
    const alone = byCode(factsOf(input("Lena", { z: { ...input("Lena").z, S: 0 } })));
    expect(alone.D9).toBeUndefined();
    expect(alone.D10!.ids).toEqual([
      "D10-ABOUT",
      "D10-TRIG-mood",
      "D10-PAT",
      "D10-CON-mood",
      "D10-CTX-sleep",
      "D10-PROOF-changed",
    ]);
    expect(alone.D10!.card).toContain(
      "Extras: Cause. Tone heavier. D10-CTX-sleep Proof. Tone lighter. D10-PROOF-changed"
    );
  });

  it("uses a turn-on link on one page only, and the feels-too-low clause on the first page it fits", () => {
    const mia = byCode(factsOf(input("Mia")));
    expect(mia.D1!.ids).toContain("D1-LINK-touch");
    expect(mia.D2!.ids).not.toContain("D2-LINK-touch");
    expect(
      Object.values(mia).filter((f) => f.ids.some((id) => id.endsWith("-CON-ADD-low")))
    ).toHaveLength(1);
  });

  it("same kind twice: the first in the sheet's order wins (D7-CTX-happy before D7-CTX-follows)", () => {
    const jonas = input("Jonas");
    const d7 = byCode(factsOf({ ...jonas, style: "S4", R: { ...jonas.R!, R1: 4 } })).D7!;
    expect(d7.ids).toContain("D7-CTX-happy");
    expect(d7.ids).not.toContain("D7-CTX-follows");
    const unhappy = byCode(factsOf({ ...jonas, style: "S4" })).D7!;
    expect(unhappy.card).toContain("Extras: Cause. Tone heavier. D7-CTX-follows");
  });

  it("keeps at most two extras with the proof, ordered heavier, explains, lighter", () => {
    // Elif: the proof, a cause and an illustration fit; the proof and the cause stay.
    const d6 = factsOf(input("Elif"))[0]!;
    expect(d6.ids.slice(-1)).toEqual(["D6-CTX-new"]);
    expect(d6.ids).not.toContain("D6-LINK-care");
    // Without a proof, two: the heavier cause first, the lighter illustration last. (Distance
    // between you fires on her arguments but isn't shown, so the arguments may be used here.)
    const noHurt = factsOf(
      input("Elif", { years: 4, R: { ...input("Elif").R!, R6: "no", R5: "often" } })
    )[0]!;
    expect(noHurt.card).toContain(
      "Extras: Cause. Tone heavier. D6-CTX-arguments Illustration. Tone lighter. D6-LINK-care"
    );
  });

  it("states years only for a relationship, never the engine's stand-in of 5", () => {
    const d7 = byCode(factsOf(input("Jonas", { years: null }))).D7!;
    expect(d7.card).toContain("Proof: none");
  });

  it("the example leaves out years together when the card has none (Sanjin, S9 b)", () => {
    const example = {
      w: "Fake start. A few years in, fake habit. In a long relationship, fake. Fake end.",
    };
    const texts = material({
      "D7-EXAMPLE-A": example,
      "D7-EXAMPLE-B": example,
      "D7-EXAMPLE-C": example,
      "D7-PROOF-5": { w: "Fake: some years now." },
    });
    const d7 = (years: number | null) => byCode(factsOf(input("Jonas", { years }), texts)).D7!;
    expect(d7(7).example).toBe(example.w);
    expect(d7(null).example).toBe("Fake start. Fake end.");
  });

  it("a strong desire without a gap keeps the sheet's own sentences, the model isn't asked (S9 a)", () => {
    // Without the conclusion: "What it is", right below on the page, opens with the same words.
    const tom = input("Tom");
    const d13 = (R: EngineProfile["R"]) => byCode(factsOf({ ...tom, C1: "too_high", R })).D13!;
    expect(d13(tom.R).complete).toBe(true);
    const strong = d13({ ...tom.R!, R2: "same" });
    expect(strong.complete).toBe(false);
    expect(strong.standIn).toBe(
      "For you, it’s mostly about D13-ABOUT-high. D13-TRIG-high D13-PAT-C"
    );
  });

  it("says “a partner” to someone without one, and gives D0 the single example", () => {
    const sara = factsOf(
      input("Sara"),
      material({ "D12-PAT-A": { w: "Fake low with your partner." } })
    );
    expect(sara[1]!.card).toContain("Pattern: Fake low with a partner.");
    const nina = factsOf(input("Nina", { partner: false, years: null, R: null }));
    expect(nina[0]!.example).toBe("D0-EXAMPLE-2");
    expect(nina[0]!.ids).not.toContain("D0-PROOF-happy");
  });

  it("a row marked “:single” stands in for the couple's, only without a partner (S9 d)", () => {
    const texts = material({
      "D0-CON": { w: "{protect phrase} {is/are} fake." },
      "D0-PROTECT-6": { w: "fake care for each other  (takes “are”)" },
      "D0-PROTECT-6:single": { w: "fake care with a partner  (takes “are”)" },
    });
    const nina = input("Nina");
    const care = { ...nina, items: { ...nina.items, "A2.3": 3 } };
    const conclusion = (P: EngineProfile) => factsOf(P, texts)[0]!.card;
    expect(conclusion({ ...care, partner: false, years: null, R: null })).toContain(
      "Conclusion: Fake care with a partner are fake."
    );
    expect(conclusion(care)).toContain("Conclusion: Fake care for each other are fake.");
  });

  it("men read the men's cell: a full text, or a “…your sex drive…” fragment of the women's", () => {
    const texts = material({
      "D17-PAT-A": {
        w: "Fake: your desire for {women_men}. Your desire, yes.",
        m: "…your sex drive…",
      },
      "D17-CON-A": { w: "Your desire is there. Fake rest.", m: "Your sex drive is there. …" },
      "D17-ABOUT": { w: "fake about", m: "(a note, not a text)" },
    });
    const d17 = factsOf(input("Jonas"), texts)[0]!;
    expect(d17.card).toContain("Pattern: Fake: your sex drive for men. Your sex drive, yes.");
    expect(d17.card).toContain("Conclusion: Your sex drive is there. Fake restD17-CON-ADD-low");
    expect(d17.card).toContain("Mostly about: fake about");
  });

  it("fills what code builds: lines, ticks, signals, variants and D0's phrases", () => {
    const lena = byCode(
      factsOf(
        input("Lena"),
        material({
          "D10-PAT": { w: "Fake low right now, {with your partner, on your own, toward others}." },
          "D9-CON-A": { w: "When {what} use(s) up energy. Code fills {what} from the signals: x." },
        })
      )
    );
    expect(lena.D10!.card).toContain(
      "Pattern: Fake low right now, with your partner, on your own and toward others."
    );
    expect(lena.D9!.card).toContain(
      "Conclusion: When stress, short nights and a busy head use up energy."
    );

    const jonas = factsOf(
      input("Jonas", { C6: ["arousal_trouble", "alcohol", "hormonal"] }),
      material({
        "D11-TRIG": { w: "Right now, {ticks} may matter." },
        "D11-CONN-subst": { w: "Fake dampens it further. (Alone: Fake dampens desire.)" },
      })
    )[3]!;
    expect(jonas.card).toContain(
      "Trigger: Right now, hormonal changes, trouble getting or staying aroused and alcohol or other substances may matter. Connection: D11-CONN-horm D11-CONN-arousal Fake dampens it further."
    );
    const alone = factsOf(
      input("Jonas", { C6: ["alcohol"] }),
      material({
        "D11-CONN-subst": { w: "Fake dampens it further. (Alone: Fake dampens desire.)" },
      })
    )[3]!;
    expect(alone.card).toContain("Connection: Fake dampens desire.");

    const tom = factsOf(
      input("Tom"),
      material({
        "D13-TRIG-gap": { w: "Fake more. / Fake a lot more." },
        "D13-TRIG-tension": { w: "…, and some tension. / …, and real tension." },
      })
    )[0]!;
    expect(tom.card).toContain("Trigger: Fake more, and real tension.");

    const nina = factsOf(
      input("Nina"),
      material({
        "D0-TRIG": { w: "Fake {kind}." },
        "D0-PAT": {
          w: "Fake about as strong as / stronger than fake {women_men}’s, {with your partner, on your own, toward others}.",
        },
        "D0-PAT-ADD-right": { w: "…, and fake." },
        "D0-WAY": { w: "Fake: {turn-off phrase}." },
        "D0-WAYPHRASE-2": { w: "fake rush" },
        "D0-CON": { w: "{protect phrase} {is/are} the one(s), fake when {creep-in clause}." },
        "D0-PROTECT-1": { w: "fake close moments  (takes “are”)" },
        "D0-CREEP-2": { w: "fake rush creeps in" },
      })
    )[0]!;
    expect(nina.card).toContain("Trigger: Fake closeness and touch.");
    expect(nina.card).toContain(
      "Pattern: Fake about as strong as fake women’s, with your partner, on your own and toward others, and fake."
    );
    expect(nina.card).toContain("Gets in the way: Fake: fake rush.");
    expect(nina.card).toContain(
      "Conclusion: Fake close moments are the ones, fake when fake rush creeps in."
    );
  });

  it("says “stronger than” for a high line where the sheet's note allows it", () => {
    const texts = material({
      "D7-PAT-A": { w: "Fake, about as strong as fake {women_men}’s." },
    });
    const high = byCode(factsOf(input("Mia", { z: { ...input("Mia").z, S: 0.8 } }), texts)).D7!;
    expect(high.card).toContain("Pattern: Fake, stronger than fake women’s.");
    const mixed = material({
      "D17-PAT-D": { w: "Fake low, then about as strong." },
    });
    const jonas = input("Jonas");
    const d17 = (P: number) =>
      byCode(factsOf({ ...jonas, z: { ...jonas.z, P, S: -1 } }, mixed)).D17!.card;
    expect(d17(0)).toContain("Pattern: Fake low, then about as strong.");
    expect(d17(0.8)).toContain("Pattern: Fake low, then stronger.");
  });

  it("has a pattern for the four mixes the sheet missed at first, with an existing conclusion (S2)", () => {
    const low = (
      name: Person,
      z: Partial<EngineProfile["z"]>,
      change: Partial<EngineProfile> = {}
    ) => byCode(factsOf(input(name, { z: { ...input(name).z, ...z }, ...change })));
    const alone = { partner: false, years: null, R: null };
    // Low on their own, about average with the partner; "too low" goes with it as with the others.
    expect(low("Jonas", { P: 0, S: -1 }, { C1: "too_low" }).D17!.ids).toEqual(
      expect.arrayContaining(["D17-PAT-D", "D17-CON-B", "D17-CON-ADD-low"])
    );
    // Low on both, with a partner.
    expect(low("Tom", { P: -1, S: -1 }).D5!.ids).toEqual(
      expect.arrayContaining(["D5-PAT-C", "D5-CON-A"])
    );
    expect(low("Elif", { P: -1, S: -1 }).D6!.ids).toEqual(
      expect.arrayContaining(["D6-PAT-C", "D6-CON-A"])
    );
    // No partner, and only the desire for one is low. Any other low line is listed, as for couples.
    const d10 = (S: number, O: number, change = {}) =>
      low("Lena", { P: -1, S, O }, change).D10!.ids;
    expect(d10(0, 0, alone)).toEqual(expect.arrayContaining(["D10-PAT-single", "D10-CON-mood"]));
    for (const ids of [d10(-1, 0, alone), d10(0, -1, alone), d10(0, 0)])
      expect(ids).toContain("D10-PAT");
  });

  it("no mix of answers leaves a card without a pattern, D0 with only low lines apart", () => {
    const level = [-1, 0, 1];
    const bare = new Set<string>();
    // The two rows that list the lines themselves: a list with no line in it is no pattern.
    const lists = material({
      "D10-PAT": { w: "Fake {with, own, others}." },
      "D0-PAT": { w: "Fake {with, own, others}." },
    });
    for (const name of Object.keys(PEOPLE) as Person[])
      for (const alone of [{}, { partner: false, years: null, R: null }])
        for (const P of level)
          for (const S of level)
            for (const O of level)
              for (const C2 of ["always", "past_year", "longer_ago"])
                for (const f of factsOf(
                  input(name, { z: { ...input(name).z, P, S, O }, C2, ...alone }),
                  lists
                ))
                  // "Desire that keeps going" names the lines that aren't low: with none, the stand-in stays.
                  if (/^(Pattern|Conclusion): $/m.test(f.card) && f.code !== "D0")
                    bare.add(`${f.code} P${P} S${S} O${O}`);
    expect([...bare]).toEqual([]);
  });

  it("asks nothing where the rows aren't loaded", () => {
    const missing = factsOf(input("Mia"), material({}, ["D1-PAT-A"]))[0]!;
    expect(missing.complete).toBe(false);
    expect(missing.standIn).not.toContain("D1-PAT-A");
    const none = factsOf(input("Mia"), { ...ID_TEXTS, blocks: new Map() })[0]!;
    expect([none.complete, none.standIn]).toEqual([false, ""]);
  });

  it("the example for a safety page ends before the closing line code adds", () => {
    const d10 = factsOf(
      input("Lena"),
      material({
        "D10-EXAMPLE": { w: "Fake example. Fake close." },
        "D10-CLOSE": { w: "Fake close." },
      })
    )[3]!;
    expect(d10.example).toBe("Fake example.");
  });
});

const ROWS = process.env.LIBIDO_REPORT_ROWS;
const ENGINE = process.env.LIBIDO_ENGINE;

describe.skipIf(!ROWS || !ENGINE)("every card word for word against Sanjin's ai.json", () => {
  const texts = ROWS
    ? reportTextsFromRows(JSON.parse(readFileSync(ROWS, "utf8")) as TextDbRow[])
    : ID_TEXTS;
  const ai: Record<
    string,
    Record<string, { shape: string; card: string; text: string; closing?: string } | null>
  > = ENGINE ? JSON.parse(readFileSync(join(ENGINE, "ai.json"), "utf8")) : {};
  // ai.json's notes in brackets ("none (single)") explain a choice; the sheet has no fact sentence
  // for D3-CTX-long, which ai.json wrote itself ("Together for twelve years.").
  const note = (line: string) => line.replace(/ \((?:[^()]|\([^()]*\))*\)$/, "");
  const KNOWN = new Set(["Lena D3 Extras"]);

  it.each(Object.keys(CARDS) as Person[])("%s", (name) => {
    for (const f of factsOf(input(name), texts)) {
      const want = ai[name]![f.code]!;
      expect(f.shape).toBe(want.shape);
      const got = f.card.split("\n");
      want.card.split("\n").forEach((line, i) => {
        const label = line.split(":")[0];
        if (KNOWN.has(`${name} ${f.code} ${label}`)) return;
        expect(`${f.code} ${got[i]}`).toBe(`${f.code} ${note(line)}`);
      });
      expect(f.closing ?? undefined).toBe(want.closing);
      // Sanjin's own paragraphs pass every check, ours and checks.py's.
      expect(paragraphFailures(want.text, f)).toEqual([]);
    }
  });
});
