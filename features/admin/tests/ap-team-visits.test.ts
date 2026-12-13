import { beforeEach, describe, expect, it, vi } from "vitest";

const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/admin/server/supabase")>()),
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));
vi.mock("@features/admin/server/ap/team", () => ({ teamUserIds: async () => new Set([7]) }));

const SURVEY = "0190aaaa-0000-7000-8000-000000000001";
const ADMIN = "0190bbbb-0000-7000-8000-000000000002";

beforeEach(() => {
  vi.resetModules();
  mockHogql.mockReset();
  mockSupabaseFetch.mockReset();
  mockSupabaseFetch.mockResolvedValue(
    new Response(JSON.stringify([{ posthog_session_id: SURVEY }]), { status: 200 })
  );
});

describe("teamVisits", () => {
  it("leaves out whoever opened AP-Analytics, as well as the team's own surveys", async () => {
    mockHogql.mockResolvedValue({ ok: true, rows: [[ADMIN], [SURVEY]] });
    const { teamVisits } = await import("@features/admin/server/ap/posthog");
    expect(await teamVisits()).toEqual([SURVEY, ADMIN]);
    // Only a signed-in teammate can open these pages.
    expect(String(mockHogql.mock.calls[0]?.[0])).toContain("LIKE '/admin/ap%'");
  });

  it("still leaves the team's surveys out when AP's visits can't be read", async () => {
    mockHogql.mockResolvedValue({ ok: false, error: "down" });
    const { teamVisits } = await import("@features/admin/server/ap/posthog");
    expect(await teamVisits()).toEqual([SURVEY]);
  });
});
