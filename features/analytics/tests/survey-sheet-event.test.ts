import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfHeaderOrBody: vi.fn().mockResolvedValue(true),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 29, resetAt: new Date() }),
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
import logger from "@shared/observability/logger";
import { POST } from "@/app/api/survey-sheet-event/route";

const SESSION = "550e8400-e29b-41d4-a716-446655440000";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CLICK_THROUGH = {
  session_id: SESSION,
  sheet: "upsell",
  question_id: "14021",
  event: "closed",
  via: "keep_going",
  ticked: true,
  ms_open: 5120,
};

/** As the browser's beacon sends it: a string body, text/plain, the CSRF token inside. */
function beacon(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/survey-sheet-event", {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8", "user-agent": IPHONE, ...headers },
    body: typeof body === "string" ? body : JSON.stringify({ _csrf: "token", ...(body as object) }),
  });
}

const stored = () => JSON.parse(mockSupabaseFetch.mock.calls[0]![1].body as string);

describe("POST /api/survey-sheet-event", () => {
  beforeEach(() => {
    mockSupabaseFetch.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockReset().mockResolvedValue(true);
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 29,
      resetAt: new Date(),
    });
    vi.mocked(logger.warn).mockClear();
  });

  it("stores the upsell's click-through: premium picked, Next pressed, how long it was open", async () => {
    const res = await POST(beacon(CLICK_THROUGH));
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).toHaveBeenCalledTimes(1);
    expect(mockSupabaseFetch.mock.calls[0]![0]).toBe("/rest/v1/survey_sheet_event");
    expect(mockSupabaseFetch.mock.calls[0]![1]).toMatchObject({ method: "POST" });
    // Phone or computer only: never the User-Agent, the IP or the CSRF token.
    expect(stored()).toEqual({ ...CLICK_THROUGH, device_type: "iOS" });
  });

  it("stores a sheet's opening, and the opt-in's miss-out sheet with its outcome", async () => {
    await POST(
      beacon({ session_id: SESSION, sheet: "science", question_id: "02004", event: "shown" })
    );
    expect(stored()).toEqual({
      session_id: SESSION,
      sheet: "science",
      question_id: "02004",
      event: "shown",
      device_type: "iOS",
    });
    mockSupabaseFetch.mockClear();
    await POST(
      beacon({
        session_id: SESSION,
        sheet: "missOut",
        question_id: "16015",
        event: "closed",
        outcome: "yes",
        ms_open: 3000,
      })
    );
    expect(stored()).toMatchObject({ sheet: "missOut", outcome: "yes", ms_open: 3000 });
  });

  it("stores a micro-reward's statistics: shown, and closed by their 4 seconds", async () => {
    await POST(
      beacon({ session_id: SESSION, sheet: "microReward1", question_id: "11003", event: "shown" })
    );
    expect(stored()).toMatchObject({ sheet: "microReward1", question_id: "11003", event: "shown" });
    mockSupabaseFetch.mockClear();
    const res = await POST(
      beacon({
        session_id: SESSION,
        sheet: "microReward6",
        question_id: "09013",
        event: "closed",
        via: "timer",
        ms_open: 4000,
      })
    );
    expect(res.status).toBe(204);
    expect(stored()).toMatchObject({ sheet: "microReward6", via: "timer", ms_open: 4000 });
  });

  it("checks the beacon's body token, and refuses a request that fails it", async () => {
    vi.mocked(csrf.verifyCsrfHeaderOrBody).mockResolvedValue(false);
    const res = await POST(beacon({ ...CLICK_THROUGH, _csrf: "forged" }));
    expect(res.status).toBe(403);
    expect(vi.mocked(csrf.verifyCsrfHeaderOrBody).mock.calls[0]![1]).toBe("forged");
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("is rate-limited on a bucket of its own", async () => {
    vi.mocked(ratelimit.checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    const res = await POST(beacon(CLICK_THROUGH));
    expect(res.status).toBe(429);
    expect(vi.mocked(ratelimit.checkRateLimit).mock.calls[0]![1]).toMatchObject({
      bucket: "survey-sheet-event",
      limit: 30,
    });
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses a sheet the survey doesn't have, a bad session or event, free text and a broken body", async () => {
    for (const bad of [
      { ...CLICK_THROUGH, sheet: "nope" },
      { ...CLICK_THROUGH, session_id: "s-1765900000-abc" },
      { ...CLICK_THROUGH, event: "clicked" },
      { ...CLICK_THROUGH, via: "Robert'); DROP TABLE x;--" },
      { ...CLICK_THROUGH, outcome: "maybe" },
      { ...CLICK_THROUGH, ms_open: 12.5 },
    ]) {
      expect((await POST(beacon(bad))).status).toBe(400);
    }
    expect((await POST(beacon("{not json"))).status).toBe(400);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("clamps how long a sheet was open to a day, and never below 0", async () => {
    await POST(beacon({ ...CLICK_THROUGH, ms_open: 9_000_000_000 }));
    expect(stored().ms_open).toBe(86_400_000);
    mockSupabaseFetch.mockClear();
    await POST(beacon({ ...CLICK_THROUGH, ms_open: -40 }));
    expect(stored().ms_open).toBe(0);
  });

  it("writes nothing for our own probes, and answers them the same", async () => {
    const res = await POST(beacon(CLICK_THROUGH, { cookie: "__Host-csrf=t; loveiq_probe=1" }));
    expect(res.status).toBe(204);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("answers the same and warns when the insert fails or throws", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    expect((await POST(beacon(CLICK_THROUGH))).status).toBe(204);
    mockSupabaseFetch.mockRejectedValueOnce(new Error("timeout"));
    expect((await POST(beacon(CLICK_THROUGH))).status).toBe(204);
    expect(vi.mocked(logger.warn)).toHaveBeenCalledTimes(2);
  });
});
