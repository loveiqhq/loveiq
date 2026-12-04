import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The AI robots' fetch counter: one added to a robot's count for a page and day
 * (record_ai_robot_fetch), written after the response like the visit rows.
 */
const { mockFetch, mockWarn } = vi.hoisted(() => ({ mockFetch: vi.fn(), mockWarn: vi.fn() }));

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { warn: mockWarn, error: vi.fn(), info: vi.fn() },
}));

import { readFileSync } from "node:fs";

import { AI_ROBOTS, aiRobotPath } from "@shared/http/ai-robot";
import { recordAiRobotFetch } from "@shared/observability/recordAiRobotFetch";
import { reportingDay } from "@shared/time/reporting-day";

function sentBody(): Record<string, unknown> {
  expect(mockFetch, "exactly one call").toHaveBeenCalledTimes(1);
  return JSON.parse((mockFetch.mock.calls[0]![1] as { body: string }).body) as Record<
    string,
    unknown
  >;
}

describe("recordAiRobotFetch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    mockFetch.mockResolvedValue({ ok: true, status: 204, clone: () => ({ text: async () => "" }) });
  });

  it("adds one fetch to the robot's count for the page and day, as the service role", async () => {
    await recordAiRobotFetch("GPTBot", "/glossary/attachment-style", "2026-12-01");
    expect(mockFetch).toHaveBeenCalledWith(
      "https://example.supabase.co/rest/v1/rpc/record_ai_robot_fetch",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-service-role-key" }),
      })
    );
    expect(sentBody()).toEqual({
      p_day: "2026-12-01",
      p_robot: "GPTBot",
      p_path: "/glossary/attachment-style",
    });
  });

  it("counts on today's Berlin day, the visits' day", async () => {
    await recordAiRobotFetch("ClaudeBot", "/");
    expect(sentBody().p_day).toBe(reportingDay());
  });

  it("writes only a robot it knows, and a path as counted, never a token", async () => {
    await recordAiRobotFetch("NotARobot", "/");
    expect(mockFetch).not.toHaveBeenCalled();
    await recordAiRobotFetch("ClaudeBot", "/report/3f9c2a7b1e5d4c8a");
    expect(sentBody().p_path).toBe("/report/*");
  });

  it("never throws into the request: a failure is a warning in the logs", async () => {
    mockFetch.mockRejectedValueOnce(new Error("supabase unreachable"));
    await expect(recordAiRobotFetch("GPTBot", "/")).resolves.toBeUndefined();
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      clone: () => ({ text: async () => "function not found" }),
    });
    await expect(recordAiRobotFetch("GPTBot", "/")).resolves.toBeUndefined();
    expect(mockWarn).toHaveBeenCalledTimes(2);
  });

  it("stays silent without credentials", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await recordAiRobotFetch("GPTBot", "/");
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("the counter and its migration (20261130120000) agree", () => {
  const sql = readFileSync(
    "supabase/migrations/20261130120000_visit_referrer_and_ai_robot_fetches.sql",
    "utf8"
  );

  it("calls the function by the names its migration gives the arguments", () => {
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION public.record_ai_robot_fetch(p_day date, p_robot text, p_path text)"
    );
  });

  it("lets only the service role call it, and keeps every robot name and path in the table's bounds", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.record_ai_robot_fetch\(date, text, text\) FROM PUBLIC, anon, authenticated;/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.record_ai_robot_fetch\(date, text, text\) TO service_role;/
    );
    expect(sql).toContain("CHECK (char_length(robot) BETWEEN 1 AND 40)");
    expect(sql).toContain("CHECK (char_length(path) BETWEEN 1 AND 120)");
    for (const [name] of AI_ROBOTS) expect(name.length).toBeLessThanOrEqual(40);
    expect(aiRobotPath(`/${"a".repeat(119)}`)).toHaveLength(120);
    expect(aiRobotPath(`/${"a".repeat(120)}`)).toBe("(other)");
  });
});
