import { describe, expect, it } from "vitest";
import {
  callSummary,
  emptyCall,
  meetBotKpis,
  meetCallRow,
  meetStatusRow,
  nextStatus,
  type MeetCall,
  type MeetStatus,
  nobodyCame,
  othersBy,
  ownLines,
  stayButton,
  trimLog,
  wordless,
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

describe("meet: a struck minute leaves the call's log (24 Dec)", () => {
  it("drops every line since then, and keeps the rest as it was", () => {
    const line = (t: string, type: string) => JSON.stringify({ t, type, text: "x" }) + "\n";
    const kept =
      line("2026-12-24T18:00:00.000Z", "start") + line("2026-12-24T18:04:59.999Z", "eot");
    const log =
      kept + line("2026-12-24T18:05:00.000Z", "eot") + line("2026-12-24T18:05:30.000Z", "answer");
    expect(trimLog(log, Date.parse("2026-12-24T18:05:00.000Z"))).toBe(kept);
  });

  it("drops a line it can't read: it may hold what was struck", () => {
    const good = '{"t":"2026-12-24T18:00:00.000Z","type":"start"}\n';
    expect(trimLog(good + '{"t":"2026-12', Date.parse("2026-12-24T19:00:00Z"))).toBe(good);
  });
});

describe("meet: the log of a call with a guest (24 Dec)", () => {
  const answer = { type: "answer", speaker: "Ana Test", request: "our runway?", ms: 900, ok: true };

  it("keeps what happened and when, never what was said or by whom", () => {
    expect(wordless({ ...answer, sources: ["d1"], why: "asked", gapMs: null })).toEqual({
      type: "answer",
      ms: 900,
      ok: true,
      why: "asked",
    });
  });

  it("keeps a status line's own words, not what Meet's page showed in it", () => {
    const status = (message: string) => wordless({ type: "meet", message }).message;
    expect(status("asked to join; waiting to be let in")).toBe(
      "asked to join; waiting to be let in"
    );
    expect(status('someone from outside: Meet shows "Ana Test (external)"')).toBe(
      "someone from outside"
    );
    expect(status("present: no share button; buttons: Pin Ana Test")).toBe("present");
  });

  it("does so from the moment they came, and leaves the lines before alone", () => {
    const line = (t: string, e: object) => JSON.stringify({ t, ...e }) + "\n";
    const before = line("2026-12-24T18:00:00.000Z", answer);
    const log = before + line("2026-12-24T18:05:00.000Z", answer);
    expect(trimLog(log, Date.parse("2026-12-24T18:05:00.000Z"), wordless)).toBe(
      before + line("2026-12-24T18:05:00.000Z", { type: "answer", ms: 900, ok: true })
    );
  });
});

describe("meet: alone in a call (24 Dec)", () => {
  const others = (...counts: (number | null)[]) =>
    counts.map((count) => ({ type: "others", count }));

  it("knows when nobody ever came, and isn't sure when it couldn't count", () => {
    expect(nobodyCame(others(0))).toBe(true);
    expect(nobodyCame(others(0, 1, 0))).toBe(false);
    expect(nobodyCame(others(null, 0))).toBe(false);
    expect(nobodyCame([{ type: "joined" }])).toBe(false);
  });

  it("answers Meet's prompt with the button that stays, never one that leaves", () => {
    expect(stayButton(["Leave now", "Stay in the call"])).toBe(1);
    expect(stayButton(["I'm still here", "Leave call"])).toBe(0);
    expect(stayButton(["Leave call", "Yes"])).toBe(1);
    expect(stayButton(["Leave call", "close"])).toBe(-1);
  });
});

describe("meet: leaving a call everyone has left (24 Dec)", () => {
  const MIN = 60_000;

  it("goes 10 minutes after the last person, not during a short break", () => {
    const empty = emptyCall();
    expect(empty(2, 0)).toBe(false);
    expect(empty(0, 1 * MIN)).toBe(false);
    expect(empty(0, 10 * MIN)).toBe(false);
    // someone is back: the wait starts again
    expect(empty(1, 10.5 * MIN)).toBe(false);
    expect(empty(0, 12 * MIN)).toBe(false);
    expect(empty(0, 21 * MIN)).toBe(false);
    expect(empty(0, 22 * MIN)).toBe(true);
  });

  it("counts people, not a screen someone shares (25 Dec live: his own kept him there)", () => {
    const me = { id: "devices/199", screen: false };
    const screen = { id: "devices/201", screen: true };
    expect(othersBy([screen, me, me])).toBe(0);
    expect(othersBy([screen, { id: "devices/200", screen: false }, me])).toBe(1);
    expect(othersBy([])).toBeNull();
  });

  it("counts a look that failed as someone still there", () => {
    const empty = emptyCall();
    empty(1, 0);
    empty(0, 1 * MIN);
    expect(empty(null, 10 * MIN)).toBe(false);
    expect(empty(0, 12 * MIN)).toBe(false);
  });

  it("waits for a late start until the planned end, then goes after 2 minutes", () => {
    const empty = emptyCall(60 * MIN);
    expect(empty(0, 0)).toBe(false);
    expect(empty(0, 45 * MIN)).toBe(false);
    expect(empty(0, 60 * MIN)).toBe(true);
    const over = emptyCall(60 * MIN);
    over(1, 61 * MIN);
    expect(over(0, 62 * MIN)).toBe(false);
    expect(over(0, 64 * MIN)).toBe(true);
  });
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

it("knows his own chat line when Meet shows it before it names the sender (25 Dec)", () => {
  const own = ownLines();
  own.add("- 29 reports in *November*\n- 12 in October");
  own.add("👍");
  expect(own.has("29 reports in November 12 in October")).toBe(true);
  expect(own.has("29 reports in November")).toBe(false);
  expect(own.has("👍")).toBe(false);
});
