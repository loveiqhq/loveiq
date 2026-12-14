import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PracticeStages } from "@features/guide-landing/ui/PracticeStages";
import {
  GUIDE_PATH,
  GUIDE_PRICE_CENTS,
  GUIDE_UNLOCK_PATH,
  readGuideToken,
} from "@features/guide-purchase/logic/journey";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { hasPaidGuide } from "@features/guide-purchase/server/purchase";
import { GuideUnlockPage } from "@features/guide-purchase/ui/GuideUnlockPage";
import { unlockNoticeOf } from "@features/guide-purchase/ui/unlockContent";
import { CREDIBILITY, GUIDE_META } from "@features/guides/content/body-confidence";
import { showSpecialists } from "@features/guides/server/access";
import { miraLinkPreview } from "@features/mira/link-preview";
import logger from "@shared/observability/logger";

// Drawn per request: the guide's switches, and whether this browser already bought it.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: GUIDE_META.title,
  robots: { index: false, follow: false },
  ...miraLinkPreview(GUIDE_UNLOCK_PATH, GUIDE_META.title, GUIDE_META.description),
};

/**
 * A failed lookup shows the paywall: the email's link (/mira/guide/open) still opens the guide,
 * and the checkout route looks again before it charges.
 */
async function ownsGuide(token: string): Promise<boolean> {
  try {
    return await hasPaidGuide(token);
  } catch {
    logger.warn("guide purchase: paywall lookup failed, the paywall shows");
    return false;
  }
}

/**
 * The body confidence guide's paywall (features/guide-purchase). While the guide isn't sold
 * (guide_paywall off in production) it sends the reader to the free guide; a browser that
 * bought it goes straight to its guide. `?open=` (from /mira/guide/open) and
 * `?checkout=cancelled` (Stripe's cancel_url) say why the reader is here, from a fixed list.
 */
export default async function GuideUnlockRoute({
  searchParams,
}: {
  searchParams: Promise<{ open?: string | string[]; checkout?: string | string[] }>;
}) {
  if (!(await guidePaywallOn())) redirect(GUIDE_PATH);
  const [request, query, specialists] = await Promise.all([
    headers(),
    searchParams,
    showSpecialists(),
  ]);
  const token = readGuideToken(request.get("cookie"));
  if (token && (await ownsGuide(token))) redirect(GUIDE_PATH);

  return (
    <GuideUnlockPage
      priceCents={GUIDE_PRICE_CENTS}
      specialists={specialists}
      notice={unlockNoticeOf(query)}
      practices={<PracticeStages column />}
      quote={{
        label: CREDIBILITY.label,
        quote: CREDIBILITY.quote,
        name: CREDIBILITY.name,
        role: CREDIBILITY.role,
        portrait: CREDIBILITY.portrait,
        portraitAlt: CREDIBILITY.portraitAlt,
      }}
    />
  );
}
