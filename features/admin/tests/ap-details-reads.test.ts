/**
 * What the Survey page reads for the test of Survey 2.0's last questions: when its switch was on
 * (its first switch-on in the admin page's log of switch changes, its switch-off from the switch's
 * own row) and which finishers said yes to the newsletter.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DropoffRun } from "@features/admin/server/dropoff-report";
import { askedQuestions } from "@features/admin/server/dropoff-weekly";

const SINCE = "2026-12-22T09:00:00.000Z";
const ON = Date.parse(SINCE);
const HOUR = 3_600_000;
const OFF = new Date(ON + 3 * HOUR).toISOString();
const AUDIT =
  "/rest/v1/admin_audit_log?action=eq.toggle_system_flag&resource_id=eq.survey_2_details&metadata->>next=eq.true&select=created_at&order=created_at.asc&limit=1";
const versionA = askedQuestions(400, "survey2", "a").map((q) => q.qId);

const db = vi.hoisted(() => ({
  paths: [] as string[],
  flag: [] as unknown[],
  audit: [] as unknown[],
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
        : path.startsWith("/rest/v1/admin_audit_log")
          ? db.audit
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
    db.audit = [];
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

  it("keeps its first switch-on from the admin page's log once it is off, and reads the switch-off", async () => {
    db.audit = [{ created_at: SINCE }];
    db.flag = [{ enabled: false, updated_at: OFF }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 31 * HOUR);
    expect(db.paths).toContain(AUDIT);
    expect([q.detailsSince, q.detailsUntil]).toEqual([SINCE, OFF]);
    expect(q.detailsTest!.a.finished).toBe(2);
  });

  it("counts from its first switch-on, not the switch's last change, while it is on", async () => {
    db.audit = [{ created_at: SINCE }];
    db.flag = [{ enabled: true, updated_at: OFF }];
    // Each read an hour after the last: the reads' five-minute cache is past.
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 32 * HOUR);
    expect([q.detailsSince, q.detailsUntil]).toEqual([SINCE, null]);
  });

  it("reads no switch-on when it never went on", async () => {
    db.flag = [{ enabled: false, updated_at: SINCE }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 33 * HOUR);
    expect([q.detailsSince, q.detailsUntil]).toEqual([null, null]);
  });
});

// The Sheets section lists Mark's micro-rewards from their switch's first switch-on: read beside
// the last questions test's.
describe("the read of the micro-rewards' switch", () => {
  beforeEach(() => {
    db.paths = [];
    db.audit = [];
    db.runs = [done("a-done")];
  });

  it("reads its switch, and when it went on and off", async () => {
    db.audit = [{ created_at: SINCE }];
    db.flag = [{ enabled: false, updated_at: OFF }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 34 * HOUR);
    expect(db.paths).toContain(
      "/rest/v1/system_flags?key=eq.survey_2_micro_rewards&select=enabled,updated_at&limit=1"
    );
    expect([q.rewardsSince, q.rewardsUntil]).toEqual([SINCE, OFF]);
  });
});
