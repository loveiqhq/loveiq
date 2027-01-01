import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
  asFinisher,
  owedScanners,
  recordingSettled,
  requeueAction,
  scannersByTrigger,
  watchesEverything,
} from "@/scripts/lib/scanners-by-trigger.mjs";

/**
 * "Opened by some scanner" is not "opened by the one that should have looked".
 * Until 2026-09-24 a reader counted as covered once ANY scanner opened them, so
 * 40 finishers in 14 days, one with 65 dead taps, were never sent back to the
 * survey and report scanners that had skipped them.
 */
describe("which scanners still owe a finished reader a look", () => {
  const TRIGGERS = ["survey_started", "report_viewed", "dead_click", "rage_click"];
  const sc = (id: string, trigger: string, sampling_rate: number) => ({
    id,
    name: id,
    sampling_rate,
    query: { events: [{ id: trigger }] },
  });
  const byTrigger = scannersByTrigger([
    sc("survey", "survey_started", 1),
    sc("report", "report_viewed", 1),
    sc("dead", "dead_click", 0.5),
    sc("rage", "rage_click", 1),
  ]);
  const owed = (counts: number[], seen: string[]) =>
    owedScanners(counts, TRIGGERS, byTrigger, new Set(seen))
      .map((s: { id: string }) => s.id)
      .sort();

  it("owes a scanner that watches everything each session its trigger matched", () => {
    // Submission 2183: opened by the rage-click scanner alone.
    expect(owed([1, 1, 65, 1], ["rage"])).toEqual(["report", "survey"]);
  });

  it("owes nothing to a scanner that already looked, or whose trigger never fired", () => {
    expect(owed([1, 1, 0, 0], ["survey", "report"])).toEqual([]);
    expect(owed([1, 0, 0, 0], ["survey"])).toEqual([]);
  });

  it("owes a scanner that samples only a reader nothing else opened", () => {
    // Sampling skips by design; that is a spend decision, not a miss.
    expect(owed([1, 0, 3, 0], ["survey"])).toEqual([]);
    expect(owed([1, 0, 3, 0], [])).toEqual(["dead", "survey"]);
  });

  it("names a scanner once even when two of its triggers fired", () => {
    const both = scannersByTrigger([
      {
        id: "x",
        name: "x",
        sampling_rate: 1,
        query: { events: [{ id: "survey_started" }, { id: "report_viewed" }] },
      },
    ]);
    expect(owedScanners([1, 1, 0, 0], TRIGGERS, both, new Set()).length).toBe(1);
  });

  it("says so when PostHog no longer sends the setting, instead of owing nobody", () => {
    // PostHog dropped sampling_mode on 2026-11-18, and the hourly job stayed green for six weeks.
    expect(() => watchesEverything({ name: "LoveIQ survey UX", sampling_mode: "x" })).toThrow(
      /no sampling_rate for LoveIQ survey UX/
    );
  });
});

/**
 * PostHog keeps one observation per (scanner, session), and /observe/ does
 * nothing once it exists. On 2026-09-25, 39 readers had sat "re-queued" for a
 * week behind temporary failures from 2026-09-18; one retry cleared its row in
 * 49 seconds.
 */
describe("what the re-queue does about an owed pair", () => {
  it("asks for a first look when PostHog has never tried", () => {
    expect(requeueAction(undefined)).toEqual({ action: "observe" });
  });

  it("retries a temporary failure through its own endpoint", () => {
    expect(
      requeueAction({
        id: "o1",
        status: "failed",
        error_reason: "infra_transient:Activity task timed out",
      })
    ).toEqual({ action: "retry", id: "o1" });
  });

  it("reads 'temporary' from what PostHog says, not only its category", () => {
    const retried = (error_reason: string) =>
      requeueAction({ id: "o", status: "failed", error_reason }).action;
    expect(retried("provider_transient:The AI provider could not process the video")).toBe("retry");
    expect(retried("internal_error:Queries are a little too busy right now")).toBe("retry");
  });

  it("does not resend a permanent failure, or one still in progress", () => {
    expect(
      requeueAction({ id: "o2", status: "failed", error_reason: "recording_not_found" }).action
    ).toBe("give-up");
    expect(
      requeueAction({ id: "o3", status: "ineligible", error_reason: "too_short" }).action
    ).toBe("give-up");
    expect(requeueAction({ id: "o4", status: "running" }).action).toBe("wait");
    expect(requeueAction({ id: "o5", status: "succeeded" }).action).toBe("wait");
  });
});

describe("the re-queue's idea of watchable", () => {
  it("is PostHog's minimum, the same bar every coverage figure uses", async () => {
    const { readFileSync } = await import("node:fs");
    const { MIN_WATCHABLE_ACTIVE_MS } = await import("@features/ux-review/server/review");
    const script = readFileSync("scripts/ux-review-coverage.mjs", "utf8");
    expect(script).toContain(`r.active >= ${MIN_WATCHABLE_ACTIVE_MS}`);
  });
});

/**
 * PostHog watches a recording the moment it is asked and keeps that one look,
 * so the re-queue must not ask while the reader is still there. It did: 9 of
 * 567 looks it asked for started before their recording ended.
 */
describe("when the re-queue may ask for a look", () => {
  const now = Date.parse("2026-09-25T18:00:00Z");

  it("only once the recording has been over for an hour", () => {
    expect(recordingSettled("2026-09-25T16:59:59Z", now)).toBe(true);
    expect(recordingSettled("2026-09-25T17:00:01Z", now)).toBe(false);
  });

  it("reads PostHog's timestamps with their offset", () => {
    // Submission 2226: asked at 17:27:18 UTC about a recording that ended at
    // 19:24:23 Berlin time, three minutes before.
    const ended = "2026-09-25T19:24:23.156000+02:00";
    expect(recordingSettled(ended, Date.parse("2026-09-25T17:27:18Z"))).toBe(false);
    expect(recordingSettled(ended, Date.parse("2026-09-25T18:25:00Z"))).toBe(true);
  });

  it("does not ask about a recording whose end it cannot read", () => {
    expect(recordingSettled(null, now)).toBe(false);
    expect(recordingSettled("", now)).toBe(false);
  });

  it("is the rule for finishers and for readers who left", async () => {
    const { readFileSync } = await import("node:fs");
    const script = readFileSync("scripts/ux-review-coverage.mjs", "utf8");
    expect(script.match(/!recordingSettled\(/g) ?? []).toHaveLength(2);
  });
});

/**
 * Submission 2222 resumed the survey in a new visit, so that visit had no
 * survey_started and the survey scanner was owed nothing, while the digest
 * promised the reader "not lost".
 */
describe("a finished reader who started the survey in an earlier visit", () => {
  const TRIGGERS = ["survey_started", "report_viewed", "dead_click", "rage_click"];
  const survey = { id: "s", name: "LoveIQ survey UX", sampling_rate: 1 };
  const byTrigger = new Map([["survey_started", [survey]]]);

  it("still counts as having started it", () => {
    expect(asFinisher([0, 2, 20, 0], TRIGGERS)).toEqual([1, 2, 20, 0]);
    expect(asFinisher([3, 0, 0, 0], TRIGGERS)).toEqual([3, 0, 0, 0]);
    expect(asFinisher([], TRIGGERS)).toEqual([1, 0, 0, 0]);
  });

  it("is owed a look by the survey scanner", () => {
    const counts = asFinisher([0, 2, 20, 0], TRIGGERS);
    expect(owedScanners(counts, TRIGGERS, byTrigger, new Set())).toEqual([survey]);
  });

  it("is how the re-queue reads every finisher", async () => {
    const { readFileSync } = await import("node:fs");
    const script = readFileSync("scripts/ux-review-coverage.mjs", "utf8");
    expect(script).toContain(
      "owedScanners(asFinisher(counts, TRIGGERS), TRIGGERS, byTrigger, seenBy)"
    );
  });
});

/**
 * The job itself, with PostHog and the database answered from here. The rules above are
 * tested as functions, and both times the job went quiet the hole was in the script: it read
 * a setting PostHog had dropped, and it skipped a finisher whose last visit fired no trigger
 * event (submission 2705, November 2026: the digest's audit was red for 13 days).
 */
describe("the hourly job", () => {
  const FINISHER = "00000000-0000-4000-8000-000000000001";
  const LEAVER = "00000000-0000-4000-8000-000000000002";
  const run = (setting: { sampling_rate?: number }) => {
    const scanner = {
      id: "00000000-0000-4000-8000-000000000003",
      name: "LoveIQ survey UX",
      query: { events: [{ id: "survey_started" }] },
      ...setting,
    };
    const answers = `
      const at = new Date(Date.now() - 2 * 86_400_000).toISOString();
      globalThis.fetch = async (url, init) => {
        const sql = init?.body ? JSON.parse(init.body).query.query : "";
        if (url.includes("survey_submission"))
          return Response.json([{ id: 1, posthog_session_id: "${FINISHER}", created_date_time: at }]);
        if (url.endsWith("/vision/scanners/"))
          return Response.json({ results: [${JSON.stringify(scanner)}] });
        if (sql.startsWith("SELECT t.sid")) return Response.json({ results: [["${LEAVER}", at, at]] });
        if (sql.startsWith("SELECT session_id, max("))
          return Response.json({ results: [["${FINISHER}", at]] });
        return Response.json({ results: [] });
      };`;
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(answers)}`,
        "scripts/ux-review-coverage.mjs",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          POSTHOG_API_KEY: "x",
          SUPABASE_URL: "https://db.invalid",
          SUPABASE_SERVICE_ROLE_KEY: "x",
        },
      }
    );
    return { status, out: stdout + stderr };
  };

  it("owes a look to a finisher whose last visit fired nothing, and to a reader who left", () => {
    const { status, out } = run({ sampling_rate: 1 });
    expect(out).toContain("1 finished reader(s) and 1 (session, scanner) pair(s)");
    expect(status).toBe(1);
  });

  it("stops when PostHog no longer sends the setting", () => {
    const { status, out } = run({});
    expect(out).toContain("could not measure: PostHog sent no sampling_rate for LoveIQ survey UX");
    expect(status).toBe(2);
  });
});
