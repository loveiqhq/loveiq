/**
 * The checks on every AI paragraph (logic/aiChecks.ts): Sanjin's checks.py rule for rule, and the AI
 * Prompt's own list. Every paragraph here is made up for the test, never the library's wording.
 */
import { describe, expect, it } from "vitest";

import { cleanParagraph, paragraphFailures } from "@features/libido-blueprint/logic/aiChecks";
import type { ReasonFacts } from "@features/libido-blueprint/logic/aiFacts";

type Card = Pick<ReasonFacts, "shape" | "closing" | "gender" | "partner" | "card">;
const WOMAN: Card = {
  shape: "A",
  closing: null,
  gender: "W",
  partner: true,
  card: "Pattern: fake",
};

/** 58 words, shape A, one signpost, nothing the checks refuse. */
const GOOD =
  "For you, it starts with being seen. Feeling watched makes it harder to relax during sex, and you sometimes notice small worries about looks. On your own, things feel easier than with your partner. In short, desire is still there, it simply holds back when attention lands on you. Closeness can help once that worry softens a little.";
const fails = (t: string, card: Partial<Card> = {}) => paragraphFailures(t, { ...WOMAN, ...card });

describe("checks.py, rule for rule", () => {
  it("passes a paragraph that keeps every rule", () => {
    expect(fails(GOOD)).toEqual([]);
  });

  it("45 to 95 words; 115 with a safety page's closing line counted in", () => {
    expect(fails("For you, it is short. In short, that is all.")).toContain("45 to 95 words (10)");
    const long = `${GOOD}${" And so on.".repeat(14)}`;
    expect(fails(long)).toContain("45 to 95 words (100)");
    const safe = long
      .replace("For you, it starts", "Lately, it starts")
      .replace("In short, d", "D");
    expect(fails(safe, { shape: "S", closing: "Fake closing line." })).toEqual([]);
    expect(
      fails(`${safe}${" And so on.".repeat(7)}`, { shape: "S", closing: "Fake close." })
    ).toContain("45 to 115 words (120)");
  });

  it("no colon, semicolon or dash, and no digits", () => {
    expect(fails(GOOD.replace("In short,", "In short:"))).toContain("no colon, semicolon or dash");
    expect(fails(GOOD.replace("seen.", "seen; really."))).toContain("no colon, semicolon or dash");
    expect(fails(GOOD.replace("seen.", "seen — really."))).toContain("no colon, semicolon or dash");
    expect(fails(GOOD.replace("a little", "2 times"))).toContain("no digits");
  });

  it("no he or she, and no “your answers”, “your results” or “you scored”", () => {
    expect(fails(GOOD.replace("with your partner", "with her"))).toContain("no he or she");
    expect(fails(GOOD.replace("you sometimes notice", "your answers show"))).toContain(
      "no “your answers”"
    );
    expect(fails(GOOD.replace("Feeling watched", "You scored high, feeling watched"))).toContain(
      "no “your answers”"
    );
  });

  it("“most women” or “most men” at most once", () => {
    const twice = GOOD.replace("than with your partner", "than most women").replace(
      "a little",
      "for most women"
    );
    expect(fails(twice)).toContain("“most women/men” at most once");
    expect(fails(GOOD.replace("than with your partner", "than most women"))).toEqual([]);
  });

  it("no word of five letters or more three times, small words apart", () => {
    const thrice = GOOD.replace("small worries", "small worry").replace(
      "about looks",
      "about worry"
    );
    expect(fails(thrice)).toContain("no word more than twice: worry ×3");
    expect(fails(GOOD.replace("about looks", "about desire, desire"))).toEqual([]);
  });

  it("the shapes' openings, the signpost, and the safety and D0 rules", () => {
    expect(fails(GOOD.replace("For you, it", "It"))).toContain("shape A opens with “For you”");
    const b =
      "There are moments when being seen makes it harder to relax during sex, and you sometimes notice small worries about looks. On your own, things feel easier than with your partner. In short, desire is still there, it simply holds back when attention lands on you. Closeness can help once that worry softens a little.";
    expect(fails(b, { shape: "B" })).toEqual([]);
    expect(fails(`For you, it’s mostly about ${b}`, { shape: "C" })).toContain(
      "not the shape A opening"
    );
    expect(fails(GOOD.replace("In short, ", ""))).toContain(
      "exactly one of “In short”, “In essence”, “Put simply” and “Interestingly”"
    );
    expect(fails(GOOD.replace("Closeness can", "Put simply, closeness can"))).toContain(
      "exactly one of “In short”, “In essence”, “Put simply” and “Interestingly”"
    );

    const s = { shape: "S" as const, closing: "Fake closing line." };
    expect(fails(GOOD.replace("For you, it", "Lately it"), s)).toContain("no signpost");
    expect(fails(GOOD.replace("small worries", "anxiety").replace("In short, ", ""), s)).toContain(
      "no clinical words"
    );
    expect(fails(`You mentioned ${b.replace("In short, ", "")}`, s)).toContain(
      "no “You mentioned” opening"
    );

    const d0 =
      "What feeds your desire most is a slow evening. You feel at home in your body and with your partner, so it has solid ground to grow on. On your own it is about average for women. What stops it soonest is feeling rushed. Put simply, slow evenings do you good, and so does seeing early that a day is getting too full.";
    expect(fails(d0, { shape: "D0" })).toEqual([]);
    expect(fails(d0.replace("What feeds your", "Your"), { shape: "D0" })).toContain(
      "opens with what feeds their desire"
    );
    expect(fails(d0.replace("feeling rushed", "a problem with time"), { shape: "D0" })).toContain(
      "no problem framing"
    );
  });
});

describe("the AI Prompt's own checks (§2) and the gaps it leaves", () => {
  it("one plain paragraph with only full stops and commas", () => {
    expect(fails(GOOD.replace(" On your own", "\n\nOn your own"))).toContain("one plain paragraph");
    expect(fails(GOOD.replace("seen.", "seen?"))).toContain("only full stops and commas (?)");
    expect(fails(GOOD.replace("seen.", "seen!"))).toContain("only full stops and commas (!)");
    expect(fails(GOOD.replace("being seen", "“being seen”"))).toContain(
      "only full stops and commas (“”)"
    );
    // A hyphen inside a word is no dash.
    expect(fails(GOOD.replace("small worries", "self-conscious worries"))).toEqual([]);
  });

  it("no test name", () => {
    expect(fails(GOOD.replace("Feeling watched", "The SESII says feeling watched"))).toContain(
      "no test name"
    );
  });

  it("women or men as given, “sex drive” for men, the partner never gendered", () => {
    const W = "compare with women, never men, and say “desire”, never “sex drive”";
    const M = "compare with men, never women, and say “sex drive” for how much he wants sex";
    const O = "compare with people, never women or men, and say “desire”, never “sex drive”";
    expect(fails(GOOD.replace("than with your partner", "than most men"))).toContain(W);
    expect(fails(GOOD.replace("desire is", "sex drive is"))).toContain(W);
    const man = { gender: "M" as const, card: "Pattern: your sex drive fake" };
    expect(fails(GOOD.replace("desire is", "sex drive is"), man)).toEqual([]);
    expect(fails(GOOD, man)).toContain(M);
    expect(
      fails(
        GOOD.replace("desire is", "sex drive is").replace("than with", "than most women, with"),
        man
      )
    ).toContain(M);
    expect(fails(GOOD, { gender: "O" })).toEqual([]);
    expect(
      fails(GOOD.replace("than with your partner", "than most men"), { gender: "O" })
    ).toContain(O);
    expect(fails(GOOD.replace("your partner", "your husband"))).toContain(
      "the partner never gendered"
    );
  });

  it("how long, or since when, only as the card says it (Sanjin, 28 Dec 2026, S9 b)", () => {
    const rule = "nothing about how long or since when, the card doesn’t say it";
    const says = (words: string) => GOOD.replace("a little", words);
    const together = says("after years together");
    const since = says("after the past year");
    for (const words of [
      "after years together",
      "in a long relationship",
      "as a long-term couple",
      "together a long time",
      "after so long together",
      "after the past year",
      "as it did a year ago",
      "over the past twelve months",
      "in the last 12 months",
    ])
      expect(fails(says(words)), words).toContain(rule);
    expect(fails(together, { card: "Proof: a few years now." })).toEqual([]);
    expect(fails(since, { card: "Proof: changed in the past year." })).toEqual([]);
    // One doesn't stand for the other.
    expect(fails(together, { card: "Proof: changed in the past year." })).toContain(rule);
  });

  it("no “your partner” for someone without one", () => {
    expect(fails(GOOD, { partner: false })).toContain("no “your partner” without a partner");
    expect(fails(GOOD.replace("your partner", "a partner"), { partner: false })).toEqual([]);
  });
});

describe("cleanParagraph", () => {
  it("strips quotes, sets the library's apostrophes, and never keeps our closing line twice", () => {
    expect(cleanParagraph(`  "It's  fine."  `)).toBe("It’s fine.");
    expect(cleanParagraph("Fake text. Fake closing line.", "Fake closing line.")).toBe(
      "Fake text."
    );
    expect(cleanParagraph("One.\n\nTwo.")).toBe("One.\n\nTwo.");
    expect(cleanParagraph("")).toBe("");
  });
});
