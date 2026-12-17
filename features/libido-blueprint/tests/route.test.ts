/**
 * POST /api/libido-blueprint: off unless switched on, the usual CSRF / rate / input gates, nothing stored
 * under 18, only real and shown questions stored, and the result computed on the server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 4, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));

import { POST } from "@/app/api/libido-blueprint/route";
import { supabaseFetch } from "@features/admin/server/supabase";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

import { MIA } from "./mia";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/libido-blueprint", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
      body: JSON.stringify(body),
    })
  );
const inserted = () => JSON.parse(String(vi.mocked(supabaseFetch).mock.calls[0]![1]!.body));
/** When "I agree" was pressed: a minute before the answers arrive. */
const consentAt = () => new Date(Date.now() - 60_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  vi.mocked(supabaseFetch).mockResolvedValue(
    new Response(JSON.stringify([{ id: "r1" }]), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    })
  );
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/libido-blueprint", () => {
  it("is off unless LIBIDO_BLUEPRINT_ENABLED is true", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "");
    expect((await post({ answers: MIA, consent: true, consentAt: consentAt() })).status).toBe(404);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses a bad CSRF token, the rate limit, a missing consent and invalid answers", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await post({ answers: MIA, consent: true, consentAt: consentAt() })).status).toBe(403);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await post({ answers: MIA, consent: true, consentAt: consentAt() })).status).toBe(429);
    expect((await post({ answers: MIA, consentAt: consentAt() })).status).toBe(400);
    expect((await post({ answers: MIA, consent: true })).status).toBe(400);
    const tooOld = new Date(Date.now() - 8 * 24 * 3600_000).toISOString();
    expect((await post({ answers: MIA, consent: true, consentAt: tooOld })).status).toBe(400);
    expect(
      (await post({ answers: { ...MIA, "A1.1": 9 }, consent: true, consentAt: consentAt() })).status
    ).toBe(400);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("stores nothing for someone under 18 (L1)", async () => {
    expect(
      (await post({ answers: { ...MIA, "INT.A": 16 }, consent: true, consentAt: consentAt() }))
        .status
    ).toBe(403);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("stores only real questions the person was shown, and the server's own result", async () => {
    const at = consentAt();
    const res = await post({
      answers: {
        ...MIA,
        "INT.P": "yes",
        junk: "x",
        "AI.1": "I want to feel close again.",
        "AI.1.M_question": "That matters. If nothing changes, where do you worry this leads?",
        "AI.1.M": "Further apart.",
        "AI.2.M_question": "A question with no answer it was for.",
      },
      consent: true,
      consentAt: at,
      result: { forged: true },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe("r1");
    expect(body.result.lines.P.score).toBe(22);
    const row = inserted();
    expect(row.answers).not.toHaveProperty("junk");
    expect(row.answers).not.toHaveProperty("INT.P");
    expect(row.result.acc.percentile).toBe(88);
    expect(row).toMatchObject({
      spec_version: "1.4",
      consent_version: "libido-consent-2026-12-16",
      consent_at: at,
    });
    // The AI answer, Mira's question and the answer to it are kept together (L16, Data sheet).
    expect(row.answers).toMatchObject({
      "AI.1": "I want to feel close again.",
      "AI.1.M_question": "That matters. If nothing changes, where do you worry this leads?",
      "AI.1.M": "Further apart.",
    });
    expect(row.answers).not.toHaveProperty("AI.2.M_question");
  });

  it("says so when the save fails", async () => {
    vi.mocked(supabaseFetch).mockResolvedValueOnce(new Response("no", { status: 500 }));
    expect((await post({ answers: MIA, consent: true, consentAt: consentAt() })).status).toBe(500);
  });
});
