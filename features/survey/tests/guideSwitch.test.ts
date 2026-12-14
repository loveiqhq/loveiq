import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Whether a visit to /survey shows the short guide to every run, not only to Survey 2.0's (Mark,
 * 8 Dec 2026: "Ideally it is rolled out 100% to gather data faster"): the `survey_guide_all`
 * switch, read default OFF, or a `?guide=all` preview where previews are allowed. Production never
 * honours the preview, and a failure reading the switch leaves the guide to Survey 2.0's runs.
 */
const env = vi.hoisted(() => ({ nonProd: false, on: new Set<string>(), fail: false }));
vi.mock("@shared/env/is-non-prod-deploy", () => ({ isNonProdDeploy: () => env.nonProd }));
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: async (key: string, fallback: boolean) => {
    if (env.fail) throw new Error("supabase down");
    return env.on.has(key) ? true : fallback;
  },
}));

import { guideForAllVisit } from "@features/survey/server/guideSwitch";

const MIGRATION = "supabase/migrations/20261208150000_survey_guide_all_flag.sql";
const ROLLBACK = "supabase/rollbacks/20261208150000_survey_guide_all_flag_down.sql";

beforeEach(() => {
  env.nonProd = false;
  env.on = new Set();
  env.fail = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("whether a visit shows the short guide to every run", () => {
  it("not by default", async () => {
    expect(await guideForAllVisit(undefined)).toBe(false);
  });

  it("does when the survey_guide_all switch is on, in production too", async () => {
    env.on = new Set(["survey_guide_all"]);
    expect(await guideForAllVisit(undefined)).toBe(true);
  });

  it("is not turned on by Survey 2.0's own switch", async () => {
    env.on = new Set(["survey_2"]);
    expect(await guideForAllVisit(undefined)).toBe(false);
  });

  it("production ignores ?guide=all", async () => {
    expect(await guideForAllVisit("all")).toBe(false);
  });

  it("previews it on dev, previews and staging with ?guide=all", async () => {
    env.nonProd = true;
    expect(await guideForAllVisit("all")).toBe(true);
    expect(await guideForAllVisit(["all", "x"])).toBe(true);
    expect(await guideForAllVisit("yes")).toBe(false);
  });

  it("previews it on the e2e server, which sets SURVEY_SHEETS_PREVIEW=1", async () => {
    vi.stubEnv("SURVEY_SHEETS_PREVIEW", "1");
    expect(await guideForAllVisit("all")).toBe(true);
  });

  it("fails closed: the guide stays Survey 2.0's", async () => {
    env.fail = true;
    expect(await guideForAllVisit(undefined)).toBe(false);
  });
});

describe("the switch's row", () => {
  it("is seeded off, once, so the admin switch API can turn it on", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    expect(sql).toMatch(/INSERT INTO public\.system_flags \(key, enabled, description\) VALUES/);
    expect(sql).toMatch(/\('survey_guide_all', false,/);
    expect(sql).toMatch(/ON CONFLICT \(key\) DO NOTHING;/);
    expect(sql).not.toMatch(/\bUPDATE\b|\bDELETE\b|CREATE INDEX/i);
  });

  it("has a rollback that removes only that row", () => {
    expect(readFileSync(ROLLBACK, "utf8")).toMatch(
      /DELETE FROM public\.system_flags WHERE key = 'survey_guide_all';/
    );
  });
});
