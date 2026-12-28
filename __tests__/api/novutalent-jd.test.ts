import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { crc32, createDeflate, deflateRawSync, inflateRawSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream, StandardFonts } from "pdf-lib";

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 4, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("node:zlib", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:zlib")>();
  return { ...real, inflateRawSync: vi.fn(real.inflateRawSync) };
});
const workers = vi.hoisted(() => [] as Array<{ threadId: number; input?: { buf: Uint8Array } }>);
vi.mock("node:worker_threads", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:worker_threads")>();
  class Worker extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
      super(...args);
      workers.push(Object.assign(this, { input: args[1]?.workerData }));
    }
  }
  return { ...real, Worker };
});

import { Worker } from "node:worker_threads";
import * as ratelimit from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { BUSY, GET, POST, readText, unpackDocx } from "@/app/api/novutalent/jd/route";

const SITE = "https://novutalent.com";
const JD_TEXT = "Senior Full-stack developer, remote. Must ship React. Five years of TypeScript.";

/** What Claude answers: the form's fields, as the route's schema asks for them. */
const ANSWERS = {
  roles: ["Full-stack developer"],
  seniority: "Senior",
  hours: "Full time",
  mode: "Remote",
  start: "2027-02-01",
  mustHaves: ["Ships production React", "Explains trade-offs"],
  tools: ["TypeScript", "React"],
  yearsFrom: "5 years",
  yearsTo: "",
};

async function pdfWith(lines: string[], pages = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage();
    lines.forEach((t, i) => page.drawText(t, { x: 50, y: 700 - i * 20, size: 12, font }));
  }
  return doc.save();
}

/** A stored (uncompressed) zip: enough of a .docx for mammoth. */
function zip(files: Record<string, string>): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const n = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(n.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

/** A zip whose entries may be deflated, and may declare a size they don't have. */
function zipOf(
  entries: Array<{ name: string; data: Buffer; deflate?: boolean; declared?: number }>
) {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const packed = e.deflate ? deflateRawSync(e.data) : e.data;
    const n = Buffer.from(e.name);
    const crc = crc32(e.data);
    const size = e.declared ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n, packed);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(e.deflate ? 8 : 0, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(packed.length, 20);
    cd.writeUInt32LE(size, 24);
    cd.writeUInt16LE(n.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, n);
    offset += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

const docx = (text: string) =>
  zip({
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  });

/** A multipart upload as the page sends it, with the length the browser declares. */
async function upload(
  bytes: Uint8Array | null,
  opts: { origin?: string | null; name?: string; length?: string; field?: string } = {}
) {
  const form = new FormData();
  if (bytes) form.append(opts.field ?? "file", new Blob([bytes]), opts.name ?? "jd.pdf");
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  const headers: Record<string, string> = {
    "content-type": encoded.headers.get("content-type")!,
    "content-length": opts.length ?? String(body.length),
  };
  if (opts.origin !== null) headers.origin = opts.origin ?? SITE;
  return POST(new Request("http://localhost/api/novutalent/jd", { method: "POST", headers, body }));
}

const claude = (answer: unknown, stop = "end_turn", status = 200) =>
  new Response(
    JSON.stringify({
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) },
      ],
      stop_reason: stop,
    }),
    { status }
  );

let fetchSpy: ReturnType<typeof vi.spyOn>;
const sentToClaude = () => JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body));

describe("GET /api/novutalent/jd", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("tells novutalent.com whether the upload is on: off until NOVUTALENT_LLM_KEY is set", async () => {
    vi.stubEnv("NOVUTALENT_LLM_KEY", "");
    const off = await GET(
      new Request("http://localhost/api/novutalent/jd", { headers: { origin: SITE } })
    );
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ enabled: false });
    expect(off.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(off.headers.get("cache-control")).toBe("no-store");

    vi.stubEnv("NOVUTALENT_LLM_KEY", "test-key");
    const on = await GET(
      new Request("http://localhost/api/novutalent/jd", {
        headers: { origin: "https://www.novutalent.com" },
      })
    );
    expect(await on.json()).toEqual({ enabled: true });
  });

  it("refuses any other origin, or none", async () => {
    for (const origin of ["https://evil.example", "https://novutalent.com.evil.example", null]) {
      const res = await GET(
        new Request("http://localhost/api/novutalent/jd", { headers: origin ? { origin } : {} })
      );
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});

describe("POST /api/novutalent/jd", () => {
  beforeEach(() => {
    vi.stubEnv("NOVUTALENT_LLM_KEY", "test-key");
    vi.stubEnv("NOVUTALENT_LLM_MODEL", "");
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(claude(ANSWERS));
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 4,
      resetAt: new Date(),
    });
    vi.mocked(logger.info).mockClear();
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("reads a PDF's text and answers the form's fields, as Claude filled them in", async () => {
    const res = await upload(await pdfWith([JD_TEXT]));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(await res.json()).toEqual(ANSWERS);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init!.headers as Record<string, string>)["x-api-key"]).toBe("test-key");
    const body = sentToClaude();
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });
    expect(body.output_config.format.schema.properties.roles.items.enum).toContain(
      "Full-stack developer"
    );
    expect(body.messages[0].content).toContain("Must ship React");
  });

  // The route gives the reader 5 s, and its first load on a busy PC can take longer.
  it("reads a Word file (.docx) too, and takes NOVUTALENT_LLM_MODEL", { retry: 2 }, async () => {
    vi.stubEnv("NOVUTALENT_LLM_MODEL", "claude-opus-5-5");
    const res = await upload(docx("Senior QA engineer in Berlin, hybrid."), { name: "jd.docx" });
    expect(res.status).toBe(200);
    expect(sentToClaude().model).toBe("claude-opus-5-5");
    expect(sentToClaude().messages[0].content).toContain("Senior QA engineer in Berlin, hybrid.");
  });

  it("answers 503 while NOVUTALENT_LLM_KEY is unset, and reads nothing", async () => {
    vi.stubEnv("NOVUTALENT_LLM_KEY", "");
    const res = await upload(await pdfWith([JD_TEXT]));
    expect(res.status).toBe(503);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ratelimit.checkRateLimit).not.toHaveBeenCalled();
  });

  it("refuses any other origin, or none, before anything else", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockClear();
    for (const origin of ["https://evil.example", "https://novutalent.com.evil.example", null]) {
      const res = await upload(await pdfWith([JD_TEXT]), { origin });
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ratelimit.checkRateLimit).not.toHaveBeenCalled();
  });

  it("rate-limits at 5 a minute per IP, and still lets the page read the answer", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    const res = await upload(await pdfWith([JD_TEXT]));
    expect(res.status).toBe(429);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(ratelimit.checkRateLimit).toHaveBeenCalledWith("127.0.0.1", {
      bucket: "novutalent-jd",
      limit: 5,
      windowMs: 60_000,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a file over 5 MB, by its declared length and by its own size", async () => {
    const pdf = await pdfWith([JD_TEXT]);
    expect((await upload(pdf, { length: String(5 * 1024 * 1024 + 16 * 1024 + 1) })).status).toBe(
      413
    );
    expect((await upload(pdf, { length: "0" })).status).toBe(413);
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(pdf);
    expect((await upload(big, { length: "1000" })).status).toBe(413);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows exactly 5 MB", async () => {
    const pdf = await pdfWith([JD_TEXT]);
    const full = new Uint8Array(5 * 1024 * 1024);
    full.set(pdf);
    // pdf.js reads the PDF from its end, so the padding after it is not read as part of it.
    const res = await upload(full);
    expect(res.status).not.toBe(413);
  });

  it("wants one file, sent as multipart", async () => {
    expect((await upload(null)).status).toBe(400);
    expect((await upload(await pdfWith([JD_TEXT]), { field: "other" })).status).toBe(400);
    expect((await upload(new Uint8Array(0))).status).toBe(400);
    const res = await POST(
      new Request("http://localhost/api/novutalent/jd", {
        method: "POST",
        headers: { origin: SITE, "content-type": "text/plain", "content-length": "5" },
        body: "hello",
      })
    );
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses what is no PDF or .docx, whatever its name, and a PDF with no text", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect((await upload(png, { name: "jd.pdf" })).status).toBe(422);
    expect((await upload(new TextEncoder().encode("%PDF-1.7 not really"))).status).toBe(422);
    expect(
      (await upload(zip({ "a.txt": "a zip, but no Word file" }), { name: "jd.docx" })).status
    ).toBe(422);
    expect((await upload(await pdfWith([]))).status).toBe(422);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads at most the first 30 pages, and at most 50,000 characters", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let p = 1; p <= 31; p++)
      doc.addPage().drawText(`Marker page ${p}.`, { x: 50, y: 700, size: 12, font });
    const pages = await readText(await doc.save(), "pdf", "ip-pages");
    expect(pages).toContain("Marker page 30.");
    expect(pages).not.toContain("Marker page 31.");
    const long = await pdfWith(
      Array.from({ length: 34 }, () => "y".repeat(95)),
      20
    );
    expect(((await readText(long, "pdf", "ip-long")) as string).length).toBe(50_000);
  });

  it("sends Claude at most the first 40,000 characters", async () => {
    const lines = Array.from({ length: 34 }, (_, i) => `${i} ${"x".repeat(90)}`);
    await upload(await pdfWith(lines, 16));
    const content: string = sentToClaude().messages[0].content;
    expect(content.length).toBeLessThan(40_200);
    expect(content.length).toBeGreaterThan(39_000);
  });

  it("says so when Claude can't answer: an error, a refusal, a cut-off answer, a timeout", async () => {
    const pdf = await pdfWith([JD_TEXT]);
    for (const answer of [
      claude(ANSWERS, "end_turn", 500),
      claude(ANSWERS, "refusal"),
      claude(ANSWERS, "max_tokens"),
      claude("{not json"),
    ]) {
      fetchSpy.mockResolvedValueOnce(answer);
      const res = await upload(pdf);
      expect(res.status).toBe(502);
      expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    }
    fetchSpy.mockRejectedValueOnce(Object.assign(new Error("aborted"), { name: "AbortError" }));
    expect((await upload(pdf)).status).toBe(502);
  });

  it("keeps email addresses and phone numbers in the file out of what Claude reads", async () => {
    const res = await upload(
      await pdfWith([
        JD_TEXT,
        "Questions? Jane Doe, jane.doe@acme.example, +49 (0)30 1234 5678.",
        "Apply by 2027-01-15 at careers@acme.example.",
      ])
    );
    expect(res.status).toBe(200);
    const content: string = sentToClaude().messages[0].content;
    for (const kept of ["jane.doe@acme.example", "careers@acme.example", "1234 5678"]) {
      expect(content).not.toContain(kept);
    }
    expect(content).toContain("Must ship React");
    expect(content).toContain("Apply by 2027-01-15");
  });

  it("answers 502 and calls no model once everyone's daily ceiling is spent", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockImplementation(async (_key, { bucket }) => ({
      allowed: bucket !== "novutalent-ai-day",
      remaining: 0,
      resetAt: new Date(),
    }));
    const res = await upload(await pdfWith([JD_TEXT]));
    expect(res.status).toBe(502);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("caps one visitor at 20 model calls a day, before they can spend everyone's", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockImplementation(async (_key, { bucket }) => ({
      allowed: bucket !== "novutalent-ai-ip-day",
      remaining: 0,
      resetAt: new Date(),
    }));
    const res = await upload(await pdfWith([JD_TEXT]));
    expect(res.status).toBe(502);
    expect(ratelimit.checkRateLimit).toHaveBeenCalledWith("127.0.0.1", {
      bucket: "novutalent-ai-ip-day",
      limit: 20,
      windowMs: 86_400_000,
    });
    const buckets = vi.mocked(ratelimit.checkRateLimit).mock.calls.map(([, c]) => c.bucket);
    expect(buckets).not.toContain("novutalent-ai-day");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("checks Claude's answer with Zod: only the form's choices, no extra fields", async () => {
    const pdf = await pdfWith([JD_TEXT]);
    for (const bad of [
      { ...ANSWERS, roles: ["Astronaut"] },
      { ...ANSWERS, seniority: "Principal" },
      { ...ANSWERS, yearsFrom: "7 years" },
      { ...ANSWERS, extra: "x" },
      { ...ANSWERS, tools: "TypeScript" },
    ]) {
      fetchSpy.mockResolvedValueOnce(claude(bad));
      expect((await upload(pdf)).status).toBe(502);
    }
  });

  it("keeps at most 5 must-haves and 20 tools, one line each, without repeats or a bad date", async () => {
    fetchSpy.mockResolvedValueOnce(
      claude({
        ...ANSWERS,
        start: "1 Feb",
        roles: ["SDR", "SDR"],
        mustHaves: ["a\nb", "", "c", "d", "e", "f", "g"],
        tools: [...Array.from({ length: 25 }, (_, i) => `T${i}`), "t0"],
      })
    );
    const got = await (await upload(await pdfWith([JD_TEXT]))).json();
    expect(got.start).toBe("");
    expect(got.roles).toEqual(["SDR"]);
    expect(got.mustHaves).toEqual(["a b", "c", "d", "e", "f"]);
    expect(got.tools).toHaveLength(20);
    expect(got.tools).not.toContain("t0");
  });

  it("reads a .docx whose parts are deflated, as Word writes them", async () => {
    const parts = new TextDecoder().decode(docx("x"));
    expect(parts).toContain("word/document.xml");
    const xml = (t: string) =>
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:body></w:document>`;
    const word = zipOf([
      {
        name: "[Content_Types].xml",
        data: Buffer.from(
          '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
        ),
        deflate: true,
      },
      {
        name: "_rels/.rels",
        data: Buffer.from(
          '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
        ),
        deflate: true,
      },
      {
        name: "word/document.xml",
        data: Buffer.from(xml("Deflated QA engineer job.")),
        deflate: true,
      },
    ]);
    expect(unpackDocx(word)).not.toBeNull();
    expect((await upload(word, { name: "jd.docx" })).status).toBe(200);
    expect(sentToClaude().messages[0].content).toContain("Deflated QA engineer job.");
  });

  it("refuses a .docx that would unpack too big, before any reader starts", async () => {
    workers.length = 0;
    const small = Buffer.from("<w:document/>");
    const zeros = (mb: number) => Buffer.alloc(mb * 1024 * 1024);
    const bombs = {
      "a huge declared size": zipOf([
        { name: "word/document.xml", data: small, deflate: true, declared: 100 * 1024 * 1024 },
      ]),
      "more than 20 MB in all": zipOf(
        Array.from({ length: 3 }, (_, i) => ({
          name: `word/part${i}.xml`,
          data: small,
          declared: 8 * 1024 * 1024,
        }))
      ),
      "a header that lies about its size": zipOf([
        { name: "word/document.xml", data: zeros(25), deflate: true, declared: 1000 },
      ]),
      "a compression ratio no Word file has": zipOf([
        { name: "word/document.xml", data: zeros(2), deflate: true },
      ]),
      "a broken directory": docx("x").subarray(0, 200),
    };
    // A declared size over the cap is refused on the header alone, before anything is inflated.
    vi.mocked(inflateRawSync).mockClear();
    expect(unpackDocx(bombs["a huge declared size"])).toBeNull();
    expect(inflateRawSync).not.toHaveBeenCalled();
    for (const [why, zip] of Object.entries(bombs)) {
      expect(unpackDocx(zip), why).toBeNull();
      expect((await upload(zip, { name: "jd.docx" })).status, why).toBe(422);
    }
    expect(workers).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a zip built so mammoth's reader would see other entries than the check", async () => {
    const part = (name: string, data: Buffer, deflate = true) => ({ name, data, deflate });
    const doc = part("word/document.xml", Buffer.from("<w:document/>"));
    const bomb = part("word/document.xml", Buffer.alloc(25 * 1024 * 1024));
    const withCount = (zip: Uint8Array, count: number) => {
      const out = Buffer.from(zip);
      out.writeUInt16LE(count, out.length - 22 + 8);
      out.writeUInt16LE(count, out.length - 22 + 10);
      return new Uint8Array(out);
    };
    const junkBeforeEnd = (zip: Uint8Array) => {
      const end = zip.length - 22;
      return new Uint8Array(
        Buffer.concat([zip.subarray(0, end), Buffer.from("junk"), zip.subarray(end)])
      );
    };
    const encrypted = Buffer.from(zipOf([doc]));
    encrypted.writeUInt16LE(1, encrypted.readUInt32LE(encrypted.length - 22 + 16) + 8);
    const odd = {
      "an end record that hides a bomb behind its count": withCount(
        zipOf([part("[Content_Types].xml", Buffer.from("<Types/>")), bomb]),
        1
      ),
      "an end record that understates its entries": withCount(
        zipOf([part("a.xml", Buffer.from("<a/>")), doc]),
        1
      ),
      "an end record that overstates them": withCount(zipOf([doc]), 2),
      "no entries counted, one there": withCount(zipOf([doc]), 0),
      "bytes between the directory and its end record": junkBeforeEnd(zipOf([doc])),
      "an encrypted entry": new Uint8Array(encrypted),
    };
    workers.length = 0;
    for (const [why, zip] of Object.entries(odd)) {
      expect(unpackDocx(zip), why).toBeNull();
      expect((await upload(zip, { name: "jd.docx" })).status, why).toBe(422);
    }
    expect(workers).toHaveLength(0);
    expect(unpackDocx(zipOf([part("a.xml", Buffer.from("<a/>")), doc]))).not.toBeNull();
  });

  it("terminates a read that takes too long, and frees its place", async () => {
    const terminate = vi.spyOn(Worker.prototype, "terminate");
    workers.length = 0;
    vi.mocked(logger.warn).mockClear();
    expect(await readText(await pdfWith([JD_TEXT]), "pdf", "ip-slow", 1)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      { kind: "pdf", stopped: "time" },
      "novutalent jd: stopped reading a file"
    );
    expect(terminate).toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    expect(workers[0]!.threadId).toBe(-1);
    expect(await readText(await pdfWith([JD_TEXT]), "pdf", "ip-slow")).toContain("Must ship React");
    terminate.mockRestore();
  });

  it("reads one file at a time per visitor, and two at once in all", async () => {
    const pdf = await pdfWith([JD_TEXT]);
    const first = readText(pdf, "pdf", "ip-a");
    expect(await readText(pdf, "pdf", "ip-a")).toBe(BUSY);
    const second = readText(pdf, "pdf", "ip-b");
    expect(await readText(pdf, "pdf", "ip-c")).toBe(BUSY);
    expect(await first).toContain("Must ship React");
    expect(await second).toContain("Must ship React");
    expect(await readText(pdf, "pdf", "ip-a")).toContain("Must ship React");
  });

  it("stops a read once the server's memory has grown 256 MB", { timeout: 60_000 }, async () => {
    // A 400 MB run of zeros as a page's content: a few hundred KB of PDF that pdf.js inflates
    // into ArrayBuffers, which the worker's heap limit doesn't count.
    const deflated = await new Promise<Buffer>((resolve) => {
      const z = createDeflate({ level: 9 });
      const out: Buffer[] = [];
      z.on("data", (c: Buffer) => out.push(c)).on("end", () => resolve(Buffer.concat(out)));
      const mb = Buffer.alloc(1024 * 1024);
      for (let i = 0; i < 400; i++) z.write(mb);
      z.end();
    });
    const doc = await PDFDocument.create();
    const contents = doc.context.register(
      PDFRawStream.of(doc.context.obj({ Length: deflated.length, Filter: "FlateDecode" }), deflated)
    );
    doc.addPage().node.set(PDFName.of("Contents"), contents);
    const bomb = await doc.save({ useObjectStreams: false });
    vi.mocked(logger.warn).mockClear();
    // A minute instead of 5 s: on a busy machine the time limit could stop it first.
    expect(await readText(bomb, "pdf", "ip-bomb", 60_000)).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      { kind: "pdf", stopped: "memory" },
      "novutalent jd: stopped reading a file"
    );
  });

  it("refuses a .docx with more parts than any Word file has", () => {
    const parts = (n: number) =>
      zipOf(
        Array.from({ length: n }, (_, i) => ({
          name: `word/p${i}.xml`,
          data: Buffer.from("<a/>"),
          deflate: true,
        }))
      );
    expect(unpackDocx(parts(1_000))).not.toBeNull();
    // Each part is a zlib call that keeps its own output buffer: 65,534 of them held 1.4 GB.
    expect(unpackDocx(parts(1_001))).toBeNull();
  });

  it("stops at the end record's count: no inflating the directory's extra entries first", () => {
    const parts = Array.from({ length: 1_500 }, (_, i) => ({
      name: `word/p${i}.xml`,
      data: Buffer.from("<a/>"),
      deflate: true,
    }));
    const zip = Buffer.from(zipOf(parts));
    zip.writeUInt16LE(1, zip.length - 22 + 8); // the end record says one entry
    zip.writeUInt16LE(1, zip.length - 22 + 10);
    vi.mocked(inflateRawSync).mockClear();
    expect(unpackDocx(new Uint8Array(zip))).toBeNull();
    expect(vi.mocked(inflateRawSync).mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("refuses two directory records that point at the same local entry", () => {
    const part = (name: string) => ({ name, data: Buffer.from("<w:document/>"), deflate: true });
    const zip = Buffer.from(zipOf([part("word/a.xml"), part("word/b.xml")]));
    const dir = zip.readUInt32LE(zip.length - 22 + 16);
    const second = dir + 46 + zip.readUInt16LE(dir + 28);
    zip.writeUInt32LE(0, second + 42); // b's record now points at a's local header too
    expect(unpackDocx(new Uint8Array(zip))).toBeNull();
  });

  it("measures every read from when reading began, so a second read gets no fresh 256 MB", async () => {
    let fake = 1e12;
    const rss = vi.spyOn(process.memoryUsage, "rss").mockImplementation(() => fake);
    vi.mocked(logger.warn).mockClear();
    const pdf = await pdfWith([JD_TEXT]);
    const first = readText(pdf, "pdf", "ip-first");
    fake += 300 * 1024 * 1024; // the first read has grown the server 300 MB
    const second = readText(pdf, "pdf", "ip-second");
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    const memory = vi
      .mocked(logger.warn)
      .mock.calls.filter(([o]) => (o as { stopped?: string }).stopped === "memory");
    expect(memory).toHaveLength(2);
    rss.mockRestore();
  });

  it("stops a read from inside its worker too, where a busy event loop can't watch", async () => {
    // The main thread's watch sees no growth at all; only the worker's own check can stop it.
    const rss = vi.spyOn(process.memoryUsage, "rss").mockReturnValue(-1e12);
    vi.mocked(logger.warn).mockClear();
    expect(await readText(await pdfWith([JD_TEXT]), "pdf", "ip-inside")).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      { kind: "pdf", stopped: "memory" },
      "novutalent jd: stopped reading a file"
    );
    rss.mockRestore();
  });

  it("gives mammoth only stored entries: nothing for it to inflate", async () => {
    workers.length = 0;
    const word = zipOf([
      {
        name: "[Content_Types].xml",
        data: Buffer.from(
          '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
        ),
        deflate: true,
      },
      {
        name: "_rels/.rels",
        data: Buffer.from(
          '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
        ),
        deflate: true,
      },
      {
        name: "word/document.xml",
        data: Buffer.from(
          '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Stored for mammoth.</w:t></w:r></w:p></w:body></w:document>'
        ),
        deflate: true,
      },
    ]);
    expect((await upload(word, { name: "jd.docx" })).status).toBe(200);
    expect(sentToClaude().messages[0].content).toContain("Stored for mammoth.");
    const given = Buffer.from(workers.at(-1)!.input!.buf);
    const end = given.length - 22;
    let at = given.readUInt32LE(end + 16);
    const methods: number[] = [];
    while (given.readUInt32LE(at) === 0x02014b50) {
      methods.push(given.readUInt16LE(at + 10));
      at +=
        46 +
        given.readUInt16LE(at + 28) +
        given.readUInt16LE(at + 30) +
        given.readUInt16LE(at + 32);
    }
    expect(methods).toEqual([0, 0, 0]);
  });

  it("never logs the file's text", async () => {
    await upload(await pdfWith([JD_TEXT]));
    const logged = JSON.stringify(vi.mocked(logger.info).mock.calls);
    expect(logged).not.toContain("Must ship React");
  });
});
