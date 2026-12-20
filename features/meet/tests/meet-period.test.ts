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

  it("reads German and Bosnian periods too (20 Dec)", () => {
    const today = "2026-12-20";
    const nov = { since: "2026-11-01", until: "2026-11-30" };
    expect(parsePeriod("Wie viele Berichte haben wir letzten Monat verkauft?", today)).toEqual(nov);
    expect(parsePeriod("Koliko smo izvještaja prodali prošlog mjeseca?", today)).toEqual(nov);
    expect(parsePeriod("Wie viel Umsatz im November?", today)).toEqual(nov);
    expect(parsePeriod("Koliko smo prodali u novembru?", today)).toEqual(nov);
    expect(parsePeriod("Und diesen Monat?", today)).toEqual({ since: "2026-12-01", until: today });
    expect(parsePeriod("A ovog mjeseca?", today)).toEqual({ since: "2026-12-01", until: today });
    expect(parsePeriod("Wie viele gestern?", today)).toEqual({
      since: "2026-12-19",
      until: "2026-12-19",
    });
    expect(parsePeriod("Koliko jučer?", today)).toEqual({
      since: "2026-12-19",
      until: "2026-12-19",
    });
    expect(parsePeriod("Wie viele letzte Woche?", today)).toEqual({
      since: "2026-12-13",
      until: "2026-12-19",
    });
    expect(parsePeriod("Koliko prošle sedmice?", today)).toEqual({
      since: "2026-12-13",
      until: "2026-12-19",
    });
    expect(parsePeriod("Koliko u martu?", today)).toEqual({
      since: "2026-03-01",
      until: "2026-03-31",
    });
    expect(parsePeriod("Wie viele im März?", today)).toEqual({
      since: "2026-03-01",
      until: "2026-03-31",
    });
    expect(parsePeriod("posljednjih 14 dana", today)).toEqual({
      since: "2026-12-06",
      until: "2026-12-19",
    });
    expect(parsePeriod("Martin said hello", today)).toBeNull();
  });
});
