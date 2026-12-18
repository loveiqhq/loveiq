import { describe, it, expect, vi, beforeEach } from "vitest";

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

import * as ratelimit from "@shared/http/ratelimit";
import { POST, briefEmail, type Brief } from "@/app/api/novutalent/brief/route";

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

describe("POST /api/novutalent/brief", () => {
  beforeEach(() => {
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
  });

  it("answers a filled honeypot and our probes with 204, and sends nothing", async () => {
    expect((await post({ ...BRIEF, hp: "http://spam.example" })).status).toBe(204);
    expect((await post(BRIEF, "https://novutalent.com", "loveiq_probe=1")).status).toBe(204);
    expect(mockSend).not.toHaveBeenCalled();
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
