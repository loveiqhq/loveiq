import type { ReactNode } from "react";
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
import { Practices } from "./Practices";
import { FloatingActions, RatePhone, ShareSheet } from "./RateShare";
import { ShareRateProvider } from "./share-rate";
import { SourcesFooter } from "./SourcesFooter";
import { Specialists } from "./Specialists";

/**
 * A guide, section by section as Mark's boards draw it: "MVP v2" (2 Dec 2026) for body confidence,
 * "NP-Guide-desktop" (28 Dec 2026) for novelty and play. The copy comes in as props
 * (features/guides/server/content.ts). `specialists` shows the specialist match, which production
 * keeps off until it may store what it asks for.
 *
 * What a guide has of its own comes from its route: `theory` (its explanation, and Mira's card
 * where she is on the page), `quickWins`, under the practices, and `helpLines`, where no Mira has
 * them. `redrawn` is the look of the later board: filled steps, and labels in sentence case.
 */
export function GuidePage({
  content: c,
  specialists,
  theory,
  quickWins,
  helpLines,
  mira = false,
  redrawn = false,
}: {
  content: GuideContent;
  specialists: boolean;
  theory: ReactNode;
  quickWins?: ReactNode;
  helpLines?: ReactNode;
  mira?: boolean;
  redrawn?: boolean;
}) {
  return (
    <GuideRoot sentenceLabels={redrawn}>
      <ShareRateProvider>
        <GuideOpened />
        <GuideHeader copy={c.header} sections={c.navSections} specialists={specialists} />
        <main id="main-content">
          <Hero copy={c.hero} />
          <Credibility copy={c.credibility} />
          <Intro copy={c.intro} filled={redrawn} />
          <ForYou copy={c.forYou} rows={c.typical} />
          {theory}
          <Practices copy={c.practice} practices={c.practices} stages={c.stages} weeks={c.weeks}>
            {quickWins}
          </Practices>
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
          <Help copy={c.help}>{helpLines}</Help>
          <RatePhone copy={c.rate} share={c.share} />
        </main>
        <SourcesFooter copy={c.sources} mira={mira} />
        <FloatingActions rate={c.rate} share={c.share} />
        <ShareSheet copy={c.share} />
      </ShareRateProvider>
    </GuideRoot>
  );
}
