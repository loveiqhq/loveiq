import { describe, expect, it } from "vitest";

import { surveyQuestions } from "@/data/survey-data";
import { INVALID_EMAIL_MESSAGE } from "@features/survey/email";
import {
  advanceDetails,
  DETAILS_COPY,
  DETAILS_FIELDS,
  detailsLayout,
  fieldDone,
  firstOpenField,
  firstOpenStep,
  missingLine,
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

/**
 * Version B's page (`00011`, Mark's boards "One page F1", "Details · step a · before the email",
 * "Default-on D2"): only the name and the email, no newsletter switch: B asks the newsletter on
 * the next screen. Its line under the title is the first board's, on all three.
 */
describe("version B's page", () => {
  const B = detailsLayout("00011");

  it("asks the name and the email, with no newsletter switch", () => {
    expect(B).toEqual({
      fields: ["name", "email"],
      optIn: false,
      sub: "We use these to send your personalised report to you.",
    });
  });

  it("leaves today's page as it is", () => {
    expect(detailsLayout("00010")).toEqual({
      fields: ["name", "email"],
      optIn: true,
      sub: "We use these to personalise your report and send it to you.",
    });
  });

  it("is done once the email is in", () => {
    const both = { "00001": "Sam", "00000": EMAIL };
    expect(firstOpenStep(both, undefined, B)).toBeNull();
    expect(advanceDetails("email", both, B)).toEqual({ kind: "done" });
    expect(advanceDetails("name", { "00001": "Sam" }, B)).toEqual({ kind: "moved", to: "email" });
    expect(advanceDetails("email", { "00000": EMAIL }, B)).toEqual({ kind: "moved", to: "name" });
    expect(advanceDetails("email", { "00001": "Sam", "00000": "sam@" }, B)).toEqual({
      kind: "blocked",
      field: "email",
    });
  });
});

describe("the line a refused Next shows", () => {
  it("says what is missing", () => {
    expect(missingLine("name", {})).toBe("Add a name or nickname to continue.");
    expect(missingLine("email", {})).toBe("Add an email address we can send your report to.");
    expect(missingLine("email", { "00000": "  " })).toBe(
      "Add an email address we can send your report to."
    );
  });

  it("tells a mistyped email so, in the email question's words", () => {
    expect(missingLine("email", { "00000": "sam@" })).toBe(INVALID_EMAIL_MESSAGE);
    expect(INVALID_EMAIL_MESSAGE).toBe(
      "Hmm, that doesn’t look like a valid email. Make sure it follows the format: name@example.com"
    );
  });
});
