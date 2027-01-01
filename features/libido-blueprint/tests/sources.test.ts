/**
 * Story 16's sources: Sanjin's sources_for and p_sources (Engine · Final, gen.py) on the payload.
 *
 * The rules run on Mia with made-up citations (the Evidence sheet is private). Where the private files
 * are, every person's list is also checked word for word against gen.py's own output: set
 * LIBIDO_REPORT_ROWS to the private rows JSON and LIBIDO_SOURCES to the answer key made with
 * gen.sources_for on Sanjin's seven people.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { EngineProfile, ReportTexts, TextRow } from "@features/libido-blueprint/logic/report";
import { payloadFor } from "@features/libido-blueprint/server/reportView";
import { reportTextsFromRows, type TextDbRow } from "@features/libido-blueprint/server/store";

import PEOPLE from "./fixtures/report-profiles.json";
import { ID_TEXTS } from "./reportFixture";

/** Stand-ins for the three labels the list is built from: the library's own words stay private. */
const STAND: Record<string, string> = {
  "C16-STORY": "S{n}|{story title}",
  "C16-GROUP-MEASURE": "MEASURE",
  "C16-GROUP-BACKGROUND": "BACKGROUND",
};
class Blocks extends Map<string, TextRow> {
  override get(id: string): TextRow {
    return STAND[id] ? { w: STAND[id], m: null } : ID_TEXTS.blocks.get(id)!;
  }
  override has(): boolean {
    return true;
  }
  override keys(): MapIterator<string> {
    return ID_TEXTS.blocks.keys();
  }
}

const mia = PEOPLE.Mia.input as EngineProfile;
const jonas = PEOPLE.Jonas.input as EngineProfile;
const mythOf = (p: EngineProfile) => payloadFor(p, true, ID_TEXTS).report.ch4.myth[0];

const texts: ReportTexts = {
  ...ID_TEXTS,
  blocks: new Blocks(),
  evidence: [
    // Story 3: the explanation, and the style pool's row (Mia is S4: L3 and L2), not another pool's.
    {
      id: "E-A",
      source: "Alpha, A. (2001). Desire starts. https://doi.org/10.1/a",
      usedIn: "C03-EXPL",
    },
    { id: "E-B", source: "Beta, B. (2010). Pool paper.", usedIn: "C03-RES-L2" },
    { id: "E-C", source: "Gamma, G. (2012). Other pool.", usedIn: "C03-RES-L5" },
    // Reasons: a token's (W) or (M) is read per reason; a study behind two reasons is listed once in full.
    {
      id: "E-D",
      source: "Delta, D., Eta, E., & Theta, T. (2015). Body study.",
      usedIn: "D1, D2 (W)",
    },
    { id: "E-E", source: "Zeta, Z. (2018). Men only.", usedIn: "D7 (M)" },
    { id: "E-F", source: "Iota, I. (2019). Women D7.", usedIn: "D7 (W)" },
    // The myth's sources come from the Evidence column of its TRUE block.
    { id: "E-G", source: "Kappa, K. (2003). Myth study.", usedIn: "C04" },
    { id: "E-H", source: "Lambda, L. (2004). Men myth.", usedIn: "C04" },
    // The two groups every report shows, by the exact "Used in".
    { id: "E-I", source: "Mu, M. (2005). Measure.", usedIn: "Sources · How we measured" },
    { id: "E-J", source: "Nu, N. (2006). Background.", usedIn: "Sources · Background research" },
    { id: "E-L", source: "Beta, B. (2010). Pool paper.", usedIn: "Sources · Background research" },
  ],
  mythEvidence: new Map([mia, jonas].map((p) => [`C04-MYTH-${mythOf(p)}-TRUE`, "E-G · E-H (M)"])),
};

describe("the sources list (gen.py sources_for, p_sources)", () => {
  const payload = payloadFor(mia, true, texts);
  const story = (code: string) => {
    const i = payload.report.reason_pages.findIndex((p) => p.code === code);
    const k = payload.screens.findIndex((s) => s.key === `reason_${i + 1}`);
    return { n: k + 1, title: payload.screens[k]!.title };
  };
  const d1 = story("D1");
  const d7 = story("D7");
  const d2 = story("D2");

  it("lists each story's studies in the sheet's order, then the two fixed groups", () => {
    expect(payload.sources).toEqual([
      {
        group: "S3|How your libido works",
        entries: ["Alpha, A. (2001). Desire starts.", "Beta, B. (2010). Pool paper."],
      },
      { group: "S4|Where your desire goes", entries: ["Kappa, K. (2003). Myth study."] },
      {
        group: `S${d1.n}|${d1.title}`,
        entries: ["Delta, D., Eta, E., & Theta, T. (2015). Body study."],
      },
      { group: `S${d7.n}|${d7.title}`, entries: ["Iota, I. (2019). Women D7."] },
      { group: `S${d2.n}|${d2.title}`, entries: [`Delta, D. et al. (2015). See story ${d1.n}.`] },
      { group: "MEASURE", entries: ["Mu, M. (2005). Measure."] },
      {
        group: "BACKGROUND",
        entries: ["Nu, N. (2006). Background.", "Beta, B. (2010). See story 3."],
      },
    ]);
  });

  it("counts each study once, however many stories it backs", () => {
    expect(payload.sourceCount).toBe(7);
  });

  it("shows men's sources to men and not women's (Jonas has D7 too)", () => {
    const all = payloadFor(jonas, true, texts)
      .sources.flatMap((g) => g.entries)
      .join("\n");
    expect(all).toContain("Lambda, L. (2004). Men myth.");
    expect(all).toContain("Zeta, Z. (2018). Men only.");
    expect(all).not.toContain("Iota, I.");
  });

  it("sends nothing before payment", () => {
    const locked = payloadFor(mia, false, texts);
    expect(locked.sources).toEqual([]);
    expect(locked.sourceCount).toBe(0);
  });

  it("is empty when the texts carry no Evidence rows", () => {
    const none = payloadFor(mia, true, ID_TEXTS);
    expect(none.sources).toEqual([]);
    expect(none.sourceCount).toBe(0);
  });
});

describe("a strong desire without a gap (S9 a)", () => {
  const tom = PEOPLE.Tom.input as EngineProfile;
  const alone: EngineProfile = {
    ...tom,
    partner: false,
    years: null,
    R: null,
    C1: "too_high",
  };
  const listed = (P: EngineProfile) =>
    payloadFor(P, true, {
      ...texts,
      evidence: [
        { id: "E-1", source: "Rho, R. (2018). Couples.", usedIn: "D13 R2" },
        { id: "E-2", source: "Sigma, S. (2016). Strong desire.", usedIn: "D13:high R2" },
        { id: "E-3", source: "Tau, T. (2016). Strong desire in men.", usedIn: "D13:high R1 (men)" },
      ],
    }).sources.flatMap((g) => g.entries);

  it("lists the studies behind its own page, never the gap's, and the other way round", () => {
    expect(listed(alone)).toEqual([
      "Sigma, S. (2016). Strong desire.",
      "Tau, T. (2016). Strong desire in men.",
    ]);
    expect(listed({ ...alone, gender: "W" })).toEqual(["Sigma, S. (2016). Strong desire."]);
    expect(listed(tom)).toEqual(["Rho, R. (2018). Couples."]);
  });
});

const ROWS = process.env.LIBIDO_REPORT_ROWS;
const EXPECTED = process.env.LIBIDO_SOURCES;

describe.skipIf(!ROWS || !EXPECTED)("every list word for word against gen.py", () => {
  const real = ROWS
    ? reportTextsFromRows(JSON.parse(readFileSync(ROWS, "utf8")) as TextDbRow[])
    : ID_TEXTS;
  const expected: Record<string, unknown> = EXPECTED
    ? JSON.parse(readFileSync(EXPECTED, "utf8"))
    : {};

  it.each(Object.keys(PEOPLE) as (keyof typeof PEOPLE)[])("%s", (name) => {
    const p = payloadFor(PEOPLE[name].input as EngineProfile, true, real);
    expect({ groups: p.sources, count: p.sourceCount }).toEqual(expected[name]);
  });
});
