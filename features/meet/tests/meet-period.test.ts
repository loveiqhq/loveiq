import { describe, expect, it } from "vitest";
import { onlyPeriod, parsePeriod, periodBefore } from "@features/meet/server/period";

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
    // Monday to Sunday, as the KPI board and the weekly review count it (22 Dec live: 2,706 visitors
    // for the last seven days, 2,633 on the board)
    expect(parsePeriod("visitors last week", TODAY)).toEqual({
      since: "2026-12-07",
      until: "2026-12-13",
    });
    expect(parsePeriod("visitors in the past week", TODAY)).toEqual({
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

  it("reads counts in words, weeks, months, quarters, years and since when (22 Dec)", () => {
    const at = (s: string) => parsePeriod(s, TODAY);
    // live: Meet wrote "in the last seven days", and the dashboard was asked for 30
    const week = { since: "2026-12-08", until: "2026-12-14" };
    const fortnight = { since: "2026-12-01", until: "2026-12-14" };
    expect(at("How many surveys were finished in the last seven days?")).toEqual(week);
    expect(at("in den letzten sieben Tagen")).toEqual(week);
    expect(at("u posljednjih sedam dana")).toEqual(week);
    expect(at("in the last two weeks")).toEqual(fortnight);
    expect(at("in den letzten zwei Wochen")).toEqual(fortnight);
    expect(at("u zadnje dvije sedmice")).toEqual(fortnight);
    expect(at("over the past 3 months")).toEqual({ since: "2026-09-15", until: "2026-12-14" });
    expect(at("so far this year")).toEqual({ since: "2026-01-01", until: TODAY });
    expect(at("ove godine")).toEqual({ since: "2026-01-01", until: TODAY });
    expect(parsePeriod("last year", "2027-01-04")).toEqual({
      since: "2026-01-01",
      until: "2026-12-31",
    });
    expect(at("this quarter")).toEqual({ since: "2026-10-01", until: TODAY });
    expect(at("last quarter")).toEqual({ since: "2026-07-01", until: "2026-09-30" });
    expect(parsePeriod("revenue in Q4", "2027-01-04")).toEqual({
      since: "2026-10-01",
      until: "2026-12-31",
    });
    expect(at("since October")).toEqual({ since: "2026-10-01", until: TODAY });
    expect(at("seit Oktober")).toEqual({ since: "2026-10-01", until: TODAY });
    expect(at("how many reports have we sold in total")).toEqual({
      since: "2026-01-01",
      until: TODAY,
    });
  });

  it("reads a weekday and the weekend as the last one (22 Dec)", () => {
    const at = (s: string) => parsePeriod(s, TODAY);
    expect(at("how many surveys on Friday?")).toEqual({ since: "2026-12-11", until: "2026-12-11" });
    expect(at("am Freitag")).toEqual({ since: "2026-12-11", until: "2026-12-11" });
    expect(at("u petak")).toEqual({ since: "2026-12-11", until: "2026-12-11" });
    expect(at("since Monday")).toEqual({ since: "2026-12-14", until: TODAY });
    expect(at("over the weekend")).toEqual({ since: "2026-12-12", until: "2026-12-13" });
    expect(parsePeriod("this weekend", "2026-12-19")).toEqual({
      since: "2026-12-19",
      until: "2026-12-19",
    });
    expect(at("how many come by Friday?")).toBeNull();
  });

  it("takes the period named first, and all time only when no other is named (22 Dec)", () => {
    const at = (s: string) => parsePeriod(s, TODAY);
    const nov = { since: "2026-11-01", until: "2026-11-30" };
    expect(at("how many did we sell in total last month?")).toEqual(nov);
    // the line it adds from before the question comes second
    expect(at("And in October? (How many did we sell last month?)")).toEqual({
      since: "2026-10-01",
      until: "2026-10-31",
    });
    expect(at("on the last day of November")).toEqual(nov);
    expect(at("the day before yesterday")).toEqual({ since: "2026-12-13", until: "2026-12-13" });
    expect(at("in the past year")).toEqual({ since: "2025-12-15", until: "2026-12-14" });
  });

  it("knows a line that is only a period (22 Dec live)", () => {
    const only = (s: string) => onlyPeriod(s, TODAY);
    for (const s of [
      "In the last seven days.",
      "And in October?",
      "What about last week?",
      "Since Monday.",
      "No, for this year.",
      "Und in den letzten sieben Tagen?",
      "A u posljednjih sedam dana?",
    ])
      expect([s, only(s)]).toEqual([s, true]);
    for (const s of [
      "See you on Friday.",
      "We launched in October.",
      "How many in October?",
      "And the price?",
    ])
      expect([s, only(s)]).toEqual([s, false]);
  });

  it("does not read the verb 'may' as the month", () => {
    expect(parsePeriod("we may sell more", TODAY)).toBeNull();
    expect(parsePeriod("you may sell more", TODAY)).toBeNull();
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
    // a Sunday: this week began on the 14th
    expect(parsePeriod("Wie viele letzte Woche?", today)).toEqual({
      since: "2026-12-07",
      until: "2026-12-13",
    });
    expect(parsePeriod("Koliko prošle sedmice?", today)).toEqual({
      since: "2026-12-07",
      until: "2026-12-13",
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

describe("meet period: the one before the period asked about last (20 Dec bench)", () => {
  const nov = { since: "2026-11-01", until: "2026-11-30" };
  it("takes the month before, in English, German and Bosnian", () => {
    const oct = { since: "2026-10-01", until: "2026-10-31" };
    expect(periodBefore("And the month before?", nov)).toEqual(oct);
    expect(periodBefore("What about the previous month?", nov)).toEqual(oct);
    expect(periodBefore("Und der Monat davor?", nov)).toEqual(oct);
    expect(periodBefore("A mjesec prije?", nov)).toEqual(oct);
  });

  it("takes the week before a week", () => {
    expect(
      periodBefore("And the week before?", { since: "2026-12-07", until: "2026-12-13" })
    ).toEqual({
      since: "2026-11-30",
      until: "2026-12-06",
    });
  });

  it("takes the day before a day, and the 30 days before the last 30 (22 Dec)", () => {
    const friday = { since: "2026-12-11", until: "2026-12-11" };
    expect(periodBefore("And the day before?", friday)).toEqual({
      since: "2026-12-10",
      until: "2026-12-10",
    });
    expect(periodBefore("How many the day before yesterday?", friday)).toBeNull();
    const last30 = { since: "2026-11-15", until: "2026-12-14" };
    expect(periodBefore("And the month before?", last30)).toEqual({
      since: "2026-10-16",
      until: "2026-11-14",
    });
  });

  it("needs a period asked about before, and words that ask for the one before it", () => {
    expect(periodBefore("And the month before?", null)).toBeNull();
    expect(periodBefore("How many reports did we sell?", nov)).toBeNull();
  });
});
