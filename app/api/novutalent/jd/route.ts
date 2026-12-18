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
 * A .docx is a zip, so before mammoth inflates one, every entry is checked: its size as the zip
 * declares it and as it really inflates (bounded, so a header that lies can't get past), 20 MB in
 * all, and no compression ratio a Word file has. Reading either kind gets 10 seconds.
 *
 * ponytail: unpdf decompresses a PDF's streams in this server's process with no such bound, so a
 * crafted PDF can still take memory and CPU before it fails; the size and page caps, the time
 * limit and the rate limit bound how often. If it ever bites, read PDFs in a worker with a
 * memory cap.
 */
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
 * Whether a zip would unpack too big: an entry or all of them over MAX_UNZIPPED, as declared or as
 * they really inflate (never past what is left of the budget), a ratio over MAX_RATIO on an entry
 * over 1 MB, an encrypted, Zip64 or unknown entry, or a directory that doesn't add up.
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
    let at = zip.readUInt32LE(end + 16);
    let declared = 0;
    let inflated = 0;
    for (let k = zip.readUInt16LE(end + 10); k > 0; k--) {
      if (zip.readUInt32LE(at) !== 0x02014b50) return true;
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const size = zip.readUInt32LE(at + 24);
      const local = zip.readUInt32LE(at + 42);
      declared += size;
      if (zip.readUInt16LE(at + 8) & 1 || (method !== 0 && method !== 8)) return true;
      if (size === 0xffffffff || declared > MAX_UNZIPPED) return true;
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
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
    return false;
  } catch {
    // Past its end, or inflating past the budget (RangeError): too big, or not a zip at all.
    return true;
  }
}

/** `work`'s result, or null once `ms` have passed (the work itself runs on, unawaited). */
async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The file's text, or null unless it is a PDF or a .docx that can be read. */
async function textOf(buf: Uint8Array): Promise<string | null> {
  try {
    if (startsWith(buf, "%PDF-")) {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(buf);
      try {
        if (pdf.numPages > MAX_PAGES) return null;
        const { text } = await extractText(pdf, { mergePages: true });
        return Array.isArray(text) ? text.join("\n") : text;
      } finally {
        pdf.loadingTask.destroy().catch(() => {});
      }
    }
    if (startsWith(buf, "PK\x03\x04")) {
      if (zipTooBig(buf)) {
        logger.warn("novutalent jd: refused a .docx that would unpack too big");
        return null;
      }
      const mammoth = await import("mammoth");
      return (await mammoth.extractRawText({ buffer: Buffer.from(buf) })).value;
    }
  } catch {
    // Broken, encrypted, or a zip that is no Word document: unreadable, like any other file.
  }
  return null;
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

  const text = (await within(READ_MS, textOf(new Uint8Array(await file.arrayBuffer()))))
    ?.replace(/[^\S\n]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
  if (!text) return reply(422, { error: "Unreadable file." });

  const answers = await jdAnswers(text.slice(0, MAX_TEXT));
  if (!answers) return reply(502, { error: "Unable to read the file." });
  logger.info({ chars: text.length }, "novutalent jd: read into the form");
  return reply(200, answers);
}
