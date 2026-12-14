import type { Metadata } from "next";
import TrustZonePage from "@features/trust-zone/ui/TrustZonePage";
import { pageMetadata } from "@shared/seo/page-metadata";

// One description for search results and link previews alike: until December 2026 the previews
// kept an older, shorter wording of it.
export const metadata: Metadata = pageMetadata({
  path: "/trust-zone",
  title: "Trust Zone | LoveIQ — Privacy, Security & Ethics",
  description:
    "See how LoveIQ protects your privacy: encryption, anonymity and ethical data practices. Your most intimate answers deserve the highest level of security.",
});

export default function Page() {
  return <TrustZonePage />;
}
