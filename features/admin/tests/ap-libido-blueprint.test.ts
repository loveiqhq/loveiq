import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchAllRows = vi.fn();
const mockCountRows = vi.fn();
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  countRows: (...args: unknown[]) => mockCountRows(...args),
  POSTGREST_MAX_ROWS: 1000,
}));

import type { CookieDay } from "@features/admin/server/ap/cookie-consent";
import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildLibidoBlueprintPage,
  fetchLibidoBlueprint,
  MISSING,
  type LibidoCheckout,
  type LibidoReads,
  type LibidoStep,
  type LibidoSurvey,
} from "@features/admin/server/ap/libido-blueprint";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { LIBIDO_STEPS } from "@features/libido-blueprint/logic/steps";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";

beforeEach(() => {
  vi.clearAllMocks();
  mockCountRows.mockResolvedValue(0);
  delete process.env.ADMIN_TEST_EMAIL_REGEX;
  __resetStaffEmailRegexForTests();
});

// ── The reads ────────────────────────────────────────────────────────────────

const READER = {
  email: "reader@example.com",
  newsletter_optin: false,
  state_of_desire_opt_in_at: null,
};
const STAFF = { ...READER, email: "staff@loveiq.org", newsletter_optin: true };
const response = (over: Record<string, unknown> = {}) => ({
  created_at: "2026-12-02T10:00:00+00:00",
  unlocked_at: null,
  previous_response_id: null,
  utm_source: null,
  utm_campaign: null,
  libido_blueprint_contact: READER,
  libido_blueprint_payment: [],
  libido_blueprint_request: [],
  ...over,
});
const payment = (over: Record<string, unknown> = {}) => ({
  response_id: "r-1",
  created_at: "2026-12-02T10:05:00+00:00",
  paid_at: "2026-12-02T10:06:00+00:00",
  status: "paid",
  price_option: "fair",
  amount_paid_cents: 699,
  libido_blueprint_response: { libido_blueprint_contact: READER, libido_blueprint_payment: [] },
  ...over,
});
/** fetchAllRows answering each table's read. */
const reads = (
  responses: unknown[] | null,
  payments: unknown[] | null,
  steps: unknown[] | null = []
) =>
  mockFetchAllRows.mockImplementation(async (path: string) =>
    path.startsWith("/rest/v1/libido_blueprint_response?")
      ? responses
      : path.startsWith("/rest/v1/libido_blueprint_step?")
        ? steps
        : payments
  );

describe("fetchLibidoBlueprint", () => {
  it("reads the range's surveys and its checkouts by Berlin days, and nothing that names a person", async () => {
    reads([], []);
    await fetchLibidoBlueprint("2026-12-01", "2026-12-07");
    const [surveys, checkouts, steps] = mockFetchAllRows.mock.calls.map(([p]) => p as string);
    // 1 to 7 Dec, Berlin days: from 23:00 UTC the evening before.
    const since = "2026-11-30T23%3A00%3A00.000Z";
    const until = "2026-12-07T23%3A00%3A00.000Z";
    expect(surveys).toBe(
      "/rest/v1/libido_blueprint_response?select=created_at,unlocked_at,previous_response_id," +
        "utm_source,utm_campaign," +
        "libido_blueprint_contact(email,newsletter_optin,state_of_desire_opt_in_at)," +
        "libido_blueprint_payment(is_test,status,amount_paid_cents)," +
        "libido_blueprint_request(kind,cancelled_at,answer)" +
        `&created_at=gte.${since}&created_at=lt.${until}&order=created_at.asc,id.asc`
    );
    // A checkout started in the days, or paid in them.
    expect(checkouts).toBe(
      "/rest/v1/libido_blueprint_payment?select=response_id,created_at,paid_at,status,price_option," +
        "amount_paid_cents,libido_blueprint_response(libido_blueprint_contact(email),libido_blueprint_payment(is_test))" +
        `&or=(and(created_at.gte.${since},created_at.lt.${until}),and(paid_at.gte.${since},paid_at.lt.${until}))` +
        "&order=created_at.asc,id.asc"
    );
    // The steps, which carry a day of their own.
    expect(steps).toBe(
      "/rest/v1/libido_blueprint_step?select=day,event_type,utm_source,utm_campaign" +
        "&event_type=in.(libido_view,libido_start)" +
        "&day=gte.2026-12-01&day=lte.2026-12-07&order=day.asc,visitor_id.asc,event_type.asc"
    );
    // Counts only: no name, answer, result or report link is ever read.
    for (const p of [surveys, checkouts, steps]) {
      expect(p).not.toMatch(/name|answers|result|token|country/);
    }
    // The probe for missing tables runs only after a failed read.
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("tells a visit from a start, each with the source and campaign its link named", async () => {
    const day = "2026-12-02";
    reads(
      [],
      [],
      [
        { day, event_type: "libido_view", utm_source: null, utm_campaign: null },
        { day, event_type: "libido_start", utm_source: "google", utm_campaign: "c1" },
      ]
    );
    expect((await fetchLibidoBlueprint("2026-12-01", "2026-12-07"))?.steps).toEqual([
      { day, started: false, source: null, campaign: null },
      { day, started: true, source: "google", campaign: "c1" },
    ]);
  });

  it("counts every later step in the range alone, not in the period before", async () => {
    reads([], []);
    mockCountRows.mockImplementation(async (path: string) =>
      path.includes("eq.libido_paywall&") ? 3 : 0
    );
    const r = await fetchLibidoBlueprint("2026-12-01", "2026-12-14", "2026-12-08");
    // The visits and starts are read as rows, for their sources; the rest only as numbers.
    expect(mockCountRows.mock.calls.map(([p]) => p)).toEqual(
      LIBIDO_STEPS.slice(2).map(
        (step) =>
          `/rest/v1/libido_blueprint_step?select=day&event_type=eq.${step}&day=gte.2026-12-08&day=lte.2026-12-14`
      )
    );
    expect(r?.reached.libido_paywall).toBe(3);
    expect(Object.keys(r!.reached)).toEqual(LIBIDO_STEPS.slice(2));
    // One that can't be read is an error, never "nobody got there".
    mockCountRows.mockResolvedValue(null);
    mockSupabaseFetch.mockResolvedValue({ ok: true, status: 200 });
    await expect(fetchLibidoBlueprint("2026-12-01", "2026-12-14")).rejects.toThrow(
      /could not be read/
    );
  });

  it("keeps what each finished survey came from, whether it went to checkout, and what it paid", async () => {
    const paid = (status: string, amount_paid_cents: number | null) => ({
      is_test: false,
      status,
      amount_paid_cents,
    });
    reads(
      [
        response({
          utm_source: "google",
          utm_campaign: "c1",
          libido_blueprint_payment: [paid("expired", null), paid("paid", 699), paid("paid", 399)],
        }),
        response({ libido_blueprint_payment: [paid("refunded", 699)] }),
        response(),
      ],
      []
    );
    const r = await fetchLibidoBlueprint("2026-12-01", "2026-12-07");
    expect(r?.surveys.map((s) => [s.source, s.campaign, s.wentToCheckout, s.paidCents])).toEqual([
      ["google", "c1", true, 1098],
      [null, null, true, 0],
      [null, null, false, 0],
    ]);
  });

  it("leaves the team's runs out whole: a details email of ours, or a test payment", async () => {
    const test = [{ is_test: true }];
    reads(
      [
        response(),
        response({ libido_blueprint_contact: STAFF }),
        response({ libido_blueprint_payment: test }),
      ],
      [
        payment(),
        payment({
          libido_blueprint_response: {
            libido_blueprint_contact: STAFF,
            libido_blueprint_payment: [],
          },
        }),
        // Its own row is the test, or another checkout of the same run was.
        payment({
          libido_blueprint_response: {
            libido_blueprint_contact: READER,
            libido_blueprint_payment: test,
          },
        }),
      ]
    );
    const r = await fetchLibidoBlueprint("2026-12-01", "2026-12-07");
    expect(r?.surveys).toHaveLength(1);
    expect(r?.checkouts).toHaveLength(1);
  });

  it("dates each row by its Berlin day, the State of Desire tick and the requests still on", async () => {
    reads(
      [
        response({
          // 00:30 on 2 Dec in Berlin.
          created_at: "2026-12-01T23:30:00+00:00",
          unlocked_at: "2026-12-02T08:00:00+00:00",
          previous_response_id: "r-0",
          libido_blueprint_contact: {
            ...READER,
            newsletter_optin: true,
            state_of_desire_opt_in_at: "2026-12-01T23:30:00+00:00",
          },
          libido_blueprint_request: [
            { kind: "novelty_guide", cancelled_at: null, answer: null },
            { kind: "therapist", cancelled_at: "2026-12-03T09:00:00+00:00", answer: null },
            { kind: "retake_reminder", cancelled_at: null, answer: null },
            { kind: "held_back", cancelled_at: null, answer: "privacy" },
          ],
        }),
        // A run whose details weren't stored is nobody's but a reader's.
        response({ libido_blueprint_contact: null }),
      ],
      [
        payment({
          response_id: "r-9",
          created_at: "2026-12-07T22:50:00+00:00",
          paid_at: "2026-12-07T23:10:00+00:00",
          amount_paid_cents: null,
        }),
      ]
    );
    const r = await fetchLibidoBlueprint("2026-12-01", "2026-12-07");
    expect(r?.surveys[0]).toEqual<LibidoSurvey>({
      day: "2026-12-02",
      unlockedAt: "2026-12-02T08:00:00+00:00",
      retake: true,
      newsletter: true,
      stateOfDesire: true,
      requests: ["novelty_guide", "retake_reminder"],
      heldBack: "privacy",
      source: null,
      campaign: null,
      wentToCheckout: false,
      paidCents: 0,
    });
    expect(r?.surveys[1]).toMatchObject({
      newsletter: false,
      stateOfDesire: false,
      retake: false,
      requests: [],
      heldBack: null,
    });
    expect(r?.checkouts).toEqual<LibidoCheckout[]>([
      {
        report: "r-9",
        startDay: "2026-12-07",
        paidDay: "2026-12-08",
        status: "paid",
        option: "fair",
        paidCents: 0,
      },
    ]);
  });

  it("answers null on a database without the tables, and fails on any other failed read", async () => {
    reads(null, []);
    mockSupabaseFetch.mockResolvedValue({ ok: false, status: 404 });
    expect(await fetchLibidoBlueprint("2026-12-01", "2026-12-07")).toBeNull();
    expect(mockSupabaseFetch.mock.calls[0]![0]).toBe(
      "/rest/v1/libido_blueprint_response?select=id&limit=1"
    );

    reads([], null);
    mockSupabaseFetch.mockResolvedValue({ ok: true, status: 200 });
    await expect(fetchLibidoBlueprint("2026-12-01", "2026-12-07")).rejects.toThrow(
      /could not be read/
    );
    // Visits that can't be read are an error too, never "nobody came".
    reads([], [], null);
    await expect(fetchLibidoBlueprint("2026-12-01", "2026-12-07")).rejects.toThrow(
      /could not be read/
    );
  });
});

// ── The page ─────────────────────────────────────────────────────────────────

const TODAY = "2026-12-19";
const NOW = new Date("2026-12-19T09:00:00Z");
// 8 to 14 Dec against 1 to 7 Dec: the period before is read up to 7 days ago, 12 Dec 09:00.
const filters = (from = "2026-12-08", to = "2026-12-14") =>
  parseFilters({ period: "custom", from, to }, TODAY);

const survey = (day: string, over: Partial<LibidoSurvey> = {}): LibidoSurvey => ({
  day,
  unlockedAt: null,
  retake: false,
  newsletter: false,
  stateOfDesire: false,
  requests: [],
  heldBack: null,
  source: null,
  campaign: null,
  wentToCheckout: false,
  paidCents: 0,
  ...over,
});
const checkout = (over: Partial<LibidoCheckout>): LibidoCheckout => ({
  report: "r-1",
  startDay: "2026-12-08",
  paidDay: null,
  status: "pending",
  option: "fair",
  paidCents: 0,
  ...over,
});

const step = (
  day: string,
  started = false,
  source: string | null = null,
  campaign: string | null = null
): LibidoStep => ({ day, started, source, campaign });

const READS: LibidoReads = {
  steps: [
    ...["2026-12-08", "2026-12-08", "2026-12-09"].map((d) => step(d, false, "google", "c1")),
    step("2026-12-09", false, "google", "c2"),
    ...Array.from({ length: 6 }, () => step("2026-12-10")),
    ...["2026-12-08", "2026-12-09"].map((d) => step(d, true, "google", "c1")),
    ...Array.from({ length: 3 }, () => step("2026-12-14", true)),
    // The period before: four visits, one start.
    ...Array.from({ length: 4 }, () => step("2026-12-03", false, "instagram")),
    step("2026-12-03", true, "instagram"),
  ],
  reached: {
    libido_part_1: 5,
    libido_part_2: 5,
    libido_part_3: 4,
    libido_part_4: 4,
    libido_part_5: 4,
    libido_closing: 4,
    libido_details: 4,
    libido_report: 4,
    libido_paywall: 2,
    libido_prices: 0,
  },
  surveys: [
    survey("2026-12-08", {
      unlockedAt: "2026-12-08T10:00:00Z",
      newsletter: true,
      stateOfDesire: true,
      requests: ["novelty_guide", "retake_reminder"],
      source: "google",
      campaign: "c1",
      wentToCheckout: true,
      paidCents: 699,
    }),
    // An ad's test finished on another day than its visit, and refunded since.
    survey("2026-12-09", {
      retake: true,
      heldBack: "other",
      source: "instagram",
      campaign: "c9",
      wentToCheckout: true,
    }),
    // Unlocked after the range: it still counts for it.
    survey("2026-12-10", {
      unlockedAt: "2026-12-18T10:00:00Z",
      newsletter: true,
      requests: ["novelty_guide", "stress_guide"],
      heldBack: "privacy",
    }),
    survey("2026-12-14", {
      unlockedAt: "2026-12-14T12:00:00Z",
      requests: ["therapist", "novelty_guide"],
      heldBack: "privacy",
      wentToCheckout: true,
      paidCents: 1999,
    }),
    // The period before: one unlocked by its own age, one only later, two never.
    survey("2026-12-02", { unlockedAt: "2026-12-02T10:00:00Z" }),
    survey("2026-12-03", { unlockedAt: "2026-12-15T10:00:00Z" }),
    survey("2026-12-05", { heldBack: "too_expensive" }),
    survey("2026-12-06", { requests: ["novelty_guide"] }),
  ],
  checkouts: [
    checkout({ paidDay: "2026-12-08", status: "paid", paidCents: 699 }),
    checkout({ status: "expired", option: "tight399" }),
    // Started the day before the range, paid in it.
    checkout({
      report: "r-3",
      startDay: "2026-12-07",
      paidDay: "2026-12-08",
      status: "paid",
      option: "custom",
      paidCents: 1200,
    }),
    // Refunded after it was paid, and refunded before it was confirmed.
    checkout({
      report: "r-4",
      startDay: "2026-12-14",
      paidDay: "2026-12-14",
      status: "refunded",
      option: "support",
      paidCents: 1999,
    }),
    checkout({ report: "r-5", startDay: "2026-12-10", status: "refunded" }),
    // A pick the sheet doesn't offer.
    checkout({
      report: "r-7",
      startDay: "2026-12-12",
      paidDay: "2026-12-12",
      status: "paid",
      option: null,
      paidCents: 300,
    }),
    // The period before: a promotion code took some off.
    checkout({
      report: "r-6",
      startDay: "2026-12-02",
      paidDay: "2026-12-02",
      status: "paid",
      paidCents: 499,
    }),
  ],
};

/** One site's day of answers to its cookie banner. */
const answers = (site: string, over: Partial<CookieDay> = {}): CookieDay => ({
  day: "2026-12-09",
  site,
  first: 0,
  changes: 0,
  acceptAll: 0,
  rejectAll: 0,
  custom: 0,
  analytics: 0,
  advertisement: 0,
  ...over,
});
const COOKIES = [
  answers("appliedpsychometrics.org", { first: 6, acceptAll: 3, rejectAll: 2, custom: 1 }),
  answers("appliedpsychometrics.org", { first: 2, acceptAll: 1, analytics: 4, changes: 5 }),
  answers("loveiq.org", { first: 90, acceptAll: 90, analytics: 90, changes: 90 }),
];

const build = (
  reads: LibidoReads | null = READS,
  f = filters(),
  cookies: CookieDay[] | null = COOKIES
) => buildLibidoBlueprintPage({ reads, cookies, filters: f, today: TODAY, now: NOW });

describe("buildLibidoBlueprintPage", () => {
  it("counts each tile over the range, against the period before", () => {
    const page = build();
    const tiles = Object.fromEntries(page.tiles.map((t) => [t.key, t]));
    expect(page.tiles.map((t) => [t.key, t.label])).toEqual([
      ["visits", "Visits"],
      ["starts", "Surveys started"],
      ["finished", "Surveys finished"],
      ["checkouts", "Checkouts started"],
      ["unlocked", "Reports unlocked"],
      ["unlock-rate", "Unlock rate"],
      ["revenue", "Revenue"],
      ["average", "Average paid"],
      ["refunds", "Refunds"],
      ["newsletter", "Newsletter opt-ins"],
      ["state-of-desire", "State of Desire ticks"],
      ["retakes", "Retakes"],
    ]);
    expect(tiles.visits).toMatchObject({ value: 10, prev: 4 });
    expect(tiles.starts).toMatchObject({ value: 5, prev: 1, share: "50.0% of visits" });
    expect(tiles.finished).toMatchObject({
      value: 4,
      prev: 4,
      share: "80.0% of surveys started",
    });
    // Checkouts by the day they started: the paid one from 7 Dec counts in the period before.
    expect(tiles.checkouts).toMatchObject({ value: 5, prev: 2, share: "by 4 readers" });
    // The period before's 3 Dec report was unlocked on 15 Dec, past its same age (12 Dec).
    expect(tiles.unlocked).toMatchObject({ value: 3, prev: 1 });
    expect(tiles["unlock-rate"]).toMatchObject({
      value: 0.75,
      prev: 0.25,
      share: "3 of 4 finished surveys",
    });
    // Payments by the day they were paid; refunds left out of the money.
    expect(tiles.revenue!.value).toBeCloseTo(21.99);
    expect(tiles.revenue).toMatchObject({ prev: 4.99, share: "from 3 payments" });
    expect(tiles.average!.value).toBeCloseTo(7.33);
    expect(tiles.average!.prev).toBeCloseTo(4.99);
    expect(tiles.refunds).toMatchObject({ value: 2, prev: 0, goodWhen: "down" });
    expect(tiles.newsletter).toMatchObject({
      value: 2,
      prev: 0,
      share: "50.0% of finished surveys",
    });
    expect(tiles["state-of-desire"]).toMatchObject({
      value: 1,
      prev: 0,
      share: "25.0% of finished surveys",
    });
    expect(tiles.retakes).toMatchObject({ value: 1, prev: 0, share: "25.0% of finished surveys" });
    // A trend point per day of the range.
    expect(tiles.finished!.spark).toEqual([1, 1, 1, 0, 0, 0, 1]);
    expect(page.compare).toMatchObject({ from: "2026-12-01", to: "2026-12-07" });
    expect(page.missing).toBeNull();
  });

  it("tables the price picks by the sheet's prices, a pick it doesn't offer only when made", () => {
    const rows = build().prices.rows.map((r) => [r.label, ...r.values]);
    expect(rows).toEqual([
      ["€6.99 (fair)", 2, 1, 6.99],
      ["€3.99 (tight399)", 1, 0, 0],
      ["€19.99 (support)", 1, 0, 0],
      ["Own amount (custom)", 0, 1, 12],
      ["Other", 1, 1, 3],
    ]);
    const quiet = build({ ...READS, checkouts: READS.checkouts.filter((c) => c.option) });
    expect(quiet.prices.rows.map((r) => r.label)).not.toContain("Other");
  });

  it("tables each source and campaign from its visits to its revenue, those without one last", () => {
    const { columns, rows } = build().sources;
    expect(columns.map((c) => c.label)).toEqual([
      "Source / campaign",
      "Visits",
      "Surveys started",
      "Surveys finished",
      "Of visits",
      "Reports unlocked",
      "Revenue",
    ]);
    expect(rows.map((r) => [r.label, ...r.values])).toEqual([
      ["google / c1", 3, 2, 1, 1 / 3, 1, 6.99],
      ["google / c2", 1, 0, 0, 0, 0, 0],
      // Finished in the range, visited before it: no share of nothing.
      ["instagram / c9", 0, 0, 1, null, 0, 0],
      ["Direct", 6, 3, 2, 2 / 6, 2, 19.99],
    ]);
  });

  it("follows a visit to a payment, each step against the one before it and against the visits", () => {
    const rows = build().reach.rows.map((r) => [r.label, ...r.values]);
    expect(rows).toEqual([
      ["Visits", 10, null, 1],
      ["Surveys started", 5, 0.5, 0.5],
      ["Part 1 of 6", 5, 1, 0.5],
      ["Part 2 of 6", 5, 1, 0.5],
      ["Part 3 of 6", 4, 0.8, 0.4],
      ["Part 4 of 6", 4, 1, 0.4],
      ["Part 5 of 6", 4, 1, 0.4],
      ["Closing questions", 4, 1, 0.4],
      ["Your details", 4, 1, 0.4],
      ["Surveys finished", 4, 1, 0.4],
      ["Free report opened", 4, 1, 0.4],
      ["Paywall reached", 2, 0.5, 0.2],
      ["Prices opened", 0, 0, 0],
      // Nobody opened the prices, so this has no step before it to share.
      ["Went to checkout", 3, null, 0.3],
      ["Reports unlocked", 3, 1, 0.3],
    ]);
  });

  it("tables the requests still on by kind, the range's own only", () => {
    expect(build().requests.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Retake reminder", 1],
      ["Stress guide, notify me", 1],
      ["Help finding a therapist", 1],
      ["Novelty and Play guide, notify me", 3],
    ]);
  });

  it("tables what held readers back, every answer, the range's own only", () => {
    expect(build().heldBack.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["It was more than I wanted to pay", 0, 0],
      ["My free chapters told me what I wanted to know", 0, 0],
      ["The free chapters didn’t feel valuable enough", 0, 0],
      ["I wasn’t sure what the full report includes", 0, 0],
      ["My result didn’t quite feel like me", 0, 0],
      ["Paying for something this personal felt uncomfortable", 2, 2 / 3],
      ["The full report felt like too much of a time commitment", 0, 0],
      ["Something else", 1, 1 / 3],
    ]);
  });

  it("tables the company site's cookie answers, with their share of the first ones", () => {
    expect(build().cookies.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Answers", 8, null],
      ["Accept all", 4, 0.5],
      ["Reject all", 2, 0.25],
      ["Own choice", 1, 0.125],
      ["Analytics allowed", 4, 0.5],
      ["Later answers", 5, null],
    ]);
  });

  it("leaves the cookie answers blank when they couldn't be read, never zero", () => {
    expect(build(READS, filters(), null).cookies.rows.flatMap((r) => r.values)).toEqual(
      Array(12).fill(null)
    );
  });

  it("compares nothing while the range runs into today", () => {
    const page = build(
      READS,
      parseFilters({ period: "custom", from: "2026-12-13", to: TODAY }, TODAY)
    );
    expect(page.compare).toBeNull();
    expect(page.tiles.every((t) => t.prev === null)).toBe(true);
  });

  it("says why there is nothing, on a database without the tables", () => {
    const page = build(null);
    expect(page).toMatchObject({ missing: MISSING, compare: null, tiles: [] });
    const tables = [page.reach, page.sources, page.prices, page.requests, page.heldBack];
    expect(page.cookies.rows).toEqual([]);
    expect(tables.flatMap((t) => t.rows)).toEqual([]);
  });

  it("gives every figure its info card", () => {
    const page = build();
    const keys = [
      ...page.tiles.map((t) => `libido.${t.key}`),
      ...[
        page.reach,
        page.sources,
        page.prices,
        page.requests,
        page.heldBack,
        page.cookies,
      ].flatMap((t) => t.columns.flatMap((c) => (c.info ? [c.info] : []))),
    ];
    expect(keys.filter((k) => !FIELDS[k])).toEqual([]);
  });
});
