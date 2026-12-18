/**
 * What the Survey page reads for the test of Survey 2.0's last questions: the minute its switch
 * went on (survey_2_details' last change while on) and which finishers said yes to the newsletter.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";

const SINCE = "2026-12-22T09:00:00.000Z";
const ON = Date.parse(SINCE);
const HOUR = 3_600_000;
const versionA = askedQuestions(400, "survey2", "a").map((q) => q.qId);

const db = vi.hoisted(() => ({
  paths: [] as string[],
  flag: [] as unknown[],
  runs: [] as DropoffRun[],
}));

vi.mock("@features/admin/server/supabase", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/supabase")>()),
  supabaseFetch: vi.fn(async (path: string) => {
    db.paths.push(path);
    const json = path.startsWith("/rest/v1/rpc/ap_survey_steps")
      ? {
          steps: [],
          exits: [],
          orders: db.runs.map((r) => ({ s: r.sessionId, q: r.reached.slice(0, 6) })),
        }
      : path.startsWith("/rest/v1/system_flags")
        ? db.flag
        : [];
    return { ok: true, status: 200, json: async () => json } as Response;
  }),
  fetchAllRows: vi.fn(async (path: string) => {
    db.paths.push(path);
    return path.startsWith("/rest/v1/survey_submission?")
      ? [
          { session_id: "a-done", marketing_opt_in: true },
          { session_id: "a-said-no", marketing_opt_in: false },
        ]
      : [];
  }),
}));

vi.mock("@features/admin/server/dropoff-report", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/dropoff-report")>()),
  fetchDropoffRuns: vi.fn(async () => db.runs),
}));

const { fetchSurveyQuestions } = await import("@features/admin/server/ap/survey");

const done = (sessionId: string): DropoffRun => ({
  sessionId,
  startedAt: ON + HOUR,
  reached: versionA,
  leftAt: null,
  lastAt: ON + 2 * HOUR,
  source: "other",
  device: null,
});

describe("the reads for the test of Survey 2.0's last questions", () => {
  beforeEach(() => {
    db.paths = [];
    db.runs = [done("a-done"), done("a-said-no")];
  });

  it("reads since when its switch is on, and counts the finishers who said yes", async () => {
    db.flag = [{ enabled: true, updated_at: SINCE }];
    const q = await fetchSurveyQuestions("2026-12-22", "2026-12-23", undefined, ON + 30 * HOUR);
    expect(db.paths).toContain(
      "/rest/v1/system_flags?key=eq.survey_2_details&select=enabled,updated_at&limit=1"
    );
    expect(db.paths.find((p) => p.startsWith("/rest/v1/survey_submission?"))).toContain(
      "select=session_id,marketing_opt_in"
    );
    expect(q.detailsSince).toBe(SINCE);
    expect(q.detailsTest!.a).toEqual({ answered: 2, reached: 2, finished: 2, optedIn: 1 });
  });

  it("reads no switch-on while the switch is off", async () => {
    db.flag = [{ enabled: false, updated_at: SINCE }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 31 * HOUR);
    expect(q.detailsSince).toBeNull();
  });
});
