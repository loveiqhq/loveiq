import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The recordings this test says exist; the page's words, which it can edit. */
const recorded = vi.hoisted(() => ({}) as Record<string, { seconds: number; sha256: string }>);
const copy = vi.hoisted(() => ({ edit: (text: string) => text }));
vi.mock("@/data/report3-audio/manifest.json", () => ({ default: recorded }));
vi.mock("@/data/report3-summary", async (importActual) => {
  const actual = await importActual<typeof import("@/data/report3-summary")>();
  return {
    ...actual,
    buildSummary: (...args: Parameters<typeof actual.buildSummary>) => {
      const summary = actual.buildSummary(...args);
      return (
        summary && {
          ...summary,
          paragraphs: summary.paragraphs.map((runs) =>
            runs.map((run) => ({ ...run, text: copy.edit(run.text) }))
          ),
        }
      );
    },
  };
});
const switchedOn = vi.hoisted(() => vi.fn());
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: (key: string, whenMissing: boolean) =>
    Promise.resolve(key === "report_listen" ? switchedOn() : whenMissing),
}));

import { buildSummary } from "@/data/report3-summary";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import {
  CHAPTERS_WITH_WORDS,
  listenableChapters,
  recordingFile,
  speakable,
  spokenWords,
  wordsHash,
} from "@features/report/server/chapterAudio";

const [CHAPTER] = CHAPTERS_WITH_WORDS as [string];
const record = (archetype: string, seconds = 131) => {
  recorded[recordingFile(archetype, CHAPTER)] = {
    seconds,
    sha256: wordsHash(spokenWords(archetype, CHAPTER)!),
  };
};
const everything = () => true;

beforeEach(() => {
  for (const file of Object.keys(recorded)) delete recorded[file];
  copy.edit = (text) => text;
  switchedOn.mockReturnValue(true);
});

describe("a chapter can be listened to only while its recording speaks today's words", () => {
  it("is offered with its length once it is recorded, and only for that archetype", async () => {
    record("Spark Seeker");
    expect(await listenableChapters("Spark Seeker", everything)).toEqual({ [CHAPTER]: 131 });
    expect(await listenableChapters("Tender Devotee", everything)).toBeUndefined();
  });

  it("loses its offer when a word of it is edited, and gets it back once recorded again", async () => {
    record("Spark Seeker");
    copy.edit = (text) => text.replace("playful", "gentle");
    expect(await listenableChapters("Spark Seeker", everything)).toBeUndefined();
    record("Spark Seeker", 140);
    expect(await listenableChapters("Spark Seeker", everything)).toEqual({ [CHAPTER]: 140 });
  });

  it("is never offered to a reader who may not read it in full", async () => {
    record("Spark Seeker");
    expect(await listenableChapters("Spark Seeker", (id) => id !== CHAPTER)).toBeUndefined();
  });

  it("is offered to nobody while the switch is off", async () => {
    record("Spark Seeker");
    switchedOn.mockReturnValue(false);
    expect(await listenableChapters("Spark Seeker", everything)).toBeUndefined();
  });
});

describe("the words a recording speaks", () => {
  it("turns headings and list items into sentences, says and for &, and drops stray symbols", () => {
    expect(
      speakable([
        "Love &amp; Lust & Play",
        " • feeling   wanted",
        "Why does it matter?",
        "They call it “the spark.”",
        "A slow start — then more*",
        "→",
      ])
    ).toBe(
      [
        "Love and Lust and Play.",
        "feeling wanted.",
        "Why does it matter?",
        "They call it “the spark.”",
        "A slow start, then more.",
      ].join("\n\n")
    );
  });

  it.each(KNOWN_ARCHETYPES)("are %s's whole chapter, as a reader who has paid reads it", (name) => {
    const [heading, ...paragraphs] = spokenWords(name, "summary")!.split("\n\n");
    expect(heading).toBe(`Summary of the ${name}.`);
    const page = buildSummary(name)!;
    expect(paragraphs).toEqual([
      ...page.paragraphs.map((runs) => runs.map((run) => run.text).join("")),
      ...(page.closer ? [page.closer] : []),
    ]);
  });

  it("are none for an archetype or a chapter nobody wrote", () => {
    expect(spokenWords("Nobody", "summary")).toBeNull();
    expect(spokenWords("Spark Seeker", "constructor")).toBeNull();
  });
});

/** What is in the repository: every file is listed, every listed file is there and in its place. */
describe("the recordings in the repository", () => {
  const dir = path.join(process.cwd(), "data/report3-audio");

  it("match the manifest, file for file", async () => {
    const { default: manifest } = await vi.importActual<{ default: typeof recorded }>(
      "@/data/report3-audio/manifest.json"
    );
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".mp3")
    );
    expect(Object.keys(manifest).sort()).toEqual(files.sort());
    const possible = KNOWN_ARCHETYPES.flatMap((name) =>
      CHAPTERS_WITH_WORDS.map((id) => recordingFile(name, id))
    );
    expect(possible).toEqual(expect.arrayContaining(files));
    for (const { seconds, sha256 } of Object.values(manifest)) {
      expect(seconds).toBeGreaterThan(0);
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("are nowhere public, and travel with their route in the production build", async () => {
    expect(existsSync(path.join(process.cwd(), "public/report3-audio"))).toBe(false);
    const { default: config } = (await import("@/next.config.js")) as {
      default: { outputFileTracingIncludes: Record<string, string[]> };
    };
    expect(config.outputFileTracingIncludes["/api/report/audio"]).toEqual([
      "./data/report3-audio/**",
    ]);
  });
});
