import { describe, expect, it } from "vitest";

import { healthReport, type CallStats } from "@features/meet/server/health";

const call = (o: Partial<CallStats>): CallStats => ({
  at: "2026-12-15T09:00:00Z",
  topic: "LoveIQ Sync",
  minutes: 30,
  words: {},
  decisions: 0,
  parked: 0,
  questions: 0,
  medianGapMs: null,
  ...o,
});

describe("healthReport: last week's calls, counts only", () => {
  it("is null for a week without calls", () => {
    expect(healthReport([], "14 Dec 2026")).toBeNull();
  });

  it("sums the week and lists each call", () => {
    const r = healthReport(
      [
        call({
          minutes: 40,
          words: { Mark: 300, Eman: 100 },
          decisions: 2,
          questions: 3,
          medianGapMs: 1000,
        }),
        call({
          at: "2026-12-17T09:00:00Z",
          minutes: 20,
          words: { Mark: 100, Eman: 100 },
          parked: 1,
          medianGapMs: 1400,
        }),
      ],
      "14 Dec 2026"
    )!;
    expect(r).toContain("Week of 14 Dec 2026: 2 calls with Jarvis, 60 minutes in all.");
    expect(r).toContain("Who spoke: Mark 67%, Eman 33%");
    expect(r).toContain("Decisions noted: 2. Topics parked: 1. Questions to Jarvis: 3.");
    expect(r).toContain("reply gap: 1.4 s median");
    expect(r).toContain("Worth a look: Mark said 67% of the words");
    expect(r.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(2);
  });

  it("says nothing about who spoke for calls off the record", () => {
    expect(healthReport([call({})], "14 Dec 2026")).not.toContain("Who spoke");
  });
});
