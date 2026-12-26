import type { Metadata } from "next";

import { SURVEY_MINUTES } from "@features/libido-blueprint/logic/items";
import { COMPANY_SITE } from "@shared/env/company-site";

const title = "Libido Blueprint | Applied Psychometrics";
const description = `A ${SURVEY_MINUTES}-minute test about how your desire works: what turns you on, what switches you off, where your desire goes and what’s getting in the way.`;
const image = {
  url: `${COMPANY_SITE}/og.jpg`,
  width: 1200,
  height: 630,
  alt: "Applied Psychometrics. Start improving your challenges.",
};

/** How a link to any of the test's pages previews: as the company's, not with the root's LoveIQ. */
export const metadata: Metadata = {
  title,
  description,
  manifest: null, // the root's is LoveIQ's, and this site serves none
  openGraph: {
    title,
    description,
    siteName: "Applied Psychometrics",
    type: "website",
    locale: "en_US",
    images: [image],
  },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function LibidoBlueprintLayout({ children }: { children: React.ReactNode }) {
  return children;
}
