import {
  CREDIBILITY,
  FOR_YOU,
  HEADER,
  HELP,
  HERO,
  INTRO,
  LIBRARY_COPY,
  LOCKED,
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
import miraConfig from "@features/mira/content/mira-config.json";

/**
 * Everything the guide's page draws. The ui components get it as props: none of them may import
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

export type GuideContent = typeof GUIDE_CONTENT;

/**
 * All the guide's free half may draw (features/guides/ui/GuideHalfOpen.tsx): the hero, the
 * credibility quote, the intro, "Is this you?", the help, the sources and the share sheet, and
 * what the locked sections say instead of their words. Nothing else of the guide goes in, so a
 * reader who hasn't bought it is never sent the rest, even as a prop.
 */
export const GUIDE_FREE_CONTENT = {
  header: HEADER,
  navSections: NAV_SECTIONS,
  hero: HERO,
  credibility: CREDIBILITY,
  intro: INTRO,
  forYou: FOR_YOU,
  typical: TYPICAL,
  help: HELP,
  sources: SOURCES,
  share: SHARE,
  locked: LOCKED,
};

export type GuideFreeContent = typeof GUIDE_FREE_CONTENT;
