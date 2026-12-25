import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/report/preview/route";
import { EVIDENCE } from "@/data/report3-evidence";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import { payloadForReader } from "@features/report/server/evidence";
import {
  cardStudies,
  CHAPTER_OF,
  designedStudies,
  madeUp,
  plant,
  previewReport,
  unplant,
  words,
} from "./evidenceTestKit";

/**
 * "How do you know?": which studies travel with a report (features/report/server/evidence.ts).
 * A study's `claim` is paid copy, so it may reach a reader only with text they can read.
 */

const ids = (studies: { id: string }[]) => studies.map((study) => study.id);
const sentIds = async (query: string) => ids((await previewReport(query)).evidence);
const firstBelief = async () => words((await previewReport("plan=")).typicalBeliefs.intro[0].runs);

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
});
afterEach(() => {
  unplant();
  vi.unstubAllEnvs();
});

describe("the studies a report carries", () => {
  it("sends a study with the chapter its claim stands in, without the archetypes it names", async () => {
    const study = madeUp("intro", "typical_beliefs", await firstBelief());
    plant({ ...study, archetypes: ["Spark Seeker"] });
    expect((await previewReport("plan=")).evidence).toEqual([study]);
  });

  it("leaves out a study whose copy belongs to another archetype, or to another chapter", async () => {
    const intro = await firstBelief();
    plant(
      madeUp("theirs", "typical_beliefs", intro, { archetypes: ["Quiet Withdrawer"] }),
      madeUp("elsewhere", "summary", intro)
    );
    expect(await sentIds("plan=full_report")).toEqual([]);
    expect(await sentIds("plan=full_report&archetype=quiet-withdrawer")).toEqual(["theirs"]);
  });

  it("carries none without `evidence=1`, on an older page, or in the tour before the gate", async () => {
    plant(madeUp("intro", "typical_beliefs", await firstBelief()));
    for (const query of ["v4=1", "evidence=1", "v4=1&evidence=1&gate=tour"]) {
      const res = await GET(new Request(`http://localhost:3000/api/report/preview?${query}`));
      expect(await res.json(), query).not.toHaveProperty("evidence");
    }
  });

  // The locked payload carries the walled copy too (lockedBlurCopy.ts), so "it is in the
  // payload" is not "the reader may read it": those studies stay behind though the words travel.
  it.each(KNOWN_ARCHETYPES)("sends a locked reader of %s none from behind a wall", async (name) => {
    const archetype = `archetype=${encodeURIComponent(name)}`;
    plant(...designedStudies(await previewReport(`${archetype}&plan=`)));
    const all = ids(EVIDENCE);
    for (const part of Object.keys(CHAPTER_OF)) {
      expect(all.join(), part).toContain(`open-${part}-`);
      expect(all.join(), part).toContain(`walled-${part}-`);
    }
    expect(await sentIds(`${archetype}&plan=`)).toEqual(all.filter((id) => id.startsWith("open")));
    // All of them for the reader who paid: none was a claim nobody gets.
    expect(await sentIds(`${archetype}&plan=full_report`)).toEqual(all);
  });

  it("counts no words that are drawn blurred", async () => {
    const report = await previewReport("plan=full_report");
    const { runs } = report.typicalBeliefs.intro[0];
    plant(madeUp("intro", "typical_beliefs", words(runs)));
    expect(ids(payloadForReader(true, report).evidence!)).toEqual(["intro"]);
    runs.at(-1).veiled = true;
    expect(payloadForReader(true, report).evidence).toEqual([]);
  });

  // The other chapters: Report 2.0's copy, drawn as V4's cards for a reader who paid and not
  // at all for one who hasn't, although a locked copy still carries a clip of it.
  it.each(KNOWN_ARCHETYPES)(
    "sends the studies in %s's 2.0 chapters to a buyer alone",
    async (name) => {
      const archetype = `archetype=${encodeURIComponent(name)}`;
      plant(...cardStudies(await previewReport(`${archetype}&plan=full_report`)));
      expect([...new Set(EVIDENCE.map((study) => study.chapter))].sort()).toEqual([
        "attachment_style",
        "biochemical_reward_system_dynamics",
        "curiosity_level",
        "energy_level",
        "initiation_style",
        "libido_challenges_in_relationships",
        "love_language",
        "power_orientation",
      ]);
      expect(await sentIds(`${archetype}&plan=full_report`)).toEqual(ids(EVIDENCE));
      expect(await sentIds(`${archetype}&plan=`)).toEqual([]);
    }
  );
});
