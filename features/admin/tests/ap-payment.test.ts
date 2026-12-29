import { describe, expect, it } from "vitest";

import type { CheckoutFact, MoneyFact } from "@features/admin/server/ap/facts";
import { parseFilters } from "@features/admin/server/ap/filters";
import type { PriceTestChoice } from "@features/admin/server/ap/gate-price-test";
import type { GuideSales } from "@features/admin/server/ap/guide-sales";
import { buildPayment, CHECKOUT_FROM } from "@features/admin/server/ap/payment";
import { FIELDS } from "@features/admin/ui/ap/fields";

import { factsFixture, sub } from "./ap-fixtures";

const TODAY = "2026-10-13";
const now = new Date("2026-10-13T10:00:00Z");

const money = (over: Partial<MoneyFact>): MoneyFact => ({
  day: "2026-10-02",
  sid: 1,
  amount: 9.99,
  plan: "full_report",
  arm: "white_card",
  device: "iOS",
  tier: "tier_1",
  ph: null,
  uid: 1001,
  method: "visa",
  net: null,
  priceArm: "A3",
  src: "google",
  med: "cpc",
  ads: true,
  camp: null,
  term: null,
  ...over,
});

const checkout = (over: Partial<CheckoutFact>): CheckoutFact => ({
  day: "2026-10-02",
  sid: null,
  ph: null,
  status: "canceled",
  attempted: false,
  plan: "full_report",
  priceArm: "A3",
  arm: "white_card",
  device: "iOS",
  tier: "tier_1",
  src: "google",
  med: "cpc",
  ads: true,
  n: 1,
  ...over,
});

const payment = (from: string, to: string, over: Parameters<typeof factsFixture>[0] = {}) =>
  buildPayment({
    facts: factsFixture({ from, to, ...over }),
    filters: parseFilters({ period: "custom", from, to }, TODAY),
    today: TODAY,
    now,
  });

describe("Payment page builder", () => {
  it("checkouts count from the day paid checkout went live; earlier ones were tests", () => {
    expect(CHECKOUT_FROM).toBe("2026-05-01");
    const p = payment("2026-04-01", "2026-05-31", {
      money: [],
      checkouts: [
        // The team's tests in April: 44 sessions from one report.
        checkout({ day: "2026-04-14", n: 44 }),
        checkout({ day: "2026-05-03", n: 3 }),
        checkout({ day: "2026-05-04", attempted: true, n: 2 }),
        checkout({ day: "2026-05-05", status: "succeeded", attempted: true, n: 1 }),
      ],
    });
    expect(p.checkout).toMatchObject({ reached: 6, attempted: 3, paid: 1 });
    // An abandoned checkout is written when Stripe closes it, a day after it was opened.
    const late =
      "A checkout counts on the day the payment page was reached. One left unpaid is recorded when Stripe closes it, a day later, so the last day's can still come in.";
    expect(p.checkout.note).toBe(
      `Checkouts count from 1 May 2026, when paid checkout went live: the earlier ones were the team's tests. ${late}`
    );
    expect(p.tiles.find((t) => t.key === "checkout")).toMatchObject({
      value: 1 / 6,
      note: "1 of 6 reached the payment page",
      noteTone: "bad",
    });
    expect(payment("2026-10-01", "2026-10-07").checkout.note).toBe(late);
  });

  it("a refunded or disputed checkout was paid; under the new/returning filter a checkout goes with its finisher's visit", () => {
    const facts = {
      money: [],
      checkouts: [
        checkout({ n: 2, visitorNew: true }),
        checkout({ status: "succeeded", attempted: true, n: 1, visitorNew: true }),
        checkout({ status: "refunded", attempted: true, n: 1, visitorNew: false }),
        // PostHog never saw this finisher's visit: in neither group.
        checkout({ status: "disputed", attempted: true, n: 1, visitorNew: null }),
      ],
    };
    expect(payment("2026-10-01", "2026-10-07", facts).checkout).toMatchObject({
      reached: 5,
      attempted: 3,
      paid: 3,
    });
    const p = buildPayment({
      facts: factsFixture({ from: "2026-10-01", to: "2026-10-07", ...facts }),
      filters: {
        ...parseFilters({ period: "custom", from: "2026-10-01", to: "2026-10-07" }, TODAY),
        visitor: "new",
      },
      today: TODAY,
      now,
      uplift: null,
    });
    expect(p.checkout).toMatchObject({ reached: 3, attempted: 1, paid: 1, why: null });
    expect(p.tiles.find((t) => t.key === "checkout")).toMatchObject({
      value: 1 / 3,
      blocked: null,
    });
  });

  it("who pays: a segment's full-unlock average counts its full unlocks only", () => {
    const p = payment("2026-10-01", "2026-10-07", {
      subs: [
        // Essentials first (€4.99), then the Full upgrade (€19.99): one full unlock, €19.99.
        sub({
          id: 1,
          gender: "Woman",
          paidAt: "2026-10-02T10:00:00Z",
          sales: 2,
          revenue: 24.98,
          plan: "essentials",
          full: true,
          fullSales: 1,
          fullRevenue: 19.99,
        }),
        sub({
          id: 2,
          gender: "Woman",
          paidAt: "2026-10-03T10:00:00Z",
          sales: 1,
          revenue: 9.99,
          plan: "full_report",
          full: true,
          fullSales: 1,
          fullRevenue: 9.99,
        }),
        sub({ id: 3, gender: "Woman" }),
      ],
    });
    const women = p.segments.find((s) => s.key === "gender")!.rows[0]!;
    expect(women).toMatchObject({
      finishers: 3,
      sales: 3,
      fullCvr: 2 / 3,
      // (€19.99 + €9.99) / 2, the €4.99 Essentials left out.
      fullAvg: 14.99,
      revenue: 34.97,
      fullBuyers: 2,
      fullSales: 2,
      fullRevenue: 29.98,
    });
  });

  it("who pays: a segment's pre-unlock rate and average, from each finisher's paid sales", () => {
    // Pre-unlocks went on sale on 23 Oct 2026: a week after.
    const at = Date.parse("2026-10-25T10:00:00Z") / 1000;
    const subs = [
      sub({
        id: 1,
        day: "2026-10-25",
        at: "2026-10-25T09:00:00Z",
        gender: "Woman",
        sales: 1,
        revenue: 1.99,
        pays: [[at, 1.99, "initial"]],
      }),
      // The Core Archetype, then the full report: one pre-unlock, one full unlock.
      sub({
        id: 2,
        day: "2026-10-25",
        at: "2026-10-25T09:00:00Z",
        gender: "Woman",
        sales: 2,
        revenue: 31.98,
        pays: [
          [at, 1.99, "initial"],
          [at + 60, 29.99, "full_report"],
        ],
        full: true,
        fullSales: 1,
        fullRevenue: 29.99,
      }),
      // E07's day-1 gift: a EUR 0 Initial row, never a sale.
      sub({
        id: 3,
        day: "2026-10-25",
        at: "2026-10-25T09:00:00Z",
        gender: "Woman",
        gifted: true,
        pays: [[at, 0, "initial"]],
      }),
      sub({ id: 4, day: "2026-10-25", at: "2026-10-25T09:00:00Z", gender: "Woman" }),
    ];
    const p = payment("2026-10-24", "2026-10-30", { subs });
    const women = p.segments.find((s) => s.key === "gender")!.rows[0]!;
    expect(women).toMatchObject({
      finishers: 4,
      preCvr: 0.5,
      preAvg: 1.99,
      preBuyers: 2,
      preSales: 2,
      preRevenue: 3.98,
    });
    // A range starting before it was on sale: nobody could pre-unlock its first days, so blank.
    const early = payment("2026-10-20", "2026-10-30", { subs });
    expect(early.segments.find((s) => s.key === "gender")!.rows[0]!.preCvr).toBeNull();
    // ...and the table says why, as the tile does.
    const why =
      "Pre CVR counts from 23 Oct 2026, the first whole day the €1.99 was on sale: pick a range from then.";
    for (const t of early.segments) expect(t.note).toContain(why);
    for (const t of p.segments) expect(t.note).not.toContain(why);
  });

  it("the headline figures: revenue, paid sales and free unlocks, full-unlock and payment CVR", () => {
    const p = payment("2026-10-01", "2026-10-07", {
      money: [
        money({ sid: 1, amount: 19.99 }),
        money({ sid: 2, amount: 9.99, plan: "all_reports", method: "link" }),
        // A free unlock: not a sale.
        money({ sid: 3, amount: 0, method: null }),
      ],
      subs: [
        sub({ id: 1, paidAt: "2026-10-02T10:00:00Z", full: true }),
        sub({ id: 2, paidAt: "2026-10-02T11:00:00Z", full: true }),
        sub({ id: 3, gifted: true }),
        sub({ id: 4 }),
      ],
    });
    const tile = (k: string) => p.tiles.find((t) => t.key === k)!;
    expect(tile("revenue").value).toBe(29.98);
    // A full report at €0 is neither E07's gift nor a €0 pick.
    expect(tile("sales")).toMatchObject({ value: 2, note: "+ 1 other free unlock" });
    expect(tile("full")).toMatchObject({ value: 2 });
    expect(tile("full-cvr").value).toBe(2 / 4);
    expect(tile("pay-cvr")).toMatchObject({ value: 2 / 4, note: "2 of 4 people who finished" });
    expect(tile("aov").value).toBe(14.99);
    // The Initial plan went on sale on 23 Oct 2026: a range wholly before is blank, never 0.
    expect(tile("pre")).toMatchObject({
      value: null,
      note: "Initial plan · counted from 23 Oct 2026, its first whole day on sale",
    });
    expect(p.checkout.methods.map((m) => [m.name, m.sales, m.revenue])).toEqual([
      ["Visa", 1, 19.99],
      ["Stripe Link", 1, 9.99],
    ]);
  });

  // 30 days to 11 Dec 2026 showed "+ 214 free unlocks": 189 were E07's gift, 25 readers chose €0.
  it("the line under Paid sales tells E07's gifts from €0 picks and any other free unlock", () => {
    const zero = (sid: number, plan: string) =>
      money({ sid, day: "2026-11-28", amount: 0, plan, method: null });
    const build = (priceChoices: Map<number, PriceTestChoice> | null) =>
      buildPayment({
        facts: factsFixture({
          from: "2026-11-27",
          to: "2026-11-30",
          subs: [],
          checkouts: [],
          money: [
            zero(1, "initial"),
            zero(2, "initial"),
            zero(3, "initial"),
            zero(4, "full_report"),
            money({ sid: 5, day: "2026-11-28", amount: 1.99, plan: "initial" }),
          ],
        }),
        filters: parseFilters({ period: "custom", from: "2026-11-27", to: "2026-11-30" }, TODAY),
        today: TODAY,
        now,
        priceChoices,
      });
    const note = (p: ReturnType<typeof build>) => p.tiles.find((t) => t.key === "sales")!.note;
    // 3 chose €0 on the Choose your price page; 5 picked a price and paid it.
    const picks = new Map<number, PriceTestChoice>([
      [3, { option: "free", at: Date.parse("2026-11-28T10:00:00Z") }],
      [5, { option: "tight", at: Date.parse("2026-11-28T10:00:00Z") }],
    ]);
    expect(note(build(picks))).toBe("+ 2 E07 gifts, 1 chose €0, 1 other free unlock");
    // Without the picks a range that reaches the price tests can't tell them apart: one count.
    expect(note(build(null))).toBe("+ 4 free unlocks");
  });

  // Sold for €3.99 from 11 Dec 2026 (guide_purchase): no survey, report or account behind it.
  it("counts each guide's sales in the money and on a row of its own", () => {
    const guide: GuideSales = {
      sales: [
        { guide: "body_confidence", day: "2026-12-11", amount: 3.99 },
        { guide: "body_confidence", day: "2026-12-12", amount: 2 },
      ],
      refunds: [{ guide: "body_confidence", day: "2026-12-12", amount: 3.99 }],
      guides: {
        body_confidence: {
          checkouts: 4,
          sources: [
            { source: "Email 4 · Body Confidence Guide", sales: 1 },
            { source: "Direct / untagged", sales: 1 },
          ],
        },
      },
    };
    const build = (
      over: Record<string, string> = {},
      g: GuideSales | null = guide,
      range = { from: "2026-12-10", to: "2026-12-12" }
    ) =>
      buildPayment({
        facts: factsFixture({
          ...range,
          subs: [],
          checkouts: [],
          refunds: [],
          money: [money({ sid: 1, day: "2026-12-10", amount: 29.99 })],
        }),
        filters: parseFilters({ period: "custom", ...range, ...over }, "2026-12-13"),
        today: "2026-12-13",
        now: new Date("2026-12-13T10:00:00Z"),
        guide: g,
      });
    const value = (p: ReturnType<typeof build>, k: string) =>
      p.tiles.find((t) => t.key === k)!.value;
    const guideRow = (p: ReturnType<typeof build>) => p.types.rows.find((r) => r.key === "guide");
    const p = build();
    expect(value(p, "revenue")).toBe(35.98);
    expect(value(p, "sales")).toBe(3);
    expect(value(p, "aov")).toBeCloseTo(35.98 / 3);
    expect(guideRow(p)).toMatchObject({
      name: "Body confidence guide",
      // Where its sales came from, each purchase by its own tracker.
      line: "€3.99, on sale from 11 Dec 2026. From: Email 4 · Body Confidence Guide (1), Direct / untagged (1)",
      live: true,
      sales: 2,
      revenue: 5.99,
      refunds: 1,
      fullRefunds: 1,
      // Its funnel: checkouts opened, then paid. No paywall view is recorded for it.
      shown: null,
      base: 4,
      baseOf: "checkouts opened",
    });
    // Every sale in one row, none under "Plan not recorded"; the methods and the weeks add up.
    expect(p.types.rows.reduce((n, r) => n + (r.sales ?? 0), 0)).toBe(3);
    expect(p.types.rows.map((r) => r.key)).not.toContain("plan-none");
    expect(p.checkout.methods.find((m) => m.key === "unknown")).toMatchObject({
      name: "Not recorded",
      sales: 2,
    });
    expect(p.overTime.rows.reduce((n, r) => n + r.revenue, 0)).toBeCloseTo(35.98);
    // Its buyers take no survey: out of Free survey and every narrowing filter, and it says why.
    const free = build({ funnel: "free" });
    expect(guideRow(free)).toMatchObject({
      live: false,
      sales: null,
      line: "Not the free survey's: its buyers take no survey",
    });
    expect(value(free, "revenue")).toBe(29.99);
    const phone = build({ device: "phone" });
    expect(guideRow(phone)).toMatchObject({
      live: false,
      line: "Its buyers take no survey, so a source, device, tier or visitor filter leaves it out",
    });
    expect(value(phone, "revenue")).toBe(29.99);
    // Not read: out of the money, and the page says so.
    const unread = build({}, null);
    expect(guideRow(unread)).toMatchObject({
      live: false,
      line: "Its sales could not be read just now",
    });
    expect(value(unread, "revenue")).toBe(29.99);
    expect(unread.notes).toContain(
      "The guides' sales could not be read just now: Revenue, Paid sales and Avg. order value leave them out."
    );
    expect(p.notes.join(" ")).not.toMatch(/could not be read/);
    // A range that ends before it went on sale has no row for it.
    expect(guideRow(build({}, null, { from: "2026-12-01", to: "2026-12-10" }))).toBeUndefined();

    // The Novelty and Play guide has a row of its own from its first checkout on: neither guide
    // counts the other's sales, and every sale is still in one row.
    const novelty = (x: ReturnType<typeof build>) =>
      x.types.rows.find((r) => r.key === "guide-novelty_play");
    expect(novelty(p)).toBeUndefined();
    const two: GuideSales = {
      sales: [...guide.sales, { guide: "novelty_play", day: "2026-12-12", amount: 3.5 }],
      refunds: [...guide.refunds, { guide: "novelty_play", day: "2026-12-12", amount: 1 }],
      guides: {
        ...guide.guides,
        novelty_play: { checkouts: 5, sources: [{ source: "Email", sales: 1 }] },
      },
    };
    const both = build({}, two);
    expect(guideRow(both)).toEqual(guideRow(p));
    expect(novelty(both)).toMatchObject({
      name: "Novelty and Play guide",
      line: "€3.99. From: Email (1)",
      live: true,
      sales: 1,
      revenue: 3.5,
      refunds: 1,
      fullRefunds: 1,
      base: 5,
      baseOf: "checkouts opened",
    });
    expect(value(both, "revenue")).toBe(39.48);
    expect(both.types.rows.reduce((n, r) => n + (r.sales ?? 0), 0)).toBe(4);
    expect(novelty(build({ device: "phone" }, two))).toMatchObject({
      live: false,
      line: "Its buyers take no survey, so a source, device, tier or visitor filter leaves it out",
    });
  });

  // Payment 1881 (9 Dec 2026): Full All bought 19 minutes after its reader chose €0 at the gate.
  // An upgrade needs a paid pre-unlock first, so it is bought on the report, and the row says so.
  it("files a full report bought after a €0 choice on the report, and says so from the gate on", () => {
    const build = (from: string, to: string) =>
      buildPayment({
        facts: factsFixture({
          from,
          to,
          subs: [],
          checkouts: [],
          refunds: [],
          money: [
            money({ sid: 1, day: to, amount: 0, plan: "initial", method: null }),
            money({ sid: 1, day: to, amount: 39.99, plan: "all_reports" }),
          ],
        }),
        filters: parseFilters({ period: "custom", from, to }, "2026-12-10"),
        today: "2026-12-10",
        now: new Date("2026-12-10T10:00:00Z"),
        gateOn: true,
        priceOn: true,
        priceChoices: new Map([[1, { option: "free", at: Date.parse(`${to}T19:14:00Z`) }]]),
      });
    const p = build("2026-12-09", "2026-12-09");
    const row = (k: string) => p.types.rows.find((r) => r.key === k)!;
    expect(row("full")).toMatchObject({
      sales: 1,
      revenue: 39.99,
      line: "Also bought after a €0 choice or E07's gift",
    });
    expect(row("upgrade")).toMatchObject({ sales: 0, base: 0, baseOf: "pre-unlock buyers" });
    // Before the gate there was neither: no line.
    const early = build("2026-10-20", "2026-10-25");
    expect(early.types.rows.find((r) => r.key === "full")!.line).toBe("");
  });

  it("names each way to pay and its kind: a wallet or pay later is no card", () => {
    const p = payment("2026-10-01", "2026-10-07", {
      money: ["amazon_pay", "klarna", "link", "visa", "revolut_pay"].map((method, i) =>
        money({ sid: i + 1, method })
      ),
    });
    expect(p.checkout.methods.map((m) => [m.key, m.name, m.kind]).sort()).toEqual([
      ["amazon_pay", "Amazon Pay", "wallet"],
      ["klarna", "Klarna", "pay later"],
      ["link", "Stripe Link", "saved details"],
      ["revolut_pay", "revolut_pay", ""],
      ["visa", "Visa", "card"],
    ]);
  });

  // facts.ts gives a finisher with no price quote their country's tier: only one with neither is
  // left without, so the row is no longer about the quote.
  it("files a finisher with no tier under Country not stated, and says how the tier is read", () => {
    const p = payment("2026-10-01", "2026-10-07", {
      subs: [sub({ id: 1, tier: "tier_2" }), sub({ id: 2, tier: null, country: null })],
    });
    const tier = p.segments.find((s) => s.key === "tier")!;
    expect(tier.rows.map((r) => [r.label, r.finishers])).toEqual([
      ["Tier 2", 1],
      ["Country not stated", 1],
    ]);
    expect(tier.note).toContain(
      "by the price tier of their price quote, else of the country they gave in the survey"
    );
    expect(tier.note).not.toMatch(/No price quote|Every finisher from/);
  });

  it("a filter the records can't follow blanks every section about people, never zeros", () => {
    // A source filter before sources were recorded (19 Jul 2026).
    const p = buildPayment({
      facts: factsFixture({ from: "2026-07-01", to: "2026-07-31" }),
      filters: parseFilters(
        { period: "custom", from: "2026-07-01", to: "2026-07-31", source: "google_ads" },
        TODAY
      ),
      today: TODAY,
      now,
    });
    expect(p.blocked).toMatch(/^Sources are recorded from 19 Jul 2026/);
    expect(p.tiles.every((t) => t.value === null && t.blocked === p.blocked)).toBe(true);
    expect(p.overTime.rows).toEqual([]);
    expect(p.segments).toEqual([]);
    expect(p.types.rows).toEqual([]);
    expect(p.priceTest.why).toBe(p.blocked);
    expect(p.pickerTest.why).toBe(p.blocked);
    expect(p.checkout.why).toBe(p.blocked);
  });
});

// What each figure's info card says (fields/payment.ts): the page as it is since 9 Dec 2026, and
// the ended tests in the past.
describe("the Payment page's info cards", () => {
  const card = (k: string) => {
    const f = FIELDS[k]!;
    return [f.label, f.what, f.caveat, f.formula.num, f.formula.den ?? ""].join(" ");
  };
  const keys = (prefix: string) => Object.keys(FIELDS).filter((k) => k.startsWith(prefix));

  it("counts the guides where the page does, and its query too", () => {
    for (const k of ["payment.revenue", "payment.sales", "payment.aov", "payment.ot-revenue"]) {
      expect(card(k), k).toMatch(/the guides/);
      expect(card(k), k).not.toMatch(/body confidence guide/);
      expect(
        FIELDS[k]!.tables.map((t) => t.table),
        k
      ).toContain("guide_purchase");
      expect(FIELDS[k]!.query.text, k).toContain("from guide_purchase g");
    }
    for (const k of ["payment.type-sales", "payment.type-revenue", "payment.methods"]) {
      expect(FIELDS[k]!.query.text, k).toContain("from guide_purchase g");
    }
    // One row per guide, as the page has them.
    expect(FIELDS["payment.type-sales"]!.query.text).toContain(
      "when 'novelty_play' then 'Novelty and Play guide'"
    );
    expect(FIELDS["payment.type-shown"]!.query.text).toMatch(
      /select g\.guide, count\(\*\) as checkouts_opened[\s\S]*group by 1/
    );
    // The €0 unlocks, split as the tile's line splits them.
    expect(FIELDS["payment.sales"]!.query.text).toMatch(
      /e07_gifts[\s\S]*chose_0[\s\S]*other_free_unlocks/
    );
  });

  it("describes the pre-unlock as it has been sold since 9 Dec 2026, not as a fixed €1.99", () => {
    for (const k of [
      "payment.pre",
      "payment.pre-cvr",
      "payment.ot-pre-sales",
      "payment.ot-pre-avg",
      "payment.seg-pre-cvr",
      "payment.seg-pre-avg",
    ]) {
      expect(card(k), k).not.toMatch(
        /the €1\.99 Core Archetype|€1\.99 Initial plan|\(€1\.99 paid\)|€1\.99 Core Archetype\)/
      );
    }
    expect(card("payment.pre")).toContain("since 9 Dec 2026 at a price every reader chooses");
    expect(card("payment.full")).not.toMatch(/Nearly all the money/);
    for (const k of ["payment.type-shown", "payment.type-cvr"]) {
      expect(card(k), k).toContain("since 9 Dec 2026");
    }
    for (const k of [...keys("payment.co-"), "payment.checkout"]) {
      expect(card(k), k).not.toMatch(/Pay to start page/);
    }
  });

  it("puts #11 and #13 in the past with their ends, and E07's gift as it is since 7 Dec 2026", () => {
    for (const k of [...keys("payment.gt-"), ...keys("payment.gp-")]) {
      expect(card(k), k).not.toMatch(
        /today's €1\.99 page|today's page|is decided on|can't be called yet/
      );
    }
    expect(card("payment.gt-rate")).toContain("17 Nov 2026, 10:01 to 26 Nov 2026, 20:23 Berlin");
    expect(card("payment.gt-rate")).toContain("It ended without a call");
    expect(card("payment.gp-rate")).toContain("26 Nov 2026, 20:23 to 9 Dec 2026, 03:30 Berlin");
    expect(card("payment.gp-rate")).toContain("Called on 7 Dec 2026 on judgement");
    // The running test's cards: E07 gives to every unpaid reader, no holdout.
    for (const k of keys("payment.pk-")) {
      expect(card(k), k).not.toMatch(/4 in 5/);
    }
    expect(card("payment.pk-rate")).toContain("to every reader still unpaid (since 7 Dec 2026");
    expect(card("payment.pk-rate")).toContain(
      "#1015, running since 9 Dec 2026, decision 22 Dec 2026"
    );
  });
});
