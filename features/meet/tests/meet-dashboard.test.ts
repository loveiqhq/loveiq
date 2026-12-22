import { describe, expect, it } from "vitest";

import { figure, forecast, numbersIn, whatMoved } from "@features/meet/server/dashboard";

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

describe("the numbers in an answer", () => {
  it.each([
    ["Twenty-nine sales in November.", "29"],
    ["Three hundred surveys were finished.", "300"],
    ["One hundred and twenty-nine reports.", "129"],
    ["Nine thousand six hundred nine visitors.", "9609"],
    ["We made €1,384.97 last month.", "138497"],
    ["Der Umsatz lag bei 57,71 Euro.", "5771"],
  ])("reads %s", (said, digits) => {
    expect(numbersIn(said)).toContain(digits);
  });

  it("never takes part of a number for the whole", () => {
    expect(numbersIn("One hundred twenty-nine reports.")).toEqual(["129"]);
  });
});

describe("the month's forecast", () => {
  const SO_FAR =
    "Revenue: €40.00 · Avg. payment: €1.99 · 20 sales · Visitors: 1,900 · 60 submissions";
  const LAST =
    "Revenue: €57.71 · Avg. payment: €1.99 · 29 sales · Visitors: 4,000 · 81 submissions";

  it("runs the month so far to its end, against last month", () => {
    expect(forecast(SO_FAR, LAST, 19, 31)).toBe(
      "At this month's pace so far (19 of 31 days), it ends at sales about 33 (last month 29), revenue about €65 (last month €57.71), visitors about 3,100 (last month 4,000). A straight-line estimate from the AP dashboard, not a promise."
    );
  });

  it("says nothing in a month's first days", () => {
    expect(forecast(SO_FAR, LAST, 2, 31)).toBeNull();
  });
});
