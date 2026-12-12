import { describe, expect, it } from "vitest";
import type { Facts } from "@features/admin/server/ap/facts";
import { parseFilters } from "@features/admin/server/ap/filters";
import { buildFocus } from "@features/admin/server/ap/focus";
import { factsFixture, sub } from "./ap-fixtures";

/**
 * Pre-unlock's success KPI (Notion "RFD > Pre-Unlock"): the share of finished surveys whose Core
 * Archetype was pre-unlocked (EUR 1.99 paid) so far, and what each of those sales brings in, as
 * the full unlock's chart counts its own. E07's day-1 gift is a EUR 0 `initial` row and is never
 * counted. Before it was on sale (23 Oct 2026) nobody could: those points are blank, never 0%.
 */
const TODAY = "2026-10-31";
const now = new Date("2026-10-31T10:00:00Z");
const filters = parseFilters({ period: "custom", from: "2026-10-24", to: "2026-10-30" }, TODAY);
const ad = { byDay: new Map<string, number>(), from: "2026-04-24", to: TODAY };
const at = Date.parse("2026-10-26T12:00:00Z") / 1000;

const pays = (amount: number, plan: string): Facts["subs"][number]["pays"] => [[at, amount, plan]];

describe("Completion → pre-unlock", () => {
  const facts = factsFixture({
    from: "2026-10-24",
    to: "2026-10-30",
    subs: Array.from({ length: 40 }, (_, i) =>
      sub({
        id: i + 1,
        day: "2026-10-26",
        at: "2026-10-26T10:00:00Z",
        // Two paid Core Archetypes, E07's gift and a full report: one pre-unlock rate of 2 in 40.
        ...(i === 0 ? { pays: pays(1.99, "initial") } : {}),
        ...(i === 1 ? { pays: pays(1.99, "initial") } : {}),
        ...(i === 2 ? { pays: pays(0, "initial") } : {}),
        ...(i === 3 ? { pays: pays(29.99, "full_report"), full: true } : {}),
      })
    ),
    money: [],
  });
  const chart = buildFocus({
    facts,
    previous: null,
    ad,
    filters,
    today: TODAY,
    now,
    ratings: null,
  }).charts.find((c) => c.key === "pre-unlock")!;

  it("is open over a range the Core Archetype was on sale all through", () => {
    expect(chart.views.day.blocked).toBeNull();
  });

  it("counts two paid Core Archetypes in forty finished surveys: 5.0%, at EUR 1.99 each", () => {
    const named = (name: string) => chart.views.day.series.find((s) => s.name === name);
    const [rate, revenue] = [named("Paid pre-unlock rate"), named("Revenue per pre-unlock")];
    expect(rate!.total).toBeCloseTo(0.05);
    expect(revenue!.total).toBeCloseTo(1.99);
    // The day the surveys fall on.
    const i = chart.views.day.periods.findIndex((p) => p.from === "2026-10-26");
    expect(rate!.values[i]).toBeCloseTo(0.05);
    expect(revenue!.values[i]).toBeCloseTo(1.99);
  });

  it("is blank, with the day it went on sale, over a range starting before it", () => {
    const early = buildFocus({
      facts: factsFixture({ from: "2026-10-01", to: "2026-10-07" }),
      previous: null,
      ad,
      filters: parseFilters({ period: "custom", from: "2026-10-01", to: "2026-10-07" }, TODAY),
      today: TODAY,
      now,
      ratings: null,
    }).charts.find((c) => c.key === "pre-unlock")!;
    expect(early.views.day.blocked).toMatch(
      /Pre-unlock figures start on 23 Oct 2026, its first whole day on sale/
    );
    expect(early.views.day.series.every((s) => s.values.every((v) => v === null))).toBe(true);
  });
});

/**
 * A EUR 0 choice is no sale (Eman, 12 Dec 2026): since Choose your price (half the readers from
 * 26 Nov 2026, everyone since 9 Dec 2026) a reader can take the pre-unlock for EUR 0, and the
 * Dashboard shows it on its own, beside the paid rate, never inside it.
 */
describe("Completion → pre-unlock: who chose €0", () => {
  const facts = factsFixture({
    from: "2026-11-20",
    to: "2026-12-11",
    subs: [
      ...Array.from({ length: 20 }, (_, i) =>
        sub({ id: i + 1, day: "2026-11-21", at: "2026-11-21T10:00:00Z" })
      ),
      ...Array.from({ length: 40 }, (_, i) =>
        sub({
          id: 100 + i,
          day: "2026-12-04",
          at: "2026-12-04T10:00:00Z",
          // One paid, two chose EUR 0 (a EUR 0 row is in no sale).
          ...(i === 0 ? { pays: pays(3.99, "initial") } : {}),
          ...(i === 1 || i === 2 ? { gifted: true } : {}),
        })
      ),
    ],
    money: [],
  });
  const focus = (zeroChoices?: ReadonlySet<number> | null) =>
    buildFocus({
      facts,
      previous: null,
      ad,
      filters: parseFilters(
        { period: "custom", from: "2026-11-20", to: "2026-12-11" },
        "2026-12-12"
      ),
      today: "2026-12-12",
      now: new Date("2026-12-12T10:00:00Z"),
      ratings: null,
      zeroChoices,
    }).charts.find((c) => c.key === "pre-unlock")!;

  it("draws the €0 choices beside the paid rate, from Choose your price's first day", () => {
    const chart = focus(new Set([101, 102]));
    expect(chart.views.day.series.map((s) => s.name)).toEqual([
      "Paid pre-unlock rate",
      "Chose €0",
      "Revenue per pre-unlock",
    ]);
    const [paid, zero] = chart.views.day.series;
    // 1 paid and 2 chose €0 of 60 finishers: a €0 choice is never a sale.
    expect(paid!.total).toBeCloseTo(1 / 60);
    expect(zero!.total).toBeCloseTo(2 / 60);
    const day = (d: string) => chart.views.day.periods.findIndex((p) => p.from === d);
    expect(zero!.values[day("2026-12-04")]).toBeCloseTo(2 / 40);
    // Before 26 Nov 2026 nobody could choose €0: blank, never 0%.
    expect(zero!.values[day("2026-11-21")]).toBeNull();
    expect(paid!.values[day("2026-11-21")]).toBe(0);
    expect(chart.sub.day).toContain("chose €0");
  });

  it("says so, and draws no €0 line, when the choices couldn't be read", () => {
    const chart = focus(null);
    const zero = chart.views.day.series.find((s) => s.name === "Chose €0")!;
    expect(zero.values.every((v) => v === null)).toBe(true);
    expect(chart.note).toBe("Who chose €0 on the pre-unlock page could not be read just now.");
  });
});
