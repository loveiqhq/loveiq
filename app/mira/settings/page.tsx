import type { Metadata } from "next";
import { miraLinkPreview } from "@features/mira/link-preview";
import { redirect } from "next/navigation";
import { MVP_ONLY } from "@features/mira/server/config";
import { getMiraAccount } from "@features/mira/server/session";
import { whatsappConfig } from "@features/mira/server/whatsapp-api";
import MiraSettings from "@features/mira/ui/MiraSettings";
import SecuritySettings from "@features/mira/ui/account/SecuritySettings";
import ChecksSettings from "@features/mira/ui/checks/ChecksSettings";
import { JournalSettings } from "@features/mira/ui/journal/JournalSettings";
import SharedReviewSettings from "@features/mira/ui/reviews/SharedReviewSettings";
import { WhatsAppSettings } from "@features/mira/ui/WhatsAppSettings";
import { WeeklySessionSettings } from "@features/mira/ui/weekly-session/WeeklySessionSettings";

export const metadata: Metadata = {
  title: "Settings | LoveIQ",
  robots: { index: false, follow: false },
  ...miraLinkPreview("/mira/settings"),
};

export const dynamic = "force-dynamic";

export default async function Page() {
  if (!(await getMiraAccount())) redirect("/mira/start?next=%2Fmira%2Fsettings");
  return (
    <MiraSettings
      security={<SecuritySettings />}
      // The MVP hides self-checks, the journal and weekly sessions (config.ts).
      checks={MVP_ONLY ? null : <ChecksSettings />}
      whatsapp={whatsappConfig() ? <WhatsAppSettings /> : null}
      sharedReview={<SharedReviewSettings />}
      journal={MVP_ONLY ? null : <JournalSettings />}
      weeklySession={MVP_ONLY ? null : <WeeklySessionSettings />}
    />
  );
}
