import { describe, expect, it } from "vitest";
import { SERIES, SERIES_ORDER, nextStep, seriesEmail, waitingFor } from "../logic/catalog";

/** The series' emails and their order (logic/catalog.ts). */

describe("the series' order", () => {
  // Mark, 8 Dec 2026: email 4 goes once, to the readers it fits (server/one-off.ts).
  it("is emails 1, 2, 3, 5 and 6: each guide's email 4 goes once, apart from it", () => {
    expect(SERIES_ORDER).toEqual([1, 2, 3, 5, 6]);
    expect(seriesEmail(4)).toMatchObject({
      stage: "nl_loveiq_4",
      flag: "email_nl_4",
      oneOff: true,
    });
    expect(SERIES.filter((s) => s.oneOff).map((s) => s.step)).toEqual([4, 7]);
  });

  it("names each reader's next email by the last they got, and none after email 6", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(nextStep)).toEqual([1, 2, 3, 5, 5, 6, null]);
  });

  it("finds the readers each email is next for, those who got email 4 in the series before too", () => {
    expect([1, 2, 3, 4, 5, 6].map((step) => waitingFor(step))).toEqual([
      [0],
      [1],
      [2],
      [],
      [3, 4],
      [5],
    ]);
  });
});
