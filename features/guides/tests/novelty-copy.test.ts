import { describe, expect, it } from "vitest";
import { NOVELTY_CONTENT } from "@features/guides/server/content";

/**
 * The novelty and play guide's claims: every figure on the page is listed here with where it comes
 * from, so a new one fails until someone looks it up. LoveIQ's own are from the State of Desire
 * 2026 report (data as of 14 Oct 2026) and the live survey (to 21 Oct 2026); the papers' were
 * checked against their abstracts on 29 Dec 2026.
 */
function strings(value: unknown, path: string, out: Array<[string, string]> = []) {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) strings(v, path ? `${path}.${k}` : k, out);
  return out;
}
const C = NOVELTY_CONTENT;
const ALL = strings(C, "");

/** Where a number is no claim: colours, durations, a label's place, dates of works, links. */
const NOT_CLAIMS =
  /\.(ink|bg|cover|url|doi|by|authors|src|meta|time|freq|weeks|slide|star|step|next|label|top3)$|\.next\[\d+\]$|^(weeks|matchQuestions|sources)\b|^quickWins\.outside\.source$/;

describe("the novelty and play guide's words", () => {
  it("list every figure with its source", () => {
    const figures = ALL.filter(([path]) => !NOT_CLAIMS.test(path)).flatMap(([path, s]) => {
      const found = s.match(/\d+(?:[.,]\d+)*%?/g);
      return found ? [`${path}: ${found.join(" ")}`] : [];
    });
    expect(figures).toEqual([
      "navSections[2][1]: 6",
      // The shortest practice: "Make feeling wanted visible" takes 5 to 10 minutes.
      "hero.ctaPractice: 5",
      // Question 16001, to 21 Oct 2026: 40% of 881 men (8 of 20 people), 33% of 1,249 women.
      "hero.figureLabel: 8 20 4 10",
      "hero.stat: 4 10",
      "hero.text[2]: 1 3",
      "hero.source: 16001 40% 881 33% 1,249 2,312 21 2026",
      // The papers this page names: counted below.
      "credibility.points[0][0].b: 15",
      // Question 16001: 39% of the people in one exclusive relationship.
      "forYou.cards[2].text[2]: 40% 39%",
      // State of Desire 2026, 2,369 people: more variety; shut down under pressure.
      "theory.one.stat: 77%",
      "theory.one.statSource: 2026 2,369",
      "theory.four.stat: 42%",
      "theory.four.statSource: 2026",
      "theory.data.source: 2026 1,278 900",
      // State of Desire 2026: turned on by tension and being pursued.
      "practices[0].basis.study: 80%",
      // Murray et al. (2017): interviews with 30 men. State of Desire 2026: feeling wanted.
      "practices[1].basis.study: 30 65% 51%",
      // Coulter & Malouff (2013): 101 couples, 90 minutes a week for four weeks.
      "practices[2].steps[2]: 60 90",
      "practices[2].basis.study: 101 90",
      // Bouchard et al. (2023): 74 couples.
      "practices[3].basis.study: 74",
      "practices[4].steps[1]: 10",
      "practices[4].steps[4]: 15",
      "practices[4].basis.study: 42%",
      // Bhat et al. (2025): 398 women. Frederick et al. (2017): 38,747 people. State of Desire
      // 2026: 24% of people in exclusive relationships.
      "practices[5].basis.study: 398 38,747 24%",
      // Reissman, Aron & Bergen (1993), then Coulter & Malouff (2013).
      "quickWins.outside.text[0]: 90 10",
      "quickWins.outside.stats[0].figure: 101",
      "quickWins.outside.stats[1].figure: 90",
      "quickWins.outside.stats[1].text: 4",
      "quickWins.outside.stats[2].figure: 4",
      "library.intro[1].b: 3",
      "papers[0].found: 101 90",
      // Tsapelas, Aron & Orbuch (2009).
      "papers[3].title: 9",
      "papers[3].found: 7 16 123",
      // O'Leary et al. (2012).
      "papers[4].found: 40% 10 29%",
      "papers[6].title: 30 65",
      "papers[6].found: 30",
      // Sims & Meana (2010).
      "papers[7].found: 19",
      "papers[8].found: 398",
      "papers[9].found: 38,747",
      "specialists.tileSub: 1",
      // Mark, 3 Dec: matches arrive within 3 days.
      "specialists.emailHelp: 3",
      "specialists.doneText[1]: 3",
    ]);
  });

  it("name the 15+ research papers they promise, each in the sources at the foot", () => {
    const { papers, books } = C.sources;
    for (const { authors, journal, doi } of papers) {
      expect(authors).toMatch(/^[^(]+ \(\d{4}\)$/);
      expect(journal).toMatch(/^[A-Z]/);
      expect(doi, authors).toMatch(/^10\.\d{4}\/\S+$/);
    }
    expect(papers.length).toBeGreaterThanOrEqual(15);
    // Every study or book a practice, a quick win or the library leans on is named there too.
    const named = [...papers.map((q) => `${q.authors}, ${q.journal}`), ...books.split(" · ")];
    const year = (s: string) => [...s.matchAll(/([A-Z][\p{L}’]+)[^()]*\((\d{4})\)/gu)];
    const cited = [
      ...C.practices.map((p) => p.basis.src),
      C.quickWins.outside.source,
      ...C.papers.map((p) => p.authors),
    ].flatMap(year);
    expect(cited.length).toBeGreaterThan(20);
    for (const [, name, when] of cited)
      expect(
        named.some((p) => p.includes(name!) && p.includes(when!)),
        `${name} (${when})`
      ).toBe(true);
  });

  it("never speak of Mira, who isn't on this page (Mark, 28 Dec 2026), nor of the other guide", () => {
    expect(ALL.filter(([, s]) => /Mira|body confidence/i.test(s))).toEqual([]);
  });
});
