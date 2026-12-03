import type { Metadata } from "next";
import { headers } from "next/headers";
import { GUIDE_META, LOCKED } from "@features/guides/content/body-confidence";
import { canReadGuide, showSpecialists } from "@features/guides/server/access";
import { GUIDE_CONTENT } from "@features/guides/server/content";
import { GuideLocked } from "@features/guides/ui/GuideLocked";
import { GuidePage } from "@features/guides/ui/GuidePage";
import { miraLinkPreview } from "@features/mira/link-preview";
import { headerCountry } from "@features/mira/server/crisis";
import { isMinor } from "@features/mira/server/minor";
import { getMiraAccount } from "@features/mira/server/session";

// Drawn per request, like every Mira page: the guide's two switches apply as they change.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: GUIDE_META.title,
  robots: { index: false, follow: false },
  ...miraLinkPreview("/mira/guide", GUIDE_META.title, GUIDE_META.description),
};

/**
 * The body confidence guide (features/guides). Mira links to its practices by number
 * (#practice-1 to 7). With the paywall's switch on, the page holds none of the guide. Its Mira
 * card is the real Mira: like /mira's page, this one reads whether the visitor is signed in and
 * whether this browser or account was stopped as under 18 (unsure is not stopped: the chat route
 * still stops every message). The visitor's country orders the support lines she shows.
 */
export default async function MiraGuidePage() {
  if (!(await canReadGuide())) return <GuideLocked copy={LOCKED} />;
  const [specialists, request, account] = await Promise.all([
    showSpecialists(),
    headers(),
    getMiraAccount(),
  ]);
  const stopped = await isMinor(account?.id ?? null).catch(() => false);
  return (
    <GuidePage
      content={GUIDE_CONTENT}
      specialists={specialists}
      country={headerCountry(request)}
      signedIn={Boolean(account)}
      stopped={stopped}
    />
  );
}
