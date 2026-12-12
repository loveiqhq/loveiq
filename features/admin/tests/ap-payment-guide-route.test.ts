import { beforeEach, describe, expect, it, vi } from "vitest";

// The Payment route's read of the body confidence guide (guide-sales.ts), end to end through
// buildPayment, with the database mocked.
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: vi.fn().mockResolvedValue({ email: "mb@loveiq.org", role: "admin" }),
}));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(async (path: string) =>
    path === "/rest/v1/rpc/ap_facts"
      ? {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            visits: [],
            starts: [],
            subs: [],
            money: [],
            checkouts: [],
            intro: [],
            invites: [],
            quotes: [],
          }),
        }
      : { ok: false, status: 404, headers: new Headers(), json: async () => null }
  ),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn().mockResolvedValue(0),
  POSTGREST_MAX_ROWS: 1000,
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET } from "@/app/api/admin/ap/payment/route";
import { clearFactsCache } from "@features/admin/server/ap/facts";
import type { PaymentPayload } from "@features/admin/server/ap/payment";

const guideReads = () =>
  mockFetchAllRows.mock.calls.filter(([p]) => (p as string).startsWith("/rest/v1/guide_purchase?"));
const get = async (from: string, to: string) => {
  const res = await GET(
    new Request(`http://localhost/api/admin/ap/payment?period=custom&from=${from}&to=${to}`)
  );
  expect(res.status).toBe(200);
  return (await res.json()) as PaymentPayload;
};
const guideRow = (p: PaymentPayload) => p.types.rows.find((r) => r.key === "guide");

beforeEach(() => {
  mockFetchAllRows.mockReset();
  clearFactsCache();
});

describe("GET /api/admin/ap/payment: the body confidence guide", () => {
  it("reads its sales from its first day on sale and counts them in the money", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/guide_purchase?")
        ? [
            // 23:00 Berlin on 11 Dec 2026.
            {
              status: "paid",
              amount_cents: 399,
              paid_at: "2026-12-11T22:00:00Z",
              created_at: "2026-12-11T21:58:00Z",
            },
          ]
        : []
    );
    const p = await get("2026-12-11", "2026-12-11");
    expect(guideReads()).toHaveLength(1);
    expect(p.tiles.find((t) => t.key === "revenue")!.value).toBe(3.99);
    expect(p.tiles.find((t) => t.key === "sales")!.value).toBe(1);
    expect(guideRow(p)).toMatchObject({ live: true, sales: 1, revenue: 3.99, base: 1 });
  });

  it("doesn't read it before then, and says so when the read fails", async () => {
    mockFetchAllRows.mockResolvedValue([]);
    const before = await get("2026-12-01", "2026-12-10");
    expect(guideReads()).toEqual([]);
    expect(guideRow(before)).toBeUndefined();
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/guide_purchase?") ? null : []
    );
    const failed = await get("2026-12-11", "2026-12-11");
    expect(guideRow(failed)).toMatchObject({
      live: false,
      line: "Its sales could not be read just now",
    });
    expect(failed.notes).toContain(
      "The body confidence guide's sales could not be read just now: Revenue, Paid sales and Avg. order value leave them out."
    );
  });
});
