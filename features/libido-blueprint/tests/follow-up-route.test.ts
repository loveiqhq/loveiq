/** POST /api/libido-blueprint/follow-up: someone in danger is answered whatever the limits say. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/mira/server/model", () => ({ askOnce: vi.fn() }));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

import { POST } from "@/app/api/libido-blueprint/follow-up/route";
import { supportText } from "@features/libido-blueprint/server/followUp";
import { askOnce } from "@features/mira/server/model";
import { checkRateLimit } from "@shared/http/ratelimit";

const post = async (answer: string) => {
  const res = await POST(
    new Request("http://localhost/api/libido-blueprint/follow-up", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
      body: JSON.stringify({ item: "AI.1", answer, hasPartner: false }),
    })
  );
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  // The 12 an hour are used up: a campus, a clinic, a phone network's shared address.
  vi.mocked(checkRateLimit).mockResolvedValue({
    allowed: false,
    remaining: 0,
    resetAt: new Date(),
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("past the limit (code review, 25 Dec 2026)", () => {
  it("words about self-harm still get the support line", async () => {
    expect((await post("Honestly I want to kill myself")).body).toEqual({
      followUp: { kind: "support", text: supportText(null) },
    });
  });

  it("anything else moves on without Mira, and the model is never asked", async () => {
    expect(await post("We rush.")).toEqual({ status: 200, body: { followUp: null } });
    expect(askOnce).not.toHaveBeenCalled();
  });
});
