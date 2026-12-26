import { GET } from "@/app/api/report/preview/route";
import { EVIDENCE, type Evidence } from "@/data/report3-evidence";
import type { Report3Block } from "@/data/report3-learn-more";
import { ATTACHMENT_PATTERNS_TITLE } from "@features/report/ui/sections/AttachmentPatternsSection";
import { v4CardsFromV2 } from "@features/report/ui/v3/v4CardsFromV2";

/**
 * Test kit for "How do you know?" (features/report/server/evidence.ts): made-up studies behind
 * claims read from the shipped copy as the test runs, so no test quotes the paid copy.
 */

const LIST = [...EVIDENCE];
/** The list holds these alone until `unplant`: the real one never decides a test. */
export const plant = (...studies: Evidence[]) => EVIDENCE.splice(0, EVIDENCE.length, ...studies);
export const unplant = () => plant(...LIST);

export const madeUp = (
  id: string,
  chapter: string,
  claim: string,
  more: Partial<Evidence> = {}
): Evidence => ({
  id,
  chapter,
  claim,
  study: {
    authors: "Ana Test, Ben Example",
    year: 2020,
    title: "A made-up study",
    journal: "Journal of Examples",
    doi: "10.0000/example.1",
  },
  did: "Asked 100 made-up people.",
  found: "60 of them said yes.",
  careful: "They are made up.",
  ...more,
});

/** A V4 report as the preview route answers it, studies on. */
export const previewReport = async (query: string) =>
  (
    await GET(new Request(`http://localhost:3000/api/report/preview?v4=1&evidence=1&${query}`))
  ).json();

type Runs = readonly { text: string }[];
export const words = (runs: Runs) => runs.map((run) => run.text).join("");

const ACCELERATORS = "typical_arousal_accelerators_turn_ons_of_the_core_archetype";
const FANTASY = "typical_sexual_fantasy_amp_practice_tendencies";
/** Where the V4 page draws each part of the payload that a wall runs through. */
export const CHAPTER_OF = {
  summaryChapter: "summary",
  typicalBeliefs: "typical_beliefs",
  typicalBeliefsArticle: "typical_beliefs",
  accelerators: ACCELERATORS,
  acceleratorsArticle: ACCELERATORS,
  partnership: "challenges_in_partnership",
  fantasy: FANTASY,
  fantasyArticle: FANTASY,
} as const;

function paragraphs(value: unknown, walled = false): { claim: string; walled: boolean }[] {
  if (Array.isArray(value)) {
    return value.length && value.every((v) => typeof v?.text === "string" && !v.kind)
      ? [{ claim: words(value), walled }]
      : value.flatMap((v) => paragraphs(v, walled));
  }
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => {
    // A closed card's teaser is the start of its `free` copy, set again.
    if (key === "teaser") return [];
    // The partnership result is one field, blurred or not. `lead` is the Summary's half-open
    // sentence, which every reader can read.
    const behind = ["ramp", "rest", "gated"].includes(key) || (key === "result" && value.locked);
    return paragraphs(v, key !== "lead" && (walled || behind));
  });
}

/**
 * A study behind every paragraph of the designed chapters: `open-…`, or `walled-…` where the
 * payload carries the paragraph only to draw it blurred, or fading out.
 */
export const designedStudies = (report: Record<string, unknown>) =>
  Object.entries(CHAPTER_OF).flatMap(([key, chapter]) =>
    paragraphs(report[key]).map((p, i) =>
      madeUp(`${p.walled ? "walled" : "open"}-${key}-${i}`, chapter, p.claim)
    )
  );

/** The same for the chapters V4 draws from Report 2.0's copy. A locked one draws none of it. */
export const cardStudies = (report: Record<string, unknown>) => {
  const designed: string[] = Object.values(CHAPTER_OF);
  return [...v4CardsFromV2(report as Parameters<typeof v4CardsFromV2>[0]).cards]
    .filter(([chapter]) => !designed.includes(chapter))
    .flatMap(([chapter, { article, practice }]) => {
      const blocks: readonly Report3Block[] = [...(article ?? practice)!.free];
      // Attachment's five patterns are the page's own text, not the payload's: no studies.
      const own = blocks.findIndex(
        (b) => b.kind === "heading" && b.text === ATTACHMENT_PATTERNS_TITLE
      );
      return (own < 0 ? blocks : blocks.slice(0, own))
        .flatMap((b) => (b.kind === "para" ? [b.runs] : b.kind === "list" ? b.items : []))
        .map((runs, i) => madeUp(`${chapter}-${i}`, chapter, words(runs)));
    });
};
