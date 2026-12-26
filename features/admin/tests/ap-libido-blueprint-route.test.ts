import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
const mockCountRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: (...args: unknown[]) => mockCountRows(...args),
  POSTGREST_MAX_ROWS: 1000,
}));
const mockLogger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({ default: mockLogger }));

import { GET } from "@/app/api/admin/ap/libido-blueprint/route";
import { MISSING } from "@features/admin/server/ap/libido-blueprint";

const url = (query: string) => `http://localhost/api/admin/ap/libido-blueprint?${query}`;
const RANGE = "period=custom&from=2026-12-08&to=2026-12-14";
const reads = () => mockFetchAllRows.mock.calls.map(([p]) => p as string);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-19T10:00:00Z"));
  mockVerifyAdminSession.mockResolvedValue({ email: "mb@loveiq.org", role: "viewer" });
  mockCheckRateLimit.mockResolvedValue({ allowed: true });
  mockFetchAllRows.mockResolvedValue([]);
  mockCountRows.mockResolvedValue(0);
  mockSupabaseFetch.mockResolvedValue({ ok: true, status: 200, json: async () => [] });
});
afterEach(() => vi.useRealTimers());

describe("GET /api/admin/ap/libido-blueprint", () => {
  it("answers 401 without a session, 403 without a role and 429 over the limit, reading nothing", async () => {
    mockVerifyAdminSession.mockResolvedValueOnce(null);
    expect((await GET(new Request(url(RANGE)))).status).toBe(401);
    mockVerifyAdminSession.mockResolvedValueOnce({ email: "x@loveiq.org", role: "none" });
    expect((await GET(new Request(url(RANGE)))).status).toBe(403);
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false });
    expect((await GET(new Request(url(RANGE)))).status).toBe(429);
    expect(mockFetchAllRows).not.toHaveBeenCalled();
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
    expect(mockCheckRateLimit.mock.calls[0]![1]).toMatchObject({
      bucket: "admin-ap-libido-blueprint",
    });
  });

  it("reads one window, from the period before to the range's last day, and is never cached", async () => {
    const res = await GET(new Request(url(RANGE)));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    // 1 Dec (the period before's first Berlin day) to the end of 14 Dec.
    expect(reads()).toHaveLength(3);
    for (const p of reads().slice(0, 2)) {
      expect(p).toContain("gte.2026-11-30T23%3A00%3A00.000Z");
      expect(p).toContain("lt.2026-12-14T23%3A00%3A00.000Z");
    }
    expect(reads()[2]).toContain("&day=gte.2026-12-01&day=lte.2026-12-14&");
    // The later steps have no period before on the page, so they are counted in the range alone.
    for (const [p] of mockCountRows.mock.calls)
      expect(p).toContain("&day=gte.2026-12-08&day=lte.2026-12-14");
    expect(mockCountRows).toHaveBeenCalledTimes(10);
    const body = (await res.json()) as { tiles: unknown[]; compare: { from: string } | null };
    expect(body.tiles).toHaveLength(12);
    expect(body.compare).toMatchObject({ from: "2026-12-01" });
  });

  it("reads the cookie banner's answers for the range alone, and shows the company site's", async () => {
    const day = { day: "2026-12-09", acceptAll: 1, rejectAll: 1, custom: 1, changes: 2 };
    mockSupabaseFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        { ...day, site: "appliedpsychometrics.org", first: 3, analytics: 2, advertisement: 0 },
        { ...day, site: "loveiq.org", first: 900, analytics: 900, advertisement: 900 },
      ],
    });
    const body = await (await GET(new Request(url(RANGE)))).json();
    expect(mockSupabaseFetch).toHaveBeenCalledTimes(1);
    expect(mockSupabaseFetch).toHaveBeenCalledWith(
      "/rest/v1/rpc/ap_cookie_consent",
      expect.objectContaining({
        body: JSON.stringify({ p_from: "2026-12-08", p_to: "2026-12-14" }),
      })
    );
    expect(body.cookies.rows[0]).toEqual({ label: "Answers", values: [3, null] });
  });

  it("reads only the range while it runs into today, and compares nothing", async () => {
    const res = await GET(new Request(url("period=today")));
    expect(res.status).toBe(200);
    for (const p of reads().slice(0, 2)) expect(p).toContain("gte.2026-12-18T23%3A00%3A00.000Z");
    expect(reads()[2]).toContain("&day=gte.2026-12-19&day=lte.2026-12-19&");
    expect(((await res.json()) as { compare: unknown }).compare).toBeNull();
  });

  it("says the tables aren't on this database yet, without an alert", async () => {
    mockFetchAllRows.mockResolvedValue(null);
    mockSupabaseFetch.mockResolvedValue({ ok: false, status: 404 });
    const res = await GET(new Request(url(RANGE)));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ missing: MISSING, tiles: [] });
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it("fails with a plain error when a read fails", async () => {
    mockFetchAllRows.mockResolvedValue(null);
    mockSupabaseFetch.mockResolvedValue({ ok: true, status: 200 });
    const res = await GET(new Request(url(RANGE)));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to load the Libido Blueprint page." });
    expect(mockLogger.error).toHaveBeenCalled();
  });
});
