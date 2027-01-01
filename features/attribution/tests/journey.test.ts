import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();

vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: Parameters<typeof mockSupabaseFetch>) => mockSupabaseFetch(...args),
}));

import { buildSubmissionJourney, journeyFromPurchase } from "@features/attribution/server/journey";
import { buildJourneyMessage } from "@features/attribution/server/slack-journey";
import {
  CONSENT_TERMS_VERSION,
  CONSENT_TERMS_VERSION_SURVEY_2,
} from "@features/survey/server/server";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";
// The grant's own constant: journey.ts keeps a copy (an import would be circular), and a
// renamed source would otherwise read every feedback grant as a "€0 code".
import { UNLOCK_FEEDBACK_SOURCE } from "@features/unlock-feedback/server/grant";
import { INITIAL_UNLOCK_GIFT } from "@features/report/logic/initialUnlockGate";

function ok(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response;
}

const SUBMISSION = {
  id: 1296,
  session_id: "sess-1",
  start_date_time: "2026-08-24T10:00:00.000Z",
  created_date_time: "2026-08-24T10:12:00.000Z",
  status: "completed",
  duration_ms: 720_000,
  utm_tracker: JSON.stringify({
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "spring",
    // must never be echoed anywhere — invite links base64 the referrer's email here
    utm_content: "cmVmZXJyZXJAZXhhbXBsZS5jb20=",
    landing_variant: "white_prev",
    survey_variant: "dark",
  }),
  app_user: { email: "eman@example.com", first_name: "Eman" },
};

const QUOTE_PURCHASED = {
  plan: "core",
  experiment_group: "B",
  base_price_bucket: "B",
  forced_paywall_arm: "treatment",
  device_type: "iOS",
  country_tier: "tier_2",
  current_price: 39,
  currency: "eur",
  purchased_at: "2026-08-24T10:30:00.000Z",
  checkout_started_at: "2026-08-24T10:28:00.000Z",
};

/** Route each PostgREST path to its fixture. */
function route(handlers: {
  sub?: unknown;
  quotes?: unknown;
  events?: unknown;
  reportSessions?: unknown;
  payments?: unknown;
  reports?: unknown;
  returns?: unknown;
  /** The price page's pay-button clicks, newest first as queried. */
  gateClicks?: unknown;
}) {
  mockSupabaseFetch.mockImplementation(async (path: string) => {
    if (path.includes("/survey_submission?")) return ok(handlers.sub ?? [SUBMISSION]);
    if (path.includes("/report_price_quote?")) return ok(handlers.quotes ?? []);
    if (path.includes("event_type=eq.email_return")) return ok(handlers.returns ?? []);
    if (path.includes("event_type=eq.initial_gate_cta_click")) return ok(handlers.gateClicks ?? []);
    if (path.includes("/analytics_event?")) return ok(handlers.events ?? []);
    if (path.includes("/personal_report?")) return ok(handlers.reports ?? []);
    if (path.includes("/report_session?")) return ok(handlers.reportSessions ?? []);
    if (path.includes("/payment?")) return ok(handlers.payments ?? []);
    throw new Error(`unexpected path: ${path}`);
  });
}

/** The query sent for one source — a mock answers any select, so the shape is asserted. */
const queryFor = (source: string) =>
  mockSupabaseFetch.mock.calls.map((c) => String(c[0])).find((p) => p.includes(source));

describe("buildSubmissionJourney", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns null when the submission does not exist", async () => {
    route({ sub: [] });
    expect(await buildSubmissionJourney(999)).toBeNull();
  });

  it("reads all four arms, preserving white_prev", async () => {
    route({ quotes: [QUOTE_PURCHASED] });
    const j = await buildSubmissionJourney(1296);
    expect(j?.arms).toEqual({
      landing: "white_prev",
      survey: "dark",
      pricing: "B",
      paywall: "treatment",
    });
  });

  // The State of Desire tick, off its consent stamp, so a message rebuilt on a later step
  // (no options then) still says it. Mark sends the code from that line.
  it("reads the State of Desire tick off the row, for every rebuild", async () => {
    route({ sub: [{ ...SUBMISSION, state_of_desire_opt_in_at: "2026-08-24T10:12:00.500Z" }] });
    const journey = await buildSubmissionJourney(1296);
    expect(queryFor("/survey_submission?")).toContain("state_of_desire_opt_in_at");
    expect(journey?.stateOfDesireTicked).toBe(true);
    const section = buildJourneyMessage(journey!, {
      kind: "survey_completed",
      questionCount: 61,
    }).blocks.find((b) => b.type === "section") as { text: { text: string } };
    expect(section.text.text).toContain("State of Desire: *ticked* (send the study)");
  });

  it("carries no tick when the row has none", async () => {
    route({ sub: [{ ...SUBMISSION, state_of_desire_opt_in_at: null }] });
    expect(await buildSubmissionJourney(1296)).not.toHaveProperty("stateOfDesireTicked");
  });

  // Survey 2.0's count, off the terms its run agreed to, so a message rebuilt on a later step
  // still counts its 61 questions.
  it("knows a Survey 2.0 run by the terms it agreed to, for every rebuild", async () => {
    route({ sub: [{ ...SUBMISSION, terms_version: CONSENT_TERMS_VERSION_SURVEY_2 }] });
    const journey = await buildSubmissionJourney(1296);
    expect(queryFor("/survey_submission?")).toContain("terms_version");
    expect(journey?.survey2).toBe(true);
    route({ sub: [{ ...SUBMISSION, terms_version: CONSENT_TERMS_VERSION }] });
    expect(await buildSubmissionJourney(1296)).not.toHaveProperty("survey2");
  });

  // The test of Survey 2.0's last questions: the version a run was asked is on its submission
  // (details_arm), so a rebuilt message counts its version's screens.
  it("reads the version the run was asked off the row, for every rebuild", async () => {
    const run = { ...SUBMISSION, terms_version: CONSENT_TERMS_VERSION_SURVEY_2 };
    route({ sub: [{ ...run, details_arm: "b" }] });
    const journey = await buildSubmissionJourney(1296);
    expect(queryFor("/survey_submission?")).toContain("details_arm");
    expect(journey?.details).toBe("b");
    for (const none of [null, "c"]) {
      route({ sub: [{ ...run, details_arm: none }] });
      expect(await buildSubmissionJourney(1296)).not.toHaveProperty("details");
    }
  });

  it("fetches its eight sources concurrently, not sequentially", async () => {
    route({ quotes: [QUOTE_PURCHASED] });
    await buildSubmissionJourney(1296);
    // One call per source, issued in one Promise.all wave. report_session is
    // the server-side proof that the report was opened; payment says whether
    // any money changed hands; personal_report holds the EUR 1.99 gate's
    // cohort stamp, and the email returns and the price page's pay clicks are
    // analytics rows of their own.
    expect(mockSupabaseFetch).toHaveBeenCalledTimes(8);
  });

  it("masks the email and never exposes the raw address", async () => {
    route({ quotes: [QUOTE_PURCHASED] });
    const j = await buildSubmissionJourney(1296);
    expect(j?.emailMasked).toBe("e***@example.com");
    expect(JSON.stringify(j)).not.toContain("eman@example.com");
  });

  it("PRIVACY: carries no answer content, no scoring detail, and no utm_content", async () => {
    // The Article 9 boundary. This journey is bound for Slack; it must describe
    // behaviour, never what the person said about their sex life. utm_content is
    // excluded separately because invite links base64 a referrer's email into it.
    route({ quotes: [QUOTE_PURCHASED] });
    const serialized = JSON.stringify(await buildSubmissionJourney(1296));
    expect(serialized).not.toContain("cmVmZXJyZXJAZXhhbXBsZS5jb20=");
    expect(serialized).not.toContain("utm_content");
    for (const forbidden of ["answer", "percentages", "raw_scores", "archetype", "scoring"]) {
      expect(serialized.toLowerCase()).not.toContain(forbidden);
    }
  });

  it("reports money and derived timings for a purchase", async () => {
    route({ quotes: [QUOTE_PURCHASED] });
    const j = await buildSubmissionJourney(1296);
    expect(j?.money).toEqual({ plan: "core", amount: 39, currency: "EUR" });
    expect(j?.timings.msToPurchase).toBe(18 * 60_000); // 10:12 → 10:30
    expect(j?.timings.msCheckoutHesitation).toBe(2 * 60_000); // 10:28 → 10:30
    expect(j?.timings.durationMs).toBe(720_000);
  });

  it("reports no money when nothing was purchased, but still reports the arms", async () => {
    const unpurchased = { ...QUOTE_PURCHASED, purchased_at: null, checkout_started_at: null };
    route({ quotes: [unpurchased] });
    const j = await buildSubmissionJourney(1296);
    expect(j?.money).toBeNull();
    expect(j?.timings.msToPurchase).toBeNull();
    expect(j?.arms.pricing).toBe("B");
  });

  it("falls back to base_price_bucket for a legacy quote with no experiment_group", async () => {
    route({ quotes: [{ ...QUOTE_PURCHASED, experiment_group: null, base_price_bucket: "C" }] });
    expect((await buildSubmissionJourney(1296))?.arms.pricing).toBe("C");
  });

  it("prefers the purchased quote when several plans were quoted", async () => {
    route({
      quotes: [
        { ...QUOTE_PURCHASED, plan: "full_report", current_price: 29, purchased_at: null },
        { ...QUOTE_PURCHASED, plan: "all_reports", current_price: 49 },
      ],
    });
    const j = await buildSubmissionJourney(1296);
    expect(j?.money?.plan).toBe("all_reports");
    expect(j?.quoteCount).toBe(2);
  });

  it("classifies traffic from the stored tracker", async () => {
    route({ quotes: [QUOTE_PURCHASED] });
    const j = await buildSubmissionJourney(1296);
    expect(j?.traffic).toEqual({
      bucket: "Paid",
      source: "google",
      medium: "cpc",
      campaign: "spring",
      isGoogleAds: false,
      keyword: null,
      matchType: null,
      network: null,
      // AP-Analytics' channel: google + cpc with no click id is still Google Ads there.
      channel: "google_ads",
      referrerHost: null,
    });
  });

  it("surfaces consent-gated milestones when present", async () => {
    route({
      quotes: [QUOTE_PURCHASED],
      events: [
        { event_type: "report_viewed", event_time: "2026-08-24T10:15:00.000Z" },
        { event_type: "paywall_initiated", event_time: "2026-08-24T10:20:00.000Z" },
        { event_type: "report_viewed", event_time: "2026-08-24T10:40:00.000Z" },
      ],
    });
    const j = await buildSubmissionJourney(1296);
    // first occurrence wins
    expect(j?.milestones.reportViewedAt).toBe("2026-08-24T10:15:00.000Z");
    expect(j?.milestones.paywallInitiatedAt).toBe("2026-08-24T10:20:00.000Z");
  });

  /**
   * `report_viewed` in analytics_event is consent-gated and missed 45% of real
   * opens on production (104 of 189 over 2026-08-25 → 09-05), so a reader who
   * declined analytics looked like they never opened their report and every
   * timing derived from it came back blank. `report_session` is written by the
   * report route itself and cannot be suppressed.
   */
  describe("report-open milestone", () => {
    it("uses report_session when the consent-gated event never fired", async () => {
      route({
        quotes: [QUOTE_PURCHASED],
        events: [{ event_type: "paywall_initiated", event_time: "2026-08-24T10:20:00.000Z" }],
        reportSessions: [{ started_at: "2026-08-24T10:14:00.000Z" }],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.reportViewedAt).toBe("2026-08-24T10:14:00.000Z");
    });

    it("takes whichever source saw the open first", async () => {
      route({
        quotes: [QUOTE_PURCHASED],
        events: [{ event_type: "report_viewed", event_time: "2026-08-24T10:15:00.000Z" }],
        reportSessions: [{ started_at: "2026-08-24T10:14:00.000Z" }],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.reportViewedAt).toBe("2026-08-24T10:14:00.000Z");
    });

    it("keeps the consent-gated event as a fallback for rows predating report_session", async () => {
      route({
        quotes: [QUOTE_PURCHASED],
        events: [{ event_type: "report_viewed", event_time: "2026-08-24T10:15:00.000Z" }],
        reportSessions: [],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.reportViewedAt).toBe("2026-08-24T10:15:00.000Z");
    });

    // Google's ad bot opens readers' report links days later. Its rows stay in report_session,
    // which AP-Analytics filters itself, but they are not the reader's open.
    const CRAWLER_VISIT = {
      started_at: "2026-08-24T10:13:00.000Z",
      ended_at: "2026-08-24T10:19:00.000Z",
      user_agent: "AdsBot-Google (+http://www.google.com/adsbot.html)",
    };

    it("takes no crawler's visit for the reader's open, nor its time for reading", async () => {
      route({ reportSessions: [CRAWLER_VISIT] });
      const j = await buildSubmissionJourney(1296);
      expect(queryFor("/report_session?")).toContain("user_agent");
      expect(j?.milestones.reportViewedAt).toBeNull();
      expect(j?.timings.reportDwellMs).toBeNull();
    });

    it("dates the open from the reader's own visit when a crawler came first", async () => {
      route({
        reportSessions: [
          CRAWLER_VISIT,
          { started_at: "2026-08-24T10:40:00.000Z", ended_at: null, user_agent: null },
        ],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.reportViewedAt).toBe("2026-08-24T10:40:00.000Z");
    });

    it("is null only when neither source saw an open", async () => {
      route({ quotes: [QUOTE_PURCHASED], events: [], reportSessions: [] });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.reportViewedAt).toBeNull();
    });
  });

  /**
   * Report 3.0 stamps `paywall_reached_at` server-side when the reader first meets
   * an offer, usually the first offer card scrolling into view; `paywall_initiated`
   * fires only when the pop-up or a lock tap opens the paywall, and only with
   * analytics consent. Reading the event alone left "Paywall hit" red for readers
   * the server saw reach it.
   */
  describe("paywall milestone", () => {
    const stamped = (at: string) => [{ ...QUOTE_PURCHASED, paywall_reached_at: at }];

    it("uses the server stamp when the event never fired", async () => {
      route({ quotes: stamped("2026-08-24T10:18:00.000Z"), events: [] });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.paywallInitiatedAt).toBe("2026-08-24T10:18:00.000Z");
    });

    it.each([
      ["the stamp", "2026-08-24T10:18:00.000Z", "2026-08-24T10:18:00.000Z"],
      ["the event", "2026-08-24T10:25:00.000Z", "2026-08-24T10:20:00.000Z"],
    ])("takes whichever saw the paywall first — here %s", async (_label, stamp, expected) => {
      route({
        quotes: stamped(stamp),
        events: [{ event_type: "paywall_initiated", event_time: "2026-08-24T10:20:00.000Z" }],
      });
      expect((await buildSubmissionJourney(1296))?.milestones.paywallInitiatedAt).toBe(expected);
    });

    it("asks for the stamp", async () => {
      route({});
      await buildSubmissionJourney(1296);
      expect(queryFor("/report_price_quote?")).toContain("paywall_reached_at");
    });
  });

  /**
   * `purchased_at` is stamped for a 100% coupon and a staff test alike, and 9 of
   * the 12 messages ever to reach "Paid" (by 2026-10-06) took no money. Only the
   * payment rows know — and, as with the digest's `quote_purchase_is_test`, a
   * missing row is never evidence of a test.
   */
  describe("whether money changed hands", () => {
    it.each([
      ["a €0 coupon", [{ amount: 0, is_test: false }], true],
      ["a staff test at full price", [{ amount: 39, is_test: true }], true],
      [
        "a coupon and a test",
        [
          { amount: 0, is_test: false },
          { amount: 39, is_test: true },
        ],
        true,
      ],
      ["a real sale", [{ amount: 39, is_test: false }], false],
      ["a real sale sent as a string", [{ amount: "39.00", is_test: false }], false],
      [
        "a real sale beside a comp",
        [
          { amount: 0, is_test: false },
          { amount: 39, is_test: false },
        ],
        false,
      ],
      ["no payment row at all", [], false],
    ])("%s", async (_label, payments, expected) => {
      route({ quotes: [QUOTE_PURCHASED], payments });
      expect((await buildSubmissionJourney(1296))?.noMoneyTaken).toBe(expected);
    });

    it("asks for this submission's succeeded payments, test rows included", async () => {
      route({});
      await buildSubmissionJourney(1296);
      const query = queryFor("/payment?");
      expect(query).toContain("personal_report!fk_payment_personal_report!inner(");
      expect(query).toContain("personal_report.survey_submission_id=eq.1296");
      expect(query).toContain("status=eq.succeeded");
      expect(query).toContain("is_test");
      expect(query).not.toContain("is_test=is.false");
    });
  });

  describe("pay to start (paid before the survey)", () => {
    const PAID_BEFORE = {
      amount: 29,
      is_test: false,
      payment_date_time: "2026-08-24T09:50:00.000Z",
      currency: "EUR",
      metadata: { journey: "pay_to_start", plan: "full_report" },
    };

    it("takes the purchase from its payment row, which has no quote", async () => {
      route({ payments: [PAID_BEFORE] });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.milestones.purchasedAt).toBe("2026-08-24T09:50:00.000Z");
      expect(journey?.money).toEqual({ plan: "full_report", amount: 29, currency: "EUR" });
      expect(journey?.payToStart).toBe(true);
      // Paid before the survey ended: no negative time to purchase.
      expect(journey?.timings.msToPurchase).toBeNull();
    });

    it("knows which page they paid on, also after a later upgrade on the report", async () => {
      route({
        quotes: [QUOTE_PURCHASED],
        payments: [
          {
            ...PAID_BEFORE,
            amount: 1.99,
            metadata: { journey: "pay_to_start", plan: "initial", offer: "pre" },
          },
        ],
      });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.payToStartOffer).toBe("pre");
    });

    it("knows the journey from the tracker's label before any payment row", async () => {
      route({
        sub: [
          {
            ...SUBMISSION,
            utm_tracker: JSON.stringify({ utm_source: "google", journey: "pay_to_start" }),
          },
        ],
      });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.payToStart).toBe(true);
      expect(journey?.milestones.purchasedAt).toBeNull();
    });

    it("leaves every other submission as it was", async () => {
      route({ payments: [{ ...PAID_BEFORE, metadata: { plan: "full_report" } }] });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.milestones.purchasedAt).toBeNull();
      expect(journey?.money).toBeNull();
      expect(journey).not.toHaveProperty("payToStart");
    });

    it("prefers a purchased quote when there is one", async () => {
      route({ quotes: [QUOTE_PURCHASED], payments: [PAID_BEFORE] });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.milestones.purchasedAt).toBe(QUOTE_PURCHASED.purchased_at);
    });

    it("asks for the payment's date, currency and metadata", async () => {
      route({});
      await buildSubmissionJourney(1296);
      expect(queryFor("/payment?")).toContain("payment_date_time,currency,metadata");
    });

    // None of the four buyers on production on 5 Nov carried a tracker: pay to start is read
    // off its own payment row, also after a later purchase on the report took the quote.
    it.each([
      ["before anything else was bought", []],
      ["after a full report bought on the report", [QUOTE_PURCHASED]],
    ])("knows a buyer with no tracker paid to start, %s", async (_when, quotes) => {
      route({
        sub: [{ ...SUBMISSION, utm_tracker: null }],
        quotes,
        payments: [
          { ...PAID_BEFORE, amount: 0, metadata: { journey: "pay_to_start", offer: "full" } },
        ],
      });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.payToStart).toBe(true);
      expect(journey?.payToStartOffer).toBe("full");
      const section = buildJourneyMessage(journey!, {
        kind: "survey_completed",
        questionCount: 61,
      }).blocks.find((b) => b.type === "section") as { text: { text: string } };
      expect(section.text.text).toContain("Funnel: *Pay to start · €29.99*  |  *Free* (€0 code)");
      expect(section.text.text).toContain(
        "Landing page design: *Pay to start (/sexual-archetype)*"
      );
    });

    it("reads a June row with no offer as the full offer, as every other reader does", async () => {
      route({ payments: [PAID_BEFORE] });
      expect((await buildSubmissionJourney(1296))?.payToStartOffer).toBe("full");
    });

    it("names no offer for a survey no pay-to-start payment claimed", async () => {
      route({ payments: [{ ...PAID_BEFORE, metadata: { plan: "initial" } }] });
      expect(await buildSubmissionJourney(1296)).not.toHaveProperty("payToStartOffer");
    });
  });

  /**
   * The #incoming-surveys rework (sync 3/4 Nov): the funnel, Free or Paid with the price
   * actually paid, and the email links a reader came back through.
   */
  describe("funnel, money and returns", () => {
    const pay = (amount: number | string, metadata: Record<string, unknown> = {}, over = {}) => ({
      amount,
      is_test: false,
      payment_date_time: "2026-11-02T10:00:00.000Z",
      currency: "eur",
      metadata,
      ...over,
    });

    // The survey was submitted at 10:12:00 (SUBMISSION.created_date_time).
    it.each([
      ["by its own submit", "2026-08-24T10:12:01.000Z", true],
      ["a moment before the row's own time", "2026-08-24T10:11:30.000Z", true],
      ["within the hour", "2026-08-24T11:11:59.000Z", true],
      // AP: the old-user campaign stamps reports long after their survey, and those
      // readers came in through pay after the report.
      ["an hour later", "2026-08-24T11:12:00.000Z", false],
      ["months later", "2026-11-02T09:00:00.000Z", false],
      ["before the survey", "2026-08-24T10:10:00.000Z", false],
    ])("counts the EUR 1.99 gate's cohort stamped %s as AP does", async (_when, at, inCohort) => {
      route({ reports: [{ initial_gate_cohort_at: at }] });
      expect((await buildSubmissionJourney(1296))?.gateCohort).toBe(inCohort);
    });

    it("asks for the cohort stamp, and reads none as no cohort", async () => {
      route({ reports: [{ initial_gate_cohort_at: null }] });
      expect((await buildSubmissionJourney(1296))?.gateCohort).toBe(false);
      expect(queryFor("/personal_report?")).toContain(
        "survey_submission_id=eq.1296&select=initial_gate_cohort_at"
      );
      route({});
      expect((await buildSubmissionJourney(1296))?.gateCohort).toBe(false);
    });

    // Mark, 17 Nov: the 50/50 of the EUR 1.99 page in #incoming-surveys. Off the row, so a
    // message rebuilt on a later step (report opened, paid) still names the half.
    it("reads the EUR 1.99 page's half off the survey's stamp, for every rebuild", async () => {
      const tracker = JSON.parse(SUBMISSION.utm_tracker) as Record<string, unknown>;
      route({
        sub: [
          { ...SUBMISSION, utm_tracker: JSON.stringify({ ...tracker, gate_reveal_arm: "reveal" }) },
        ],
        reports: [{ initial_gate_cohort_at: "2026-08-24T10:12:01.000Z" }],
      });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.gateRevealArm).toBe("reveal");
      const section = buildJourneyMessage(journey!, {
        kind: "survey_completed",
        questionCount: 61,
      }).blocks.find((b) => b.type === "section") as { text: { text: string } };
      expect(section.text.text).toContain("€1.99 page: *Core Archetype shown* (new page)");
    });

    it("carries no half when the survey stamped none", async () => {
      route({ reports: [{ initial_gate_cohort_at: "2026-08-24T10:12:01.000Z" }] });
      expect(await buildSubmissionJourney(1296)).not.toHaveProperty("gateRevealArm");
    });

    // With when each was paid: a reactivation post says whether it came before the visit.
    it("lists every payment that took money, oldest first, with its time, and none that did not", async () => {
      route({
        payments: [
          pay("1.99", { plan: "initial", unlockSource: "report_gate" }),
          pay(19.99, { plan: "full_report" }, { payment_date_time: "2026-11-03T10:00:00.000Z" }),
          pay(29.99, {}, { is_test: true }),
          pay(0, { gifted: "e07" }),
        ],
      });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.paid).toEqual([
        { amount: 1.99, currency: "EUR", at: "2026-11-02T10:00:00.000Z" },
        { amount: 19.99, currency: "EUR", at: "2026-11-03T10:00:00.000Z" },
      ]);
      // Paid is the answer; the EUR 0 rows are no reason to say Free.
      expect(journey?.freeUnlocks).toEqual([]);
      expect(queryFor("/payment?")).toContain("&order=payment_date_time.asc");
    });

    it.each([
      ["E07's gift", pay(0, { plan: "initial", gifted: "e07" }), "gift"],
      ["the unlock-feedback grant", pay(0, { source: UNLOCK_FEEDBACK_SOURCE }), "feedback"],
      ["a 100% code", pay(0, { plan: "initial", unlockSource: "report_gate" }), "code"],
      [
        "EUR 0 chosen on Choose your price",
        pay(0, { plan: "initial", unlockSource: "report_gate", priceOption: "free" }),
        "chosen",
      ],
      ["the team's own purchase", pay(29.99, {}, { is_test: true }), "test"],
    ])("says what a free unlock was: %s", async (_label, payment, kind) => {
      route({ payments: [payment] });
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.paid).toEqual([]);
      expect(journey?.freeUnlocks).toEqual([kind]);
    });

    it("has nothing to say about money before any payment", async () => {
      route({});
      const journey = await buildSubmissionJourney(1296);
      expect(journey?.paid).toEqual([]);
      expect(journey?.freeUnlocks).toEqual([]);
    });

    /**
     * AP-Analytics' rule for a return (fetchReportReturns): a visit more than 30 minutes after
     * the reader's first. Every report link we mail carries from=email, so the report-ready
     * email's first open is an email arrival and no return (8% of first opens in 30 days).
     */
    it.each([
      ["the first open itself, from the report-ready email", "2026-08-24T10:30:00.000Z", false],
      ["a click within the half hour", "2026-08-24T10:59:59.000Z", false],
      ["exactly half an hour later", "2026-08-24T11:00:00.000Z", false],
      ["a visit after the half hour", "2026-08-24T11:00:01.000Z", true],
    ])("counts as a return only after the first visit: %s", async (_label, at, counted) => {
      route({
        reportSessions: [{ started_at: "2026-08-24T10:30:00.000Z", ended_at: null }],
        returns: [{ event_time: at, metadata: { campaign: "report_ready" } }],
      });
      expect((await buildSubmissionJourney(1296))?.emailReturns).toEqual(
        counted ? [{ campaign: "report_ready", at }] : []
      );
    });

    it("takes the first visit from any report-page event, the EUR 1.99 page's too", async () => {
      // A gated reader writes no report_session; their first visit is the gate's own event.
      route({
        events: [{ event_type: "initial_gate_viewed", event_time: "2026-08-24T10:20:00.000Z" }],
        returns: [
          { event_time: "2026-08-24T10:20:01.000Z", metadata: { campaign: "report_ready" } },
          { event_time: "2026-08-25T08:00:00.000Z", metadata: { campaign: "initial_gift" } },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.emailReturns).toEqual([
        { campaign: "initial_gift", at: "2026-08-25T08:00:00.000Z" },
      ]);
    });

    it("collects the email returns, the feedback answer's among them, in time order", async () => {
      route({
        returns: [
          { event_time: "2026-11-03T08:00:00.000Z", metadata: { campaign: "72h_no_unlock" } },
          { event_time: "2026-11-05T08:00:00.000Z", metadata: { campaign: 42 } },
        ],
        payments: [
          pay(0, { source: UNLOCK_FEEDBACK_SOURCE }, { payment_date_time: "2026-11-04T08:00:00Z" }),
        ],
      });
      expect((await buildSubmissionJourney(1296))?.emailReturns).toEqual([
        { campaign: "72h_no_unlock", at: "2026-11-03T08:00:00.000Z" },
        { campaign: "unlock_feedback", at: "2026-11-04T08:00:00Z" },
        // A campaign that is no string is no name: an untagged email link.
        { campaign: null, at: "2026-11-05T08:00:00.000Z" },
      ]);
      expect(queryFor("event_type=eq.email_return")).toContain(
        "survey_submission_id=eq.1296&event_type=eq.email_return&select=event_time,metadata"
      );
    });
  });

  it("marks a staff submission internal, without carrying the address", async () => {
    delete process.env.ADMIN_TEST_EMAIL_REGEX;
    __resetStaffEmailRegexForTests();
    route({
      sub: [{ ...SUBMISSION, app_user: { ...SUBMISSION.app_user, email: "qa@loveiq.org" } }],
    });
    const j = await buildSubmissionJourney(1296);
    expect(j?.internal).toBe(true);
    expect(JSON.stringify(j)).not.toContain("qa@loveiq.org");

    route({});
    expect((await buildSubmissionJourney(1296))?.internal).toBe(false);
  });

  // The by-hand redraw may draw a card further back, so it must never see half an answer.
  it("throws when any one source fails and the caller is strict", async () => {
    route({});
    await buildSubmissionJourney(1296);
    const answer = mockSupabaseFetch.getMockImplementation()!;
    for (const failing of mockSupabaseFetch.mock.calls.map((c) => String(c[0]))) {
      mockSupabaseFetch.mockImplementation(async (path: string) =>
        path === failing ? ({ ok: false, status: 500 } as Response) : answer(path)
      );
      await expect(buildSubmissionJourney(1296, { strict: true }), failing).rejects.toThrow();
    }
  });

  it("still returns a journey when a source fails, rather than throwing", async () => {
    // A slow or broken table must not stop the Slack notification going out.
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (path.includes("/survey_submission?")) return ok([SUBMISSION]);
      if (path.includes("/report_price_quote?")) return { ok: false, status: 500 } as Response;
      throw new Error("analytics exploded");
    });
    const j = await buildSubmissionJourney(1296);
    expect(j?.arms.landing).toBe("white_prev"); // from the submission, still there
    expect(j?.arms.pricing).toBeNull(); // quote source degraded to absent
    expect(j?.money).toBeNull();
    expect(j?.milestones.reportViewedAt).toBeNull();
  });

  it("never reports a negative interval from clock skew", async () => {
    route({
      quotes: [{ ...QUOTE_PURCHASED, purchased_at: "2026-08-24T09:00:00.000Z" }],
    });
    // purchase timestamped BEFORE completion — report nothing, not "-72 min"
    expect((await buildSubmissionJourney(1296))?.timings.msToPurchase).toBeNull();
  });

  /**
   * The dwell is MEASURED from the reader's own event stream, anchored on the
   * report open — not read off the furthest milestone crossed, which is what
   * made 79% of live Slack messages say "1+ min" whatever the reader did.
   *
   * Rows arrive deliberately out of order in the first test: the query asks for
   * newest-first so that PostgREST's 1,000-row cap truncates the OLDEST end
   * rather than the tail, and this is the only place the headline number is
   * computed — everything downstream mocks it.
   */
  describe("measured report dwell", () => {
    const at = (t: string) => `2026-08-24T${t}.000Z`;

    describe("since a reactivation (dwellSince)", () => {
      /**
       * #report-reactivations' "Report time spent": this visit, not the lifetime. The
       * reader read ten minutes on the day of the survey, then came back at 10:40.
       */
      const FIRST_DAY = [
        { event_type: "report_viewed", event_time: at("10:20:00") },
        { event_type: "report_engagement_10min", event_time: at("10:30:00") },
      ];

      it("is absent unless asked for", async () => {
        route({ events: FIRST_DAY });
        expect((await buildSubmissionJourney(1296))?.timings).not.toHaveProperty("dwellSinceMs");
      });

      it("leaves out the first visit's heartbeats and closed sessions", async () => {
        route({
          events: FIRST_DAY,
          reportSessions: [{ started_at: at("10:20:00"), ended_at: at("10:31:00") }],
        });
        const j = await buildSubmissionJourney(1296, { dwellSince: at("10:40:00") });
        // The lifetime still counts them; the visit has nothing yet.
        expect(j?.timings.reportDwellMs).toBe(660_000);
        expect(j?.timings.dwellSinceMs).toBeNull();
      });

      it("measures the visit that came back, its own session close included", async () => {
        route({
          events: [
            ...FIRST_DAY,
            { event_type: "scroll_depth_50", event_time: at("10:42:00") },
            { event_type: "report_engagement_1min", event_time: at("10:41:00") },
          ],
          // Its row was written a moment before the return was noted.
          reportSessions: [
            { started_at: at("10:20:00"), ended_at: at("10:31:00") },
            { started_at: at("10:39:59"), ended_at: at("10:44:00") },
          ],
        });
        const j = await buildSubmissionJourney(1296, { dwellSince: at("10:40:00") });
        // From the visit's own open, a second before the return was stamped, to its close.
        expect(j?.timings.dwellSinceMs).toBe(241_000);
      });

      it("knows when the reader last read before the visit: the newest minute of either kind", async () => {
        route({
          events: [
            { event_type: "report_engagement_1min", event_time: at("10:21:00") },
            { event_type: "report_active_1min", event_time: at("10:25:00") },
            // This visit's own minute is no earlier read.
            { event_type: "report_engagement_1min", event_time: at("10:41:00") },
          ],
        });
        const j = await buildSubmissionJourney(1296, { dwellSince: at("10:40:00") });
        expect(j?.timings.lastReadAt).toBe(at("10:25:00"));
      });

      it("has no last read when they never read a minute before the visit", async () => {
        route({ events: [{ event_type: "report_viewed", event_time: at("10:20:00") }] });
        const j = await buildSubmissionJourney(1296, { dwellSince: at("10:40:00") });
        expect(j?.timings.lastReadAt).toBeNull();
      });

      it("leaves the last read out unless a visit is asked for", async () => {
        route({ events: FIRST_DAY });
        expect((await buildSubmissionJourney(1296))?.timings).not.toHaveProperty("lastReadAt");
      });

      it("starts at the report, not at the click that came minutes before it", async () => {
        // Clicked an email at 10:40, opened the report at 11:00, left at 11:03.
        route({
          events: [...FIRST_DAY, { event_type: "report_viewed", event_time: at("11:00:00") }],
          reportSessions: [{ started_at: at("11:00:00"), ended_at: at("11:03:00") }],
        });
        const j = await buildSubmissionJourney(1296, { dwellSince: at("10:40:00") });
        expect(j?.timings.dwellSinceMs).toBe(180_000);
      });
    });

    it("spans the open to the last thing they did, whatever order the rows arrive in", async () => {
      route({
        events: [
          { event_type: "scroll_depth_75", event_time: at("10:25:00") },
          { event_type: "report_viewed", event_time: at("10:20:00") },
          { event_type: "paywall_dismissed", event_time: at("10:29:26") },
          { event_type: "report_engagement_1min", event_time: at("10:21:00") },
        ],
      });
      // 10:20:00 → 10:29:26 — the shape of submission #2113, which read "1+ min"
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(566_000);
    });

    it("counts a quiet reader by their heartbeats alone", async () => {
      // No scrolls, no clicks: the 1/5/10-minute milestones are the only
      // evidence that time passed, which is why they stay in the stream.
      route({
        events: [
          { event_type: "report_viewed", event_time: at("10:20:00") },
          { event_type: "report_engagement_1min", event_time: at("10:21:00") },
          { event_type: "report_engagement_5min", event_time: at("10:25:00") },
          { event_type: "report_engagement_10min", event_time: at("10:30:00") },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(600_000);
    });

    it("anchors on report_session when consent withheld report_viewed", async () => {
      // The server-side open is not consent-gated; the events are. A reader who
      // granted consent late still gets measured from the real open.
      route({
        reportSessions: [{ started_at: at("10:20:00") }],
        events: [{ event_type: "scroll_depth_50", event_time: at("10:23:00") }],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(180_000);
    });

    it("is null when only the open was recorded, never zero", async () => {
      route({ events: [{ event_type: "report_viewed", event_time: at("10:20:00") }] });
      const j = await buildSubmissionJourney(1296);
      // One timestamp proves they opened it and says nothing about how long they
      // stayed. These events are consent-gated, so a reader who declined
      // analytics must not be rendered as a zero-second visit.
      expect(j?.timings.reportDwellMs).toBeNull();
      // and the widened query must not have disturbed the milestones it shares with
      expect(j?.milestones.reportViewedAt).toBe(at("10:20:00"));
    });

    it("is null when nothing recorded the open at all", async () => {
      route({ events: [{ event_type: "rage_click", event_time: at("10:21:00") }] });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBeNull();
    });

    /**
     * A milestone carries a DURATION, not a timestamp: a `report_engagement_1min`
     * row asserts sixty seconds of ACTIVE time, which is not sixty seconds of
     * wall clock. This is submission #2108 — opened 10:21:47, two events by
     * 10:21:49, then the one-minute milestone 49 minutes later because the tab
     * sat in the background and the timer only counts visible seconds.
     *
     * Measuring the span alone calls that a two-second visit and prints an em
     * dash, which is strictly WORSE than the "1+ min" it replaced. Taking the
     * larger of the two is what makes the new line unable to print less than the
     * old one did.
     */
    it("credits a backgrounded tab with the minute its milestone proves", async () => {
      route({
        events: [
          { event_type: "report_viewed", event_time: at("10:21:47") },
          { event_type: "locked_card_price_shown", event_time: at("10:21:49") },
          { event_type: "report_engagement_1min", event_time: at("11:10:42") },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(60_000);
    });

    it("still counts a milestone when the open itself was never recorded", async () => {
      route({ events: [{ event_type: "report_engagement_5min", event_time: at("10:25:00") }] });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(300_000);
    });

    /**
     * A CLOSED session is exempt from the one-minute floor, because the beacon
     * fires when the reader actually leaves — the span stops being an artifact
     * and becomes a fact.
     *
     * #2130 (26 seconds) and #2131 (18 seconds) both had properly closed
     * sessions and both rendered an em dash, hiding a real bounce from the
     * channel. The floor exists to distrust a measurement nobody took, not to
     * throw away one we did.
     */
    it.each([
      ["18 seconds", "10:20:18.000Z", 18_000],
      ["26 seconds", "10:20:26.000Z", 26_000],
      ["2 seconds — an instant bounce is information too", "10:20:02.000Z", 2_000],
    ])("reports a closed session of %s", async (_label, endsAt, expected) => {
      route({
        reportSessions: [{ started_at: at("10:20:00"), ended_at: `2026-08-24T${endsAt}` }],
        events: [],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(expected);
    });

    it("still applies the floor when nothing was ever closed", async () => {
      // No beacon, so the span is only the load burst — exactly what the floor
      // is for. An unclosed session must not inherit the exemption.
      route({
        reportSessions: [{ started_at: at("10:20:00"), ended_at: null }],
        events: [
          { event_type: "report_viewed", event_time: at("10:20:01") },
          { event_type: "locked_card_price_shown", event_time: at("10:20:02") },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBeNull();
    });

    /**
     * The load burst is not a visit. Submission #2112's entire stream: the report
     * opened at 15:26:04.6 and two events landed by 15:26:06.2, then silence.
     * Printing "2s" reads in the channel as "bounced instantly" when all it says
     * is that the page loaded.
     */
    it("says nothing recorded rather than a two-second visit for the load burst", async () => {
      route({
        reportSessions: [{ started_at: "2026-08-24T10:20:04.600Z" }],
        events: [
          { event_type: "locked_card_price_shown", event_time: "2026-08-24T10:20:06.000Z" },
          { event_type: "report_viewed", event_time: "2026-08-24T10:20:06.200Z" },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBeNull();
    });

    it("sums two sittings instead of billing the gap between them", async () => {
      route({
        events: [
          { event_type: "report_viewed", event_time: at("10:00:00") },
          { event_type: "scroll_depth_50", event_time: at("10:05:00") },
          // came back after lunch — 2h later, a second sitting, not 2h05 of reading
          { event_type: "report_viewed", event_time: at("12:05:00") },
          { event_type: "scroll_depth_100", event_time: at("12:08:00") },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(480_000);
    });

    it("ignores anything stamped before the report opened", async () => {
      route({
        events: [
          // clock skew or a stray pre-report row would otherwise start the first
          // sitting in the past and inflate everything after it
          { event_type: "rage_click", event_time: at("09:00:00") },
          { event_type: "report_viewed", event_time: at("10:20:00") },
          { event_type: "scroll_depth_25", event_time: at("10:22:00") },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(120_000);
    });

    /**
     * `report_session.ended_at` is the only record of the moment the reader
     * actually LEFT. Everything else is the last thing they happened to click,
     * so without this a reader who spends four quiet minutes on the final
     * chapter is credited up to their last scroll and no further.
     */
    it("counts the quiet minutes between the last click and the close", async () => {
      route({
        reportSessions: [{ started_at: at("10:20:00"), ended_at: at("10:34:00") }],
        events: [
          { event_type: "report_viewed", event_time: at("10:20:00") },
          { event_type: "scroll_depth_100", event_time: at("10:30:00") },
        ],
      });
      // 14 min, not the 10 the last scroll would have claimed.
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(840_000);
    });

    /**
     * The session boundaries are written server-side and are NOT consent-gated,
     * unlike every `analytics_event` row. A reader who declined analytics used
     * to be an em dash forever; now they are measured.
     */
    it("measures a reader who declined analytics entirely", async () => {
      route({
        reportSessions: [{ started_at: at("10:20:00"), ended_at: at("10:27:30") }],
        events: [],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(450_000);
    });

    it("sums two visits from their sessions without billing the gap", async () => {
      route({
        reportSessions: [
          { started_at: at("10:00:00"), ended_at: at("10:06:00") },
          { started_at: at("14:00:00"), ended_at: at("14:04:00") },
        ],
        events: [],
      });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(600_000);
    });

    /**
     * A close is positive evidence of ABSENCE, so the gap after it is never
     * reading time — whatever the 30-minute idle rule would have said.
     *
     * This is the whole reason `ended_at` is worth writing. Without it the only
     * evidence of absence was a long silence, so a reader who read for two
     * minutes, left, and came back ten minutes later was billed for all
     * fourteen.
     */
    it("does not bill the ten minutes a reader spent away between two visits", async () => {
      route({
        reportSessions: [
          { started_at: at("10:00:00"), ended_at: at("10:02:00") },
          { started_at: at("10:12:00"), ended_at: at("10:15:00") },
        ],
        events: [],
      });
      // 2 + 3, not the 15 the idle threshold alone would have allowed.
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(300_000);
    });

    /**
     * An OPEN session says a page was requested and nothing more.
     *
     * Submission #1921 carries 82 of them from one afternoon of QA, none closed,
     * chained 0–13 minutes apart across two hours. Counting each `started_at` as
     * presence chained them into a single sitting and reported "2h 2m" for a
     * reader whose own events say thirteen minutes — caught on production data
     * before this shipped, not by a test.
     */
    it("does not chain a reload storm of unclosed sessions into one long sitting", async () => {
      const reloads = Array.from({ length: 12 }, (_, i) => ({
        started_at: `2026-08-24T${String(10 + Math.floor(i / 6)).padStart(2, "0")}:${String((i * 9) % 60).padStart(2, "0")}:00.000Z`,
        ended_at: null,
      }));
      route({
        reportSessions: reloads,
        events: [
          { event_type: "report_viewed", event_time: at("10:00:00") },
          { event_type: "scroll_depth_50", event_time: at("10:04:00") },
        ],
      });
      // The reader's own events say four minutes; the reloads say nothing.
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBe(240_000);
    });

    it("still reports nothing when a session was opened and never closed", async () => {
      // The beacon can be lost — a killed tab, a crashed browser, a blocked
      // request — and an unclosed session must not become a zero-second visit.
      route({ reportSessions: [{ started_at: at("10:20:00"), ended_at: null }], events: [] });
      expect((await buildSubmissionJourney(1296))?.timings.reportDwellMs).toBeNull();
    });

    it("asks for every session and its close, not just the first open", async () => {
      route({ events: [] });
      await buildSubmissionJourney(1296);
      const sessionQuery = mockSupabaseFetch.mock.calls
        .map((c) => String(c[0]))
        .find((p: string) => p.includes("/report_session?"));
      expect(sessionQuery).toContain("ended_at");
      // `limit=1` would keep the anchor and throw away every close but the
      // first reader's — the value this whole feature exists to record.
      expect(sessionQuery).not.toContain("limit=1&");
      // Ascending, so truncation lands on the NEWEST rows — the opposite end
      // from the events query, and the reason the limit is generous. 24 of
      // 1,974 reports carry more than 50 sessions.
      expect(sessionQuery).toContain("order=started_at.asc");
      expect(sessionQuery).toContain("limit=500");
    });

    it("asks the database for the newest rows, so a cap cannot eat the tail", async () => {
      route({ events: [] });
      await buildSubmissionJourney(1296);
      const eventQuery = mockSupabaseFetch.mock.calls
        .map((c) => String(c[0]))
        .find((p: string) => p.includes("/analytics_event?"));
      // Ascending would truncate the LAST rows at PostgREST's 1,000-row cap —
      // and the last rows are the entire measurement.
      expect(eventQuery).toContain("order=event_time.desc");
      expect(eventQuery).toContain("limit=500");
      // the wizard fires before the report exists; nothing it writes can count
      expect(eventQuery).toContain("entity_type=neq.survey");
    });
  });

  /**
   * `location_primary` is the visitor's own answer to Q15001: the column is
   * `text` with no length limit and no check constraint, and the answers schema
   * accepts an array of 20 x 500 characters for any key without a selection cap.
   * It is interpolated into a Slack section that is clamped from the END, so an
   * uncapped value here silently truncates whatever renders after it.
   */
  /**
   * A one-character local part must not come back verbatim.
   *
   * `mask()` used `^(.).+(@.+)$`, which needs TWO characters before the `@`, so
   * `a@x.com` never matched and `.replace` was a no-op — the journey carried the
   * raw address under a field named `emailMasked`, and the compact survey ping
   * puts that straight into a Slack channel. 3 of 1,961 live `app_user` rows have
   * one, and `z.string().email()` accepts the shape on the public form.
   */
  it("masks a single-character local part rather than returning it verbatim", async () => {
    for (const [raw, expected] of [
      ["a@x.com", "a***@x.com"],
      ["e@loveiq.org", "e***@loveiq.org"],
      ["ab@x.com", "a***@x.com"],
    ]) {
      route({ sub: [{ ...SUBMISSION, app_user: { ...SUBMISSION.app_user, email: raw } }] });
      const j = await buildSubmissionJourney(1296);
      expect(j?.emailMasked).toBe(expected);
      expect(j?.emailMasked).not.toBe(raw);
    }
  });

  it("caps the country answer before it reaches a renderer", async () => {
    route({
      sub: [
        {
          ...SUBMISSION,
          app_user: {
            ...SUBMISSION.app_user,
            user_profile: { location_primary: "a".repeat(9_000) },
          },
        },
      ],
    });
    expect((await buildSubmissionJourney(1296))?.country).toHaveLength(100);
  });
});

/**
 * Which experiments a reader was in, as #incoming-surveys, #payments and #report-reactivations
 * show them (sync, 23 Nov 2026: "tracking the experiments that run" made the top priority).
 */
describe("the experiments a reader was in", () => {
  beforeEach(() => vi.clearAllMocks());

  // Pricing 3.0 ended when the EUR 1.99 gate went on (27 Oct 2026, 14:38 UTC): every free
  // survey finished since is quoted list A3 by the gate, not drawn into the test.
  it("drops the Pricing 3.0 arm for a survey finished after the test ended", async () => {
    route({
      sub: [{ ...SUBMISSION, created_date_time: "2026-11-22T21:44:46.000Z" }],
      quotes: [{ ...QUOTE_PURCHASED, experiment_group: "A3", base_price_bucket: "A3" }],
    });
    expect((await buildSubmissionJourney(1296))?.arms.pricing).toBeNull();
  });

  it("keeps the Pricing 3.0 arm for a survey finished while it ran", async () => {
    route({
      sub: [{ ...SUBMISSION, created_date_time: "2026-10-20T10:00:00.000Z" }],
      quotes: [{ ...QUOTE_PURCHASED, experiment_group: "B3", base_price_bucket: "B3" }],
    });
    expect((await buildSubmissionJourney(1296))?.arms.pricing).toBe("B3");
  });

  it("reads the E07 gift email's arm off the report", async () => {
    route({ reports: [{ initial_gate_cohort_at: null, initial_gift_arm: "holdout" }] });
    const journey = await buildSubmissionJourney(1296);
    expect(queryFor("/personal_report?")).toContain("initial_gift_arm");
    expect(journey?.giftArm).toBe("holdout");
  });

  it("carries no E07 arm before the gift is drawn", async () => {
    route({ reports: [{ initial_gate_cohort_at: null, initial_gift_arm: null }] });
    expect(await buildSubmissionJourney(1296)).not.toHaveProperty("giftArm");
  });
});

/** The #payments post's journey: off the Stripe session and the survey's tracker, no reads. */
describe("journeyFromPurchase", () => {
  const purchase = {
    submissionId: 2891,
    firstName: "Sh",
    email: "reader@example.com",
    internal: false,
    utmTracker: JSON.stringify({ landing_path: "/survey", gate_reveal_arm: "reveal" }),
    experimentGroup: null,
    basePriceBucket: null,
    deviceType: null,
    countryTier: null,
    amount: 1.99,
    currency: "eur",
    plan: "initial",
  };

  // #2890 paid EUR 1.99 with its half stamped, and #payments still showed only the landing page.
  it("carries the EUR 1.99 page's half off the survey's stamp", () => {
    const journey = journeyFromPurchase(purchase);
    expect(journey.gateCohort).toBe(true);
    expect(journey.gateRevealArm).toBe("reveal");
  });

  it("carries no half when the survey stamped none", () => {
    const journey = journeyFromPurchase({ ...purchase, utmTracker: null });
    expect(journey.gateCohort).toBeFalsy();
    expect(journey).not.toHaveProperty("gateRevealArm");
  });

  it("carries the E07 gift email's arm it is handed", () => {
    expect(journeyFromPurchase({ ...purchase, giftArm: "gift" }).giftArm).toBe("gift");
  });

  it("drops the Pricing 3.0 arm for a survey finished after the test ended", () => {
    const journey = journeyFromPurchase({
      ...purchase,
      plan: "full_report",
      experimentGroup: "A3",
      submittedAt: "2026-11-22T21:44:46.000Z",
    });
    expect(journey.arms.pricing).toBeNull();
  });

  it("keeps the Pricing 3.0 arm for a survey finished while it ran", () => {
    const journey = journeyFromPurchase({
      ...purchase,
      plan: "full_report",
      experimentGroup: "B3",
      submittedAt: "2026-10-20T10:00:00.000Z",
    });
    expect(journey.arms.pricing).toBe("B3");
  });

  // After the end only A3 is today's list: a B3 quote (the hashed fallback) is what they saw.
  it("keeps a B3 arm after the test ended, as the reader was still quoted it", () => {
    const journey = journeyFromPurchase({
      ...purchase,
      plan: "full_report",
      experimentGroup: "B3",
      submittedAt: "2026-11-22T21:44:46.000Z",
    });
    expect(journey.arms.pricing).toBe("B3");
  });

  // As on #incoming-surveys: the page they paid on stands in for the landing page.
  it("marks a pay-to-start buyer's later purchase as pay to start, with the page they paid on", () => {
    const journey = journeyFromPurchase({
      ...purchase,
      plan: "full_report",
      utmTracker: JSON.stringify({
        journey: "pay_to_start",
        landing_path: "/sexual-archetype/initial",
      }),
    });
    expect(journey.payToStart).toBe(true);
    expect(journey.payToStartOffer).toBe("pre");
    expect(journeyFromPurchase(purchase).payToStart).toBeUndefined();
  });
});

/**
 * Marcus's rail (#all-loveiq, 9 Dec 2026): Survey done > Report Wizard > Report Tutorial >
 * Paywall hit > Paywall paid [Amount] > Report unlocked. From that day everyone meets Choose
 * your price, EUR 0 included, after the tour: the journey has to know each of those steps.
 */
describe("Marcus's rail, 9 Dec 2026", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("the tutorial", () => {
    it("reads the tutorial off the first tour event", async () => {
      route({
        events: [
          { event_type: "tour_completed", event_time: "2026-12-09T14:37:06.043Z" },
          { event_type: "tour_started", event_time: "2026-12-09T14:36:53.796Z" },
        ],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.tutorialAt).toBe("2026-12-09T14:36:53.796Z");
    });

    it.each([
      ["tour_skipped", "2026-12-09T14:36:59.000Z"],
      ["tour_left", "2026-12-09T14:36:59.000Z"],
      // A replay is asked for from inside the report, after the price page: no tutorial step.
      ["tour_replayed", null],
    ])("reads %s as the tutorial: %s", async (event_type, expected) => {
      route({ events: [{ event_type, event_time: "2026-12-09T14:36:59.000Z" }] });
      expect((await buildSubmissionJourney(1296))?.milestones.tutorialAt).toBe(expected);
    });

    // Finished or skipped: a reader gone midway met the tour, but did not pass it.
    it.each([
      ["tour_completed", "2026-12-09T14:36:59.000Z"],
      ["tour_skipped", "2026-12-09T14:36:59.000Z"],
      ["tour_left", null],
      ["tour_started", null],
    ])("reads %s as the tour passed: %s", async (event_type, expected) => {
      route({ events: [{ event_type, event_time: "2026-12-09T14:36:59.000Z" }] });
      expect((await buildSubmissionJourney(1296))?.milestones.tourPassedAt).toBe(expected);
    });
  });

  describe("the price page", () => {
    it("takes the price page's server stamp as the paywall", async () => {
      route({
        reports: [
          {
            initial_gate_cohort_at: "2026-12-09T14:30:00.000Z",
            initial_gift_arm: null,
            initial_gate_seen_at: "2026-12-09T14:37:06.893Z",
          },
        ],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.paywallInitiatedAt).toBe("2026-12-09T14:37:06.893Z");
      expect(queryFor("/personal_report?")).toContain("initial_gate_seen_at");
    });

    it("takes the price page's own view event as the paywall", async () => {
      route({
        events: [{ event_type: "initial_gate_viewed", event_time: "2026-12-09T14:37:06.843Z" }],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.milestones.paywallInitiatedAt).toBe("2026-12-09T14:37:06.843Z");
    });
  });

  describe("what was paid on the price page", () => {
    it.each([
      [
        "money",
        { amount: 3.99, is_test: false, currency: "eur", metadata: { plan: "initial" } },
        { amount: 3.99, currency: "EUR", kind: "money" },
      ],
      [
        "EUR 0 chosen on Choose your price",
        { amount: 0, is_test: false, metadata: { plan: "initial", priceOption: "free" } },
        { amount: 0, currency: "EUR", kind: "chosen" },
      ],
      [
        "a team test",
        { amount: 1.99, is_test: true, metadata: { plan: "initial" } },
        { amount: 1.99, currency: "EUR", kind: "test" },
      ],
      [
        "a EUR 0 code",
        { amount: 0, is_test: false, metadata: {} },
        { amount: 0, currency: "EUR", kind: "code" },
      ],
    ])("names %s", async (_label, payment, expected) => {
      route({ payments: [{ payment_date_time: "2026-12-09T04:34:08.484Z", ...payment }] });
      expect((await buildSubmissionJourney(1296))?.paywallPayment).toEqual(expected);
    });

    // Ours to give, not theirs to pay: the rail shows how far the reader got (Mark, 23 Dec 2026).
    const GIFT = {
      amount: 0,
      is_test: false,
      payment_date_time: "2026-12-09T04:34:08.484Z",
      metadata: { plan: "initial", gifted: INITIAL_UNLOCK_GIFT },
    };

    it.each([
      ["E07's gift", GIFT],
      ["E07's gift to one of the team", { ...GIFT, is_test: true }],
      [
        "the feedback answer's report",
        { ...GIFT, metadata: { plan: "full_report", source: UNLOCK_FEEDBACK_SOURCE } },
      ],
    ])("counts %s as no payment", async (_label, payment) => {
      route({ payments: [payment] });
      expect((await buildSubmissionJourney(1296))?.paywallPayment).toBeUndefined();
    });

    it("names what a gifted reader pays later, not the gift", async () => {
      route({
        payments: [
          GIFT,
          {
            amount: 19.99,
            is_test: false,
            payment_date_time: "2026-12-11T09:00:00.000Z",
            metadata: { plan: "full_report" },
          },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.paywallPayment).toEqual({
        amount: 19.99,
        currency: "EUR",
        kind: "money",
      });
    });

    // The card Mark asked about: left at the price page, gifted the next day, then Google's ad
    // bot on the link. Six green dots; the reader took four of those steps.
    it("stops a gifted reader's rail where they stopped, and still names the gift", async () => {
      route({
        payments: [GIFT],
        reports: [
          {
            initial_gate_cohort_at: SUBMISSION.created_date_time,
            initial_gift_arm: "gift",
            initial_gate_seen_at: "2026-08-24T10:14:00.000Z",
          },
        ],
        reportSessions: [
          {
            started_at: "2026-08-26T02:43:00.000Z",
            ended_at: null,
            user_agent: "AdsBot-Google (+http://www.google.com/adsbot.html)",
          },
        ],
      });
      const card = JSON.stringify(
        buildJourneyMessage((await buildSubmissionJourney(1296))!, {
          kind: "survey_completed",
          questionCount: 59,
        }).blocks
      );
      expect(card).toContain(
        ":large_green_circle: Paywall hit  →  :red_circle: Paywall paid  →  :red_circle: Report unlocked"
      );
      expect(card).toContain("*Free* (€1.99 unlock gifted)");
    });

    it("names the price page's payment, not a later one", async () => {
      route({
        payments: [
          {
            amount: 19.99,
            is_test: false,
            payment_date_time: "2026-12-09T04:30:00.000Z",
            metadata: { plan: "full_report" },
          },
          {
            amount: 0,
            is_test: false,
            payment_date_time: "2026-12-09T04:34:08.484Z",
            metadata: { plan: "initial", priceOption: "free" },
          },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.paywallPayment).toEqual({
        amount: 0,
        currency: "EUR",
        kind: "chosen",
      });
    });

    it("falls back to the earliest payment when none is the price page's", async () => {
      route({
        payments: [
          {
            amount: 39,
            is_test: false,
            payment_date_time: "2026-08-24T10:30:00.000Z",
            metadata: { plan: "core" },
          },
          {
            amount: 19.99,
            is_test: false,
            payment_date_time: "2026-08-25T10:30:00.000Z",
            metadata: { plan: "full_report" },
          },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.paywallPayment).toEqual({
        amount: 39,
        currency: "EUR",
        kind: "money",
      });
    });

    it("carries no paywall payment without a succeeded payment", async () => {
      route({});
      expect((await buildSubmissionJourney(1296))?.paywallPayment).toBeUndefined();
    });
  });

  describe("the checkout's amount", () => {
    it("takes the checkout's amount from the latest pay click above EUR 0", async () => {
      // Newest first, as queried: EUR 3.99 to Stripe, then back, then EUR 0 on the zero sheet.
      route({
        gateClicks: [
          { metadata: { place: "zero_sheet", amount_cents: 0, price_option: "free" } },
          { metadata: { place: "card", amount_cents: 399, price_option: "custom" } },
        ],
      });
      const j = await buildSubmissionJourney(1296);
      expect(j?.checkoutAmount).toEqual({ amount: 3.99, currency: "EUR" });
      const query = queryFor("event_type=eq.initial_gate_cta_click");
      expect(query).toContain("survey_submission_id=eq.1296");
      expect(query).toContain("select=metadata");
      expect(query).toContain("order=event_time.desc");
    });

    it("falls back to the checkout quote's price", async () => {
      route({
        quotes: [
          {
            ...QUOTE_PURCHASED,
            purchased_at: null,
            checkout_started_at: "2026-08-24T10:28:00.000Z",
            current_price: 9.99,
            currency: "eur",
          },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.checkoutAmount).toEqual({
        amount: 9.99,
        currency: "EUR",
      });
    });

    it("carries no checkout amount when neither a click nor a quote has one", async () => {
      route({
        gateClicks: [
          { metadata: { amount_cents: 0 } },
          { metadata: { amount_cents: "399" } },
          // More than Choose your price can charge: a browser's number, never an amount.
          { metadata: { amount_cents: 99_999_999 } },
        ],
      });
      expect((await buildSubmissionJourney(1296))?.checkoutAmount).toBeUndefined();
    });
  });
});

describe("journeyFromPurchase: the price page's payment", () => {
  const purchase = {
    submissionId: 4090,
    firstName: null,
    email: null,
    internal: false,
    utmTracker: null,
    experimentGroup: null,
    basePriceBucket: null,
    deviceType: null,
    countryTier: null,
    amount: 3.99,
    currency: "eur",
    plan: "initial",
  };

  it.each([
    ["money", {}, { amount: 3.99, currency: "EUR", kind: "money" }],
    ["a team test", { internal: true }, { amount: 3.99, currency: "EUR", kind: "test" }],
    ["a EUR 0 code", { amount: 0 }, { amount: 0, currency: "EUR", kind: "code" }],
  ])("names %s", (_label, over, expected) => {
    expect(journeyFromPurchase({ ...purchase, ...over }).paywallPayment).toEqual(expected);
  });

  it("names nothing when the amount is unknown", () => {
    expect(journeyFromPurchase({ ...purchase, amount: null }).paywallPayment).toBeUndefined();
  });
  it("knows no tutorial: it reads no event", () => {
    expect(journeyFromPurchase(purchase).milestones.tutorialAt).toBeNull();
  });
});
