import { beforeEach, describe, expect, it, vi } from "vitest";

const mockVerifyAdminSession = vi.fn();
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...(args as [])),
}));
const mockCheckRateLimit = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
const mockSupabaseFetch = vi.fn();
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
const mockLogger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({ default: mockLogger }));

import { GET } from "@/app/api/admin/ap/opt-ins/route";
import { clearFactsCache } from "@features/admin/server/ap/facts";

const json = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  headers: new Headers(),
  json: async () => body,
});
const finisher = (id: number, day: string) => ({
  id,
  day,
  at: `${day}T10:00:00Z`,
  uid: 100 + id,
  userFirstAt: `${day}T10:00:00Z`,
  src: "google",
  med: "cpc",
});
const facts = (subs: unknown[]) => ({
  visits: [],
  starts: [],
  subs,
  money: [],
  checkouts: [],
  intro: [],
  invites: [],
  quotes: [],
});

// 1 to 14 Nov 2026 against the 14 days before: 18 to 31 Oct.
const THIS = {
  from: "2026-11-01",
  subs: [finisher(1, "2026-11-03"), finisher(2, "2026-11-04")],
  yes: [1],
};
const PREV = {
  from: "2026-10-18",
  subs: [11, 12, 13, 14].map((id) => finisher(id, `2026-10-${id + 9}`)),
  yes: [11],
};
let previousFails = false;
let readsFail = false;

const url = (from = THIS.from, to = "2026-11-14") =>
  `http://localhost/api/admin/ap/opt-ins?period=custom&from=${from}&to=${to}`;

beforeEach(() => {
  vi.clearAllMocks();
  clearFactsCache();
  previousFails = false;
  readsFail = false;
  mockVerifyAdminSession.mockResolvedValue({ email: "mb@loveiq.org", role: "viewer" });
  mockCheckRateLimit.mockResolvedValue({ allowed: true });
  mockSupabaseFetch.mockImplementation(async (path: string, init?: { body?: string }) => {
    if (path !== "/rest/v1/rpc/ap_facts") return json(null, 404);
    const { p_from } = JSON.parse(init?.body ?? "{}") as { p_from?: string };
    if (p_from === PREV.from && previousFails) return json({ message: "boom" }, 500);
    return json(facts(p_from === THIS.from ? THIS.subs : p_from === PREV.from ? PREV.subs : []));
  });
  mockFetchAllRows.mockImplementation(async (path: string) => {
    if (readsFail) return null;
    // The window's first instant names the period: 1 Nov starts at 23:00 UTC on 31 Oct.
    const period = path.includes("gte.2026-10-31T23") ? THIS : PREV;
    return period.subs.map((s) => ({
      id: s.id,
      marketing_opt_in: period.yes.includes(s.id),
      created_date_time: `${s.day}T10:00:00+00:00`,
    }));
  });
});

describe("GET /api/admin/ap/opt-ins", () => {
  it("answers 401 without a session and 429 over the limit, reading nothing", async () => {
    mockVerifyAdminSession.mockResolvedValueOnce(null);
    expect((await GET(new Request(url()))).status).toBe(401);
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false });
    expect((await GET(new Request(url()))).status).toBe(429);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
    expect(mockFetchAllRows).not.toHaveBeenCalled();
    expect(mockCheckRateLimit.mock.calls[0]![1]).toMatchObject({ bucket: "admin-ap-opt-ins" });
  });

  it("reads the range and the period before, and is never cached", async () => {
    const res = await GET(new Request(url()));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    const factsRead = mockSupabaseFetch.mock.calls
      .map(([, init]) => JSON.parse((init as { body: string }).body))
      .sort((a, b) => a.p_from.localeCompare(b.p_from));
    expect(factsRead).toEqual([
      { p_from: PREV.from, p_to: "2026-10-31" },
      { p_from: THIS.from, p_to: "2026-11-14" },
    ]);
    expect(mockFetchAllRows).toHaveBeenCalledTimes(2);
    const body = (await res.json()) as {
      tiles: Array<{ key: string; value: number | null; prev: number | null }>;
    };
    expect(body.tiles.find((t) => t.key === "email")).toMatchObject({ value: 1 / 2, prev: 1 / 4 });
  });

  it("reads no period before that starts before the email opt-in was asked", async () => {
    // 22 May to 4 Jun against 8 to 21 May: nobody was asked then.
    const res = await GET(new Request(url("2026-05-22", "2026-06-04")));
    expect(res.status).toBe(200);
    expect(mockSupabaseFetch).toHaveBeenCalledTimes(1);
    expect(mockFetchAllRows).toHaveBeenCalledTimes(1);
  });

  it("shows the cards uncompared when the period before can't be read", async () => {
    previousFails = true;
    const res = await GET(new Request(url()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tiles: Array<{ prev: number | null }> };
    expect(body.tiles.every((t) => t.prev === null)).toBe(true);
    expect(mockLogger.warn).toHaveBeenCalled();
  });

  it("fails with a plain error when the range's own opt-ins can't be read", async () => {
    readsFail = true;
    const res = await GET(new Request(url()));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to load the opt-ins page." });
    expect(mockLogger.error).toHaveBeenCalled();
  });
});
