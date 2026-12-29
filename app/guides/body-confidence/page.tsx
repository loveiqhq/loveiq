import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GuideLanding } from "@features/guide-landing/ui/GuideLanding";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDES,
  GUIDE_PRICE_CENTS,
} from "@features/guide-purchase/logic/journey";
import { guidePaywallOn } from "@features/guide-purchase/server/paywall";
import { GUIDE_META } from "@features/guides/content/body-confidence";
import { showSpecialists } from "@features/guides/server/access";
import WFooterSection from "@features/landing/ui/white/WFooterSection";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.loveiq.org";
const url = `${siteUrl}${GUIDES[BODY_CONFIDENCE_GUIDE].landingPath}`;

// Drawn per request: the guide's switches decide whether it is on sale and what it includes.
export const dynamic = "force-dynamic";

/** Out of search for now; the link preview is Mira's card, as on the guide's other pages. */
export const metadata: Metadata = {
  title: GUIDE_META.title,
  description: GUIDE_META.description,
  robots: { index: false, follow: false },
  alternates: { canonical: url },
  openGraph: {
    title: GUIDE_META.title,
    description: GUIDE_META.description,
    url,
    siteName: "LoveIQ",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/mira/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Mira, your AI coach for body confidence in sex, by LoveIQ",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: GUIDE_META.title,
    description: GUIDE_META.description,
  },
};

/**
 * The body confidence guide's landing page (features/guide-landing). While the guide isn't sold
 * (guide_paywall off in production) it sends the reader to the free guide, as the paywall does.
 */
export default async function GuideLandingRoute() {
  if (!(await guidePaywallOn())) redirect(GUIDES[BODY_CONFIDENCE_GUIDE].path);
  const specialists = await showSpecialists();
  return (
    <>
      <GuideLanding
        guide={BODY_CONFIDENCE_GUIDE}
        priceCents={GUIDE_PRICE_CENTS}
        specialists={specialists}
      />
      {/* The landing pages' own footer (Mark, 5 Dec 2026: "lets go with what we currently have on
          the landing pages"), outside the page's .glp, whose resets would change it. */}
      <WFooterSection />
    </>
  );
}
