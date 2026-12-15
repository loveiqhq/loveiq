import { describe, expect, it } from "vitest";
import { parsePeriod } from "@features/meet/server/period";

const TODAY = "2026-12-15"; // a Tuesday

describe("meet period: the dates a spoken question is about", () => {
  it("reads a month name as that month, last year's when it has not come yet", () => {
    expect(parsePeriod("how many reports did we sell in November?", TODAY)).toEqual({
      since: "2026-11-01",
      until: "2026-11-30",
    });
    expect(parsePeriod("revenue in December", TODAY)).toEqual({
      since: "2026-12-01",
      until: "2026-12-15",
    });
    expect(parsePeriod("sales in March", "2026-02-10")).toEqual({
      since: "2025-03-01",
      until: "2025-03-31",
    });
  });

  it("reads relative periods", () => {
    expect(parsePeriod("what did we sell last month", TODAY)).toEqual({
      since: "2026-11-01",
      until: "2026-11-30",
    });
    expect(parsePeriod("visitors last week", TODAY)).toEqual({
      since: "2026-12-08",
      until: "2026-12-14",
    });
    expect(parsePeriod("sales this week", TODAY)).toEqual({
      since: "2026-12-14",
      until: "2026-12-15",
    });
    expect(parsePeriod("anything yesterday?", TODAY)).toEqual({
      since: "2026-12-14",
      until: "2026-12-14",
    });
    expect(parsePeriod("signups in the last 30 days", TODAY)).toEqual({
      since: "2026-11-15",
      until: "2026-12-14",
    });
  });

  it("does not read the verb 'may' as the month", () => {
    expect(parsePeriod("we may sell more", TODAY)).toBeNull();
    expect(parsePeriod("sales in May", TODAY)).toEqual({
      since: "2026-05-01",
      until: "2026-05-31",
    });
  });
});
