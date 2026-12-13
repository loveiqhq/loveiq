import { beforeEach, describe, expect, it, vi } from "vitest";

const mockVerifyAdminSession = vi.fn();
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...(args as [])),
}));
const mockCheckRateLimit = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
const mockFetchAllRows = vi.fn();
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
const mockAds = vi.fn();
vi.mock("@shared/http/google-ads", () => ({
  googleAdsSearch: (...args: unknown[]) => mockAds(...args),
}));
const mockGateOn = vi.fn();
vi.mock("@features/report/server/initialGateState", () => ({
  isInitialUnlockGateEnabled: () => mockGateOn(),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET } from "@/app/api/admin/ap/pay-to-start/route";
import { clearFactsCache, fetchFacts } from "@features/admin/server/ap/facts";
import {
  buildPriceTest,
  PICKER_TEST,
  PRICE_TEST,
  readPriceTestChoices,
} from "@features/admin/server/ap/gate-price-test";
import { ALL, subsIn } from "@features/admin/server/ap/metrics";
import { clearTeamCache } from "@features/admin/server/ap/team";
import {
  freeAdsOnly,
  funnelAndPaywall,
  payToStartFor,
  type FunnelPaywallPayload,
  type PtsPayload,
} from "@features/admin/server/ap/pay-to-start";
import { reportingDay } from "@shared/time/reporting-day";
import { spendBlocked } from "@features/admin/server/ap/metrics";

import { sub } from "./ap-fixtures";

const req = () =>
  new Request(
    "http://localhost/api/admin/ap/pay-to-start?period=custom&from=2026-10-20&to=2026-10-20"
  );

/**
 * Every funnel as the builder gives it (payToStartFor): what Focus and Landing read, and what this
 * page showed before Marcus made it Funnel and paywall (19 Nov 2026), which keeps two of them.
 */
const figures = async (): Promise<PtsPayload> => {
  const range = { from: "2026-10-20", to: "2026-10-20" };
  const body = await payToStartFor(
    range,
    await fetchFacts(range.from, range.to),
    reportingDay(new Date())
  );
  if (!body) throw new Error("payToStartFor gave nothing");
  return body;
};
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), { status: 200, ...init });

const facts = (over: Record<string, unknown> = {}) => ({
  visits: [
    { day: "2026-10-20", arm: "white_card", src: null, n: 300 },
    // The pay-to-start pages' visits are that funnel's: never the free survey's.
    { day: "2026-10-20", arm: "pay_to_start", src: null, n: 40 },
  ],
  starts: [],
  subs: [
    sub({ id: 1, day: "2026-10-20", at: "2026-10-20T10:00:00Z" }),
    // Claimed by a pay-to-start purchase.
    sub({ id: 700, day: "2026-10-20", at: "2026-10-20T10:00:00Z" }),
    // Its tracker carries the journey: a claim that failed before it bound.
    sub({ id: 701, day: "2026-10-20", at: "2026-10-20T11:00:00Z" }),
  ],
  money: [],
  checkouts: [],
  intro: [],
  invites: [],
  quotes: [],
  ...over,
});

const JOURNEY = JSON.stringify({ utm_source: "google", gclid: "x", journey: "pay_to_start" });

const rows: Record<string, unknown[]> = {};
const respond = (path: string) => {
  const key = Object.keys(rows).find((k) => path.startsWith(k));
  return key ? rows[key] : [];
};

beforeEach(() => {
  vi.clearAllMocks();
  clearFactsCache();
  for (const k of Object.keys(rows)) delete rows[k];
  mockVerifyAdminSession.mockResolvedValue({ email: "ec@loveiq.org", role: "admin" });
  mockCheckRateLimit.mockResolvedValue({ allowed: true });
  mockAds.mockResolvedValue([]);
  mockGateOn.mockResolvedValue(false);
  mockSupabaseFetch.mockImplementation(async (path: string) =>
    path === "/rest/v1/rpc/ap_facts"
      ? json(facts())
      : path.startsWith("/rest/v1/ap_team_user?")
        ? json(respond(path))
        : json(null, { status: 404 })
  );
  mockFetchAllRows.mockImplementation(async (path: string) => respond(path));
  clearTeamCache();
});

const paths = () => mockFetchAllRows.mock.calls.map(([p]) => String(p));

describe("GET /api/admin/ap/pay-to-start", () => {
  it("refuses without an admin session, before reading anything", async () => {
    mockVerifyAdminSession.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(mockFetchAllRows).not.toHaveBeenCalled();
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("is rate limited", async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false });
    expect((await GET(req())).status).toBe(429);
  });

  it("reads the journey's purchases, its visits by page, and the free survey from ap_facts", async () => {
    const base = facts();
    mockSupabaseFetch.mockImplementation(async () =>
      json({
        ...base,
        subs: [
          ...base.subs,
          sub({ id: 702, day: "2026-10-20", at: "2026-10-20T10:00:00Z" }),
          sub({ id: 703, day: "2026-10-20", at: "2026-10-20T10:30:00Z" }),
          sub({ id: 704, day: "2026-10-20", at: "2026-10-20T10:30:00Z" }),
        ],
      })
    );
    rows["/rest/v1/prepaid_report_access?"] = [
      {
        id: 1,
        offer: "full",
        status: "succeeded",
        amount_cents: 2999,
        list_price_cents: 2999,
        is_test: false,
        customer_email: "reader@example.com",
        created_at: "2026-10-20T09:00:00Z",
        paid_at: "2026-10-20T09:02:00Z",
        consumed_submission_id: 700,
        utm_tracker: null,
      },
      // A 100% code: EUR 0, but the journey's, its report unlocked by the purchase.
      {
        id: 3,
        offer: "full",
        status: "succeeded",
        amount_cents: 0,
        list_price_cents: 2999,
        is_test: false,
        customer_email: "friend@example.com",
        created_at: "2026-10-20T09:30:00Z",
        paid_at: "2026-10-20T09:31:00Z",
        consumed_submission_id: 702,
        utm_tracker: null,
      },
      // Refunded before it was ever confirmed (no payment date): never the journey's.
      {
        id: 4,
        offer: "pre",
        status: "refunded",
        amount_cents: null,
        list_price_cents: 199,
        is_test: false,
        customer_email: null,
        created_at: "2026-10-20T10:20:00Z",
        paid_at: null,
        consumed_submission_id: 703,
        utm_tracker: null,
      },
      // Paid, then refunded: it bought first all the same.
      {
        id: 5,
        offer: "pre",
        status: "refunded",
        amount_cents: 199,
        list_price_cents: 199,
        is_test: false,
        customer_email: "back@example.com",
        created_at: "2026-10-20T10:25:00Z",
        paid_at: "2026-10-20T10:26:00Z",
        consumed_submission_id: 704,
        utm_tracker: null,
      },
      // A checkout opened and never paid: the claim binds it to the survey all the same.
      {
        id: 2,
        offer: "pre",
        status: "expired",
        amount_cents: null,
        list_price_cents: 199,
        is_test: false,
        customer_email: null,
        created_at: "2026-10-20T10:30:00Z",
        paid_at: null,
        consumed_submission_id: 701,
        utm_tracker: null,
      },
    ];
    rows["/rest/v1/funnel_event?"] = [
      { day: "2026-10-20", offer: "full", utm_source: "google" },
      { day: "2026-10-20", offer: "full", utm_source: "google" },
      { day: "2026-10-20", offer: "pre", utm_source: null },
    ];
    const body = await figures();
    const by = (k: string) => body.funnels.find((f) => f.key === k)!;
    // 700 was paid for first, 702 bought with a 100% code and 704 paid then refunded: pay to
    // start's. 701's and 703's browsers never paid: free surveys like anyone's, with sub 1.
    expect(by("after").all).toMatchObject({ visits: 300, finished: 3 });
    // The 100% code's buyer came in and finished too; paying, only the EUR 29.99 one.
    expect(by("full").all).toMatchObject({ visits: 2, paid: 1, finished: 2, revenue: 29.99 });
    expect(by("full").steps.find((s) => s.label === "Paid €29.99")!.n).toBe(1);
    // The refunded EUR 1.99 buyer came in and finished, and kept nothing: no paying customer.
    expect(by("pre").all).toMatchObject({ visits: 1, paid: 0, finished: 1, revenue: 0 });
    expect(by("gate").live).toBe(false);

    const p = paths();
    expect(p.find((x) => x.startsWith("/rest/v1/prepaid_report_access?"))).toContain(
      "offer=not.is.null"
    );
    expect(p.find((x) => x.startsWith("/rest/v1/prepaid_report_access?"))).toContain("utm_tracker");
    const visits = p.find((x) => x.startsWith("/rest/v1/funnel_event?"))!;
    expect(visits).toContain("landing_variant=eq.pay_to_start");
    expect(visits).toContain("select=day,offer,utm_source");
    expect(mockSupabaseFetch.mock.calls[0]![0]).toBe("/rest/v1/rpc/ap_facts");
    // Google Ads by landing page and by day.
    expect(String(mockAds.mock.calls[0]![0])).toContain("segments.date");
    expect(String(mockAds.mock.calls[0]![0])).toContain("FROM landing_page_view");
  });

  it("takes paid buyers' survey starts out of the free survey's, as ap_facts counted them", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/ap_team_user?")
        ? json(respond(path))
        : json(
            facts({
              starts: [
                {
                  day: "2026-10-20",
                  known: true,
                  src: "google",
                  med: "cpc",
                  ads: true,
                  arm: null,
                  device: "iOS",
                  finished: true,
                  camp: null,
                  term: null,
                  cq: null,
                  email: true,
                  n: 10,
                },
              ],
            })
          )
    );
    const paid = (id: number, sid: number, email = "reader@example.com") => ({
      id,
      offer: "full",
      status: "succeeded",
      amount_cents: 2999,
      list_price_cents: 2999,
      is_test: false,
      customer_email: email,
      created_at: "2026-10-20T09:00:00Z",
      paid_at: "2026-10-20T09:02:00Z",
      consumed_submission_id: sid,
      utm_tracker: null,
    });
    rows["/rest/v1/prepaid_report_access?"] = [
      paid(1, 701),
      // Paid with a private address, the survey taken as staff: ap_facts never counted it.
      paid(2, 702, "someone@example.com"),
      // Never paid: a free survey, its start stays.
      { ...paid(3, 703), status: "pending", amount_cents: null, paid_at: null },
      // Our own check.
      paid(4, 704),
      // Started the day before the range.
      paid(5, 705),
    ];
    rows["/rest/v1/survey_submission?id=in."] = [
      {
        id: 701,
        user_id: 9001,
        start_date_time: "2026-10-20T10:40:00Z",
        created_date_time: "2026-10-20T11:00:00Z",
        utm_tracker: JOURNEY,
      },
      {
        id: 702,
        user_id: 9002,
        start_date_time: "2026-10-20T10:40:00Z",
        created_date_time: "2026-10-20T11:00:00Z",
        utm_tracker: null,
      },
      {
        id: 704,
        user_id: 9004,
        start_date_time: "2026-10-20T10:40:00Z",
        created_date_time: "2026-10-20T11:00:00Z",
        utm_tracker: JSON.stringify({ utm_source: "prod-verification" }),
      },
      {
        id: 705,
        user_id: 9005,
        start_date_time: "2026-10-19T10:00:00Z",
        created_date_time: "2026-10-20T08:00:00Z",
        utm_tracker: null,
      },
    ];
    // The team's accounts (ap_team_user): 9002 is fatih@loveiq.org.
    rows["/rest/v1/ap_team_user?"] = [{ id: 9002 }];
    const body = await figures();
    const after = body.funnels.find((f) => f.key === "after")!;
    // 10 starts; only 701's is a paid buyer's that ap_facts counted.
    expect(after.steps.find((s) => s.label === "Survey started")!.n).toBe(9);
    // 702 (a staff survey) and 704 (our check) bought nothing that counts: 701 and 705 did.
    expect(body.funnels.find((f) => f.key === "full")!.all.paid).toBe(2);
    const p = paths();
    expect(p.find((x) => x.startsWith("/rest/v1/survey_submission?id=in."))).toContain(
      "id=in.(701,702,704,705)"
    );
    expect(
      mockSupabaseFetch.mock.calls.some(([x]) => String(x).startsWith("/rest/v1/ap_team_user?"))
    ).toBe(true);
  });

  it("counts what a buyer bought on the report afterwards, never the purchase twice", async () => {
    rows["/rest/v1/prepaid_report_access?"] = [
      {
        id: 2,
        offer: "pre",
        status: "succeeded",
        amount_cents: 199,
        list_price_cents: 199,
        is_test: false,
        customer_email: "reader@example.com",
        created_at: "2026-10-20T10:00:00Z",
        paid_at: "2026-10-20T10:02:00Z",
        consumed_submission_id: 700,
        utm_tracker: null,
      },
    ];
    rows["/rest/v1/personal_report?survey_submission_id=in."] = [
      { id: 9700, survey_submission_id: 700 },
    ];
    rows["/rest/v1/report_session?"] = [{ personal_report_id: 9700 }];
    rows["/rest/v1/payment?"] = [
      // The purchase itself, written on the report at the claim.
      { personal_report_id: 9700, amount: 1.99, plan: "initial", journey: "pay_to_start" },
      { personal_report_id: 9700, amount: 19.99, plan: "full_report", journey: null },
      // E07's gift and the feedback grant are EUR 0: never revenue.
      { personal_report_id: 9700, amount: 0, plan: "initial", journey: null },
    ];
    const body = await figures();
    const pre = body.funnels.find((f) => f.key === "pre")!;
    expect(pre.all).toMatchObject({ paid: 1, finished: 1, revenue: 21.98 });
    expect(pre.steps.find((s) => s.label === "Report opened")!.n).toBe(1);
    expect(pre.steps.find((s) => s.label === "Bought the full report")!.n).toBe(1);
    const query = paths().find(
      (x) => x.startsWith("/rest/v1/payment?") && x.includes("personal_report_id=in.")
    )!;
    expect(query).toContain("is_test=is.false");
    expect(query).toContain("status=eq.succeeded");
    // E07's gift and the feedback grant are EUR 0: left out by the query itself.
    expect(query).toContain("amount=gt.0");
    expect(query).toContain("journey:metadata->>journey");
  });

  it("reads every real refund, in full or in part, for the Dashboard's refund rate", async () => {
    rows["/rest/v1/prepaid_report_access?"] = [
      {
        id: 3,
        offer: "full",
        status: "succeeded",
        amount_cents: 2999,
        list_price_cents: 2999,
        is_test: false,
        customer_email: "reader@example.com",
        created_at: "2026-10-20T10:00:00Z",
        paid_at: "2026-10-20T10:02:00Z",
        consumed_submission_id: 700,
        utm_tracker: null,
      },
    ];
    // 9700 (700's report) refunded in full; 9001 (1's report, the free survey) in part.
    rows["/rest/v1/payment?status=eq.refunded"] = [{ personal_report_id: 9700 }];
    rows["/rest/v1/payment?status=eq.succeeded"] = [{ personal_report_id: 9001 }];
    rows["/rest/v1/personal_report?id=in."] = [
      { survey_submission_id: 700 },
      { survey_submission_id: 1 },
    ];
    const body = await figures();
    const p = paths();
    const full = p.find((x) => x.startsWith("/rest/v1/payment?status=eq.refunded"))!;
    const part = p.find((x) => x.startsWith("/rest/v1/payment?status=eq.succeeded"))!;
    for (const q of [full, part]) {
      expect(q).toContain("is_test=is.false");
      expect(q).toContain("amount=gt.0");
    }
    expect(part).toContain("refund_amount=gt.0");
    expect(p.find((x) => x.startsWith("/rest/v1/personal_report?id=in."))).toContain(
      "id=in.(9700,9001)"
    );
    expect(body.funnels.find((f) => f.key === "full")!.refunds).toEqual({ payers: 1, refunded: 1 });
    // A full refund took 1's sale away: it is counted back among those who paid.
    expect(body.funnels.find((f) => f.key === "after")!.refunds).toEqual({
      payers: 1,
      refunded: 1,
    });
  });

  it("reads Stripe's refund and chargeback notices: a chargeback is no refund", async () => {
    rows["/rest/v1/prepaid_report_access?"] = [
      {
        id: 3,
        offer: "full",
        status: "refunded",
        amount_cents: 2999,
        list_price_cents: 2999,
        is_test: false,
        customer_email: "reader@example.com",
        created_at: "2026-10-20T10:00:00Z",
        paid_at: "2026-10-20T10:02:00Z",
        consumed_submission_id: null,
        utm_tracker: null,
        stripe_payment_intent_id: "pi_9",
      },
    ];
    rows["/rest/v1/payment_webhook_event?event_type=eq.charge.dispute.created"] = [
      { stripe_payment_intent_id: "pi_9" },
    ];
    const body = await figures();
    const p = paths();
    expect(p.find((x) => x.startsWith("/rest/v1/prepaid_report_access?"))).toContain(
      "stripe_payment_intent_id"
    );
    for (const type of ["charge.refunded", "charge.dispute.created"])
      expect(
        p.find((x) => x.startsWith(`/rest/v1/payment_webhook_event?event_type=eq.${type}&`))
      ).toContain("stripe_payment_intent_id=not.is.null");
    expect(body.funnels.find((f) => f.key === "full")!.refunds).toEqual({ payers: 0, refunded: 0 });
  });

  it("keeps the page up without a refund rate when refunds can't be read", async () => {
    for (const failing of [
      "/rest/v1/payment?status=eq.refunded",
      "/rest/v1/payment_webhook_event?",
    ]) {
      clearFactsCache();
      mockFetchAllRows.mockImplementation(async (path: string) =>
        path.startsWith(failing) ? null : respond(path)
      );
      const body = await figures();
      for (const f of body.funnels) expect(f.refunds, `${failing} ${f.key}`).toBeUndefined();
    }
  });

  it("reads the gate's cohort and switch, and its members leave pay after the report", async () => {
    mockGateOn.mockResolvedValue(true);
    rows["/rest/v1/personal_report?initial_gate_cohort_at"] = [
      {
        survey_submission_id: 1,
        initial_gate_cohort_at: "2026-10-20T10:00:04Z",
        initial_gate_seen_at: "2026-10-20T10:01:00Z",
      },
    ];
    const body = await figures();
    const gate = body.funnels.find((f) => f.key === "gate")!;
    expect(gate.live).toBe(true);
    expect(gate.all.finished).toBe(1);
    expect(gate.steps.find((s) => s.label === "Saw the €1.99 page")!.n).toBe(1);
    // Sub 1 is the gate's; 700 and 701 (no purchase claims them here) stay.
    expect(body.funnels.find((f) => f.key === "after")!.all.finished).toBe(2);
    const q = paths().find((x) => x.startsWith("/rest/v1/personal_report?initial_gate_cohort_at"))!;
    expect(q).toContain("initial_gate_cohort_at=gte.");
  });

  // The page's buttons and its way out, read from its own events for the cohort's surveys.
  it("reads the gate page's presses and its way out for the cohort", async () => {
    mockGateOn.mockResolvedValue(true);
    rows["/rest/v1/personal_report?initial_gate_cohort_at"] = [
      {
        survey_submission_id: 1,
        initial_gate_cohort_at: "2026-10-20T10:00:04Z",
        initial_gate_seen_at: "2026-10-20T10:01:00Z",
      },
    ];
    rows["/rest/v1/analytics_event?survey_submission_id"] = [
      { survey_submission_id: 1, event_type: "initial_gate_back", place: null },
      { survey_submission_id: 1, event_type: "initial_gate_cta_click", place: "sticky" },
      // Since 28.10 "Not ready" opens the exit page, whose Unlock presses carry their own place.
      { survey_submission_id: 1, event_type: "initial_gate_cta_click", place: "exit_card" },
      // Since #700 the browser's own Back opens it too: a way out, never an Unlock press.
      { survey_submission_id: 1, event_type: "initial_gate_browser_back", place: null },
      // The "Are you sure?" sheet's buttons follow the bar's press that opened it: never the card.
      { survey_submission_id: 1, event_type: "initial_gate_cta_click", place: "zero_sheet" },
    ];
    const body = await figures();
    const gate = body.funnels.find((f) => f.key === "gate")!;
    const step = (label: string) => gate.steps.find((s) => s.label === label)!;
    expect(step("Pressed Unlock").n).toBe(1);
    expect(step("Pressed Unlock").detail).toBe("on the card 0 · on the bar 1 · on the exit page 1");
    expect(step("Saw the €1.99 page").detail).toBe(
      "1 pressed “Not ready to unlock yet” · 1 pressed the browser's Back"
    );
    const q = paths().find((x) => x.startsWith("/rest/v1/analytics_event?"))!;
    expect(q).toContain("survey_submission_id=in.(1)");
    expect(q).toContain(
      "event_type=in.(initial_gate_cta_click,initial_gate_back,initial_gate_browser_back)"
    );
  });

  // Marcus, 9 Dec 2026: a picker's exit page has "Unlock for €0" (place exit_zero), a press on
  // the exit page that opens the gate's "Are you sure?" sheet.
  it("counts the exit page's €0 button as a press on the exit page, never the card", async () => {
    mockGateOn.mockResolvedValue(true);
    rows["/rest/v1/personal_report?initial_gate_cohort_at"] = [
      {
        survey_submission_id: 1,
        initial_gate_cohort_at: "2026-10-20T10:00:04Z",
        initial_gate_seen_at: "2026-10-20T10:01:00Z",
      },
    ];
    rows["/rest/v1/analytics_event?survey_submission_id"] = [
      { survey_submission_id: 1, event_type: "initial_gate_cta_click", place: "exit_zero" },
    ];
    const body = await figures();
    const step = body.funnels
      .find((f) => f.key === "gate")!
      .steps.find((s) => s.label === "Pressed Unlock")!;
    expect(step.n).toBe(1);
    expect(step.detail).toBe("on the card 0 · on the bar 0 · on the exit page 1");
  });

  // Before #700 is live, or on a range nobody pressed it in, there are no rows: a 0, not a gap.
  it("says nobody pressed the browser's Back where none is stored", async () => {
    mockGateOn.mockResolvedValue(true);
    rows["/rest/v1/personal_report?initial_gate_cohort_at"] = [
      {
        survey_submission_id: 1,
        initial_gate_cohort_at: "2026-10-20T10:00:04Z",
        initial_gate_seen_at: "2026-10-20T10:01:00Z",
      },
    ];
    rows["/rest/v1/analytics_event?survey_submission_id"] = [
      { survey_submission_id: 1, event_type: "initial_gate_back", place: null },
    ];
    const body = await figures();
    const gate = body.funnels.find((f) => f.key === "gate")!;
    expect(gate.steps.find((s) => s.label === "Saw the €1.99 page")!.detail).toBe(
      "1 pressed “Not ready to unlock yet” · 0 pressed the browser's Back"
    );
  });

  it("still answers when only the visits can't be read, and says so where pay to start ran", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/funnel_event?") ? null : respond(path)
    );
    const body = await figures();
    expect(body.funnels.find((f) => f.key === "full")!.all.visits).toBeNull();
    // 20 Oct 2026 was before its launch (22 Oct): its visits say nothing about that range.
    expect(body.notes).not.toContain("Pay to start's visits could not be read just now.");
    const ran = await payToStartFor(
      { from: "2026-10-23", to: "2026-10-23" },
      await fetchFacts("2026-10-23", "2026-10-23"),
      reportingDay(new Date())
    );
    expect(ran!.notes).toContain("Pay to start's visits could not be read just now.");
  });

  it("answers a failed read with a generic 500, never a page of zeros", async () => {
    for (const failing of [
      "/rest/v1/prepaid_report_access?",
      "/rest/v1/personal_report?initial_gate_cohort_at",
    ]) {
      clearFactsCache();
      mockFetchAllRows.mockImplementation(async (path: string) =>
        path.startsWith(failing) ? null : respond(path)
      );
      const res = await GET(req());
      expect(res.status, failing).toBe(500);
      expect(await res.json()).toEqual({ error: "Unable to load the funnel and paywall page." });
    }
    clearFactsCache();
    mockFetchAllRows.mockImplementation(async (path: string) => respond(path));
    mockSupabaseFetch.mockResolvedValue(json(null, { status: 500 }));
    expect((await GET(req())).status).toBe(500);
  });
});

describe("Free survey's ad spend (freeAdsOnly)", () => {
  const row = (url: string, cost: number) => ({
    landingPageView: { unexpandedFinalUrl: url },
    segments: { date: "2026-10-23" },
    metrics: { costMicros: String(cost * 1_000_000), clicks: "1", impressions: "10" },
  });
  const scope = {
    assessment: "a",
    source: "all",
    device: "all",
    tier: "all",
    visitor: "all",
    funnel: "free",
  } as const;

  it("is the free survey's when no ad over the page's days landed on its pages", async () => {
    mockAds.mockResolvedValueOnce([row("https://www.loveiq.org/", 12.5)]);
    const free = await freeAdsOnly("2026-10-10", "2026-10-24");
    expect(free).toEqual({ ok: true });
    expect(spendBlocked(scope, free)).toBeNull();
    // Read from the launch at the earliest: no ad could land on its pages before.
    expect(String(mockAds.mock.calls.at(-1)![0])).toContain(
      "BETWEEN '2026-10-22' AND '2026-10-24'"
    );
    // A later range reads its own days only, so an earlier pay-to-start ad never blanks it.
    mockAds.mockResolvedValueOnce([]);
    await freeAdsOnly("2026-11-02", "2026-11-08");
    expect(String(mockAds.mock.calls.at(-1)![0])).toContain(
      "BETWEEN '2026-11-02' AND '2026-11-08'"
    );
  });

  it("stays blank, saying why, when an ad landed on a pay-to-start page or the ads can't be read", async () => {
    mockAds.mockResolvedValueOnce([
      row("https://www.loveiq.org/", 12.5),
      row("https://www.loveiq.org/sexual-archetype/initial", 3),
    ]);
    const some = await freeAdsOnly("2026-10-20", "2026-10-24");
    expect(spendBlocked(scope, some)).toMatch(
      /^Some ads in the days these figures cover landed on pay to start's pages/
    );
    mockAds.mockResolvedValueOnce(null);
    expect(spendBlocked(scope, await freeAdsOnly("2026-10-20", "2026-10-24"))).toMatch(
      /couldn't be read/
    );
    // Before the launch there's nothing to read.
    mockAds.mockClear();
    expect(await freeAdsOnly("2026-10-01", "2026-10-20")).toEqual({ ok: true });
    expect(mockAds).not.toHaveBeenCalled();
    // Without the check, still blank as before.
    expect(spendBlocked(scope)).toMatch(/whole Google Ads account's/);
  });
});

describe("GET: Marcus's Funnel and paywall (19 Nov 2026)", () => {
  const apFactsBodies = () =>
    mockSupabaseFetch.mock.calls
      .filter(([path]) => path === "/rest/v1/rpc/ap_facts")
      .map(([, init]) => String((init as RequestInit | undefined)?.body ?? ""));

  it("keeps the free funnel before the paywall (1–22 Oct) and the €1.99 page's, never pay to start", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = (await res.json()) as FunnelPaywallPayload;
    expect(body.funnels.map((f) => f.key)).toEqual(["after", "gate"]);
    expect(body.funnels[0]).toMatchObject({
      label: "Before the paywall",
      period: "Free report · 1 Oct – 22 Oct 2026",
    });
    expect(body.funnels[1]!.label).toBe("€1.99 after the survey");
    expect(body.notes.filter((n) => /pay[- ]to[- ]start|Pay after the report/i.test(n))).toEqual(
      []
    );
    // The free funnel is read over its own stretch, whatever the range picked.
    expect(apFactsBodies().some((b) => b.includes("2026-10-01") && b.includes("2026-10-22"))).toBe(
      true
    );
    // #11 began on 17 Nov: a range before it says why, and reads none of its rows.
    expect(body.gateTest.arms).toEqual([]);
    expect(body.gateTest.why).toMatch(/^Not running in this range/);
    expect(
      mockFetchAllRows.mock.calls.some(([path]) =>
        String(path).startsWith("/rest/v1/survey_submission?status=eq.completed")
      )
    ).toBe(false);
  });

  it("reads #11 per half from its first day, as AP › Payment does", async () => {
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      path === "/rest/v1/rpc/ap_facts"
        ? json(
            facts({
              subs: [
                sub({ id: 801, day: "2026-11-18", at: "2026-11-18T10:00:00Z" }),
                sub({ id: 802, day: "2026-11-18", at: "2026-11-18T11:00:00Z" }),
              ],
            })
          )
        : path.startsWith("/rest/v1/ap_team_user?")
          ? json(respond(path))
          : json(null, { status: 404 })
    );
    rows["/rest/v1/survey_submission?status=eq.completed"] = [
      { id: 801, session_id: null, utm_tracker: JSON.stringify({ gate_reveal_arm: "control" }) },
      { id: 802, session_id: null, utm_tracker: JSON.stringify({ gate_reveal_arm: "reveal" }) },
    ];
    rows["/rest/v1/personal_report?initial_gate_seen_at"] = [{ survey_submission_id: 802 }];
    const res = await GET(
      new Request(
        "http://localhost/api/admin/ap/pay-to-start?period=custom&from=2026-11-17&to=2026-11-21"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as FunnelPaywallPayload;
    expect(body.gateTest.why).toBeNull();
    expect(body.gateTest.arms.map((a) => [a.arm, a.finishers, a.reached])).toEqual([
      ["control", 1, 0],
      ["reveal", 1, 1],
    ]);
    // Ended without a call on 26 Nov 2026: its readout is in the past tense.
    expect(body.gateTest.verdict).toMatch(/^Ended without a call/);
    expect(body.gateTest.note).toBe("Ended 26 Nov 2026, 20:23 · no call · cut to this range");
  });

  // Eman, 12 Dec 2026: the running Choose your price test on top, read as AP › Payment reads it.
  it("builds the Choose your price tests with AP › Payment's own builder, and #11 only where it ran", async () => {
    const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    const subs = [
      sub({ id: 901, day: "2026-12-11", at: "2026-12-11T22:00:00Z" }),
      sub({
        id: 902,
        day: "2026-12-11",
        at: "2026-12-11T22:30:00Z",
        pays: [[at("2026-12-11T22:40:00Z"), 3.99, "initial"]],
      }),
    ];
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      path === "/rest/v1/rpc/ap_facts"
        ? json(facts({ subs }))
        : path.startsWith("/rest/v1/ap_team_user?")
          ? json(respond(path))
          : json(null, { status: 404 })
    );
    rows["/rest/v1/survey_submission?status=eq.completed"] = [
      { id: 901, utm_tracker: JSON.stringify({ gate_reveal_arm: "choose_199" }) },
      { id: 902, utm_tracker: JSON.stringify({ gate_reveal_arm: "choose_399" }) },
    ];
    rows["/rest/v1/payment?status=eq.succeeded&is_test=is.false&metadata->>gifted=is.null"] = [
      {
        option: "free",
        paid: "2026-12-11T22:10:00Z",
        at: "2026-12-11T22:10:00Z",
        personal_report: { survey_submission_id: 901 },
      },
    ];
    rows["/rest/v1/personal_report?initial_gate_seen_at"] = [
      { survey_submission_id: 901 },
      { survey_submission_id: 902 },
    ];
    const res = await GET(
      new Request(
        "http://localhost/api/admin/ap/pay-to-start?period=custom&from=2026-12-05&to=2026-12-11"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as FunnelPaywallPayload;
    const same = {
      subs: subsIn(await fetchFacts("2026-12-05", "2026-12-11"), ALL),
      rows: rows["/rest/v1/survey_submission?status=eq.completed"] as Array<{
        id: number;
        utm_tracker: string | null;
      }>,
      choices: await readPriceTestChoices("2026-12-05"),
      gateSeen: new Set([901, 902]),
      blocked: null,
      from: "2026-12-05",
      to: "2026-12-11",
    };
    expect(body.pickerTest).toEqual(buildPriceTest(PICKER_TEST, same));
    expect(body.pickerTest.arms.map((a) => [a.arm, a.finishers, a.paid, a.free])).toEqual([
      ["choose_199", 1, 0, 1],
      ["choose_399", 1, 1, 0],
    ]);
    expect(body.priceTest).toEqual(buildPriceTest(PRICE_TEST, same));
    // #11 ended on 26 Nov 2026: a range after it reads none of its halves.
    expect(paths().some((p) => p.includes("select=id,session_id,utm_tracker"))).toBe(false);
    expect(body.gateTest.why).toMatch(/^Not running in this range: the test ran from 17 Nov 2026/);
  });

  it("still loads the page when #11's halves can't be read, and says so in its section", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/survey_submission?status=eq.completed") ? null : respond(path)
    );
    const res = await GET(
      new Request(
        "http://localhost/api/admin/ap/pay-to-start?period=custom&from=2026-11-17&to=2026-11-21"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as FunnelPaywallPayload;
    expect(body.gateTest.why).toBe("Who is in which half could not be read just now.");
    expect(body.funnels.map((f) => f.key)).toEqual(["after", "gate"]);
  });
});

/** The tests' sections, blank: what funnelAndPaywall puts on top, untouched. */
const TESTS = {
  gateTest: { test: "#11", note: "", arms: [], verdict: "", why: "x" },
  pickerTest: { test: "#1015", arms: [], verdict: "", why: "x", note: null },
  priceTest: { test: "#13", arms: [], verdict: "", why: "x", note: null },
};

describe("funnelAndPaywall: the week chart's free line ends where the pre-unlock page's begins", () => {
  it("blanks the free funnel from the gate's first week, keeping the weeks before it", () => {
    const fig = (cac: number | null, cvr: number | null, roas: number | null) => ({
      cac,
      cvr,
      roas,
    });
    const none = fig(null, null, null);
    const week = (from: string, after: ReturnType<typeof fig>, gate: ReturnType<typeof fig>) => ({
      from,
      to: from,
      label: from,
      funnels: { after, full: none, pre: none, gate },
    });
    const current: PtsPayload = {
      range: { from: "2026-10-19", to: "2026-11-08" },
      funnels: [],
      weeks: [
        week("2026-10-19", fig(20, 0.05, 0.2), none),
        // 26 Oct: the page went on on the 27th; a finisher outside its cohort is not "before".
        week("2026-10-26", fig(90, 0.001, 0.01), fig(95, 0.002, 0.02)),
        week("2026-11-02", fig(400, 0.0005, 0.005), fig(50, 0.004, 0.04)),
      ],
      notes: [],
    };
    const out = funnelAndPaywall(current, { ...current, weeks: [] }, TESTS);
    expect(out.weeks.map((w) => w.funnels.after)).toEqual([fig(20, 0.05, 0.2), none, none]);
    expect(out.weeks.map((w) => w.funnels.gate)).toEqual(current.weeks.map((w) => w.funnels.gate));
    // A range wholly before the page keeps every free week.
    const early = { ...current, weeks: [current.weeks[0]!] };
    expect(funnelAndPaywall(early, early, TESTS).weeks[0]!.funnels.after).toEqual(
      fig(20, 0.05, 0.2)
    );
  });
});

describe("funnelAndPaywall: the pre-unlock page's stretch (12 Dec 2026)", () => {
  it("starts it on the page's first day, never before the page existed", () => {
    const gate = {
      key: "gate",
      label: "Pre-unlock page after the survey",
      live: true,
      spend: null,
      clicks: null,
      steps: [],
    } as unknown as PtsPayload["funnels"][number];
    const stretch = (from: string) =>
      funnelAndPaywall(
        { range: { from, to: "2026-12-11" }, funnels: [gate], weeks: [], notes: [] },
        { range: { from, to: "2026-12-11" }, funnels: [], weeks: [], notes: [] },
        TESTS
      ).funnels.find((f) => f.key === "gate")!.period;
    // Twelve months reach back to 21 Mar 2026: the page went on on 27 Oct 2026.
    expect(stretch("2026-03-21")).toBe("Live · 27 Oct – 11 Dec 2026");
    expect(stretch("2026-11-12")).toBe("Live · 12 Nov – 11 Dec 2026");
  });
});

describe("funnelAndPaywall: the notes of both stretches", () => {
  it("keeps the free funnel's own notes, named by its stretch, and drops pay to start's", () => {
    const shell = (notes: string[]): PtsPayload => ({
      range: { from: "2026-11-17", to: "2026-11-21" },
      funnels: [],
      weeks: [],
      notes,
    });
    const out = funnelAndPaywall(
      shell(["Today is still running: its figures are so far, and the ads lag a few hours."]),
      shell([
        "Google Ads could not be read just now.",
        "No ad in this range landed on a pay-to-start page.",
      ]),
      TESTS
    );
    expect(out.notes).toEqual([
      "Today is still running: its figures are so far, and the ads lag a few hours.",
      "Before the paywall (1 Oct – 22 Oct 2026): Google Ads could not be read just now.",
    ]);
  });
});
