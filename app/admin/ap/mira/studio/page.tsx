import type { Metadata } from "next";

import DashboardErrorBoundary from "@features/admin/ui/DashboardErrorBoundary";
import ApCoachStudio from "@features/admin/ui/ap/ApCoachStudio";

export const metadata: Metadata = {
  title: "AP-Analytics · Coach studio",
  robots: { index: false, follow: false },
};

/** AP › AI coach › Coach studio (board 09): the coaches' settings, versions and test chat. */
export default function ApCoachStudioPage() {
  return (
    <DashboardErrorBoundary label="The coach studio">
      <ApCoachStudio />
    </DashboardErrorBoundary>
  );
}
