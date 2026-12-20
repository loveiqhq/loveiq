import type { GuideContent } from "@features/guides/server/content";
import { Credibility } from "./Credibility";
import { ForYou } from "./ForYou";
import { GuideHeader } from "./GuideHeader";
import { GuideOpened } from "./GuideOpened";
import { GuideRoot } from "./GuideRoot";
import { Help } from "./Help";
import { Hero } from "./Hero";
import { Intro } from "./Intro";
import { Library } from "./Library";
import { MiraPreview } from "./MiraPreview";
import { Practices } from "./Practices";
import { FloatingActions, RatePhone, ShareSheet } from "./RateShare";
import { ShareRateProvider } from "./share-rate";
import { SourcesFooter } from "./SourcesFooter";
import { Specialists } from "./Specialists";
import { Theory } from "./Theory";

/**
 * The body confidence guide, section by section as Mark's board "MVP v2" (2 Dec 2026) draws it.
 * The copy comes in as props (features/guides/server/content.ts). `specialists` shows the
 * specialist match, which production keeps off until it may store what it asks for. `country`
 * (two letters, or null) puts that country's support lines first in Mira's card; `signedIn` and
 * `stopped` (under 18) are hers, read by the page as /mira's page reads them.
 */
export function GuidePage({
  content: c,
  specialists,
  country = null,
  signedIn = false,
  stopped = false,
}: {
  content: GuideContent;
  specialists: boolean;
  country?: string | null;
  signedIn?: boolean;
  stopped?: boolean;
}) {
  return (
    <GuideRoot>
      <ShareRateProvider>
        <GuideOpened />
        <GuideHeader copy={c.header} sections={c.navSections} specialists={specialists} />
        <main id="main-content">
          <Hero copy={c.hero} />
          <Credibility copy={c.credibility} />
          <Intro copy={c.intro} />
          <ForYou copy={c.forYou} rows={c.typical} />
          <Theory copy={c.theory} tabs={c.whyTabs} shifts={c.shifts} moreBeliefs={c.moreBeliefs}>
            <MiraPreview
              copy={c.mira}
              start={c.chatStart}
              startChips={c.chatStartChips}
              crisis={{ ...c.crisis, country }}
              signedIn={signedIn}
              stopped={stopped}
            />
          </Theory>
          <Practices copy={c.practice} practices={c.practices} stages={c.stages} weeks={c.weeks} />
          <Library
            copy={c.library}
            items={c.libraryItems}
            tabs={c.libraryTabs}
            papers={c.papers}
            top3={c.top3}
          />
          {specialists ? (
            <Specialists
              copy={c.specialists}
              examples={c.specialistExamples}
              questions={c.matchQuestions}
            />
          ) : null}
          <Help copy={c.help} />
          <RatePhone copy={c.rate} share={c.share} />
        </main>
        <SourcesFooter copy={c.sources} />
        <FloatingActions rate={c.rate} share={c.share} />
        <ShareSheet copy={c.share} />
      </ShareRateProvider>
    </GuideRoot>
  );
}
