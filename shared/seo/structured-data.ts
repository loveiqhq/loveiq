/**
 * The schema.org nodes the pages share, and the fixed @ids that join them into one graph:
 * one LoveIQ, the company behind it, one glossary. The script tags stay in the page and
 * layout files that render them (shared/seo/tests/json-ld.test.ts pins that list); this
 * module only builds the objects, so they can be tested.
 *
 * The rule for every node: say only what the page shows. Google's rules forbid markup for
 * content a reader can't see, and an AI tool that reads it repeats it as fact.
 */

export const organizationId = (siteUrl: string) => `${siteUrl}/#organization`;

/** Applied Psychometrics UG's site, named in every footer and on /imprint. */
export const COMPANY_SITE_URL = "https://appliedpsychometrics.org/";

/** The company's @id. It lives on its own site, so it is the same on staging. */
export const PARENT_ORGANIZATION_ID = `${COMPANY_SITE_URL}#organization`;

export const glossaryTermSetId = (siteUrl: string) => `${siteUrl}/glossary#glossary`;
export const glossaryTermId = (siteUrl: string, slug: string) => `${siteUrl}/glossary/${slug}#term`;

const ADDRESS = {
  "@type": "PostalAddress",
  streetAddress: "Hasenheide 62",
  addressLocality: "Berlin",
  addressRegion: "Berlin",
  postalCode: "10967",
  addressCountry: "DE",
};

/**
 * The company that runs LoveIQ, as the footer and /imprint show it. The legal name and the
 * VAT number are the company's; its LinkedIn page names the company, not LoveIQ.
 */
const parentOrganization = {
  "@type": "Organization",
  "@id": PARENT_ORGANIZATION_ID,
  name: "Applied Psychometrics",
  legalName: "Applied Psychometrics UG (haftungsbeschränkt)",
  url: COMPANY_SITE_URL,
  address: ADDRESS,
  vatID: "DE465199902",
  sameAs: ["https://www.linkedin.com/company/applied-psychometrics/"],
};

/** LoveIQ, the product, with its own profile elsewhere and the company it belongs to. */
export function organizationJsonLd(siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": organizationId(siteUrl),
    name: "LoveIQ",
    url: siteUrl,
    logo: {
      "@type": "ImageObject",
      url: `${siteUrl}/images/loveiq-mark-512.png`,
      width: 512,
      height: 512,
    },
    slogan: "Democratizing sexual psychology.",
    description:
      "LoveIQ translates complex sexual-psychology research into private, science-backed, actionable insights — mapping desire patterns, attachment style, and intimacy across psychological dimensions.",
    email: "hello@loveiq.org",
    knowsAbout: [
      "Sexual psychology",
      "Attachment theory",
      "Relationship intimacy",
      "Sexual communication",
      "Psychometric assessment",
    ],
    contactPoint: {
      "@type": "ContactPoint",
      email: "hello@loveiq.org",
      contactType: "customer support",
    },
    address: ADDRESS,
    sameAs: ["https://www.trustpilot.com/review/loveiq.org"],
    parentOrganization,
  };
}

/**
 * The site itself. No SearchAction: Google retired the sitelinks search box on
 * 21 Nov 2024, and /glossary?q= filters the glossary rather than searching the site.
 */
export function websiteJsonLd(siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${siteUrl}/#website`,
    name: "LoveIQ",
    url: siteUrl,
    inLanguage: "en-US",
    publisher: { "@id": organizationId(siteUrl) },
  };
}

/**
 * The researchers quoted on the landing page (features/landing/ui/white/WFoundation.tsx),
 * as the page shows them: name, field and schools. `label` is how the page writes a school;
 * features/landing/tests/foundation-schema.test.tsx fails when page and markup drift apart.
 *
 * No role (the page names none), no profile links (sameAs) until the researchers confirm
 * them, and only the schools every version of our copy agrees on (EXPERT_SHEET_COPY in
 * features/survey/surveySheetsCopy.ts).
 */
export const FOUNDATION_RESEARCHERS = [
  {
    honorificPrefix: "Dr.",
    name: "Dijana Galijašević",
    knowsAbout: ["Business Ethics", "Social Science"],
    schools: [{ label: "HHL", name: "HHL Leipzig Graduate School of Management" }],
  },
  {
    honorificPrefix: "Dr.",
    name: "Bruno Steinkraus",
    knowsAbout: ["Biochemistry", "Neuroscience"],
    schools: [
      { label: "Oxford", name: "University of Oxford" },
      { label: "Imperial", name: "Imperial College London" },
    ],
  },
] as const;

export function researcherPersonsJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": FOUNDATION_RESEARCHERS.map((r) => ({
      "@type": "Person",
      honorificPrefix: r.honorificPrefix,
      name: r.name,
      knowsAbout: [...r.knowsAbout],
      affiliation: r.schools.map((s) => ({ "@type": "CollegeOrUniversity", name: s.name })),
    })),
  };
}

/**
 * The glossary as one set: every term the index lists, by name and link. The definitions
 * stay on the term pages, whose DefinedTerm points back here through the same @ids.
 */
export function glossaryTermSetJsonLd(
  siteUrl: string,
  entries: ReadonlyArray<{ term: string; slug: string }>
) {
  return {
    "@context": "https://schema.org",
    "@type": "DefinedTermSet",
    "@id": glossaryTermSetId(siteUrl),
    name: "LoveIQ Glossary",
    description:
      "Your guide to the terminology of self-understanding. Decode the language of intimacy, psychology, and personal growth with LoveIQ's comprehensive glossary.",
    url: `${siteUrl}/glossary`,
    publisher: { "@id": organizationId(siteUrl) },
    hasDefinedTerm: entries.map(({ term, slug }) => ({
      "@type": "DefinedTerm",
      "@id": glossaryTermId(siteUrl, slug),
      name: term,
      url: `${siteUrl}/glossary/${slug}`,
    })),
  };
}
