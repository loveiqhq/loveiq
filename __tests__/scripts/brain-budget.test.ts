import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

const mockRecordCronRun = vi.fn();
vi.mock("@shared/observability/slack-alert-dedup", () => ({
  recordCronRun: (...a: unknown[]) => mockRecordCronRun(...a),
}));

import { budget, main } from "../../scripts/brain-budget";

const workflow = parse(readFileSync(".github/workflows/brain-daily.yml", "utf8"));
/** Every job the workflow can run, so a new one has to be given its place here. */
const JOBS: string[] = workflow.on.workflow_dispatch.inputs.job.options;

const NOW = Date.parse("2027-01-06T12:00:00Z");
const DAY = 86_400_000;

/** What the CLI prints when these windows are reported. */
const printed = (windows: Record<string, unknown>) =>
  [
    '{"type":"system","subtype":"init"}',
    JSON.stringify({
      type: "rate_limit_event",
      rate_limit_info: { status: "allowed", unifiedWindows: windows },
    }),
    '{"type":"result","result":"ok"}',
  ].join("\n");

/** A week that is `days` days old, with `used` of its allowance gone. */
const week = (used: number, days: number) => ({
  utilization: used,
  resetsAt: (NOW + (7 - days) * DAY) / 1000,
  status: "allowed",
});

const skipped = (windows: Record<string, unknown>) =>
  JOBS.filter((job) => budget(job, printed(windows), NOW).skip);

describe("which jobs wait when the Claude seat runs ahead of its week", () => {
  it("skips the least important first, then the middle ones, and never the important ones", () => {
    expect(skipped({ seven_day: week(0.5, 3.5) }), "exactly on pace").toEqual([]);
    expect(skipped({ seven_day: week(0.55, 3.5) }), "pace 1.1").toEqual([
      "brain-slack-media",
      "brain-funding-audit",
    ]);
    expect(skipped({ seven_day: week(0.6, 3.5) }), "exactly 1.2").toHaveLength(2);
    expect(skipped({ seven_day: week(0.7, 3.5) }), "pace 1.4").toEqual([
      "brain-night-shift",
      "brain-slack-media",
      "brain-funding",
      "brain-funding-audit",
    ]);
  });

  it("holds nothing back while less than a fifth of the allowance is used, however early", () => {
    expect(skipped({ seven_day: week(0.19, 0.5) }), "pace 2.7").toEqual([]);
    expect(skipped({ seven_day: week(0.2, 0.5) }), "a fifth used").toHaveLength(4);
  });

  it("keeps the last of the five-hour window for the brief and the Monday report", () => {
    const with5h = (used: number) => ({
      five_hour: { utilization: used, resetsAt: NOW / 1000 + 3600 },
      seven_day: week(0.3, 3.5),
    });
    expect(skipped(with5h(0.95)), "5% left").toEqual([]);
    expect(skipped(with5h(0.96)), "4% left").toEqual(
      JOBS.filter((job) => job !== "brain-brief" && job !== "brain-health")
    );
  });

  it("runs the job when the reading failed, and says so", () => {
    for (const out of [
      "",
      "Not logged in",
      '{"type":"rate_limit_event","rate_lim',
      '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}',
      printed({}),
    ]) {
      const { skip, why } = budget("brain-slack-media", out, NOW);
      expect(skip, out).toBe(false);
      expect(why, out).toContain("could not be read");
    }
  });

  it("gives the figures it went by, and only the rule that applied when it skips", () => {
    const five = { utilization: 0.03, resetsAt: NOW / 1000 + 3600 };
    const hot = printed({ five_hour: five, seven_day: week(0.62, 2.8) });
    expect(budget("brain-slack-media", hot, NOW).why).toBe(
      "62% of the Claude seat's week is used and 40% of it has passed (pace 1.55)"
    );
    expect(budget("brain-brief", hot, NOW).why).toBe(
      "3% of the Claude seat's five-hour window is used; 62% of the Claude seat's week is used and 40% of it has passed (pace 1.55)"
    );
    // One window missing: its rule and its figure are left out, the other still holds.
    const full = printed({ five_hour: { ...five, utilization: 0.97 } });
    expect(budget("brain-mine", full, NOW)).toEqual({
      skip: true,
      why: "97% of the Claude seat's five-hour window is used",
    });
  });

  it("goes by the last reading when the CLI prints several", () => {
    const out = [week(0.1, 3.5), week(0.9, 3.5)].map((w) => printed({ seven_day: w })).join("\n");
    expect(budget("brain-slack-media", out, NOW).skip).toBe(true);
  });
});

describe("what a skip leaves behind", () => {
  let dir: string;
  /** A stand-in for the claude binary: prints `out`, then fails, as a refused call does. */
  const claude = (out: string) => {
    writeFileSync(join(dir, "out.txt"), out);
    writeFileSync(
      join(dir, "claude"),
      `#!/bin/bash\nenv > "${dir}/env.txt"\ncat "${dir}/out.txt"\nexit 1\n`,
      { mode: 0o755 }
    );
    vi.stubEnv("BRAIN_LLM_CLI", join(dir, "claude"));
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "brain-budget-test-"));
    vi.stubEnv("GITHUB_STEP_SUMMARY", join(dir, "summary.md"));
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "not-for-the-cli");
    vi.spyOn(console, "log").mockImplementation(() => {});
    mockRecordCronRun.mockReset();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("a notice, a line in the step summary, and a row for each job that did not run", async ({
    skip,
  }) => {
    skip(process.platform === "win32", "the stand-in for Claude is a shell script");
    claude(printed({ five_hour: { utilization: 0.97, resetsAt: NOW / 1000 } }));
    expect(await main("brain-mine")).toBe(3);

    const why = "97% of the Claude seat's five-hour window is used";
    expect(console.log).toHaveBeenCalledWith(`::notice::brain-mine skipped: ${why}`);
    expect(readFileSync(join(dir, "summary.md"), "utf8")).toBe(`brain-mine skipped: ${why}\n`);
    // The radar runs inside the miner's job. Without a row the stall watcher calls either one dead.
    expect(mockRecordCronRun.mock.calls).toEqual([
      ["brain-mine", expect.any(Number), "success", `skipped: ${why}`],
      ["brain-radar", expect.any(Number), "success", `skipped: ${why}`],
    ]);
    expect(readFileSync(join(dir, "env.txt"), "utf8")).not.toContain("not-for-the-cli");
  });

  it("nothing when the job runs, a CLI that did not start included", async () => {
    vi.stubEnv("BRAIN_LLM_CLI", join(dir, "no-such-binary"));
    expect(await main("brain-slack-media")).toBe(0);
    expect(console.log).toHaveBeenCalledWith(
      "brain-slack-media runs: the Claude seat's allowance could not be read"
    );
    expect(mockRecordCronRun).not.toHaveBeenCalled();
  });
});

describe("the workflow around the check", () => {
  /** Runs the "Run the job" step as GitHub does, with npx standing in: the check exits `check`. */
  const step = (check: number) => {
    const dir = mkdtempSync(join(tmpdir(), "brain-daily-step-"));
    try {
      writeFileSync(
        join(dir, "npx"),
        `#!/bin/bash\necho "$*" >> "${dir}/calls.txt"\n[[ "$*" == *brain-budget* ]] && exit ${check}\nexit 0\n`,
        { mode: 0o755 }
      );
      const { run } = workflow.jobs.run.steps.find(
        (s: { name?: string }) => s.name === "Run the job"
      );
      const out = execFileSync(
        "bash",
        [
          "-e",
          "-c",
          run.replaceAll("/tmp/brain-job.log", join(dir, "job.log").replaceAll("\\", "/")),
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            JOB: "brain-radar",
            SUPABASE_URL: "x",
            SUPABASE_SERVICE_ROLE_KEY: "x",
            CLAUDE_CODE_OAUTH_TOKEN: "x",
            SLACK_BRAIN_WEBHOOK_URL: "x",
          },
        }
      );
      return { out, calls: readFileSync(join(dir, "calls.txt"), "utf8").trim().split("\n") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const asked = "tsx scripts/brain-budget.ts brain-radar";
  const ran = "tsx scripts/brain-cron.ts brain-radar";

  it("asks before the job, and does not start the job when told to skip it", () => {
    expect(step(3).calls).toEqual([asked]);
    expect(step(0)).toEqual({ calls: [asked, ran], out: "" });
  });

  it("runs the job when the check itself breaks, and warns", () => {
    const { calls, out } = step(1);
    expect(calls).toEqual([asked, ran]);
    expect(out).toContain("::warning::");
  });
});
