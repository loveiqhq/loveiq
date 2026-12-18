import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Whether a visit to /survey starts Survey 2.0: the `survey_2` switch (read default OFF), or a
 * `?order=survey2` preview where previews are allowed. Production never honours the preview,
 * and a failure reading the switch gives the classic survey, never a mix of the two.
 */
const env = vi.hoisted(() => ({ nonProd: false, on: new Set<string>(), fail: false }));
vi.mock("@shared/env/is-non-prod-deploy", () => ({ isNonProdDeploy: () => env.nonProd }));
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: async (key: string, fallback: boolean) => {
    if (env.fail) throw new Error("supabase down");
    return env.on.has(key) ? true : fallback;
  },
}));

import { detailsQuestionsForVisit, survey2ForVisit } from "@features/survey/server/survey2Switch";

const MIGRATION = "supabase/migrations/20261218120000_survey_2_details.sql";
const ROLLBACK = "supabase/rollbacks/20261218120000_survey_2_details_down.sql";

beforeEach(() => {
  env.nonProd = false;
  env.on = new Set();
  env.fail = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("whether a visit starts Survey 2.0", () => {
  it("not by default", async () => {
    expect(await survey2ForVisit(undefined)).toBe(false);
  });

  // It won its test against today's survey and went to everyone (Mark and Fatih, 17 Dec 2026).
  it("every one, while the survey_2 switch is on, in production too", async () => {
    env.on = new Set(["survey_2"]);
    expect(await survey2ForVisit(undefined)).toBe(true);
  });

  it("production ignores ?order=survey2 and ?order=variant", async () => {
    expect(await survey2ForVisit("survey2")).toBe(false);
    env.on = new Set(["survey_2"]);
    expect(await survey2ForVisit("variant")).toBe(true);
  });

  it("previews it on dev, previews and staging", async () => {
    env.nonProd = true;
    expect(await survey2ForVisit("survey2")).toBe(true);
  });

  it("previews it on the e2e server, which sets SURVEY_SHEETS_PREVIEW=1", async () => {
    vi.stubEnv("SURVEY_SHEETS_PREVIEW", "1");
    expect(await survey2ForVisit("survey2")).toBe(true);
  });

  it("previews the classic survey with ?order=variant while the switch is on", async () => {
    env.nonProd = true;
    env.on = new Set(["survey_2"]);
    expect(await survey2ForVisit("variant")).toBe(false);
    expect(await survey2ForVisit("control")).toBe(false);
  });

  it("fails closed to classic", async () => {
    env.fail = true;
    expect(await survey2ForVisit(undefined)).toBe(false);
  });
});

/**
 * Which last questions a visit's Survey 2.0 asks (Mark's A/B test, card "New Survey 2.0
 * iteration"): "test" while the `survey_2_details` switch is on, so each fresh run draws version A
 * or B from its session id, or the version a `?details=a|b` preview names where previews are
 * allowed. Today's page (null) otherwise, and when the switch can't be read.
 */
describe("which last questions a visit's Survey 2.0 asks", () => {
  it("today's page by default", async () => {
    expect(await detailsQuestionsForVisit(undefined)).toBeNull();
  });

  it("the A/B test while the survey_2_details switch is on, in production too", async () => {
    env.on = new Set(["survey_2_details"]);
    expect(await detailsQuestionsForVisit(undefined)).toBe("test");
  });

  it("is not turned on by Survey 2.0's own switch", async () => {
    env.on = new Set(["survey_2"]);
    expect(await detailsQuestionsForVisit(undefined)).toBeNull();
  });

  it("production ignores ?details=a and ?details=b", async () => {
    expect(await detailsQuestionsForVisit("a")).toBeNull();
    env.on = new Set(["survey_2_details"]);
    expect(await detailsQuestionsForVisit("b")).toBe("test");
  });

  it("previews either version on dev, previews and staging", async () => {
    env.nonProd = true;
    expect(await detailsQuestionsForVisit("a")).toBe("a");
    expect(await detailsQuestionsForVisit(["b", "a"])).toBe("b");
    expect(await detailsQuestionsForVisit("c")).toBeNull();
  });

  it("previews on the e2e server, which sets SURVEY_SHEETS_PREVIEW=1", async () => {
    vi.stubEnv("SURVEY_SHEETS_PREVIEW", "1");
    expect(await detailsQuestionsForVisit("b")).toBe("b");
  });

  it("fails closed to today's page", async () => {
    env.fail = true;
    expect(await detailsQuestionsForVisit(undefined)).toBeNull();
  });
});

describe("the A/B switch's row", () => {
  it("is seeded off, once, so the admin switch API can turn it on", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    expect(sql).toMatch(/INSERT INTO public\.system_flags \(key, enabled, description\) VALUES/);
    expect(sql).toMatch(/\('survey_2_details', false,/);
    expect(sql).toMatch(/ON CONFLICT \(key\) DO NOTHING;/);
    expect(sql).not.toMatch(/UPDATE public\.system_flags|DELETE FROM public\.system_flags/i);
  });

  it("has a rollback that removes that row", () => {
    expect(readFileSync(ROLLBACK, "utf8")).toMatch(
      /DELETE FROM public\.system_flags WHERE key = 'survey_2_details';/
    );
  });
});
