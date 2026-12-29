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
  resolveText,
  type EngineProfile,
  type ReportTexts,
  type TextRow,
} from "@features/libido-blueprint/logic/report";

import { reportTextsFromRows, type TextDbRow } from "@features/libido-blueprint/server/store";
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

describe("the paywall's list", () => {
  it("names “What you can stop worrying about” only where the report has it", () => {
    const list = (who: "Mia" | "Lena") =>
      buildReport(PEOPLE[who].input as EngineProfile, IDS).ch6.list;
    expect(list("Mia")).toEqual(["C06-LIST-1", "C06-LIST-2", "C06-LIST-3", "C06-LIST-4"]);
    // Nothing is ruled out for Lena, so she would pay for a page she doesn't get.
    expect(list("Lena")).toEqual(["C06-LIST-1", "C06-LIST-2", "C06-LIST-4"]);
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

  it("men read the men's rows, and another gender the women's rows as other people", () => {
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
    expect(other.ch2.norm_label).toBe("Compared with other people aged 18 to 39");
    // The mean of 8% and 12%: 1 in 10.
    expect(other.ch3.rarity).toMatch(/1 in 10 other people/);
  });

  it("another gender reads a row's people version where it has one, and {women_men} as other people (S1)", () => {
    const texts: ReportTexts = {
      ...IDS,
      blocks: new Map<string, TextRow>([
        [
          "C02-LINES-NORM",
          { w: "Compared with women", m: "Compared with men", o: "Compared with other people" },
        ],
        ["C02-X", { w: "as most {women_men} do", m: null }],
      ]),
    };
    expect(resolveText("W", texts, "C02-LINES-NORM")).toBe("Compared with women");
    expect(resolveText("M", texts, "C02-LINES-NORM")).toBe("Compared with men");
    expect(resolveText("O", texts, "C02-LINES-NORM")).toBe("Compared with other people");
    expect(resolveText("O", texts, "C02-X")).toBe("as most other people do");
  });

  it("loads a row's :people text as its people version, in any order of rows", () => {
    const W = { key: "report:C02-LINES-NORM", text: "Compared with women" };
    const M = { key: "report:C02-LINES-NORM:men", text: "Compared with men" };
    const O = { key: "report:C02-LINES-NORM:people", text: "Compared with other people" };
    for (const rows of [
      [W, M, O],
      [O, M, W],
      [M, O, W],
    ]) {
      expect(reportTextsFromRows(rows as TextDbRow[]).blocks.get("C02-LINES-NORM")).toEqual({
        w: "Compared with women",
        m: "Compared with men",
        o: "Compared with other people",
      });
    }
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

  it("without a partner, every text says a partner, not your partner", () => {
    const say = "With your partner. Your partner’s touch, or your partner.";
    const blocks = { get: () => ({ w: say, m: null }), has: () => false } as unknown as Ids;
    const all = { ...IDS, blocks };
    const report = (name: "Sara" | "Mia") =>
      JSON.stringify(buildReport(PEOPLE[name].input as EngineProfile, all));
    expect(report("Mia")).toContain(say);
    expect(report("Sara")).not.toMatch(/your partner/i);
    expect(report("Sara")).toContain("With a partner. A partner’s touch, or a partner.");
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

describe("without a partner (S9 c and d)", () => {
  const SINGLE = ["C03-EXPL-S0", "C09-D0-WI", "C09-D0-NUDGE"];
  class Loaded extends Ids {
    override has(id: string): boolean {
      return SINGLE.some((k) => id === `${k}:single`);
    }
  }
  const LOADED: ReportTexts = { ...IDS, blocks: new Loaded() };
  const nina = PEOPLE.Nina.input as EngineProfile;
  /** Nina's report is "Desire that keeps going"; her desire rarely starts either way here. */
  const couple: EngineProfile = { ...nina, gender: "W", style: "S0" };
  const alone: EngineProfile = { ...couple, partner: false, years: null, R: null };

  it("three lines have a version of their own, for these readers only", () => {
    const lines = (P: EngineProfile) => {
      const r = buildReport(P, LOADED);
      const page = r.reason_pages[0]!;
      expect(page.code).toBe("D0");
      return [r.ch3.expl, page.texts.WI, page.texts.NUDGE, page.texts.WH];
    };
    expect(lines(alone)).toEqual([
      "C03-EXPL-S0:single",
      "C09-D0-WI:single",
      "C09-D0-NUDGE:single",
      "C09-D0-WH",
    ]);
    expect(lines(couple)).toEqual(["C03-EXPL-S0", "C09-D0-WI", "C09-D0-NUDGE", "C09-D0-WH"]);
  });

  it("no reason, or not feeling met, leads to no guide: ours are written for couples", () => {
    const d0 = (P: EngineProfile) => buildReport(P, IDS).reason_pages[0]!.texts.PROD;
    expect([d0(alone), d0(couple)]).toEqual(["", "C09-D0-PROD"]);
    const elif = PEOPLE.Elif.input as EngineProfile;
    // Out of sync is what turns this reader off most, and words what turns them on most.
    const z = { ...elif.z, B2: 2, B1: 0, B3: 0, A1: 2, A2: 0, A3: 0 };
    const met: EngineProfile = { ...elif, z, items: { "B2.2": 2, "A1.3": 2 } };
    const prod = (P: EngineProfile) =>
      buildReport(P, IDS).reason_pages.find((p) => p.code === "D5")!.texts.PROD;
    expect(prod({ ...met, partner: false, years: null, R: null })).toBe("");
    expect(prod(met)).toBe("C09-D5-PROD");
  });
});

describe("a strong desire without a gap (S9 a)", () => {
  const HIGH = [
    "C09-D13-WH",
    "C09-D13-MTR",
    "C09-D13-WI",
    "C09-D13-WHY",
    "C09-D13-R1",
    "C09-D13-R2",
    "C09-D13-NUDGE",
    "C09-D13-HR",
    "C05-LINE-D13",
    "C13-LINE-D13",
    "C13-GN-D13",
  ].map((id) => `${id}:high`);
  class Loaded extends Ids {
    override has(id: string): boolean {
      return HIGH.includes(id);
    }
  }
  const LOADED: ReportTexts = { ...IDS, blocks: new Loaded() };
  const tom = PEOPLE.Tom.input as EngineProfile;
  /** No partner, and the own desire feels too high. */
  const alone: EngineProfile = {
    ...tom,
    gender: "W",
    partner: false,
    years: null,
    R: null,
    C1: "too_high",
  };
  const d13 = (P: EngineProfile, texts: ReportTexts) => {
    const r = buildReport(P, texts);
    return { r, page: r.reason_pages.find((p) => p.code === "D13")! };
  };

  it("reads the page about their own desire, its research included, and names no product", () => {
    const { r, page } = d13(alone, LOADED);
    expect(page.name).toBe("A strong desire, finding a pace");
    expect(page.texts).toEqual({
      WH: "C09-D13-WH:high",
      MTR: "C09-D13-MTR:high",
      WI: "C09-D13-WI:high",
      WHY: "C09-D13-WHY:high",
      R1: "C09-D13-R1:high",
      R2: "C09-D13-R2:high",
      NUDGE: "C09-D13-NUDGE:high",
      HR: "C09-D13-HR:high",
      PROD: "",
    });
    expect(r.ch5.lines).toContain("C05-LINE-D13:high");
    expect(r.ch13!.lines).toContain("C13-LINE-D13:high");
    expect(r.ch13!.gn_body).toContain("13-GN-D13:high");
    expect(r.ch12.close_2).toContain("C12-");
  });

  it("says sex drive to men only, in the page's name too", () => {
    const { page } = d13({ ...alone, gender: "M" }, LOADED);
    expect(d13({ ...alone, gender: "O" }, LOADED).page.name).toBe(
      "A strong desire, finding a pace"
    );
    expect(page.name).toBe("A strong sex drive, finding a pace");
    expect(page.texts).toMatchObject({
      WH: "C09-D13-WH:high:men",
      R1: "C09-D13-R1:high:men",
      R2: "C09-D13-R2:high:men",
      HR: "C09-D13-HR:high:men",
      PROD: "",
    });
  });

  it("keeps the gap's page for a reader with a gap, and until the rows are loaded", () => {
    for (const [P, texts] of [
      [alone, IDS],
      [{ ...tom, gender: "W" }, LOADED],
    ] as const) {
      const { r, page } = d13(P, texts);
      expect(page.name).toBe("Wanting more, finding a pace");
      expect(page.texts).toMatchObject({
        WH: "C09-D13-WH",
        R1: "C09-D13-R1",
        R2: "C09-D13-R2",
        HR: "C09-D13-HR",
        PROD: "C09-D13-PROD",
      });
      expect(r.ch5.lines).toContain("C05-LINE-D13");
    }
  });
});
