import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));

import { fetchInfluencerLinks, fetchInfluencerSpend } from "@features/admin/server/ap/influencers";

describe("AP: what the AI influencer table reads", () => {
  beforeEach(() => {
    mockFetchAllRows.mockReset();
  });

  it("reads every short link with its clicks, never Seedlane's notes (they can name a person)", async () => {
    mockFetchAllRows.mockResolvedValueOnce([]);
    expect(await fetchInfluencerLinks()).toEqual([]);
    const path = String(mockFetchAllRows.mock.calls[0]![0]);
    expect(path).toBe(
      "/rest/v1/short_link?select=code,influencer,platform,placement,clicks,created_at&order=code.asc"
    );
    expect(path).not.toContain("meta");
  });

  it("reads the spend recorded as ai_<name> over the range; null when it can't be read", async () => {
    mockFetchAllRows.mockResolvedValueOnce([
      { date: "2026-11-02", channel: "ai_nora", spend_eur: 120 },
      { date: "2026-11-03", channel: "AI_Mila", spend_eur: "35.50" },
      // like.ai_* lets "_" stand for any letter: "aixyz" is no influencer.
      { date: "2026-11-03", channel: "aixyz", spend_eur: 10 },
    ]);
    expect(await fetchInfluencerSpend("2026-11-01", "2026-11-07")).toEqual([
      { day: "2026-11-02", influencer: "nora", eur: 120 },
      { day: "2026-11-03", influencer: "mila", eur: 35.5 },
    ]);
    expect(String(mockFetchAllRows.mock.calls[0]![0])).toBe(
      "/rest/v1/marketing_spend?select=date,channel,spend_eur&channel=like.ai_*&date=gte.2026-11-01&date=lte.2026-11-07&order=id.asc"
    );
    mockFetchAllRows.mockResolvedValueOnce(null);
    expect(await fetchInfluencerSpend("2026-11-01", "2026-11-07")).toBeNull();
  });
});
