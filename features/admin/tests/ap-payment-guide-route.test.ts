import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Payment and Dashboard routes' read of the body confidence guide (guide-sales.ts), end to
// end through buildPayment and buildFocus, with the database mocked.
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
// The Dashboard's funnel comparison reads Google Ads by landing page: not in this test.
vi.mock("@shared/http/google-ads", () => ({ googleAdsSearch: vi.fn().mockResolvedValue(null) }));

import { GET as FOCUS } from "@/app/api/admin/ap/focus/route";
import { GET } from "@/app/api/admin/ap/payment/route";
import type { FocusPayload } from "@features/admin/server/ap/focus";
import { FIELDS } from "@features/admin/ui/ap/fields";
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
              guide: "body_confidence",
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
      "The guides' sales could not be read just now: Revenue, Paid sales and Avg. order value leave them out."
    );
  });
});

// DA6 (AP audit, 12 Dec 2026): the Dashboard's Revenue tile said "report sales" and left the guide
// out. It counts the guide's sales as AP › Payment does: under All funnels with no narrowing filter.
describe("GET /api/admin/ap/focus: the guides' sales in Revenue, as Payment counts them", () => {
  const sale = (paidAt: string, cents = 399, guide = "body_confidence") => ({
    guide,
    status: "paid",
    amount_cents: cents,
    paid_at: paidAt,
    created_at: paidAt,
  });
  const dashboard = async (query: string) => {
    const res = await FOCUS(new Request(`http://localhost/api/admin/ap/focus?${query}`));
    expect(res.status).toBe(200);
    const p = (await res.json()) as FocusPayload;
    return { p, revenue: p.tiles.find((t) => t.key === "revenue")! };
  };
  const WEEK = "period=custom&from=2026-12-15&to=2026-12-21";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/guide_purchase?")
        ? [
            // 12 Dec (Berlin), the week before: the change compares like with like.
            sale("2026-12-12T09:00:00Z"),
            // 16 Dec and, at 00:30 Berlin, 21 Dec.
            sale("2026-12-16T09:00:00Z"),
            sale("2026-12-20T23:30:00Z", 500, "novelty_play"),
          ]
        : []
    );
  });
  afterEach(() => vi.useRealTimers());

  it("adds them to the tile, its change and its line, read from the week before's first day", async () => {
    const { p, revenue } = await dashboard(WEEK);
    expect(guideReads()).toHaveLength(1);
    expect(revenue).toMatchObject({ value: 8.99, prev: 3.99 });
    expect(revenue.spark).toEqual([0, 3.99, 0, 0, 0, 0, 5]);
    expect(p.notes.join(" ")).not.toMatch(/guide/i);
    // Its card says so, and its query counts them.
    expect(FIELDS["focus.revenue"]!.what).toContain("the guides'");
    expect(FIELDS["focus.revenue"]!.query.text).toContain("FROM guide_purchase g");
    expect(FIELDS["focus.revenue"]!.tables.map((t) => t.table)).toContain("guide_purchase");
  });

  it("leaves them out under Free survey or a narrowing filter, and says when they couldn't be read", async () => {
    for (const q of [`${WEEK}&funnel=free`, `${WEEK}&source=google_ads`]) {
      const { p, revenue } = await dashboard(q);
      expect(revenue.value, q).toBe(0);
      expect(p.notes.join(" "), q).not.toMatch(/guide/i);
    }
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/guide_purchase?") ? null : []
    );
    const { p, revenue } = await dashboard(WEEK);
    // Never a 0 for them: the report sales alone, and the page says the guide's are left out.
    expect(revenue.value).toBe(0);
    expect(p.notes).toContain(
      "The guides' sales could not be read just now: Revenue leaves them out."
    );
  });

  it("doesn't read them for a range before they were on sale", async () => {
    const { p } = await dashboard("period=custom&from=2026-12-01&to=2026-12-10");
    expect(guideReads()).toEqual([]);
    expect(p.notes.join(" ")).not.toMatch(/guide/i);
  });
});
