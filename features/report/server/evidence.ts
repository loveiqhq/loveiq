import { EVIDENCE, type Evidence } from "@/data/report3-evidence";
import type { Report3AcceleratorsView } from "@/data/report3-accelerators";
import type { Report3Run } from "@/data/report3-archetype-page";
import type { Report3FantasyView } from "@/data/report3-fantasy";
import type { Report3Block, V4LearnMoreState } from "@/data/report3-learn-more";
import type { Report3PartnershipView } from "@/data/report3-partnership";
import type { Report3SummaryView } from "@/data/report3-summary";
import type { Report3TypicalBeliefsView } from "@/data/report3-typical-beliefs";
import { stripLockedEduBodyFromPayload } from "./contentGating";

/** A study as the browser gets it. Whose copy it fits is settled here, so no name travels. */
export type ReaderEvidence = Omit<Evidence, "archetypes">;

/** The parts of a V4 report's payload whose prose can carry a study, as the reader gets them. */
interface ReportChapters {
  contentArchetype: string;
  summaryChapter: Report3SummaryView | null;
  typicalBeliefs: Report3TypicalBeliefsView | null;
  typicalBeliefsArticle: V4LearnMoreState | null;
  accelerators: Report3AcceleratorsView | null;
  acceleratorsArticle: V4LearnMoreState | null;
  partnership: Report3PartnershipView | null;
  fantasy: Report3FantasyView | null;
  fantasyArticle: V4LearnMoreState | null;
  powerCopy: object | null;
  rewardCopy: object | null;
  energyCopy: object | null;
  attachmentCopy: object | null;
  lovelangCopy: object | null;
  curiosityCopy: object | null;
  libidoCopy: object | null;
  initiationCopy: object | null;
}

/** One paragraph's words. A veiled run is drawn blurred, so it does not count. */
const words = (runs: readonly Report3Run[]) =>
  runs
    .filter((run) => !run.veiled)
    .map((run) => run.text)
    .join("");

/** Each paragraph's and list item's words: a claim has to stand whole inside one of them. */
const prose = (...parts: (readonly Report3Block[] | null | undefined)[]) =>
  parts
    .flatMap((blocks) => blocks ?? [])
    .flatMap((block) => {
      if (block.kind === "para") return [words(block.runs)];
      return block.kind === "list" ? block.items.map(words) : [];
    });

const article = (state: V4LearnMoreState | null) =>
  prose(state?.article.free, state?.locked === false ? state.article.gated : null);

/** The fields v4CardsFromV2 turns into a chapter's card, one paragraph a line. */
const PANEL_FIELD = /^(edu\.(teaser|body\.p\d|struct\.\d+)|practical\.(teaser|line\d))$/;

/** A Report 2.0 chapter's card. Locked, V4 draws no body at all, though a clip still travels. */
const panel = (copy: object | null) =>
  copy && "locked" in copy && copy.locked === false
    ? Object.entries(copy).flatMap(([field, value]) =>
        PANEL_FIELD.test(field) && typeof value === "string"
          ? value.split("\n").map((line) => line.replace(/^\s*•\s*/, ""))
          : []
      )
    : [];

/**
 * What this reader can read of each chapter, paragraph by paragraph. It names the readable
 * fields one by one, never `ramp`, `rest` or a locked `gated`: a locked payload carries the
 * real copy under its blur (lockedBlurCopy.ts), so whatever is not named here stays out.
 */
function readableProse(report: ReportChapters): Map<string, string[]> {
  const { summaryChapter, typicalBeliefs, accelerators, partnership, fantasy } = report;
  return new Map([
    [
      "summary",
      [...(summaryChapter?.paragraphs ?? []), summaryChapter?.ramp?.lead ?? []].map(words),
    ],
    [
      "typical_beliefs",
      [
        ...prose(typicalBeliefs?.intro, typicalBeliefs?.sunShadow, typicalBeliefs?.lede),
        ...prose(typicalBeliefs?.afterPanels, typicalBeliefs?.challenges.free),
        ...prose(typicalBeliefs?.practice.free),
        ...article(report.typicalBeliefsArticle),
      ],
    ],
    [
      "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
      [
        ...prose(accelerators?.intro, accelerators?.archetypeIntro, accelerators?.afterCards),
        ...prose(accelerators?.challenges.free),
        ...prose(accelerators?.practice.free),
        ...article(report.acceleratorsArticle),
      ],
    ],
    [
      "challenges_in_partnership",
      [
        ...prose(
          partnership?.intro,
          partnership?.archetypeBody.free,
          partnership?.challenges?.free
        ),
        // The result is one field whether it is drawn clear or blurred.
        ...(partnership?.locked === false ? prose([partnership.result], partnership.tail) : []),
        ...prose(partnership?.practice.free),
      ],
    ],
    [
      "typical_sexual_fantasy_amp_practice_tendencies",
      [
        ...prose(fantasy?.intro, fantasy?.challenges.free),
        ...prose(fantasy?.practice.free),
        ...article(report.fantasyArticle),
      ],
    ],
    ["power_orientation", panel(report.powerCopy)],
    ["biochemical_reward_system_dynamics", panel(report.rewardCopy)],
    ["energy_level", panel(report.energyCopy)],
    ["attachment_style", panel(report.attachmentCopy)],
    ["love_language", panel(report.lovelangCopy)],
    ["curiosity_level", panel(report.curiosityCopy)],
    ["libido_challenges_in_relationships", panel(report.libidoCopy)],
    ["initiation_style", panel(report.initiationCopy)],
  ]);
}

/**
 * The studies that travel with this report: those whose claim stands in copy this reader can
 * read, in the chapter the entry names and for the archetype the page shows.
 */
function readableEvidence(report: ReportChapters): ReaderEvidence[] {
  const text = readableProse(report);
  return EVIDENCE.flatMap(({ archetypes, ...entry }) =>
    (!archetypes || archetypes.includes(report.contentArchetype)) &&
    text.get(entry.chapter)?.some((paragraph) => paragraph.includes(entry.claim))
      ? [entry]
      : []
  );
}

/**
 * A report's payload as this reader gets it: a locked section's "Learn:" copy stripped, then,
 * with `evidenceOn`, the studies behind what is left to read. Both routes send through here,
 * so what is matched is what is sent.
 */
export function payloadForReader<T extends ReportChapters & Record<string, unknown>>(
  evidenceOn: boolean,
  payload: T
): T & { evidence?: ReaderEvidence[] } {
  const sent = stripLockedEduBodyFromPayload(payload);
  return evidenceOn ? { ...sent, evidence: readableEvidence(sent) } : sent;
}
