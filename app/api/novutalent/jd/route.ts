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
 *     (unpdf, at most 20 pages) or a .docx (mammoth). Anything else is unreadable (422).
 *   - Claude reads at most the first 40,000 characters, and its answer is checked with Zod
 *     (features/novutalent/server/ai.ts) before the page sees it.
 *
 * The file and its text are never stored or logged.
 *
 * A .docx is a zip, so before mammoth inflates one, zipTooBig checks it the way mammoth's zip
 * reader will see it. The text is then read in a worker thread with 256 MB of heap, terminated
 * after 10 seconds, and at most two files are read at once across all visitors (429 past that).
 */
import { Worker } from "node:worker_threads";
import { inflateRawSync } from "node:zlib";
import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { aiEnabled, jdAnswers } from "@features/novutalent/server/ai";
import { SITES } from "../brief/route";

const MAX_FILE = 5 * 1024 * 1024;
/** The file plus its multipart wrapping (boundaries, part headers). */
const MAX_BODY = MAX_FILE + 16 * 1024;
const MAX_PAGES = 20;
const MAX_TEXT = 40_000;
/** A .docx unpacked: all its entries together, and the compression no real one reaches. */
const MAX_UNZIPPED = 20 * 1024 * 1024;
const MAX_RATIO = 100;
const READ_MS = 10_000;
const MAX_READING = 2;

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

/**
 * Whether a zip would unpack too big, or is built so that mammoth's zip reader (JSZip) could see
 * other entries than this check does. JSZip finds the end record from the file's end, then reads
 * entry headers from the directory's offset for as long as their signature runs, and shifts every
 * offset when the directory doesn't end right at the end record. So this walks the same way and
 * also requires: one disk, no Zip64, the directory exactly [offset, offset + size) ending at the
 * end record, and as many entries as the end record says. Each entry: not encrypted, stored or
 * deflated, its local header where the directory says, its data before the directory, and its
 * size as declared and as it really inflates (bounded, so a header that lies can't get past)
 * within MAX_UNZIPPED in all, with no ratio over MAX_RATIO on an entry over 1 MB.
 */
export function zipTooBig(buf: Uint8Array): boolean {
  const zip = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  try {
    let end = -1;
    for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
      if (zip.readUInt32LE(i) === 0x06054b50) {
        end = i;
        break;
      }
    }
    if (end < 0) return true;
    const count = zip.readUInt16LE(end + 10);
    const dirSize = zip.readUInt32LE(end + 12);
    const dirStart = zip.readUInt32LE(end + 16);
    if (zip.readUInt16LE(end + 4) !== 0 || zip.readUInt16LE(end + 6) !== 0) return true;
    if (zip.readUInt16LE(end + 8) !== count || count === 0 || count === 0xffff) return true;
    if (dirSize === 0xffffffff || dirStart === 0xffffffff || dirStart + dirSize !== end)
      return true;
    let at = dirStart;
    let entries = 0;
    let declared = 0;
    let inflated = 0;
    while (zip.readUInt32LE(at) === 0x02014b50) {
      entries++;
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const size = zip.readUInt32LE(at + 24);
      const local = zip.readUInt32LE(at + 42);
      declared += size;
      if (zip.readUInt16LE(at + 8) & 0x41 || (method !== 0 && method !== 8)) return true;
      if ([packed, size, local].includes(0xffffffff) || declared > MAX_UNZIPPED) return true;
      if (zip.readUInt32LE(local) !== 0x04034b50) return true;
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      if (start + packed > dirStart) return true;
      const real =
        method === 0
          ? packed
          : inflateRawSync(zip.subarray(start, start + packed), {
              maxOutputLength: Math.max(1, MAX_UNZIPPED - inflated),
            }).length;
      inflated += real;
      if (inflated > MAX_UNZIPPED) return true;
      if (Math.max(size, real) > 1024 * 1024 && Math.max(size, real) > packed * MAX_RATIO)
        return true;
      at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
    return at !== end || entries !== count;
  } catch {
    // Past its end, or inflating past the budget (RangeError): too big, or not a zip at all.
    return true;
  }
}

/**
 * Reads a file's text in a worker thread, so a slow or greedy file is stopped: it gets READ_MS,
 * then is terminated, and at most 256 MB of heap. unpdf and mammoth load there from node_modules
 * (next.config.js traces them for this route).
 */
const READER = `
const { parentPort, workerData } = require("node:worker_threads");
const load = require("node:module").createRequire(process.cwd() + "/");
(async () => {
  const { buf, kind, maxPages } = workerData;
  let text = null;
  try {
    if (kind === "pdf") {
      const { extractText, getDocumentProxy } = load("unpdf");
      const pdf = await getDocumentProxy(buf);
      if (pdf.numPages <= maxPages) {
        const out = await extractText(pdf, { mergePages: true });
        text = Array.isArray(out.text) ? out.text.join("\\n") : out.text;
      }
    } else {
      text = (await load("mammoth").extractRawText({ buffer: Buffer.from(buf) })).value;
    }
  } catch {
    // Broken, encrypted, or a zip that is no Word document: unreadable, like any other file.
  }
  parentPort.postMessage(text);
})();
`;

/** Files read at once, across all visitors: past MAX_READING the upload waits its turn (429). */
let reading = 0;
export const BUSY = "busy";

/** The file's text; null when it can't be read in time; BUSY when MAX_READING files are being read. */
export async function readText(
  buf: Uint8Array,
  kind: "pdf" | "docx",
  ms = READ_MS
): Promise<string | null | typeof BUSY> {
  if (reading >= MAX_READING) return BUSY;
  reading++;
  try {
    return await new Promise<string | null>((resolve) => {
      let text: string | null = null;
      const worker = new Worker(READER, {
        eval: true,
        workerData: { buf, kind, maxPages: MAX_PAGES },
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      });
      const timer = setTimeout(() => void worker.terminate(), ms);
      worker.once("message", (t: unknown) => {
        text = typeof t === "string" ? t : null;
        void worker.terminate();
      });
      // Out of memory or crashed: unreadable. Listening keeps it from taking the server down.
      worker.on("error", () => {});
      worker.once("exit", () => {
        clearTimeout(timer);
        resolve(text);
      });
    });
  } finally {
    reading--;
  }
}

export async function POST(request: Request) {
  const cors = corsFor(request);
  const reply = (status: number, body: object) =>
    NextResponse.json(body, { status, headers: cors ?? {} });
  if (!cors) return reply(403, { error: "Invalid request." });
  if (!aiEnabled()) return reply(503, { error: "Service unavailable." });

  const rateLimit = await checkRateLimit(getClientIp(request), {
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
  if (kind === "docx" && zipTooBig(buf)) {
    logger.warn("novutalent jd: refused a .docx that would unpack too big, or oddly built");
    return reply(422, { error: "Unreadable file." });
  }
  const read = await readText(buf, kind);
  if (read === BUSY) return reply(429, { error: "Please try again later." });
  const text = read
    ?.replace(/[^\S\n]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
  if (!text) return reply(422, { error: "Unreadable file." });

  const answers = await jdAnswers(text.slice(0, MAX_TEXT));
  if (!answers) return reply(502, { error: "Unable to read the file." });
  logger.info({ chars: text.length }, "novutalent jd: read into the form");
  return reply(200, answers);
}
