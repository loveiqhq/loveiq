/**
 * Her lips, matched to what she says (Eman, 18 Dec: "when she talks to be synced with her lips").
 *
 * The Mac Studio can't draw a talking face live: on its M1 Max, Ampixa took 405 ms a frame and
 * MuseTalk managed 9.6 frames a second, where live video needs 25. So her face was drawn once, ahead
 * of time, saying a long passage in the same ElevenLabs voice she speaks with (the library). While
 * she talks, each 40 ms of her speech is matched to the moment in the library that sounds most
 * alike, preferring to play the library on frame after frame (real mouth movements, real blinks)
 * and jumping only when the sound asks for it. The page shows those frames on the audio's own clock.
 */
export const FPS = 25;
const N_FFT = 1024;
const N_MEL = 24;
const N_CEP = 13; // log energy and 12 cepstra, then their deltas
const MIN_BLOCK = 8; // frames per hand-out, so the matcher sees a run rather than a frame
const JUMP = 12; // the cost of leaving the library's own order, in squared z-score units (about a typical match)
const LOOK = 6; // and per natural frame step of difference between where she jumps and where she was going
const KEEP = 48; // candidate frames the matcher follows at each step

const hann = new Float64Array(N_FFT).map(
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N_FFT - 1))
);

function power(x: Float64Array): Float64Array {
  const n = x.length;
  const re = x.slice();
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k < out.length; k++) out[k] = re[k]! * re[k]! + im[k]! * im[k]!;
  return out;
}

const filterCache = new Map<number, Float64Array[]>();
function melFilters(rate: number): Float64Array[] {
  const cached = filterCache.get(rate);
  if (cached) return cached;
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const hz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const lo = mel(80);
  const hi = mel(Math.min(7600, rate / 2));
  const bins = Array.from(
    { length: N_MEL + 2 },
    (_, i) => (hz(lo + ((hi - lo) * i) / (N_MEL + 1)) * N_FFT) / rate
  );
  const filters = Array.from({ length: N_MEL }, (_, m) => {
    const w = new Float64Array(N_FFT / 2 + 1);
    const [a, b, c] = [bins[m]!, bins[m + 1]!, bins[m + 2]!];
    for (let k = 0; k < w.length; k++)
      w[k] = Math.max(0, Math.min((k - a) / (b - a), (c - k) / (c - b)));
    return w;
  });
  filterCache.set(rate, filters);
  return filters;
}

/** Log energy and cepstra of the frame centred at `centre` (samples outside the signal are silence). */
function row(sig: Int16Array, centre: number, rate: number): Float64Array {
  const buf = new Float64Array(N_FFT);
  const from = Math.round(centre) - N_FFT / 2;
  for (let k = 0; k < N_FFT; k++) {
    const s = from + k;
    buf[k] = s >= 0 && s < sig.length ? (sig[s]! / 32768) * hann[k]! : 0;
  }
  const p = power(buf);
  const out = new Float64Array(N_CEP);
  let total = 0;
  for (let k = 0; k < p.length; k++) total += p[k]!;
  out[0] = Math.log(total + 1e-10);
  const logMel = melFilters(rate).map((f) => {
    let e = 0;
    for (let k = 0; k < p.length; k++) e += f[k]! * p[k]!;
    return Math.log(e + 1e-10);
  });
  for (let q = 1; q < N_CEP; q++) {
    let s = 0;
    for (let m = 0; m < N_MEL; m++) s += logMel[m]! * Math.cos((Math.PI * q * (m + 0.5)) / N_MEL);
    out[q] = s;
  }
  return out;
}

/** Features of `n` frames, the first centred half a frame after `start`: each row and its change. */
function features(sig: Int16Array, start: number, n: number, rate: number): Float32Array[] {
  const hop = rate / FPS;
  const rows = Array.from({ length: n + 2 }, (_, i) => row(sig, start + (i - 0.5) * hop, rate));
  return Array.from({ length: n }, (_, i) => {
    const out = new Float32Array(N_CEP * 2);
    for (let q = 0; q < N_CEP; q++) {
      out[q] = rows[i + 1]![q]!;
      out[N_CEP + q] = (rows[i + 2]![q]! - rows[i]![q]!) / 2;
    }
    return out;
  });
}

/** One feature row per video frame of a whole recording (silence beyond its ends). */
export function frameFeatures(pcm: Int16Array, rate: number): Float32Array[] {
  return features(pcm, 0, Math.round((pcm.length * FPS) / rate), rate);
}

export interface Library {
  size: number;
  rows: Float32Array[];
  /** How each frame looks (a small fingerprint of her face), scaled so one natural frame step is 1. */
  look?: Float32Array[];
  /** A recording's features, scaled the way the library's are. */
  features(pcm: Int16Array, rate: number): Float32Array[];
  scale(raw: Float32Array[]): Float32Array[];
}

/** The library: her recorded passage's features, scaled so every feature counts alike. */
export function buildLibrary(pcm: Int16Array, rate: number, looks?: Float32Array[]): Library {
  const raw = frameFeatures(pcm, rate);
  const dims = N_CEP * 2;
  const mean = new Float64Array(dims);
  const sd = new Float64Array(dims);
  for (const r of raw) for (let d = 0; d < dims; d++) mean[d] = mean[d]! + r[d]! / raw.length;
  for (const r of raw)
    for (let d = 0; d < dims; d++) sd[d] = sd[d]! + (r[d]! - mean[d]!) ** 2 / raw.length;
  for (let d = 0; d < dims; d++) sd[d] = Math.max(Math.sqrt(sd[d]!), 1e-6);
  const scale = (rows: Float32Array[]) => rows.map((r) => r.map((v, d) => (v - mean[d]!) / sd[d]!));
  return {
    size: raw.length,
    rows: scale(raw),
    look: looks && looks.length >= raw.length ? perStep(looks.slice(0, raw.length)) : undefined,
    scale,
    features: (p, r) => scale(frameFeatures(p, r)),
  };
}

/** Looks scaled so the typical change from one frame to the next is 1. */
function perStep(looks: Float32Array[]): Float32Array[] {
  const steps = looks
    .slice(1)
    .map((l, i) => Math.sqrt(distance(l, looks[i]!)))
    .sort((a, b) => a - b);
  const step = Math.max(steps[steps.length >> 1] ?? 1, 1e-6);
  return looks.map((l) => l.map((v) => v / step));
}

/** The look fingerprints the pack writes: frames x dims float32, little-endian. */
export function looksFromBin(bytes: Uint8Array, dims: number): Float32Array[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = Math.floor(bytes.byteLength / 4 / dims);
  return Array.from({ length: n }, (_, f) =>
    Float32Array.from({ length: dims }, (_, d) => v.getFloat32((f * dims + d) * 4, true))
  );
}

function distance(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let d = 0; d < a.length; d++) s += (a[d]! - b[d]!) ** 2;
  return s;
}

/**
 * The library frame for each target frame: the cheapest path where a frame costs how unlike it
 * sounds, and leaving the library's own order costs JUMP (Viterbi over the closest candidates).
 */
export function pickFrames(
  lib: Library,
  target: Float32Array[],
  o: { prev?: number; jump?: number } = {}
): number[] {
  const jump = o.jump ?? JUMP;
  // leaving the library's order costs JUMP, plus how unlike the frame she jumps to looks from
  // the one that would have come next, so jumps land where they don't show
  const leave = (i: number, j: number) => {
    if (j === i + 1) return 0;
    if (!lib.look) return jump;
    return (
      jump + LOOK * Math.sqrt(distance(lib.look[Math.min(i + 1, lib.size - 1)]!, lib.look[j]!))
    );
  };
  const steps: { cand: number[]; back: number[] }[] = [];
  let cand: number[] = [];
  let cost: number[] = [];
  for (const t of target) {
    const d = lib.rows.map((r) => distance(t, r));
    const order = Array.from(d.keys()).sort((a, b) => d[a]! - d[b]!);
    const next = new Set(order.slice(0, 24));
    if (!steps.length && o.prev !== undefined && o.prev + 1 < lib.size) next.add(o.prev + 1);
    for (const c of cand) if (c + 1 < lib.size) next.add(c + 1);
    const scored = [...next].map((j) => {
      if (!steps.length)
        return { j, c: d[j]! + (o.prev === undefined ? 0 : leave(o.prev, j)), b: -1 };
      let best = Infinity;
      let arg = -1;
      cand.forEach((i, a) => {
        const c = cost[a]! + leave(i, j);
        if (c < best) [best, arg] = [c, a];
      });
      return { j, c: best + d[j]!, b: arg };
    });
    scored.sort((x, y) => x.c - y.c);
    const kept = scored.slice(0, KEEP);
    cand = kept.map((s) => s.j);
    cost = kept.map((s) => s.c);
    steps.push({ cand, back: kept.map((s) => s.b) });
  }
  const out: number[] = new Array<number>(target.length);
  let a = 0; // kept is sorted, so the cheapest path ends at 0
  for (let t = steps.length - 1; t >= 0; t--) {
    out[t] = steps[t]!.cand[a]!;
    a = steps[t]!.back[a]!;
  }
  return out;
}

/** The samples of a 16-bit mono WAV recorded at `rate` (her library is checked, not resampled). */
export function pcmFromWav(buf: Uint8Array, rate: number): Int16Array {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (o: number) => String.fromCharCode(buf[o]!, buf[o + 1]!, buf[o + 2]!, buf[o + 3]!);
  if (buf.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("not a WAV file");
  let at = 12;
  let format = false;
  while (at + 8 <= buf.length) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      const [channels, hz, bits] = [
        v.getUint16(body + 2, true),
        v.getUint32(body + 4, true),
        v.getUint16(body + 14, true),
      ];
      if (channels !== 1 || hz !== rate || bits !== 16)
        throw new Error(
          `the library must be ${rate} Hz 16-bit mono, not ${hz} Hz ${bits}-bit with ${channels} channels`
        );
      format = true;
    }
    if (id === "data") {
      if (!format) throw new Error("WAV data before its format");
      const out = new Int16Array(Math.min(size, buf.length - body) >> 1);
      for (let i = 0; i < out.length; i++) out[i] = v.getInt16(body + 2 * i, true);
      return out;
    }
    at = body + size + (size & 1);
  }
  throw new Error("WAV without data");
}

function join(a: Int16Array, b: Int16Array): Int16Array {
  const out = new Int16Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/**
 * Lip sync for one stream of speech. `push` hands back the audio it can already match, with one
 * library frame per 40 ms of it, holding back the last moments until the sound after them has
 * arrived; `flush` hands back the rest when the speech ends.
 */
export class Lipsync {
  private pending: Int16Array = new Int16Array(0);
  private before: Int16Array = new Int16Array(0);
  private prev: number | undefined;
  private readonly hop: number;

  constructor(
    private readonly lib: Library,
    private readonly rate: number
  ) {
    this.hop = rate / FPS;
    if (!Number.isInteger(this.hop))
      throw new Error(`lip sync needs a whole number of samples a frame (${rate} Hz)`);
  }

  push(pcm: Int16Array): { pcm: Int16Array; frames: number[] } {
    this.pending = join(this.pending, pcm);
    // a frame is ready when its window and the next frame's window have all their samples
    const ready = Math.floor((this.pending.length - N_FFT / 2) / this.hop - 1.5);
    return ready >= MIN_BLOCK ? this.take(ready) : { pcm: new Int16Array(0), frames: [] };
  }

  flush(): { pcm: Int16Array; frames: number[] } {
    const out = this.take(Math.ceil(this.pending.length / this.hop));
    this.pending = new Int16Array(0);
    this.before = new Int16Array(0);
    this.prev = undefined;
    return out;
  }

  private take(n: number): { pcm: Int16Array; frames: number[] } {
    if (n <= 0) return { pcm: new Int16Array(0), frames: [] };
    const sig = join(this.before, this.pending);
    const frames = pickFrames(
      this.lib,
      this.lib.scale(features(sig, this.before.length, n, this.rate)),
      {
        prev: this.prev,
      }
    );
    this.prev = frames.at(-1);
    const out = this.pending.slice(0, n * this.hop);
    this.before = join(this.before, out).slice(-(N_FFT + 2 * this.hop));
    this.pending = this.pending.slice(n * this.hop);
    return { pcm: out, frames };
  }
}
