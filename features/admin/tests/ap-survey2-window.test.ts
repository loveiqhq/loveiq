/**
 * The Survey 2.0 test's readout (registry #14) reads from its switch-on to the range's last day,
 * whatever the range's first, as the registry reads a test from its start. Read over its own days,
 * "Last 7 days" on 12 Dec 2026 called a 96% gap that the whole test put at 90%.
 */
import { describe, expect, it, vi } from "vitest";

import { parseFilters } from "@features/admin/server/ap/filters";
import type { SurveyQuestions } from "@features/admin/server/ap/survey";
import { buildSurveyPage } from "@features/admin/server/ap/survey-page";
import { readSurvey2Test, SURVEY_2_DAY } from "@features/admin/server/ap/survey2-test";
import { SURVEY_2_TEST_START } from "@shared/experiments/questionOrderArm";

import { factsFixture } from "./ap-fixtures";

const calls = vi.hoisted(() => ({
  questions: [] as unknown[][],
  facts: [] as unknown[][],
  rows: [] as string[],
}));
vi.mock("@features/admin/server/ap/survey", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/ap/survey")>()),
  fetchSurveyQuestions: vi.fn(async (...args: unknown[]) => {
    calls.questions.push(args);
    return null;
  }),
}));
vi.mock("@features/admin/server/ap/facts", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/ap/facts")>()),
  fetchFactsFor: vi.fn(async (...args: unknown[]) => {
    calls.facts.push(args);
    return null;
  }),
}));
vi.mock("@features/admin/server/supabase", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/supabase")>()),
  fetchAllRows: vi.fn(async (path: string) => {
    calls.rows.push(path);
    return [];
  }),
}));

const lastWeek = parseFilters(
  { period: "custom", from: "2026-12-05", to: "2026-12-11" },
  "2026-12-12"
);

describe("the Survey 2.0 test's reads", () => {
  it("start on the switch-on's day, whatever the range's first day", async () => {
    expect(SURVEY_2_DAY).toBe("2026-11-28");
    const scope = {
      source: "all",
      device: "all",
      tier: "all",
      assessment: "a",
      visitor: "all",
    } as const;
    await readSurvey2Test(lastWeek, scope);
    expect(calls.questions).toEqual([[SURVEY_2_DAY, "2026-12-11", scope]]);
    expect(calls.facts).toEqual([[SURVEY_2_DAY, "2026-12-11", lastWeek]]);
    expect(calls.rows[0]).toContain(
      `created_date_time=gte.${encodeURIComponent(new Date(SURVEY_2_TEST_START).toISOString())}`
    );
  });

  it("are not made for a range that ends before the switch-on", async () => {
    const before = parseFilters(
      { period: "custom", from: "2026-11-20", to: "2026-11-27" },
      "2026-12-12"
    );
    calls.questions = [];
    expect(await readSurvey2Test(before, { source: "all" } as never)).toBeNull();
    expect(calls.questions).toEqual([]);
  });
});

/** A range's questions holding only the Survey 2.0 test's counts. */
const questions = (c: [number, number], v: [number, number]): SurveyQuestions =>
  ({
    rows: [],
    people: 0,
    test: null,
    survey2: { rows: [], people: v[0] },
    survey2Control: null,
    survey2Test: {
      control: { answered: c[0], finished: c[1] },
      variant: { answered: v[0], finished: v[1] },
    },
    segment: "All traffic",
    blocked: null,
    notes: [],
    trendLabels: [],
    trendGrain: "day",
  }) as SurveyQuestions;

describe("the Survey page's Survey 2.0 readout", () => {
  it("is the switch-on's reads, never the range's own days", () => {
    const page = buildSurveyPage({
      facts: factsFixture({ from: "2026-12-05", to: "2026-12-11" }),
      previous: null,
      benchmark: factsFixture(),
      benchmarkKind: "all",
      filters: lastWeek,
      today: "2026-12-12",
      now: new Date("2026-12-12T09:48:00Z"),
      // The last 7 days alone (12 Dec 2026's figures): a "credible" gap.
      questions: questions([123, 28], [131, 45]),
      questionsError: null,
      introClicks: null,
      // The test so far: no clear winner.
      survey2: {
        questions: questions([203, 56], [238, 83]),
        facts: factsFixture({ from: SURVEY_2_DAY, to: "2026-12-11", subs: [] }),
        rows: [],
        expert: new Map(),
      },
    });
    const r = page.survey2Readout!;
    expect(r.readout!.rows.map((x) => x.values.slice(0, 2))).toEqual([
      [203, 56],
      [238, 83],
    ]);
    expect(r.verdict).toContain("No clear winner yet");
    expect(r.since).toBe("#14 · Running since 28 Nov 2026, 18:01 · counted to 11 Dec 2026");
  });
});
