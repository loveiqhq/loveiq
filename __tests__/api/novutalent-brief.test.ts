import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 4, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockSend = vi.fn();
const mockKeysSet = vi.fn(() => true);
vi.mock("@shared/emails/mailer", () => ({
  getMailer: () => ({ emails: { send: (...args: unknown[]) => mockSend(...args) } }),
  sesKeysSet: () => mockKeysSet(),
  fromAddress: () => "LoveIQ <hello@loveiq.org>",
}));

/** Google's siteverify: the one call this file answers itself. Every other call goes to fetch. */
const SITEVERIFY = "https://www.google.com/recaptcha/api/siteverify";
const mockSiteverify = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", async (importOriginal) => {
  const real = await importOriginal<typeof import("@shared/http/fetch-with-timeout")>();
  return {
    fetchWithTimeout: (url: string, init?: Parameters<typeof real.fetchWithTimeout>[1]) =>
      url === SITEVERIFY ? mockSiteverify(url, init) : real.fetchWithTimeout(url, init),
  };
});
/** Google's answer about a token. */
const google =
  (answer: object, status = 200) =>
  async () =>
    new Response(JSON.stringify(answer), { status });
const PASSED = { success: true, hostname: "novutalent.com" };

vi.mock("@features/novutalent/server/profile-pdf", async (importOriginal) => {
  const real = await importOriginal<typeof import("@features/novutalent/server/profile-pdf")>();
  return { ...real, profileBriefPdf: vi.fn(real.profileBriefPdf) };
});

import { PDFDocument } from "pdf-lib";
import * as ratelimit from "@shared/http/ratelimit";
import { POST, briefEmail, type Brief } from "@/app/api/novutalent/brief/route";
import { profileBriefName, profileBriefPdf } from "@features/novutalent/server/profile-pdf";
import { verifyCaptcha } from "@shared/http/recaptcha";

const BRIEF: Brief = {
  v: 1,
  company: "Test GmbH",
  website: "test.example",
  name: "Probe Person",
  role: "CTO",
  email: "probe@example.com",
  phone: "",
  heard: "LinkedIn",
  hp: "",
  captcha: "03AFcWeA_test_token_from_the_widget_0123456789",
  answers: [
    { s: "The role", q: "Roles", a: "Full-stack developer" },
    { s: "The role", q: "Seniority", a: "Senior" },
    { s: "Budget and hiring", q: "Rough monthly budget per person", a: "€4,000 to €5,500" },
    { s: "Working style", q: "Interpersonal style", a: "4 of 5" },
  ],
};

function post(body: unknown, origin: string | null = "https://novutalent.com", cookie?: string) {
  const headers: Record<string, string> = { "content-type": "text/plain;charset=UTF-8" };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  return POST(
    new Request("http://localhost/api/novutalent/brief", {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}

const sent = () => mockSend.mock.calls[0]![0];

let fetchSpy: ReturnType<typeof vi.spyOn>;
/** Claude's answer as the Messages API sends it, JSON in a text block. */
const claude = (answer: unknown, stop = "end_turn", status = 200) =>
  new Response(
    JSON.stringify({
      content: [
        { type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) },
      ],
      stop_reason: stop,
    }),
    { status }
  );
const pdfText = async (bytes: Uint8Array) => {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), {
    mergePages: true,
  });
  return String(text).replace(/\s+/g, " ");
};

beforeEach(() => {
  vi.stubEnv("RECAPTCHA_SECRET_KEY", "test-recaptcha-secret");
  mockSiteverify.mockReset();
  mockSiteverify.mockImplementation(google(PASSED));
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/novutalent/brief", () => {
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    vi.stubEnv("NOVUTALENT_LLM_KEY", "");
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(claude({ flags: [] }));
    mockSend.mockReset();
    mockSend.mockResolvedValue({ data: { id: "m1" }, error: null, headers: null });
    mockKeysSet.mockReturnValue(true);
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 4,
      resetAt: new Date(),
    });
  });

  it("emails the brief to hr@novutalent.com, with the client as Reply-To", async () => {
    const res = await post(BRIEF);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://novutalent.com");
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      from: "novutalent briefs <hello@loveiq.org>",
      to: "hr@novutalent.com",
      replyTo: "probe@example.com",
      subject: "New brief · Test GmbH · Full-stack developer",
      tags: [{ name: "template", value: "novutalent_brief" }],
    });
    expect(sent().text).toContain("Budget: €4,000 to €5,500");
    expect(sent().text).toContain("Interpersonal style: 4 of 5");
    // Phase 2 is off without NOVUTALENT_LLM_KEY: no model call, no flags, no PDF.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent().attachments).toBeUndefined();
    expect(sent().html).not.toContain("AI flags");
    expect(sent().text).not.toContain("wasn't checked");
  });

  it("has Google check the tick before anything is sent: our secret, the client's token and IP", async () => {
    expect((await post(BRIEF)).status).toBe(204);
    expect(mockSiteverify).toHaveBeenCalledTimes(1);
    const [url, init] = mockSiteverify.mock.calls[0]!;
    expect(url).toBe(SITEVERIFY);
    expect(init.method).toBe("POST");
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      secret: "test-recaptcha-secret",
      response: "03AFcWeA_test_token_from_the_widget_0123456789",
      remoteip: "127.0.0.1",
    });
    expect(mockSiteverify.mock.invocationCallOrder[0]).toBeLessThan(
      mockSend.mock.invocationCallOrder[0]!
    );
  });

  it("refuses a token Google fails, in words the page can read, and sends nothing", async () => {
    for (const answer of [
      google({
        success: false,
        hostname: "novutalent.com",
        "error-codes": ["timeout-or-duplicate"],
      }),
      google({ error: "server" }, 500),
      async () => {
        throw new Error("network");
      },
    ]) {
      mockSiteverify.mockImplementationOnce(answer);
      const res = await post(BRIEF);
      expect(res.status).toBe(400);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://novutalent.com");
      expect(await res.json()).toEqual({ error: "Captcha failed. Please try again." });
    }
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("refuses a tick from any site but novutalent.com, even one Google passed", async () => {
    for (const hostname of ["www.loveiq.org", "novutalent.com.evil.example", undefined]) {
      mockSiteverify.mockImplementationOnce(google({ success: true, hostname }));
      const res = await post(BRIEF);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Captcha failed. Please try again." });
    }
    expect(mockSend).not.toHaveBeenCalled();
    mockSiteverify.mockImplementationOnce(
      google({ success: true, hostname: "www.novutalent.com" })
    );
    expect((await post(BRIEF)).status).toBe(204);
  });

  it("refuses a brief with no token, or one that can't be one, without asking Google", async () => {
    const noToken: Record<string, unknown> = { ...BRIEF };
    delete noToken.captcha;
    for (const body of [
      noToken,
      { ...BRIEF, captcha: "" },
      { ...BRIEF, captcha: "short" },
      { ...BRIEF, captcha: "x".repeat(10_001) },
    ]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Captcha failed. Please try again." });
    }
    expect(mockSiteverify).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("takes www.novutalent.com too", async () => {
    expect((await post(BRIEF, "https://www.novutalent.com")).status).toBe(204);
  });

  it("refuses any other origin, or none, and sends nothing", async () => {
    for (const origin of ["https://evil.example", "https://novutalent.com.evil.example", null]) {
      const res = await post(BRIEF, origin);
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockSiteverify).not.toHaveBeenCalled();
  });

  it("refuses bad input: no company, a bad email, an unknown field, too many answers, not JSON", async () => {
    const tooMany = Array.from({ length: 121 }, (_, i) => ({ s: "x", q: "q" + i, a: "a" }));
    for (const body of [
      { ...BRIEF, company: " " },
      { ...BRIEF, email: "not-an-email" },
      { ...BRIEF, extra: 1 },
      { ...BRIEF, answers: tooMany },
      "{not json",
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockSiteverify).not.toHaveBeenCalled();
  });

  it("answers a filled honeypot and our probes with 204, and sends nothing", async () => {
    expect((await post({ ...BRIEF, hp: "http://spam.example" })).status).toBe(204);
    expect((await post(BRIEF, "https://novutalent.com", "loveiq_probe=1")).status).toBe(204);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockSiteverify).not.toHaveBeenCalled();
  });

  it("rate-limits, and still lets the page read the answer", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    const res = await post(BRIEF);
    expect(res.status).toBe(429);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://novutalent.com");
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockSiteverify).not.toHaveBeenCalled();
  });

  it("says so when the email can't go: no SES keys, a refusal, an exception", async () => {
    mockKeysSet.mockReturnValue(false);
    expect((await post(BRIEF)).status).toBe(503);
    mockKeysSet.mockReturnValue(true);
    mockSend.mockResolvedValueOnce({
      data: null,
      error: { name: "validation_error", message: "SES MessageRejected", statusCode: 400 },
      headers: null,
    });
    expect((await post(BRIEF)).status).toBe(502);
    mockSend.mockRejectedValueOnce(new Error("network"));
    expect((await post(BRIEF)).status).toBe(502);
  });
});

describe("briefEmail", () => {
  it("escapes the client's words in the HTML", () => {
    const { html } = briefEmail({
      ...BRIEF,
      company: '<img src=x onerror="alert(1)">',
      answers: [{ s: "Your team", q: "Works most with", a: "<script>alert(1)</script> & co" }],
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; co");
  });

  it("keeps line breaks out of the subject", () => {
    const { subject } = briefEmail({ ...BRIEF, company: "Evil\r\nBcc: x@example.com" });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe("New brief · Evil Bcc: x@example.com · Full-stack developer");
  });

  it("groups the answers by the form's steps, in order", () => {
    const { text } = briefEmail(BRIEF);
    expect(text.indexOf("THE ROLE")).toBeLessThan(text.indexOf("BUDGET AND HIRING"));
    expect(text.startsWith("Test GmbH wants Full-stack developer.")).toBe(true);
  });
});

describe("phase 2, with NOVUTALENT_LLM_KEY set: the AI flags and the profile brief PDF", () => {
  const FULL: Brief = {
    ...BRIEF,
    answers: [
      ...BRIEF.answers,
      { s: "Your team", q: "Reports to", a: "Jonas Klein, CTO" },
      { s: "Budget and hiring", q: "Who joins the interviews?", a: "Lena Weber" },
    ],
  };
  beforeEach(() => {
    vi.stubEnv("NOVUTALENT_LLM_KEY", "test-key");
    vi.stubEnv("NOVUTALENT_LLM_MODEL", "");
    mockSend.mockReset();
    mockSend.mockResolvedValue({ data: { id: "m1" }, error: null, headers: null });
    mockKeysSet.mockReturnValue(true);
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 4,
      resetAt: new Date(),
    });
    fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        claude({ flags: ["Budget is low for a <senior> developer.", "Ask if 1 Feb is fixed."] })
      );
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("shows Claude's flags in the email and attaches the 3-page profile brief", async () => {
    expect((await post(FULL)).status).toBe(204);
    const email = sent();
    expect(email.html).toContain("AI flags");
    expect(email.html).toContain(
      '<li style="margin:0 0 4px">Budget is low for a &lt;senior&gt; developer.</li>'
    );
    expect(email.text).toContain(
      "AI FLAGS\n- Budget is low for a <senior> developer.\n- Ask if 1 Feb is fixed."
    );
    expect(email.attachments).toHaveLength(1);
    const [file] = email.attachments;
    expect(file.filename).toBe("Profile-brief-Test-GmbH.pdf");
    expect(file.contentType).toBe("application/pdf");
    expect(Buffer.from(file.content).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await PDFDocument.load(file.content)).getPageCount()).toBe(3);
  });

  it("sends Claude the answers only: never the contact, nor the answers that name people", async () => {
    await post(FULL);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body));
    const prompt = JSON.stringify(body);
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(prompt).toContain("Rough monthly budget per person: €4,000 to €5,500");
    for (const kept of [
      "probe@example.com",
      "Probe Person",
      "Test GmbH",
      "test.example",
      "Jonas Klein",
      "Lena Weber",
    ]) {
      expect(prompt).not.toContain(kept);
    }
  });

  it("keeps contact details out of what Claude reads, even inside an answer", async () => {
    await post({
      ...FULL,
      phone: "+49 170 1234567",
      answers: [
        ...FULL.answers,
        {
          s: "Budget and hiring",
          q: "Anything else?",
          a: "Call probe person on 0170 1234567, or write to probe@example.com or jobs@acme.example. TEST GMBH (test.example) starts 2027-02-01.",
        },
        {
          s: "Your team",
          q: "Who was your best hire, and what made them good?",
          a: "Mara Lindqvist: owned problems end to end.",
        },
      ],
    });
    const prompt = JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body)).messages[0].content;
    for (const kept of [
      "probe person",
      "1234567",
      "probe@example.com",
      "jobs@acme.example",
      "TEST GMBH",
      "test.example",
      "Mara Lindqvist",
    ]) {
      expect(prompt).not.toContain(kept);
    }
    // What the flags need stays: the budget, the date, the rest of the sentence.
    expect(prompt).toContain("Rough monthly budget per person: €4,000 to €5,500");
    expect(prompt).toContain("starts 2027-02-01");
  });

  it("sends Claude at most the first 40,000 characters of the answers", async () => {
    const answers = Array.from({ length: 100 }, (_, i) => ({
      s: "The role",
      q: `Question ${i}`,
      a: "word ".repeat(380),
    }));
    expect((await post({ ...BRIEF, answers })).status).toBe(204);
    const prompt: string = JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body)).messages[0].content;
    expect(prompt.length).toBeLessThan(40_200);
  });

  it("calls Claude no more once everyone's daily ceiling is spent: the email goes without flags", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockImplementation(async (_key, { bucket }) => ({
      allowed: bucket !== "novutalent-ai-day",
      remaining: 0,
      resetAt: new Date(),
    }));
    expect((await post(FULL)).status).toBe(204);
    expect(ratelimit.checkRateLimit).toHaveBeenCalledWith(
      expect.stringMatching(/^all:\d{4}-\d{2}-\d{2}$/),
      { bucket: "novutalent-ai-day", limit: 200, windowMs: 86_400_000 }
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent().html).not.toContain("AI flags");
    expect(sent().attachments).toHaveLength(1);
  });

  it("caps one visitor at 20 model calls a day, before they can spend everyone's", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockImplementation(async (_key, { bucket }) => ({
      allowed: bucket !== "novutalent-ai-ip-day",
      remaining: 0,
      resetAt: new Date(),
    }));
    expect((await post(FULL)).status).toBe(204);
    expect(ratelimit.checkRateLimit).toHaveBeenCalledWith("127.0.0.1", {
      bucket: "novutalent-ai-ip-day",
      limit: 20,
      windowMs: 86_400_000,
    });
    // Refused on their own cap, the shared one is never charged.
    const buckets = vi.mocked(ratelimit.checkRateLimit).mock.calls.map(([, c]) => c.bucket);
    expect(buckets).not.toContain("novutalent-ai-day");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent().html).not.toContain("AI flags");
    expect(sent().attachments).toHaveLength(1);
  });

  it("keeps the flags to three, each on one line", async () => {
    fetchSpy.mockResolvedValueOnce(claude({ flags: ["one\ntwo", "three", "four", "five"] }));
    await post(FULL);
    expect(sent().html.match(/<li /g)).toHaveLength(3);
    expect(sent().text).toContain("- one two\n- three\n- four\n");
    expect(sent().text).not.toContain("five");
  });

  it("shows no flag box when Claude has none", async () => {
    fetchSpy.mockResolvedValueOnce(claude({ flags: [] }));
    await post(FULL);
    expect(sent().html).not.toContain("AI flags");
    expect(sent().attachments).toHaveLength(1);
  });

  it("never lets a model failure block the email: it goes without flags, with the PDF", async () => {
    const failures = [
      () => fetchSpy.mockResolvedValueOnce(claude({ flags: ["x"] }, "end_turn", 529)),
      () => fetchSpy.mockResolvedValueOnce(claude({ flags: ["x"] }, "refusal")),
      () => fetchSpy.mockResolvedValueOnce(claude("{not json")),
      () => fetchSpy.mockResolvedValueOnce(claude({ notes: ["x"] })),
      () => fetchSpy.mockRejectedValueOnce(new Error("Request timeout after 8000ms")),
    ];
    for (const fail of failures) {
      mockSend.mockClear();
      fail();
      expect((await post(FULL)).status).toBe(204);
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(sent().html).not.toContain("AI flags");
      expect(sent().attachments).toHaveLength(1);
    }
  });

  it("never lets a PDF failure block the email: it goes without the PDF", async () => {
    vi.mocked(profileBriefPdf).mockRejectedValueOnce(new Error("pdf-lib broke"));
    expect((await post(FULL)).status).toBe(204);
    expect(sent().attachments).toBeUndefined();
    expect(sent().html).toContain("AI flags");
  });

  it("still sends a brief Google can't check, but unchecked: no AI flags, no PDF, and the email says so", async () => {
    expect((await post(FULL)).status).toBe(204); // a good answer first: no failures left over
    mockSend.mockClear();
    fetchSpy.mockClear();
    vi.mocked(profileBriefPdf).mockClear();
    mockSiteverify.mockImplementation(async () => {
      throw new Error("Request timeout after 5000ms");
    });
    for (let i = 0; i < 3; i++) expect((await post(FULL)).status).toBe(400);
    // Three failures in a row open the brief's circuit: the next brief asks Google nothing and goes.
    const asked = mockSiteverify.mock.calls.length;
    expect((await post(FULL)).status).toBe(204);
    expect(mockSiteverify).toHaveBeenCalledTimes(asked);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(profileBriefPdf).not.toHaveBeenCalled();
    expect(sent().attachments).toBeUndefined();
    expect(sent().html).not.toContain("AI flags");
    expect(sent().text).toContain(
      "The reCAPTCHA check couldn't run (Google didn't answer), so this brief wasn't checked for spam."
    );
    expect(sent().html).toContain(
      "The reCAPTCHA check couldn&#39;t run (Google didn&#39;t answer)"
    );
    // The contact form has a circuit of its own: it still asks Google.
    mockSiteverify.mockImplementationOnce(google({ success: true, hostname: "www.loveiq.org" }));
    expect(await verifyCaptcha("03AFcWeA_contact_form_token_0123456789", "127.0.0.1")).toBe(
      "passed"
    );
    // Closed again for the tests after this one: 30 s on, one good answer closes it.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 30_001 });
    mockSiteverify.mockImplementation(google(PASSED));
    expect((await post(FULL)).status).toBe(204);
    vi.useRealTimers();
  });

  it("still sends nothing for a honeypot or a probe", async () => {
    expect((await post({ ...FULL, hp: "x" })).status).toBe(204);
    expect(mockSend).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("profileBriefPdf", () => {
  const A = (s: string, q: string, a: string) => ({ s, q, a });
  const RICH = {
    company: "Acme GmbH",
    answers: [
      A("The role", "Roles", "Full-stack developer, Other"),
      A("The role", "Other role", "Data analyst"),
      A("The role", "Seniority", "Senior"),
      A("The role", "Ideal start date", "2027-02-01"),
      A("The role", "Where they work", "Hybrid"),
      A("The role", "Your location", "Berlin, Germany"),
      A("The role", "Working hours overlap", "6+ shared hours a day"),
      A("Must-haves and skills", "Must-have 1", "Ships production React"),
      A("Must-haves and skills", "Tools and programming languages", "TypeScript, React"),
      A("Must-haves and skills", "Years of experience, from", "4 years"),
      A("Must-haves and skills", "Years of experience, to", "8 years"),
      A("Working style", "Interpersonal style", "3 of 5"),
      A("Working style", "Influence style", "Any"),
      A("Budget and hiring", "Rough monthly budget per person", "€4,000 to €5,500"),
      A("Budget and hiring", "Budget approved", "Yes"),
      A("Budget and hiring", "Way of working", "Freelance, through us"),
    ],
  };

  it("draws Mark's three pages from the answers", async () => {
    const bytes = await profileBriefPdf(RICH);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
    const text = await pdfText(bytes);
    for (const shown of [
      "Profile brief · Acme GmbH",
      "Senior full-stack developer and data analyst.",
      "Senior · 4 to 8 years",
      "1 Feb 2027",
      "Hybrid · Berlin, Germany · 6+ shared hours a day",
      "€4,000 to €5,500 a month · approved",
      "Freelance, through novutalent",
      "Ships production React",
      "Up to €5,500 a month",
      "Page 1 of 3",
      "Page 3 of 3",
    ]) {
      expect(text).toContain(shown);
    }
  });

  it("spells letters the PDF fonts lack, and doesn't break on emoji", async () => {
    const bytes = await profileBriefPdf({
      company: "Čolić d.o.o.",
      answers: [A("Budget and hiring", "Anything else?", "Đorđe says hi 🙂, Ж")],
    });
    const text = await pdfText(bytes);
    expect(text).toContain("Colic d.o.o.");
    expect(text).toContain("Djordje says hi ?, ?");
  });

  it("flows long answers onto more pages, and counts them all", async () => {
    const long = "word ".repeat(800);
    const bytes = await profileBriefPdf({
      company: "Acme GmbH",
      answers: [
        A("The role", "What will they work on?", long),
        A("Why the role matters", "Why would a great candidate want this job?", long),
        A("Budget and hiring", "Anything else?", long),
      ],
    });
    const pages = (await PDFDocument.load(bytes)).getPageCount();
    expect(pages).toBeGreaterThan(3);
    expect(await pdfText(bytes)).toContain(`Page ${pages} of ${pages}`);
  });

  it("draws 4,000-character unbroken answers fast, each cut to a word's length", async () => {
    const blob = "x".repeat(4000);
    const started = performance.now();
    const bytes = await profileBriefPdf({
      company: blob,
      answers: [
        A("The role", "Roles", "Other"),
        A("The role", "Other role", blob),
        A("The role", "What will they work on?", blob),
        A("Must-haves and skills", "Must-have 1", blob),
        A("Must-haves and skills", "Tools and programming languages", blob),
        A("Budget and hiring", "Anything else?", blob),
      ],
    });
    expect(performance.now() - started).toBeLessThan(2000);
    // Each blob is cut to MAX_WORD characters: uncut, they would run to many more pages.
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeLessThanOrEqual(4);
    expect(await pdfText(bytes)).toContain("x…");
  });

  it("draws an 'Other' choice once, however often the list repeats it", async () => {
    const other = "Senior storefront engineer ".repeat(80).slice(0, 2000).trim();
    for (const [list, q] of [
      ["Roles", "Other role"],
      ["Fields of study", "Other field of study"],
    ] as const) {
      const started = performance.now();
      const bytes = await profileBriefPdf({
        company: "Acme GmbH",
        answers: [
          A("The role", list, Array(571).fill("Other").join(", ")),
          A("The role", q, other),
          A("Must-haves and skills", "Degree", "Required"),
        ],
      });
      // Each copy of the answer was drawn again: 571 of them made a 1.7 MB PDF in 5.7 s.
      expect(bytes.length, list).toBeLessThan(100_000);
      expect(performance.now() - started, list).toBeLessThan(1_000);
    }
  });

  it("names the file after the company", () => {
    expect(profileBriefName("Acme GmbH")).toBe("Profile-brief-Acme-GmbH.pdf");
    expect(profileBriefName("Čolić & Söhne")).toBe("Profile-brief-Colic-Sohne.pdf");
    expect(profileBriefName("../../etc")).toBe("Profile-brief-etc.pdf");
    expect(profileBriefName("!!!")).toBe("Profile-brief-client.pdf");
  });
});
