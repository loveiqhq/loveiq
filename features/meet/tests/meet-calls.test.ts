import { describe, expect, it } from "vitest";
import {
  callSummary,
  meetBotKpis,
  meetCallRow,
  meetStatusRow,
  nextStatus,
  type MeetCall,
  type MeetStatus,
} from "@features/meet/server/calls";

const row = (o: Partial<MeetCall> = {}): MeetCall => ({
  started_at: "2026-12-16T09:00:00.000Z",
  meeting: "Weekly sync",
  questions: 4,
  answers: 3,
  median_first_sound_ms: 2800,
  remarks: 1,
  liked: 1,
  disliked: 0,
  errors: 0,
  version: "abc1234",
  ...o,
});

describe("meet status: what the bot is doing right now, for AP (17 Dec)", () => {
  const status = (state: string, detail?: string) =>
    (meetStatusRow({ state, meeting: "LoveIQ Sync", detail }) as { row: MeetStatus }).row;

  it("checks a report before it is kept", () => {
    expect(
      meetStatusRow({ state: "in_call", meeting: " LoveIQ Sync ", detail: "listening" })
    ).toEqual({
      row: { state: "in_call", meeting: "LoveIQ Sync", detail: "listening", version: null },
    });
    expect(meetStatusRow({ state: "dancing" })).toHaveProperty("error");
    expect(meetStatusRow({})).toHaveProperty("error");
  });

  it("keeps 'since' while the state holds, and alerts once, when it gets stuck", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    const holding = nextStatus(
      { state: "in_call", since: "2026-12-17T09:00:00.000Z" },
      status("in_call"),
      now
    );
    expect(holding.row.since).toBe("2026-12-17T09:00:00.000Z");
    expect(holding.row.updated_at).toBe("2026-12-17T10:00:00.000Z");
    expect(holding.alert).toBe(false);
    const stuck = nextStatus(
      { state: "joining", since: "2026-12-17T09:59:00.000Z" },
      status("stuck", "not let in"),
      now
    );
    expect(stuck.row).toMatchObject({
      id: 1,
      state: "stuck",
      detail: "not let in",
      since: "2026-12-17T10:00:00.000Z",
    });
    expect(stuck.alert).toBe(true);
    expect(
      nextStatus({ state: "stuck", since: stuck.row.since }, status("stuck", "not let in"), now)
        .alert
    ).toBe(false);
    expect(nextStatus(null, status("idle"), now).row.since).toBe("2026-12-17T10:00:00.000Z");
  });
});

describe("meet calls: the bot's call summaries for AP", () => {
  it("checks a summary before it is written", () => {
    expect(
      meetCallRow({
        started_at: "2026-12-16T09:00:00Z",
        meeting: " Weekly sync ",
        questions: 4,
        answers: 3,
      })
    ).toEqual({
      row: row({ median_first_sound_ms: null, remarks: 0, liked: 0, version: null }),
    });
    expect(meetCallRow({ started_at: "yesterday", meeting: "x" })).toHaveProperty("error");
    expect(meetCallRow({ started_at: "2026-12-16T09:00:00Z", meeting: "" })).toHaveProperty(
      "error"
    );
    expect(
      meetCallRow({ started_at: "2026-12-16T09:00:00Z", meeting: "x", questions: -1 })
    ).toHaveProperty("error");
    expect(
      meetCallRow({ started_at: "2026-12-16T09:00:00Z", meeting: "x", questions: 1, answers: 2 })
    ).toHaveProperty("error");
    expect(
      (
        meetCallRow({ started_at: "2026-12-16T09:00:00Z", meeting: "m".repeat(300) }) as {
          row: MeetCall;
        }
      ).row.meeting
    ).toHaveLength(200);
  });

  it("adds up a period for AP", () => {
    const k = meetBotKpis([
      row(),
      row({ questions: 2, answers: 2, median_first_sound_ms: 2000, disliked: 1 }),
    ]);
    expect(k).toEqual({
      calls: 2,
      questions: 6,
      answers: 5,
      answerRate: 5 / 6,
      medianFirstSoundMs: 2800,
      remarks: 2,
      liked: 2,
      disliked: 1,
      errors: 0,
    });
    expect(meetBotKpis([]).answerRate).toBeNull();
  });

  it("builds the end-of-call summary from the bot's own log", () => {
    const s = callSummary(
      [
        { type: "answer", firstSoundMs: 3000 },
        { type: "answer", firstSoundMs: 2000 },
        { type: "written_answer" },
        { type: "answer_error" },
        { type: "correction" },
        { type: "reminder" },
        { type: "feedback", score: 1 },
        { type: "feedback", score: -1 },
      ],
      "Weekly sync",
      "2026-12-16T09:00:00.000Z",
      "abc1234"
    );
    expect(s).toEqual(
      row({
        questions: 4,
        answers: 3,
        median_first_sound_ms: 3000,
        remarks: 2,
        liked: 1,
        disliked: 1,
        errors: 1,
      })
    );
  });
});

describe("meet calls: what people hear, in AP", () => {
  it("times an answer from the end of their turn to Jarvis's first sound, and counts a failed chat as an error", () => {
    const s = callSummary(
      [
        { type: "answer", firstSoundMs: 3000, turnGapMs: 900 },
        { type: "answer", firstSoundMs: 2000, turnGapMs: 1300 },
        { type: "answer", firstSoundMs: 2500 },
        { type: "chat_failed" },
      ],
      "Weekly sync",
      "2026-12-19T09:00:00.000Z"
    );
    // a log from before turnGapMs keeps its old measure
    expect(s.median_first_sound_ms).toBe(1300);
    expect(s.errors).toBe(1);
  });
});
