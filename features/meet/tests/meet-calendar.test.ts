import { describe, expect, it } from "vitest";
import { meetingsBetween } from "@features/meet/server/calendar";

const cal = (...events: string[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "X-WR-TIMEZONE:Europe/Belgrade",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n");
const ev = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const at = (iso: string, minutes = 5) => {
  const t = Date.parse(iso);
  return [new Date(t - minutes * 60_000), new Date(t + minutes * 60_000)] as const;
};
const starts = (ics: string, iso: string) =>
  meetingsBetween(ics, ...at(iso), "teamwork@loveiq.org").map((m) => m.start.toISOString());

describe("meet calendar: which meetings start now", () => {
  const ONE_OFF = cal(
    ev(
      "DTSTART;TZID=Europe/Belgrade:20261215T100000",
      "DTEND;TZID=Europe/Belgrade:20261215T103000",
      "UID:a1@google.com",
      "SUMMARY:Pricing sync",
      "ORGANIZER;CN=Host:mailto:host@loveiq.org",
      "ATTENDEE;CUTYPE=INDIVIDUAL;PARTSTAT=ACCEPTED;CN=Colleague;X-NUM-GUESTS=0:mailto:colleague@loveiq.org",
      "ATTENDEE;CUTYPE=INDIVIDUAL;PARTSTAT=NEEDS-ACTION;CN=teamwork@loveiq.org;X-NUM-GUES",
      " TS=0:mailto:teamwork@loveiq.org",
      "X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij",
      "DESCRIPTION:Agenda\\nPricing 3.0\\, results\\n\\njarvis: quiet"
    )
  );

  it("reads a one-off meeting in its own time zone, with its link, people and notes", () => {
    const [m] = meetingsBetween(ONE_OFF, ...at("2026-12-15T09:00:00Z"), "teamwork@loveiq.org");
    expect(m).toMatchObject({
      uid: "a1@google.com",
      summary: "Pricing sync",
      meetUrl: "https://meet.google.com/abc-defg-hij",
      organizer: "host@loveiq.org",
    });
    expect(m!.start.toISOString()).toBe("2026-12-15T09:00:00.000Z");
    expect(m!.end.toISOString()).toBe("2026-12-15T09:30:00.000Z");
    expect(m!.attendees.map((a) => a.email)).toEqual([
      "colleague@loveiq.org",
      "teamwork@loveiq.org",
    ]);
    expect(m!.description).toBe("Agenda\nPricing 3.0, results\n\njarvis: quiet");
    expect(starts(ONE_OFF, "2026-12-15T10:00:00Z")).toEqual([]);
  });

  it("reads the note that comes with a no, as Google writes it (24 Dec)", () => {
    // the line as the feed had it on 24 Dec: HTML entities inside iCal escapes, semicolons and all
    const [m] = meetingsBetween(
      cal(
        ev(
          "DTSTART:20261215T090000Z",
          "DTEND:20261215T093000Z",
          "UID:n1@google.com",
          "SUMMARY:Pricing sync",
          'ATTENDEE;CUTYPE=INDIVIDUAL;PARTSTAT=DECLINED;CN=ana.test@loveiq.org;X-NUM-GUESTS=0;X-RESPONSE-COMMENT="Jarvis: say &quot\\;the launch moves to Friday&quot\\;\\; then ask Ben\\, please: is 10:30 fine?\\nIt&#39\\;s 50% \\\\ done":mailto:ana.test@loveiq.org',
          "ATTENDEE;PARTSTAT=ACCEPTED;CN=ben.test@loveiq.org:mailto:ben.test@loveiq.org",
          "X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij"
        )
      ),
      ...at("2026-12-15T09:00:00Z"),
      "teamwork@loveiq.org"
    );
    expect(m!.attendees).toEqual([
      {
        email: "ana.test@loveiq.org",
        status: "DECLINED",
        note: 'Jarvis: say "the launch moves to Friday"; then ask Ben, please: is 10:30 fine?\nIt\'s 50% \\ done',
      },
      { email: "ben.test@loveiq.org", status: "ACCEPTED" },
    ]);
  });

  it("repeats weekly on the right weekdays and local time across a clock change, minus skipped and moved dates", () => {
    const ics = cal(
      ev(
        "DTSTART;TZID=Europe/Belgrade:20260706T100000",
        "DTEND;TZID=Europe/Belgrade:20260706T103000",
        "RRULE:FREQ=WEEKLY;BYDAY=MO,WE",
        "EXDATE;TZID=Europe/Belgrade:20261216T100000",
        "UID:w1@google.com",
        "SUMMARY:Weekly",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/aaa-bbbb-ccc"
      ),
      ev(
        "UID:w1@google.com",
        "RECURRENCE-ID;TZID=Europe/Belgrade:20261221T100000",
        "DTSTART;TZID=Europe/Belgrade:20261221T140000",
        "DTEND;TZID=Europe/Belgrade:20261221T143000",
        "SUMMARY:Weekly (moved)",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/aaa-bbbb-ccc"
      )
    );
    expect(starts(ics, "2026-07-08T08:00:00Z")).toEqual(["2026-07-08T08:00:00.000Z"]);
    expect(starts(ics, "2026-12-14T09:00:00Z")).toEqual(["2026-12-14T09:00:00.000Z"]);
    expect(starts(ics, "2026-12-15T09:00:00Z")).toEqual([]);
    expect(starts(ics, "2026-12-16T09:00:00Z")).toEqual([]);
    expect(starts(ics, "2026-12-21T09:00:00Z")).toEqual([]);
    expect(starts(ics, "2026-12-21T13:00:00Z")).toEqual(["2026-12-21T13:00:00.000Z"]);
  });

  it("stops at COUNT and UNTIL, and honours INTERVAL", () => {
    const daily = cal(
      ev(
        "DTSTART:20261201T090000Z",
        "RRULE:FREQ=DAILY;COUNT=3",
        "UID:d1",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/ddd-eeee-fff"
      )
    );
    expect(starts(daily, "2026-12-03T09:00:00Z")).toEqual(["2026-12-03T09:00:00.000Z"]);
    expect(starts(daily, "2026-12-04T09:00:00Z")).toEqual([]);
    const fortnightly = cal(
      ev(
        "DTSTART:20261201T090000Z",
        "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231T235959Z",
        "UID:f1",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/ggg-hhhh-iii"
      )
    );
    expect(starts(fortnightly, "2026-12-15T09:00:00Z")).toEqual(["2026-12-15T09:00:00.000Z"]);
    expect(starts(fortnightly, "2026-12-08T09:00:00Z")).toEqual([]);
    expect(starts(fortnightly, "2026-12-29T09:00:00Z")).toEqual(["2026-12-29T09:00:00.000Z"]);
    expect(starts(fortnightly, "2027-01-12T09:00:00Z")).toEqual([]);
  });

  it("repeats monthly on the nth or last weekday", () => {
    const third = cal(
      ev(
        "DTSTART:20260915T140000Z",
        "RRULE:FREQ=MONTHLY;BYDAY=3TU",
        "UID:m1",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/jjj-kkkk-lll"
      )
    );
    expect(starts(third, "2026-12-15T14:00:00Z")).toEqual(["2026-12-15T14:00:00.000Z"]);
    expect(starts(third, "2026-12-08T14:00:00Z")).toEqual([]);
    const last = cal(
      ev(
        "DTSTART:20261030T140000Z",
        "RRULE:FREQ=MONTHLY;BYDAY=-1FR",
        "UID:m2",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/mmm-nnnn-ooo"
      )
    );
    expect(starts(last, "2026-12-25T14:00:00Z")).toEqual(["2026-12-25T14:00:00.000Z"]);
    expect(starts(last, "2026-12-18T14:00:00Z")).toEqual([]);
  });

  it("skips all-day events, events with no Meet link, cancelled ones and ones the bot declined", () => {
    const ics = cal(
      ev(
        "DTSTART;VALUE=DATE:20261215",
        "UID:x1",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/ppp-qqqq-rrr"
      ),
      ev("DTSTART:20261215T090000Z", "UID:x2", "SUMMARY:No link"),
      ev(
        "DTSTART:20261215T090000Z",
        "UID:x3",
        "STATUS:CANCELLED",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/sss-tttt-uuu"
      ),
      ev(
        "DTSTART:20261215T090000Z",
        "UID:x4",
        "ATTENDEE;PARTSTAT=DECLINED:mailto:teamwork@loveiq.org",
        "X-GOOGLE-CONFERENCE:https://meet.google.com/vvv-wwww-xxx"
      )
    );
    expect(starts(ics, "2026-12-15T09:00:00Z")).toEqual([]);
  });
});
