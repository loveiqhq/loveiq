/**
 * The report engine without the private texts: every text comes back as its own id, so the checks see
 * which rows were picked, never the wording. The seven test people (fixtures/report-profiles.json, the
 * numbers and ids of Sanjin's Engine · Final answer key) must get the same reasons, strengths, pattern,
 * myth, rule-outs, guides and paywall count. report-parity.test.ts checks every word where the texts are.
 */
import { describe, expect, it } from "vitest";

import { scoreLibidoBlueprint } from "@features/libido-blueprint/logic/score";
import {
  buildReport,
  engineProfile,
  type EngineProfile,
  type ReportTexts,
  type TextRow,
} from "@features/libido-blueprint/logic/report";

import PEOPLE from "./fixtures/report-profiles.json";
import { MIA } from "./mia";

/** Every text is its id (men's rows marked), every rarity row a known share. */
class Ids extends Map<string, TextRow> {
  override get(id: string): TextRow {
    return { w: id, m: `${id}:men` };
  }
}
const IDS: ReportTexts = {
  blocks: new Ids(),
  rarity: {
    get: (k: string) => ({
      share: k.startsWith("Women") ? 8 : 12,
      text: `rarity ${k} {women_men}`,
    }),
  } as unknown as ReportTexts["rarity"],
};

describe("the seven test people (Engine · Final)", () => {
  it.each(Object.entries(PEOPLE))("%s", (_name, { input, expect: want }) => {
    const r = buildReport(input as EngineProfile, IDS);
    expect(r.fired).toEqual(want.fired);
    expect(r.shown).toEqual(want.shown);
    expect(r.ch4.pattern).toBe(want.pattern);
    expect(r.ch4.myth[0]).toBe(want.myth);
    expect(r.ch12.item_ids).toEqual(want.ruled_out);
    expect(r.ch6.pages_after).toBe(want.pages_after);
    expect(r.ch13 !== null).toBe(want.has_ch13);
    expect(r.guides).toEqual(want.guides);
    expect(r.ch2.style_card).toBe(want.style_card);
    expect(r.ch3.rarity_key).toBe(want.rarity_key);
    expect([r.results.top_on_kind, r.results.top_off_kind]).toEqual([
      want.top_on_kind,
      want.top_off_kind,
    ]);
    expect([r.results.on_sources, r.results.off_sources]).toEqual([
      want.on_sources,
      want.off_sources,
    ]);
  });
});

describe("a finished survey into the engine", () => {
  const mia = buildReport(engineProfile(MIA, scoreLibidoBlueprint(MIA)), IDS);

  it("Mia's own answers give the answer key's reasons, from the survey's codes", () => {
    expect(mia.shown).toEqual(["D1", "D7", "D2"]);
    expect(mia.ch4.myth[0]).toBe("M7");
    expect(mia.ch12.item_ids).toEqual([
      "C12-RO-LIBIDO",
      "C12-RO-BODY",
      "C12-RO-MOOD",
      "C12-RO-REL",
    ]);
    expect(mia.ch6.pages_after).toBe(10);
    // Women read the women's rows; {women_men} is filled.
    expect(mia.ch3.head).toBe("C03-HEAD-S4");
    expect(mia.ch3.rarity).toBe("rarity Women|18-39|on high · off high (both beyond ±1 SD) women");
  });

  it("men read the men's rows, and another gender the women's rows as people", () => {
    const man = buildReport(
      engineProfile({ ...MIA, "INT.G": "man" }, scoreLibidoBlueprint({ ...MIA, "INT.G": "man" })),
      IDS
    );
    expect(man.ch3.dial).toMatch(/:men$/);
    const other = buildReport(
      engineProfile(
        { ...MIA, "INT.G": "other" },
        scoreLibidoBlueprint({ ...MIA, "INT.G": "other" })
      ),
      IDS
    );
    expect(other.ch3.dial).not.toMatch(/:men$/);
    expect(other.ch2.norm_label).toBe("Compared with people aged 18 to 39");
    // The mean of 8% and 12%: 1 in 10.
    expect(other.ch3.rarity).toMatch(/1 in 10 people/);
  });

  it("without a partner, Part 6 never reaches the rules, and no gap question is read", () => {
    const single = { ...MIA, "INT.S": "no", "INT.P": "no" };
    const p = engineProfile(single, scoreLibidoBlueprint(single));
    expect(p.R).toBeNull();
    expect(p.years).toBeNull();
    const r = buildReport(p, IDS);
    expect(r.ch4.gap).toBeNull();
    expect(r.ch4.rel).toBeNull();
  });

  it("wanting sex as much as the partner leaves R3 and R4 empty, and nothing breaks", () => {
    const same = { ...MIA, R2: "same" };
    delete (same as Record<string, unknown>).R3;
    delete (same as Record<string, unknown>).R4;
    const p = engineProfile(same, scoreLibidoBlueprint(same));
    expect([p.R?.R3, p.R?.R4]).toEqual([null, null]);
    expect(() => buildReport(p, IDS)).not.toThrow();
  });

  it("a missing text stops the report rather than showing a gap", () => {
    const empty: ReportTexts = { blocks: new Map(), rarity: IDS.rarity };
    expect(() => buildReport(engineProfile(MIA, scoreLibidoBlueprint(MIA)), empty)).toThrow(
      /text missing: C03-HEAD-S4/
    );
  });
});
