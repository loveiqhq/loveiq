import { describe, expect, it } from "vitest";
import {
  buildLibrary,
  Lipsync,
  pickFrames,
  frameFeatures,
  FPS,
  pcmFromWav,
  looksFromBin,
  type Library,
} from "@features/meet/server/lipsync";

const RATE = 24_000;
const HOP = RATE / FPS; // samples per video frame

/** A test voice: every 3 video frames a new pitch from a fixed pseudo-random list, with silence first. */
function voice(seconds: number, silentFrames = 10): Int16Array {
  const out = new Int16Array(Math.round(seconds * RATE));
  let seed = 7;
  let f = 300;
  for (let i = 0; i < out.length; i++) {
    const frame = Math.floor(i / HOP);
    if (frame < silentFrames) continue;
    if (i % (HOP * 3) === 0) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      f = 200 + (seed % 3000);
    }
    out[i] = Math.round(9000 * Math.sin((2 * Math.PI * f * i) / RATE));
  }
  return out;
}

describe("lip sync from a library of her own speech (18 Dec)", () => {
  const libPcm = voice(4);
  const lib = buildLibrary(libPcm, RATE);

  it("has one feature row per 40 ms video frame", () => {
    expect(frameFeatures(libPcm, RATE)).toHaveLength(100);
    expect(lib.size).toBe(100);
  });

  it("picks the library's own frames when it hears the library's own speech", () => {
    const target = libPcm.slice(30 * HOP, 60 * HOP);
    const picks = pickFrames(lib, lib.features(target, RATE));
    expect(picks).toHaveLength(30);
    // the edges lack context on one side; the middle must be the very same frames, in order
    expect(picks.slice(2, 28)).toEqual(Array.from({ length: 26 }, (_, i) => 32 + i));
  });

  it("keeps her mouth closed in silence", () => {
    const picks = pickFrames(lib, lib.features(new Int16Array(8 * HOP), RATE));
    for (const p of picks) expect(p).toBeLessThan(10);
  });

  it("hands out audio with its frames, one frame per 40 ms, however the speech arrives", () => {
    const sync = new Lipsync(lib, RATE);
    const sizes = [1200, 5000, 333, 9000, 7000, 12_000, 13_467];
    let at = 0;
    let samples = 0;
    let frames = 0;
    for (const n of sizes) {
      const out = sync.push(libPcm.slice(at, at + n));
      expect(out.pcm.length).toBe(out.frames.length * HOP);
      samples += out.pcm.length;
      frames += out.frames.length;
      at += n;
    }
    const end = sync.flush();
    samples += end.pcm.length;
    frames += end.frames.length;
    expect(samples).toBe(48_000);
    expect(frames).toBe(50);
  });

  it("carries the run on into the next piece of speech", () => {
    const sync = new Lipsync(lib, RATE);
    const picks = [
      ...sync.push(libPcm.slice(40 * HOP, 55 * HOP)).frames,
      ...sync.push(libPcm.slice(55 * HOP, 70 * HOP)).frames,
      ...sync.flush().frames,
    ];
    expect(picks).toHaveLength(30);
    expect(picks.slice(2, 28)).toEqual(Array.from({ length: 26 }, (_, i) => 42 + i));
  });
});

describe("reading her library's audio (18 Dec)", () => {
  const wav = (rate: number, samples: number[]) => {
    const b = new Uint8Array(44 + samples.length * 2);
    const v = new DataView(b.buffer);
    const put = (o: number, s: string) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
    put(0, "RIFF");
    v.setUint32(4, 36 + samples.length * 2, true);
    put(8, "WAVE");
    put(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    put(36, "data");
    v.setUint32(40, samples.length * 2, true);
    samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
    return b;
  };

  it("reads 16-bit mono samples at the bot's rate", () => {
    expect([...pcmFromWav(wav(24_000, [0, 1, -1, 32767, -32768]), 24_000)]).toEqual([
      0, 1, -1, 32767, -32768,
    ]);
  });

  it("refuses audio at another rate: her lips would drift", () => {
    expect(() => pcmFromWav(wav(16_000, [0, 1]), 24_000)).toThrow(/24000 Hz/);
  });
});

describe("jumps she can make without a visible twitch (18 Dec)", () => {
  // two library frames sound the same; only one looks like the frame that would come next
  const lib: Library = {
    size: 4,
    rows: [
      new Float32Array([0, 0]),
      new Float32Array([20, 0]),
      new Float32Array([5, 5]),
      new Float32Array([5, 5]),
    ],
    look: [
      new Float32Array([0]),
      new Float32Array([0]),
      new Float32Array([10]),
      new Float32Array([0.1]),
    ],
    features: () => [],
    scale: (r) => r,
  };

  it("jumps to the frame that looks like what would have come next", () => {
    const target = [new Float32Array([0, 0]), new Float32Array([5, 5])];
    expect(pickFrames(lib, target)).toEqual([0, 3]);
  });

  it("reads the look of each frame from the pack", () => {
    const bytes = new Uint8Array(new Float32Array([1, 2, 3, 4, 5, 6]).buffer);
    expect(looksFromBin(bytes, 3).map((r) => [...r])).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });
});
