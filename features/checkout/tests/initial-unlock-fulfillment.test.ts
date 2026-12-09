/**
 * The EUR 1.99 gate's sale (app/api/stripe/initial-unlock): a checkout session whose plan is
 * `initial` becomes a payment of that plan, which is what opens the Core Archetype
 * (personalReport.ts reads `initialUnlock` from it). It is access only: no tier is written,
 * and the report's own payment fields stay with the purchase that bought the report.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetSlackDedupForTests } from "@shared/observability/slack";

const mockFetchWithTimeout = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: Parameters<typeof mockFetchWithTimeout>) =>
    mockFetchWithTimeout(...args),
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: vi.fn(),
  resolveSubmissionAccessContext: vi.fn(),
  unlockAllArchetypesForPersonalReport: vi.fn(),
  upsertArchetypeTierForPersonalReport: vi.fn(),
}));
vi.mock("@features/analytics/server/ga4", () => ({ sendGa4PurchaseEvent: vi.fn() }));
vi.mock("@features/analytics/server/posthog", () => ({ sendPosthogPurchaseEvent: vi.fn() }));
const mockResendSend = vi.fn();
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: (...args: unknown[]) => mockResendSend(...args) } }),
}));
// U1's switch (features/email-journeys): off unless a test turns it on.
const mockSwitchOn = vi.fn(async (_key: string) => false);
vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));
vi.mock("@features/pricing/logic/reportPricing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@features/pricing/logic/reportPricing")>();
  return { ...actual, markReportPriceQuotePurchased: vi.fn() };
});

import { processStripeWebhookEvent } from "@features/checkout/server/fulfillment";
import {
  ensurePersonalReportForSubmission,
  resolveSubmissionAccessContext,
  unlockAllArchetypesForPersonalReport,
  upsertArchetypeTierForPersonalReport,
} from "@features/report/server/personalReport";
import { sendGa4PurchaseEvent } from "@features/analytics/server/ga4";
import { sendPosthogPurchaseEvent } from "@features/analytics/server/posthog";

const SLACK_URL = "https://hooks.slack.com/services/TEST/PAYMENTS/secret";
const TOKEN = "rpt_ABCDEFGHIJKLMNOPQRST";
const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

interface Seen {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
}

/** Supabase and Slack as the handler meets them; every request is kept for the assertions. */
function backend({
  existingPayment = false,
  gifted = false,
  chosenFree = false,
  giftLookupFails = false,
  tracker = null,
}: {
  existingPayment?: boolean;
  gifted?: boolean;
  /** The report already holds a EUR 0 chosen on Choose your price (`priceOption: "free"`). */
  chosenFree?: boolean;
  giftLookupFails?: boolean;
  /** The survey's utm_tracker, as the recipient lookup reads it. */
  tracker?: string | null;
} = {}) {
  const seen: Seen[] = [];
  mockFetchWithTimeout.mockImplementation(
    async (url: string, options?: { body?: string; method?: string }) => {
      const method = options?.method ?? "GET";
      const body = options?.body && method !== "GET" ? safeJson(options.body) : null;
      seen.push({ method, url, body });
      if (url.startsWith("https://hooks.slack.com/")) {
        return { ok: true, status: 200, text: async () => "" } as Response;
      }
      if (url.includes("/rest/v1/payment_webhook_event?stripe_event_id=eq.")) return json([]);
      // The free unlocks a sale can come after: E07's gift, or a EUR 0 chosen on the gate.
      if (url.includes("/rest/v1/payment?personal_report_id=eq.5&") && url.includes("gifted")) {
        if (giftLookupFails) return { ok: false, status: 500, json: async () => ({}) } as Response;
        const asksChosen = url.includes("metadata->>priceOption.eq.free");
        return json(gifted || (chosenFree && asksChosen) ? [{ id: 77 }] : []);
      }
      if (
        url.includes("/rest/v1/payment?stripe_charge_id=eq.") ||
        url.includes("/rest/v1/payment?stripe_payment_intent_id=eq.") ||
        url.includes("/rest/v1/payment?metadata->>checkoutSessionId=eq.")
      ) {
        return json(existingPayment ? [{ id: 99, personal_report_id: 5 }] : []);
      }
      if (url.includes("/rest/v1/survey_submission?id=eq.70&select=")) {
        return json([
          { utm_tracker: tracker, app_user: { email: "alice@example.com", first_name: "Alice" } },
        ]);
      }
      if (url.includes("/rest/v1/report_access_token?survey_submission_id=eq.70")) {
        return json([{ token: TOKEN }]);
      }
      if (method === "POST" && url.endsWith("/rest/v1/payment")) return json([{ id: 101 }]);
      if (method === "PATCH" && url.includes("/rest/v1/payment?id=eq.")) return json([{ id: 99 }]);
      if (url.includes("/rest/v1/payment_item?payment_id=eq.")) return json([]);
      if (method === "POST" && url.endsWith("/rest/v1/payment_item")) return json([{ id: 11 }]);
      if (method === "PATCH" && url.includes("/rest/v1/personal_report?")) return json([]);
      if (method === "POST" && url.endsWith("/rest/v1/payment_webhook_event")) {
        return json([{ id: 102 }]);
      }
      throw new Error(`Unexpected fetch call: ${method} ${url}`);
    }
  );
  return seen;
}

function safeJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const SESSION_METADATA = {
  archetype: "",
  currentPrice: "1.99",
  gaAnalyticsConsent: "1",
  gaClientId: "123.456",
  plan: "initial",
  reportSessionId: "",
  reportToken: TOKEN,
  unlockSource: "report_gate",
};

function stripe({
  amountTotal = 199,
  metadata = SESSION_METADATA,
}: { amountTotal?: number; metadata?: Record<string, string> } = {}) {
  return {
    charges: { retrieve: vi.fn().mockResolvedValue({ id: "ch_initial_1" }) },
    checkout: {
      sessions: {
        retrieve: vi.fn().mockResolvedValue({
          id: "cs_initial_1",
          amount_total: amountTotal,
          currency: "eur",
          customer: null,
          customer_details: { email: "alice@example.com" },
          metadata,
          payment_intent: "pi_initial_1",
          payment_status: "paid",
          total_details: { amount_discount: 0 },
        }),
      },
    },
    paymentIntents: {
      retrieve: vi.fn().mockResolvedValue({
        id: "pi_initial_1",
        status: "succeeded",
        latest_charge: "ch_initial_1",
      }),
    },
  };
}

function completed(eventId = "evt_initial_1") {
  return {
    id: eventId,
    type: "checkout.session.completed",
    data: { object: { id: "cs_initial_1", metadata: SESSION_METADATA } },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetSlackDedupForTests();
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  process.env.SLACK_PAYMENTS_WEBHOOK_URL = SLACK_URL;
  process.env.SES_ACCESS_KEY_ID = "test";
  process.env.SES_SECRET_ACCESS_KEY = "test";
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  vi.mocked(resolveSubmissionAccessContext).mockResolvedValue({
    submissionId: 70,
    userEmail: "alice@example.com",
    userId: 70,
  });
  vi.mocked(ensurePersonalReportForSubmission).mockResolvedValue({ id: 5 } as never);
  mockResendSend.mockResolvedValue({ data: { id: "email_1" }, error: null });
});

describe("a paid EUR 1.99 Core Archetype", () => {
  it("is recorded as a succeeded payment of plan `initial`, from the gate", async () => {
    const seen = backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    const row = seen.find((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))?.body;
    expect(row).toMatchObject({
      amount: 1.99,
      currency: "EUR",
      status: "succeeded",
      personal_report_id: 5,
      user_id: 70,
      description: "LoveIQ Your Core Archetype",
    });
    expect(row?.metadata).toMatchObject({
      plan: "initial",
      unlockSource: "report_gate",
      checkoutSessionId: "cs_initial_1",
      reportToken: TOKEN,
    });
  });

  // Sync, 23 Nov: the EUR 1.99 payment is what Mark's 50/50 is judged on, and its row named no
  // half, so Metabase could not split the test by it.
  it("carries the buyer's EUR 1.99 page half on the payment row", async () => {
    const seen = backend({
      tracker: JSON.stringify({ landing_path: "/survey", gate_reveal_arm: "control" }),
    });
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    const row = seen.find((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))?.body;
    expect(row?.metadata).toMatchObject({ plan: "initial", gateRevealArm: "control" });
  });

  // The price test's Choose your price half (24 Nov 2026): the pick rides on the session and is
  // kept on the payment beside the price it was paid at, and the buyer's half beside them.
  it("keeps the pick and the price chosen on the payment row", async () => {
    const seen = backend({
      tracker: JSON.stringify({ landing_path: "/", gate_reveal_arm: "choose" }),
    });
    await processStripeWebhookEvent({
      event: completed(),
      stripe: stripe({
        amountTotal: 699,
        metadata: { ...SESSION_METADATA, currentPrice: "6.99", priceOption: "fair" },
      }) as never,
    });
    const row = seen.find((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))?.body;
    expect(row).toMatchObject({ amount: 6.99 });
    expect(row?.metadata).toMatchObject({
      plan: "initial",
      priceOption: "fair",
      currentPrice: "6.99",
      gateRevealArm: "choose",
    });
  });

  // The picker test (7 Dec 2026): Marcus's EUR 3.99 pick and its half are kept the same way.
  it("keeps Marcus's EUR 3.99 pick and its half on the payment row", async () => {
    const seen = backend({
      tracker: JSON.stringify({ landing_path: "/", gate_reveal_arm: "choose_399" }),
    });
    await processStripeWebhookEvent({
      event: completed(),
      stripe: stripe({
        amountTotal: 399,
        metadata: { ...SESSION_METADATA, currentPrice: "3.99", priceOption: "tight399" },
      }) as never,
    });
    const row = seen.find((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))?.body;
    expect(row).toMatchObject({ amount: 3.99 });
    expect(row?.metadata).toMatchObject({
      plan: "initial",
      priceOption: "tight399",
      currentPrice: "3.99",
      gateRevealArm: "choose_399",
    });
  });

  it("names no pick for today's EUR 1.99", async () => {
    const seen = backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    const row = seen.find((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))?.body;
    expect(row?.metadata).toMatchObject({ priceOption: null });
  });

  it("has one payment item, the Core Archetype", async () => {
    const seen = backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    const items = seen.filter(
      (s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment_item")
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.body).toMatchObject({ item_name: "Your Core Archetype", unit_price: 1.99 });
  });

  it("writes nothing on the report itself: no payment fields, no archetype tier", async () => {
    const seen = backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    // Reads are fine (the Slack post reads the report's E07 arm); nothing writes to it.
    expect(
      seen.filter((s) => s.url.includes("/rest/v1/personal_report?") && s.method !== "GET")
    ).toEqual([]);
    expect(upsertArchetypeTierForPersonalReport).not.toHaveBeenCalled();
    expect(unlockAllArchetypesForPersonalReport).not.toHaveBeenCalled();
  });

  it("tells #payments once, naming the Core Archetype and EUR 1.99", async () => {
    const seen = backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    const slack = seen.filter((s) => s.url.startsWith("https://hooks.slack.com/"));
    expect(slack).toHaveLength(1);
    const text = JSON.stringify(slack[0]?.body);
    expect(text).toContain("Your Core Archetype");
    expect(text).toContain("EUR 1.99");
  });

  it("sends the purchase to GA4 and PostHog once, as plan `initial` from the gate", async () => {
    backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    expect(vi.mocked(sendGa4PurchaseEvent).mock.calls).toHaveLength(1);
    expect(vi.mocked(sendGa4PurchaseEvent).mock.calls[0]?.[0]).toMatchObject({
      transactionId: "cs_initial_1",
      value: 1.99,
      currency: "EUR",
      itemName: "Your Core Archetype",
      params: { plan: "initial", unlock_source: "report_gate" },
    });
    expect(vi.mocked(sendPosthogPurchaseEvent).mock.calls).toHaveLength(1);
    expect(vi.mocked(sendPosthogPurchaseEvent).mock.calls[0]?.[0]).toMatchObject({
      value: 1.99,
      plan: "initial",
      itemName: "Your Core Archetype",
      params: { unlock_source: "report_gate" },
    });
  });

  // Choose your price: the purchase events say which pick it was paid with and the buyer's half,
  // as the payment row does, so GA4 and PostHog split the test's sales without a join.
  it("sends the pick and the buyer's half of the gate's test with the purchase", async () => {
    backend({ tracker: JSON.stringify({ landing_path: "/", gate_reveal_arm: "choose_399" }) });
    await processStripeWebhookEvent({
      event: completed(),
      stripe: stripe({
        amountTotal: 399,
        metadata: { ...SESSION_METADATA, currentPrice: "3.99", priceOption: "tight399" },
      }) as never,
    });
    const picked = { price_option: "tight399", gate_reveal_arm: "choose_399" };
    expect(vi.mocked(sendGa4PurchaseEvent).mock.calls[0]?.[0]).toMatchObject({ params: picked });
    expect(vi.mocked(sendPosthogPurchaseEvent).mock.calls[0]?.[0]).toMatchObject({
      params: picked,
    });
  });

  it("emails E06 once: its own copy, under no A/B test, its stage and reader, unsubscribable as its own campaign", async () => {
    backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    expect(mockResendSend).toHaveBeenCalledTimes(1);
    const sent = mockResendSend.mock.calls[0]?.[0] as {
      to: string;
      subject: string;
      html: string;
      tags?: unknown;
      headers: Record<string, string>;
    };
    expect(sent.to).toBe("alice@example.com");
    expect(sent.subject).toBe("Your Core Archetype is unlocked");
    expect(sent.html).toContain(`/report/${TOKEN}?from=email`);
    // The receipt's link back carries its email (shared/emails/email-link.ts).
    expect(sent.html).toContain(
      `/report/${TOKEN}?from=email&amp;utm_source=email&amp;utm_medium=purchase&amp;utm_campaign=receipt`
    );
    // No `exp` or `arm`: E06 is under no test. Its stage and reader keep its own events.
    expect(sent.tags).toEqual([
      { name: "template", value: "receipt_initial" },
      { name: "stage", value: "receipt_initial" },
      { name: "sub", value: "70" },
    ]);
    expect(sent.headers["List-Unsubscribe"]).toContain("src=initial_unlocked");
  });

  it("emails the redesigned U1 when its switch is on: the same link, its stage and reader tags", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "u1");
    try {
      backend();
      await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
      expect(mockResendSend).toHaveBeenCalledTimes(1);
      const sent = mockResendSend.mock.calls[0]?.[0] as {
        subject: string;
        html: string;
        tags: Array<{ name: string; value: string }>;
        headers: Record<string, string>;
      };
      expect(sent.subject).toMatch(/your Core Archetype was identified$/i);
      expect(sent.html).toContain(
        `/report/${TOKEN}?from=email&amp;utm_source=email&amp;utm_medium=purchase&amp;utm_campaign=receipt`
      );
      expect(sent.html).toContain("Why unlock your");
      expect(sent.tags.slice(0, 2)).toEqual([
        { name: "template", value: "core_unlocked" },
        { name: "stage", value: "core_unlocked" },
      ]);
      expect(sent.tags[2]?.name).toBe("sub");
      expect(sent.headers["List-Unsubscribe"]).toContain("src=initial_unlocked");
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  // The price test's Choose your price half pays what it picked: U1's "Paid €1.99" was wrong.
  it("U1 names the price the reader paid, not today's EUR 1.99", async () => {
    mockSwitchOn.mockImplementation(async (key: string) => key === "u1");
    try {
      backend();
      await processStripeWebhookEvent({
        event: completed(),
        stripe: stripe({
          amountTotal: 699,
          metadata: { ...SESSION_METADATA, currentPrice: "6.99", priceOption: "fair" },
        }) as never,
      });
      const sent = mockResendSend.mock.calls[0]?.[0] as { html: string; text: string };
      expect(sent.html).toContain("Paid €6.99, initial report open");
      expect(sent.html + sent.text).not.toContain("€1.99");
    } finally {
      mockSwitchOn.mockImplementation(async () => false);
    }
  });

  it("sends nothing a second time when the same purchase arrives again", async () => {
    const seen = backend({ existingPayment: true });
    await processStripeWebhookEvent({
      event: completed("evt_initial_2"),
      stripe: stripe() as never,
    });
    expect(seen.filter((s) => s.url.startsWith("https://hooks.slack.com/"))).toEqual([]);
    expect(sendGa4PurchaseEvent).not.toHaveBeenCalled();
    expect(sendPosthogPurchaseEvent).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });
});

describe("a EUR 1.99 paid after E07 had gifted the same unlock", () => {
  const OPS_URL = "https://hooks.slack.com/services/TEST/OPS/secret";
  beforeEach(() => {
    process.env.SLACK_OPS_WEBHOOK_URL = OPS_URL;
  });

  it("tells #ops to refund it: a page opened before the gift, paid after it", async () => {
    const seen = backend({ gifted: true });
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    const ops = seen.filter((s) => s.method === "POST" && s.url === OPS_URL);
    expect(ops).toHaveLength(1);
    expect(String(ops[0]!.body?.text)).toMatch(
      /€1\.99 Core Archetype paid on report 5 after it was already open for free/
    );
    // The payment intent leads: Slack's dedupe reads the first 100 characters.
    expect(String(ops[0]!.body?.text).slice(0, 40)).toContain("pi_initial_1");
    expect(String(ops[0]!.body?.text)).toContain("pi_initial_1");
    // The sale itself is still recorded as it came.
    expect(seen.some((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))).toBe(true);
  });

  // Choose your price: a checkout opened at EUR 6.99, then EUR 0 taken in another tab, then
  // the open checkout paid. The reader paid for an unlock they already held.
  it("tells #ops to refund a price paid after the reader had taken it for EUR 0", async () => {
    const seen = backend({ chosenFree: true });
    await processStripeWebhookEvent({
      event: completed(),
      stripe: stripe({
        amountTotal: 699,
        metadata: { ...SESSION_METADATA, currentPrice: "6.99", priceOption: "fair" },
      }) as never,
    });
    const ops = seen.filter((s) => s.method === "POST" && s.url === OPS_URL);
    expect(ops).toHaveLength(1);
    expect(String(ops[0]!.body?.text)).toContain("€6.99");
    expect(String(ops[0]!.body?.text)).toMatch(
      /paid on report 5 after it was already open for free/
    );
  });

  it("says nothing when there was no gift, or on Stripe's re-delivery", async () => {
    let seen = backend();
    await processStripeWebhookEvent({ event: completed(), stripe: stripe() as never });
    expect(seen.filter((s) => s.url === OPS_URL)).toHaveLength(0);
    vi.clearAllMocks();
    __resetSlackDedupForTests();
    seen = backend({ gifted: true, existingPayment: true });
    await processStripeWebhookEvent({
      event: completed("evt_initial_2"),
      stripe: stripe() as never,
    });
    expect(seen.filter((s) => s.url === OPS_URL)).toHaveLength(0);
  });

  it("says nothing for a EUR 0 order (a 100% code): no money to give back", async () => {
    const seen = backend({ gifted: true });
    await processStripeWebhookEvent({
      event: completed("evt_initial_3"),
      stripe: stripe({ amountTotal: 0 }) as never,
    });
    expect(seen.filter((s) => s.url === OPS_URL)).toHaveLength(0);
  });

  it("records the sale as it came when the gift can't be looked up, and says nothing", async () => {
    const seen = backend({ gifted: true, giftLookupFails: true });
    await processStripeWebhookEvent({
      event: completed("evt_initial_4"),
      stripe: stripe() as never,
    });
    expect(seen.some((s) => s.method === "POST" && s.url.endsWith("/rest/v1/payment"))).toBe(true);
    expect(seen.filter((s) => s.url === OPS_URL)).toHaveLength(0);
  });
});
