import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  supabaseFetch: vi.fn(),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));

import { fetchOptIns } from "@features/admin/server/ap/opt-ins";

const YES = "Yes, I'd like a free talk with an expert";

beforeEach(() => {
  mockFetchAllRows.mockReset();
});

describe("fetchOptIns", () => {
  it("reads the range's finished surveys by Berlin day, and the expert answers of Survey 2.0's days", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/survey_submission?")
        ? [
            { id: 100, marketing_opt_in: true, created_date_time: "2026-11-28T20:00:00+00:00" },
            { id: 101, marketing_opt_in: false, created_date_time: "2026-11-29T10:00:00+00:00" },
            { id: 105, marketing_opt_in: null, created_date_time: "2026-12-02T09:00:00+00:00" },
            { id: 107, marketing_opt_in: true, created_date_time: "2026-12-03T09:00:00+00:00" },
          ]
        : [
            { survey_submission_id: 101, answer_option: { option_text: YES } },
            { survey_submission_id: 105, answer_option: { option_text: "No, thanks" } },
          ]
    );
    const r = await fetchOptIns("2026-11-24", "2026-12-07");
    expect([...r.email]).toEqual([100, 107]);
    expect([...r.expert]).toEqual([
      [101, YES],
      [105, "No, thanks"],
    ]);
    const [subsPath, answersPath] = mockFetchAllRows.mock.calls.map(([p]) => p as string);
    // 24 Nov to 7 Dec, Berlin days: from 23:00 UTC the evening before.
    expect(subsPath).toBe(
      "/rest/v1/survey_submission?status=eq.completed" +
        "&created_date_time=gte.2026-11-23T23%3A00%3A00.000Z" +
        "&created_date_time=lt.2026-12-07T23%3A00%3A00.000Z" +
        "&select=id,marketing_opt_in,created_date_time&order=id.asc"
    );
    // Only the surveys from Survey 2.0's first whole day (29 Nov): 101 to 107.
    expect(answersPath).toBe(
      "/rest/v1/survey_submission_answer?survey_submission_id=gte.101&survey_submission_id=lte.107" +
        "&survey_question.frontend_qid=eq.17004" +
        "&select=survey_submission_id,survey_question!inner(frontend_qid),answer_option!fk_ssa_answer_option(option_text)" +
        "&order=id.asc"
    );
    // The phone number a Yes keeps (its answer_text) is never read.
    expect(answersPath).not.toContain("answer_text");
  });

  it("reads no expert answers for a range that ends before Survey 2.0", async () => {
    mockFetchAllRows.mockResolvedValue([
      { id: 9, marketing_opt_in: true, created_date_time: "2026-11-02T09:00:00+00:00" },
    ]);
    const r = await fetchOptIns("2026-11-01", "2026-11-28");
    expect(mockFetchAllRows).toHaveBeenCalledTimes(1);
    expect([...r.email]).toEqual([9]);
    expect(r.expert.size).toBe(0);
  });

  it("fails, rather than reading as no opt-ins, when a read fails", async () => {
    mockFetchAllRows.mockResolvedValue(null);
    await expect(fetchOptIns("2026-12-01", "2026-12-07")).rejects.toThrow(/could not be read/);
  });
});
