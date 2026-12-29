import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PracticeStages } from "@features/guide-landing/ui/PracticeStages";
import {
  GUIDES,
  GUIDE_PRICE_CENTS,
  readGuideToken,
  type GuideId,
} from "@features/guide-purchase/logic/journey";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { hasPaidGuide } from "@features/guide-purchase/server/purchase";
import {
  GuideUnlockPage,
  type GuideUnlockQuote,
} from "@features/guide-purchase/ui/GuideUnlockPage";
import { unlockNoticeOf } from "@features/guide-purchase/ui/unlockContent";
import { showSpecialists } from "@features/guides/server/access";
import logger from "@shared/observability/logger";

export interface GuideUnlockSearch {
  open?: string | string[];
  checkout?: string | string[];
}

/**
 * A failed lookup shows the paywall: the email's link (/mira/guide/open) still opens the guide,
 * and the checkout route looks again before it charges.
 */
async function ownsGuide(token: string, guide: GuideId): Promise<boolean> {
  try {
    return await hasPaidGuide(token, guide);
  } catch {
    logger.warn("guide purchase: paywall lookup failed, the paywall shows");
    return false;
  }
}

/**
 * A guide's paywall. While the guides aren't sold (guide_paywall off in production) it sends the
 * reader to the free guide; a browser that bought this one goes straight to it. `?open=` (from
 * /mira/guide/open) and `?checkout=cancelled` (Stripe's cancel_url) say why the reader is here,
 * from a fixed list. `quote` may carry more of the guide (its CREDIBILITY): only the fields the
 * page shows reach the browser.
 */
export async function guideUnlockPage({
  guide,
  quote: { label, quote, name, role, portrait, portraitAlt },
  searchParams,
}: {
  guide: GuideId;
  quote: GuideUnlockQuote;
  searchParams: Promise<GuideUnlockSearch>;
}) {
  const { path } = GUIDES[guide];
  if (!(await guidePaywallOn())) redirect(path);
  const [request, query, specialists] = await Promise.all([
    headers(),
    searchParams,
    showSpecialists(),
  ]);
  const token = readGuideToken(request.get("cookie"), guide);
  if (token && (await ownsGuide(token, guide))) redirect(path);

  return (
    <GuideUnlockPage
      guide={guide}
      priceCents={GUIDE_PRICE_CENTS}
      specialists={specialists}
      notice={unlockNoticeOf(query)}
      practices={<PracticeStages guide={guide} column />}
      quote={{ label, quote, name, role, portrait, portraitAlt }}
    />
  );
}
