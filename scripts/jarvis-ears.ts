/**
 * The program behind Jarvis's own ears (features/meet/server/ears.ts starts it in a sandbox without
 * network access): sound in on stdin, one JSON line out for each sentence. It keeps nothing.
 *
 *   tsx scripts/jarvis-ears.ts <folder with the model and its runtime>
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createCutter } from "@features/meet/server/ears";

interface Model {
  transcribe(
    pcm: Float32Array,
    o: { language: string; vocabulary: string[] }
  ): Promise<{ text?: string }>;
}

/** Bosnian is read as Croatian: with "bs" the model wrote his name right in 6 of 15 clips, with "hr" in 12. */
const LANGUAGE: Record<string, string> = { en: "en", de: "de", bs: "hr" };

async function main() {
  const folder = process.argv[2]!;
  const entry = join(folder, "node_modules", "transcribe-cpp", "dist", "index.js");
  const { TranscribeModel } = (await import(pathToFileURL(entry).href)) as {
    TranscribeModel: { load(file: string): Promise<Model> };
  };
  const say = (m: object) => process.stdout.write(JSON.stringify(m) + "\n");
  const began = Date.now();
  const model = await TranscribeModel.load(join(folder, "turbo-q8.gguf"));
  // the first run compiles the model's GPU code: done on silence, before anyone speaks
  await model.transcribe(new Float32Array(16_000), { language: "en", vocabulary: ["Jarvis"] });
  say({ ready: Date.now() - began });

  const cutter = createCutter();
  let language = "en";
  let work: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const hear = (part: { pcm: Int16Array; from: number; to: number }) => {
    // behind by three sentences: the oldest news is no use in a live call
    if (waiting >= 3) return;
    waiting++;
    const lang = LANGUAGE[language] ?? "en";
    const vocabulary = lang === "hr" ? ["Jarvis", "Džarvis"] : ["Jarvis"];
    work = work.then(async () => {
      const t = Date.now();
      const sound = Float32Array.from(part.pcm, (s) => s / 32768);
      const r = await model.transcribe(sound, { language: lang, vocabulary }).catch(() => null);
      waiting--;
      const text = r?.text?.trim();
      if (text) say({ text, from: part.from, to: part.to, ms: Date.now() - t });
    });
  };

  let buf = Buffer.alloc(0);
  for await (const d of process.stdin) {
    buf = Buffer.concat([buf, d as Buffer]);
    while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32LE(1)) {
      const kind = buf.readUInt8(0);
      const body = buf.subarray(5, 5 + buf.readUInt32LE(1));
      buf = buf.subarray(5 + body.length);
      if (kind === 1) language = (JSON.parse(body.toString()) as { language: string }).language;
      else {
        const copy = new Int16Array(body.length >> 1);
        for (let i = 0; i < copy.length; i++) copy[i] = body.readInt16LE(2 * i);
        for (const part of cutter.push(copy)) hear(part);
      }
    }
  }
  await work;
}

main().catch((err: unknown) => {
  console.error(String(err).slice(0, 300));
  process.exit(1);
});
