/**
 * Mira's view of the body confidence guide's seven practices: what her prompt gives when someone
 * asks how to do one (server/prompt.ts renderGuide), and what the check pages and AP › Mira name.
 *
 * Made from the guide's own copy (features/guides/content, Mark's board "MVP v2", 2 Dec 2026), so
 * Mira gives the steps the page shows. That copy is paid, so this module is for the server only:
 * no browser code may import it, directly or through another module
 * (__tests__/security/guide-content-graph.test.ts). What a browser may show of a practice (its
 * number, name, time, moment and stage) is features/guides/outline.ts.
 */
import { PRACTICES } from "@features/guides/content/body-confidence-lists";

export type GuidePractice = {
  /** Mira's number for it, and its anchor on the page: #practice-1 to #practice-7. */
  number: number;
  name: string;
  time: string;
  /** When it helps: the board's "Try this when", without its full stop. */
  bestFor: string;
  steps: string[];
  /** After the steps: what to expect, then Mira's touch rule where the practice involves touch. */
  after: string[];
  /** One plain sentence. */
  why: string;
};

/** Every practice Mira gives ends with this line (Sanjin's spec; the page doesn't draw it). */
export const SKIP_IT = "If this feels hard, skip it.";

/**
 * Mira's touch rule (Sanjin's spec; system-prompt.ts rails), which the guide's practices 6 and 7
 * carried before the board: Mira keeps it while the board's text has none of its own.
 */
const TOUCH_RULE: Partial<Record<number, string>> = {
  6: "If any touch hurts, stop and leave that area out.",
  7: "Nobody needs to continue beyond what feels comfortable. If any touch hurts, stop and leave that area out.",
};

/** The seven practices in order, as the page shows them and Mira gives them. */
export const GUIDE_PRACTICES: GuidePractice[] = PRACTICES.map((p, i) => {
  const number = i + 1;
  const touch = TOUCH_RULE[number];
  return {
    number,
    name: p.name,
    time: p.time,
    bestFor: p.when.replace(/\.$/, ""),
    steps: p.steps,
    after: touch ? [p.expect, touch] : [p.expect],
    why: p.why,
  };
});
