// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSpeaker,
  phononTier,
  serverTier,
  SPEAK_ROUTE,
  type Backend,
  type Engine,
  type Tier,
} from "@features/mira/ui/voice/say";

/** Mira's voice out (ui/voice/say.ts): the tiers, their fallbacks, pipelining and barge-in. */

/** A backend whose sentences end when the test says so. */
function fake(name: Engine, extra: Partial<Backend> = {}) {
  const pending: Array<() => void> = [];
  const played: string[] = [];
  const backend: Backend = {
    name,
    play: (s) =>
      new Promise<void>((resolve) => {
        played.push(s);
        pending.push(resolve);
      }),
    stop: vi.fn(() => pending.splice(0).forEach((r) => r())),
    prefetch: vi.fn(),
    ...extra,
  };
  return { backend, played, end: () => pending.shift()?.() };
}
const tier = (name: Engine, backend: Backend | null): Tier => ({
  name,
  make: async () => backend,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the engine is chosen per session, the best that can speak", () => {
  it("takes the server's voice when its tier is ready, and says so", async () => {
    const server = fake("server");
    const speaker = createSpeaker([
      tier("server", server.backend),
      tier("device", fake("device").backend),
    ]);
    expect(await speaker.prepare()).toBe("server");
    expect(speaker.engine()).toBe("server");
  });

  it("goes on to Phonon when the server's voice isn't there (signed out, switched off)", async () => {
    const speaker = createSpeaker([
      tier("server", null),
      tier("phonon", fake("phonon").backend),
      tier("device", fake("device").backend),
    ]);
    expect(await speaker.prepare()).toBe("phonon");
  });

  it("falls to the device's voice when Phonon can't be made (other languages, a failed load)", async () => {
    const failing: Tier = {
      name: "phonon",
      loads: true,
      make: async () => {
        throw new Error("no wasm");
      },
    };
    const onChange = vi.fn();
    const speaker = createSpeaker(
      [tier("server", null), failing, tier("device", fake("device").backend)],
      onChange
    );
    expect(await speaker.prepare()).toBe("device");
    expect(speaker.loading()).toBe(false);
    expect(onChange).toHaveBeenCalled();
  });

  it("says it is loading while a tier that takes long is being made", async () => {
    let release!: (b: Backend) => void;
    const slowTier: Tier = {
      name: "phonon",
      loads: true,
      make: () => new Promise<Backend>((r) => (release = r)),
    };
    const speaker = createSpeaker([slowTier, tier("device", fake("device").backend)]);
    const ready = speaker.prepare();
    expect(speaker.loading()).toBe(true);
    expect(speaker.engine()).toBe("phonon"); // the one expected
    release(fake("phonon").backend);
    await ready;
    expect(speaker.loading()).toBe(false);
  });

  it("has no engine when not even the device has a voice", async () => {
    const mute = fake("device", { usable: () => false });
    const speaker = createSpeaker([tier("device", mute.backend)]);
    expect(await speaker.prepare()).toBeNull();
    expect(speaker.engine()).toBeNull();
    await speaker.speak("Hello there."); // resolves, nothing said
    expect(mute.played).toEqual([]);
  });
});

describe("fallbacks while she speaks", () => {
  it("says a sentence the server fails on with the next tier, and stays there", async () => {
    const server = fake("server");
    server.backend.play = () => Promise.reject(new Error("503"));
    const phonon = fake("phonon");
    const speaker = createSpeaker([tier("server", server.backend), tier("phonon", phonon.backend)]);
    await speaker.prepare();
    const said = speaker.speak("That makes sense.");
    await settle();
    expect(phonon.played).toEqual(["That makes sense."]);
    phonon.end();
    await said;
    expect(speaker.engine()).toBe("phonon");
  });

  it("leaves a tier that can't keep up with real time after the sentence it said", async () => {
    const phonon = fake("phonon", { slow: () => true });
    const device = fake("device");
    const speaker = createSpeaker([tier("phonon", phonon.backend), tier("device", device.backend)]);
    await speaker.prepare();
    const first = speaker.speak("One.");
    await settle();
    phonon.end();
    await first;
    expect(speaker.engine()).toBe("device");
  });
});

describe("barge-in and pipelining", () => {
  it("stop() silences the engine at once and ends the pending sentence without a retry", async () => {
    const server = fake("server");
    const device = fake("device");
    const speaker = createSpeaker([tier("server", server.backend), tier("device", device.backend)]);
    await speaker.prepare();
    const said = speaker.speak("A long sentence she is in the middle of.");
    await settle();
    speaker.stop();
    await said;
    expect(server.backend.stop).toHaveBeenCalled();
    expect(device.played).toEqual([]); // silenced is not a failure: no other voice takes over
  });

  it("prefetch goes to the engine in use, so the next sentence is made while one plays", async () => {
    const server = fake("server");
    const speaker = createSpeaker([tier("server", server.backend)]);
    await speaker.prepare();
    speaker.prefetch("The next one.");
    expect(server.backend.prefetch).toHaveBeenCalledWith("The next one.");
  });
});

describe("the server's voice (tier 1)", () => {
  let audio: FakeAudio;
  class FakeAudio {
    src = "";
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    played: string[] = [];
    pause = vi.fn();
    constructor() {
      audio = this;
    }
    play() {
      if (this.src !== "blob:silence") this.played.push(this.src);
      return Promise.resolve();
    }
    removeAttribute() {}
    end() {
      this.onended?.();
    }
  }
  const audioResponse = () =>
    ({
      ok: true,
      headers: { get: () => "audio/mpeg" },
      blob: async () => new Blob(["mp3"]),
    }) as unknown as Response;
  const ready = () => ({ ok: true, json: async () => ({ ready: true }) }) as unknown as Response;
  const bodies = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(
      ([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>
    );

  beforeEach(() => {
    vi.stubGlobal("Audio", FakeAudio);
    URL.createObjectURL = vi.fn((b: Blob) =>
      b.type === "audio/wav" ? "blob:silence" : "blob:mira"
    );
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is ready only when the route says { ready: true }", async () => {
    for (const reply of [
      { ok: false, json: async () => ({}) }, // a failure
      { ok: true, json: async () => ({ ready: false }) }, // signed out, under 18 or switched off
      { ok: true, json: async () => ({ success: true }) }, // some other 200
    ]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply));
      expect(await serverTier("en-US").make()).toBeNull();
    }
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await serverTier("en-US").make()).toBeNull();
    const fetchMock = vi.fn().mockResolvedValue(ready());
    vi.stubGlobal("fetch", fetchMock);
    expect(await serverTier("en-US").make()).not.toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe(SPEAK_ROUTE);
    // The silent clip that unlocks iOS plays from a blob: URL: the page's media-src has no data:.
    expect(URL.createObjectURL).toHaveBeenCalledWith(
      expect.objectContaining({ type: "audio/wav" })
    );
    expect(bodies(fetchMock)[0]).toEqual({ text: "", lang: "en-US" });
  });

  it("fetches the next sentence while the first plays, with the sentence before it", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ready())
      .mockImplementation(async () => audioResponse());
    vi.stubGlobal("fetch", fetchMock);
    const backend = (await serverTier("de-DE").make())!;
    backend.prefetch?.("Erster Satz.");
    backend.prefetch?.("Zweiter Satz.");
    const first = backend.play("Erster Satz.");
    await settle();
    expect(audio.played).toEqual(["blob:mira"]); // the first is playing...
    expect(bodies(fetchMock).slice(1)).toEqual([
      { text: "Erster Satz.", lang: "de-DE" },
      { text: "Zweiter Satz.", lang: "de-DE", previous: "Erster Satz." }, // ...the second is ready
    ]);
    audio.end();
    await first;
    const second = backend.play("Zweiter Satz."); // from its prefetch: no new request
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    audio.end();
    await second;
  });

  it("rejects when the answer isn't audio, so the next tier takes the sentence", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ready())
      .mockResolvedValue({ ok: true, headers: { get: () => "application/json" } });
    vi.stubGlobal("fetch", fetchMock);
    const backend = (await serverTier("en-US").make())!;
    await expect(backend.play("Hello.")).rejects.toThrow();
  });

  it("stop() pauses the audio and ends the sentence being played", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(ready())
        .mockImplementation(async () => audioResponse())
    );
    const backend = (await serverTier("en-US").make())!;
    const playing = backend.play("Hello.");
    await settle();
    backend.stop();
    await playing;
    expect(audio.pause).toHaveBeenCalled();
  });
});

describe("Phonon, on the device (tier 2)", () => {
  const sources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const ctx = {
    currentTime: 0,
    destination: {},
    resume: async () => {},
    createBuffer: (_c: number, length: number, rate: number) => ({
      duration: length / rate,
      copyToChannel: () => {},
    }),
    createBufferSource: () => {
      const source = {
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        buffer: null,
        onended: null,
      };
      sources.push(source);
      return source;
    },
  } as unknown as AudioContext;
  const frame = () => new Float32Array(1920); // 80 ms at 24 kHz
  const model = (frames: number, stats: object = { stepMs: { avg: 20 }, firstAudioMs: 100 }) => ({
    sampleRate: 24000,
    dispose: vi.fn(),
    stream: vi.fn(() => ({
      done: Promise.resolve(stats),
      async *[Symbol.asyncIterator]() {
        for (let i = 0; i < frames; i++) yield frame();
      },
    })),
  });
  const load = (m: ReturnType<typeof model>) => async () =>
    ({ PhononTTS: { load: async () => m } }) as never;
  beforeEach(() => void (sources.length = 0));

  it("is for English only (its German model is non-commercial)", async () => {
    const m = model(1);
    expect(await phononTier("de-DE", ctx, load(m)).make()).toBeNull();
    expect(await phononTier("en-GB", null, load(m)).make()).toBeNull(); // no Web Audio
  });

  it("schedules a sentence's chunks one after the other, gaplessly, and the next flush against it", async () => {
    const m = model(3);
    const backend = (await phononTier("en-US", ctx, load(m)).make())!;
    await backend.play("First.");
    const starts = sources.map((s) => s.start.mock.calls[0]![0] as number);
    expect(starts).toHaveLength(3);
    expect(starts[1]! - starts[0]!).toBeCloseTo(0.08, 5);
    expect(starts[2]! - starts[1]!).toBeCloseTo(0.08, 5);
    await backend.play("Second."); // ctx.currentTime hasn't moved: it starts where the first ended
    expect(sources[3]!.start.mock.calls[0]![0]).toBeCloseTo(starts[2]! + 0.08, 5);
    expect(m.stream).toHaveBeenCalledTimes(2);
  });

  it("starts generating a prefetched sentence at once, and plays from that, never twice", async () => {
    const m = model(1);
    const backend = (await phononTier("en-US", ctx, load(m)).make())!;
    backend.prefetch?.("Next.");
    expect(m.stream).toHaveBeenCalledTimes(1);
    await backend.play("Next.");
    expect(m.stream).toHaveBeenCalledTimes(1);
  });

  it("stop() stops what is scheduled and ends the sentence", async () => {
    const m = model(20);
    const backend = (await phononTier("en-US", ctx, load(m)).make())!;
    const playing = backend.play("A long one.");
    await settle();
    backend.stop();
    await playing;
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) expect(s.stop).toHaveBeenCalled();
  });

  it("reports itself too slow when it generates slower than real time", async () => {
    const m = model(1, { stepMs: { avg: 140 }, firstAudioMs: 100 });
    const backend = (await phononTier("en-US", ctx, load(m)).make())!;
    expect(backend.slow?.()).toBe(false);
    await backend.play("One.");
    expect(backend.slow?.()).toBe(true);
  });
});
