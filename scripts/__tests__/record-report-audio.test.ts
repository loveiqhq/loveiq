import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordReportAudio } from "@/scripts/record-report-audio";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import {
  CHAPTERS_WITH_WORDS,
  recordingFile,
  spokenWords,
  wordsHash,
} from "@features/report/server/chapterAudio";

/** scripts/record-report-audio.ts, with ElevenLabs made up: no test here calls or pays anybody. */

const KEY = "made-up-key";
const FILES = CHAPTERS_WITH_WORDS.flatMap((chapter) =>
  KNOWN_ARCHETYPES.map((archetype) => ({
    file: recordingFile(archetype, chapter),
    words: spokenWords(archetype, chapter)!,
  }))
);
const [first, second, third] = FILES as [(typeof FILES)[0], (typeof FILES)[0], (typeof FILES)[0]];
const EVERYTHING = ["--max-chars", "1000000"];

const mockFetch = vi.fn();
let dir: string;
let printed: string[];

const spoken = () => mockFetch.mock.calls.map(([, init]) => JSON.parse(init.body).text as string);
const manifest = () => JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
/** Three seconds of the format asked for, 64 kbit/s. */
const mp3 = () =>
  new Response(new Uint8Array(24_000), { headers: { "content-type": "audio/mpeg" } });
const refusal = (status: number) => Response.json({ detail: "quota_exceeded" }, { status });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "record-report-audio-"));
  writeFileSync(path.join(dir, "manifest.json"), "{}\n");
  printed = [];
  for (const method of ["log", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((line) => void printed.push(String(line)));
  }
  mockFetch.mockReset().mockImplementation(async () => mp3());
  vi.stubGlobal("fetch", mockFetch);
  vi.stubEnv("ELEVENLABS_API_KEY", KEY);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true });
});

describe("recording the report's chapters", () => {
  it("records every chapter that has words, for all fourteen archetypes, once", async () => {
    expect(await recordReportAudio(EVERYTHING, dir)).toBe(0);
    expect(spoken()).toEqual(FILES.map(({ words }) => words));
    expect(manifest()).toEqual(
      Object.fromEntries(
        FILES.map(({ file, words }) => [file, { seconds: 3, sha256: wordsHash(words) }])
      )
    );
    expect(FILES.every(({ file }) => existsSync(path.join(dir, file)))).toBe(true);

    mockFetch.mockClear();
    expect(await recordReportAudio(EVERYTHING, dir)).toBe(0);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(printed.at(-1)).toContain("Nothing to record");
  });

  it("records again what was edited, and what lost its file", async () => {
    await recordReportAudio(EVERYTHING, dir);
    mockFetch.mockClear();
    const edited = manifest();
    edited[second.file].sha256 = wordsHash("what the page said last week");
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(edited));
    rmSync(path.join(dir, third.file));

    expect(await recordReportAudio(EVERYTHING, dir)).toBe(0);
    expect(spoken()).toEqual([second.words, third.words]);
    expect(manifest()[second.file].sha256).toBe(wordsHash(second.words));
  });

  it("sends the key in its header, and shows it nowhere", async () => {
    mockFetch.mockResolvedValueOnce(new Response(`no such key: ${KEY}`, { status: 401 }));
    await recordReportAudio(EVERYTHING, dir);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toMatch(
      /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/\w+\?output_format=mp3_44100_64$/
    );
    expect(init.method).toBe("POST");
    expect(init.headers["xi-api-key"]).toBe(KEY);
    expect(init.body).not.toContain(KEY);
    expect(printed.join("\n")).toContain("401");
    expect(printed.join("\n")).not.toContain(KEY);
  });

  it("doesn't show a key Node refuses to send either", async () => {
    // Node's own error quotes the header it finds invalid.
    vi.stubEnv("ELEVENLABS_API_KEY", "made-up\nkey\n");
    mockFetch.mockImplementation(async (_, init) => new Response(null, init));
    expect(await recordReportAudio(EVERYTHING, dir)).toBe(1);
    expect(printed.join("\n")).toContain("is an invalid header value");
    expect(printed.join("\n")).not.toContain("made-up");
  });

  it("leaves the others and the manifest right when one file fails", async () => {
    await recordReportAudio(EVERYTHING, dir);
    const before = manifest();
    const old = { seconds: 9, sha256: wordsHash("old words") };
    writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({ ...before, [first.file]: old, [second.file]: old, [third.file]: old })
    );
    writeFileSync(path.join(dir, first.file), "the old recording");
    printed = [];
    mockFetch
      .mockResolvedValueOnce(refusal(429))
      .mockRejectedValueOnce(new Error("socket hang up"));

    expect(await recordReportAudio(EVERYTHING, dir)).toBe(1);
    expect(manifest()).toEqual({ ...before, [first.file]: old, [second.file]: old });
    expect(readFileSync(path.join(dir, first.file), "utf8")).toBe("the old recording");
    expect(readdirSync(path.dirname(path.join(dir, first.file)))).toHaveLength(1);
    expect(printed.join("\n")).toMatch(new RegExp(`${first.file}.*429.*quota_exceeded`));
    expect(printed.join("\n")).toMatch(new RegExp(`${second.file}.*socket hang up`));
    expect(printed.at(-1)).toMatch(/1 recorded.*2 failed/);
  });

  it.each([
    ["a page instead of audio", () => new Response("<html>".repeat(9_000))],
    ["an empty file", () => new Response("", { headers: { "content-type": "audio/mpeg" } })],
  ])("doesn't take %s for a recording", async (_, answer) => {
    mockFetch.mockImplementation(async () => answer());
    expect(await recordReportAudio(EVERYTHING, dir)).toBe(1);
    expect(manifest()).toEqual({});
  });
});

describe("what a run may spend", () => {
  it("stops before the first file that would go over, whatever comes after it", async () => {
    const budget = first.words.length + second.words.length;
    expect(await recordReportAudio(["--max-chars", String(budget)], dir)).toBe(1);
    expect(spoken()).toEqual([first.words, second.words]);
    expect(printed.at(-1)).toMatch(new RegExp(`2 recorded.*${FILES.length - 2} left`));

    mockFetch.mockClear();
    expect(await recordReportAudio(["--max-chars", String(third.words.length - 1)], dir)).toBe(1);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("is 5,000 characters when nobody says", async () => {
    await recordReportAudio([], dir);
    const spent = spoken().join("").length;
    expect(spent).toBeLessThanOrEqual(5_000);
    expect(spent + FILES[spoken().length]!.words.length).toBeGreaterThan(5_000);
  });

  it("counts a file that failed, so a run can't go over by trying", async () => {
    mockFetch.mockImplementation(async () => refusal(500));
    await recordReportAudio(["--max-chars", String(first.words.length)], dir);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("is nothing for a dry run, which lists each file and its characters and needs no key", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    expect(await recordReportAudio(["--dry-run"], dir)).toBe(0);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(manifest()).toEqual({});
    expect(readdirSync(dir)).toEqual(["manifest.json"]);
    for (const { file, words } of FILES) {
      const line = printed.find((text) => text.includes(file));
      expect(line).toContain(words.length.toLocaleString("en-US"));
    }
  });
});

describe("a command that can't be right", () => {
  it("records one archetype with --only", async () => {
    expect(await recordReportAudio([...EVERYTHING, "--only", "tender-devotee"], dir)).toBe(0);
    expect(Object.keys(manifest())).toEqual(
      CHAPTERS_WITH_WORDS.map((chapter) => recordingFile("Tender Devotee", chapter))
    );
  });

  it.each([
    ["an archetype nobody has", ["--only", "tender-devote"], "tender-devote"],
    ["a budget that is no number", ["--max-chars", "5k"], "--max-chars"],
    ["a flag that doesn't exist", ["--dryrun"], "--dryrun"],
  ])("refuses %s, and calls nobody", async (_, argv, said) => {
    expect(await recordReportAudio(argv, dir)).toBe(1);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(printed.join("\n")).toContain(said);
  });

  it("says which key is missing", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    expect(await recordReportAudio([], dir)).toBe(1);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(printed.join("\n")).toContain("ELEVENLABS_API_KEY");
  });
});
