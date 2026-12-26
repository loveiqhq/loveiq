/**
 * /libido-blueprint/report/<token> — one person's Libido Blueprint report on its private link. Off
 * (404) unless LIBIDO_BLUEPRINT_ENABLED is "true", and 404 for a token we don't know. The texts come
 * from the private libido_blueprint_text table; before payment only the free part is sent. Once it
 * is paid, the first visit writes the reason pages' AI paragraphs (a short wait, then the stand-ins
 * show while the rest is written and stored for the next visit).
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { reasonParagraphs } from "@features/libido-blueprint/server/aiParagraphs";
import { libidoReportPayload } from "@features/libido-blueprint/server/reportView";
import {
  libidoBlueprintEnabled,
  reportCounter,
  reportTexts,
  responseByToken,
} from "@features/libido-blueprint/server/store";
import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your Libido Blueprint | Applied Psychometrics",
  // The link is the key to the report: never sent on to another site.
  referrer: "no-referrer",
  ...PRIVATE_PAGE_METADATA,
};

interface Props {
  params: Promise<{ token: string }>;
}

export default async function LibidoReportPage({ params }: Props) {
  if (!libidoBlueprintEnabled()) notFound();
  const { token } = await params;
  const stored = await responseByToken(token);
  if (!stored) notFound();
  const texts = await reportTexts();
  const ai = await reasonParagraphs(stored, texts);
  const payload = libidoReportPayload({ ...stored, ai }, texts);
  return <LibidoReportStories payload={payload} countAs={reportCounter(token, stored)} />;
}
