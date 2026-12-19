/**
 * Pause's draft (Survey Spec v1.5, Flow "Screen behaviour": "Pause (draft saved)"). The survey asks
 * for the email only at the end, so no link can be sent: the draft stays on the person's device,
 * and the survey offers to continue it or start over. It holds the answers, the screen to come back
 * to and when consent was given, nothing else (the answers are special-category data), plus the
 * State of Desire tick, so a pause doesn't lose that request. Pure, and safe for the browser.
 */
import type { Answers } from "./items";

/** Where the draft is kept (localStorage). */
export const DRAFT_KEY = "libido-blueprint-draft";

/** Consent older than this is from another visit: the submit refuses it. */
export const CONSENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** A draft goes this long before its consent is refused, so a run picked up late can still finish. */
const FINISH_MS = 60 * 60 * 1000;

export interface Draft {
  answers: Answers;
  /** The screen to come back to: its question id, `part:<part>` or `details`. */
  at: string;
  /** When "I agree" was pressed (L14). */
  consentAt: string;
  stateOfDesire?: true;
}

/** The draft as kept, or null: none, unreadable, or its consent too old for the submit to take. */
export function openDraft(raw: string | null, now: number): Draft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<Draft> | null;
    if (!d?.answers || typeof d.answers !== "object" || Array.isArray(d.answers)) return null;
    if (typeof d.at !== "string" || typeof d.consentAt !== "string") return null;
    // NaN (an unreadable time) fails this too.
    if (!(now - Date.parse(d.consentAt) < CONSENT_MAX_AGE_MS - FINISH_MS)) return null;
    return {
      answers: d.answers,
      at: d.at,
      consentAt: d.consentAt,
      ...(d.stateOfDesire === true && { stateOfDesire: true }),
    };
  } catch {
    return null;
  }
}
