/**
 * Which Google Meet meetings start in a time window, read from a Google Calendar iCal feed
 * (teamwork@'s secret address). Google sends a repeating meeting as one event with a rule
 * (RRULE), skipped dates (EXDATE) and moved ones (separate events with RECURRENCE-ID), so the
 * rule is expanded here, in the meeting's own time zone: a 10:00 meeting stays at 10:00 across
 * clock changes. Covers what Google Calendar writes: DAILY, WEEKLY (BYDAY), MONTHLY (BYDAY
 * nth or last, or BYMONTHDAY) and YEARLY, with INTERVAL, COUNT and UNTIL.
 */
export type Attendee = {
  email: string;
  status: string;
  name?: string;
  /** What they wrote with their yes or no. */
  note?: string;
};
export type Meeting = {
  uid: string;
  start: Date;
  end: Date;
  summary: string;
  description: string;
  meetUrl: string;
  organizer: string | null;
  attendees: Attendee[];
};

type Prop = { name: string; params: Record<string, string>; value: string };
type Local = { y: number; m: number; d: number; h: number; mi: number; s: number };
type Time = { local: Local; tz: string | null; allDay: boolean };

const MEET = /https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/;
const DAY = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** Enough periods for a daily meeting that started years ago. */
const MAX_PERIODS = 20_000;

function parseProp(line: string): Prop | null {
  let quoted = false;
  let i = 0;
  for (; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) break;
  }
  if (i >= line.length) return null;
  // a quoted value may hold semicolons: a guest's note does (24 Dec)
  const [name = "", ...rest] = line.slice(0, i).match(/(?:[^;"]|"[^"]*"?)+/g) ?? [];
  const params: Record<string, string> = {};
  for (const p of rest) {
    const j = p.indexOf("=");
    if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

const unescapeText = (s: string) =>
  s.replace(/\\([\\,;nN])/g, (_m, c: string) => (c === "n" || c === "N" ? "\n" : c));
/** A guest's note comes HTML-escaped inside the iCal escapes (seen in the feed, 24 Dec). */
const ENTITY: Record<string, string> = { quot: '"', "#39": "'", lt: "<", gt: ">", amp: "&" };
const unescapeNote = (s: string) =>
  unescapeText(s).replace(/&(quot|#39|lt|gt|amp);/g, (_m, e: string) => ENTITY[e]!);
const email = (v: string) =>
  v
    .replace(/^mailto:/i, "")
    .trim()
    .toLowerCase();

/** How far a zone's wall clock is ahead of UTC at an instant. */
function offsetMs(utc: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(utc));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return (
    Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) -
    utc
  );
}

/** A wall-clock time in a zone (UTC when none) as an instant; two passes settle clock changes. */
function instant(l: Local, tz: string | null): number {
  const wall = Date.UTC(l.y, l.m - 1, l.d, l.h, l.mi, l.s);
  if (!tz) return wall;
  const first = wall - offsetMs(wall, tz);
  return wall - offsetMs(first, tz);
}

function readTime(p: Prop, value: string, defaultTz: string | null): Time | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const local = {
    y: +m[1]!,
    m: +m[2]!,
    d: +m[3]!,
    h: +(m[4] ?? 0),
    mi: +(m[5] ?? 0),
    s: +(m[6] ?? 0),
  };
  return { local, tz: m[7] ? null : (p.params.TZID ?? defaultTz), allDay: m[4] === undefined };
}

const dayNumber = (l: { y: number; m: number; d: number }) => Date.UTC(l.y, l.m - 1, l.d) / DAY;
const weekday = (day: number) => (day + 4) % 7; // 1 Jan 1970 was a Thursday
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The days (as day numbers) a rule's nth period covers. */
function periodDays(rule: Record<string, string>, start: Local, k: number): number[] {
  const interval = Number(rule.INTERVAL ?? 1) || 1;
  const first = dayNumber(start);
  const byday = (rule.BYDAY ?? "")
    .split(",")
    .filter(Boolean)
    .map((x) => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x))
    .filter((x): x is RegExpExecArray => !!x)
    .map((x) => ({ n: x[1] ? Number(x[1]) : 0, wd: WEEKDAYS.indexOf(x[2]!) }));
  switch (rule.FREQ) {
    case "DAILY":
      return [first + k * interval];
    case "WEEKLY": {
      const monday = first - ((weekday(first) + 6) % 7) + 7 * interval * k;
      const wds = byday.length ? byday.map((b) => b.wd) : [weekday(first)];
      return wds.map((wd) => monday + ((wd + 6) % 7)).sort((a, b) => a - b);
    }
    case "MONTHLY": {
      const index = start.y * 12 + start.m - 1 + k * interval;
      const y = Math.floor(index / 12);
      const m = (index % 12) + 1;
      const last = daysInMonth(y, m);
      const day1 = dayNumber({ y, m, d: 1 });
      const days: number[] = [];
      const bymonthday = (rule.BYMONTHDAY ?? "").split(",").filter(Boolean).map(Number);
      if (bymonthday.length) {
        for (const d of bymonthday)
          if (Math.abs(d) <= last) days.push(day1 + (d > 0 ? d : last + d + 1) - 1);
      } else if (byday.length) {
        for (const { n, wd } of byday) {
          const all = [...Array(last).keys()].map((i) => day1 + i).filter((d) => weekday(d) === wd);
          const pick = n > 0 ? all[n - 1] : n < 0 ? all[all.length + n] : undefined;
          if (n === 0) days.push(...all);
          else if (pick !== undefined) days.push(pick);
        }
      } else if (start.d <= last) days.push(day1 + start.d - 1);
      return days.sort((a, b) => a - b);
    }
    case "YEARLY": {
      const y = start.y + k * interval;
      return start.d <= daysInMonth(y, start.m) ? [dayNumber({ y, m: start.m, d: start.d })] : [];
    }
    default:
      return k === 0 ? [first] : [];
  }
}

/** Start instants of a repeating event, in order, up to `to`. */
function* expand(rrule: string, start: Time, to: number): Generator<number> {
  const rule = Object.fromEntries(rrule.split(";").map((kv) => kv.split("=") as [string, string]));
  const until = rule.UNTIL
    ? readTime({ name: "UNTIL", params: {}, value: "" }, rule.UNTIL, null)
    : null;
  const untilMs = until
    ? instant(until.allDay ? { ...until.local, h: 23, mi: 59, s: 59 } : until.local, null)
    : Infinity;
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const first = dayNumber(start.local);
  let n = 0;
  for (let k = 0; k < MAX_PERIODS; k++) {
    for (const day of periodDays(rule, start.local, k)) {
      if (day < first) continue;
      const date = new Date(day * DAY);
      const t = instant(
        {
          ...start.local,
          y: date.getUTCFullYear(),
          m: date.getUTCMonth() + 1,
          d: date.getUTCDate(),
        },
        start.tz
      );
      if (t > untilMs || t > to || n >= count) return;
      n++;
      yield t;
    }
  }
}

/** Meetings with a Meet link that start in [from, to), soonest first; `self` = the bot's address. */
export function meetingsBetween(ics: string, from: Date, to: Date, self?: string): Meeting[] {
  const lines = ics
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");
  const defaultTz = /^X-WR-TIMEZONE:(.+)$/m.exec(lines.join("\n"))?.[1]?.trim() ?? null;
  const events: Prop[][] = [];
  let current: Prop[] | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") current = [];
    else if (line === "END:VEVENT") {
      if (current) events.push(current);
      current = null;
    } else if (current) {
      const p = parseProp(line);
      if (p) current.push(p);
    }
  }
  const get = (e: Prop[], name: string) => e.find((p) => p.name === name);
  const times = (e: Prop[], name: string) =>
    e
      .filter((p) => p.name === name)
      .flatMap((p) => p.value.split(",").map((v) => readTime(p, v, defaultTz)))
      .filter((t): t is Time => !!t)
      .map((t) => instant(t.local, t.tz));

  const moved = new Map<string, Set<number>>();
  for (const e of events) {
    const uid = get(e, "UID")?.value ?? "";
    for (const t of times(e, "RECURRENCE-ID")) moved.set(uid, (moved.get(uid) ?? new Set()).add(t));
  }

  const out: Meeting[] = [];
  for (const e of events) {
    const startProp = get(e, "DTSTART");
    const start = startProp && readTime(startProp, startProp.value, defaultTz);
    if (!start || start.allDay || get(e, "STATUS")?.value === "CANCELLED") continue;
    const meetUrl = MEET.exec(e.map((p) => p.value).join("\n"))?.[0];
    if (!meetUrl) continue;
    const attendees = e
      .filter((p) => p.name === "ATTENDEE")
      .map((p) => ({
        email: email(p.value),
        status: p.params.PARTSTAT ?? "NEEDS-ACTION",
        ...(p.params.CN && !p.params.CN.includes("@") ? { name: p.params.CN } : {}),
        ...(p.params["X-RESPONSE-COMMENT"]
          ? { note: unescapeNote(p.params["X-RESPONSE-COMMENT"]) }
          : {}),
      }));
    if (self && attendees.some((a) => a.email === self.toLowerCase() && a.status === "DECLINED"))
      continue;

    const uid = get(e, "UID")?.value ?? "";
    const startMs = instant(start.local, start.tz);
    const endProp = get(e, "DTEND");
    const end = endProp && readTime(endProp, endProp.value, defaultTz);
    const length = end ? instant(end.local, end.tz) - startMs : 60 * 60_000;
    const rrule = get(e, "RRULE")?.value;
    const isOverride = !!get(e, "RECURRENCE-ID");
    const skip = new Set([...times(e, "EXDATE"), ...(isOverride ? [] : (moved.get(uid) ?? []))]);
    const starts = rrule && !isOverride ? expand(rrule, start, to.getTime()) : [startMs];
    for (const t of starts) {
      if (t < from.getTime() || t >= to.getTime() || skip.has(t)) continue;
      out.push({
        uid,
        start: new Date(t),
        end: new Date(t + length),
        summary: unescapeText(get(e, "SUMMARY")?.value ?? ""),
        description: unescapeText(get(e, "DESCRIPTION")?.value ?? ""),
        meetUrl,
        organizer: get(e, "ORGANIZER") ? email(get(e, "ORGANIZER")!.value) : null,
        attendees,
      });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}
