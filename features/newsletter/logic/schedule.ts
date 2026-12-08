/**
 * When each of the newsletter's series emails goes out (Mark's "Send sequence and timing"
 * board, 4 Dec 2026): the welcome right after the reader is enrolled, then emails 2, 3, 5 and 6
 * on Tuesdays, one a week, at the reader's send hour (10:00 or 20:00, the timing test) in their
 * own time zone. Email 4 goes once, apart from the series (server/one-off.ts, Mark 8 Dec 2026).
 *
 * Each email waits for the one before it: the next is due on the first Tuesday at least
 * MIN_GAP_DAYS local days after the last went, so a welcome on a Monday is not followed the next
 * morning, and an email that waits (its switch off, a pause) keeps the series in order, as
 * every email's "P.S. Next Tuesday" promises. A pause ("Pause for 30 days") moves the next one
 * to the first slot after it: "then we pick up where we left off".
 */

import { nextStep } from "./catalog";

export const SEND_HOURS = [10, 20] as const;
export type SendHour = (typeof SEND_HOURS)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TUESDAY = 2;

/** A welcome goes out within this long of enrolment (or of a pause's end), never later. */
export const WELCOME_WINDOW_MS = 72 * HOUR;
/** A Tuesday slot an outage missed is still sent this long after it opens; later, next week. */
export const SLOT_WINDOW_MS = 6 * HOUR;
/** The fewest local days between two series emails. */
export const MIN_GAP_DAYS = 2;

export interface LocalTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Sunday … 6 = Saturday */
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Whether a zone name is one this runtime knows (a bad one would throw on every send). */
export function isTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

export function localTime(ms: number, timeZone: string): LocalTime {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0 } = parts;
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

/** How far ahead of UTC the zone's clocks are at an instant. */
function offsetMs(ms: number, timeZone: string): number {
  const t = localTime(ms, timeZone);
  const seconds = Math.floor(ms / 1000) % 60;
  return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, seconds) - (ms - (ms % 1000));
}

/** The instant a local wall-clock hour falls on (twice-checked, so a clock change between is right). */
export function zonedMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string
): number {
  const guess = Date.UTC(year, month - 1, day, hour);
  const first = guess - offsetMs(guess, timeZone);
  const second = guess - offsetMs(first, timeZone);
  return second;
}

/** A calendar date as a day count, so days can be added and weekdays read without a zone. */
function dayNumber(t: Pick<LocalTime, "year" | "month" | "day">): number {
  return Date.UTC(t.year, t.month - 1, t.day) / DAY;
}

function slotOn(dayNo: number, hour: number, timeZone: string): number {
  const d = new Date(dayNo * DAY);
  return zonedMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, timeZone);
}

export interface SeriesState {
  enrolledAt: number;
  /** The last series email sent or given up on (0 = none yet). */
  step: number;
  lastSentAt: number | null;
  sendHour: SendHour;
  timeZone: string;
  pausedUntil: number | null;
}

export type NextSend = { step: number; at: number } | { step: number; expired: true } | null;

/** The reader's next series email and when it is due; null once email 6 has gone. */
export function nextSend(s: SeriesState, now: number): NextSend {
  const step = nextStep(s.step);
  if (step === null) return null;
  const pause = s.pausedUntil ?? 0;

  if (step === 1) {
    const at = Math.max(s.enrolledAt, pause);
    return now > at + WELCOME_WINDOW_MS ? { step, expired: true } : { step, at };
  }

  const tz = s.timeZone;
  let dayNo = dayNumber(localTime(s.lastSentAt ?? s.enrolledAt, tz)) + MIN_GAP_DAYS;
  if (pause > 0) dayNo = Math.max(dayNo, dayNumber(localTime(pause, tz)));
  // The first Tuesday on or after that day.
  dayNo += (TUESDAY - new Date(dayNo * DAY).getUTCDay() + 7) % 7;
  let at = slotOn(dayNo, s.sendHour, tz);
  while (at < pause || at + SLOT_WINDOW_MS <= now) {
    dayNo += 7;
    at = slotOn(dayNo, s.sendHour, tz);
  }
  return { step, at };
}
