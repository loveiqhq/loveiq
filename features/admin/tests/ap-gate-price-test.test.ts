import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));

import type { SubFact } from "@features/admin/server/ap/facts";
import {
  buildPriceTest,
  pickerArmOf,
  PICKER_TEST,
  priceArmOf,
  PRICE_TEST,
  readPriceTestChoices,
  readPriceTestRows,
  type PriceTestChoice,
  type PriceTestDef,
  type PriceTestRow,
} from "@features/admin/server/ap/gate-price-test";
import type { ChoosePriceOption } from "@features/report/logic/choosePrice";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { GATE_PICKER_COUNT_FROM_AT, GATE_PICKER_START_AT } from "@shared/experiments/gatePriceArm";
import { reportingDay } from "@shared/time/reporting-day";

import { sub } from "./ap-fixtures";

// The test's switch-on day.
const DAY = "2026-11-26";
const at = (minute: number) => new Date(Date.parse(`${DAY}T09:00:00Z`) + minute * 60_000);
const paid = (amount: number): [number, number, string] => [
  Math.floor(at(30).getTime() / 1000),
  amount,
  "initial",
];
const finisher = (id: number, over: Partial<SubFact> = {}) =>
  sub({ id, day: DAY, at: at(id).toISOString(), ...over });
const row = (id: number, arm: string | null, over: Partial<PriceTestRow> = {}): PriceTestRow => ({
  id,
  utm_tracker: JSON.stringify(arm ? { utm_source: "google", gate_reveal_arm: arm } : {}),
  ...over,
});
/** Each survey's pick, taken at `when` (the sales' own moment by default). */
const picks = (
  entries: ReadonlyArray<[number, ChoosePriceOption]>,
  when = at(30).getTime()
): Map<number, PriceTestChoice> =>
  new Map(entries.map(([id, option]) => [id, { option, at: when }]));
/** The price test's readout rules while a test runs: #13 itself ended on 9 Dec 2026. */
const RUNNING: PriceTestDef = { ...PRICE_TEST, endsAt: null, outcome: null };
const build = (
  subs: SubFact[],
  rows: PriceTestRow[] | null,
  choices: Map<number, PriceTestChoice> | null = new Map(),
  over: Partial<Parameters<typeof buildPriceTest>[1]> = {},
  def: PriceTestDef = PRICE_TEST
) =>
  buildPriceTest(def, {
    subs,
    rows,
    choices,
    gateSeen: new Set(),
    blocked: null,
    from: DAY,
    to: DAY,
    ...over,
  });

beforeEach(() => mockFetchAllRows.mockReset());

describe("AP Payment · the pre-unlock price test", () => {
  it("files finishers by the test's own stamp only: #11's halves and no stamp stay out", () => {
    expect(priceArmOf(row(1, "fixed"))).toBe("fixed");
    expect(priceArmOf(row(1, "choose"))).toBe("choose");
    for (const arm of ["control", "reveal", null]) expect(priceArmOf(row(1, arm))).toBeNull();
    expect(priceArmOf({ utm_tracker: "not json" })).toBeNull();
  });

  it("leaves out a survey bought before it was taken, either way the records say so", () => {
    const block = build(
      [finisher(1, { pts: true }), finisher(2), finisher(3)],
      [
        row(1, "choose"),
        row(2, "choose", {
          utm_tracker: JSON.stringify({ journey: "pay_to_start", gate_reveal_arm: "choose" }),
        }),
        row(3, "choose"),
      ]
    );
    expect(block.arms.map((a) => a.finishers)).toEqual([0, 1]);
  });

  it("counts EUR 0 as a free claim, never a sale, and files each sale under its pick", () => {
    const block = build(
      [
        finisher(1, { pays: [paid(1.99)] }),
        finisher(2, { pays: [paid(6.99)] }),
        finisher(3, { pays: [paid(19.99)] }),
        finisher(4, { pays: [paid(3)] }),
        // A sale with no pick: paid on the EUR 1.99 page (Choose your price off), its own row.
        finisher(5, { pays: [paid(5)] }),
        finisher(6),
        finisher(7, { pays: [paid(1.99)] }),
      ],
      [1, 2, 3, 4, 5, 6, 7].map((id) => row(id, id === 1 ? "fixed" : "choose")),
      picks([
        [7, "tight"],
        [2, "fair"],
        [3, "support"],
        [4, "custom"],
        [6, "free"],
      ])
    );
    const [a, b] = block.arms;
    expect([a!.paid, a!.free, b!.paid, b!.free]).toEqual([1, 0, 5, 1]);
    expect(a!.options).toEqual([]);
    expect(b!.options.map((o) => [o.option, o.n, Math.round(o.revenue * 100)])).toEqual([
      ["tight", 1, 199],
      ["fair", 1, 699],
      ["support", 1, 1999],
      ["custom", 1, 300],
      [null, 1, 500],
    ]);
    // Named as Marcus's board names the picks, with this page's amounts; the EUR 1.99 tile
    // (his hotfix of 27 Nov) by its own words.
    expect(b!.options.map((o) => [o.name, o.sub])).toEqual([
      ["If money is tight · €1.99", ""],
      ["Fair price · €6.99", "recommended"],
      ["Support our research · €19.99", ""],
      ["Own amount · from €0.50", "avg. of what they typed"],
      ["No pick · €1.99", "the €1.99 page, Choose your price off"],
    ]);
    // The €1.99 page is no longer today's page (Choose your price for everyone since 9 Dec 2026).
    expect(block.arms.map((x) => [x.name, x.sub])).toEqual([
      ["A · Fixed €1.99", "Control: the €1.99 page"],
      ["B · Choose your price", "Suggested €6.99"],
    ]);
  });

  it("says too early under 50 finishers, in the board's words", () => {
    const block = build(
      [finisher(1, { pays: [paid(1.99)] }), finisher(2, { pays: [paid(6.99)] })],
      [row(1, "fixed"), row(2, "choose")],
      new Map(),
      {},
      RUNNING
    );
    expect(block.verdict).toBe(
      "Choose your price earns €6.99 per finisher against €1.99, with the same pay rate (100.0% vs 100.0%) and 0 free claims. Too early to call: the smaller half has 1 free finisher, so treat any gap as noise for now. Watch the free claims and the share choosing the lowest amounts: if they grow, the average price falls. To call it, each arm needs at least 5 paying readers per price option."
    );
  });

  it("compares the pay rates by the shared readouts' rules once there are enough", () => {
    const subs: SubFact[] = [];
    const rows: PriceTestRow[] = [];
    for (let i = 1; i <= 120; i += 1) {
      const choose = i > 60;
      // 6 of 60 paid EUR 1.99; 20 of 60 chose a price.
      const pays = choose ? (i <= 80 ? [paid(6.99)] : []) : i <= 6 ? [paid(1.99)] : [];
      subs.push(finisher(i, { pays }));
      rows.push(row(i, choose ? "choose" : "fixed"));
    }
    const block = build(subs, rows, new Map(), {}, RUNNING);
    expect(block.verdict).toMatch(
      /^Choose your price earns €2\.33 per finisher against €0\.20, with a higher pay rate \(33\.3% vs 10\.0%\) and 0 free claims\. The pay-rate gap is real \(/
    );
    expect(block.verdict).toMatch(
      /Watch the free claims and the share choosing the lowest amounts: if they grow, the average price falls\. To call it, each arm needs at least 5 paying readers per price option\.$/
    );
  });

  it("drops the board's bar once every price has five paying readers in its half", () => {
    const subs: SubFact[] = [];
    const rows: PriceTestRow[] = [];
    const choices = new Map<number, PriceTestChoice>();
    // A: 6 of 60 paid EUR 1.99. B: five each paid 1.99, 6.99, 19.99 and their own 3; 3 took
    // it free.
    const five = (pick: ChoosePriceOption) => Array.from({ length: 5 }, () => pick);
    const picks: ChoosePriceOption[] = [
      ...five("tight"),
      ...five("fair"),
      ...five("support"),
      ...five("custom"),
      "free",
      "free",
      "free",
    ];
    const price: Record<ChoosePriceOption, number> = {
      tight: 1.99,
      tight399: 3.99,
      fair: 6.99,
      support: 19.99,
      custom: 3,
      free: 0,
    };
    for (let i = 1; i <= 120; i += 1) {
      const choose = i > 60;
      const pick = choose ? picks[i - 61] : undefined;
      // One more in B paid EUR 1.99 with no pick (the EUR 1.99 page): no price of the picker's.
      const amount = pick ? price[pick] : i <= 6 || i === 120 ? 1.99 : 0;
      subs.push(finisher(i, { pays: amount > 0 ? [paid(amount)] : [] }));
      rows.push(row(i, choose ? "choose" : "fixed"));
      if (pick) choices.set(i, { option: pick, at: at(30).getTime() });
    }
    const block = build(subs, rows, choices, {}, RUNNING);
    expect(block.arms[1]!.options.map((o) => o.n)).toEqual([5, 5, 5, 5, 1]);
    expect(block.verdict).toMatch(/ and 3 free claims\. /);
    expect(block.verdict).toMatch(/the average price falls\.$/);
    expect(block.verdict).not.toContain("To call it");
  });

  it("says a lower pay rate when the choosing half pays less often, and leaves the bar to say why", () => {
    const subs: SubFact[] = [];
    const rows: PriceTestRow[] = [];
    for (let i = 1; i <= 80; i += 1) {
      const choose = i > 40;
      // 8 of 40 paid EUR 1.99; 3 of 40 paid 6.99, too few payments to compare the rates.
      const pays = choose ? (i <= 43 ? [paid(6.99)] : []) : i <= 8 ? [paid(1.99)] : [];
      subs.push(finisher(i, { pays }));
      rows.push(row(i, choose ? "choose" : "fixed"));
    }
    expect(build(subs, rows, new Map(), {}, RUNNING).verdict).toBe(
      "Choose your price earns €0.52 per finisher against €0.40, with a lower pay rate (7.5% vs 20.0%) and 0 free claims. Watch the free claims and the share choosing the lowest amounts: if they grow, the average price falls. To call it, each arm needs at least 5 paying readers per price option."
    );
  });

  it("says why it is blank: before the test, a filter it can't follow, or a failed read", () => {
    // Up to the day before its switch-on: an ended test, so in the past.
    expect(build([], [], new Map(), { to: "2026-11-25" }).why).toBe(
      "Not in this range: the test ran from 26 Nov 2026 until 9 Dec 2026, 03:30. Pick a range that reaches it."
    );
    expect(build([], [], new Map(), { blocked: "Tablets aren't recorded" }).why).toBe(
      "Tablets aren't recorded"
    );
    expect(build([], null).why).toBe("Who is in which half could not be read just now.");
    expect(build([], [], null).why).toBe("Who is in which half could not be read just now.");
    expect(build([], []).verdict).toBe(
      "Called on 7 Dec 2026 on judgement (Marcus and Fatih): Choose your price for every reader, and the €1.99 page retired. No data in this range."
    );
    expect(build([], [], new Map(), {}, RUNNING).verdict).toBe("No data yet.");
    expect(build([], []).test).toBe(PRICE_TEST.name);
  });

  // Marcus, 7 Dec 2026: the picker test replaced it. From its start a reader stamped `fixed`
  // meets a picker, so nothing after it is this test's: neither a sale nor a free claim.
  it("closes when the picker test starts: a sale or a free claim after it isn't counted", () => {
    const START = Date.parse(GATE_PICKER_START_AT);
    const later: [number, number, string] = [Math.floor((START + 60_000) / 1000), 6.99, "initial"];
    const block = build(
      [
        finisher(1, { pays: [later] }),
        finisher(2, { pays: [later] }),
        finisher(3),
        finisher(4, { pays: [paid(6.99)] }),
      ],
      [row(1, "fixed"), row(2, "choose"), row(3, "choose"), row(4, "choose")],
      new Map<number, PriceTestChoice>([
        [2, { option: "fair", at: START + 60_000 }],
        [3, { option: "free", at: START + 60_000 }],
        [4, { option: "fair", at: at(30).getTime() }],
      ]),
      { to: reportingDay(new Date(START + 86_400_000)) }
    );
    const [a, b] = block.arms;
    expect([a!.finishers, a!.paid, b!.finishers, b!.paid, b!.free]).toEqual([1, 0, 3, 1, 0]);
    expect(b!.options.find((o) => o.option === "fair")!.n).toBe(1);
    expect(block.note).toMatch(/^Ended /);
  });

  it("says it is not in a range that starts after it ended", () => {
    const after = reportingDay(new Date(Date.parse(GATE_PICKER_START_AT) + 86_400_000));
    expect(build([], [], new Map(), { from: after, to: after }).why).toBe(PRICE_TEST.notYet);
    expect(PRICE_TEST.notYet).not.toMatch(/running|starts/);
  });

  // Decided (registry #13): an ended test says Ended, leads with its outcome and reads in the
  // past, with nothing left to watch or to reach.
  it("reads #13 as ended: its status, its outcome first, the past tense, no watch, bar or 'yet'", () => {
    expect(PRICE_TEST.status).toBe("#13 · Ended 9 Dec 2026");
    const small = build(
      [finisher(1, { pays: [paid(1.99)] }), finisher(2, { pays: [paid(6.99)] })],
      [row(1, "fixed"), row(2, "choose")]
    );
    expect(small.status).toBe("#13 · Ended 9 Dec 2026");
    expect(small.verdict).toBe(
      "Called on 7 Dec 2026 on judgement (Marcus and Fatih): Choose your price for every reader, and the €1.99 page retired. In this range, Choose your price earned €6.99 per finisher against €1.99, with the same pay rate (100.0% vs 100.0%) and 0 free claims. The smaller half had 1 free finisher, too few to compare."
    );
    const subs: SubFact[] = [];
    const rows: PriceTestRow[] = [];
    for (let i = 1; i <= 120; i += 1) {
      const choose = i > 60;
      const pays = choose ? (i <= 66 ? [paid(6.99)] : []) : i <= 6 ? [paid(1.99)] : [];
      subs.push(finisher(i, { pays }));
      rows.push(row(i, choose ? "choose" : "fixed"));
    }
    const big = build(subs, rows);
    expect(big.verdict).toMatch(
      /^Called on 7 Dec 2026 on judgement \(Marcus and Fatih\): Choose your price for every reader, and the €1\.99 page retired\. In this range, Choose your price earned €0\.70 per finisher against €0\.20, with the same pay rate \(10\.0% vs 10\.0%\) and 0 free claims\. The gap in pay rates was within chance\.$/
    );
    for (const v of [small.verdict, big.verdict]) {
      expect(v).not.toMatch(/Watch|To call it|yet|running|earns|\bis\b/);
    }
    // A blank section keeps its status.
    expect(build([], [], new Map(), { to: "2026-11-25" }).status).toBe("#13 · Ended 9 Dec 2026");
  });

  // A 50/50 split by session leaves the halves close: a gap the count test calls real means the
  // split, not the price, may differ (the picker test's first days ran 6 against 20).
  it("says when the halves are more uneven than a 50/50 split leaves by chance", () => {
    const halves = (a: number, b: number) => {
      const subs: SubFact[] = [];
      const rows: PriceTestRow[] = [];
      for (let i = 1; i <= a + b; i += 1) {
        subs.push(finisher(i));
        rows.push(row(i, i <= a ? "fixed" : "choose"));
      }
      return build(subs, rows, new Map(), {}, RUNNING).verdict;
    };
    expect(halves(12, 25)).toContain(
      "The halves are uneven (12 vs 25 free finishers), more than a 50/50 split leaves by chance: check the split before trusting the comparison."
    );
    expect(halves(30, 34)).not.toContain("uneven");
    // Under 30 in all, the count test can't tell: nothing said.
    expect(halves(6, 20)).not.toContain("uneven");
  });

  it("reads from the range's first day, never before the test could stamp anyone", async () => {
    mockFetchAllRows.mockResolvedValue([]);
    await readPriceTestRows("2026-11-01");
    await readPriceTestChoices("2026-11-26");
    const [rows, choices] = mockFetchAllRows.mock.calls.map(([p]) => decodeURIComponent(p));
    // Berlin midnight, 26 Nov, for both: the halves never from before the switch-on.
    expect(rows).toContain("created_date_time=gte.2026-11-25T23:00:00.000Z");
    expect(choices).toContain("created_date_time=gte.2026-11-25T23:00:00.000Z");
    expect(choices).toContain("metadata->>priceOption=not.is.null");
    expect(choices).toContain("is_test=is.false");
  });

  it("keeps each survey's first pick, and when it was taken", async () => {
    mockFetchAllRows.mockResolvedValue([
      {
        option: "fair",
        at: "2026-11-26T10:00:00+00:00",
        personal_report: { survey_submission_id: 7 },
      },
      {
        option: "custom",
        at: "2026-11-26T11:00:00+00:00",
        personal_report: { survey_submission_id: 7 },
      },
      {
        option: "bogus",
        at: "2026-11-26T10:00:00+00:00",
        personal_report: { survey_submission_id: 8 },
      },
      { option: "free", at: "2026-11-26T10:00:00+00:00", personal_report: null },
      {
        option: "tight399",
        at: "2026-12-09T10:00:00+00:00",
        personal_report: { survey_submission_id: 9 },
      },
    ]);
    expect([...(await readPriceTestChoices(DAY))!]).toEqual([
      [7, { option: "fair", at: Date.parse("2026-11-26T10:00:00Z") }],
      [9, { option: "tight399", at: Date.parse("2026-12-09T10:00:00Z") }],
    ]);
    const [path] = mockFetchAllRows.mock.calls[0]!;
    expect(decodeURIComponent(path as string)).toContain("at:created_date_time");
  });

  // As on every AP number: its info card's query counts it as the page does.
  it("shows the query behind each figure, the team, pay to start and #11 left out", () => {
    const keys = [
      "payment.gp-arm",
      "payment.gp-finishers",
      "payment.gp-reached",
      "payment.gp-paid",
      "payment.gp-rate",
      "payment.gp-avg",
      "payment.gp-revenue",
      "payment.gp-full",
    ];
    for (const k of keys) expect(FIELDS[k]?.query.lang, k).toBe("SQL");
    const q = FIELDS["payment.gp-revenue"]!.query.text;
    expect(new Set(keys.map((k) => FIELDS[k]!.query.text)).size).toBe(1);
    expect(q).toContain("j->>'gate_reveal_arm' in ('fixed', 'choose')");
    expect(q).toContain("and not exists (select 1 from ap_team_user t where t.id = s.user_id)");
    expect(q).toContain("pa.consumed_submission_id = s.id and pa.offer is not null");
    expect(q).toContain("coalesce(j->>'journey', '') <> 'pay_to_start'");
    expect(q).toContain("p.metadata->>'priceOption' = 'free'");
    expect(q).toContain("p.metadata->>'plan' = 'initial'");
    // A sale with no pick is its own line, as on the page, never 'custom'.
    expect(q).toContain("coalesce(p.metadata->>'priceOption', 'no_pick') as pick");
    // Closed when the picker test began: nothing paid or claimed after it is this test's.
    expect(q).toContain(
      `coalesce(p.payment_date_time, p.created_date_time) < '${GATE_PICKER_START_AT}'`
    );
    // #11's own query keeps both price tests' finishers out of its halves.
    expect(FIELDS["payment.gt-rate"]!.query.text).toContain(
      "coalesce(j->>'gate_reveal_arm', '') not in ('fixed', 'choose', 'choose_199', 'choose_399')"
    );
  });
});

// Marcus, 7 Dec 2026 (board "Paygate · €1,99 (Figma recreation) copy 4"): the EUR 1.99 page
// retires and both halves choose; the half that met it gets EUR 3.99 in place of 1.99, EUR 6.99
// first. Read from its own stamps, `choose_199` and `choose_399`, so no date is needed.
describe("AP Payment · the Choose your price test (EUR 1.99 vs EUR 3.99)", () => {
  // Its count restarted with the release of Marcus's 9 Dec 2026 changes (Fatih): its readers
  // finish from then on.
  const START = Date.parse(GATE_PICKER_COUNT_FROM_AT);
  const DAY2 = reportingDay(new Date(START + 3_600_000));
  const at2 = (minute: number) => new Date(START + (60 + minute) * 60_000);
  const paid2 = (amount: number): [number, number, string] => [
    Math.floor(at2(30).getTime() / 1000),
    amount,
    "initial",
  ];
  const finisher2 = (id: number, over: Partial<SubFact> = {}) =>
    sub({ id, day: DAY2, at: at2(id).toISOString(), ...over });
  const build2 = (
    subs: SubFact[],
    rows: PriceTestRow[] | null,
    choices: Map<number, PriceTestChoice> | null = new Map(),
    over: Partial<Parameters<typeof buildPriceTest>[1]> = {}
  ) =>
    buildPriceTest(PICKER_TEST, {
      subs,
      rows,
      choices,
      gateSeen: new Set(),
      blocked: null,
      from: DAY2,
      to: DAY2,
      ...over,
    });
  const picks2 = (entries: ReadonlyArray<[number, ChoosePriceOption]>) =>
    picks(entries, at2(30).getTime());

  it("files finishers by its own stamps only: the price test's and #11's halves stay out", () => {
    expect(pickerArmOf(row(1, "choose_199"))).toBe("choose_199");
    expect(pickerArmOf(row(1, "choose_399"))).toBe("choose_399");
    for (const arm of ["fixed", "choose", "control", "reveal", null]) {
      expect(pickerArmOf(row(1, arm))).toBeNull();
    }
    expect(priceArmOf(row(1, "choose_399"))).toBeNull();
    const block = build2(
      [finisher2(1), finisher2(2), finisher2(3), finisher2(4)],
      [row(1, "choose_199"), row(2, "choose_399"), row(3, "fixed"), row(4, "choose")]
    );
    expect(block.arms.map((x) => x.finishers)).toEqual([1, 1]);
  });

  it("names its halves and each half's picks in its page's order, Marcus's with EUR 3.99", () => {
    const block = build2([], []);
    expect(block.test).toBe("Choose your price test: €1.99 vs €3.99");
    // Running (registry #1015): its start and its decision date, never "Ended".
    expect(block.status).toBe("#1015 · Running since 9 Dec 2026 · decision 22 Dec 2026");
    expect(block.arms.map((x) => [x.name, x.sub, x.control])).toEqual([
      ["A · €1.99 version", "Control: today’s picker", true],
      ["B · €3.99 version", "€6.99 first, €3.99 if the money is tight", false],
    ]);
    expect(block.arms[0]!.options.map((o) => [o.name, o.sub])).toEqual([
      ["If money is tight · €1.99", ""],
      ["Fair price · €6.99", "recommended"],
      ["Support our research · €19.99", ""],
      ["Own amount · from €0.50", "avg. of what they typed"],
    ]);
    expect(block.arms[1]!.options.map((o) => [o.name, o.sub])).toEqual([
      ["Fair price · €6.99", "most fair"],
      ["If the money is tight · €3.99", ""],
      ["Support our research · €19.99", ""],
      ["Own amount · from €0.50", "avg. of what they typed"],
    ]);
    // Running, so no "Ended" note; a range after its restart needs no restart note either.
    const after = reportingDay(new Date(START + 86_400_000));
    expect(build2([], [], new Map(), { from: after, to: after }).note).toBeNull();
  });

  it("counts each half's sales under their picks and its EUR 0 as free claims", () => {
    const block = build2(
      [
        finisher2(1, { pays: [paid2(1.99)] }),
        finisher2(2, { pays: [paid2(6.99)] }),
        finisher2(3),
        finisher2(4, { pays: [paid2(3.99)] }),
        finisher2(5, { pays: [paid2(6.99)] }),
        finisher2(6, { pays: [paid2(12)] }),
        finisher2(7),
        finisher2(8),
      ],
      [1, 2, 3]
        .map((id) => row(id, "choose_199"))
        .concat([4, 5, 6, 7, 8].map((id) => row(id, "choose_399"))),
      picks2([
        [1, "tight"],
        [2, "fair"],
        [3, "free"],
        [4, "tight399"],
        [5, "fair"],
        [6, "custom"],
        [7, "free"],
      ])
    );
    const [a, b] = block.arms;
    expect([a!.finishers, a!.paid, a!.free, b!.finishers, b!.paid, b!.free]).toEqual([
      3, 2, 1, 5, 3, 1,
    ]);
    expect(Math.round(b!.revenue * 100)).toBe(2298);
    expect(a!.options.map((o) => [o.option, o.n])).toEqual([
      ["tight", 1],
      ["fair", 1],
      ["support", 0],
      ["custom", 0],
    ]);
    expect(b!.options.map((o) => [o.option, o.n])).toEqual([
      ["fair", 1],
      ["tight399", 1],
      ["support", 0],
      ["custom", 1],
    ]);
  });

  // Choose your price off, a reader of either half meets the EUR 1.99 page and pays with no pick:
  // never filed as an own amount, and its row shows only when there is one.
  it("files a sale with no pick under its own row, never the own amount", () => {
    const block = build2(
      [finisher2(1, { pays: [paid2(1.99)] }), finisher2(2, { pays: [paid2(4)] })],
      [row(1, "choose_399"), row(2, "choose_399")],
      picks2([[2, "custom"]])
    );
    const [a, b] = block.arms;
    expect(b!.options.map((o) => [o.option, o.n, Math.round(o.revenue * 100)])).toEqual([
      ["fair", 0, 0],
      ["tight399", 0, 0],
      ["support", 0, 0],
      ["custom", 1, 400],
      [null, 1, 199],
    ]);
    expect(b!.paid).toBe(2);
    expect(a!.options.map((o) => o.option)).not.toContain(null);
  });

  it("reads out the EUR 3.99 version against today's picker, both halves' free claims beside it", () => {
    const block = build2(
      [finisher2(1, { pays: [paid2(1.99)] }), finisher2(2, { pays: [paid2(3.99)] }), finisher2(3)],
      [row(1, "choose_199"), row(2, "choose_399"), row(3, "choose_399")],
      picks2([
        [1, "tight"],
        [2, "tight399"],
        [3, "free"],
      ])
    );
    expect(block.verdict).toBe(
      "The €3.99 version earns €2.00 per finisher against €1.99, with a lower pay rate (50.0% vs 100.0%) and 1 free claim against 0. Too early to call: the smaller half has 1 free finisher, so treat any gap as noise for now. Watch the free claims and the share choosing the lowest amounts: if they grow, the average price falls. To call it, each arm needs at least 5 paying readers per price option."
    );
  });

  it("says why it is blank in a range before its count restarted", () => {
    const before = reportingDay(new Date(START - 2 * 86_400_000));
    expect(build2([], [], new Map(), { from: before, to: before }).why).toMatch(
      /^Not counting in this range: it counts from \d{1,2} \w{3} 2026, \d{2}:\d{2}, the release of the €0 card and the new own-amount box\. Pick a range that reaches it\.$/
    );
  });

  // Fatih, 9 Dec 2026: restart at the release. Marcus's changes reached both halves' pages, so a
  // reader who finished before them met another test; stamps from the morning before exist, so
  // the cut is the moment, not the day.
  it("counts from its restart to the minute: a reader who finished before it is left out, and the note says so", () => {
    const before = new Date(START - 60_000);
    const after = new Date(START + 60_000);
    const later = Math.floor(after.getTime() / 1000) + 600;
    const block = buildPriceTest(PICKER_TEST, {
      subs: [
        sub({
          id: 1,
          day: reportingDay(before),
          at: before.toISOString(),
          pays: [[later, 6.99, "initial"]],
        }),
        sub({ id: 2, day: reportingDay(after), at: after.toISOString() }),
      ],
      rows: [row(1, "choose_199"), row(2, "choose_199")],
      choices: picks([[1, "fair"]], later * 1000),
      gateSeen: new Set(),
      blocked: null,
      from: reportingDay(before),
      to: reportingDay(after),
    });
    const [a] = block.arms;
    expect([a!.finishers, a!.paid, a!.revenue]).toEqual([1, 0, 0]);
    expect(block.note).toMatch(
      /^Counted from \d{1,2} \w{3} 2026, \d{2}:\d{2}, the release of the €0 card and the new own-amount box: readers who finished before it met the earlier pages and are left out\.$/
    );
    // A range that starts after it needs no note.
    expect(
      buildPriceTest(PICKER_TEST, {
        subs: [],
        rows: [],
        choices: new Map(),
        gateSeen: new Set(),
        blocked: null,
        from: reportingDay(new Date(START + 86_400_000)),
        to: reportingDay(new Date(START + 86_400_000)),
      }).note
    ).toBeNull();
  });

  it("shows the query behind each figure: its own stamps, picks in both halves, no end", () => {
    const keys = [
      "payment.pk-arm",
      "payment.pk-finishers",
      "payment.pk-reached",
      "payment.pk-paid",
      "payment.pk-rate",
      "payment.pk-avg",
      "payment.pk-revenue",
      "payment.pk-full",
    ];
    for (const k of keys) expect(FIELDS[k]?.query.lang, k).toBe("SQL");
    expect(new Set(keys.map((k) => FIELDS[k]!.query.text)).size).toBe(1);
    const q = FIELDS["payment.pk-revenue"]!.query.text;
    expect(q).not.toBe(FIELDS["payment.gp-revenue"]!.query.text);
    expect(q).toContain("j->>'gate_reveal_arm' in ('choose_199', 'choose_399')");
    expect(q).toContain("and not exists (select 1 from ap_team_user t where t.id = s.user_id)");
    expect(q).toContain("coalesce(j->>'journey', '') <> 'pay_to_start'");
    expect(q).toContain("p.metadata->>'priceOption' = 'free'");
    expect(q).not.toContain(GATE_PICKER_START_AT);
    // Its finishers from its restart, to the minute; the price test's query keeps no such cut.
    expect(q).toContain(`and s.created_date_time >= '${GATE_PICKER_COUNT_FROM_AT}'`);
    expect(FIELDS["payment.gp-revenue"]!.query.text).not.toContain(GATE_PICKER_COUNT_FROM_AT);
    // Both halves choose, so the picks are listed for each.
    expect(q).not.toContain("where arm = 'choose' and amount is not null");
  });
});
