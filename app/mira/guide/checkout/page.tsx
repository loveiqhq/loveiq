import type { Metadata } from "next";
import { BODY_CONFIDENCE_GUIDE } from "@features/guide-purchase/logic/journey";
import { GuideCheckoutStatus } from "@features/guide-purchase/ui/GuideCheckoutStatus";
import { STATUS_COPY } from "@features/guide-purchase/ui/unlockContent";

export const metadata: Metadata = {
  title: `${STATUS_COPY.title} | LoveIQ`,
  robots: { index: false, follow: false },
};

/**
 * The page Stripe returns a guide buyer to (success_url /mira/guide/checkout?session_id=…). It
 * reads the session in the browser and asks /api/stripe/guide/status until the payment settles
 * (features/guide-purchase/ui/GuideCheckoutStatus.tsx).
 */
export default function GuideCheckoutRoute() {
  return <GuideCheckoutStatus guide={BODY_CONFIDENCE_GUIDE} />;
}
