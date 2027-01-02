import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Jarvis's own ears (2 Jan 2027): a second opinion on what Meet's captions wrote. They spell his name
 * a new way almost every call ("džordvis", "Chavez"), so a question to him went unanswered about every
 * second night. Whisper large-v3-turbo hears it in 78 of 78 English, 12 of 12 German and 15 of 15
 * Bosnian test clips, and in none of the 73 clips without it.
 *
 * NO SOUND IS KEPT, AND NONE LEAVES THE MAC. It goes from the call's page to a child process, is cut
 * into sentences in memory, becomes text there and is dropped. The child runs in a sandbox without
 * network access and never writes a file. The tile's promise ("no audio") rests on this.
 *
 * The model and its runtime are installed only where the bot runs (AGENT_README, "His own ears").
 * Without them he listens through the captions alone, as before.
 */

/** What the page sends: 16 kHz, mono, 16 bit. */
export const EARS_RATE = 16_000;
const FRAME = 480; // 30 ms
/** Louder than this is somebody speaking: Meet has already taken a room's noise out. */
const SPEECH = 0.012;
/** A sentence is over after this much quiet. */
const QUIET_FRAMES = 12; // 360 ms
/** What came just before the first loud frame: a soft first sound belongs to the word. */
const LEAD_FRAMES = 8; // 240 ms
const MIN_LOUD_FRAMES = 6; // 180 ms: shorter is a click or a cough
/** A longer speech is cut here; the model reads 30 s at most. */
const MAX_FRAMES = 600; // 18 s

/**
 * Cuts a stream of sound into sentences. `push` takes any number of samples and returns what ended in
 * them, each with the sample it began and ended at, counted from the start.
 *
 * ponytail: loudness alone. A noisy room through a bad microphone would need a voice model (Silero comes
 * with the runtime).
 */
export function createCutter() {
  let rest = new Int16Array(0);
  let frames: Int16Array[] = [];
  let loud = 0;
  let quiet = 0;
  let speaking = false;
  let at = 0;
  const cut = () => {
    const pcm = new Int16Array(frames.length * FRAME);
    frames.forEach((f, i) => pcm.set(f, i * FRAME));
    const done = { pcm, from: at - pcm.length, to: at - quiet * FRAME };
    const enough = loud >= MIN_LOUD_FRAMES;
    frames = [];
    loud = quiet = 0;
    speaking = false;
    return enough ? [done] : [];
  };
  return {
    push(samples: Int16Array): { pcm: Int16Array; from: number; to: number }[] {
      const all = new Int16Array(rest.length + samples.length);
      all.set(rest);
      all.set(samples, rest.length);
      const out: { pcm: Int16Array; from: number; to: number }[] = [];
      let i = 0;
      for (; i + FRAME <= all.length; i += FRAME) {
        const frame = all.slice(i, i + FRAME);
        let sum = 0;
        for (const s of frame) sum += (s / 32768) ** 2;
        const isLoud = Math.sqrt(sum / FRAME) > SPEECH;
        at += FRAME;
        frames.push(frame);
        if (isLoud) {
          speaking = true;
          loud++;
          quiet = 0;
        } else if (speaking) quiet++;
        else if (frames.length > LEAD_FRAMES) frames.shift();
        if (speaking && (quiet >= QUIET_FRAMES || frames.length >= MAX_FRAMES)) out.push(...cut());
      }
      rest = all.slice(i);
      return out;
    },
  };
}

/** Whisper's ways to write "Džarvis" that no one is called: "Varvis, stani." (3 of 15 clips, 2 Jan). */
const MISHEARD =
  /^(\s*(?:(?:hey|hej|hi|ok(?:ay)?|hallo|zdravo)[\s,]+)?)(?:varvis|barvis|yarvis|jarvi|javis)\b/i;
export const heardName = (text: string) => text.replace(MISHEARD, "$1Jarvis");

/** Silence and noise make the model write one of these (its training data is full of subtitles). */
const MADE_UP =
  /^\W*(?:thank(?:s| you)(?: (?:so much|very much))?(?: for watching)?|you|bye|untertitel.*|hvala(?: što pratite)?.*|titlovi.*|subtitles? by.*|www\..*|\[.*\]|\(.*\))\W*$/i;
export const isMadeUp = (text: string) => MADE_UP.test(text);

export interface Heard {
  text: string;
  /** When it was said, on our clock. */
  startedAt: number;
  endedAt: number;
  /** How long the model took. */
  ms: number;
}

const FOLDER = (dir: string) => join(dir, "ears");
export const earsInstalled = (dir: string) =>
  existsSync(join(FOLDER(dir), "node_modules", "transcribe-cpp")) &&
  existsSync(join(FOLDER(dir), "turbo-q8.gguf"));

/** Starts the child. `dir`: the bot's folder (~/jarvis-meet). */
export function createEars(o: {
  dir: string;
  onHeard: (h: Heard) => void;
  log: (event: { type: string; [k: string]: unknown }) => void;
  now?: () => number;
}) {
  const now = o.now ?? Date.now;
  let child: ChildProcessWithoutNullStreams | null = null;
  let falls = 0;
  let language = "en";
  /** Our clock at sample 0 of this child: each push says when its last sample was heard. */
  let zero = 0;
  let sent = 0;

  function start() {
    const c = spawn(
      "sandbox-exec",
      [
        "-p",
        '(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "/dev") (subpath (param "TMP")))',
        "-D",
        `TMP=${process.env.TMPDIR ?? "/tmp"}`,
        process.execPath,
        "--import",
        "tsx",
        join(o.dir, "scripts", "jarvis-ears.ts"),
        FOLDER(o.dir),
      ],
      { cwd: o.dir, stdio: ["pipe", "pipe", "pipe"] }
    );
    child = c;
    sent = 0;
    let buf = "";
    c.stdout.setEncoding("utf8");
    c.stdout.on("data", (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          const m = JSON.parse(line) as {
            ready?: number;
            text?: string;
            from: number;
            to: number;
            ms: number;
          };
          if (m.ready !== undefined) o.log({ type: "ears", ready: m.ready });
          else if (m.text && !isMadeUp(m.text))
            o.onHeard({
              text: heardName(m.text),
              startedAt: zero + (m.from / EARS_RATE) * 1000,
              endedAt: zero + (m.to / EARS_RATE) * 1000,
              ms: m.ms,
            });
        } catch {
          // not one of ours
        }
      }
    });
    let complaint = "";
    c.stderr.on("data", (d: Buffer) => (complaint = (complaint + d.toString()).slice(-300)));
    c.stdin.on("error", () => {});
    c.on("close", (code) => {
      if (child !== c) return;
      child = null;
      o.log({ type: "ears_down", code, error: complaint.trim().slice(-200) });
      // twice at most: then the captions have to do, as before
      if (++falls <= 2) start();
    });
    tell({ language });
  }

  /** One message: its kind, its length, then the bytes. */
  function send(kind: number, body: Buffer) {
    if (!child?.stdin.writable) return;
    const head = Buffer.alloc(5);
    head.writeUInt8(kind, 0);
    head.writeUInt32LE(body.length, 1);
    child.stdin.write(Buffer.concat([head, body]));
  }
  const tell = (m: object) => send(1, Buffer.from(JSON.stringify(m)));

  start();
  return {
    /** Sound the page just heard. */
    push(pcm: Buffer) {
      const samples = pcm.length >> 1;
      // the clock is set by the newest sound, so a pause of the page doesn't shift what follows
      sent += samples;
      zero = now() - (sent / EARS_RATE) * 1000;
      send(0, pcm);
    },
    setLanguage(l: string) {
      language = l;
      tell({ language });
    },
    close() {
      const c = child;
      child = null;
      c?.kill("SIGTERM");
    },
  };
}
