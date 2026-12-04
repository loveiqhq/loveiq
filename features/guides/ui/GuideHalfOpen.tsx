import { GUIDE_PRICE_CENTS, guideEuros } from "@features/guide-purchase/logic/journey";
import type { GuideFreeContent } from "@features/guides/server/content";
import { Credibility } from "./Credibility";
import { ForYou } from "./ForYou";
import { GuideHeader } from "./GuideHeader";
import { GuideRoot } from "./GuideRoot";
import { Help } from "./Help";
import { Hero } from "./Hero";
import { Intro } from "./Intro";
import { LockedCard, PracticeOutlineList } from "./LockedCard";
import { ShareSheet } from "./RateShare";
import { ShareRateProvider } from "./share-rate";
import { SourcesFooter } from "./SourcesFooter";

/**
 * The guide for a reader who hasn't bought it, while it sells (option A, Fatih 4 Dec 2026): the
 * hero, the credibility quote, the intro and "Is this you?" as the whole guide draws them, then
 * each other section as a locked card at its own anchor, each with the way to the paywall, and
 * the help and sources. It gets only the free half's content (GUIDE_FREE_CONTENT), so the page
 * holds none of the rest. Sharing stays (the header's button on phones); rating waits until the
 * guide has been read.
 */
export function GuideHalfOpen({
  content: c,
  specialists,
}: {
  content: GuideFreeContent;
  specialists: boolean;
}) {
  const unlock = `${c.locked.unlock} · ${guideEuros(GUIDE_PRICE_CENTS)}`;
  const title = (id: string) => c.navSections.find(([section]) => section === id)?.[1] ?? "";
  const card = { badge: c.locked.badge, unlock };
  return (
    <GuideRoot>
      <ShareRateProvider>
        <GuideHeader copy={c.header} sections={c.navSections} specialists={specialists} />
        <main id="main-content">
          <Hero copy={c.hero} />
          <Credibility copy={c.credibility} />
          <Intro copy={c.intro} />
          <ForYou copy={c.forYou} rows={c.typical} />
          <LockedCard
            id="why"
            anchor="chat"
            tone="bg-ap-lilac"
            title={title("why")}
            text={c.locked.why}
            {...card}
          />
          <LockedCard
            id="practices"
            tone="bg-[#faf6f4]"
            title={title("practices")}
            text={c.locked.practices}
            {...card}
          >
            <PracticeOutlineList />
          </LockedCard>
          <LockedCard
            id="library"
            tone="bg-white"
            title={title("library")}
            text={c.locked.library}
            {...card}
          />
          {specialists ? (
            <LockedCard
              id="experts"
              tone="bg-ap-lilac"
              title={title("experts")}
              text={c.locked.experts}
              {...card}
            />
          ) : null}
          <Help copy={c.help} />
        </main>
        <SourcesFooter copy={c.sources} />
        <ShareSheet copy={c.share} />
      </ShareRateProvider>
    </GuideRoot>
  );
}
