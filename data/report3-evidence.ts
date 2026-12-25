/**
 * The studies behind the V4 report's claims: what "How do you know?" opens.
 *
 * Server-only data. Each `claim` is the report's own paid copy, so a client file may take
 * the type from here and nothing else (__tests__/security/premium-content-bundle.test.ts):
 * entries reach a reader through payloadForReader (features/report/server/evidence.ts),
 * which sends only those whose words that reader may read.
 * features/report/tests/evidenceList.test.ts checks every entry against the shipped copy.
 */
export type Evidence = {
  /** Kebab-case and stable: tracking counts by it. */
  id: string;
  /** The V4 report's own section id the sentence stands in. */
  chapter: string;
  /** The report's exact words the link stands behind, copied from the shipped copy. */
  claim: string;
  /** Display names of the archetypes whose copy has the sentence; left out = every archetype. */
  archetypes?: string[];
  study: { authors: string; year: number; title: string; journal: string; doi: string };
  /** What the researchers did: who, how many, how. */
  did: string;
  /** What they found, with its number when it has one. */
  found: string;
  /** What this study can't tell us. */
  careful: string;
};

export const EVIDENCE: Evidence[] = [];
