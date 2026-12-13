import { describe, expect, it } from "vitest";
import * as COPY from "@features/guides/content/body-confidence";
import * as LISTS from "@features/guides/content/body-confidence-lists";

/**
 * The guide's words against the rules today's guide kept (Sanjin's spec "Body Confidence Guide
 * Prompt" and Mira's rails): no talk of weight, food or shape, no "love your body", and no figure
 * nobody checked. The copy is Mark's board "MVP v2" word for word, so where the board uses a
 * guarded word (as a negation, a metaphor or a title) or a figure the spec didn't verify, the line
 * is listed here by name: anything new fails until someone looks at it.
 */

/** Every string in the guide's copy, with where it sits ("PRACTICES[2].why"). */
function strings(value: unknown, path: string, out: Array<[string, string]> = []) {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}
const ALL = Object.entries({ ...COPY, ...LISTS }).flatMap(([k, v]) => strings(v, k));

const FORBIDDEN = [
  /\bweigh/i,
  /\bdiet/i,
  /\bcalori/i,
  /\bfood/i,
  /\beat(s|ing)?\b/i,
  /\bmeals?\b/i,
  /\bshape/i,
  /\bslim/i,
  /\bthin(ner)?\b/i,
  /\bfat\b/i,
  /\bskinny\b/i,
  /\bBMI\b/,
  /\bworkout/i,
  /\bgym\b/i,
  /\bfitness\b/i,
  /\blove (your|my) (own )?bod(y|ies)\b/i,
  /\blove yourself\b/i,
  /\b(think|stay|be) positive/i,
  /\bpositive thinking\b/i,
];

describe("the guide's words", () => {
  it("never mention weight, food, body shape or fitness, nor ask for self-love, but in the board's listed lines", () => {
    const hits = ALL.flatMap(([path, s]) =>
      FORBIDDEN.filter((r) => r.test(s)).map((r) => `${path} ${r.source}`)
    );
    expect(hits).toEqual([
      // "No lectures, no “just love yourself”."
      String.raw`INTRO.paragraphs[2][1] \blove yourself\b`,
      // The belief the guide takes apart: "“I have to love my body first.”"
      String.raw`SHIFTS[2].shadow \blove (your|my) (own )?bod(y|ies)\b`,
      // Mira's opening line: "No lectures and no “just love yourself”."
      String.raw`CHAT_START \blove yourself\b`,
      // Two podcasts against diet culture: "Food Psych" and its line.
      String.raw`LIBRARY.listen[3].why \bdiet`,
      String.raw`LIBRARY.listen[4].title \bfood`,
      String.raw`LIBRARY.listen[4].why \bdiet`,
    ]);
  });
});

/**
 * Where a number is no claim: colours, labels with a slot, durations (a stage's weeks on the
 * roadmap, as the week columns), dates of works, links.
 */
const NOT_CLAIMS =
  /\.(ink|bg|cover|url|by|authors|src|meta|time|freq|weeks|slide|star|step|next|statSource)$|\.next\[\d+\]$|^(WEEKS|MATCH_QUESTIONS|SOURCES)\b|^PAPERS\[\d+\]\.authors/;

describe("the guide's figures", () => {
  it("are the board's, each listed where it stands (the unverified ones are on Mark's list)", () => {
    const figures = ALL.filter(([path]) => !NOT_CLAIMS.test(path)).flatMap(([path, s]) => {
      const found = s.match(/\d+(?:[.,]\d+)*%?/g);
      return found ? [`${path}: ${found.join(" ")}`] : [];
    });
    expect(figures).toEqual([
      // Durations and counts in the prose.
      "HERO.ctaPractice: 2",
      // LoveIQ survey, question 16001: 45% of 1,249 women (verified). Mark, 3 Dec: "almost half",
      // not "1 in 2", so the figure lights 9 of 20 (45%), not 10. Mark, 4 Dec: no source line
      // in the hero; the survey is named in the guide's sources (SOURCES, not a claim).
      "HERO.figureLabel: 9 20",
      // Unverified: "100+ research papers" (Mark's list).
      "CREDIBILITY.points[0][0].b: 100",
      // Unverified: "In our data it peaks for women at 25–34." (Mark's list).
      "FOR_YOU.cards[2].text[2]: 25 34",
      // State of Desire 2026: 46% of people agree that pressure during sex makes them shut down
      // (54 and 42 were the average scores out of 100, not shares; Mark, 3 Dec).
      "THEORY.two.stat: 46%",
      // Seal & Meston (2018): all 9 lab studies reviewed.
      "THEORY.three.stat: 9 9",
      // Unverified: Mira "100+" papers and "100M+" words (Mark's list, Fatih 2 Dec).
      "MIRA_PREVIEW.trained[1].b: 100",
      "MIRA_PREVIEW.trained[3].b: 100",
      "LIBRARY_COPY.intro[1].b: 3",
      "LIBRARY_COPY.top3: 3",
      "SPECIALISTS.tileSub: 1",
      // Mark, 3 Dec: matches arrive within 3 days.
      "SPECIALISTS.emailHelp: 3",
      "SPECIALISTS.doneText[1]: 3",
      // The practices' research notes quote their papers (Sanjin's spec kept paper statistics out
      // of today's guide; the board's "Research-backed" notes carry them: Mark's list).
      "PRACTICES[0].basis.study: 9",
      "PRACTICES[1].desc: 10 15",
      "PRACTICES[1].basis.study: 117 6",
      "PRACTICES[2].steps[0]: 5",
      "PRACTICES[2].basis.study: 81 15 261",
      "PRACTICES[3].basis.study: 228",
      // LoveIQ, State of Desire 2026: 56.74% of women (verified).
      "PRACTICES[4].basis.study: 56.74%",
      "PRACTICES[5].basis.study: 11",
      // Masters & Johnson's sensate focus, 1970.
      "PRACTICES[6].desc: 1970",
      "PRACTICES[6].steps[1]: 10",
      "PRACTICES[6].basis.study: 12 74%",
      // "Almost 2 in 3": 63.95% of respondents (State of Desire 2026, verified).
      "SHIFTS[1].text: 2 3",
      // Mira's card: the board's suggestion "Give me a 2-minute exercise".
      "CHAT_START_CHIPS[3]: 2",
      // The library's pointers to practices and lengths.
      "LIBRARY.books[4].why: 4",
      "LIBRARY.books[7].why: 7",
      "LIBRARY.books[8].best: 6",
      "LIBRARY.watch[0].best: 15",
      "LIBRARY.watch[1].best: 4",
      "LIBRARY.people[4].why: 3",
      "PAPERS[0].found: 9",
      "PAPERS[2].found: 154",
      "PAPERS[5].found: 6",
      "NAV_SECTIONS[2][1]: 7",
    ]);
  });
});
