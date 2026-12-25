import { describe, expect, it } from "vitest";

import { surveyQuestions } from "@/data/survey-data";
import { MISS_OUT_SHEET } from "@features/admin/server/ap/sheet-days";
import {
  BARS_HEADING,
  MICRO_REWARD_AP_IDS,
  MICRO_REWARDS,
  MICRO_REWARDS_BASE,
  MICRO_REWARDS_THROUGH,
  echoBand,
  microRewardFor,
  type EchoLine,
} from "@features/survey/survey2/microRewards";
import { SURVEY_SHEET_IDS } from "@features/survey/surveySheets";

const question = (qId: string) => {
  const q = surveyQuestions.find((x) => x.qId === qId);
  if (!q) throw new Error(`no question ${qId}`);
  return q;
};

/** The sentence as Mark's board sets it, the bold number between asterisks. */
const said = (line: EchoLine) => `${line.before}**${line.share}%**${line.after}`;

describe("Mark's six micro-rewards", () => {
  it("are his six questions, in the order the survey asks them", () => {
    expect(MICRO_REWARDS.map((r) => [r.qId, r.kind])).toEqual([
      ["11003", "card"],
      ["11001", "bars"],
      ["02004", "bars"],
      ["01002", "card"],
      ["03010", "bars"],
      ["09013", "card"],
    ]);
  });

  it("each have their own AP id, numbered as on his plan board", () => {
    expect(MICRO_REWARDS.map((r) => r.apId)).toEqual([...MICRO_REWARD_AP_IDS]);
    expect(MICRO_REWARD_AP_IDS).toEqual([
      "microReward1",
      "microReward2",
      "microReward3",
      "microReward4",
      "microReward5",
      "microReward6",
    ]);
    const taken: readonly string[] = [...SURVEY_SHEET_IDS, MISS_OUT_SHEET];
    expect(MICRO_REWARD_AP_IDS.filter((id) => taken.includes(id))).toEqual([]);
  });

  it("are found by question id, and no other question has one", () => {
    expect(microRewardFor("02004")?.apId).toBe("microReward3");
    expect(microRewardFor("10003")).toBeUndefined();
    expect(microRewardFor("00010")).toBeUndefined();
  });
});

describe("Echo A, the card under three scale questions", () => {
  it("says the board's words for each answer, the number in bold", () => {
    const lines = (qId: string) => {
      const r = microRewardFor(qId);
      if (r?.kind !== "card") throw new Error(`${qId} has no card`);
      return { yes: said(r.lines.yes), middle: said(r.lines.middle), no: said(r.lines.no) };
    };
    expect(lines("11003")).toEqual({
      yes: "**64%** put their partner’s pleasure first too.",
      middle: "**22%** sit right in the middle, like you.",
      no: "Only **14%** see it like you. You’re in rarer company.",
    });
    expect(lines("01002")).toEqual({
      yes: "**40%** feel satisfied right now too.",
      middle: "**17%** feel somewhere in between, like you.",
      no: "You’re not alone. **43%** feel the same right now.",
    });
    expect(lines("09013")).toEqual({
      yes: "You’re not alone. **45%** do this too.",
      middle: "**15%** sit right in the middle, like you.",
      no: "**40%** say this isn’t them either.",
    });
  });

  it("reads 5 to 7 as yes, 4 as the middle and 1 to 3 as no, as the board's footnote does", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(echoBand)).toEqual([
      "no",
      "no",
      "no",
      "middle",
      "yes",
      "yes",
      "yes",
    ]);
  });
});

describe("Echo B, the bars on three one-choice questions", () => {
  it("gives each option the board's share, in the order the survey lists them", () => {
    const sharesInOrder = (qId: string) => {
      const r = microRewardFor(qId);
      if (r?.kind !== "bars") throw new Error(`${qId} has no bars`);
      return question(qId).options.map((o) => r.shares[o]);
    };
    expect(sharesInOrder("11001")).toEqual([9, 38, 38, 8, 7]);
    expect(sharesInOrder("02004")).toEqual([12, 37, 6, 45]);
    expect(sharesInOrder("03010")).toEqual([12, 18, 31, 19, 21]);
  });

  it("keys every share by an option exactly as stored, and leaves none out", () => {
    for (const r of MICRO_REWARDS) {
      if (r.kind !== "bars") continue;
      expect(Object.keys(r.shares).sort(), r.qId).toEqual([...question(r.qId).options].sort());
    }
  });

  it("names how many people answered: each question's own count", () => {
    expect(MICRO_REWARDS_BASE).toBe(2960);
    expect(MICRO_REWARDS_THROUGH).toBe("2026-12-16");
    expect(`${BARS_HEADING.before}**${BARS_HEADING.people}**${BARS_HEADING.after}`).toBe(
      "How **2,960 people** answered this"
    );
  });
});

describe("Mark's rules for where an echo may go", () => {
  it("adds every echo's shares up to 100, give or take a point of rounding", () => {
    for (const r of MICRO_REWARDS) {
      const shares =
        r.kind === "card"
          ? [r.lines.yes.share, r.lines.middle.share, r.lines.no.share]
          : Object.values(r.shares);
      const total = shares.reduce((a, b) => a + b, 0);
      expect(Math.abs(total - 100), `${r.qId} adds up to ${total}`).toBeLessThanOrEqual(1);
    }
  });

  it("puts cards only on scales and bars only on questions with one answer", () => {
    for (const r of MICRO_REWARDS) {
      expect(question(r.qId).answerType, r.qId).toBe(r.kind === "card" ? "scale" : "single");
    }
  });

  it("stays off pain, pressure, health, low desire and money", () => {
    // 01006 ("Sex often hurts…") is the pain question without the word: hence "hurt".
    const banned =
      /\b(pain\w*|hurt\w*|pressur\w*|health\w*|desir\w*|money|pric\w*|pay\w*|cost\w*|spend\w*)\b/i;
    for (const r of MICRO_REWARDS) {
      const q = question(r.qId);
      const words = [q.question, ...q.options, ...Object.values(q.optionLabels ?? {})].join(" ");
      expect(words, r.qId).not.toMatch(banned);
    }
  });
});
