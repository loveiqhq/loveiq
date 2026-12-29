/**
 * /libido-blueprint/report/<token>/why — where an answer in our last email, "What held you back?",
 * lands (its `?r=` is a cookie by then: logic/heldBack.ts). The reader's private link is the key, as
 * for the report itself: off (404) with the test, and for a token we don't know. Loading it keeps
 * nothing; its script does (LibidoHeldBack).
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { eur } from "@features/email-journeys/emails/facts";
import { HELD_BACK_COOKIE } from "@features/libido-blueprint/logic/heldBack";
import {
  heldBackAnswer,
  libidoBlueprintEnabled,
  responseByToken,
} from "@features/libido-blueprint/server/store";
import LibidoHeldBack from "@features/libido-blueprint/ui/LibidoHeldBack";
import { CHOOSE_PRICE_CUSTOM_MIN_CENTS } from "@features/report/logic/choosePrice";
import { isUnlockReason } from "@features/unlock-feedback/logic/reasons";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your answer | Applied Psychometrics",
  // The link is the key to the report: never sent on to another site.
  referrer: "no-referrer",
  ...PRIVATE_PAGE_METADATA,
};

export default async function LibidoHeldBackPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!libidoBlueprintEnabled()) notFound();
  const { token } = await params;
  const stored = await responseByToken(token);
  if (!stored) notFound();
  const tap = (await cookies()).get(HELD_BACK_COOKIE)?.value;
  const tapped = isUnlockReason(tap) ? tap : null;
  return (
    <LibidoHeldBack
      token={token}
      tapped={tapped}
      kept={tapped ? null : await heldBackAnswer(stored.id)}
      from={stored.unlocked_at ? null : eur(CHOOSE_PRICE_CUSTOM_MIN_CENTS)}
    />
  );
}
