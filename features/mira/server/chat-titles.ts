import { shortDate } from "@features/admin/server/ap/days";
import { dayLabel } from "../journal";
import { SESSION_OPENING } from "./calendar";
import { localDay } from "./goal-progress";
import { isCrisisMessage } from "./safety";

/**
 * A chat opened by a message that brought the support lines is named by its date, never by those
 * words: "Chat on 22 Nov", in the person's own time zone (round-2 audit CHAT-17, lead decision 5).
 */
export const neutralTitle = (at: Date, timeZone?: string | null) =>
  `Chat on ${shortDate(localDay(at, timeZone ?? "UTC"))}`;

/**
 * The title a chat is shown with (Home, the chat list, search). A weekly session's chat keeps the
 * app's opening line as its stored title, which is how weekly-sessions.ts sessionChat finds it
 * again, and is shown by its date, "Weekly session · Tue 24 Nov" (round-2 audit UX-14). A chat
 * still named after crisis words (from before titles were neutral, or carried in from an
 * anonymous chat at sign-up) is shown by its date too. Dates in the person's own time zone.
 */
/**
 * Mira's own name for a chat (29 Nov 2026, model.ts askTitle), cleaned: one line, no quotes or
 * closing full stop, 1 to 8 words, at most 60 characters. Null for anything else, and for a title
 * with crisis words, so a chat is never listed by them (lead decision 5).
 */
export function cleanTitle(raw: string): string | null {
  // Quotes only around it: an apostrophe inside ("don't") stays.
  const one = raw
    .split("\n")[0]!
    .replace(/[*_#`]/g, "")
    .replace(/^\s*title:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”'‘’«»]+/, "")
    .replace(/[.!?:;,"“”'‘’«»]+$/, "")
    .trim();
  const words = one.split(" ").filter(Boolean);
  if (!one || words.length > 8 || one.length > 60 || isCrisisMessage(one)) return null;
  // Title Case ("Gym Body Comparison Struggles"), which the model gives now and then, becomes the
  // list's sentence case; from three words, so a German pair of nouns keeps its capitals.
  const titled = words.length >= 3 && words.every((w) => /^\p{Lu}\p{Ll}/u.test(w));
  const cased = titled ? [words[0], ...words.slice(1).map((w) => w.toLowerCase())].join(" ") : one;
  return cased.charAt(0).toUpperCase() + cased.slice(1);
}

/**
 * Mira's suggestions for what the person might say next (29 Nov 2026, model.ts askFollowUps):
 * up to three, one line each, as the person would say them, 2 to 60 characters, never crisis
 * words, without numbering, bullets or quotes, each once.
 */
export function cleanFollowUps(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split("\n")) {
    const one = line
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
      .replace(/^["“”'‘’«»]+|["“”'‘’«»]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const key = one.toLowerCase();
    if (one.length < 2 || one.length > 60 || seen.has(key) || isCrisisMessage(one)) continue;
    seen.add(key);
    out.push(one);
    if (out.length === 3) break;
  }
  return out;
}

export function shownTitle(title: string, created: Date, timeZone?: string | null): string {
  const day = localDay(created, timeZone ?? "UTC");
  if (title === SESSION_OPENING) return `Weekly session · ${dayLabel(day)}`;
  return isCrisisMessage(title) ? `Chat on ${shortDate(day)}` : title;
}
