import type { Metadata } from "next";
import { headers } from "next/headers";
import LandingPageWhite from "@features/landing/ui/white/LandingPageWhite";
import LandingPageWhiteV1 from "@features/landing/ui/white-v1/LandingPageWhiteV1";
import LandingPagePainPoint from "@features/landing/ui/painpoint/LandingPagePainPoint";
import {
  LANDING_VARIANT_HEADER,
  normalizeLandingVariant,
  skipsLandingPage,
} from "@shared/experiments/landingVariant";
import { jsonLdString } from "@shared/seo/json-ld";
import { organizationId, researcherPersonsJsonLd } from "@shared/seo/structured-data";
import { faqs } from "@/data/faqs";
import { SURVEY_FREE_LINE } from "@features/landing/logic/freeClaims";
import { siteUrl } from "@shared/seo/site-url";
import { SITE_DESCRIPTION, SITE_TITLE, pageMetadata } from "@shared/seo/page-metadata";

// The home page names itself: the root layout hands out no canonical or og:url.
export const metadata: Metadata = pageMetadata({
  path: "/",
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
});

// SoftwareApplication describes the product itself, so it lives on the homepage
// (the page about the product) rather than site-wide — keeps the aggregateRating
// off pages that are not about the app. publisher reconciles to the Organization
// node emitted in app/layout.tsx via its shared @id.
const assessmentId = `${siteUrl}/#assessment`;

const softwareApplicationSchema = {
  "@context": "https://schema.org",
  // Dual-typed: SoftwareApplication is the broad type, WebApplication the precise
  // one. The 2026-08-02 GEO audit found engines never describing this as a web tool
  // you can go and use; WebApplication is the type they match on. Both are emitted
  // because SoftwareApplication is the parent and some consumers only match that.
  "@type": ["SoftwareApplication", "WebApplication"],
  "@id": assessmentId,
  name: "LoveIQ",
  // Says 21 dimensions AND 14 archetypes, deliberately. This previously read
  // "across 14 psychological dimensions", which conflated the 14 ARCHETYPES with
  // the 21 DIMENSIONS. This string is the machine-readable description engines
  // quote, and the dimension count is precisely what they get wrong in the wild
  // (Claude asserted "seven dimensions" during the same audit). Keep the two
  // numbers distinct, and keep 21 in sync with data/scoring-config.ts.
  description:
    "Science-backed sexual psychology assessment that maps your desire patterns, attachment style, and intimacy blueprint across 21 measured dimensions, resolving to one of 14 archetypes.",
  url: siteUrl,
  publisher: { "@id": organizationId(siteUrl) },
  applicationCategory: "HealthApplication",
  operatingSystem: "Web",
  browserRequirements: "Requires JavaScript. Runs in any modern browser.",
  inLanguage: "en-US",
  // No price: since 9 Dec 2026 (#967) every free finisher chooses what the first result costs
  // (Choose your price), so there is no fixed price to mark up and no floor to name. The offer
  // says so in words. Not "0" either, which engines report as "free" (free claims, 14 Nov).
  offers: {
    "@type": "Offer",
    priceCurrency: "EUR",
    description: SURVEY_FREE_LINE,
  },
  // NOTE: aggregateRating intentionally omitted. We do not self-assert a rating in
  // our schema — on-page review social proof now comes from the Trustpilot widget,
  // which carries its own review structured data. Re-add an aggregateRating here only
  // when sourced from a genuine, owned ratings corpus (value + count); emitting an
  // unbacked figure misrepresents the data and risks a Google rich-result penalty.
};

// The assessment as an assessment, which SoftwareApplication does not express.
// Added after the 2026-08-02 GEO audit: on "what is my sexual archetype" the
// engines answer by listing quiz TOOLS, so being typed as a Quiz is how you get
// into that list. Lives on the homepage (the page that describes the test) and
// points at /survey where it is actually taken.
//
// TODO(timeRequired): deliberately omitted. The site says 15 minutes, the measured
// median is nearer 11 (TOTAL_MINUTES in the survey config is a hardcoded estimate,
// not a measurement). Add `timeRequired` as an ISO 8601 duration once the real
// median lands, rather than marking up a number we know is wrong.
const quizSchema = {
  "@context": "https://schema.org",
  "@type": "Quiz",
  "@id": `${siteUrl}/#quiz`,
  name: "LoveIQ Sexual Archetype Assessment",
  url: `${siteUrl}/survey`,
  // Taking it is free (isAccessibleForFree below); the reader chooses what the first result
  // costs (Choose your price, since 9 Dec 2026).
  description: `A psychological self-assessment. ${SURVEY_FREE_LINE} Answers are scored deterministically across 21 dimensions and resolve to one of 14 sexual archetypes.`,
  about: [
    { "@type": "Thing", name: "Sexual psychology" },
    { "@type": "Thing", name: "Attachment theory" },
    { "@type": "Thing", name: "Relationship intimacy" },
  ],
  assesses: [
    "Desire patterns",
    "Responsive desire tendency",
    "Attachment and relational security",
    "Sexual communication comfort",
    "Risk and novelty orientation",
  ],
  learningResourceType: "Assessment",
  educationalUse: "Self-assessment",
  educationalLevel: "General audience",
  inLanguage: "en-US",
  isAccessibleForFree: true,
  isPartOf: { "@id": assessmentId },
  provider: { "@id": organizationId(siteUrl) },
};

// Built from the same `faqs` array that WFAQ renders, so the FAQPage markup is
// byte-for-byte identical to the visible FAQ (Google requires the match).
const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((faq) => ({
    "@type": "Question",
    name: faq.question,
    acceptedAnswer: { "@type": "Answer", text: faq.answer },
  })),
};

// The researchers the landing page quotes (WFoundation.tsx), as it shows them. Who and how
// live in shared/seo/structured-data.ts; foundation-schema.test.tsx keeps page and markup in step.
const researchersSchema = researcherPersonsJsonLd();

export default async function Page() {
  // Since round 4 ended (2026-12-21) every visitor and crawler gets the new pain-point page
  // ("pain_point_c", asking Q10003; see resolveLandingVariant). "Skip the landing page" (from
  // 2027-01-06) changes who comes here, not the page: all of its versions have this one, the two
  // that skip it when our logo or "Return to site" leads them here. The video page ("video",
  // round 4's control) and the page as released ("pain_point", paused B) stay open for QA.
  // The page is decided in proxy.ts and handed over as a request header rather than read
  // from cookies() here — on the visit that MINTS the cookie, cookies() cannot see it yet,
  // so the first render would show the wrong page and the second would flip. The JSON-LD
  // below is product/site metadata, the same for every page; the FAQPage markup repeats
  // data/faqs, which both the pain-point page (PFaq) and the video page (WFAQ) render.
  // "white_card" (and "white") still open the question-card page and "white_prev" round
  // 2's V1, for QA.
  const variant = normalizeLandingVariant((await headers()).get(LANDING_VARIANT_HEADER));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(softwareApplicationSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(quizSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(faqSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(researchersSchema) }}
      />
      {variant === "pain_point" ||
      variant === "pain_point_c" ||
      variant === "lp_shown" ||
      skipsLandingPage(variant) ? (
        <LandingPagePainPoint variant={variant} />
      ) : variant === "white_prev" ? (
        <LandingPageWhiteV1 />
      ) : (
        <LandingPageWhite variant={variant} />
      )}
    </>
  );
}
