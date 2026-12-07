import type { Metadata } from "next";
import NotFoundPage from "@features/not-found/ui/NotFoundPage";
import { pageMetadata } from "@shared/seo/page-metadata";

// Its own title and preview, but no canonical and no og:url: a 404 answers at every wrong
// address, so it has no address of its own.
export const metadata: Metadata = {
  ...pageMetadata({
    path: null,
    title: "Page Not Found | LoveIQ",
    description: "The page you're looking for doesn't exist.",
  }),
  robots: { index: false },
};

export default function NotFound() {
  return <NotFoundPage />;
}
