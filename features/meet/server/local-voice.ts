import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * The Mac's own voice, for when ElevenLabs fails mid-call: rougher, but the answer still gets
 * said. macOS "say" writes AIFF and afconvert turns it into the 24 kHz 16-bit mono PCM the page
 * plays, the same format as the ElevenLabs stream. "Samantha" is the Mac's clearest female voice.
 */
export async function localVoice(text: string, voice = "Samantha"): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), "jarvis-say-"));
  try {
    const aiff = join(dir, "s.aiff");
    const wav = join(dir, "s.wav");
    // The text goes in a file (-f), never as an argument: a line starting with "-" could
    // otherwise be read as an option, e.g. "-f <file>" would read a file aloud into the call.
    const txt = join(dir, "s.txt");
    await writeFile(txt, text);
    await run("say", ["-v", voice, "-o", aiff, "-f", txt]).catch(() =>
      run("say", ["-o", aiff, "-f", txt])
    );
    await run("afconvert", ["-f", "WAVE", "-d", "LEI16@24000", "-c", "1", aiff, wav]);
    return pcmOf(await readFile(wav));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The samples of a WAV file: its "data" chunk, wherever afconvert put it. */
function pcmOf(wav: Buffer): Uint8Array {
  for (let at = 12; at + 8 <= wav.length;) {
    const size = wav.readUInt32LE(at + 4);
    if (wav.toString("ascii", at, at + 4) === "data")
      return new Uint8Array(wav.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  return new Uint8Array();
}
