import { describe, expect, it } from "vitest";

import { surveyQuestions } from "@/data/survey-data";
import {
  advanceDetails,
  DETAILS_COPY,
  DETAILS_FIELDS,
  fieldDone,
  firstOpenField,
  firstOpenStep,
  optInLabels,
} from "@features/survey/survey2/details";

/**
 * The one-page details screen of Survey 2.0 (Mark's boards "Details · 1 · Name", "2a · Email" and
 * "2b · Email entered · opt-in opens"): two fields in turn with the newsletter switch under the
 * email, written under the ids today's survey asks them by. No country or postal code since
 * 19 Dec 2026 (Mark, 16 Dec): the survey route fills the country from the reader's network.
 */
const OPT_IN = surveyQuestions.find((q) => q.qId === "16015")!;
const { yes: YES, no: NO } = optInLabels(OPT_IN.options);
const EMAIL = "sam.private@example.com";

const all = { "00001": "Sam", "00000": EMAIL, "16015": NO };

describe("the details fields", () => {
  it("are the name and the email: nothing asks where the reader lives", () => {
    expect(DETAILS_FIELDS).toEqual(["name", "email"]);
    expect(Object.keys(DETAILS_COPY.fields)).toEqual(["name", "email"]);
    expect(JSON.stringify(DETAILS_COPY)).not.toMatch(/postal/i);
  });

  it("are done once they hold a usable answer", () => {
    expect(fieldDone("name", { "00001": "  " })).toBe(false);
    expect(fieldDone("name", { "00001": "Sam" })).toBe(true);
    expect(fieldDone("email", { "00000": "sam@" })).toBe(false);
    expect(fieldDone("email", { "00000": EMAIL })).toBe(true);
  });

  it("open on the first one still to fill", () => {
    expect(firstOpenField({})).toBe("name");
    expect(firstOpenField({ "00001": "Sam" })).toBe("email");
    expect(firstOpenField({ "00001": "Sam", "00000": EMAIL })).toBeNull();
  });

  it("read the newsletter answer as today's 16015 labels", () => {
    expect(YES.toLowerCase().startsWith("yes")).toBe(true);
    expect(NO.toLowerCase().startsWith("no")).toBe(true);
  });
});

describe("the details steps", () => {
  it("keep the email open until its newsletter switch has been passed", () => {
    expect(firstOpenStep({})).toBe("name");
    expect(firstOpenStep({ "00001": "Sam" })).toBe("email");
    expect(firstOpenStep({ "00001": "Sam", "00000": EMAIL })).toBe("email");
    expect(firstOpenStep(all)).toBeNull();
  });
});

describe("Next on the details screen", () => {
  it("is blocked on the open field until it is filled", () => {
    expect(advanceDetails("name", {})).toEqual({ kind: "blocked", field: "name" });
    expect(advanceDetails("email", { "00001": "Sam", "00000": "sam@" })).toEqual({
      kind: "blocked",
      field: "email",
    });
  });

  it("moves to the email once the name is filled", () => {
    expect(advanceDetails("name", { "00001": "Sam" })).toEqual({ kind: "moved", to: "email" });
  });

  it("goes back to a field left empty further up", () => {
    expect(advanceDetails("email", { "00000": EMAIL, "16015": NO })).toEqual({
      kind: "moved",
      to: "name",
    });
  });

  it("takes a reader who has not passed the switch back to the email", () => {
    expect(advanceDetails("name", { "00001": "Sam", "00000": EMAIL })).toEqual({
      kind: "moved",
      to: "email",
    });
  });

  it("is done on the Next that leaves the email: it passes the newsletter switch", () => {
    expect(advanceDetails("email", { "00001": "Sam", "00000": EMAIL })).toEqual({ kind: "done" });
    expect(advanceDetails("email", all)).toEqual({ kind: "done" });
    expect(advanceDetails("email", { ...all, "16015": YES })).toEqual({ kind: "done" });
  });
});
