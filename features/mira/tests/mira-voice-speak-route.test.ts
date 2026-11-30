import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@features/mira/server/session", () => ({ getMiraAccount: vi.fn() }));
vi.mock("@features/mira/server/anon", () => ({
  anonId: vi.fn().mockResolvedValue("anon_test_123456789"),
}));
vi.mock("@features/mira/server/minor", () => ({ isMinor: vi.fn().mockResolvedValue(false) }));
vi.mock("@features/mira/server/store", () => ({ logMiraEvent: vi.fn() }));

import {
  ANON_ALL_CHARS_PER_DAY,
  ANON_CHARS_PER_DAY,
  CHARS_PER_DAY,
  POST,
} from "@/app/api/mira/voice/speak/route";
import { anonId } from "@features/mira/server/anon";
import { isMinor } from "@features/mira/server/minor";
import { getMiraAccount } from "@features/mira/server/session";
import { logMiraEvent } from "@features/mira/server/store";
import { verifyCsrfToken } from "@shared/http/csrf";
import { flushAfterResponse } from "@shared/http/after-response";
import { checkRateLimit } from "@shared/http/ratelimit";

const TEXT = "That makes sense. Wanting the lights off is a way of feeling safe.";
const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/mira/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
      body: JSON.stringify(body),
    })
  );
const allowed = { allowed: true, remaining: 10, resetAt: new Date() };
/** The readiness check (empty text) is always a 200, so a voice that is off logs no console error. */
const notReady = async () => {
  const res = await post({ text: "", lang: "en-US" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ready: false });
};

describe("POST /api/mira/voice/speak", () => {
  const upstream = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue(allowed);
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "user-1" } as never);
    vi.mocked(isMinor).mockResolvedValue(false);
    process.env.ELEVENLABS_API_KEY = "xi-test-key";
    delete process.env.MIRA_TTS_MODEL;
    delete process.env.MIRA_TTS_VOICE;
    upstream.mockImplementation(async () => new Response("mp3-bytes", { status: 200 }));
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => {
    delete process.env.ELEVENLABS_API_KEY;
    vi.unstubAllGlobals();
  });

  it("refuses a request without the CSRF token", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);
    expect((await post({ text: TEXT, lang: "en-US" })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  describe("signed out (Talk before an account)", () => {
    beforeEach(() => vi.mocked(getMiraAccount).mockResolvedValue(null));
    const anonCalls = () =>
      vi
        .mocked(checkRateLimit)
        .mock.calls.filter(([, c]) => c.bucket.startsWith("mira-speak-anon"));

    it("speaks within the anon budgets: per browser, per network and for everyone", async () => {
      const res = await post({ text: TEXT, lang: "en-US" });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("mp3-bytes");
      const day = new Date().toISOString().slice(0, 10);
      expect(anonCalls().map(([key, c]) => [key, c.bucket, c.limit * 100])).toEqual([
        ["anon_test_123456789", "mira-speak-anon-day", ANON_CHARS_PER_DAY],
        ["127.0.0.1", "mira-speak-anon-ip", ANON_CHARS_PER_DAY * 3],
        [`all:${day}`, "mira-speak-anon-all", ANON_ALL_CHARS_PER_DAY],
      ]);
      expect(vi.mocked(checkRateLimit).mock.calls.map(([, c]) => c.bucket)).not.toContain(
        "mira-speak-day"
      );
    });

    it("is ready without an account, and answers 429 when the browser's, the network's or everyone's budget is used up", async () => {
      expect(await (await post({ text: "", lang: "en-US" })).json()).toEqual({ ready: true });
      for (const bucket of ["mira-speak-anon-day", "mira-speak-anon-ip", "mira-speak-anon-all"]) {
        vi.mocked(checkRateLimit).mockImplementation(async (_key, config) => ({
          ...allowed,
          allowed: config.bucket !== bucket,
        }));
        expect((await post({ text: TEXT, lang: "en-US" })).status).toBe(429);
      }
      expect(upstream).not.toHaveBeenCalled();
    });

    it("refuses a browser stopped as under 18 (403 minor), and is not ready", async () => {
      vi.mocked(isMinor).mockResolvedValue(true);
      const res = await post({ text: TEXT, lang: "en-US" });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ minor: true });
      expect(isMinor).toHaveBeenCalledWith(null);
      await notReady();
      expect(upstream).not.toHaveBeenCalled();
    });

    it("logs voice_spoken under the browser id, flagged as signed out", async () => {
      await post({ text: TEXT, lang: "en-US" });
      expect(anonId).toHaveBeenCalled();
      expect(logMiraEvent).toHaveBeenCalledWith(
        "voice_spoken",
        { userId: null, anonId: "anon_test_123456789" },
        { engine: "server", chars: TEXT.length, signedIn: false }
      );
    });
  });

  it("answers an account stopped as under 18 with 403 { minor: true }", async () => {
    vi.mocked(isMinor).mockResolvedValue(true);
    const res = await post({ text: TEXT, lang: "en-US" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ minor: true });
    await notReady();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("is off (503) until ELEVENLABS_API_KEY is set, and not ready", async () => {
    delete process.env.ELEVENLABS_API_KEY;
    const res = await post({ text: TEXT, lang: "en-US" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Mira's voice isn't switched on yet." });
    await notReady();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers the readiness check (empty text) { ready: true } without calling the service", async () => {
    const res = await post({ text: "  ", lang: "en-US" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ready: true });
    expect(upstream).not.toHaveBeenCalled();
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("validates: text over 600 characters, a bad language, extra fields", async () => {
    for (const body of [
      { text: "x".repeat(601), lang: "en-US" },
      { text: TEXT, lang: "not a language!" },
      { text: TEXT },
      { text: TEXT, lang: "en", voice: "someone-else" },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("passes the audio through, with the default model and voice and the sentence before it", async () => {
    const res = await post({ text: TEXT, lang: "de-DE", previous: "Danke." });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(await res.text()).toBe("mp3-bytes");
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL/stream?output_format=mp3_44100_64"
    );
    expect(init.headers["xi-api-key"]).toBe("xi-test-key");
    expect(JSON.parse(init.body)).toEqual({
      text: TEXT,
      model_id: "eleven_v4_turbo",
      language_code: "de",
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        use_speaker_boost: true,
        speed: 1.0,
      },
      previous_text: "Danke.",
    });
  });

  it("deletes the clip from ElevenLabs' history once it is sent", async () => {
    upstream.mockImplementation(async (url: string) =>
      String(url).includes("/v1/history/")
        ? new Response(null, { status: 200 })
        : new Response("mp3-bytes", { status: 200, headers: { "history-item-id": "clip-1" } })
    );
    const res = await post({ text: TEXT, lang: "en-US" });
    expect(await res.text()).toBe("mp3-bytes");
    await flushAfterResponse();
    expect(upstream).toHaveBeenCalledWith(
      "https://api.elevenlabs.io/v1/history/clip-1",
      expect.objectContaining({ method: "DELETE", headers: { "xi-api-key": "xi-test-key" } })
    );
  });

  it("takes the model and voice from MIRA_TTS_MODEL and MIRA_TTS_VOICE", async () => {
    process.env.MIRA_TTS_MODEL = "eleven_flash_v2_5";
    process.env.MIRA_TTS_VOICE = "pFZP5JQG7iQjIQuC4Bku";
    await post({ text: TEXT, lang: "en" });
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toContain("/pFZP5JQG7iQjIQuC4Bku/stream");
    expect(JSON.parse(init.body).model_id).toBe("eleven_flash_v2_5");
  });

  it("logs voice_spoken with the engine and the length, never the words", async () => {
    await post({ text: TEXT, lang: "en-US" });
    expect(logMiraEvent).toHaveBeenCalledWith(
      "voice_spoken",
      { userId: "user-1", anonId: null },
      { engine: "server", chars: TEXT.length, signedIn: true }
    );
    expect(JSON.stringify(vi.mocked(logMiraEvent).mock.calls)).not.toContain("lights");
  });

  it("limits each network per minute, and each account per day by characters", async () => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ ...allowed, allowed: false });
    expect((await post({ text: TEXT, lang: "en" })).status).toBe(429);

    vi.mocked(checkRateLimit).mockImplementation(async (_key, config) => ({
      ...allowed,
      allowed: config.bucket !== "mira-speak-day",
    }));
    const res = await post({ text: TEXT, lang: "en" });
    expect(res.status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
    const day = vi
      .mocked(checkRateLimit)
      .mock.calls.filter(([, c]) => c.bucket === "mira-speak-day");
    expect(day).toHaveLength(1); // 66 characters: one 100-character unit
    expect(day[0]![0]).toBe("user-1");
    expect(day[0]![1].limit * 100).toBe(CHARS_PER_DAY);
  });

  it("counts one unit per 100 characters of a long sentence", async () => {
    await post({ text: "a".repeat(450), lang: "en" });
    const day = vi
      .mocked(checkRateLimit)
      .mock.calls.filter(([, c]) => c.bucket === "mira-speak-day");
    expect(day).toHaveLength(5);
  });

  it("says nothing of the service when it refuses (502, generic), and logs no event", async () => {
    upstream.mockResolvedValue(new Response("quota exceeded for key xi-test-key", { status: 401 }));
    const res = await post({ text: TEXT, lang: "en" });
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("xi-test-key");
    expect(logMiraEvent).not.toHaveBeenCalled();
  });
});
