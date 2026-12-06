import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cronsAllowedHere } from "@shared/http/cron-platform";
import { __resetSystemFlagsCacheForTests } from "@shared/flags/system-flags";

/**
 * Crons run only on the AWS host since Vercel was deleted (6 Dec 2026). `crons_on_aws` is a
 * pause switch for every scheduled cron. It defaults to on: a flag read that fails must not
 * silently skip the crons (a skipped Sunday run means no weekly backup).
 */
describe("cronsAllowedHere", () => {
  beforeEach(() => {
    __resetSystemFlagsCacheForTests();
    // No database in unit tests: an unreadable flag must fall back to its default.
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_REST_URL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("never touches requests that are not scheduled crons", async () => {
    for (const path of ["/", "/survey", "/api/health", "/api/cronjobs", "/api/cron"]) {
      expect(await cronsAllowedHere(path), path).toBe(true);
    }
  });

  it("lets on-demand jobs under /api/cron through even while crons are paused", async () => {
    vi.stubEnv("SYSTEM_FLAG_crons_on_aws", "false");
    expect(await cronsAllowedHere("/api/cron/team-export")).toBe(true);
  });

  it("runs crons when the flag can't be read", async () => {
    expect(await cronsAllowedHere("/api/cron/nurture-sequence")).toBe(true);
  });

  it("can pause every scheduled cron", async () => {
    vi.stubEnv("SYSTEM_FLAG_crons_on_aws", "false");
    expect(await cronsAllowedHere("/api/cron/brain-fast")).toBe(false);
    __resetSystemFlagsCacheForTests();
    vi.stubEnv("SYSTEM_FLAG_crons_on_aws", "true");
    expect(await cronsAllowedHere("/api/cron/brain-fast")).toBe(true);
  });

  it("ignores the retired Vercel flag", async () => {
    vi.stubEnv("SYSTEM_FLAG_crons_on_vercel", "false");
    vi.stubEnv("VERCEL", "1");
    expect(await cronsAllowedHere("/api/cron/start-github-jobs")).toBe(true);
  });
});
