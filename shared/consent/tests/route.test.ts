import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: vi.fn().mockResolvedValue(true),
  verifyCsrfHeaderOrBody: vi.fn().mockResolvedValue(true),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 19, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import * as csrf from "@shared/http/csrf";
import * as ratelimit from "@shared/http/ratelimit";
import { POST } from "@/app/api/consent/route";

const ANSWER = {
  consentId: "dGVzdGlkdGVzdGlkdGVzdGlk",
  choice: "custom",
  functional: false,
  analytics: true,
  advertisement: false,
  version: "2026-12-04",
  path: "/survey",
};

function makeRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/consent", {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": "t", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const insertedRow = () => JSON.parse(mockSupabaseFetch.mock.calls[0]![1].body);

describe("POST /api/consent", () => {
  beforeEach(() => {
    mockSupabaseFetch.mockReset();
    mockSupabaseFetch.mockResolvedValue(new Response(null, { status: 201 }));
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockClear().mockResolvedValue(true);
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 19,
      resetAt: new Date(),
    });
  });

  it("stores the answer as one row of the consent log", async () => {
    const res = await POST(makeRequest(ANSWER, { "cloudfront-viewer-country": "DE" }));
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch.mock.calls[0]![0]).toBe("/rest/v1/cookie_consent_log");
    expect(insertedRow()).toEqual({
      site: "loveiq.org",
      consent_id: "dGVzdGlkdGVzdGlkdGVzdGlk",
      choice: "custom",
      functional: false,
      analytics: true,
      advertisement: false,
      banner_version: "2026-12-04",
      path: "/survey",
      country: "DE",
    });
  });

  it("keeps only the first part of the path, so a report link's token is never stored", async () => {
    await POST(makeRequest({ ...ANSWER, path: "/report/rpt_SECRET?x=1#y" }));
    expect(insertedRow().path).toBe("/report");
    mockSupabaseFetch.mockClear();
    await POST(makeRequest({ ...ANSWER, path: "/Weird Path!/x" }));
    expect(insertedRow().path).toBeNull();
  });

  it("refuses a same-site request without a valid CSRF token", async () => {
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    expect((await POST(makeRequest(ANSWER))).status).toBe(403);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("takes a sister site's answer (novutalent.com) by its Origin, sent as plain text", async () => {
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    const res = await POST(
      makeRequest(JSON.stringify(ANSWER), {
        origin: "https://novutalent.com",
        "content-type": "text/plain;charset=UTF-8",
      })
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://novutalent.com");
    expect(insertedRow().site).toBe("novutalent.com");
  });

  it("names the company's site when its banner was answered there", async () => {
    const request = makeRequest(
      { ...ANSWER, path: "/libido-blueprint" },
      { host: "appliedpsychometrics.org", origin: "https://appliedpsychometrics.org" }
    );
    expect((await POST(request)).status).toBe(204);
    expect(insertedRow()).toMatchObject({
      site: "appliedpsychometrics.org",
      path: "/libido-blueprint",
    });
    // Without the site's own Origin, the CSRF check holds as on any page of ours.
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    expect((await POST(makeRequest(ANSWER, { host: "appliedpsychometrics.org" }))).status).toBe(
      403
    );
  });

  it("takes an answer from the company's static pages, which hold no CSRF cookie, by their own Origin", async () => {
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    const from = (host: string, origin: string) =>
      POST(makeRequest({ ...ANSWER, path: "/libido-test" }, { host, origin }));
    for (const host of ["appliedpsychometrics.org", "staging.appliedpsychometrics.org"]) {
      mockSupabaseFetch.mockClear();
      expect((await from(host, `https://${host}`)).status, host).toBe(204);
      expect(insertedRow()).toMatchObject({
        site: "appliedpsychometrics.org",
        path: "/libido-test",
      });
    }
    mockSupabaseFetch.mockClear();
    for (const [host, origin] of [
      ["appliedpsychometrics.org", "https://evil.example"],
      ["appliedpsychometrics.org", "http://appliedpsychometrics.org"],
      ["appliedpsychometrics.org", "https://staging.appliedpsychometrics.org"],
      // The rule is the company's alone: loveiq.org's own pages hold the cookie.
      ["www.loveiq.org", "https://www.loveiq.org"],
      ["www.loveiq.org", "https://appliedpsychometrics.org"],
    ] as const)
      expect((await from(host, origin)).status, `${origin} to ${host}`).toBe(403);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("on the company's site Accept all is a yes to analytics alone: its banner asks nothing else", async () => {
    const yes = { ...ANSWER, choice: "accept_all" };
    const there = { host: "appliedpsychometrics.org" };
    expect((await POST(makeRequest(yes, there))).status).toBe(204);
    expect(insertedRow()).toMatchObject({
      choice: "accept_all",
      functional: false,
      analytics: true,
      advertisement: false,
    });
    for (const wrong of [
      { ...yes, analytics: false },
      { ...yes, advertisement: true },
      { ...yes, choice: "reject_all", analytics: false, advertisement: true },
    ])
      expect((await POST(makeRequest(wrong, there))).status).toBe(400);
    // Everywhere else it covers every switch.
    expect((await POST(makeRequest(yes))).status).toBe(400);
  });

  it("gives any other Origin the CSRF check", async () => {
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    const res = await POST(makeRequest(ANSWER, { origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("rate-limits per address", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await POST(makeRequest(ANSWER))).status).toBe(429);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses bodies that are not an answer", async () => {
    for (const body of [
      "not json",
      { ...ANSWER, consentId: "short" },
      { ...ANSWER, choice: "maybe" },
      { ...ANSWER, analytics: "yes" },
      { ...ANSWER, version: "DROP TABLE" },
      { ...ANSWER, extra: 1 },
      // An answer that contradicts its own categories.
      { ...ANSWER, choice: "accept_all", analytics: false },
      { ...ANSWER, choice: "reject_all", advertisement: true },
    ]) {
      expect((await POST(makeRequest(body))).status, JSON.stringify(body)).toBe(400);
    }
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("writes nothing for our own probes, and answers them the same", async () => {
    const res = await POST(makeRequest(ANSWER, { cookie: "__Host-csrf=t; loveiq_probe=1" }));
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("answers 500 without details when the database refuses", async () => {
    mockSupabaseFetch.mockResolvedValue(new Response("boom", { status: 500 }));
    const res = await POST(makeRequest(ANSWER));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to save your choice." });
  });
});
