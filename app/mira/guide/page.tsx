import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDES,
  readGuideToken,
} from "@features/guide-purchase/logic/journey";
import { GUIDE_META } from "@features/guides/content/body-confidence";
import { guideAccess, showSpecialists } from "@features/guides/server/access";
import { GUIDE_CONTENT } from "@features/guides/server/content";
import { GuidePage } from "@features/guides/ui/GuidePage";
import { MiraPreview } from "@features/guides/ui/MiraPreview";
import { Theory } from "@features/guides/ui/Theory";
import { miraLinkPreview } from "@features/mira/link-preview";
import { headerCountry } from "@features/mira/server/crisis";
import { isMinor } from "@features/mira/server/minor";
import { getMiraAccount } from "@features/mira/server/session";

// Drawn per request, like every Mira page: the guide's switches, and the reader's purchase.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: GUIDE_META.title,
  robots: { index: true, follow: true },
  ...miraLinkPreview("/mira/guide", GUIDE_META.title, GUIDE_META.description),
};

/**
 * The body confidence guide (features/guides). Mira links to its practices by number
 * (#practice-1 to 7). While it sells (features/guides/server/access.ts), only a buyer reads it:
 * anyone else is sent to its landing page, which sells it (Mark, 8 Dec 2026: no part of the guide
 * is readable without paying). `?preview=1` shows the whole guide outside production, for review.
 * The guide's Mira card is the real Mira: like /mira's
 * page, this one reads whether the visitor is signed in and whether this browser or account was
 * stopped as under 18 (unsure is not stopped: the chat route still stops every message). The
 * visitor's country orders the support lines she shows.
 */
export default async function MiraGuidePage({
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
    guide: BODY_CONFIDENCE_GUIDE,
    token: readGuideToken(request.get("cookie"), BODY_CONFIDENCE_GUIDE),
    preview: query.preview === "1",
  });
  if (access === "locked") redirect(GUIDES[BODY_CONFIDENCE_GUIDE].landingPath);
  const account = await getMiraAccount();
  const stopped = await isMinor(account?.id ?? null).catch(() => false);
  const c = GUIDE_CONTENT;
  return (
    <GuidePage
      content={c}
      specialists={specialists}
      theory={
        <Theory copy={c.theory} tabs={c.whyTabs} shifts={c.shifts} moreBeliefs={c.moreBeliefs}>
          <MiraPreview
            copy={c.mira}
            start={c.chatStart}
            startChips={c.chatStartChips}
            crisis={{ ...c.crisis, country: headerCountry(request) }}
            signedIn={Boolean(account)}
            stopped={stopped}
          />
        </Theory>
      }
      mira
    />
  );
}
