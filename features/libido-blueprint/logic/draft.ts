/**
 * Pause's draft (Survey Spec v1.5, Flow "Screen behaviour": "Pause (draft saved)"). The survey asks
 * for the email only at the end, so no link can be sent: the draft stays on the person's device,
 * and the survey offers to continue it or start over. It holds the answers, the screen to come back
 * to and when consent was given, nothing else (the answers are special-category data). On a shared
 * device the next person may press Continue, so it asks for consent again and the State of Desire
 * tick isn't kept: they gave neither. Pure, and safe for the browser.
 */
import type { Answers } from "./items";

/** Where the draft is kept (localStorage). */
export const DRAFT_KEY = "libido-blueprint-draft";

/** Consent older than this is from another visit: the submit refuses it, and a draft goes with it. */
export const CONSENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface Draft {
  answers: Answers;
  /** The screen to come back to: its question id, `part:<part>` or `details`. */
  at: string;
  /** When "I agree" was last pressed (L14): the draft's 7 days run from it. */
  consentAt: string;
}

/** The draft as kept, or null: none, unreadable, or 7 days old. */
export function openDraft(raw: string | null, now: number): Draft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<Draft> | null;
    if (!d?.answers || typeof d.answers !== "object" || Array.isArray(d.answers)) return null;
    if (typeof d.at !== "string" || typeof d.consentAt !== "string") return null;
    // NaN (an unreadable time) fails this too.
    if (!(now - Date.parse(d.consentAt) < CONSENT_MAX_AGE_MS)) return null;
    return { answers: d.answers, at: d.at, consentAt: d.consentAt };
  } catch {
    return null;
  }
}
