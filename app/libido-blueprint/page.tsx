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

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Libido Blueprint | Applied Psychometrics",
  robots: { index: false, follow: false },
};

export default async function LibidoBlueprintPage() {
  if (!libidoBlueprintEnabled()) notFound();
  const wording = await licensedText();
  const items = withWording(ITEMS, wording);
  return (
    <LibidoBlueprintSurvey
      items={items}
      intros={{
        sesii: wording.get("intro.sesii")?.text ?? "",
        sdi2: wording.get("intro.sdi2")?.text ?? "",
      }}
    />
  );
}
