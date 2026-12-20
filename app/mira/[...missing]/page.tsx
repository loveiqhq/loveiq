import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageMetadata } from "@shared/seo/page-metadata";

// The same title and link preview as Mira's not-found page, with no address.
export const metadata: Metadata = {
  ...pageMetadata({
    path: null,
    title: "Page not found | LoveIQ",
    description: "The page you're looking for doesn't exist.",
  }),
  robots: { index: false, follow: false },
};

/**
 * Any other address under /mira (/mira/foo, /mira/goals/1): Mira's own "not here" page
 * (../not-found.tsx) in the person's look, not the site's marketing 404 (round-2 SET-5). Only the
 * root not-found sees unmatched addresses, so this route sends them to Mira's.
 */
export default function MissingPage(): never {
  notFound();
}
