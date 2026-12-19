/**
 * "Have a job description? Upload it." on novutalent.com/start, step 2 of the brief form (phase 2,
 * 18 Dec 2026): the client's PDF or Word file in, the form's answers out, for the page to fill in
 * and the client to check. Off until NOVUTALENT_LLM_KEY is set: GET tells the page whether to show
 * the upload at all, and POST answers 503 while it is off.
 *
 * Strict gates, in the brief route's order:
 *   - novutalent.com's exact Origin only (the brief route's SITES); anything else gets 403.
 *   - IP rate-limited at 5 a minute.
 *   - One file, as multipart (a simple request: no preflight), at most 5 MB, refused by its
 *     declared length before it is read. Told apart by its first bytes, not its name: a PDF
 *     (unpdf, at most 30 pages) or a .docx (mammoth). Anything else is unreadable (422).
 *   - Claude reads at most the first 40,000 characters, and its answer is checked with Zod
 *     (features/novutalent/server/ai.ts) before the page sees it.
 *
 * The file and its text are never stored or logged.
 *
 * A .docx is unpacked here first (unpackDocx), so mammoth never inflates anything. The text is
 * read in a worker thread: at most 30 pages and 50,000 characters, 256 MB of heap, and terminated
 * after 5 seconds or once the server's memory has grown 256 MB. One file at a time per visitor and
 * two at once in all (429 past either).
 */
import { Worker } from "node:worker_threads";
import { crc32, inflateRawSync } from "node:zlib";
import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { aiEnabled, jdAnswers } from "@features/novutalent/server/ai";
import { SITES } from "../brief/route";

const MAX_FILE = 5 * 1024 * 1024;
/** The file plus its multipart wrapping (boundaries, part headers). */
const MAX_BODY = MAX_FILE + 16 * 1024;
const MAX_PAGES = 30;
/** Read at most this much of a file; Claude gets the first MAX_TEXT of it. */
const MAX_CHARS = 50_000;
const MAX_TEXT = 40_000;
/** A .docx unpacked: all its entries together, and the compression no real one reaches. */
const MAX_UNZIPPED = 20 * 1024 * 1024;
const MAX_RATIO = 100;
/**
 * More parts than a Word file has. Each is a zlib call whose small result keeps a whole 16 to 64 KB
 * buffer alive, so this, not MAX_UNZIPPED, bounds the memory: 65,534 parts held 1.75 GB.
 */
const MAX_ENTRIES = 1_000;
const READ_MS = 5_000;
const MAX_READING = 2;
/** How much the server's memory may grow while one file is read. */
const MAX_GROWTH = 256 * 1024 * 1024;

function corsFor(request: Request): Record<string, string> | null {
  const origin = request.headers.get("origin");
  return origin !== null && SITES.has(origin)
    ? { "access-control-allow-origin": origin, vary: "Origin" }
    : null;
}

/** Whether the page may show the upload. */
export async function GET(request: Request) {
  const cors = corsFor(request);
  if (!cors) return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  return NextResponse.json(
    { enabled: aiEnabled() },
    { headers: { ...cors, "cache-control": "no-store" } }
  );
}

const startsWith = (buf: Uint8Array, magic: string) =>
  [...magic].every((c, i) => buf[i] === c.charCodeAt(0));

/** A zip of stored (uncompressed) entries: JSZip reads it without inflating anything. */
function storedZip(entries: Array<{ name: Buffer; utf8: number; data: Buffer }>): Uint8Array {
  const parts: Buffer[] = [];
  const dir: Buffer[] = [];
  let offset = 0;
  for (const { name, utf8, data } of entries) {
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(utf8, 6);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(utf8, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(head, name, data);
    dir.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

/**
 * A .docx unpacked here, so mammoth never inflates anything: every entry inflated with a
 * budget (zlib throws past it, so a size the zip declares falsely gets no further), then packed
 * again as stored entries, which is what mammoth gets. null for a zip of over MAX_ENTRIES entries,
 * that would unpack past MAX_UNZIPPED or past MAX_RATIO on an entry over 1 MB, or that is built so
 * mammoth's zip reader (JSZip) could see other entries than this does: JSZip finds the end record
 * from the file's end, then reads entry headers from the directory's offset while their signature
 * runs, and shifts the offsets when the directory doesn't end at the end record. So this walks the
 * same way and also requires one disk, no Zip64, the directory exactly [offset, offset + size)
 * ending at the end record, as many entries as it counts, no encryption, local headers where the
 * directory says, each record its own, and all data before the directory.
 */
export function unpackDocx(buf: Uint8Array): Uint8Array | null {
  const zip = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  try {
    let end = -1;
    for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
      if (zip.readUInt32LE(i) === 0x06054b50) {
        end = i;
        break;
      }
    }
    if (end < 0) return null;
    const count = zip.readUInt16LE(end + 10);
    const dirSize = zip.readUInt32LE(end + 12);
    const dirStart = zip.readUInt32LE(end + 16);
    if (zip.readUInt16LE(end + 4) !== 0 || zip.readUInt16LE(end + 6) !== 0) return null;
    if (zip.readUInt16LE(end + 8) !== count || count === 0 || count > MAX_ENTRIES) return null;
    if (dirSize === 0xffffffff || dirStart === 0xffffffff || dirStart + dirSize !== end) {
      return null;
    }
    const entries: Array<{ name: Buffer; utf8: number; data: Buffer }> = [];
    const locals = new Set<number>();
    let at = dirStart;
    let declared = 0;
    let inflated = 0;
    while (zip.readUInt32LE(at) === 0x02014b50) {
      // More records than the end record counts: refused before any of them is inflated.
      if (entries.length >= count) return null;
      const flags = zip.readUInt16LE(at + 8);
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const size = zip.readUInt32LE(at + 24);
      const nameLength = zip.readUInt16LE(at + 28);
      const local = zip.readUInt32LE(at + 42);
      // One local entry per record: two records on one entry would inflate it twice.
      if (locals.has(local)) return null;
      locals.add(local);
      declared += size;
      if (flags & 0x41 || (method !== 0 && method !== 8)) return null;
      if ([packed, size, local].includes(0xffffffff) || declared > MAX_UNZIPPED) return null;
      if (zip.readUInt32LE(local) !== 0x04034b50) return null;
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      if (start + packed > dirStart) return null;
      const raw = zip.subarray(start, start + packed);
      const data =
        method === 0
          ? Buffer.from(raw)
          : inflateRawSync(raw, { maxOutputLength: Math.max(1, MAX_UNZIPPED - inflated) });
      inflated += data.length;
      if (inflated > MAX_UNZIPPED) return null;
      const biggest = Math.max(size, data.length);
      if (biggest > 1024 * 1024 && biggest > packed * MAX_RATIO) return null;
      entries.push({
        name: Buffer.from(zip.subarray(at + 46, at + 46 + nameLength)),
        utf8: flags & 0x800,
        data,
      });
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
    return at === end && entries.length === count ? storedZip(entries) : null;
  } catch {
    // Past its end, or inflating past the budget (RangeError): too big, or not a zip at all.
    return null;
  }
}

/** The exit code of a worker that stopped itself on the server's memory. */
const OVER = 70;

/**
 * Reads a file's text in a worker thread: at most the first MAX_PAGES pages of a PDF and
 * MAX_CHARS characters of either kind. unpdf and mammoth load there from node_modules
 * (next.config.js traces them for this route).
 */
const READER = `
const { parentPort, workerData } = require("node:worker_threads");
const load = require("node:module").createRequire(process.cwd() + "/");
// The server's memory, checked here too: the main thread's watch can't run while it is busy.
const over = () => process.memoryUsage.rss() > workerData.ceiling && process.exit(${OVER});
over();
setInterval(over, 10).unref();
(async () => {
  const { buf, kind, maxPages, maxChars } = workerData;
  let text = null;
  try {
    if (kind === "pdf") {
      const pdf = await load("unpdf").getDocumentProxy(buf);
      let out = "";
      for (let i = 1; i <= Math.min(pdf.numPages, maxPages) && out.length < maxChars; i++) {
        const content = await (await pdf.getPage(i)).getTextContent();
        for (const item of content.items) {
          if (typeof item.str === "string") out += item.str + (item.hasEOL ? "\\n" : " ");
        }
        out += "\\n";
      }
      text = out.slice(0, maxChars);
    } else {
      text = (await load("mammoth").extractRawText({ buffer: Buffer.from(buf) })).value.slice(0, maxChars);
    }
  } catch {
    // Broken, encrypted, or a zip that is no Word document: unreadable, like any other file.
  }
  parentPort.postMessage(text);
})();
`;

/** The visitors whose file is being read: one each, MAX_READING in all (BUSY past either). */
const readers = new Set<string>();
export const BUSY = "busy";
/** The server's memory when the reads now running began: together they may grow it MAX_GROWTH. */
let baseRss = 0;

/**
 * A file's text, read in a worker that is terminated after `ms`, or once the server's memory
 * has grown MAX_GROWTH since the reads now running began, checked here and in the worker itself
 * (its loop still turns when this one is busy): a heap limit can't see the ArrayBuffers pdf.js
 * inflates a PDF's streams into, and only the whole process's RSS can. null when it can't be
 * read; BUSY when `who` is reading a file already, or MAX_READING files are being read.
 */
export async function readText(
  buf: Uint8Array,
  kind: "pdf" | "docx",
  who: string,
  ms = READ_MS
): Promise<string | null | typeof BUSY> {
  if (readers.has(who) || readers.size >= MAX_READING) return BUSY;
  if (readers.size === 0) baseRss = process.memoryUsage.rss();
  readers.add(who);
  const ceiling = baseRss + MAX_GROWTH;
  try {
    return await new Promise<string | null>((resolve) => {
      let text: string | null = null;
      let stopped: "time" | "memory" | null = null;
      const worker = new Worker(READER, {
        eval: true,
        workerData: { buf, kind, maxPages: MAX_PAGES, maxChars: MAX_CHARS, ceiling },
        resourceLimits: { maxOldGenerationSizeMb: 256 },
        // The parsers read untrusted files: they get none of the app's secrets, and what they
        // print (pdf.js warnings quote text from the file) is dropped instead of logged.
        env: {},
        stdout: true,
        stderr: true,
      });
      worker.stdout.resume();
      worker.stderr.resume();
      const stop = (why: "time" | "memory") => {
        stopped ??= why;
        void worker.terminate();
      };
      const timer = setTimeout(() => stop("time"), ms);
      const watch = setInterval(() => {
        if (process.memoryUsage.rss() > ceiling) stop("memory");
      }, 20);
      worker.once("message", (t: unknown) => {
        text = typeof t === "string" ? t : null;
        void worker.terminate();
      });
      // Out of memory or crashed: unreadable. Listening keeps it from taking the server down.
      worker.on("error", () => {});
      worker.once("exit", (code) => {
        if (code === OVER) stopped ??= "memory";
        clearTimeout(timer);
        clearInterval(watch);
        if (stopped) logger.warn({ kind, stopped }, "novutalent jd: stopped reading a file");
        resolve(stopped ? null : text);
      });
    });
  } finally {
    readers.delete(who);
  }
}

export async function POST(request: Request) {
  const cors = corsFor(request);
  const reply = (status: number, body: object) =>
    NextResponse.json(body, { status, headers: cors ?? {} });
  if (!cors) return reply(403, { error: "Invalid request." });
  if (!aiEnabled()) return reply(503, { error: "Service unavailable." });

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, {
    bucket: "novutalent-jd",
    limit: 5,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) return reply(429, { error: "Please try again later." });

  const length = Number(request.headers.get("content-length"));
  if (!(length > 0 && length <= MAX_BODY)) return reply(413, { error: "File too large." });
  let file: FormDataEntryValue | null = null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    // Not multipart: refused below.
  }
  if (!file || typeof file === "string" || file.size === 0) {
    return reply(400, { error: "Invalid input." });
  }
  if (file.size > MAX_FILE) return reply(413, { error: "File too large." });

  const buf = new Uint8Array(await file.arrayBuffer());
  const kind = startsWith(buf, "%PDF-") ? "pdf" : startsWith(buf, "PK\x03\x04") ? "docx" : null;
  if (!kind) return reply(422, { error: "Unreadable file." });
  const readable = kind === "docx" ? unpackDocx(buf) : buf;
  if (!readable) {
    logger.warn("novutalent jd: refused a .docx that would unpack too big, or oddly built");
    return reply(422, { error: "Unreadable file." });
  }
  const read = await readText(readable, kind, ip);
  if (read === BUSY) return reply(429, { error: "Please try again later." });
  const text = read
    ?.replace(/[^\S\n]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
  if (!text) return reply(422, { error: "Unreadable file." });

  const answers = await jdAnswers(text.slice(0, MAX_TEXT), ip);
  if (!answers) return reply(502, { error: "Unable to read the file." });
  logger.info({ chars: text.length }, "novutalent jd: read into the form");
  return reply(200, answers);
}
