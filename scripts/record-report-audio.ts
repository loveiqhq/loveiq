/**
 * Records "Listen to your report": every chapter with words in
 * features/report/server/chapterAudio.ts, once per archetype, read by an AI voice at ElevenLabs
 * into data/report3-audio (the mp3 files and manifest.json, both committed).
 *
 *   npx tsx --env-file-if-exists=.env.local scripts/record-report-audio.ts [options]
 *
 *   --dry-run        list each file and its characters; calls nobody and writes nothing
 *   --only <slug>    one archetype, e.g. --only spark-seeker
 *   --max-chars <n>  stop before the first file that would go over (5000 when it isn't given)
 *
 * ElevenLabs bills by the character. A file whose words haven't changed is skipped, so after a
 * failure or a full budget the same command goes on where it stopped. To record one again with the
 * same words (another voice, a bad take), delete its file first.
 *
 * Reads the key from the environment (or .env.local), never from the command line:
 * ELEVENLABS_API_KEY. Exits with 0 when every file asked for speaks today's words, or after a dry
 * run, and with 1 when one is left, one failed, or the command can't be right.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fromArchetypeSlug, KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import {
  CHAPTERS_WITH_WORDS,
  recordingFile,
  spokenWords,
  wordsHash,
  type Recording,
} from "@features/report/server/chapterAudio";

/** Sarah, the voice Mira speaks with too. A public id, not a secret. */
const VOICE = "EXAVITQu4vr4xnSDxMaL";
const MODEL = "eleven_v4";
const ELEVENLABS = `https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=mp3_44100_64`;
/** What a second of that format weighs: 64 kbit/s, constant. */
const BYTES_PER_SECOND = 8_000;

/** The mp3 of these words. Throws with a reason a person can read. */
async function readAloud(words: string, apiKey: string): Promise<Buffer> {
  const response = await fetch(ELEVENLABS, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({ text: words, model_id: MODEL }),
    signal: AbortSignal.timeout(300_000),
  });
  if (!response.ok) {
    throw new Error(`ElevenLabs answered ${response.status}: ${await response.text()}`);
  }
  const mp3 = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get("content-type");
  if (!type?.startsWith("audio/") || mp3.length < BYTES_PER_SECOND) {
    throw new Error(`ElevenLabs sent no recording (${type}, ${mp3.length} bytes)`);
  }
  return mp3;
}

export async function recordReportAudio(
  argv: string[],
  dir = path.join(process.cwd(), "data/report3-audio")
): Promise<number> {
  const refuse = (why: string) => {
    console.error(`${why}\nNothing was recorded.`);
    return 1;
  };

  let options;
  try {
    options = parseArgs({
      args: argv,
      options: {
        "dry-run": { type: "boolean", default: false },
        only: { type: "string" },
        "max-chars": { type: "string", default: "5000" },
      },
    }).values;
  } catch (err) {
    return refuse((err as Error).message);
  }
  const { "dry-run": dryRun, only } = options;
  const maxChars = Number(options["max-chars"]);
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    return refuse(`--max-chars takes a whole number, not "${options["max-chars"]}".`);
  }
  const archetypes = KNOWN_ARCHETYPES.filter(
    (archetype) => only === undefined || archetype === fromArchetypeSlug(only)
  );
  if (archetypes.length === 0) return refuse(`No archetype has the slug "${only}".`);
  const apiKey = (process.env.ELEVENLABS_API_KEY ?? "").trim();
  if (!dryRun && !apiKey) return refuse("ELEVENLABS_API_KEY isn't set in the environment.");

  const manifestPath = path.join(dir, "manifest.json");
  const manifest = new Map<string, Recording>(
    Object.entries(JSON.parse(await readFile(manifestPath, "utf8")))
  );
  const files = CHAPTERS_WITH_WORDS.flatMap((chapter) =>
    archetypes.map((archetype) => ({
      file: recordingFile(archetype, chapter),
      words: spokenWords(archetype, chapter) ?? "",
    }))
  );

  let recorded = 0;
  let current = 0;
  let left = 0;
  let failed = 0;
  let characters = 0;
  for (const { file, words } of files) {
    const target = path.join(dir, file);
    const say = (what: string) =>
      console.log(`${file}  ${words.length.toLocaleString("en-US")} characters  ${what}`);

    if (manifest.get(file)?.sha256 === wordsHash(words) && existsSync(target)) {
      current += 1;
      say("speaks today's words");
      continue;
    }
    if (left > 0 || characters + words.length > maxChars) {
      left += 1;
      say(`left, over --max-chars ${maxChars}`);
      continue;
    }
    characters += words.length;
    if (dryRun) {
      say("to record");
      continue;
    }
    try {
      const mp3 = await readAloud(words, apiKey);
      await mkdir(path.dirname(target), { recursive: true });
      // The file first, its line in the manifest second: cut off in between, it isn't offered.
      await writeFile(`${target}.part`, mp3);
      await rename(`${target}.part`, target);
      const seconds = Math.round(mp3.length / BYTES_PER_SECOND);
      manifest.set(file, { seconds, sha256: wordsHash(words) });
      await writeFile(manifestPath, `${JSON.stringify(Object.fromEntries(manifest), null, 2)}\n`);
      recorded += 1;
      say(`recorded, ${seconds} seconds`);
    } catch (err) {
      failed += 1;
      // ElevenLabs' answer may quote the key, and so may Node when it can't send it.
      const why = (err as Error).message.replaceAll(apiKey, "[key]").slice(0, 300);
      console.error(`${file}  FAILED: ${why}`);
    }
  }

  if (dryRun) {
    console.log(
      `Dry run: ${files.length - current - left} to record now (${characters.toLocaleString("en-US")} characters), ${left} left over --max-chars ${maxChars}, ${current} already right.`
    );
    return 0;
  }
  console.log(
    current === files.length
      ? `Nothing to record: all ${current} files speak today's words.`
      : `${recorded} recorded, ${current} already right, ${left} left over --max-chars ${maxChars}, ${failed} failed.`
  );
  return left + failed > 0 ? 1 : 0;
}

if (process.argv[1]?.endsWith("record-report-audio.ts")) {
  recordReportAudio(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
