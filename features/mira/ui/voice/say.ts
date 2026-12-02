/**
 * Mira's voice out (Eman, 29 Nov 2026: "horrible and robotic, we must make it feel natural and
 * REAL"). Three tiers, chosen per session, each a Backend that says one sentence at a time:
 *
 *   1. "server": ElevenLabs through our own route (POST /api/mira/voice/speak), used when the
 *      route answers { ready: true } (signed in, key set, adult). It sends Mira's reply text to
 *      another company, so the route is OFF until the team sets ELEVENLABS_API_KEY.
 *   2. "phonon": an open voice model that runs in this browser (phonon-tts, English only, about
 *      65 MB fetched once from Hugging Face and cached). Nothing leaves the device. Loaded on
 *      the first Talk; a failure, a timeout or a device too slow for real time drops to 3.
 *   3. "device": the browser's own speechSynthesis (speech.ts pickVoice, voices on the device
 *      only). The last resort, and the only one for languages the others don't speak.
 *
 * The Speaker pipelines sentence by sentence: `prefetch(next)` starts fetching or generating a
 * sentence while the one before it plays, and `speak` resolves when its sentence has been heard.
 */
import { getCsrfToken } from "@shared/http/csrf-client";
import { pickVoice } from "./speech";

export type Engine = "server" | "phonon" | "device";

/** One way of saying a sentence. */
export interface Backend {
  name: Engine;
  /** Start fetching or generating a sentence that will be said next. */
  prefetch?(sentence: string): void;
  /** Says it; resolves when it has been heard (or was stopped), rejects when it can't be said. */
  play(sentence: string): Promise<void>;
  /** Silences at once, and settles a pending play. */
  stop(): void;
  /** False while this backend can't say anything (a device with no voice). */
  usable?(): boolean;
  /** After a play: it can't keep up with real time, so the next tier takes over. */
  slow?(): boolean;
  close?(): void;
}

/** A tier makes its backend once; null (or a throw) means it is not possible on this device. */
export interface Tier {
  name: Engine;
  /** Making it takes long (a model download): the panel says "Getting Mira's voice ready". */
  loads?: boolean;
  make(): Promise<Backend | null>;
}

export interface Speaker {
  /** Picks the tier to use (the server's readiness check, the model's load); the engine, or null. */
  prepare(): Promise<Engine | null>;
  /** The engine in use now; while a tier is still being made, the one expected. Null: none can speak. */
  engine(): Engine | null;
  /** A tier is being made (the model downloads). */
  loading(): boolean;
  prefetch(sentence: string): void;
  /** Resolves when the sentence has been heard, or silenced by stop(). Never rejects. */
  speak(sentence: string): Promise<void>;
  /** Barge-in: silence at once. */
  stop(): void;
  /** The session is over: free the audio. */
  close(): void;
}

/**
 * Walks the tiers in order. A tier that can't be made, can't speak, throws or is too slow is
 * left for the next, for the rest of the session; the last tier is never left.
 */
export function createSpeaker(tiers: readonly Tier[], onChange: () => void = () => {}): Speaker {
  const last = tiers.length - 1;
  const ready: (Backend | null | undefined)[] = [];
  const making: (Promise<Backend | null> | undefined)[] = [];
  let at = 0;
  let epoch = 0;
  let loadingNow = false;
  const usable = (b: Backend | null | undefined): b is Backend => !!b && b.usable?.() !== false;

  function make(i: number): Promise<Backend | null> {
    making[i] ??= (async () => {
      const tier = tiers[i]!;
      if (tier.loads) {
        loadingNow = true;
        onChange();
      }
      try {
        return await tier.make();
      } catch {
        return null;
      } finally {
        if (tier.loads) loadingNow = false;
      }
    })().then((b) => {
      ready[i] = b;
      onChange();
      return b;
    });
    return making[i]!;
  }

  /** The backend to use now (waiting for its tier to be made), skipping tiers that can't speak. */
  async function pick(my?: number): Promise<[Backend, number] | null> {
    for (;;) {
      const i = at;
      const b = ready[i] !== undefined ? ready[i] : await make(i);
      if (my !== undefined && my !== epoch) return null;
      if (usable(b)) return [b, i];
      if (i >= last) return null;
      at = Math.max(at, i + 1);
    }
  }

  return {
    async prepare() {
      const picked = await pick();
      onChange();
      return picked ? picked[0].name : null;
    },
    engine() {
      for (let i = at; i <= last; i++) {
        const b = ready[i];
        if (b === undefined) return tiers[i]!.name;
        if (usable(b)) return b.name;
      }
      return null;
    },
    loading: () => loadingNow,
    prefetch(sentence) {
      const b = ready[at];
      if (usable(b)) b.prefetch?.(sentence);
    },
    async speak(sentence) {
      const my = epoch;
      for (;;) {
        const picked = await pick(my);
        if (!picked) return;
        const [b, i] = picked;
        try {
          await b.play(sentence);
        } catch {
          if (my !== epoch || i >= last) return;
          at = Math.max(at, i + 1); // it failed: this sentence goes to the next tier
          onChange();
          continue;
        }
        if (my === epoch && i < last && b.slow?.()) {
          at = Math.max(at, i + 1);
          onChange();
        }
        return;
      }
    },
    stop() {
      epoch++;
      for (const b of ready) b?.stop();
    },
    close() {
      epoch++;
      for (const b of ready) {
        b?.stop();
        b?.close?.();
      }
    },
  };
}

// ---- tier 1: the server's voice ----------------------------------------------------------------

export const SPEAK_ROUTE = "/api/mira/voice/speak";
/**
 * A silent clip (a WAV, base64): playing it inside the Talk tap lets iOS play this element later,
 * unprompted. Played from a blob: URL, as the page's media-src allows blob: and not data:.
 */
const SILENCE = "UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

export function serverTier(lang: string): Tier {
  return {
    name: "server",
    async make() {
      if (typeof Audio === "undefined") return null;
      const el = new Audio();
      const silence = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(SILENCE), (c) => c.charCodeAt(0))], { type: "audio/wav" })
      );
      el.src = silence; // in the tap's own turn, before any await
      void el
        .play()
        .catch(() => {})
        .finally(() => URL.revokeObjectURL(silence));
      const post = (text: string, previous: string | undefined, signal?: AbortSignal) =>
        fetch(SPEAK_ROUTE, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
          body: JSON.stringify({ text, lang, ...(previous ? { previous } : {}) }),
          credentials: "same-origin",
          signal,
        });
      try {
        const res = await post("", undefined);
        const body = res.ok ? ((await res.json().catch(() => null)) as { ready?: boolean }) : null;
        if (body?.ready !== true) return null; // signed out, switched off, under 18, over budget
      } catch {
        return null;
      }

      let abort = new AbortController();
      let lastAsked: string | undefined;
      const cache = new Map<string, Promise<Blob>>();
      const fetchAudio = (sentence: string) => {
        let hit = cache.get(sentence);
        if (!hit) {
          const signal = abort.signal;
          hit = post(sentence, lastAsked, signal).then((res) => {
            const type = res.headers?.get("content-type") ?? "";
            if (!res.ok || !type.includes("audio")) throw new Error("no audio");
            return res.blob();
          });
          hit.catch(() => cache.delete(sentence));
          cache.set(sentence, hit);
          lastAsked = sentence;
        }
        return hit;
      };
      let finish: (() => void) | null = null;
      return {
        name: "server" as const,
        prefetch: (s) => void fetchAudio(s).catch(() => {}),
        async play(sentence) {
          const blob = await fetchAudio(sentence);
          cache.delete(sentence);
          if (abort.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          try {
            await new Promise<void>((resolve, reject) => {
              finish = resolve;
              el.onended = () => resolve();
              el.onerror = () => reject(new Error("audio"));
              el.src = url;
              el.play().catch(reject);
            });
          } finally {
            finish = null;
            URL.revokeObjectURL(url);
          }
        },
        stop() {
          abort.abort();
          abort = new AbortController();
          cache.clear();
          lastAsked = undefined;
          el.pause();
          finish?.();
        },
        close() {
          el.removeAttribute("src");
        },
      };
    },
  };
}

// ---- tier 2: Phonon, on the device -------------------------------------------------------------

/** The longest Mira waits for the voice model to load before using the device's own voice. */
export const PHONON_LOAD_MS = 30_000;
/** First audio later than this, or generating slower than playing, drops Phonon (tier 3 follows). */
const SLOW_FIRST_AUDIO_MS = 4000;
const FRAME_MS = 80;

type Job = { chunks: Float32Array[]; done: boolean; error: unknown; wake: (() => void) | null };
/**
 * phonon-tts is served from our own origin (scripts/copy-phonon.mjs copies it to public/phonon at
 * install) and imported at run time, never by the bundler: bundling it hangs Turbopack's build.
 */
const PHONON_URL = "/phonon/index.js";
type PhononModule = typeof import("phonon-tts");

/** `load` is replaceable so a test needn't download a model. */
export function phononTier(
  lang: string,
  ctx: AudioContext | null,
  load: () => Promise<PhononModule> = () =>
    import(
      /* turbopackIgnore: true */ /* webpackIgnore: true */ PHONON_URL
    ) as Promise<PhononModule>
): Tier {
  return {
    name: "phonon",
    loads: true,
    async make() {
      if (!ctx || !/^en(-|$)/i.test(lang)) return null; // English only (the German model is non-commercial)
      const { PhononTTS } = await load();
      const loading = PhononTTS.load({ lang: "en", threads: 1 }); // no cross-origin isolation
      const timeout = new Promise<null>((r) => setTimeout(() => r(null), PHONON_LOAD_MS));
      const tts = await Promise.race([loading, timeout]);
      if (!tts) {
        void loading.then((late) => late.dispose()).catch(() => {});
        return null;
      }
      const model = tts; // narrowed, for the closures below
      let jobs = new Map<string, Job>();
      let abort = new AbortController();
      let nextAt = 0;
      let tooSlow = false;
      const sources = new Set<AudioBufferSourceNode>();
      let finish: (() => void) | null = null;

      function start(sentence: string): Job {
        const job: Job = { chunks: [], done: false, error: null, wake: null };
        jobs.set(sentence, job);
        const stream = model.stream(sentence, { signal: abort.signal });
        void (async () => {
          try {
            for await (const pcm of stream) {
              job.chunks.push(pcm);
              job.wake?.();
            }
            const stats = await stream.done;
            if (
              (stats.stepMs?.avg ?? 0) > FRAME_MS ||
              (stats.firstAudioMs ?? 0) > SLOW_FIRST_AUDIO_MS
            )
              tooSlow = true;
          } catch (error) {
            job.error = error;
          }
          job.done = true;
          job.wake?.();
        })();
        return job;
      }

      return {
        name: "phonon" as const,
        slow: () => tooSlow,
        prefetch(sentence) {
          if (!jobs.has(sentence)) start(sentence);
        },
        async play(sentence) {
          const job = jobs.get(sentence) ?? start(sentence);
          jobs.delete(sentence);
          const signal = abort.signal;
          await ctx.resume();
          let at = Math.max(nextAt, ctx.currentTime + 0.03);
          let i = 0;
          while (!signal.aborted) {
            const pcm = job.chunks[i];
            if (pcm) {
              i++;
              const buffer = ctx.createBuffer(1, pcm.length, model.sampleRate);
              buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(ctx.destination);
              at = Math.max(at, ctx.currentTime + 0.01); // generation fell behind: no past start
              source.start(at);
              at += buffer.duration;
              sources.add(source);
              source.onended = () => sources.delete(source);
            } else if (job.done) break;
            else await new Promise<void>((wake) => (job.wake = wake));
          }
          if (signal.aborted) return;
          if (job.error && i === 0) throw job.error;
          nextAt = at;
          // Resolved a moment before the end, so the next sentence is scheduled flush against it.
          const wait = Math.max(0, (at - ctx.currentTime) * 1000 - 60);
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, wait);
            finish = () => {
              clearTimeout(timer);
              resolve();
            };
          });
          finish = null;
        },
        stop() {
          abort.abort();
          abort = new AbortController();
          jobs = new Map();
          for (const s of sources) {
            try {
              s.stop();
            } catch {
              // Not started yet.
            }
          }
          sources.clear();
          nextAt = 0;
          finish?.();
        },
        close() {
          model.dispose();
        },
      };
    },
  };
}

// ---- tier 3: the device's own voice ------------------------------------------------------------

/** Some browsers never say an utterance has ended: move on after its time. */
const watchdogMs = (s: string) => 2500 + s.split(/\s+/).length * 550;

export function deviceTier(lang: string): Tier {
  return {
    name: "device",
    async make() {
      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (!synth) return null;
      let fresh = true;
      let finish: (() => void) | null = null;
      return {
        name: "device" as const,
        // Read at speak time: Chrome loads its voices late.
        usable: () => pickVoice(synth.getVoices(), lang) !== null,
        play(sentence) {
          const voice = pickVoice(synth.getVoices(), lang);
          if (!voice) return Promise.reject(new Error("no voice"));
          if (fresh) {
            synth.cancel(); // the silent unlocking word, and anything left over
            fresh = false;
          }
          return new Promise<void>((resolve) => {
            const u = new SpeechSynthesisUtterance(sentence);
            u.voice = voice;
            u.lang = voice.lang;
            u.rate = 0.96;
            let timer: ReturnType<typeof setTimeout> | undefined;
            const done = () => {
              clearTimeout(timer);
              finish = null;
              resolve();
            };
            finish = done;
            u.onend = done;
            u.onerror = done;
            timer = setTimeout(done, watchdogMs(sentence));
            synth.speak(u);
          });
        },
        stop() {
          try {
            synth.cancel();
          } catch {
            // Nothing to stop.
          }
          fresh = true;
          finish?.();
        },
      };
    },
  };
}

/**
 * The real three tiers for a session. Call inside the Talk tap: the audio element and the audio
 * context are unlocked there, which iOS needs before it plays anything later.
 */
export function defaultSpeaker(lang: string, onChange?: () => void): Speaker {
  const Ctx =
    typeof window === "undefined"
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  let ctx: AudioContext | null = null;
  if (Ctx && typeof Worker !== "undefined" && /^en(-|$)/i.test(lang)) {
    try {
      ctx = new Ctx();
      void ctx.resume().catch(() => {});
    } catch {
      ctx = null;
    }
  }
  const speaker = createSpeaker(
    [serverTier(lang), phononTier(lang, ctx), deviceTier(lang)],
    onChange
  );
  return {
    ...speaker,
    close() {
      speaker.close();
      void ctx?.close().catch(() => {});
    },
  };
}
