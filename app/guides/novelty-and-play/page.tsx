import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GuideLanding } from "@features/guide-landing/ui/GuideLanding";
import {
  GUIDES,
  GUIDE_PRICE_CENTS,
  NOVELTY_PLAY_GUIDE,
} from "@features/guide-purchase/logic/journey";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { GUIDE_META } from "@features/guides/content/novelty-play";
import { showSpecialists } from "@features/guides/server/access";
import WFooterSection from "@features/landing/ui/white/WFooterSection";
import { pageMetadata } from "@shared/seo/page-metadata";

// Drawn per request: the guide's switches decide whether it is on sale and what it includes.
export const dynamic = "force-dynamic";

/** Out of search for now, as the body confidence guide's landing page. */
export const metadata: Metadata = {
  ...pageMetadata({ path: "/guides/novelty-and-play", ...GUIDE_META }),
  robots: { index: false, follow: false },
};

/**
 * The novelty and play guide's landing page (features/guide-landing), as the body confidence
 * guide's: while the guides aren't sold it sends the reader to the free guide.
 */
export default async function NoveltyGuideLandingRoute() {
  if (!(await guidePaywallOn())) redirect(GUIDES[NOVELTY_PLAY_GUIDE].path);
  const specialists = await showSpecialists();
  return (
    <>
      <GuideLanding
        guide={NOVELTY_PLAY_GUIDE}
        priceCents={GUIDE_PRICE_CENTS}
        specialists={specialists}
      />
      <WFooterSection />
    </>
  );
}
