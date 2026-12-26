import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page routes' own wiring: what each reads for the comparison and the visitor filter.
const mockVerifyAdminSession = vi.fn();
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...(args as [])),
}));
const mockCheckRateLimit = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
const mockSupabaseFetch = vi.fn();
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn().mockResolvedValue(0),
  POSTGREST_MAX_ROWS: 1000,
}));
const mockHogql = vi.fn();
vi.mock("@features/ux-review/server/review", () => ({
  hogqlTable: (...args: unknown[]) => mockHogql(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET as assessmentGet } from "@/app/api/admin/ap/assessment/route";
import { GET as focusGet } from "@/app/api/admin/ap/focus/route";
import { GET as paymentGet } from "@/app/api/admin/ap/payment/route";
import { GET as reportGet } from "@/app/api/admin/ap/report/route";
import { GET as surveyGet } from "@/app/api/admin/ap/survey/route";
import { clearFactsCache } from "@features/admin/server/ap/facts";
import { clearTeamCache } from "@features/admin/server/ap/team";
import type { PriceTestBlock } from "@features/admin/server/ap/gate-price-test";
import { GATE_PICKER_COUNT_FROM_AT, GATE_PICKER_START_AT } from "@shared/experiments/gatePriceArm";
import { reportingDay } from "@shared/time/reporting-day";

const json = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  headers: new Headers(),
  json: async () => body,
});

const finisher = (id: number, day: string) => ({
  id,
  day,
  at: `${day}T10:00:00Z`,
  // One person each, finishing for the first time.
  uid: 100 + id,
  userFirstAt: `${day}T10:00:00Z`,
  src: "google",
  med: "cpc",
  openedAt: `${day}T10:05:00Z`,
});
const facts = (subs: unknown[]) => ({
  visits: [],
  starts: [],
  subs,
  money: [],
  checkouts: [],
  intro: [],
  invites: [],
  quotes: [],
});
const extras = (skippers: number[]) => ({
  wizard: [],
  chapters: [],
  feedback: [],
  emails: [],
  wizard_skips: skippers.length ? [{ slide: 0, n: skippers.length, sids: skippers }] : [],
  wizard_skips_from: "2026-09-20",
});

// This week: 4 finishers, 1 pressed Skip Intro. The week before: 4, 2 pressed it.
const THIS = { from: "2026-10-06", subs: [1, 2, 3, 4], skippers: [1] };
const PREV = { from: "2026-09-29", subs: [11, 12, 13, 14], skippers: [11, 12] };
let extrasFails = false;

beforeEach(() => {
  vi.clearAllMocks();
  clearFactsCache();
  extrasFails = false;
  mockVerifyAdminSession.mockResolvedValue({ email: "mb@loveiq.org", role: "admin" });
  mockCheckRateLimit.mockResolvedValue({ allowed: true });
  mockHogql.mockResolvedValue({ ok: false, error: "not in this test" });
  mockFetchAllRows.mockImplementation(async () => undefined);
  mockSupabaseFetch.mockImplementation(async (path: string, init?: { body?: string }) => {
    const { p_from } = JSON.parse(init?.body ?? "{}") as { p_from?: string };
    const range = p_from === THIS.from ? THIS : p_from === PREV.from ? PREV : null;
    if (path === "/rest/v1/rpc/ap_facts")
      return json(facts(range ? range.subs.map((id) => finisher(id, range.from)) : []));
    if (path === "/rest/v1/rpc/ap_report_extras") {
      if (range === PREV && extrasFails) return json({ message: "boom" }, 500);
      return json(extras(range ? range.skippers : []));
    }
    return json(null, 404);
  });
});

const skipped = async () => {
  const res = await reportGet(
    new Request(
      `http://localhost/api/admin/ap/report?period=custom&from=${THIS.from}&to=2026-10-12`
    )
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    wizard: { tiles: Array<{ key: string; value: number | null; prev: number | null }> };
  };
  return body.wizard.tiles.find((t) => t.key === "skipped")!;
};

describe("GET /api/admin/ap/report", () => {
  it("compares Skipped intro with the earlier period's own presses", async () => {
    expect(await skipped()).toMatchObject({ value: 1 / 4, prev: 2 / 4 });
    const extrasCalls = mockSupabaseFetch.mock.calls
      .filter(([path]) => path === "/rest/v1/rpc/ap_report_extras")
      .map(([, init]) => JSON.parse((init as { body: string }).body).p_from)
      .sort();
    expect(extrasCalls).toEqual([PREV.from, THIS.from]);
  });

  it("shows the tile uncompared when the earlier period's presses can't be read", async () => {
    extrasFails = true;
    expect(await skipped()).toMatchObject({ value: 1 / 4, prev: null });
  });

  // "How do you know?": the study behind a claim of the report, opened, and its paper followed.
  it("counts the studies opened in the range, without the team's own, or says they went unread", async () => {
    const evidence = async () => {
      const res = await reportGet(
        new Request(
          `http://localhost/api/admin/ap/report?period=custom&from=${THIS.from}&to=2026-10-12`
        )
      );
      expect(res.status).toBe(200);
      return ((await res.json()) as { evidence: unknown }).evidence;
    };
    const answer = mockSupabaseFetch.getMockImplementation()!;
    mockSupabaseFetch.mockImplementation(async (path: string, init) =>
      path.startsWith("/rest/v1/ap_team_user") ? json([{ id: 7 }]) : answer(path, init)
    );
    const event = (type: string, sid: number, user_id: number) => ({
      event_type: `report_evidence_${type}`,
      survey_submission_id: sid,
      survey_submission: { user_id },
    });
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/analytics_event?")
        ? [
            event("opened", 1, 101),
            event("opened", 1, 101),
            event("opened", 2, 102),
            event("paper_opened", 2, 102),
            event("opened", 3, 7),
            event("paper_opened", 3, 7),
          ]
        : undefined
    );
    clearTeamCache();
    expect(await evidence()).toEqual({
      opened: { times: 3, readers: 2 },
      papers: { times: 1, readers: 1 },
    });
    const asked = new URL(
      mockFetchAllRows.mock.calls
        .map(([path]) => path as string)
        .find((path) => path.startsWith("/rest/v1/analytics_event?"))!,
      "https://db"
    ).searchParams;
    expect(asked.get("event_type")).toBe(
      "in.(report_evidence_opened,report_evidence_paper_opened)"
    );
    // The range's Berlin days, 6 to 12 October.
    expect(asked.getAll("event_time")).toEqual([
      "gte.2026-10-05T22:00:00.000Z",
      "lt.2026-10-12T22:00:00.000Z",
    ]);

    mockFetchAllRows.mockImplementation(async () => null);
    expect(await evidence()).toBeNull();
    clearTeamCache();
  });
});

describe("GET /api/admin/ap/report: the guided tour", () => {
  // A week from the day the tour is recorded, read the day after it ends.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-06T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  /** The page's tour, with ap_report_tour answering `tour` for a period (undefined: it fails). */
  const tourPage = async (from: string, to: string, tour: (from: string) => unknown) => {
    mockSupabaseFetch.mockImplementation(async (path: string, init?: { body?: string }) => {
      const { p_from } = JSON.parse(init?.body ?? "{}") as { p_from?: string };
      if (path === "/rest/v1/rpc/ap_facts") return json(facts([]));
      if (path === "/rest/v1/rpc/ap_report_extras") return json(extras([]));
      if (path === "/rest/v1/rpc/ap_report_tour") {
        const body = tour(p_from ?? "");
        return body === undefined ? json({ message: "boom" }, 500) : json(body);
      }
      return json(null, 404);
    });
    const res = await reportGet(
      new Request(`http://localhost/api/admin/ap/report?period=custom&from=${from}&to=${to}`)
    );
    expect(res.status).toBe(200);
    return (
      (await res.json()) as {
        tour: {
          audiences: Array<{
            tiles: Array<{ key: string; value: number | null; prev: number | null }>;
          }>;
        };
      }
    ).tour.audiences[0]!.tiles;
  };
  const tourReads = () =>
    mockSupabaseFetch.mock.calls
      .filter(([path]) => path === "/rest/v1/rpc/ap_report_tour")
      .map(([, init]) => JSON.parse((init as { body: string }).body).p_from)
      .sort();
  const week = (day: string, completed: number) => ({
    days: [
      { day, audience: "free", readers: 1, runs: 1, completed, skipped: 0, left: 0, unended: 0 },
    ],
    stops: [],
    placed: [],
  });

  it("reads it for the range and the period before, once each is recorded all through", async () => {
    const tiles = await tourPage("2026-10-30", "2026-11-05", (from) =>
      week(from, from === "2026-10-30" ? 1 : 0)
    );
    expect(tourReads()).toEqual(["2026-10-23", "2026-10-30"]);
    expect(tiles.find((t) => t.key === "tour-completed")).toMatchObject({ value: 1, prev: 0 });

    // A range before 23 Oct has no tour to read.
    mockSupabaseFetch.mockClear();
    await tourPage("2026-10-09", "2026-10-15", (from) => week(from, 1));
    expect(tourReads()).toEqual([]);
  });

  it("keeps the page when the tour cannot be read, and says so in its tiles", async () => {
    const tiles = await tourPage("2026-10-30", "2026-11-05", () => undefined);
    expect(tiles[0]).toMatchObject({
      blocked: "The guided tour could not be read just now. Try again in a minute.",
    });
  });
});

describe("the New & returning filter on every page route", () => {
  // A finished on their first visit and paid 6.99; B had visited the day before and paid 4.99;
  // C's visit PostHog never saw: in neither group.
  const A = "0192f0aa-a111-7000-8000-00000000000a";
  const B = "0192f0aa-b222-7000-8000-00000000000b";
  const C = "0192f0aa-c333-7000-8000-00000000000c";
  const day = "2026-10-07";
  const paidSub = (id: number, ph: string, revenue: number) => ({
    ...finisher(id, day),
    ph,
    paidAt: `${day}T11:00:00Z`,
    sales: 1,
    revenue,
    plan: "full_report",
    full: true,
  });
  const pay = (sid: number, ph: string, amount: number) => ({
    day,
    sid,
    amount,
    plan: "full_report",
    src: "google",
    med: "cpc",
    ph,
  });
  const visit = Date.parse(`${day}T09:55:00Z`);

  beforeEach(() => {
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (path === "/rest/v1/rpc/ap_facts")
        return json({
          ...facts([paidSub(1, A, 6.99), paidSub(2, B, 4.99), { ...finisher(3, day), ph: C }]),
          money: [pay(1, A, 6.99), pay(2, B, 4.99)],
        });
      if (path === "/rest/v1/rpc/ap_report_extras") return json(extras([]));
      return json(null, 404);
    });
    // PostHog: each visit's start and its person's first event; anything else reads empty.
    mockHogql.mockImplementation(async (q: string) =>
      q.includes("AS started_ms")
        ? {
            ok: true,
            cut: null,
            rows: [
              [A, visit, visit],
              [B, visit, visit - 86_400_000],
            ],
          }
        : { ok: true, cut: null, rows: [] }
    );
  });

  const read = async (
    get: (r: Request) => Promise<Response>,
    page: string,
    visitor: string
  ): Promise<{ tiles: Array<{ key: string; value: number | null }> } & Record<string, unknown>> => {
    clearFactsCache();
    const res = await get(
      new Request(
        `http://localhost/api/admin/ap/${page}?period=custom&from=2026-10-06&to=2026-10-12&visitor=${visitor}`
      )
    );
    expect(res.status).toBe(200);
    return res.json();
  };
  const tile = (p: { tiles: Array<{ key: string; value: number | null }> }, key: string) =>
    p.tiles.find((t) => t.key === key)?.value;

  it("dashboard: new users and revenue by the payer's group", async () => {
    const all = await read(focusGet, "focus", "all");
    const fresh = await read(focusGet, "focus", "new");
    const back = await read(focusGet, "focus", "returning");
    expect([tile(all, "new-users"), tile(fresh, "new-users"), tile(back, "new-users")]).toEqual([
      3, 1, 1,
    ]);
    expect([tile(all, "revenue"), tile(fresh, "revenue"), tile(back, "revenue")]).toEqual([
      11.98, 6.99, 4.99,
    ]);
  });

  it("payment: paid sales by the payer's group", async () => {
    const sales = async (visitor: string) =>
      tile(await read(paymentGet, "payment", visitor), "sales");
    expect([await sales("all"), await sales("new"), await sales("returning")]).toEqual([2, 1, 1]);
  });

  it("assessment: revenue by the payer's group, and prices said not to split", async () => {
    const fresh = await read(assessmentGet, "assessment", "new");
    expect(tile(fresh, "revenue")).toBe(6.99);
    expect(tile(await read(assessmentGet, "assessment", "returning"), "revenue")).toBe(4.99);
    expect(fresh.pricesBlocked).toMatch(/new and returning can't split them/);
    expect((await read(assessmentGet, "assessment", "all")).pricesBlocked).toBeNull();
  });

  it("survey and report: the same people", async () => {
    expect(tile(await read(surveyGet, "survey", "returning"), "subs")).toBe(1);
    expect(tile(await read(reportGet, "report", "new"), "opened")).toBe(1);
    expect(tile(await read(reportGet, "report", "all"), "opened")).toBe(3);
  });
});

// Marcus's Payment board (24 Nov 2026): the payment types split the pre-unlock by the price
// test's halves, read from the test's own start, and nothing reads the removed sections' data.
describe("GET /api/admin/ap/payment: the payment types' reads", () => {
  const reads = (prefix: string) =>
    mockFetchAllRows.mock.calls.map(([p]) => p as string).filter((p) => p.startsWith(prefix));

  it("reads the halves since the test began, whatever the range's start, and no exit-page events", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (path === "/rest/v1/rpc/ap_facts") return json(facts([]));
      return json(null, 404);
    });
    mockFetchAllRows.mockImplementation(async () => []);
    const res = await paymentGet(
      new Request(
        "http://localhost/api/admin/ap/payment?period=custom&from=2026-11-27&to=2026-11-27"
      )
    );
    expect(res.status).toBe(200);
    const halves = reads("/rest/v1/survey_submission?status=eq.completed");
    expect(halves).toHaveLength(1);
    // 26 Nov 2026 at Berlin midnight (the test's start), not the range's 27 Nov: a sale in the
    // range can come from a survey finished before it. Bounded by the range's end.
    expect(halves[0]).toContain(
      `created_date_time=gte.${encodeURIComponent("2026-11-25T23:00:00.000Z")}`
    );
    expect(halves[0]).toContain(
      `created_date_time=lt.${encodeURIComponent("2026-11-27T23:00:00.000Z")}`
    );
    expect(reads("/rest/v1/analytics_event?")).toEqual([]);
    const body = (await res.json()) as Record<string, unknown> & {
      types: { rows: Array<{ key: string }> };
    };
    expect(body.types.rows.map((r) => r.key)).toEqual([
      "pre-fixed",
      "pre-choose",
      "full",
      "upgrade",
    ]);
    for (const gone of ["pricing", "elasticity", "exits"]) expect(body).not.toHaveProperty(gone);
  });

  it("reads who saw the €1.99 page from its switch-on day, and not for a range before it", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (path === "/rest/v1/rpc/ap_facts") return json(facts([]));
      return json(null, 404);
    });
    mockFetchAllRows.mockImplementation(async () => []);
    const seenFor = async (day: string) => {
      mockFetchAllRows.mockClear();
      await paymentGet(
        new Request(`http://localhost/api/admin/ap/payment?period=custom&from=${day}&to=${day}`)
      );
      return reads("/rest/v1/personal_report?initial_gate_seen_at=");
    };
    expect(await seenFor("2026-10-27")).toHaveLength(1);
    expect(await seenFor("2026-10-26")).toEqual([]);
  });
});

// #11, Mark's new €1.99 page as a 50/50: its halves are read from the switch-on.
describe("GET /api/admin/ap/payment: the pre-unlock price test", () => {
  const DAY = "2026-11-26";
  const at = (hour: number) => `2026-11-26T${String(hour).padStart(2, "0")}:00:00Z`;
  const paid = (hour: number, amount: number) => [
    [Math.floor(Date.parse(at(hour)) / 1000), amount, "initial"],
  ];
  const reads = (table: string) =>
    mockFetchAllRows.mock.calls
      .map(([p]) => p as string)
      .filter((p) => p.startsWith(`/rest/v1/${table}?`));
  const stamp = (arm: string | null) => JSON.stringify(arm ? { gate_reveal_arm: arm } : {});

  const priceTest = async (from: string, to: string) => {
    mockSupabaseFetch.mockImplementation(async (path: string, init?: { body?: string }) => {
      const { p_from } = JSON.parse(init?.body ?? "{}") as { p_from?: string };
      if (path === "/rest/v1/rpc/ap_facts")
        return json(
          facts(
            p_from === from
              ? [
                  { ...finisher(1, DAY), at: at(9), pays: paid(10, 1.99) },
                  { ...finisher(2, DAY), at: at(9) },
                  { ...finisher(3, DAY), at: at(9), pays: paid(10, 6.99) },
                  { ...finisher(4, DAY), at: at(9), pays: paid(11, 4.5) },
                  // EUR 0 chosen: no sale, a free claim.
                  { ...finisher(5, DAY), at: at(9) },
                  // #11's own stamp, and none at all: neither is in the price test.
                  { ...finisher(6, DAY), at: at(9), pays: paid(10, 1.99) },
                  { ...finisher(7, DAY), at: at(9) },
                ]
              : []
          )
        );
      return json(null, 404);
    });
    mockFetchAllRows.mockImplementation(async (path: string) => {
      if (path.startsWith("/rest/v1/survey_submission?status=eq.completed"))
        return [
          { id: 1, utm_tracker: stamp("fixed") },
          { id: 2, utm_tracker: stamp("fixed") },
          { id: 3, utm_tracker: stamp("choose") },
          { id: 4, utm_tracker: stamp("choose") },
          { id: 5, utm_tracker: stamp("choose") },
          { id: 6, utm_tracker: stamp("control") },
          { id: 7, utm_tracker: stamp(null) },
        ];
      if (path.startsWith("/rest/v1/personal_report?initial_gate_seen_at="))
        return [1, 3, 4, 5].map((id) => ({ survey_submission_id: id }));
      if (path.startsWith("/rest/v1/payment?"))
        return [
          { option: "fair", personal_report: { survey_submission_id: 3 } },
          { option: "custom", personal_report: { survey_submission_id: 4 } },
          { option: "free", personal_report: { survey_submission_id: 5 } },
        ];
      return [];
    });
    const res = await paymentGet(
      new Request(`http://localhost/api/admin/ap/payment?period=custom&from=${from}&to=${to}`)
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as { priceTest: PriceTestBlock }).priceTest;
  };

  it("files each finisher by the test's own stamp, its picks under the choosing half, and EUR 0 as a free claim", async () => {
    const block = await priceTest(DAY, DAY);
    expect(reads("survey_submission")).toHaveLength(1);
    expect(reads("payment")[0]).toContain("metadata->>priceOption=not.is.null");
    expect(block.why).toBeNull();
    // Money in cents: 6.99 + 4.5 is not 11.49 in floating point.
    expect(
      block.arms.map((a) => [
        a.arm,
        a.finishers,
        a.reached,
        a.paid,
        Math.round(a.revenue * 100),
        a.free,
        a.full,
      ])
    ).toEqual([
      ["fixed", 2, 1, 1, 199, 0, 0],
      ["choose", 3, 3, 2, 1149, 1, 0],
    ]);
    expect(block.arms[0]!.options).toEqual([]);
    expect(block.arms[1]!.options.map((o) => [o.option, o.n, Math.round(o.revenue * 100)])).toEqual(
      [
        ["tight", 0, 0],
        ["fair", 1, 699],
        ["support", 0, 0],
        ["custom", 1, 450],
      ]
    );
    expect(block.verdict).toMatch(
      /^Called on 7 Dec 2026 on judgement \(Marcus and Fatih\): Choose your price for every reader, and the €1\.99 page retired\. In this range, Choose your price earned €3\.83 per finisher against €[\d.]+, with a higher pay rate \(66\.7% vs 50\.0%\) and 1 free claim\. /
    );
  });

  it("doesn't read the halves for a range before the test, and says why", async () => {
    const block = await priceTest("2026-11-10", "2026-11-20");
    expect(reads("survey_submission")).toEqual([]);
    expect(reads("payment")).toEqual([]);
    expect(block.arms).toEqual([]);
    expect(block.why).toMatch(/^Not in this range: the test ran from 26 Nov 2026 until /);
  });

  // Marcus, 7 Dec 2026: the picker test reads the same halves and picks, by its own stamps; its
  // readers here finish after its readout's restart (Marcus's 9 Dec 2026 changes). The range runs
  // from the price test's last day, so both tests read it.
  it("reads the picker test from the same reads, by its own stamps", async () => {
    const START = Date.parse(GATE_PICKER_COUNT_FROM_AT);
    const day = reportingDay(new Date(START));
    const first = reportingDay(new Date(Date.parse(GATE_PICKER_START_AT)));
    const atMin = (minute: number) => new Date(START + minute * 60_000).toISOString();
    const pays = (amount: number) => [[Math.floor((START + 600_000) / 1000), amount, "initial"]];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(START + 2 * 86_400_000));
    try {
      mockSupabaseFetch.mockImplementation(async (path: string, init?: { body?: string }) => {
        const { p_from } = JSON.parse(init?.body ?? "{}") as { p_from?: string };
        if (path === "/rest/v1/rpc/ap_facts")
          return json(
            facts(
              p_from === first
                ? [
                    { ...finisher(1, day), at: atMin(5), pays: pays(1.99) },
                    { ...finisher(2, day), at: atMin(5), pays: pays(3.99) },
                    { ...finisher(3, day), at: atMin(5) },
                  ]
                : []
            )
          );
        return json(null, 404);
      });
      mockFetchAllRows.mockImplementation(async (path: string) => {
        if (path.startsWith("/rest/v1/survey_submission?status=eq.completed"))
          return [
            { id: 1, utm_tracker: stamp("choose_199") },
            { id: 2, utm_tracker: stamp("choose_399") },
            { id: 3, utm_tracker: stamp("choose_399") },
          ];
        if (path.startsWith("/rest/v1/payment?"))
          return [
            { option: "tight", at: atMin(10), personal_report: { survey_submission_id: 1 } },
            { option: "tight399", at: atMin(10), personal_report: { survey_submission_id: 2 } },
            { option: "free", at: atMin(10), personal_report: { survey_submission_id: 3 } },
          ];
        return [];
      });
      const res = await paymentGet(
        new Request(`http://localhost/api/admin/ap/payment?period=custom&from=${first}&to=${day}`)
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { priceTest: PriceTestBlock; pickerTest: PriceTestBlock };
      expect(body.pickerTest.note).toMatch(/^Counted from \d{1,2} \w{3} 2026, \d{2}:\d{2}, /);
      expect(reads("survey_submission")).toHaveLength(1);
      expect(reads("payment")).toHaveLength(1);
      expect(body.pickerTest.arms.map((a) => [a.arm, a.finishers, a.paid, a.free])).toEqual([
        ["choose_199", 1, 1, 0],
        ["choose_399", 2, 1, 1],
      ]);
      expect(body.priceTest.arms.map((a) => a.finishers)).toEqual([0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });
});

// The short guide for every run (survey_guide_all, Mark 8 Dec 2026): the Survey page reads the
// switch's row beside the guide's own records and says since when every run sees the guide.
describe("GET /api/admin/ap/survey: the short guide for every run", () => {
  const DAY = "2026-12-07";
  const FLAG = "/rest/v1/system_flags?key=eq.survey_guide_all&select=enabled,updated_at&limit=1";
  const guideOf = async (flag: unknown[] | "fails") => {
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (path === "/rest/v1/rpc/ap_facts") return json(facts([]));
      if (path === "/rest/v1/rpc/ap_guide_facts")
        return json([{ day: DAY, step: "guide_card_1", n: 5, ms: [], wentOn: 4, left: 1 }]);
      if (path === FLAG) return flag === "fails" ? json({ message: "boom" }, 500) : json(flag);
      return json(null, 404);
    });
    const res = await surveyGet(
      new Request(`http://localhost/api/admin/ap/survey?period=custom&from=${DAY}&to=${DAY}`)
    );
    expect(res.status).toBe(200);
    return (
      (await res.json()) as {
        guide: { allSince: string | null; tiles: Array<{ foot: string }> } | null;
      }
    ).guide;
  };

  it("says since when, from the switch's last change, while it is on", async () => {
    const guide = await guideOf([{ enabled: true, updated_at: "2026-12-07T08:15:00+00:00" }]);
    expect(guide?.allSince).toBe("7 Dec 2026");
  });

  it("reads the intro wizard's days just before the switch-on, once the range reaches it", async () => {
    const guide = await guideOf([{ enabled: true, updated_at: "2026-12-07T08:15:00+00:00" }]);
    // The range is the switch-on's day, so the intro wizard's figures are the day before's; the
    // change beside the value is against the guide's own day before, and says so.
    expect(guide?.tiles[0]?.foot).toMatch(
      /^vs the period before · Intro wizard, the day before 7 Dec 2026: /
    );
    const bodies = mockSupabaseFetch.mock.calls
      .filter(([path]) => path === "/rest/v1/rpc/ap_facts")
      .map(([, init]) => JSON.parse(String((init as RequestInit | undefined)?.body ?? "{}")));
    expect(bodies).toContainEqual({ p_from: "2026-12-06", p_to: "2026-12-06" });
  });

  it("gives no intro figure when the guide's records for those days can't be read", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/rest/v1/rpc/ap_facts") return json(facts([]));
      if (path === "/rest/v1/rpc/ap_guide_facts") {
        const { p_from } = JSON.parse(String(init?.body ?? "{}")) as { p_from?: string };
        return p_from === DAY
          ? json([{ day: DAY, step: "guide_card_1", n: 5, ms: [], wentOn: 4, left: 1 }])
          : json({ message: "boom" }, 500);
      }
      if (path === FLAG) return json([{ enabled: true, updated_at: "2026-12-07T08:15:00+00:00" }]);
      return json(null, 404);
    });
    const res = await surveyGet(
      new Request(`http://localhost/api/admin/ap/survey?period=custom&from=${DAY}&to=${DAY}`)
    );
    const { guide } = (await res.json()) as { guide: { tiles: Array<{ foot: string }> } | null };
    // Without them the guide's visitors would count as the intro's: the line names the day, no figure.
    expect(guide?.tiles[0]?.foot).toBe("Intro wizard, the day before 7 Dec 2026: —");
  });

  it("says nothing while it is off, has no row or can't be read", async () => {
    for (const flag of [
      [{ enabled: false, updated_at: "2026-12-07T08:15:00+00:00" }],
      [],
      "fails" as const,
    ]) {
      const guide = await guideOf(flag);
      expect(guide).not.toBeNull();
      expect(guide?.allSince).toBeNull();
      expect(guide?.tiles[0]?.foot).toMatch(/^vs the period before · Intro wizard, same dates: /);
    }
  });
});

// The micro-rewards test (survey_2_micro_rewards, Mark 17 Dec 2026): the Survey page reads its
// finished surveys from the switch-on and shows its section beside the last questions test's.
describe("GET /api/admin/ap/survey: the micro-rewards test", () => {
  const SINCE = "2026-12-22T09:00:00.000Z";
  const FLAG =
    "/rest/v1/system_flags?key=eq.survey_2_micro_rewards&select=enabled,updated_at&limit=1";
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("reads its finished surveys from the switch-on and shows its section", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (path === "/rest/v1/rpc/ap_facts") return json(facts([]));
      if (path === "/rest/v1/rpc/ap_survey_steps")
        return json({ steps: [], exits: [], orders: [] });
      if (path === "/rest/v1/rpc/get_survey_dropoff_runs") return json([]);
      if (path === FLAG) return json([{ enabled: true, updated_at: SINCE }]);
      return json(null, 404);
    });
    mockFetchAllRows.mockImplementation(async () => []);
    const res = await surveyGet(
      new Request(
        "http://localhost/api/admin/ap/survey?period=custom&from=2026-12-22&to=2026-12-23"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      microRewardsReadout: { status: string; pre: unknown } | null;
    };
    expect(body.microRewardsReadout?.status).toBe("Running since 22 Dec 2026, 10:00");
    expect(body.microRewardsReadout?.pre).not.toBeNull();
    expect(mockFetchAllRows.mock.calls.map(([path]) => String(path))).toContainEqual(
      expect.stringContaining(`&created_date_time=gte.${encodeURIComponent(SINCE)}`)
    );
  });
});
