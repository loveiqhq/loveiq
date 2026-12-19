import { describe, expect, it } from "vitest";

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildOptInsPage,
  CALL_OPT_IN_FROM,
  CALL_OPT_IN_TO,
  EMAIL_OPT_IN_FROM,
  type OptInReads,
} from "@features/admin/server/ap/opt-ins";
import { FIELDS } from "@features/admin/ui/ap/fields";

import { factsFixture, sub } from "./ap-fixtures";

const TODAY = "2026-12-13";
const range = (from: string, to: string, extra: Record<string, string> = {}, today = TODAY) =>
  parseFilters({ period: "custom", from, to, ...extra }, today);
/** A finisher on a Berlin day, from a Google ad on a phone, as the fixtures' are. */
const fin = (id: number, day: string, over: Parameters<typeof sub>[0] = {}) =>
  sub({ id, day, at: `${day}T10:00:00Z`, ...over });
const reads = (email: number[], expert: Array<[number, string]> = []): OptInReads => ({
  email: new Set(email),
  expert: new Map(expert),
});
const page = (
  from: string,
  to: string,
  subs: ReturnType<typeof sub>[],
  r: OptInReads,
  extra: Record<string, string> = {},
  today = TODAY
) =>
  buildOptInsPage({
    facts: factsFixture({ from, to, subs }),
    previous: null,
    reads: r,
    prevReads: null,
    filters: range(from, to, extra, today),
    today,
    now: new Date(`${today}T09:00:00Z`),
  });

describe("User opt-ins: email", () => {
  // Q16015 was first asked at 23:14 Berlin on 21 May 2026 (one answer that day, production):
  // its rate counts the finished surveys from 22 May, the first whole day.
  const subs = [
    fin(1, "2026-05-10"),
    fin(2, "2026-05-25"),
    fin(3, "2026-05-26"),
    fin(4, "2026-06-05"),
    fin(5, "2026-06-06"),
    fin(6, "2026-06-07"),
    // Our own probe: never counted, as on every AP page.
    fin(7, "2026-06-08", { src: "prod-verification", med: null, ads: false }),
    fin(8, "2026-09-09"),
  ];
  const p = page("2026-05-01", "2026-09-30", subs, reads([2, 4, 5, 7]));

  it("is the finished surveys that said yes over those finished since it was asked", () => {
    const email = p.tiles.find((t) => t.key === "email")!;
    expect(email).toMatchObject({ label: "Email", tag: "Live", live: true, unit: "pct" });
    expect(email.value).toBe(3 / 6);
    expect(email.foot).toBe("3 of 6 finished surveys from 22 May 2026");
    expect(email.blocked).toBeNull();
  });

  it("draws each month from the day it was first asked, and no month before", () => {
    expect(p.grain).toBe("month");
    expect(p.points.map((x) => x.label)).toEqual(["May", "Jun", "Jul", "Aug", "Sep"]);
    expect(p.points.map((x) => x.finished)).toEqual([3, 3, 0, 0, 1]);
    expect(p.points.map((x) => x.email)).toEqual([
      { yes: 1, of: 2 },
      { yes: 2, of: 3 },
      { yes: 0, of: 0 },
      { yes: 0, of: 0 },
      { yes: 0, of: 1 },
    ]);
    expect(p.total).toMatchObject({ label: "Total", finished: 7, email: { yes: 3, of: 6 } });
    // The tile's trend line: whole months only, the rate of each.
    expect(email(p).spark).toEqual([1 / 2, 2 / 3, null, null, 0]);
  });

  it("is blank, with why, for a range that ends before it was asked", () => {
    const before = page("2026-04-01", "2026-05-21", [fin(1, "2026-05-10")], reads([]));
    const e = email(before);
    expect(e.value).toBeNull();
    expect(e.blocked).toBe(
      "First asked on the evening of 21 May 2026, so it counts from 22 May 2026: pick a range that reaches it."
    );
    expect(before.points.every((x) => x.email === null)).toBe(true);
  });

  it("names the day it counts from when the range starts earlier", () => {
    expect(p.notes).toContain(
      "Email opt-ins count from 22 May 2026, the first whole day the survey asked for them: finished surveys before it are left out of the email rate."
    );
  });
});

describe("User opt-ins: call and WhatsApp", () => {
  const CALL_NOTE =
    "Call opt-ins count from 29 Nov 2026 to 17 Dec 2026, the whole days Survey 2.0 asked for them: finished surveys outside those days are left out of the call rate.";
  const YES = "Yes, I'd like a free talk with an expert";
  const LATER = "Maybe later, after I've read my report";
  const NO = "No, thanks";
  // Survey 2.0 went live at 18:01 Berlin on 28 Nov 2026, for half of the new runs: its expert
  // question (17004) takes a phone number on a Yes. The call rate counts from 29 Nov.
  const subs = [
    fin(10, "2026-11-28"),
    fin(11, "2026-11-29"),
    fin(12, "2026-11-29"),
    fin(13, "2026-11-30"),
    fin(14, "2026-12-02"),
    fin(15, "2026-12-02"),
    fin(16, "2026-12-03"),
    fin(17, "2026-12-03", { src: "prod-verification", med: null, ads: false }),
  ];
  const expert: Array<[number, string]> = [
    [10, NO],
    [11, YES],
    [13, NO],
    [14, LATER],
    [16, YES],
    [17, YES],
  ];
  const p = page("2026-11-24", "2026-12-07", subs, reads([], expert));
  const tile = (k: string) => p.tiles.find((t) => t.key === k)!;

  it("is the yeses over every finished survey since Survey 2.0 began, with the share of those asked", () => {
    expect(p.tiles.map((t) => t.key)).toEqual(["email", "call", "whatsapp"]);
    expect(tile("call")).toMatchObject({
      label: "Call",
      tag: "No longer asked",
      live: false,
      value: 2 / 6,
      foot: "2 of 6 finished surveys from 29 Nov 2026",
      share: "Asked in Survey 2.0 only: 2 of the 4 asked said yes (50.0%)",
      blocked: null,
    });
  });

  it("draws each day from the first whole day it was asked, and no day before", () => {
    expect(p.grain).toBe("day");
    expect(p.points).toHaveLength(14);
    expect(p.points.slice(0, 5).map((x) => x.call)).toEqual([null, null, null, null, null]);
    expect(p.points.slice(5, 10).map((x) => x.call)).toEqual([
      { yes: 1, of: 2, asked: 1 },
      { yes: 0, of: 1, asked: 1 },
      { yes: 0, of: 0, asked: 0 },
      { yes: 0, of: 2, asked: 1 },
      { yes: 1, of: 1, asked: 1 },
    ]);
    expect(p.total.call).toEqual({ yes: 2, of: 6, asked: 4 });
    expect(p.notes).toContain(CALL_NOTE);
  });

  // Retired at the sync of 16 Dec 2026: the days after its last whole day are blank, never 0%.
  it("stops at the last whole day it was asked", () => {
    const after = page(
      "2026-12-14",
      "2026-12-27",
      [
        fin(20, "2026-12-16"),
        fin(21, "2026-12-17"),
        // Begun before it was retired, finished the day after: answered, but past its last day.
        fin(22, "2026-12-18"),
        fin(23, "2026-12-19"),
      ],
      reads(
        [],
        [
          [20, YES],
          [21, NO],
          [22, YES],
        ]
      ),
      {},
      "2026-12-28"
    );
    const call = after.tiles.find((t) => t.key === "call")!;
    expect(call).toMatchObject({
      value: 1 / 2,
      foot: "1 of 2 finished surveys to 17 Dec 2026",
      share: "Asked in Survey 2.0 only: 1 of the 2 asked said yes (50.0%)",
      blocked: null,
    });
    expect(after.points.slice(2, 6).map((x) => x.call)).toEqual([
      { yes: 1, of: 1, asked: 1 },
      { yes: 0, of: 1, asked: 1 },
      null,
      null,
    ]);
    expect(after.total).toMatchObject({ finished: 4, call: { yes: 1, of: 2, asked: 2 } });
    expect(after.notes).toContain(CALL_NOTE);

    const later = page(
      "2026-12-18",
      "2026-12-27",
      [fin(23, "2026-12-19")],
      reads([]),
      {},
      "2026-12-28"
    );
    expect(later.tiles.find((t) => t.key === "call")).toMatchObject({
      value: null,
      blocked: "Survey 2.0 asked for it until 17 Dec 2026: pick a range that reaches it.",
    });
    expect(later.notes).not.toContain(CALL_NOTE);
  });

  it("is blank, with why, for a range that ends before Survey 2.0", () => {
    const before = page("2026-11-01", "2026-11-28", [fin(10, "2026-11-28")], reads([], [[10, NO]]));
    const call = before.tiles.find((t) => t.key === "call")!;
    expect(call.value).toBeNull();
    expect(call.blocked).toBe(
      "First asked on the evening of 28 Nov 2026, in Survey 2.0, so it counts from 29 Nov 2026: pick a range that reaches it."
    );
    expect(before.points.every((x) => x.call === null)).toBe(true);
  });

  it("shows WhatsApp as not asked yet, with nothing to count", () => {
    expect(tile("whatsapp")).toMatchObject({
      label: "WhatsApp",
      tag: "Not asked yet",
      live: false,
      value: null,
      spark: [],
      blocked: "No survey or sign-up asks for it yet.",
    });
  });
});

describe("User opt-ins: the period before, the filters and the notes", () => {
  const YES = "Yes, I'd like a free talk with an expert";
  const withPrevious = (
    from: string,
    to: string,
    subs: ReturnType<typeof sub>[],
    r: OptInReads,
    prevSubs: ReturnType<typeof sub>[],
    prevR: OptInReads,
    prevFrom: string,
    prevTo: string
  ) =>
    buildOptInsPage({
      facts: factsFixture({ from, to, subs }),
      previous: factsFixture({ from: prevFrom, to: prevTo, subs: prevSubs }),
      reads: r,
      prevReads: prevR,
      filters: range(from, to),
      today: TODAY,
      now: new Date(`${TODAY}T09:00:00Z`),
    });

  it("compares each card with the period before, in points of the same rate", () => {
    const p = withPrevious(
      "2026-11-01",
      "2026-11-28",
      [fin(1, "2026-11-03"), fin(2, "2026-11-04")],
      reads([1]),
      [fin(11, "2026-10-05"), fin(12, "2026-10-06"), fin(13, "2026-10-07"), fin(14, "2026-10-08")],
      reads([11]),
      "2026-10-04",
      "2026-10-31"
    );
    expect(email(p)).toMatchObject({ value: 1 / 2, prev: 1 / 4 });
    expect(email(p).note).toBeUndefined();
  });

  it("says why a card isn't compared when the period before starts before it was asked", () => {
    const p = withPrevious(
      "2026-11-29",
      "2026-12-12",
      [fin(1, "2026-11-30"), fin(2, "2026-12-01")],
      reads([1], [[1, YES]]),
      [fin(11, "2026-11-20")],
      reads([11]),
      "2026-11-15",
      "2026-11-28"
    );
    const call = p.tiles.find((t) => t.key === "call")!;
    expect(call).toMatchObject({ value: 1 / 2, prev: null });
    expect(call.note).toBe("No comparison: the period before starts before it was asked.");
    expect(email(p)).toMatchObject({ value: 1 / 2, prev: 1 });
  });

  it("follows the filters: a device filter counts only that device's finished surveys", () => {
    const p = page(
      "2026-11-01",
      "2026-11-28",
      [
        fin(1, "2026-11-03", { device: "Desktop" }),
        fin(2, "2026-11-04"),
        fin(3, "2026-11-05", { device: "Desktop" }),
      ],
      reads([1, 2]),
      { device: "computer" }
    );
    expect(email(p)).toMatchObject({ value: 1 / 2, foot: "1 of 2 finished surveys" });
    expect(p.total.finished).toBe(2);
  });

  it("is blank for an assessment that hasn't launched, and under a filter the records can't follow", () => {
    const b = page("2026-11-01", "2026-11-28", [fin(1, "2026-11-03")], reads([1]), {
      assessment: "b",
    });
    expect(b.blocked).toBe("Assessment B has not launched yet: nothing to show.");
    expect(email(b)).toMatchObject({ value: null, blocked: b.blocked });
    const tablets = page("2026-10-01", "2026-10-31", [fin(1, "2026-10-20")], reads([1]), {
      device: "tablet",
    });
    expect(tablets.blocked).toBe(
      "Tablets are told apart from 17 Oct 2026: pick a range from that day on."
    );
    expect(email(tablets).value).toBeNull();
  });

  it("leaves out the range notes about visits, unfinished starts and survey steps", () => {
    const p = page("2026-05-01", "2026-09-30", [fin(1, "2026-06-01")], reads([1]));
    for (const n of p.notes) {
      expect(n).not.toMatch(/^The visit log counts every visitor/);
      expect(n).not.toMatch(/^Unfinished survey starts older than/);
      expect(n).not.toMatch(/^Before 18 Sep 2026 the survey steps/);
    }
    expect(p.notes.length).toBeGreaterThan(0);
  });

  it("names how sources are recorded only while a source filter is on", () => {
    const SOURCE = /^A person's source is recorded from/;
    const all = page("2026-05-01", "2026-09-30", [fin(1, "2026-06-01")], reads([1]));
    expect(all.notes.some((n) => SOURCE.test(n))).toBe(false);
    const ads = page("2026-05-01", "2026-09-30", [fin(1, "2026-06-01")], reads([1]), {
      source: "google_ads",
    });
    expect(ads.notes.some((n) => SOURCE.test(n))).toBe(true);
  });
});

describe("User opt-ins' info cards", () => {
  it("count from the days the page counts from", () => {
    // Q16015 went live at 23:14 Berlin on 21 May 2026; Survey 2.0 at 18:01 on 28 Nov 2026.
    expect(EMAIL_OPT_IN_FROM).toBe("2026-05-22");
    expect(CALL_OPT_IN_FROM).toBe("2026-11-29");
    // The expert question was retired in the release after it.
    expect(CALL_OPT_IN_TO).toBe("2026-12-18");
    for (const k of ["optins.email", "optins.over-time"])
      expect(FIELDS[k]!.query.text, k).toContain(`date '${EMAIL_OPT_IN_FROM}'`);
    for (const k of ["optins.call", "optins.over-time"])
      expect(FIELDS[k]!.query.text, k).toContain(
        `between date '${CALL_OPT_IN_FROM}' and date '${CALL_OPT_IN_TO}'`
      );
  });

  it("read the expert question's option, never the number a Yes leaves", () => {
    const cards = Object.entries(FIELDS).filter(([k]) => k.startsWith("optins."));
    expect(cards.length).toBe(5);
    for (const [k, d] of cards) expect(d.query.text, k).not.toMatch(/answer_text/);
  });
});

function email(p: ReturnType<typeof page>) {
  return p.tiles.find((t) => t.key === "email")!;
}
