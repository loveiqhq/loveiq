/**
 * /libido-blueprint — the Libido Blueprint survey (Desire Blueprint until 15 Dec 2026). Off (404) unless
 * LIBIDO_BLUEPRINT_ENABLED is "true": staging only until launch. The licensed wording comes from the
 * database (libido_blueprint_text), never from this public repo.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ITEMS, withWording } from "@features/libido-blueprint/logic/items";
import { libidoBlueprintEnabled, licensedText } from "@features/libido-blueprint/server/store";
import LibidoBlueprintSurvey from "@features/libido-blueprint/ui/LibidoBlueprintSurvey";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { ...PRIVATE_PAGE_METADATA };

export default async function LibidoBlueprintPage() {
  if (!libidoBlueprintEnabled()) notFound();
  return <LibidoBlueprintSurvey items={withWording(ITEMS, await licensedText())} />;
}
