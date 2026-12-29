import type { Metadata } from "next";
import { NOVELTY_PLAY_GUIDE } from "@features/guide-purchase/logic/journey";
import { GuideCheckoutStatus } from "@features/guide-purchase/ui/GuideCheckoutStatus";
import { STATUS_COPY } from "@features/guide-purchase/ui/unlockContent";

export const metadata: Metadata = {
  title: `${STATUS_COPY.title} | LoveIQ`,
  robots: { index: false, follow: false },
};

/** The page Stripe returns a novelty and play guide's buyer to, as /mira/guide/checkout. */
export default function NoveltyGuideCheckoutRoute() {
  return <GuideCheckoutStatus guide={NOVELTY_PLAY_GUIDE} />;
}
