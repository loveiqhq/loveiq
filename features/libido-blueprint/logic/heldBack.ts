/**
 * "What held you back?" (Mark's board of 29 Dec 2026): the eight answers in the words of the last email
 * after the test and of the page they open, in the board's order. The codes are those of LoveIQ's own
 * "why didn't you unlock?" (features/unlock-feedback/logic/reasons.ts), so the two can be read together.
 */
import type { UnlockReason } from "@features/unlock-feedback/logic/reasons";

export const HELD_BACK: Record<UnlockReason, string> = {
  too_expensive: "It was more than I wanted to pay",
  free_enough: "My free chapters told me what I wanted to know",
  low_value: "The free chapters didn’t feel valuable enough",
  unclear_content: "I wasn’t sure what the full report includes",
  result_off: "My result didn’t quite feel like me",
  privacy: "Paying for something this personal felt uncomfortable",
  time_commitment: "The full report felt like too much of a time commitment",
  other: "Something else",
};
