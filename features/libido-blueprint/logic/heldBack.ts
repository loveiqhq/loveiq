/**
 * "What held you back?" (Mark's board of 29 Dec 2026): the eight answers in the words of the last email
 * after the test and of the page they open, in the board's order. The codes are those of LoveIQ's own
 * "why didn't you unlock?" (features/unlock-feedback/logic/reasons.ts), so the two can be read together.
 */
import type { UnlockReason } from "@features/unlock-feedback/logic/reasons";

import { safeReportPath } from "./payment";

/** The page an answer in the email opens. */
const HELD_BACK_PAGE = "/why";
export const heldBackPath = (token: string) => `/libido-blueprint/report/${token}${HELD_BACK_PAGE}`;
export const isHeldBackPath = (path: string) =>
  path.endsWith(HELD_BACK_PAGE) && safeReportPath(path.slice(0, -HELD_BACK_PAGE.length)) !== null;

/**
 * The answer tapped in the email, on its way to us. Its link names it (`?r=`), and Google Analytics and
 * Clarity read a page's address as they start, so proxy.ts moves it into this cookie, which that page
 * alone gets. It goes when the answer is kept (POST /api/libido-blueprint/request), so a reload can't
 * send it over a later one, or after an hour.
 */
export const HELD_BACK_COOKIE = "lb_answer";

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
