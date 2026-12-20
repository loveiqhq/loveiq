import { describe, expect, it } from "vitest";

import { figure, whatMoved } from "@features/meet/server/dashboard";

const WEEK =
  "Revenue: €1,315.92 · Avg. payment: €1.99 · 8 sales · Visitors: 2,310 · 120 submissions";
const BEFORE = "Revenue: €9.95 · Avg. payment: €1.99 · 5 sales · Visitors: 2,400 · 109 submissions";

describe("the dashboard's figures", () => {
  it("reads a figure however it is written", () => {
    expect(figure(WEEK, "revenue")).toBe(1315.92);
    expect(figure(WEEK, "visitors")).toBe(2310);
    expect(figure(WEEK, "cac")).toBeNull();
  });

  it("says what moved between two weeks", () => {
    expect(whatMoved(WEEK, BEFORE)).toBe(
      "What moved, the last 7 days against the 7 before: sales 8 (was 5), revenue €1,315.92 (was €9.95), visitors 2,310 (was 2,400), surveys 120 (was 109). From the AP dashboard."
    );
  });

  it("says nothing without figures", () => {
    expect(whatMoved("", BEFORE)).toBeNull();
  });
});
