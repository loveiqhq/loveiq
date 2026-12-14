// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VOICE_NOTICE_VERSION } from "@features/mira/server/config";

/** What the hook says through say.ts's speaker, and when (voice.partial and voice.answered). */
const pending: Array<() => void> = [];
const speaker = {
  prepare: vi.fn(async () => "server"),
  engine: vi.fn(() => "server"),
  loading: () => false,
  prefetch: vi.fn(),
  speak: vi.fn((_s: string) => new Promise<void>((resolve) => pending.push(resolve))),
  stop: vi.fn(() => pending.splice(0).forEach((r) => r())),
  close: vi.fn(),
};
vi.mock("@features/mira/ui/voice/say", () => ({ defaultSpeaker: () => speaker }));

import { useVoice } from "@features/mira/ui/voice/useVoice";

class FakeRecognizer {
  static last: FakeRecognizer;
  onresult: ((e: unknown) => void) | null = null;
  onerror = null;
  onend = null;
  constructor() {
    FakeRecognizer.last = this;
  }
  start() {}
  stop() {}
  abort() {}
  hear(text: string) {
    const list = [Object.assign([{ transcript: text }], { isFinal: true })];
    act(() => this.onresult?.({ results: list }));
  }
}

const said = () => speaker.speak.mock.calls.map(([s]) => s);
/** The sentence being said ends; the next one is handed over through a promise. */
const endSentence = () => act(async () => pending.shift()?.());

async function session() {
  const onTurn = vi.fn();
  const hook = renderHook(() =>
    useVoice({ onTurn, chatId: () => null, held: false, replyLanguage: null })
  );
  await waitFor(() => expect(hook.result.current.supported).toBe(true));
  act(() => hook.result.current.start());
  await waitFor(() => expect(hook.result.current.phase).toBe("listening"));
  act(() => void hook.result.current.say("How do I feel better about my body?"));
  expect(hook.result.current.phase).toBe("thinking");
  expect(onTurn).toHaveBeenCalledOnce();
  return hook;
}

beforeEach(() => {
  pending.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal("SpeechRecognition", FakeRecognizer);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
  );
  vi.spyOn(navigator, "vendor", "get").mockReturnValue("Google Inc.");
  localStorage.setItem("mira.voice.notice.v1", JSON.stringify({ version: VOICE_NOTICE_VERSION }));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("voice.partial: a reply still streaming", () => {
  it("says each finished sentence once, as soon as it is complete, and never a half one", async () => {
    const { result } = await session();
    act(() => result.current.partial("Hello"));
    act(() => result.current.partial("Hello there. This is"));
    expect(said()).toEqual(["Hello there."]);
    expect(result.current.phase).toBe("speaking"); // she starts before she has finished writing
    act(() => result.current.partial("Hello there. This is"));
    act(() => result.current.partial("Hello there. This is half done. And"));
    expect(said()).toEqual(["Hello there."]); // one at a time; the second waits its turn
    expect(speaker.prefetch).toHaveBeenCalledWith("This is half done.");
    await endSentence();
    expect(said()).toEqual(["Hello there.", "This is half done."]);
  });

  it("waits for a short opener such as 'Okay.' to join the sentence after it", async () => {
    const { result } = await session();
    act(() => result.current.partial("Okay. "));
    expect(said()).toEqual([]);
    act(() => result.current.partial("Okay. That is a lot to carry. "));
    expect(said()).toEqual(["Okay. That is a lot to carry."]);
  });

  it("answered() says only what partial() has not, then listens again", async () => {
    const { result } = await session();
    const reply = "Hello there. This is half done.\n\nAnd here is the end.";
    act(() => result.current.partial("Hello there. This is half done. And"));
    act(() =>
      result.current.answered({
        ok: true,
        data: { reply, freeLeft: 5, invitation: "Want to try it?" },
      })
    );
    await endSentence();
    await endSentence();
    await endSentence();
    expect(said()).toEqual([
      "Hello there.", // the two sentences partial took
      "This is half done.",
      "And here is the end.",
      "Want to try it?",
    ]);
    expect(result.current.phase).toBe("speaking"); // the last sentence is still being said
    await endSentence();
    expect(result.current.phase).toBe("listening");
  });

  it("stays speaking between sentences while the reply is still being written", async () => {
    const { result } = await session();
    act(() => result.current.partial("Hello there. And"));
    await endSentence();
    expect(result.current.phase).toBe("speaking"); // more is coming: no listening yet
    expect(speaker.close).not.toHaveBeenCalled();
  });

  it("says the final reply instead when the checks changed what she wrote", async () => {
    const { result } = await session();
    act(() => result.current.partial("Here is my advice for you. And"));
    act(() =>
      result.current.answered({
        ok: true,
        data: { reply: "I want to make sure you have support right now.", freeLeft: 5 },
      })
    );
    expect(speaker.stop).toHaveBeenCalled(); // what was said is cut off
    await waitFor(() =>
      expect(said().at(-1)).toBe("I want to make sure you have support right now.")
    );
  });

  it("barge-in silences her and the rest of the stream is not said", async () => {
    const { result } = await session();
    act(() => result.current.partial("Hello there. This is half done. And"));
    FakeRecognizer.last.hear("wait I want to say something");
    expect(speaker.stop).toHaveBeenCalled();
    expect(result.current.phase).toBe("listening");
    act(() => result.current.partial("Hello there. This is half done. And the end. More."));
    act(() => result.current.answered({ ok: true, data: { reply: "Hello there.", freeLeft: 5 } }));
    expect(said()).toEqual(["Hello there."]); // nothing after the cut-in
    expect(result.current.phase).toBe("listening");
  });

  it("is ignored outside a voice turn", async () => {
    const hook = renderHook(() =>
      useVoice({ onTurn: vi.fn(), chatId: () => null, held: false, replyLanguage: null })
    );
    act(() => hook.result.current.partial("Hello there. This is half done. And"));
    expect(speaker.speak).not.toHaveBeenCalled();
  });

  it("answered() alone (no partial) still says the whole reply, sentence by sentence", async () => {
    const { result } = await session();
    act(() =>
      result.current.answered({
        ok: true,
        data: {
          reply: "That makes sense. Wanting the lights off is a way of feeling safe.",
          freeLeft: 5,
        },
      })
    );
    await endSentence();
    expect(said()).toEqual([
      "That makes sense.",
      "Wanting the lights off is a way of feeling safe.",
    ]);
    expect(result.current.engine).toBe("server");
  });
});
