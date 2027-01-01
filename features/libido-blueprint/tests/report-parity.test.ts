/**
 * The report engine against Sanjin's answer key (Engine · Final, expected/<name>.json): every result,
 * reason and text for the seven test people must match exactly.
 *
 * The texts are private, so this runs only where they are: set LIBIDO_TEXTS to the private texts JSON
 * ({ blocks, rarity }) and LIBIDO_ENGINE to the unzipped Engine-Final folder. Without them it skips.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildReport,
  type EngineProfile,
  type RarityRow,
  type ReportTexts,
  type TextRow,
} from "@features/libido-blueprint/logic/report";

const TEXTS = process.env.LIBIDO_TEXTS;
const ENGINE = process.env.LIBIDO_ENGINE;

/** profiles.json writes the answers as labels; the survey stores codes. */
const C6 = new Map([
  ["medication", "medication"],
  ["illness or pain", "illness_pain"],
  ["pregnancy or a recent birth", "pregnancy_birth"],
  ["hormonal changes", "hormonal"],
  ["arousal trouble", "arousal_trouble"],
  ["alcohol or other substances", "alcohol"],
  ["poor sleep", "poor_sleep"],
  ["big change", "big_change"],
]);
const R2 = new Map([
  ["a bit less", "bit_less"],
  ["much less", "much_less"],
  ["about the same", "same"],
  ["a bit more", "bit_more"],
  ["much more", "much_more"],
]);
const code = (s: string) => s.replace(/ /g, "_");

interface RawProfile extends Omit<EngineProfile, "R" | "C6"> {
  C6: string[];
  R: { R1: number; R2: string; R3: number; R4: string; R5: string; R6: string } | null;
}

function asProfile(p: RawProfile): EngineProfile {
  return {
    ...p,
    C1: code(p.C1),
    C2: code(p.C2),
    C6: p.C6.map((c) => C6.get(c) ?? c),
    G3: p.G3 === "not talked about" ? "not_talked" : p.G3,
    R: p.R && { ...p.R, R2: R2.get(p.R.R2) ?? p.R.R2, R6: code(p.R.R6) },
  };
}

describe.skipIf(!TEXTS || !ENGINE)("report engine against Sanjin's answer key", () => {
  const raw = TEXTS ? JSON.parse(readFileSync(TEXTS, "utf8")) : { blocks: {}, rarity: {} };
  const texts: ReportTexts = {
    blocks: new Map(Object.entries(raw.blocks as Record<string, TextRow>)),
    rarity: new Map(Object.entries(raw.rarity as Record<string, RarityRow>)),
  };
  const profiles: Record<string, RawProfile> = ENGINE
    ? JSON.parse(readFileSync(join(ENGINE, "profiles.json"), "utf8"))
    : {};

  it.each(Object.keys(profiles))("%s", (name) => {
    const expected = JSON.parse(readFileSync(join(ENGINE!, "expected", `${name}.json`), "utf8"));
    delete expected.name;
    delete expected.profile;
    expected.results.health = expected.results.health.map((c: string) => C6.get(c) ?? c);
    // His engine sells chapter 12 to everyone; ours only where the report has it.
    if (expected.ch12.skip) expected.ch6.list.splice(2, 1);
    const got = JSON.parse(JSON.stringify(buildReport(asProfile(profiles[name]!), texts)));
    expect(got).toEqual(expected);
  });
});
