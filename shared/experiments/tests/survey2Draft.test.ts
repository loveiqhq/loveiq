import { describe, expect, it } from "vitest";

import { isSurvey2Draft, SURVEY_2_TEST_END } from "@shared/experiments/questionOrderArm";

/**
 * A saved draft's survey, for the reminders: Survey 2.0 by its closing questions, or by beginning once
 * Survey 2.0 was every new run's survey. Most drafts stop long before the closing questions.
 */
describe("isSurvey2Draft", () => {
  const after = new Date(Date.parse(SURVEY_2_TEST_END) + 60_000).toISOString();
  const before = new Date(Date.parse(SURVEY_2_TEST_END) - 60_000).toISOString();

  it("is Survey 2.0 when a closing question is answered, whenever it began", () => {
    expect(isSurvey2Draft(["10003", "17001"], before)).toBe(true);
    expect(isSurvey2Draft(["17004"], null)).toBe(true);
  });

  it("is Survey 2.0 when it began once every new run got Survey 2.0", () => {
    expect(isSurvey2Draft(["10003"], after)).toBe(true);
    expect(isSurvey2Draft([], SURVEY_2_TEST_END)).toBe(true);
  });

  it("stays the classic survey when it began before, or says nothing of when", () => {
    expect(isSurvey2Draft(["10003"], before)).toBe(false);
    expect(isSurvey2Draft(["10003"], null)).toBe(false);
    expect(isSurvey2Draft(["10003"], "not a date")).toBe(false);
  });
});
