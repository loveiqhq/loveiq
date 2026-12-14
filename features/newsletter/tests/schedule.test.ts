import { describe, expect, it } from "vitest";
import {
  MIN_GAP_DAYS,
  SLOT_WINDOW_MS,
  WELCOME_WINDOW_MS,
  localTime,
  nextSend,
  zonedMs,
  type SeriesState,
} from "../logic/schedule";

const at = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;

function state(over: Partial<SeriesState>): SeriesState {
  return {
    enrolledAt: at("2026-12-04T13:00:00Z"),
    step: 0,
    lastSentAt: null,
    sendHour: 10,
    timeZone: "Europe/Berlin",
    pausedUntil: null,
    ...over,
  };
}

describe("zonedMs / localTime", () => {
  it("turns a local time into its instant and back, either side of a clock change", () => {
    // New York left daylight saving on 1 Nov 2026: 10:00 is 14:00Z before, 15:00Z after.
    expect(new Date(zonedMs(2026, 10, 27, 10, "America/New_York")).toISOString()).toBe(
      "2026-10-27T14:00:00.000Z"
    );
    expect(new Date(zonedMs(2026, 11, 3, 10, "America/New_York")).toISOString()).toBe(
      "2026-11-03T15:00:00.000Z"
    );
    expect(new Date(zonedMs(2026, 12, 8, 20, "Asia/Kolkata")).toISOString()).toBe(
      "2026-12-08T14:30:00.000Z"
    );
    expect(localTime(at("2026-12-08T09:00:00Z"), "Europe/Berlin")).toMatchObject({
      year: 2026,
      month: 12,
      day: 8,
      hour: 10,
      weekday: 2,
    });
  });
});

describe("nextSend", () => {
  it("sends the welcome at once, and gives it up after three days", () => {
    expect(nextSend(state({}), at("2026-12-04T13:05:00Z"))).toEqual({
      step: 1,
      at: at("2026-12-04T13:00:00Z"),
    });
    const late = at("2026-12-04T13:00:00Z") + WELCOME_WINDOW_MS + 1;
    expect(nextSend(state({}), late)).toEqual({ step: 1, expired: true });
  });

  it("sends email 2 on the first Tuesday at least two days after the welcome, at the reader's hour", () => {
    // Welcome Friday 4 Dec: Tuesday 8 Dec, 10:00 Berlin.
    const s = state({ step: 1, lastSentAt: at("2026-12-04T13:05:00Z") });
    expect(nextSend(s, at("2026-12-05T00:00:00Z"))).toEqual({
      step: 2,
      at: at("2026-12-08T09:00:00Z"),
    });
    // Welcome on a Monday: not the next day, the Tuesday after.
    const monday = state({ step: 1, lastSentAt: at("2026-12-07T08:00:00Z") });
    expect(nextSend(monday, at("2026-12-07T09:00:00Z"))).toEqual({
      step: 2,
      at: at("2026-12-15T09:00:00Z"),
    });
    // Sunday is two days before Tuesday: that Tuesday.
    const sunday = state({ step: 1, lastSentAt: at("2026-12-06T12:00:00Z") });
    expect(nextSend(sunday, at("2026-12-06T13:00:00Z"))).toEqual({
      step: 2,
      at: at("2026-12-08T09:00:00Z"),
    });
    expect(MIN_GAP_DAYS).toBe(2);
  });

  it("puts the evening arm at 20:00 in the reader's own zone", () => {
    const s = state({
      step: 2,
      lastSentAt: at("2026-12-08T01:00:00Z"),
      sendHour: 20,
      timeZone: "America/New_York",
    });
    // Sent Monday 7 Dec 20:00 New York; next is Tuesday 15 Dec 20:00 EST = 16 Dec 01:00Z.
    expect(nextSend(s, at("2026-12-08T02:00:00Z"))).toEqual({
      step: 3,
      at: at("2026-12-16T01:00:00Z"),
    });
  });

  // Mark, 8 Dec 2026: email 4 goes once, apart from the series (server/one-off.ts).
  it("goes from email 3 straight to email 5, the next Tuesday", () => {
    const s = state({ step: 3, lastSentAt: at("2026-12-15T09:00:30Z") });
    expect(nextSend(s, at("2026-12-15T10:00:00Z"))).toEqual({
      step: 5,
      at: at("2026-12-22T09:00:00Z"),
    });
    // A reader who got email 4 in the series before then goes on to email 5 too.
    const got4 = state({ step: 4, lastSentAt: at("2026-12-15T09:00:30Z") });
    expect(nextSend(got4, at("2026-12-15T10:00:00Z"))).toEqual({
      step: 5,
      at: at("2026-12-22T09:00:00Z"),
    });
  });

  it("sends every following Tuesday, and stops after the sixth", () => {
    const s = state({ step: 5, lastSentAt: at("2026-12-15T09:00:30Z") });
    expect(nextSend(s, at("2026-12-15T10:00:00Z"))).toEqual({
      step: 6,
      at: at("2026-12-22T09:00:00Z"),
    });
    expect(
      nextSend(
        state({ step: 6, lastSentAt: at("2026-12-29T09:00:00Z") }),
        at("2027-02-01T00:00:00Z")
      )
    ).toBeNull();
  });

  it("still catches a slot an outage missed for a few hours, else waits for next Tuesday", () => {
    const s = state({ step: 1, lastSentAt: at("2026-12-04T13:05:00Z") });
    const slot = at("2026-12-08T09:00:00Z");
    expect(nextSend(s, slot + SLOT_WINDOW_MS - 1)).toEqual({ step: 2, at: slot });
    expect(nextSend(s, slot + SLOT_WINDOW_MS)).toEqual({ step: 2, at: at("2026-12-15T09:00:00Z") });
  });

  it("waits out a pause, then picks up on the first slot after it", () => {
    // Paused until Tuesday 5 Jan 12:00 Berlin: that morning's slot is before it, so 12 Jan.
    const s = state({
      step: 2,
      lastSentAt: at("2026-12-08T09:00:00Z"),
      pausedUntil: at("2027-01-05T11:00:00Z"),
    });
    expect(nextSend(s, at("2026-12-15T09:00:00Z"))).toEqual({
      step: 3,
      at: at("2027-01-12T09:00:00Z"),
    });
    // Paused before the welcome went: it waits for the pause, then the three days run.
    const w = state({ pausedUntil: at("2026-12-10T00:00:00Z") });
    expect(nextSend(w, at("2026-12-09T00:00:00Z"))).toEqual({
      step: 1,
      at: at("2026-12-10T00:00:00Z"),
    });
    expect(nextSend(w, at("2026-12-10T00:00:00Z") + WELCOME_WINDOW_MS + 1)).toEqual({
      step: 1,
      expired: true,
    });
  });

  it("works in zones a half hour off and south of the equator", () => {
    const s = state({
      step: 1,
      lastSentAt: at("2026-12-04T02:00:00Z"),
      timeZone: "Australia/Adelaide",
    });
    // Adelaide is UTC+10:30 in December: Tuesday 8 Dec 10:00 = 7 Dec 23:30Z.
    expect(nextSend(s, at("2026-12-04T03:00:00Z"))).toEqual({
      step: 2,
      at: at("2026-12-07T23:30:00Z"),
    });
  });

  it("keeps the hour fixed across a clock change", () => {
    const s = state({
      step: 2,
      lastSentAt: at("2026-10-27T14:00:00Z"),
      timeZone: "America/New_York",
    });
    expect(nextSend(s, at("2026-10-28T00:00:00Z"))).toEqual({
      step: 3,
      at: at("2026-11-03T15:00:00Z"),
    });
    expect(SLOT_WINDOW_MS).toBe(6 * HOUR);
  });
});
