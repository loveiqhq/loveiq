import { describe, expect, it } from "vitest";
import { callSummary, meetBotKpis, meetCallRow, type MeetCall } from "@features/meet/server/calls";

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
