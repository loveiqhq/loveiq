/**
 * The Funding Radar as a calendar Ajna subscribes to in Google Calendar (Eman, 29 Nov 2026):
 * each funder deadline worth a reminder, and each of her own target dates. Pure: the route
 * (app/api/funding/calendar) serves what this returns.
 */
import { wantsReminders } from "./alerts";
import { label } from "./sheet";
import type { OpportunityRow } from "./types";

const DAY_MS = 86_400_000;

/** RFC 5545 text: backslash, semicolon, comma and newlines escaped. */
const text = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** RFC 5545 folds lines at 75 octets, continuing with a space. */
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + (parts.length ? 74 : 75), bytes.length);
    // Never cut a multi-byte character in two.
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
  }
  return parts.join("\r\n ");
}

const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const day = (iso: string) => iso.slice(0, 10).replace(/-/g, "");
const nextDay = (iso: string) =>
  day(new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + DAY_MS).toISOString());

/** A link as one calendar value: never a line break, which would start a property of its own. */
const uri = (u: string) => u.replace(/[\u0000-\u001f\u007f]/g, "");

function event(lines: string[]): string[] {
  return ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
}

export function fundingCalendar(
  rows: readonly OpportunityRow[],
  now: Date,
  name = "Funding deadlines"
): string {
  const out: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LoveIQ//Funding Radar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${name}`,
    "X-WR-TIMEZONE:Europe/Berlin",
  ];
  const dtstamp = stamp(now);
  for (const r of rows) {
    const link = r.apply_url || r.source_url;
    const about = [
      r.what_we_get ?? "",
      `Can we apply? ${label(r.eligibility)}`,
      r.fit_score != null ? `Fit ${r.fit_score}/10` : "",
      r.ajna_status ? `Your status: ${r.ajna_status}` : "",
      link ?? "",
    ]
      .filter(Boolean)
      .join("\n");
    // The funder's deadline: a half-hour ending at the deadline, with a reminder the day before.
    if (
      r.deadline_at &&
      Date.parse(r.deadline_at) > now.getTime() - 7 * DAY_MS &&
      wantsReminders(r, now)
    ) {
      const end = new Date(r.deadline_at);
      out.push(
        ...event([
          `UID:${r.id}-deadline@funding.loveiq.org`,
          `DTSTAMP:${dtstamp}`,
          `DTSTART:${stamp(new Date(end.getTime() - 30 * 60_000))}`,
          `DTEND:${stamp(end)}`,
          `SUMMARY:${text(`Deadline: ${r.name}`)}`,
          `DESCRIPTION:${text(about)}`,
          ...(link ? [`URL:${uri(link)}`] : []),
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          `DESCRIPTION:${text(`${r.name} closes tomorrow`)}`,
          "TRIGGER:-P1D",
          "END:VALARM",
        ])
      );
    }
    // Her own target date: a whole day.
    if (
      r.our_deadline &&
      r.active &&
      !["Submitted", "Won", "Rejected", "Ruled out"].includes(r.ajna_status ?? "")
    ) {
      out.push(
        ...event([
          `UID:${r.id}-target@funding.loveiq.org`,
          `DTSTAMP:${dtstamp}`,
          `DTSTART;VALUE=DATE:${day(r.our_deadline)}`,
          `DTEND;VALUE=DATE:${nextDay(r.our_deadline)}`,
          `SUMMARY:${text(`Your target: ${r.name}`)}`,
          `DESCRIPTION:${text(about)}`,
          ...(link ? [`URL:${uri(link)}`] : []),
        ])
      );
    }
  }
  out.push("END:VCALENDAR");
  return out.map(fold).join("\r\n") + "\r\n";
}
