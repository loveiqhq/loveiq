/**
 * /libido-blueprint/checkout — where Stripe returns a Libido Blueprint reader: ?session_id= after
 * paying (the page asks /api/stripe/libido-blueprint/status until the payment settles, then opens the
 * report), ?cancelled=1 after leaving checkout (back to the report). Off (404) unless
 * LIBIDO_BLUEPRINT_ENABLED is "true". It never sees the report's token: the tab kept its own way back.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { libidoBlueprintEnabled } from "@features/libido-blueprint/server/store";
import { LibidoCheckoutStatus } from "@features/libido-blueprint/ui/LibidoCheckoutStatus";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your payment | Applied Psychometrics",
  referrer: "no-referrer",
  ...PRIVATE_PAGE_METADATA,
};

export default function LibidoCheckoutPage() {
  if (!libidoBlueprintEnabled()) notFound();
  return <LibidoCheckoutStatus />;
}
