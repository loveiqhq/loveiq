import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { surveyQuestions } from "@/data/survey-data";
import { RANDOMISE_QIDS } from "@features/survey/questionFlags";
import { surveyAnswersSchema } from "@features/survey/server/answersSchema";
import { SURVEY_TOTAL_QUESTIONS } from "@features/survey/server/utils";
import { COUNTRY_CODE_MAP } from "@/data/countries";
import {
  EXPERT_COUNTRIES,
  EXPERT_PHONE_KEY,
  EXPERT_QID,
  expertCountryFor,
  expertCountryLabel,
  expertPhoneValid,
  joinExpertPhone,
  guessExpertCountry,
  splitExpertPhone,
} from "@features/survey/survey2/expert";
import { orderAskedQuestions } from "@features/survey/ui/questionOrder";
import { SURVEY_2_ONLY_QIDS } from "@shared/experiments/questionOrderArm";

/**
 * Survey 2.0's expert question (17004; Mark's board "Q-new-expert", placed on 24 Nov 2026 right
 * after the price question): a free talk with one of our experts, and on a Yes the phone number
 * they call (Marcus). Only 2.0 asked it, until it was retired (sync of 16 Dec 2026): new runs skip
 * it, and a run that had answered it keeps its screen and its answer.
 */
const ROOT = join(__dirname, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const MIGRATION = "supabase/migrations/20261124190000_survey_2_expert_question.sql";
const ROLLBACK = "supabase/rollbacks/20261124190000_survey_2_expert_question_down.sql";

const YES = "Yes, I'd like a free talk with an expert";
const LATER = "Maybe later, after I've read my report";
const NO = "No, thanks";
const expert = () => surveyQuestions.find((q) => q.qId === "17004");

describe("the expert question", () => {
  it("offers a free talk with one of our experts: Yes, Maybe later or No", () => {
    expect(EXPERT_QID).toBe("17004");
    expect(expert()).toMatchObject({
      chapter: "Next steps",
      answerType: "single",
      question: "Would you like a free talk with one of our experts about improving your sex life?",
      guide:
        "It's free. Our trained coaches and therapists can help you understand your results and find next steps that fit you. We only get in touch if you say yes.",
      formatGuidance: "Select one option.",
      required: true,
    });
    expect(expert()!.options).toEqual([YES, LATER, NO]);
  });

  it("keeps its options in Mark's order", () => {
    expect(RANDOMISE_QIDS.has("17004")).toBe(false);
  });

  it("is Survey 2.0's only, after the price question and before the details page", () => {
    const ids = orderAskedQuestions(surveyQuestions, "survey2").map((q) => q.qId);
    expect(ids).toHaveLength(62);
    expect(ids.slice(-3)).toEqual(["17003", "17004", "00010"]);
    expect(SURVEY_2_ONLY_QIDS).toContain("17004");
    for (const arm of ["control", "variant"] as const) {
      expect(orderAskedQuestions(surveyQuestions, arm).map((q) => q.qId)).not.toContain("17004");
    }
    expect(SURVEY_TOTAL_QUESTIONS).toBe(62);
  });
});

describe("the phone number on a Yes", () => {
  it("is stored as the country code and the number the reader typed", () => {
    expect(EXPERT_PHONE_KEY).toBe("17004_other");
    expect(joinExpertPhone("+49", "151 2345678")).toBe("+49 151 2345678");
    expect(splitExpertPhone("+43 660 1234567")).toEqual({ code: "+43", number: "660 1234567" });
    expect(splitExpertPhone(undefined)).toEqual({ code: "+49", number: "" });
  });

  // Eman, 28 Nov: every country, not only the 17 on Mark's board. 9% of the readers who finished
  // in the 90 days to 28 Nov came from a country off that list (New Zealand the most, 26), and
  // could not have left a number we could call.
  it("offers every country's calling code, A to Z", () => {
    expect(EXPERT_COUNTRIES).toHaveLength(Object.keys(COUNTRY_CODE_MAP).length);
    expect(EXPERT_COUNTRIES.length).toBeGreaterThanOrEqual(200);
    for (const c of EXPERT_COUNTRIES) expect(c.code).toMatch(/^\+\d{1,4}$/);
    const codeOf = Object.fromEntries(EXPERT_COUNTRIES.map((c) => [c.iso, c.code]));
    expect(codeOf).toMatchObject({
      NZ: "+64",
      IR: "+98",
      MX: "+52",
      BA: "+387",
      AF: "+93",
      IN: "+91",
      AL: "+355",
      DE: "+49",
      AT: "+43",
      GB: "+44",
      US: "+1",
      CA: "+1",
      JM: "+1",
      RU: "+7",
      KZ: "+7",
    });
    const names = EXPERT_COUNTRIES.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(expertCountryLabel("GB")).toBe("UK +44");
    expect(expertCountryLabel("NZ")).toBe("NZ +64");
  });

  // Mark, on his expert board (24 Nov): "can we have the country code pre-set based on their
  // browser country?" The question comes before the details page's country, so the browser's
  // time zone tells it first, then its languages; Germany when neither names a country.
  it("starts with the reader's own country, from the browser", () => {
    expect(guessExpertCountry("Europe/Vienna", ["de-DE"])).toBe("AT");
    expect(guessExpertCountry("Europe/Zurich", ["fr-CH"])).toBe("CH");
    expect(guessExpertCountry("Europe/London", ["en-GB"])).toBe("GB");
    expect(guessExpertCountry("Australia/Sydney", ["en-AU"])).toBe("AU");
    expect(guessExpertCountry("America/New_York", ["en-US"])).toBe("US");
    expect(guessExpertCountry("America/Toronto", ["en-US"])).toBe("CA");
    expect(guessExpertCountry("Pacific/Auckland", ["en-US"])).toBe("NZ");
    expect(guessExpertCountry("Asia/Tehran", ["en-US"])).toBe("IR");
    expect(guessExpertCountry("America/Mexico_City", ["en-US"])).toBe("MX");
    expect(guessExpertCountry("Europe/Sarajevo", ["en-US"])).toBe("BA");
    // An older zone name some browsers still report.
    expect(guessExpertCountry("Asia/Calcutta", [])).toBe("IN");
    // No usable time zone: the languages' country, a bare language's likely one included, but
    // en-US alone is no proof of America.
    expect(guessExpertCountry("UTC", ["en-NZ"])).toBe("NZ");
    expect(guessExpertCountry(undefined, ["fa"])).toBe("IR");
    expect(guessExpertCountry("UTC", ["de-AT", "en-US"])).toBe("AT");
    expect(guessExpertCountry("UTC", ["en-US"])).toBe("DE");
    expect(guessExpertCountry(undefined, [])).toBe("DE");
    expect(splitExpertPhone("", "+43")).toEqual({ code: "+43", number: "" });
    expect(splitExpertPhone("+41 79 1234567", "+43")).toEqual({
      code: "+41",
      number: "79 1234567",
    });
  });

  it("keeps the country a shared code was picked for", () => {
    expect(expertCountryFor("+1", "JM")).toBe("JM");
    expect(expertCountryFor("+1", "DE")).toBe("US");
    expect(expertCountryFor("+7", "DE")).toBe("RU");
    expect(expertCountryFor("+39", "DE")).toBe("IT");
    expect(expertCountryFor("+64", "DE")).toBe("NZ");
  });

  it("needs at least six digits, as Mark's board asks before Next", () => {
    expect(expertPhoneValid("+49 12345")).toBe(false);
    expect(expertPhoneValid("+49 ")).toBe(false);
    expect(expertPhoneValid(undefined)).toBe(false);
    expect(expertPhoneValid("+49 123456")).toBe(true);
    expect(expertPhoneValid("+1 (555) 010-2030")).toBe(true);
  });

  // Also now that the question is hidden, whose answers the server drops otherwise: a Yes given
  // before that, sent from an open page or a saved draft, still has to reach #expert-talks.
  it("is kept with a Yes and dropped with Maybe later or No", () => {
    const phone = { [EXPERT_PHONE_KEY]: "+49 151 2345678" };
    expect(surveyAnswersSchema.parse({ "17004": YES, ...phone })).toEqual({
      "17004": YES,
      ...phone,
    });
    expect(surveyAnswersSchema.parse({ "17004": LATER, ...phone })).toEqual({ "17004": LATER });
    expect(surveyAnswersSchema.parse({ "17004": NO, ...phone })).toEqual({ "17004": NO });
  });

  it("leaves every other question's text box to its Other option, as before", () => {
    expect(
      surveyAnswersSchema.parse({ "17003": "€1.99–€3.99", "17003_other": "typed anyway" })
    ).toEqual({ "17003": "€1.99–€3.99" });
  });
});

describe("its database rows", () => {
  const sql = read(MIGRATION);

  it("creates the question and its three options, word for word", () => {
    expect(sql).toContain("INSERT INTO survey_question");
    expect(sql).toContain("INSERT INTO survey_question_mapping");
    expect(sql).toContain("'17004'");
    expect(sql).toContain(expert()!.question.replace(/'/g, "''"));
    expect(sql).toContain(expert()!.guide!.replace(/'/g, "''"));
    for (const option of [YES, LATER, NO])
      expect(sql, option).toContain(option.replace(/'/g, "''"));
  });

  it("ships a rollback", () => {
    expect(read(ROLLBACK)).toContain("'17004'");
  });
});
