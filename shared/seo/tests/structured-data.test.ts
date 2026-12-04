import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { glossaryTerms } from "@/data/glossary-data";
import { toIndexEntries } from "@features/glossary/logic/index-entries";
import {
  COMPANY_SITE_URL,
  PARENT_ORGANIZATION_ID,
  glossaryTermId,
  glossaryTermSetId,
  glossaryTermSetJsonLd,
  organizationId,
  organizationJsonLd,
  researcherPersonsJsonLd,
  websiteJsonLd,
} from "@shared/seo/structured-data";

const PROD = "https://www.loveiq.org";
const STAGING = "https://staging.loveiq.org";

describe("LoveIQ and the company behind it", () => {
  const org = organizationJsonLd(PROD);

  it("keeps LoveIQ's fixed @id, which the other pages point to", () => {
    expect(org["@id"]).toBe("https://www.loveiq.org/#organization");
    expect(org["@id"]).toBe(organizationId(PROD));
    expect(org.name).toBe("LoveIQ");
  });

  it("names Applied Psychometrics as the parent, with its own site, legal name and LinkedIn page", () => {
    expect(org.parentOrganization).toMatchObject({
      "@type": "Organization",
      "@id": "https://appliedpsychometrics.org/#organization",
      name: "Applied Psychometrics",
      legalName: "Applied Psychometrics UG (haftungsbeschränkt)",
      url: "https://appliedpsychometrics.org/",
      vatID: "DE465199902",
      sameAs: ["https://www.linkedin.com/company/applied-psychometrics/"],
    });
    expect(PARENT_ORGANIZATION_ID).toBe(org.parentOrganization["@id"]);
    expect(COMPANY_SITE_URL).toBe(org.parentOrganization.url);
  });

  it("gives the legal name to the company, not to LoveIQ, which is its product", () => {
    expect(org).not.toHaveProperty("legalName");
  });

  it("links LoveIQ's own profile elsewhere: Trustpilot", () => {
    expect(org.sameAs).toEqual(["https://www.trustpilot.com/review/loveiq.org"]);
  });

  it("follows the site's address on staging, while the company's @id stays the same", () => {
    const staging = organizationJsonLd(STAGING);
    expect(staging["@id"]).toBe("https://staging.loveiq.org/#organization");
    expect(staging.url).toBe(STAGING);
    expect(staging.parentOrganization["@id"]).toBe(PARENT_ORGANIZATION_ID);
  });
});

describe("the website", () => {
  const site = websiteJsonLd(PROD);

  it("is published by LoveIQ", () => {
    expect(site.publisher).toEqual({ "@id": organizationId(PROD) });
  });

  it("offers no search box: Google retired it, and /glossary?q= only filters the glossary", () => {
    expect(JSON.stringify(site)).not.toContain("SearchAction");
    expect(site).not.toHaveProperty("potentialAction");
  });
});

describe("the researchers quoted on the landing page", () => {
  const people = researcherPersonsJsonLd()["@graph"];
  const json = JSON.stringify(people);

  it("marks up the two people the page shows, and nobody else", () => {
    expect(people.map((p) => `${p.honorificPrefix} ${p.name}`)).toEqual([
      "Dr. Dijana Galijašević",
      "Dr. Bruno Steinkraus",
    ]);
    expect(json).not.toContain("Ferry");
  });

  it("claims no role the page doesn't show: no board, no membership", () => {
    for (const person of people) expect(person).not.toHaveProperty("memberOf");
    expect(json.toLowerCase()).not.toContain("board");
  });

  it("lists only the schools every version of our copy agrees on", () => {
    expect(people.map((p) => p.affiliation.map((a) => a.name))).toEqual([
      ["HHL Leipzig Graduate School of Management"],
      ["University of Oxford", "Imperial College London"],
    ]);
    expect(json).not.toContain("Columbia");
    expect(json).not.toContain("ESADE");
  });
});

describe("the glossary set", () => {
  const entries = toIndexEntries(glossaryTerms);
  const set = glossaryTermSetJsonLd(PROD, entries);

  it("lists every term once, in the index's order", () => {
    expect(set.hasDefinedTerm).toHaveLength(glossaryTerms.length);
    expect(set.hasDefinedTerm.map((t) => t.name)).toEqual(entries.map((e) => e.term));
    expect(new Set(set.hasDefinedTerm.map((t) => t["@id"])).size).toBe(glossaryTerms.length);
  });

  it("uses the term pages' own @ids, so each term and the set point at each other", () => {
    const first = entries[0];
    expect(set.hasDefinedTerm[0]).toEqual({
      "@type": "DefinedTerm",
      "@id": `${PROD}/glossary/${first.slug}#term`,
      name: first.term,
      url: `${PROD}/glossary/${first.slug}`,
    });
    expect(glossaryTermId(PROD, first.slug)).toBe(set.hasDefinedTerm[0]["@id"]);
    expect(set["@id"]).toBe(glossaryTermSetId(PROD));
    expect(set["@id"]).toBe("https://www.loveiq.org/glossary#glossary");
  });

  it("carries names and links only: the definitions stay on the term pages", () => {
    for (const term of set.hasDefinedTerm) expect(term).not.toHaveProperty("description");
  });

  it("is published by LoveIQ", () => {
    expect(set.publisher).toEqual({ "@id": organizationId(PROD) });
  });

  it("follows the site's address on staging", () => {
    const staging = glossaryTermSetJsonLd(STAGING, entries.slice(0, 1));
    expect(staging["@id"]).toBe("https://staging.loveiq.org/glossary#glossary");
    expect(staging.hasDefinedTerm[0].url).toBe(`${STAGING}/glossary/${entries[0].slug}`);
  });
});

/** Every .ts/.tsx file under `dir` outside a tests folder, with "/" separators on every OS. */
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "tests" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full.split(sep).join("/")] : [];
  });

describe("the graph's @ids", () => {
  it("are written only in structured-data.ts, so a page can't drift off the graph", () => {
    // A node that spells an @id out by hand keeps working until the id changes, and then
    // quietly becomes a second LoveIQ. The other files call the helpers instead.
    const handWritten = ["app", "features", "shared"]
      .flatMap(sourceFiles)
      .filter((f) => f !== "shared/seo/structured-data.ts")
      .filter((f) =>
        /#(organization|website)\b|glossary#glossary|\}#term\b/.test(readFileSync(f, "utf8"))
      );
    expect(handWritten).toEqual([]);
  });
});
