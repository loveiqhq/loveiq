import type { Metadata } from "next";
import { NOVELTY_PLAY_GUIDE } from "@features/guide-purchase/logic/journey";
import {
  guideUnlockPage,
  type GuideUnlockSearch,
} from "@features/guide-purchase/server/unlock-page";
import { CREDIBILITY, GUIDE_META } from "@features/guides/content/novelty-play";
import { pageMetadata } from "@shared/seo/page-metadata";

// Drawn per request: the guide's switches, and whether this browser already bought it.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...pageMetadata({ path: "/guides/novelty-and-play/unlock", ...GUIDE_META }),
  robots: { index: false, follow: false },
};

/**
 * The novelty and play guide's paywall (features/guide-purchase/server/unlock-page.tsx), on the
 * base styles its guide has (read/page.tsx).
 */
export default async function NoveltyGuideUnlockRoute({
  searchParams,
}: {
  searchParams: Promise<GuideUnlockSearch>;
}) {
  return (
    <div className="mira-root">
      {await guideUnlockPage({ guide: NOVELTY_PLAY_GUIDE, quote: CREDIBILITY, searchParams })}
    </div>
  );
}
