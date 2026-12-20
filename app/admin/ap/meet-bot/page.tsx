import type { Metadata } from "next";

import DashboardErrorBoundary from "@features/admin/ui/DashboardErrorBoundary";
import ApMeetBot from "@features/admin/ui/ap/ApMeetBot";

export const metadata: Metadata = {
  title: "AP-Analytics · Meet bot",
  robots: { index: false, follow: false },
};

export default function ApMeetBotPage() {
  return (
    <DashboardErrorBoundary label="The Meet bot page">
      <ApMeetBot />
    </DashboardErrorBoundary>
  );
}
