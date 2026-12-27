import { describe, expect, it } from "vitest";
import { assignDetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";
import {
  assignMicroRewardsArm,
  isMicroRewardsArm,
  MICRO_REWARDS_EXPERIMENT,
  resolveMicroRewardsArm,
} from "@shared/experiments/microRewardsArm";

/**
 * Mark's six micro-rewards in Survey 2.0 (card "Six micro-rewards in survey", 17 Dec 2026): after
 * six questions, half the runs see how others answered them. Each fresh Survey 2.0 run draws its
 * half from its session id, independently of the test of the last questions, so the two tests
 * cross: four cells of about a quarter each, and each test still reads half against half.
 */
const session = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

describe("assignMicroRewardsArm", () => {
  it("gives a session the same half every time", () => {
    for (const id of [session(1), session(7), "6f1c2a44-8e21-4d0b-9a77-2b3c4d5e6f70"]) {
      expect(assignMicroRewardsArm(id)).toBe(assignMicroRewardsArm(id));
    }
  });

  it("gives no half without a session id, so the run gets no micro-rewards", () => {
    for (const empty of [null, undefined, "", "   "]) {
      expect(assignMicroRewardsArm(empty)).toBeNull();
    }
  });

  it("splits sessions about 50/50", () => {
    const n = 20_000;
    let on = 0;
    for (let i = 0; i < n; i += 1) if (assignMicroRewardsArm(session(i)) === "on") on += 1;
    expect(on / n).toBeGreaterThan(0.485);
    expect(on / n).toBeLessThan(0.515);
  });

  // Both tests run on the same runs at once: with its own salt each of the four cells holds about
  // a quarter, so neither test's halves lean on the other's.
  it("crosses the test of the last questions: four cells of a quarter each", () => {
    const n = 20_000;
    const cells = new Map<string, number>();
    for (let i = 0; i < n; i += 1) {
      const id = session(i);
      const key = `${assignDetailsQuestionsArm(id)}:${assignMicroRewardsArm(id)}`;
      cells.set(key, (cells.get(key) ?? 0) + 1);
    }
    expect([...cells.keys()].sort()).toEqual(["a:off", "a:on", "b:off", "b:on"]);
    for (const [key, count] of cells) {
      expect(count / n, key).toBeGreaterThan(0.235);
      expect(count / n, key).toBeLessThan(0.265);
    }
  });

  // Recorded when the test was built. AP places every run by its session's draw, and the SQL twin
  // micro_rewards_arm() (20261219120000) must keep giving the same halves, so the draw may never
  // change once the switch is on.
  it("keeps the draw it was built with", () => {
    expect(
      [
        session(1),
        session(2),
        session(3),
        session(4),
        "6f1c2a44-8e21-4d0b-9a77-2b3c4d5e6f70",
        "b0c5e3d2-1a4f-4e8b-9c7d-0e1f2a3b4c5d",
      ].map(assignMicroRewardsArm)
    ).toEqual(["on", "on", "off", "on", "on", "on"]);
  });

  it("knows its two halves", () => {
    expect(isMicroRewardsArm("on")).toBe(true);
    expect(isMicroRewardsArm("off")).toBe(true);
    for (const other of ["ON", "a", "", null, undefined, 1, "test", true]) {
      expect(isMicroRewardsArm(other)).toBe(false);
    }
  });
});

describe("resolveMicroRewardsArm: whether a run gets the micro-rewards", () => {
  const fresh = { currentIndex: 0, answers: {}, prefilled: [] };
  const begun = { currentIndex: 5, answers: { "1001": 3 }, prefilled: [] };
  const id = session(1);
  const drawn = assignMicroRewardsArm(id);
  const other = drawn === "on" ? "off" : "on";

  it("a fresh Survey 2.0 run draws its half while the test runs", () => {
    expect(resolveMicroRewardsArm(fresh, true, "test", id)).toBe(drawn);
  });

  it("none while the switch is off", () => {
    expect(resolveMicroRewardsArm(fresh, true, null, id)).toBeNull();
  });

  it("only Survey 2.0 has them: the classic survey keeps its own", () => {
    expect(resolveMicroRewardsArm(fresh, false, "test", id)).toBeNull();
    expect(resolveMicroRewardsArm(fresh, false, "on", id)).toBeNull();
    expect(resolveMicroRewardsArm({ ...begun, rewardsArm: "on" }, false, "test", id)).toBeNull();
  });

  it("a run begun before the switch-on gets none", () => {
    expect(resolveMicroRewardsArm(begun, true, "test", id)).toBeNull();
    expect(resolveMicroRewardsArm({ ...fresh, currentIndex: 1 }, true, "test", id)).toBeNull();
  });

  it("the landing card's answer alone leaves a run fresh", () => {
    const landing = { currentIndex: 0, answers: { "01002": 4 }, prefilled: ["01002"] };
    expect(resolveMicroRewardsArm(landing, true, "test", id)).toBe(drawn);
  });

  it("a run keeps the half it began with, also after the switch goes off", () => {
    expect(resolveMicroRewardsArm({ ...begun, rewardsArm: other }, true, "test", id)).toBe(other);
    expect(resolveMicroRewardsArm({ ...begun, rewardsArm: "on" }, true, null, id)).toBe("on");
  });

  it("a stored value that is no half counts as none", () => {
    for (const junk of ["yes", 1, "", null, true]) {
      expect(resolveMicroRewardsArm({ ...begun, rewardsArm: junk }, true, "test", id)).toBeNull();
      expect(resolveMicroRewardsArm({ ...fresh, rewardsArm: junk }, true, "test", id)).toBe(drawn);
    }
  });

  it("a preview shows the half it names, over what the device holds", () => {
    expect(resolveMicroRewardsArm(fresh, true, other, id)).toBe(other);
    expect(resolveMicroRewardsArm({ ...begun, rewardsArm: "off" }, true, "on", id)).toBe("on");
    expect(resolveMicroRewardsArm(begun, true, "off", id)).toBe("off");
  });

  it("a fresh run with no session id gets none", () => {
    expect(resolveMicroRewardsArm(fresh, true, "test", null)).toBeNull();
  });

  it("is named for its card", () => {
    expect(MICRO_REWARDS_EXPERIMENT).toBe("survey-2-micro-rewards");
  });
});
