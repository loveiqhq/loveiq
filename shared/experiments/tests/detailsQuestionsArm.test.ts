import { describe, expect, it } from "vitest";
import {
  assignDetailsQuestionsArm,
  DETAILS_QUESTIONS_EXPERIMENT,
  detailsQuestionsArmOfSubmission,
  isDetailsQuestionsArm,
  resolveDetailsQuestionsArm,
} from "@shared/experiments/detailsQuestionsArm";
import { assignEmailQuestionArm } from "@shared/experiments/emailQuestionArm";
import { assignQuestionOrderArm } from "@shared/experiments/questionOrderArm";

/**
 * Mark's A/B test of Survey 2.0's last questions (card "New Survey 2.0 iteration", 17 Dec 2026):
 * version A asks the email, the newsletter and the name on screens of their own, version B the
 * name and email on one page, then the newsletter. Each fresh Survey 2.0 run draws one from its
 * session id; a run begun before keeps today's page.
 */
const session = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

describe("assignDetailsQuestionsArm", () => {
  it("gives a session the same version every time", () => {
    for (const id of [session(1), session(7), "6f1c2a44-8e21-4d0b-9a77-2b3c4d5e6f70"]) {
      expect(assignDetailsQuestionsArm(id)).toBe(assignDetailsQuestionsArm(id));
    }
  });

  it("gives no version without a session id, so the run keeps today's page", () => {
    for (const empty of [null, undefined, "", "   "]) {
      expect(assignDetailsQuestionsArm(empty)).toBeNull();
    }
  });

  it("splits sessions about 50/50", () => {
    const n = 20_000;
    let a = 0;
    for (let i = 0; i < n; i += 1) if (assignDetailsQuestionsArm(session(i)) === "a") a += 1;
    expect(a / n).toBeGreaterThan(0.48);
    expect(a / n).toBeLessThan(0.52);
  });

  // Its own salt: otherwise the halves would repeat an earlier test's on the same sessions.
  it.each([
    ["C13's opening order", (id: string) => assignQuestionOrderArm(id)],
    ["the email question test", (id: string) => assignEmailQuestionArm(id)],
  ])("splits independently of %s", (_name, other) => {
    const n = 20_000;
    const cells = new Map<string, number>();
    for (let i = 0; i < n; i += 1) {
      const id = session(i);
      const key = `${other(id)}:${assignDetailsQuestionsArm(id)}`;
      cells.set(key, (cells.get(key) ?? 0) + 1);
    }
    expect(cells.size).toBe(4);
    for (const [key, count] of cells) {
      expect(count / n, key).toBeGreaterThan(0.23);
      expect(count / n, key).toBeLessThan(0.27);
    }
  });

  // Recorded when the test was built. AP places a run that left early by its session's draw, so
  // the draw may never change once the switch is on.
  it("keeps the draw it was built with", () => {
    expect(DETAILS_QUESTIONS_EXPERIMENT).toBe("survey-2-details");
    expect(
      [
        session(1),
        session(2),
        session(3),
        session(4),
        "6f1c2a44-8e21-4d0b-9a77-2b3c4d5e6f70",
        "b0c5e3d2-1a4f-4e8b-9c7d-0e1f2a3b4c5d",
      ].map(assignDetailsQuestionsArm)
    ).toEqual(["a", "a", "b", "a", "a", "b"]);
  });

  it("knows its two versions", () => {
    expect(isDetailsQuestionsArm("a")).toBe(true);
    expect(isDetailsQuestionsArm("b")).toBe(true);
    for (const other of ["A", "c", "", null, undefined, 1, "test"]) {
      expect(isDetailsQuestionsArm(other)).toBe(false);
    }
  });
});

describe("resolveDetailsQuestionsArm: the last questions a run asks", () => {
  const fresh = { currentIndex: 0, answers: {}, prefilled: [] };
  const begun = { currentIndex: 5, answers: { "1001": 3 }, prefilled: [] };
  const id = session(3); // draws "b"

  it("a fresh Survey 2.0 run draws its version while the test runs", () => {
    expect(resolveDetailsQuestionsArm(fresh, true, "test", id)).toBe("b");
    expect(resolveDetailsQuestionsArm(fresh, true, "test", session(1))).toBe("a");
  });

  it("today's page while the switch is off", () => {
    expect(resolveDetailsQuestionsArm(fresh, true, null, id)).toBeNull();
  });

  it("only Survey 2.0 asks them: the classic survey keeps its own last questions", () => {
    expect(resolveDetailsQuestionsArm(fresh, false, "test", id)).toBeNull();
    expect(resolveDetailsQuestionsArm(fresh, false, "a", id)).toBeNull();
    expect(resolveDetailsQuestionsArm({ ...begun, detailsArm: "a" }, false, "test", id)).toBeNull();
  });

  it("a run begun before the switch-on keeps today's page", () => {
    expect(resolveDetailsQuestionsArm(begun, true, "test", id)).toBeNull();
    expect(resolveDetailsQuestionsArm({ ...fresh, currentIndex: 1 }, true, "test", id)).toBeNull();
  });

  it("the landing card's answer alone leaves a run fresh", () => {
    const landing = { currentIndex: 0, answers: { "1001": 4 }, prefilled: ["1001"] };
    expect(resolveDetailsQuestionsArm(landing, true, "test", id)).toBe("b");
  });

  it("a run keeps the version it began with, also after the switch goes off", () => {
    expect(resolveDetailsQuestionsArm({ ...begun, detailsArm: "a" }, true, "test", id)).toBe("a");
    expect(resolveDetailsQuestionsArm({ ...begun, detailsArm: "a" }, true, null, id)).toBe("a");
  });

  it("a stored value that is no version counts as none", () => {
    for (const junk of ["c", 1, "", null]) {
      expect(
        resolveDetailsQuestionsArm({ ...begun, detailsArm: junk }, true, "test", id)
      ).toBeNull();
      expect(resolveDetailsQuestionsArm({ ...fresh, detailsArm: junk }, true, "test", id)).toBe(
        "b"
      );
    }
  });

  it("a preview shows the version it names, over what the device holds", () => {
    expect(resolveDetailsQuestionsArm(fresh, true, "a", id)).toBe("a");
    expect(resolveDetailsQuestionsArm({ ...begun, detailsArm: "b" }, true, "a", id)).toBe("a");
    expect(resolveDetailsQuestionsArm(begun, true, "b", id)).toBe("b");
  });

  it("a fresh run with no session id keeps today's page", () => {
    expect(resolveDetailsQuestionsArm(fresh, true, "test", null)).toBeNull();
  });
});

/**
 * A finished run's version, as its browser recorded it in the draft (resolveDetailsQuestionsArm).
 * Its answers can't say: today's page and both versions write the same ids, and since 19 Dec 2026
 * (#1057) none asks the country, which the survey route now fills from the network. Kept only for
 * a Survey 2.0 run, and only a or b.
 */
describe("detailsQuestionsArmOfSubmission", () => {
  const SURVEY_2_RUN = ["10003", "17001", "17002", "00000", "16015", "00001"];

  it("keeps the version the run's browser recorded", () => {
    expect(detailsQuestionsArmOfSubmission(SURVEY_2_RUN, "a")).toBe("a");
    expect(detailsQuestionsArmOfSubmission(SURVEY_2_RUN, "b")).toBe("b");
  });

  it("keeps it beside the country the network gave, stored as the answer 15001", () => {
    expect(detailsQuestionsArmOfSubmission([...SURVEY_2_RUN, "15001"], "b")).toBe("b");
  });

  it("gives none to a run that names none: today's details page", () => {
    expect(detailsQuestionsArmOfSubmission(SURVEY_2_RUN, null)).toBeNull();
    expect(detailsQuestionsArmOfSubmission(SURVEY_2_RUN, undefined)).toBeNull();
  });

  it("gives none to a classic run, or for anything but a or b", () => {
    expect(detailsQuestionsArmOfSubmission(["10003", "00000", "00001"], "a")).toBeNull();
    expect(detailsQuestionsArmOfSubmission(SURVEY_2_RUN, "c")).toBeNull();
    expect(detailsQuestionsArmOfSubmission(SURVEY_2_RUN, "test")).toBeNull();
  });
});
