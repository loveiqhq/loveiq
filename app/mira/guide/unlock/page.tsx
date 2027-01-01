import type { Metadata } from "next";
import { BODY_CONFIDENCE_GUIDE } from "@features/guide-purchase/logic/journey";
import {
  guideUnlockPage,
  type GuideUnlockSearch,
} from "@features/guide-purchase/server/unlock-page";
import { CREDIBILITY, GUIDE_META } from "@features/guides/content/body-confidence";
import { miraLinkPreview } from "@features/mira/link-preview";

// Drawn per request: the guide's switches, and whether this browser already bought it.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: GUIDE_META.title,
  robots: { index: false, follow: false },
  ...miraLinkPreview("/mira/guide/unlock", GUIDE_META.title, GUIDE_META.description),
};

/** The body confidence guide's paywall (features/guide-purchase/server/unlock-page.tsx). */
export default function GuideUnlockRoute({
  searchParams,
}: {
  searchParams: Promise<GuideUnlockSearch>;
}) {
  return guideUnlockPage({ guide: BODY_CONFIDENCE_GUIDE, quote: CREDIBILITY, searchParams });
}
