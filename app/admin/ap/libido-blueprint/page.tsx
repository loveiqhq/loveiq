import type { Metadata } from "next";

import DashboardErrorBoundary from "@features/admin/ui/DashboardErrorBoundary";
import ApLibidoBlueprint from "@features/admin/ui/ap/ApLibidoBlueprint";

export const metadata: Metadata = {
  title: "AP-Analytics · Libido Blueprint",
  robots: { index: false, follow: false },
};

export default function ApLibidoBlueprintPage() {
  return (
    <DashboardErrorBoundary label="The Libido Blueprint page">
      <ApLibidoBlueprint />
    </DashboardErrorBoundary>
  );
}
