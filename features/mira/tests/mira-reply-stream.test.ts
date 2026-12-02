import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/mira/server/alerts", () => ({
  alertBudgetUsedUp: vi.fn(),
  recordUsage: vi.fn(),
}));

import { recordUsage } from "@features/mira/server/alerts";
import { streamModel } from "@features/mira/server/model";
import { streamReply, visibleSoFar, type Finished } from "@features/mira/server/reply-stream";
import { serverEvents } from "@features/mira/sse";
import { flushAfterResponse } from "@shared/http/after-response";

/** Mira's reply as it is written (29 Nov 2026): what may show, the stream, and the model's own. */

const encoder = new TextEncoder();
const sse = (events: Array<Record<string, unknown>>) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const e of events)
        c.enqueue(encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
      c.close();
    },
  });
async function eventsOf(res: Response) {
  const out: Array<{ event: string | null; data: Record<string, unknown> }> = [];
  for await (const e of serverEvents(res.body!)) out.push(e as (typeof out)[number]);
  return out;
}

describe("visibleSoFar", () => {
  it("shows whole words only, and never a marker or the Sources line, which come last", () => {
    expect(visibleSoFar("Hello there, fri")).toBe("Hello there,");
    expect(visibleSoFar("That makes sense. [[ASK: onset]]")).toBe("That makes sense.");
    expect(visibleSoFar("Try this.\nSources: [A1]")).toBe("Try this.");
    expect(visibleSoFar("Try this.\nSou")).toBe("Try this.");
    expect(visibleSoFar("Try this.\nSo I think ")).toBe("Try this.\nSo I think");
    expect(visibleSoFar("Some **bold** words ")).toBe("Some bold words");
    expect(visibleSoFar("One.\n\n\n\nTwo ")).toBe("One.\n\nTwo");
  });
});

describe("streamReply", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => flushAfterResponse());

  const finished: Finished = { status: 200, body: { reply: "Hello there, friend.", chatId: "c1" } };

  it("sends the words as they may show, then the route's own answer, its status too", async () => {
    const finish = vi.fn(async () => finished);
    const res = streamReply({
      signal: new AbortController().signal,
      run: async (onText) => {
        for (const piece of ["Hel", "lo there, ", "friend.", "\n[[TOPIC: gym]]"]) onText(piece);
        return { ok: true, text: "Hello there, friend.\n[[TOPIC: gym]]", refused: false };
      },
      finish,
    });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = await eventsOf(res);
    const shown = events
      .filter((e) => e.event === "delta")
      .map((e) => e.data.t)
      .join("");
    expect(shown).toBe("Hello there, friend.");
    expect(events.at(-1)).toEqual({ event: "done", data: { ...finished.body, status: 200 } });
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith({
      ok: true,
      text: "Hello there, friend.\n[[TOPIC: gym]]",
      refused: false,
    });
  });

  it("on Stop, lets her finish out of sight, checks all she wrote and keeps the words shown", async () => {
    const page = new AbortController();
    const finish = vi.fn(async () => finished);
    let end: (r: { ok: true; text: string; refused: boolean }) => void = () => undefined;
    const res = streamReply({
      signal: page.signal,
      run: (onText) => {
        onText("You are not alone in this. Mos");
        return new Promise((resolve) => (end = resolve));
      },
      finish,
    });
    const reader = res.body!.getReader();
    await reader.read(); // the first words
    page.abort();
    end({ ok: true, text: "You are not alone in this. Most people feel it.", refused: false });
    await flushAfterResponse();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(
      { ok: true, text: "You are not alone in this. Most people feel it.", refused: false },
      true,
      "You are not alone in this."
    );
  });

  it("on Stop before any words (an under-18 reply shows none), still runs every check on it", async () => {
    const page = new AbortController();
    const finish = vi.fn(async () => finished);
    let end: (r: { ok: true; text: string; refused: boolean }) => void = () => undefined;
    streamReply({
      signal: page.signal,
      run: (onText) => {
        onText("[[MINOR]]\nThank you for telling me.");
        return new Promise((resolve) => (end = resolve));
      },
      finish,
    });
    await new Promise((r) => setTimeout(r, 0));
    page.abort();
    end({ ok: true, text: "[[MINOR]]\nThank you for telling me.", refused: false });
    await flushAfterResponse();
    expect(finish).toHaveBeenCalledWith(
      { ok: true, text: "[[MINOR]]\nThank you for telling me.", refused: false },
      true,
      ""
    );
  });

  it("on Stop, when her call then fails, still checks what she wrote and keeps none of it", async () => {
    const page = new AbortController();
    const finish = vi.fn(async () => finished);
    let end: (r: { ok: false; reason: "error" }) => void = () => undefined;
    streamReply({
      signal: page.signal,
      run: (onText) => {
        onText("[[MINOR]]\nThank");
        return new Promise((resolve) => (end = resolve));
      },
      finish,
    });
    await new Promise((r) => setTimeout(r, 0));
    page.abort();
    end({ ok: false, reason: "error" });
    await flushAfterResponse();
    expect(finish).toHaveBeenCalledWith(
      { ok: true, text: "[[MINOR]]\nThank", refused: false },
      true,
      ""
    );
  });

  it("shows nothing of a reply that begins with the under-18 marker", () => {
    expect(visibleSoFar("[[MINOR]]\nThank you for telling me. Mira is for adults.")).toBe("");
  });
});

describe("streamModel", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    process.env.MIRA_LLM_KEY = "test-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MIRA_LLM_KEY;
  });
  const streamed = (events: Array<Record<string, unknown>>) =>
    ({ ok: true, status: 200, body: sse(events) }) as unknown as Response;
  const words = (...pieces: string[]) =>
    pieces.map((text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } }));

  it("passes each piece on as it is written, and counts the reply's tokens", async () => {
    fetchMock.mockResolvedValueOnce(
      streamed([
        { type: "message_start", message: { usage: { input_tokens: 900, output_tokens: 1 } } },
        { type: "content_block_start", content_block: { type: "text", text: "" } },
        ...words("Hello ", "there."),
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
        { type: "message_stop" },
      ])
    );
    const pieces: string[] = [];
    const result = await streamModel(
      "rules",
      "person",
      [{ role: "user", content: "hi" }],
      undefined,
      (p) => pieces.push(p)
    );
    expect(result).toEqual({ ok: true, text: "Hello there.", refused: false });
    expect(pieces).toEqual(["Hello ", "there."]);
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
    expect(body).toMatchObject({ model: "claude-sonnet-5-5", stream: true });
    expect(recordUsage).toHaveBeenCalledWith("claude-sonnet-5-5", {
      input_tokens: 900,
      output_tokens: 4,
    });
  });

  it("answers with the fallback model when the main one fails before its first words", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 529, json: async () => ({}) })
      .mockResolvedValueOnce(
        streamed([
          ...words("Still here."),
          { type: "message_delta", delta: { stop_reason: "end_turn" } },
        ])
      );
    const result = await streamModel("rules", "person", [], undefined, () => undefined);
    expect(result).toEqual({ ok: true, text: "Still here.", refused: false });
    const second = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body));
    expect(second.model).toBe("claude-haiku-5-5");
  });

  it("comes back refused when the model declines mid-reply, its words to be dropped", async () => {
    fetchMock.mockResolvedValueOnce(
      streamed([
        ...words("Let me "),
        {
          type: "message_delta",
          delta: { stop_reason: "refusal", stop_details: { category: "general_harms" } },
        },
      ])
    );
    const result = await streamModel("rules", "person", [], undefined, () => undefined);
    expect(result).toEqual({ ok: true, text: "Let me", refused: true, category: "general_harms" });
  });
});
