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
  "/rest/v1/admin_audit_log?action=eq.toggle_system_flag&resource_id=eq.survey_2_details&select=created_at,next:metadata->>next&order=created_at.asc";
const versionA = askedQuestions(400, "survey2", "a").map((q) => q.qId);

const db = vi.hoisted(() => ({
  paths: [] as string[],
  flag: [] as unknown[],
  audit: [] as unknown[],
  runs: [] as DropoffRun[],
  facts: [] as Array<[string, string]>,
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

vi.mock("@features/admin/server/ap/facts", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/ap/facts")>()),
  fetchFactsFor: vi.fn(async (from: string, to: string) => {
    db.facts.push([from, to]);
    return { from, to, subs: [] };
  }),
}));

vi.mock("@features/admin/server/dropoff-report", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/dropoff-report")>()),
  fetchDropoffRuns: vi.fn(async () => db.runs),
}));

const { fetchSurveyQuestions } = await import("@features/admin/server/ap/survey");
const { readMicroRewardsTest } = await import("@features/admin/server/ap/micro-rewards-test");
const { parseFilters } = await import("@features/admin/server/ap/filters");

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
    db.audit = [{ created_at: SINCE, next: "true" }];
    db.flag = [{ enabled: false, updated_at: OFF }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 31 * HOUR);
    expect(db.paths).toContain(AUDIT);
    expect([q.detailsSince, q.detailsUntil]).toEqual([SINCE, OFF]);
    expect(q.detailsTest!.a.finished).toBe(2);
  });

  it("counts from its first switch-on, not the switch's last change, while it is on", async () => {
    db.audit = [{ created_at: SINCE, next: "true" }];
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
    db.audit = [{ created_at: SINCE, next: "true" }];
    db.flag = [{ enabled: false, updated_at: OFF }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 34 * HOUR);
    expect(db.paths).toContain(
      "/rest/v1/system_flags?key=eq.survey_2_micro_rewards&select=enabled,updated_at&limit=1"
    );
    expect([q.rewardsSince, q.rewardsUntil]).toEqual([SINCE, OFF]);
  });

  it("reads the times it was off in between, switched on again from the admin page or by hand", async () => {
    const AGAIN = new Date(ON + 5 * HOUR).toISOString();
    db.audit = [
      { created_at: SINCE, next: "true" },
      // A second switch-on while on changes nothing.
      { created_at: new Date(ON + HOUR).toISOString(), next: "true" },
      { created_at: OFF, next: "false" },
      { created_at: AGAIN, next: "true" },
    ];
    db.flag = [{ enabled: true, updated_at: AGAIN }];
    const q = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 35 * HOUR);
    expect([q.rewardsSince, q.rewardsUntil, q.rewardsGaps]).toEqual([SINCE, null, [[OFF, AGAIN]]]);
    // Switched on again by hand in SQL: from its row's last change.
    db.audit = [
      { created_at: SINCE, next: "true" },
      { created_at: OFF, next: "false" },
    ];
    const r = await fetchSurveyQuestions("2026-12-21", "2026-12-23", undefined, ON + 36 * HOUR);
    expect([r.rewardsSince, r.rewardsUntil, r.rewardsGaps]).toEqual([SINCE, null, [[OFF, AGAIN]]]);
  });
});

// The micro-rewards test's section reads the finished surveys from its switch's first switch-on,
// whatever the range's first day, to place each by its session and read its pre-unlock.
describe("the micro-rewards test's reads", () => {
  const range = (from: string, to: string) =>
    parseFilters({ period: "custom", from, to }, "2026-12-24");
  beforeEach(() => {
    db.paths = [];
    db.audit = [];
    db.facts = [];
  });

  it("reads nothing more while its switch never went on", async () => {
    db.flag = [{ enabled: false, updated_at: SINCE }];
    expect(await readMicroRewardsTest(range("2026-12-21", "2026-12-23"))).toBeNull();
    expect(db.facts).toEqual([]);
    expect(db.paths.some((p) => p.startsWith("/rest/v1/survey_submission?"))).toBe(false);
  });

  it("reads the finished surveys and their facts from the switch-on's day", async () => {
    db.audit = [{ created_at: SINCE, next: "true" }];
    db.flag = [{ enabled: true, updated_at: SINCE }];
    const read = await readMicroRewardsTest(range("2026-12-23", "2026-12-23"));
    expect(db.facts).toEqual([["2026-12-22", "2026-12-23"]]);
    expect(db.paths).toContain(
      "/rest/v1/survey_submission?status=eq.completed" +
        `&created_date_time=gte.${encodeURIComponent(SINCE)}` +
        `&created_date_time=lt.${encodeURIComponent("2026-12-23T23:00:00.000Z")}` +
        "&select=id,session_id,terms_version,utm_tracker&order=id.asc"
    );
    expect(read!.facts).not.toBeNull();
    expect(read!.rows).not.toBeNull();
  });

  it("reads nothing more for a range that ends before its switch went on", async () => {
    db.audit = [{ created_at: SINCE, next: "true" }];
    db.flag = [{ enabled: true, updated_at: SINCE }];
    expect(await readMicroRewardsTest(range("2026-12-21", "2026-12-21"))).toBeNull();
    expect(db.facts).toEqual([]);
    expect(db.paths.some((p) => p.startsWith("/rest/v1/survey_submission?"))).toBe(false);
  });

  it("reads nothing for a range that ends before Survey 2.0", async () => {
    db.flag = [{ enabled: true, updated_at: SINCE }];
    expect(await readMicroRewardsTest(range("2026-11-01", "2026-11-20"))).toBeNull();
    expect(db.paths).toEqual([]);
  });
});
