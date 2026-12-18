import { describe, expect, it } from "vitest";

import { isHidden } from "@features/survey/questionFlags";
import {
  SURVEY_2_TOTAL_QUESTIONS,
  countAnsweredQuestions,
  describeQuestionCount,
} from "@features/survey/server/utils";
import {
  SURVEY_2_AREAS_QID,
  SURVEY_2_DETAILS_QID,
  SURVEY_2_ORDER,
} from "@features/survey/survey2/order";

/**
 * A Survey 2.0 draft at its details page: every screen before it answered, the areas of 16016
 * still in as a draft keeps them, then the name and the email typed in.
 */
const atDetailsPage = (): Record<string, string> => ({
  ...Object.fromEntries(
    SURVEY_2_ORDER.filter((qId) => !isHidden(qId) && qId !== SURVEY_2_DETAILS_QID).map((qId) => [
      qId,
      "x",
    ])
  ),
  "00001": "Pat",
  "00000": "pat@example.com",
});

describe("question counts follow the survey the person had", () => {
  it("Survey 2.0 has the 61 questions its counter shows, its hidden expert question left out", () => {
    expect(SURVEY_2_TOTAL_QUESTIONS).toBe(61);
  });

  it("counts a Survey 2.0 draft by its screens, the details page once for its answers", () => {
    expect(countAnsweredQuestions(atDetailsPage())).toBe(61);
  });

  it("counts a submitted Survey 2.0 run the same, through 16016 once the areas are dropped", () => {
    // The client drops the areas at submit; here the two optional asks were skipped too.
    const dropped = new Set([SURVEY_2_AREAS_QID, "16019", "16020"]);
    const submitted = Object.fromEntries(
      Object.entries(atDetailsPage()).filter(([qId]) => !dropped.has(qId))
    );
    expect(countAnsweredQuestions(submitted)).toBe(59);
  });

  it("counts a classic draft as before", () => {
    expect(countAnsweredQuestions({ "00000": "pat@example.com", "00001": "Pat" })).toBe(2);
  });

  it("names Survey 2.0's total when the gap is the optional asks, the classic's otherwise", () => {
    expect(describeQuestionCount(59, true)).toBe("59 of 61 questions");
    expect(describeQuestionCount(61, true)).toBe("61 questions");
    expect(describeQuestionCount(61)).toBe("61 of 62 questions");
  });
});

/**
 * The test of Survey 2.0's last questions (card "New Survey 2.0 iteration", 17 Dec 2026): version A
 * asks the email, the newsletter and the name on screens of their own (63 screens), version B the
 * name and email on one page, then the newsletter (62). A finished run of either answers the same.
 */
describe("the test of Survey 2.0's last questions", () => {
  const abRun = (): Record<string, string> => ({
    ...atDetailsPage(),
    "16015": "No, I am not interested in this growth opportunity.",
  });

  it("counts version A's 63 screens and version B's 62, today's page as before", () => {
    expect(countAnsweredQuestions(abRun(), "a")).toBe(63);
    expect(countAnsweredQuestions(abRun(), "b")).toBe(62);
    expect(countAnsweredQuestions(abRun())).toBe(61);
  });

  it("names each version's total when the gap is the optional asks", () => {
    expect(describeQuestionCount(61, true, "a")).toBe("61 of 63 questions");
    expect(describeQuestionCount(60, true, "b")).toBe("60 of 62 questions");
    expect(describeQuestionCount(63, true, "a")).toBe("63 questions");
  });
});
