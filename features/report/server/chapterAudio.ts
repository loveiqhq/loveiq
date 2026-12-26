import { createHash } from "node:crypto";
import type { Report3Run } from "@/data/report3-archetype-page";
import manifest from "@/data/report3-audio/manifest.json";
import { buildSummary } from "@/data/report3-summary";
import { toArchetypeSlug } from "@features/report/server/archetypeSlug";
import { isFeatureEnabled } from "@shared/flags/system-flags";

/**
 * "Listen to your report": a chapter read aloud by an AI voice, recorded once per archetype into
 * data/report3-audio by scripts/record-report-audio.ts, and sent by /api/report/audio alone.
 *
 * Server-only: it reads the paid copy.
 */

const textOf = (runs: readonly Report3Run[]): string => runs.map((run) => run.text).join("");

/**
 * What each chapter says aloud, line by line, as a reader who has paid reads it. The only place
 * that knows a chapter by name: give a chapter its lines here and record it, and the payload, the
 * route, the page and the tracking follow the recording.
 */
const LINES = new Map<string, (archetype: string) => string[] | null>([
  [
    "summary",
    (archetype) => {
      const summary = buildSummary(archetype);
      return (
        summary && [
          `Summary of the ${archetype}`,
          ...summary.paragraphs.map(textOf),
          summary.closer ?? "",
        ]
      );
    },
  ],
]);

export const CHAPTERS_WITH_WORDS: readonly string[] = [...LINES.keys()];

/**
 * Lines as a voice reads them well: each a sentence, "and" for "&", a comma for a dash, and no
 * symbol it would stumble on.
 */
export const speakable = (lines: readonly string[]): string =>
  lines
    .map((line) =>
      line
        .replace(/&(amp;)?/g, " and ")
        .replace(/\s*[–—]\s*/g, ", ")
        .replace(/[^\p{L}\p{N}\s.,:;!?'"’“”()%€-]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean)
    .map((line) => (/[.!?:]["”’)]*$/.test(line) ? line : `${line}.`))
    .join("\n\n");

/** The words a chapter's recording speaks, or null where nobody wrote any. */
export function spokenWords(archetype: string, sectionId: string): string | null {
  const lines = LINES.get(sectionId)?.(archetype);
  return lines ? speakable(lines) : null;
}

export const wordsHash = (words: string): string =>
  createHash("sha256").update(words).digest("hex");

/** A recording's place in data/report3-audio, and its key in the manifest there. */
export const recordingFile = (archetype: string, sectionId: string): string =>
  `${toArchetypeSlug(archetype)}/${sectionId}.mp3`;

export interface Recording {
  seconds: number;
  /** Of the words it speaks (wordsHash). */
  sha256: string;
}

const RECORDINGS: Readonly<Record<string, Recording>> = manifest;

/**
 * A chapter's recording while it speaks the page's words of today. A chapter edited since has
 * none until it is recorded again: nobody hears one text and reads another.
 */
export function currentRecording(
  archetype: string,
  sectionId: string
): { file: string; seconds: number } | null {
  const words = spokenWords(archetype, sectionId);
  if (!words) return null;
  const file = recordingFile(archetype, sectionId);
  const recording = new Map(Object.entries(RECORDINGS)).get(file);
  return recording?.sha256 === wordsHash(words) ? { file, seconds: recording.seconds } : null;
}

/**
 * The chapters this reader can listen to, each with its length in seconds. Undefined for none,
 * so the page's payload then holds no key and a locked reader no hint.
 */
export async function listenableChapters(
  archetype: string,
  mayRead: (sectionId: string) => boolean
): Promise<Record<string, number> | undefined> {
  if (!(await isFeatureEnabled("report_listen", false))) return undefined;
  const chapters = CHAPTERS_WITH_WORDS.filter(mayRead).flatMap((sectionId) => {
    const recording = currentRecording(archetype, sectionId);
    return recording ? [[sectionId, recording.seconds] as const] : [];
  });
  return chapters.length > 0 ? Object.fromEntries(chapters) : undefined;
}
