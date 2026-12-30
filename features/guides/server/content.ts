import {
  CREDIBILITY,
  FOR_YOU,
  HEADER,
  HELP,
  HERO,
  INTRO,
  LIBRARY_COPY,
  MIRA_PREVIEW,
  PRACTICE_COPY,
  RATE,
  SHARE,
  SOURCES,
  SPECIALISTS,
  THEORY,
} from "@features/guides/content/body-confidence";
import {
  CHAT_START,
  CHAT_START_CHIPS,
  LIBRARY,
  LIBRARY_TABS,
  MATCH_QUESTIONS,
  MORE_BELIEFS,
  NAV_SECTIONS,
  PAPERS,
  PRACTICES,
  SHIFTS,
  SPECIALIST_EXAMPLES,
  STAGES,
  TOP3,
  TYPICAL,
  WEEKS,
  WHY_TABS,
} from "@features/guides/content/body-confidence-lists";
import * as NOVELTY from "@features/guides/content/novelty-play";
import * as NOVELTY_LISTS from "@features/guides/content/novelty-play-lists";
import type { HeroCopy } from "@features/guides/ui/Hero";
import type { SourcesCopy } from "@features/guides/ui/SourcesFooter";
import miraConfig from "@features/mira/content/mira-config.json";

/**
 * Everything the body confidence guide's page draws. The ui components get it as props: none of them may import
 * the paid copy itself (__tests__/security/premium-content-bundle.test.ts), so it reaches the
 * browser only as the page a reader who may read it is sent.
 */
export const GUIDE_CONTENT = {
  header: HEADER,
  navSections: NAV_SECTIONS,
  hero: HERO,
  credibility: CREDIBILITY,
  intro: INTRO,
  forYou: FOR_YOU,
  typical: TYPICAL,
  theory: THEORY,
  whyTabs: WHY_TABS,
  shifts: SHIFTS,
  moreBeliefs: MORE_BELIEFS,
  mira: MIRA_PREVIEW,
  chatStart: CHAT_START,
  chatStartChips: CHAT_START_CHIPS,
  practice: PRACTICE_COPY,
  practices: PRACTICES,
  stages: STAGES,
  weeks: WEEKS,
  library: LIBRARY_COPY,
  libraryItems: LIBRARY,
  libraryTabs: LIBRARY_TABS,
  top3: TOP3,
  papers: PAPERS,
  specialists: SPECIALISTS,
  specialistExamples: SPECIALIST_EXAMPLES,
  matchQuestions: MATCH_QUESTIONS,
  help: HELP,
  sources: SOURCES,
  share: SHARE,
  rate: RATE,
  /**
   * Mira's own answer to a message about harming oneself, and her button to the support lines
   * (features/mira): her card shows them before its consent step too, sending nothing.
   */
  crisis: { reply: miraConfig.crisisMessage, support: "Need support right now?" },
};

/** What every guide's page draws; a guide's theory is its own. */
export type GuideContent = Omit<
  typeof GUIDE_CONTENT,
  | "hero"
  | "theory"
  | "whyTabs"
  | "shifts"
  | "moreBeliefs"
  | "mira"
  | "chatStart"
  | "chatStartChips"
  | "crisis"
  | "sources"
> & { hero: HeroCopy; sources: SourcesCopy };

/** Everything the novelty and play guide's page draws: the same props, its own words. */
export const NOVELTY_CONTENT = {
  header: NOVELTY.HEADER,
  navSections: NOVELTY_LISTS.NAV_SECTIONS,
  hero: NOVELTY.HERO,
  credibility: NOVELTY.CREDIBILITY,
  intro: NOVELTY.INTRO,
  forYou: NOVELTY.FOR_YOU,
  typical: NOVELTY_LISTS.TYPICAL,
  theory: NOVELTY.THEORY,
  whyTabs: NOVELTY_LISTS.WHY_TABS,
  practice: NOVELTY.PRACTICE_COPY,
  practices: NOVELTY_LISTS.PRACTICES,
  stages: NOVELTY_LISTS.STAGES,
  weeks: NOVELTY_LISTS.WEEKS,
  quickWins: NOVELTY.QUICK_WINS,
  quickIdeas: NOVELTY_LISTS.QUICK_IDEAS,
  library: NOVELTY.LIBRARY_COPY,
  libraryItems: NOVELTY_LISTS.LIBRARY,
  libraryTabs: LIBRARY_TABS,
  top3: NOVELTY_LISTS.TOP3,
  papers: NOVELTY_LISTS.PAPERS,
  specialists: SPECIALISTS,
  specialistExamples: NOVELTY_LISTS.SPECIALIST_EXAMPLES,
  matchQuestions: NOVELTY_LISTS.MATCH_QUESTIONS,
  help: NOVELTY.HELP,
  sources: NOVELTY.SOURCES,
  share: NOVELTY.SHARE,
  rate: RATE,
} satisfies GuideContent & Record<string, unknown>;
