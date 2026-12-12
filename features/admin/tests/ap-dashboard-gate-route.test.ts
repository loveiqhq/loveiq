import { beforeEach, describe, expect, it, vi } from "vitest";

// The Assessment A dashboard's route reads who saw the pre-unlock page (personal_report's
// initial_gate_seen_at) for the journey's step 5, from the range's first day.
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: vi.fn().mockResolvedValue({ email: "mb@loveiq.org", role: "admin" }),
}));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
const mockSupabaseFetch = vi.fn();
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn().mockResolvedValue(0),
  POSTGREST_MAX_ROWS: 1000,
}));
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: vi.fn().mockResolvedValue({ ok: false, error: "not in this test" }),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET } from "@/app/api/admin/ap/assessment/route";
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
  openedAt: null,
});
const SEEN = "/rest/v1/personal_report?initial_gate_seen_at=";
const seenReads = () =>
  mockFetchAllRows.mock.calls.map(([p]) => String(p)).filter((p) => p.startsWith(SEEN));

beforeEach(() => {
  vi.clearAllMocks();
  clearFactsCache();
  mockSupabaseFetch.mockImplementation(async (path: string) =>
    path === "/rest/v1/rpc/ap_facts"
      ? json({
          visits: [],
          starts: [],
          subs: [finisher(1, "2026-11-03"), finisher(2, "2026-11-04")],
          money: [],
          checkouts: [],
          intro: [],
          invites: [],
          quotes: [],
        })
      : json(null, 404)
  );
});

const step5 = async (from: string, to: string) => {
  const res = await GET(
    new Request(`http://localhost/api/admin/ap/assessment?period=custom&from=${from}&to=${to}`)
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { journey: Array<{ n: number; value: number | null }> };
  return body.journey.find((j) => j.n === 5);
};

describe("GET /api/admin/ap/assessment: who saw the pre-unlock page", () => {
  it("reads the page's viewers from the range's first Berlin day", async () => {
    mockFetchAllRows.mockImplementation(async (p: string) =>
      p.startsWith(SEEN) ? [{ survey_submission_id: 1 }] : []
    );
    expect(await step5("2026-11-02", "2026-11-08")).toMatchObject({
      value: 1,
      step: "50.0% of submits",
    });
    expect(seenReads()).toEqual([
      `${SEEN}gte.${encodeURIComponent("2026-11-01T23:00:00.000Z")}&select=survey_submission_id&order=id.asc`,
    ]);
  });

  it("says so when they can't be read, and reads none for a range before the page", async () => {
    mockFetchAllRows.mockImplementation(async (p: string) => (p.startsWith(SEEN) ? null : []));
    expect(await step5("2026-11-02", "2026-11-08")).toMatchObject({
      value: null,
      step: "couldn't be read just now",
    });
    mockFetchAllRows.mockClear();
    expect(await step5("2026-10-19", "2026-10-25")).toMatchObject({
      value: null,
      step: "on from 27 Oct 2026",
    });
    expect(seenReads()).toEqual([]);
  });
});
