import type { Metadata } from "next";
import { headers } from "next/headers";
import { after } from "next/server";
import SurveyPage from "@features/survey/ui/SurveyPage";
import { readPrepaidToken, type SurveyJourney } from "@features/pay-to-start/logic/journey";
import { findEntitlementByToken } from "@features/pay-to-start/server/entitlement";
import { recordSurveyPageView } from "@shared/observability/recordVisit";
import { gatePriceTestForVisit, surveySheetsForVisit } from "@features/survey/server/sheetSwitches";
import {
  detailsQuestionsForVisit,
  microRewardsForVisit,
  survey2ForVisit,
} from "@features/survey/server/survey2Switch";
import { guideForAllVisit } from "@features/survey/server/guideSwitch";
import { skipsWizardForVisit } from "@features/survey/server/wizardSkip";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";
import { siteUrl } from "@shared/seo/site-url";

export const metadata: Metadata = {
  title: "Survey Intro | LoveIQ",
  description:
    "Prepare to discover your sexual archetypes with LoveIQ's science-backed assessment. This short guide helps you get the most meaningful and accurate results.",
  // Out of search results, like the report; the share tags below still serve a pasted link.
  ...PRIVATE_PAGE_METADATA,
  openGraph: {
    title: "Survey Intro | LoveIQ",
    description:
      "Prepare to discover your sexual archetypes with LoveIQ's science-backed assessment.",
    url: `${siteUrl}/survey`,
    siteName: "LoveIQ",
    type: "website",
    images: [
      {
        url: `${siteUrl}/images/og-image.png`,
        width: 1200,
        height: 630,
        alt: "LoveIQ - Science-backed sexual psychology assessment",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Survey Intro | LoveIQ",
    description:
      "Prepare to discover your sexual archetypes with LoveIQ's science-backed assessment.",
    images: [`${siteUrl}/images/og-image.png`],
  },
};

/**
 * A visitor who paid before the survey (pay to start): their entitlement cookie holds an
 * unused entitlement that is paid or still settling. Null for everyone else, and on any
 * failure, which leaves the survey exactly as it is for everyone.
 */
async function payToStartJourney(cookieHeader: string | null): Promise<SurveyJourney | null> {
  const token = readPrepaidToken(cookieHeader);
  if (!token) return null;
  try {
    const entitlement = await findEntitlementByToken(token);
    if (!entitlement || entitlement.consumed_submission_id) return null;
    if (entitlement.status !== "succeeded" && entitlement.status !== "pending") return null;
    return {
      kind: "pay_to_start",
      paid: entitlement.status === "succeeded",
    };
  } catch {
    return null;
  }
}

interface SurveyRouteProps {
  /** Next always passes it; a direct call (features/pay-to-start/tests) may not. */
  searchParams?: Promise<{
    sheets?: string | string[];
    price?: string | string[];
    order?: string | string[];
    guide?: string | string[];
    details?: string | string[];
    rewards?: string | string[];
    variant?: string | string[];
  }>;
}

export default async function Page({ searchParams }: SurveyRouteProps = {}) {
  /**
   * Consent-independent daily survey-page count. Middleware flags the first
   * survey view per browser per day via `x-liq-new-survey`; record it AFTER the
   * response so it never blocks render, exactly as the root layout does for
   * `x-liq-new-visit`.
   *
   * This is the numerator that can honestly sit under "Visits": same writer,
   * same throwaway per-day id, same Berlin day, same consent posture. The
   * browser-posted `survey_engine_mount` beside it needs the `__liq_vid` cookie,
   * which is only minted after someone accepts — see recordSurveyPageView.
   */
  const headersList = await headers();
  const newSurveyVariant = headersList.get("x-liq-new-survey");
  if (newSurveyVariant) {
    const utmSource = headersList.get("x-liq-new-visit-utm") ?? undefined;
    after(() => recordSurveyPageView(newSurveyVariant, utmSource));
  }

  const params =
    searchParams ??
    Promise.resolve({
      sheets: undefined,
      price: undefined,
      order: undefined,
      guide: undefined,
      details: undefined,
      rewards: undefined,
      variant: undefined,
    });
  const [journey, sheets, gatePrice, survey2, guideForAll, details, rewards, skipsWizard] =
    await Promise.all([
      payToStartJourney(headersList.get("cookie")),
      // The sheets between questions: their switches, or a staging preview (?sheets=all).
      params.then((p) => surveySheetsForVisit(p.sheets)),
      // Choose your price, on either half of the picker test: its switch, or a staging preview
      // (?price=1).
      params.then((p) => gatePriceTestForVisit(p.price)),
      // Survey 2.0: its switch, or a staging preview (?order=survey2). One answer for the consent and
      // for the order a fresh run is asked, so the two never mix.
      params.then((p) => survey2ForVisit(p.order)),
      // The short guide for every run: its switch, or a staging preview (?guide=all). It changes only
      // the cards before the consent; the consent and the questions follow `survey2`.
      params.then((p) => guideForAllVisit(p.guide)),
      // The test of Survey 2.0's last questions: "test" while its switch is on, or a staging
      // preview's version (?details=a|b). A run keeps the version it began with (useSurveyState).
      params.then((p) => detailsQuestionsForVisit(p.details)),
      // The six micro-rewards: "test" while their switch is on, or a staging preview's half
      // (?rewards=on|off). A run keeps the half it began with (useSurveyState).
      params.then((p) => microRewardsForVisit(p.rewards)),
      // The version of "Skip the landing page" that skips the wizard too: the browser's landing
      // cookie while the test runs, or a check of it (?variant=lp_wizard_skipped).
      params.then((p) => skipsWizardForVisit(p.variant, headersList.get("cookie"))),
    ]);
  return (
    <SurveyPage
      journey={journey}
      sheets={sheets}
      gatePrice={gatePrice}
      survey2={survey2}
      guideForAll={guideForAll}
      details={details}
      rewards={rewards}
      // Someone who paid before the survey came from their own offer: never part of this test.
      skipsWizard={skipsWizard && !journey}
    />
  );
}
