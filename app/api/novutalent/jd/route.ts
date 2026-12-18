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
 * ponytail: unpdf and mammoth decompress the file in this server's process, so a crafted
 * decompression bomb can take a lot of memory before it fails; the size cap and the rate limit
 * bound how often. If it ever bites, read the files in a separate worker with a memory cap.
 */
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

  const text = (await textOf(new Uint8Array(await file.arrayBuffer())))
    ?.replace(/[^\S\n]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
  if (!text) return reply(422, { error: "Unreadable file." });

  const answers = await jdAnswers(text.slice(0, MAX_TEXT));
  if (!answers) return reply(502, { error: "Unable to read the file." });
  logger.info({ chars: text.length }, "novutalent jd: read into the form");
  return reply(200, answers);
}
