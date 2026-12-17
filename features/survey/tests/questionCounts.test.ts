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
