import { describe, expect, it } from "vitest";

import { surveyQuestions, type SurveyQuestion } from "@/data/survey-data";
import { OPTION_GROUPS } from "@features/survey/optionGroups";
import { askedScreens, orderAskedQuestions } from "@features/survey/ui/questionOrder";

/**
 * Survey 2.0's screens: Mark's new order (Survey Review, 19 Nov 2026, "Working copy · new
 * question order" board; the expert question 17004 placed after the price question on 24 Nov), with 16016 asked in two screens (his to-do 5): the areas first
 * (`16016a`), then the topics inside them (16016). The details page (`00010`) collects name,
 * email, opt-in, country and postal code on one screen, in place of five.
 */
const MARK_ORDER = "10003 11003 11002 11001 03013 10004 02003 10005 10002 11004 01002 02002 02004 03003 03004 03005 03006 03008 03009 03010 03011 03012 08002 08003 08004 08005 08006 08012 09013 14020 14021 01005 02001 01006 15003 15004 15005 15006 15007 15008 15009 15010 16001 16002 16005 16006 16007 16016 16017 16018 16011 16012 16013 16014 16019 16020 17001 17002 17003 17004 00010".split(" "); // prettier-ignore

const ids = (qs: SurveyQuestion[]) => qs.map((q) => q.qId);
const screens = () => orderAskedQuestions(surveyQuestions, "survey2");

describe("Survey 2.0's screens", () => {
  it("are Mark's order, with the 16016 areas on their own screen before the topics", () => {
    const expected = [...MARK_ORDER];
    expected.splice(expected.indexOf("16016"), 0, "16016a");
    expect(ids(screens())).toEqual(expected);
  });

  it("number 62", () => {
    expect(screens()).toHaveLength(62);
  });

  it("never ask 16009, nor the five details as screens of their own", () => {
    for (const qId of ["16009", "00001", "00000", "15001", "15002", "16015", "15011"]) {
      expect(ids(screens()), qId).not.toContain(qId);
    }
  });

  it("end with the three closing questions, the expert question and then the details page", () => {
    expect(ids(screens()).slice(-5)).toEqual(["17001", "17002", "17003", "17004", "00010"]);
  });

  it("give every screen something to ask", () => {
    for (const q of screens()) {
      expect(q.question.trim(), q.qId).not.toBe("");
      expect(q.answerType, q.qId).toBeTruthy();
    }
  });

  it("ask the areas as a pick of up to two of the 13 categories", () => {
    const areas = screens().find((q) => q.qId === "16016a")!;
    expect(areas.answerType).toBe("multiple");
    expect(areas.maxSelections).toBe(2);
    expect(areas.options).toEqual(OPTION_GROUPS.get("16016")!.map((g) => g.label));
    expect(areas.options).toHaveLength(13);
  });

  it("show the details page as one required screen", () => {
    expect(screens().find((q) => q.qId === "00010")).toMatchObject({
      answerType: "details",
      required: true,
    });
  });

  it("drops the prefilled landing question from the 2.0 screens", () => {
    // A landing card's answer (01002) is asked on the landing page, so the run skips it; the
    // sheets hang on question ids, so the ones around it still open.
    const asked = askedScreens(surveyQuestions, "survey2", ["01002"]);
    expect(ids(asked)).not.toContain("01002");
    expect(asked).toHaveLength(60);
    expect(ids(asked)).toContain("03013");
    expect(ids(asked)).toContain("02004");
  });

  // Retired at the sync of 16 Dec 2026. A draft resumes by its saved position, so a run that
  // answered the question keeps its screen, and its place, to the end.
  it("leave the expert question out, except for a run that already answered it", () => {
    const fresh = ids(askedScreens(surveyQuestions, "survey2", []));
    expect(fresh).toHaveLength(61);
    expect(fresh.slice(-2)).toEqual(["17003", "00010"]);
    expect(ids(askedScreens(surveyQuestions, "survey2", [], ["17004"]))).toEqual(ids(screens()));
  });
});

describe("the classic screens", () => {
  it("still drop hidden and prefilled questions", () => {
    const asked = askedScreens(surveyQuestions, "variant", ["01002"]);
    expect(ids(asked)).not.toContain("15011");
    expect(ids(asked)).not.toContain("01002");
    expect(asked).toHaveLength(61);
  });
});

/**
 * The test of Survey 2.0's last questions (Mark, card "New Survey 2.0 iteration", 17 Dec 2026):
 * each version asks its own last screens in the details page's place, after the same screens as
 * today, so a run resumes by its position.
 */
describe("Survey 2.0's last screens in the A/B test", () => {
  const visible = (details: "a" | "b" | null) =>
    ids(askedScreens(surveyQuestions, "survey2", [], [], details));

  it("version A asks the email, the newsletter and the name, each on its own screen", () => {
    expect(visible("a").slice(-4)).toEqual(["17003", "00000", "16015", "00001"]);
  });

  it("version B asks the name and email on one page, then the newsletter", () => {
    expect(visible("b").slice(-3)).toEqual(["17003", "00011", "16015"]);
  });

  it("neither asks for the country or the postal code, nor shows today's page", () => {
    for (const details of ["a", "b"] as const) {
      for (const qId of ["15001", "15002", "00010"]) {
        expect(visible(details), `${details}: ${qId}`).not.toContain(qId);
      }
    }
  });

  it("count 63 screens in A, 62 in B and 61 with today's page", () => {
    expect(visible("a")).toHaveLength(63);
    expect(visible("b")).toHaveLength(62);
    expect(visible(null)).toHaveLength(61);
  });

  it("keep every screen before the last ones in its place", () => {
    const before = visible(null).slice(0, -1);
    expect(visible("a").slice(0, before.length)).toEqual(before);
    expect(visible("b").slice(0, before.length)).toEqual(before);
  });

  it("show B's page as one required screen of its own", () => {
    const page = orderAskedQuestions(surveyQuestions, "survey2", "b").find(
      (q) => q.qId === "00011"
    );
    expect(page).toMatchObject({ answerType: "details", required: true });
  });

  it("keep the expert question for a run that already answered it", () => {
    const kept = ids(askedScreens(surveyQuestions, "survey2", [], ["17004"], "a"));
    expect(kept.slice(-5)).toEqual(["17003", "17004", "00000", "16015", "00001"]);
  });

  it("leave the classic survey as it is", () => {
    expect(ids(askedScreens(surveyQuestions, "variant", [], [], "a"))).toEqual(
      ids(askedScreens(surveyQuestions, "variant", []))
    );
  });
});

/**
 * Mark's six micro-rewards (card "Six micro-rewards in survey", plan board 17 Dec 2026): in the
 * half that sees them, three of their questions sit later, "to spread the echoes out": 01002 from
 * question 11 to 25, 03010 from 20 to 37 and 09013 from 29 to 49. Each is moved, not swapped, so
 * the questions between move up; everything else keeps Survey 2.0's order, and either ending of
 * the last questions test follows. The other half gets Survey 2.0's order exactly (Fatih, 18 Dec).
 */
describe("Survey 2.0's screens with the micro-rewards", () => {
  const visible = (rewards: "on" | "off" | null, details: "a" | "b" | null = null) =>
    ids(askedScreens(surveyQuestions, "survey2", [], [], details, rewards));
  const at = (list: string[], qId: string) => list.indexOf(qId) + 1;
  const MOVED = ["01002", "03010", "09013"];

  it("ask 01002 as question 25, 03010 as 37 and 09013 as 49, as on Mark's plan board", () => {
    const on = visible("on");
    expect([at(on, "01002"), at(on, "03010"), at(on, "09013")]).toEqual([25, 37, 49]);
  });

  it("move each one, right after 08005, 15006 and the topics of 16016", () => {
    const on = visible("on");
    expect(on[on.indexOf("01002") - 1]).toBe("08005");
    expect(on[on.indexOf("03010") - 1]).toBe("15006");
    expect(on.slice(on.indexOf("09013") - 2, on.indexOf("09013") + 1)).toEqual([
      "16016a",
      "16016",
      "09013",
    ]);
  });

  it("change nothing else: without the three, the order is Survey 2.0's", () => {
    const without = (list: string[]) => list.filter((qId) => !MOVED.includes(qId));
    expect(without(visible("on"))).toEqual(without(visible(null)));
  });

  it("keep the same 61 screens", () => {
    expect(visible("on")).toHaveLength(61);
    expect([...visible("on")].sort()).toEqual([...visible(null)].sort());
  });

  // Echoes are keyed by question id: the moves shift the sheets' questions up, so Mark's review
  // page says where they open in this half (the board pins them where they are today).
  it("open the sheets after questions 5, 20, 29, 44 and 59", () => {
    const on = visible("on");
    expect(["03013", "03012", "14021", "16005", "17002"].map((qId) => at(on, qId))).toEqual([
      5, 20, 29, 44, 59,
    ]);
  });

  it("keep either version's last screens", () => {
    expect(visible("on", "a").slice(-4)).toEqual(["17003", "00000", "16015", "00001"]);
    expect(visible("on", "b").slice(-3)).toEqual(["17003", "00011", "16015"]);
    expect(visible("on", "a")).toHaveLength(63);
    expect(visible("on", "b")).toHaveLength(62);
  });

  it("leave the other half, and runs outside the test, on Survey 2.0's order", () => {
    expect(visible("off")).toEqual(visible(null));
    expect(visible("off", "b")).toEqual(visible(null, "b"));
  });

  it("drop 01002 when the landing page asked it, as Survey 2.0 does", () => {
    const asked = ids(askedScreens(surveyQuestions, "survey2", ["01002"], [], null, "on"));
    expect(asked).not.toContain("01002");
    expect(asked).toHaveLength(60);
    expect([at(asked, "03010"), at(asked, "09013")]).toEqual([36, 48]);
  });

  it("keep the expert question for a run that already answered it", () => {
    const kept = ids(askedScreens(surveyQuestions, "survey2", [], ["17004"], null, "on"));
    expect(kept.slice(-3)).toEqual(["17003", "17004", "00010"]);
  });

  it("leave the classic survey as it is", () => {
    expect(ids(askedScreens(surveyQuestions, "variant", [], [], null, "on"))).toEqual(
      ids(askedScreens(surveyQuestions, "variant", []))
    );
  });
});
