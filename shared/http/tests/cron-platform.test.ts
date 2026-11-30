import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cronPlatform, cronsAllowedHere } from "@shared/http/cron-platform";
import { __resetSystemFlagsCacheForTests } from "@shared/flags/system-flags";

/**
 * During the Azure move both platforms serve the same database. Every scheduled cron must
 * run on exactly ONE of them, or emails, Slack posts and backups happen twice. Two flags
 * decide it: `crons_on_vercel` (default on) and `crons_on_azure` (default off), flipped by one
 * SQL update at cutover. The old name `crons_on_aws` still counts.
 */
describe("cronsAllowedHere", () => {
  beforeEach(() => {
    __resetSystemFlagsCacheForTests();
    // No database in unit tests: an unreadable flag must fall back to its default.
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_REST_URL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("knows which platform it runs on", () => {
    vi.stubEnv("VERCEL", "1");
    expect(cronPlatform()).toBe("vercel");
    vi.stubEnv("VERCEL", "");
    expect(cronPlatform()).toBe("azure");
  });

  it("never touches requests that are not scheduled crons", async () => {
    vi.stubEnv("VERCEL", "");
    for (const path of ["/", "/survey", "/api/health", "/api/cronjobs", "/api/cron"]) {
      expect(await cronsAllowedHere(path), path).toBe(true);
    }
  });

  it("lets on-demand jobs under /api/cron through on either platform", async () => {
    vi.stubEnv("VERCEL", "");
    expect(await cronsAllowedHere("/api/cron/team-export")).toBe(true);
  });

  it("runs crons on Vercel and not on Azure when the flags can't be read", async () => {
    vi.stubEnv("VERCEL", "1");
    expect(await cronsAllowedHere("/api/cron/nurture-sequence")).toBe(true);
    __resetSystemFlagsCacheForTests();
    vi.stubEnv("VERCEL", "");
    expect(await cronsAllowedHere("/api/cron/nurture-sequence")).toBe(false);
  });

  it("follows the flags: the cutover moves crons from Vercel to Azure", async () => {
    vi.stubEnv("SYSTEM_FLAG_crons_on_vercel", "false");
    vi.stubEnv("SYSTEM_FLAG_crons_on_azure", "true");
    vi.stubEnv("VERCEL", "1");
    expect(await cronsAllowedHere("/api/cron/start-github-jobs")).toBe(false);
    vi.stubEnv("VERCEL", "");
    expect(await cronsAllowedHere("/api/cron/start-github-jobs")).toBe(true);
  });

  it("still honours the old crons_on_aws flag until it is flipped", async () => {
    vi.stubEnv("SYSTEM_FLAG_crons_on_aws", "true");
    vi.stubEnv("VERCEL", "");
    expect(await cronsAllowedHere("/api/cron/start-github-jobs")).toBe(true);
  });

  it("can pause crons everywhere", async () => {
    vi.stubEnv("SYSTEM_FLAG_crons_on_vercel", "false");
    vi.stubEnv("SYSTEM_FLAG_crons_on_azure", "false");
    vi.stubEnv("SYSTEM_FLAG_crons_on_aws", "false");
    for (const v of ["1", ""]) {
      vi.stubEnv("VERCEL", v);
      expect(await cronsAllowedHere("/api/cron/brain-fast"), `VERCEL=${v}`).toBe(false);
    }
  });
});
