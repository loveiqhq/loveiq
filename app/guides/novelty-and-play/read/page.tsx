import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { GUIDES, NOVELTY_PLAY_GUIDE, readGuideToken } from "@features/guide-purchase/logic/journey";
import { GUIDE_META } from "@features/guides/content/novelty-play";
import { guideAccess, showSpecialists } from "@features/guides/server/access";
import { NOVELTY_CONTENT } from "@features/guides/server/content";
import { GuidePage } from "@features/guides/ui/GuidePage";
import { HelpLines } from "@features/guides/ui/HelpLines";
import { NoveltyTheory } from "@features/guides/ui/NoveltyTheory";
import { QuickWins } from "@features/guides/ui/QuickWins";
import { headerCountry } from "@shared/http/request-country";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";

// Drawn per request: the guide's switches, and the reader's purchase.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { ...PRIVATE_PAGE_METADATA, title: GUIDE_META.title };

/**
 * The novelty and play guide (features/guides), a buyer's page: anyone else is sent to its landing
 * page, which sells it. `?preview=1` shows the whole guide outside production, for review. Mira
 * isn't on it (Mark, 28 Dec 2026), but her base styles are (`mira-root`, tailwind.config.js), as on
 * the first guide: links stop below the sticky header, and controls show the purple focus ring.
 */
export default async function NoveltyGuidePage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>;
}) {
  const [request, query, specialists] = await Promise.all([
    headers(),
    searchParams,
    showSpecialists(),
  ]);
  const access = await guideAccess({
    guide: NOVELTY_PLAY_GUIDE,
    token: readGuideToken(request.get("cookie"), NOVELTY_PLAY_GUIDE),
    preview: query.preview === "1",
  });
  if (access === "locked") redirect(GUIDES[NOVELTY_PLAY_GUIDE].landingPath);
  const c = NOVELTY_CONTENT;
  return (
    <div className="mira-root">
      <GuidePage
        content={c}
        specialists={specialists}
        theory={<NoveltyTheory copy={c.theory} tabs={c.whyTabs} />}
        quickWins={<QuickWins copy={c.quickWins} ideas={c.quickIdeas} />}
        helpLines={<HelpLines country={headerCountry(request)} />}
        redrawn
      />
    </div>
  );
}
