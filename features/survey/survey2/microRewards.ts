import type { SurveySheetId } from "@features/survey/surveySheets";

/**
 * Mark's six micro-rewards in Survey 2.0 (card "Six micro-rewards in survey", 17 Dec 2026): after
 * someone answers one of six questions, the same screen shows how others answered it. Boards:
 * Claude Design NGyoLVAex5vSW4voVs7Tcc, "Survey - Proposal 16.12.2026", project/P3-*.dc.html
 * (P3-plan: where they go and why). Only the micro-rewards half of new runs sees them
 * (shared/experiments/microRewardsArm.ts), each once per run.
 *
 * Two kinds, as his boards name them:
 * - Echo A, "card": on a scale question, one sentence in a card under the scale, picked by the
 *   answer (his footnote: 5 to 7 counts as yes, 4 as the middle, 1 to 3 as no).
 * - Echo B, "bars": on a question with one answer, each option fills with its share, under
 *   "How 2,960 people answered this". Shares are keyed by the option AS STORED: Survey 2.0's
 *   optionLabels (copy.ts) change only the words shown beside the bar.
 *
 * THE NUMBERS ARE FIXED, NOT LIVE. Finished surveys from the start to 16 Dec 2026 (Berlin days),
 * each person once (their latest finish), the team's own left out; recounted 19 Dec with Jarvis's
 * rpc/get_answer_crosstab, whose exact counts round to every number on the boards:
 *   11003  412 / 653 / 1,892 of 2,957 (1–3 / 4 / 5–7)     01002  1,271 / 494 / 1,195 of 2,960
 *   09013  1,182 / 442 / 1,336 of 2,960
 *   11001  276 / 1,118 / 1,126 / 240 / 200 of 2,960 (options in the survey's order)
 *   02004  362 / 1,101 / 179 / 1,318 of 2,960     03010  346 / 522 / 917 / 567 / 608 of 2,960
 * 03010's shares add up to 101 by rounding. Jarvis's user_totals counts 2,953 finishers over the
 * same days, by its own rule for who is one person. The board asks to check 02004 again, since
 * Survey 2.0 rewords it: on 2.0 alone it is 10 / 37 / 4 / 49% (130 finishers to 18 Dec), within
 * chance of the pooled shares, so his stand.
 */

/** A scale answer as the boards read it: 5 to 7 yes, 4 the middle, 1 to 3 no. */
export type EchoBand = "yes" | "middle" | "no";

/** Echo A's sentence: the words before the bold number, the share (%), the words after it. */
export interface EchoLine {
  readonly before: string;
  readonly share: number;
  readonly after: string;
}

/**
 * The echoes' ids where AP reads the sheets (features/admin/server/ap/sheet-days.ts), numbered as
 * on Mark's plan board. Sent with every event: never renumber one.
 */
export const MICRO_REWARD_AP_IDS = [
  "microReward1",
  "microReward2",
  "microReward3",
  "microReward4",
  "microReward5",
  "microReward6",
] as const;
export type MicroRewardApId = (typeof MICRO_REWARD_AP_IDS)[number];

/**
 * The sheet the micro-rewards half never sees: echo 3 (02004) shows the same question's shares
 * (Mark's plan board). The engine leaves it out of that half, and AP out of its funnels.
 */
export const MICRO_REWARDS_REPLACE: SurveySheetId = "science";

/**
 * How the statistics went, as the sheets' close event says it (`via`): Next again (keep_going),
 * their seconds running out (timer, MICRO_REWARD_HOLD_MS), Previous, or the phone's Back.
 */
export type EchoCloseVia = "keep_going" | "timer" | "previous" | "back";

interface Echo {
  readonly qId: string;
  readonly apId: MicroRewardApId;
}
export interface CardEcho extends Echo {
  readonly kind: "card";
  readonly lines: Readonly<Record<EchoBand, EchoLine>>;
}
export interface BarsEcho extends Echo {
  readonly kind: "bars";
  readonly shares: Readonly<Record<string, number>>;
}
export type MicroReward = CardEcho | BarsEcho;

/** How many people the shares come from, and their last day. */
export const MICRO_REWARDS_BASE = 2960;
export const MICRO_REWARDS_THROUGH = "2026-12-16";

/** Echo B's line under the bars; the number is set in the gradient, as on the boards. */
export const BARS_HEADING = {
  before: "How ",
  people: `${MICRO_REWARDS_BASE.toLocaleString("en-US")} people`,
  after: " answered this",
} as const;

const line = (before: string, share: number, after: string): EchoLine => ({ before, share, after });

/**
 * The six, in the order the survey asks them. An array, not an object keyed by question id: such
 * an object lists "11001" and "11003" ahead of "02004", since keys that read as whole numbers
 * come first.
 */
export const MICRO_REWARDS: readonly MicroReward[] = [
  {
    qId: "11003",
    apId: "microReward1",
    kind: "card",
    lines: {
      yes: line("", 64, " put their partner’s pleasure first too."),
      middle: line("", 22, " sit right in the middle, like you."),
      no: line("Only ", 14, " see it like you. You’re in rarer company."),
    },
  },
  {
    qId: "11001",
    apId: "microReward2",
    kind: "bars",
    shares: {
      "Being the one in charge — leading, directing, setting the pace": 9,
      "Letting the other person take charge — following, surrendering, being led": 38,
      "Switching — sometimes leading, sometimes letting go": 38,
      "Equal — we meet in the middle, no one's in charge": 8,
      "Not sure / depends on the situation": 7,
    },
  },
  {
    qId: "02004",
    apId: "microReward3",
    kind: "bars",
    shares: {
      "I'm the one who starts things — I make the first move": 12,
      "The other person starts things — I respond to them": 37,
      "It works best when we plan it ahead and both know it's coming": 6,
      "It happens naturally, with no one having to start": 45,
    },
  },
  {
    qId: "01002",
    apId: "microReward4",
    kind: "card",
    lines: {
      yes: line("", 40, " feel satisfied right now too."),
      middle: line("", 17, " feel somewhere in between, like you."),
      no: line("You’re not alone. ", 43, " feel the same right now."),
    },
  },
  {
    qId: "03010",
    apId: "microReward5",
    kind: "bars",
    shares: {
      "Very safe, calm, and predictable": 12,
      "Mostly safe, with a little novelty": 18,
      "A balance of familiar and new": 31,
      "Adventurous, as long as the limits are clear": 19,
      "Intense or taboo energy — within limits we've both agreed to.": 21,
    },
  },
  {
    qId: "09013",
    apId: "microReward6",
    kind: "card",
    lines: {
      yes: line("You’re not alone. ", 45, " do this too."),
      middle: line("", 15, " sit right in the middle, like you."),
      no: line("", 40, " say this isn’t them either."),
    },
  },
];

/** The micro-reward on a question, if it has one. */
export function microRewardFor(qId: string): MicroReward | undefined {
  return MICRO_REWARDS.find((r) => r.qId === qId);
}

/** Which of Echo A's sentences a scale answer (1 to 7) gets. */
export function echoBand(value: number): EchoBand {
  return value >= 5 ? "yes" : value === 4 ? "middle" : "no";
}

/**
 * How long the statistics show before the survey moves on by itself: 6 seconds for a card's
 * sentence, 8 for bars, which have the most to read. The boards' 4 seconds were too short (sync,
 * 21 Dec 2026: Marcus, above all on the bars); Mark then asked for "6 or 8 seconds".
 */
export const MICRO_REWARD_HOLD_MS: Readonly<Record<MicroReward["kind"], number>> = {
  card: 6000,
  bars: 8000,
};
/** Auto-advance's wait on an echo question whose echo is still to come (P3-plan: about 1 s). */
export const MICRO_REWARD_AUTO_ADVANCE_MS = 1000;

/**
 * Remembers which echoes this run has shown, so each shows once per run: not again after a
 * reload, a pause or Previous. Keyed by the run's start time, as the sheets' are
 * (surveySheets.ts), so the next run (a retake, Start Over) sees them again.
 */
export const MICRO_REWARDS_STORAGE_KEY = "loveiq-survey-echoes";

export function echoesShownFor(startedAt: string): Set<string> {
  try {
    const raw = localStorage.getItem(MICRO_REWARDS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as { run?: unknown; shown?: unknown };
    if (parsed.run !== startedAt || !Array.isArray(parsed.shown)) return new Set();
    return new Set(parsed.shown.filter((id): id is string => typeof id === "string"));
  } catch {
    // Storage blocked or unreadable: SurveyEngine still remembers them for this page.
    return new Set();
  }
}

export function rememberEchoShown(startedAt: string, qId: string): void {
  try {
    const shown = echoesShownFor(startedAt);
    shown.add(qId);
    localStorage.setItem(
      MICRO_REWARDS_STORAGE_KEY,
      JSON.stringify({ run: startedAt, shown: [...shown] })
    );
  } catch {
    // Storage blocked: SurveyEngine still remembers it for this page.
  }
}

/** Every echo shows again in this run: the staging jump menu's replay, as the sheets do. */
export function forgetEchoesShown(): void {
  try {
    localStorage.removeItem(MICRO_REWARDS_STORAGE_KEY);
  } catch {
    // Storage blocked: SurveyEngine forgets them for this page.
  }
}
