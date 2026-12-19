import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchAllRows = vi.fn();
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildLibidoBlueprintPage,
  fetchLibidoBlueprint,
  MISSING,
  priceCents,
  type LibidoCheckout,
  type LibidoReads,
  type LibidoSurvey,
} from "@features/admin/server/ap/libido-blueprint";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ADMIN_TEST_EMAIL_REGEX;
  __resetStaffEmailRegexForTests();
});

// ── The reads ────────────────────────────────────────────────────────────────

const READER = { email: "reader@example.com", newsletter_optin: false };
const STAFF = { email: "staff@loveiq.org", newsletter_optin: true };
const response = (over: Record<string, unknown> = {}) => ({
  created_at: "2026-12-02T10:00:00+00:00",
  unlocked_at: null,
  previous_response_id: null,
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
const reads = (responses: unknown[] | null, payments: unknown[] | null) =>
  mockFetchAllRows.mockImplementation(async (path: string) =>
    path.startsWith("/rest/v1/libido_blueprint_response?") ? responses : payments
  );

describe("fetchLibidoBlueprint", () => {
  it("reads the range's surveys and its checkouts by Berlin days, and nothing that names a person", async () => {
    reads([], []);
    await fetchLibidoBlueprint("2026-12-01", "2026-12-07");
    const [surveys, checkouts] = mockFetchAllRows.mock.calls.map(([p]) => p as string);
    // 1 to 7 Dec, Berlin days: from 23:00 UTC the evening before.
    const since = "2026-11-30T23%3A00%3A00.000Z";
    const until = "2026-12-07T23%3A00%3A00.000Z";
    expect(surveys).toBe(
      "/rest/v1/libido_blueprint_response?select=created_at,unlocked_at,previous_response_id," +
        "libido_blueprint_contact(email,newsletter_optin),libido_blueprint_payment(is_test)," +
        "libido_blueprint_request(kind,price,cancelled_at)" +
        `&created_at=gte.${since}&created_at=lt.${until}&order=created_at.asc,id.asc`
    );
    // A checkout started in the days, or paid in them.
    expect(checkouts).toBe(
      "/rest/v1/libido_blueprint_payment?select=response_id,created_at,paid_at,status,price_option," +
        "amount_paid_cents,libido_blueprint_response(libido_blueprint_contact(email),libido_blueprint_payment(is_test))" +
        `&or=(and(created_at.gte.${since},created_at.lt.${until}),and(paid_at.gte.${since},paid_at.lt.${until}))` +
        "&order=created_at.asc,id.asc"
    );
    // Counts only: no name, answer, result or report link is ever read.
    for (const p of [surveys, checkouts]) {
      expect(p).not.toMatch(/name|answers|result|token|country/);
    }
    // The probe for missing tables runs only after a failed read.
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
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

  it("dates each row by its Berlin day, keeps the requests still on and the guide's price in cents", async () => {
    reads(
      [
        response({
          // 00:30 on 2 Dec in Berlin.
          created_at: "2026-12-01T23:30:00+00:00",
          unlocked_at: "2026-12-02T08:00:00+00:00",
          previous_response_id: "r-0",
          libido_blueprint_contact: { ...READER, newsletter_optin: true },
          libido_blueprint_request: [
            { kind: "novelty_guide", price: "€3,99", cancelled_at: null },
            { kind: "therapist", price: null, cancelled_at: "2026-12-03T09:00:00+00:00" },
            { kind: "retake_reminder", price: null, cancelled_at: null },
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
      requests: [
        { kind: "novelty_guide", priceCents: 399 },
        { kind: "retake_reminder", priceCents: null },
      ],
    });
    expect(r?.surveys[1]).toMatchObject({ newsletter: false, retake: false, requests: [] });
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
  });

  it("reads a guide price as the reader saw it, in cents", () => {
    expect(["€3,99", "€ 4.5", "€12", null, ""].map(priceCents)).toEqual([
      399,
      450,
      1200,
      null,
      null,
    ]);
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
  requests: [],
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
const novelty = (priceCents: number | null) => ({ kind: "novelty_guide", priceCents });

const READS: LibidoReads = {
  surveys: [
    survey("2026-12-08", {
      unlockedAt: "2026-12-08T10:00:00Z",
      newsletter: true,
      requests: [novelty(399), { kind: "retake_reminder", priceCents: null }],
    }),
    survey("2026-12-09", { retake: true }),
    // Unlocked after the range: it still counts for it.
    survey("2026-12-10", {
      unlockedAt: "2026-12-18T10:00:00Z",
      newsletter: true,
      requests: [novelty(699), { kind: "stress_guide", priceCents: null }],
    }),
    survey("2026-12-14", {
      unlockedAt: "2026-12-14T12:00:00Z",
      requests: [{ kind: "therapist", priceCents: null }, novelty(399)],
    }),
    // The period before: one unlocked by its own age, one only later, two never.
    survey("2026-12-02", { unlockedAt: "2026-12-02T10:00:00Z" }),
    survey("2026-12-03", { unlockedAt: "2026-12-15T10:00:00Z" }),
    survey("2026-12-05"),
    survey("2026-12-06", { requests: [novelty(1999)] }),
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

const build = (reads: LibidoReads | null = READS, f = filters()) =>
  buildLibidoBlueprintPage({ reads, filters: f, today: TODAY, now: NOW });

describe("buildLibidoBlueprintPage", () => {
  it("counts each tile over the range, against the period before", () => {
    const page = build();
    const tiles = Object.fromEntries(page.tiles.map((t) => [t.key, t]));
    expect(page.tiles.map((t) => [t.key, t.label])).toEqual([
      ["finished", "Surveys finished"],
      ["checkouts", "Checkouts started"],
      ["unlocked", "Reports unlocked"],
      ["unlock-rate", "Unlock rate"],
      ["revenue", "Revenue"],
      ["average", "Average paid"],
      ["refunds", "Refunds"],
      ["newsletter", "Newsletter opt-ins"],
      ["retakes", "Retakes"],
    ]);
    expect(tiles.finished).toMatchObject({ value: 4, prev: 4 });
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

  it("tables the requests still on by kind, and the guide's prices with their average", () => {
    const page = build();
    expect(page.requests.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["Retake reminder", 1],
      ["Stress guide, notify me", 1],
      ["Therapist card, notify me", 1],
      ["Novelty and Play guide", 3],
    ]);
    // The period before's €19.99 is not the range's.
    expect(page.novelty.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["€3.99", 2],
      ["€6.99", 1],
    ]);
    expect(page.novelty.note).toBe("Average €4.99 over 3 requests with a price.");

    const unpriced = build({
      ...READS,
      surveys: [survey("2026-12-09", { requests: [novelty(null)] })],
    });
    expect(unpriced.novelty.rows.map((r) => [r.label, ...r.values])).toEqual([["No price", 1]]);
    expect(unpriced.novelty.note).toBeUndefined();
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
    expect([page.prices.rows, page.requests.rows, page.novelty.rows]).toEqual([[], [], []]);
  });

  it("gives every figure its info card", () => {
    const page = build();
    const keys = [
      ...page.tiles.map((t) => `libido.${t.key}`),
      ...[page.prices, page.requests, page.novelty].flatMap((t) =>
        t.columns.flatMap((c) => (c.info ? [c.info] : []))
      ),
    ];
    expect(keys.filter((k) => !FIELDS[k])).toEqual([]);
  });
});
