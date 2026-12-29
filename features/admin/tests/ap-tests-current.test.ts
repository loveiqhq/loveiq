/**
 * AP's running list (state-check.ts RUNNING_TESTS) held to the tests' dates in code. Every start
 * in shared/experiments, and Pricing 3.0's beside its checkout, belongs to a registry test that AP
 * reads as running, or one with an end in code. So a test can't end in code while AP's status
 * strip still compares it as running, a test AP stops reading as running needs its end, and a new
 * test's start needs its place in AP's list before it ships.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { RUNNING_TESTS } from "@features/admin/server/ap/state-check";
import { LANDING_TEST_ID } from "@shared/experiments/landingVariant";

/** Every `export const NAME = "value"` in these files. */
function constants(files: string[]): Map<string, string> {
  const all = new Map<string, string>();
  for (const f of files) {
    for (const m of readFileSync(f, "utf8").matchAll(
      /export const (\w+)(?::[^=]+)?\s*=\s*"([^"]*)"/g
    )) {
      all.set(m[1]!, m[2]!);
    }
  }
  return all;
}

const tsIn = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(dir, f));

const WITH_STARTS = [...tsIn("shared/experiments"), "features/checkout/server/reportPurchase.ts"];
/** Where an end may sit: beside its start, or in AP's own code. */
const CODE = constants([...WITH_STARTS, ...tsIn("features/admin/server/ap")]);
const STARTS = [...constants(WITH_STARTS)].filter(([name]) => /START(_AT|_DAY)?$/.test(name));

/** Each start's registry test. */
const TEST_OF: Record<string, number> = {
  PRICE_TEST_START_DAY: 5,
  PRICE_TEST_START_AT: 5,
  LANDING_HERO_RESTART_DAY: 6,
  EMAIL_QUESTION_TEST_START: 7,
  LANDING_PAIN_POINT_START_DAY: 10,
  GATE_REVEAL_START_AT: 11,
  LANDING_PAIN_POINT_C_START_DAY: 12,
  LANDING_TEST_START_DAY: LANDING_TEST_ID,
  LANDING_TEST_START_AT: LANDING_TEST_ID,
  SURVEY_2_TEST_START: 14,
  GATE_PICKER_START_AT: 1015,
};

/**
 * Ended in the registry, with no end in code yet (none today). The last test below fails once an
 * end lands, to take its start out of here.
 */
const END_TO_COME = new Set<string>();

/**
 * A start's end in code, named as its start is: GATE_PICKER_START_AT ends at GATE_PICKER_END_AT,
 * LANDING_PAIN_POINT_START_DAY at LANDING_PAIN_POINT_LAST_DAY.
 */
const endOf = (start: string) => {
  const stem = start.replace(/(RE)?START(_AT|_DAY)?$/, "");
  return ["END_AT", "END", "END_DAY", "LAST_DAY"].map((s) => stem + s).find((n) => CODE.has(n));
};

const running = (start: string) => RUNNING_TESTS.includes(TEST_OF[start] ?? -1);

describe("AP's running tests against the tests' dates in code", () => {
  it("knows the registry test of every start in code", () => {
    const names = STARTS.map(([name]) => name);
    expect(names.filter((n) => !(n in TEST_OF))).toEqual([]);
    expect(Object.keys(TEST_OF).filter((n) => !names.includes(n))).toEqual([]);
  });

  it("gives a test AP reads as running no end, and every other test an end after its start", () => {
    const wrong = STARTS.flatMap(([start, at]) => {
      const end = endOf(start);
      if (running(start))
        return end ? [`${start}: ended at ${end}, but AP reads it as running`] : [];
      if (END_TO_COME.has(start)) return [];
      if (!end)
        return [`${start}: AP doesn't read #${TEST_OF[start]} as running, and it has no end`];
      return Date.parse(CODE.get(end)!) > Date.parse(at)
        ? []
        : [`${start}: ${end} is not after it`];
    });
    expect(wrong).toEqual([]);
  });

  it("knows the registry number of every test it reads as running", () => {
    // A test's number is 0 in code until it's registered, and AP would call it "#0".
    expect(RUNNING_TESTS.filter((id) => id < 1)).toEqual([]);
  });

  it("finds the start in code of every test AP reads as running", () => {
    expect(RUNNING_TESTS.filter((id) => !STARTS.some(([n]) => TEST_OF[n] === id))).toEqual([]);
  });

  it("drops an end still to come once it is in the code", () => {
    expect([...END_TO_COME].filter((start) => endOf(start))).toEqual([]);
  });
});
