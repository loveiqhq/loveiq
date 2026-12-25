import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVIDENCE } from "@/data/report3-evidence";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import type { ReaderEvidence } from "@features/report/server/evidence";
import { designedStudies, madeUp, plant, previewReport, unplant, words } from "./evidenceTestKit";

/**
 * Checks data/report3-evidence.ts against the shipped copy. A claim that isn't the report's
 * words, letter for letter, draws no button and throws nothing: only this says so.
 */

/** What is wrong with the list, one line a fault. */
async function faults() {
  const sent = new Map<string, ReaderEvidence[]>();
  for (const name of KNOWN_ARCHETYPES) {
    const query = `plan=full_report&archetype=${encodeURIComponent(name)}`;
    sent.set(name, (await previewReport(query)).evidence);
  }
  return EVIDENCE.flatMap((entry, i) => {
    const { id, chapter, claim, study, did, found, careful } = entry;
    const readers: readonly string[] = entry.archetypes ?? KNOWN_ARCHETYPES;
    const without = readers.filter((name) => !sent.get(name)?.some((other) => other.id === id));
    const twin = readers
      .flatMap((name) => sent.get(name) ?? [])
      .find((o) => o.id !== id && o.chapter === chapter && o.claim.includes(claim));
    const texts = [claim, did, found, careful, study.authors, study.title, study.journal];
    return [
      !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && "the id isn't kebab-case",
      EVIDENCE.findIndex((other) => other.id === id) < i && "another entry has this id",
      without.length > 0 && `${chapter} hasn't these words for ${without.join(", ")}`,
      twin && `${twin.id} stands behind the same words`,
      texts.some((text) => !text.trim()) && "a field is empty",
      /[—–]/.test(did + found + careful) && "a long dash",
      !/^10\.\d{4,9}\/[^\s#?%]+$/.test(study.doi) && "the DOI isn't bare, such as 10.1234/abc",
    ].flatMap((fault) => (fault ? [`${id}: ${fault}`] : []));
  });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
});
afterEach(() => {
  unplant();
  vi.unstubAllEnvs();
});

describe("the list of studies", () => {
  it(`has nothing wrong with its ${EVIDENCE.length} entries`, async () => {
    expect(await faults()).toEqual([]);
  });

  it("would name each fault an entry can have", async () => {
    const report = await previewReport("plan=full_report");
    const archetypes = ["Spark Seeker"];
    const [a, b, c, d, e, f, g] = designedStudies(report).map((s) => ({ ...s, archetypes }));
    const theirs = words(report.accelerators.archetypeIntro[0].runs);
    const accelerators = "typical_arousal_accelerators_turn_ons_of_the_core_archetype";
    plant(
      { ...a!, id: "good" },
      { ...b!, id: "good" },
      { ...c!, id: "Not Kebab" },
      madeUp("theirs", accelerators, theirs),
      { ...d!, id: "reworded", claim: d!.claim.toUpperCase() },
      { ...d!, id: "nobody", archetypes: ["Ana Test"] },
      { ...a!, id: "half", claim: a!.claim.slice(4, 40) },
      { ...e!, id: "no-words", found: " " },
      { ...f!, id: "dashed", did: "Asked 100 people — made-up ones." },
      { ...g!, id: "linked", study: { ...g!.study, doi: "https://doi.org/10.0000/example.1" } }
    );
    const others = KNOWN_ARCHETYPES.filter((name) => name !== "Spark Seeker").join(", ");
    expect(await faults()).toEqual([
      "good: another entry has this id",
      "Not Kebab: the id isn't kebab-case",
      `theirs: ${accelerators} hasn't these words for ${others}`,
      `reworded: ${d!.chapter} hasn't these words for Spark Seeker`,
      `nobody: ${d!.chapter} hasn't these words for Ana Test`,
      "half: good stands behind the same words",
      "no-words: a field is empty",
      "dashed: a long dash",
      "linked: the DOI isn't bare, such as 10.1234/abc",
    ]);
  });
});
