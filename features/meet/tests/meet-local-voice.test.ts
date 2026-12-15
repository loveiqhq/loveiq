import { describe, expect, it } from "vitest";
import { localVoice } from "@features/meet/server/local-voice";

describe("meet local voice: the Mac's own voice when ElevenLabs fails", () => {
  it.runIf(process.platform === "darwin")(
    "says a sentence as 24 kHz 16-bit mono samples",
    async () => {
      const pcm = await localVoice("One sec.");
      const seconds = pcm.length / 2 / 24_000;
      expect(pcm.length % 2).toBe(0);
      expect(seconds).toBeGreaterThan(0.3);
      expect(seconds).toBeLessThan(3);
    },
    20_000
  );
});
