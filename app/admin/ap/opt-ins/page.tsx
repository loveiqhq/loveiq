import type { Metadata } from "next";

import DashboardErrorBoundary from "@features/admin/ui/DashboardErrorBoundary";
import ApOptIns from "@features/admin/ui/ap/ApOptIns";

export const metadata: Metadata = {
  title: "AP-Analytics · User opt-ins",
  robots: { index: false, follow: false },
};

export default function ApOptInsPage() {
  return (
    <DashboardErrorBoundary label="The opt-ins page">
      <ApOptIns />
    </DashboardErrorBoundary>
  );
}
