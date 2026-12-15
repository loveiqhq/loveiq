import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: vi.fn().mockResolvedValue(true),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 59, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("@features/pricing/logic/reportPricing", () => ({
  getReportPriceQuoteForContext: vi.fn(),
  getReportPriceQuotesForContext: vi.fn(),
  markReportPriceQuotePaywallReached: vi.fn().mockResolvedValue(undefined),
}));

// Run the deferred work inline so the journey ping is observable in the test.
// Swallows like the real helper, which logs rather than rejecting.
vi.mock("@shared/http/after-response", () => ({
  scheduleAfterResponse: vi.fn((_key: string, fn: () => Promise<void>) => {
    void fn().catch(() => {});
  }),
}));

vi.mock("@features/report/server/personalReport", () => ({
  resolveSubmissionAccessContext: vi.fn().mockResolvedValue({ submissionId: 4242 }),
}));

import { markReportPriceQuotePaywallReached } from "@features/pricing/logic/reportPricing";

vi.mock("@features/attribution/server/journey-message", () => ({
  refreshJourneyMessage: vi.fn().mockResolvedValue(undefined),
}));

import { GET, POST } from "@/app/api/price/route";
import { isCrawler } from "@features/attribution/server/return-ping";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";
import { refreshJourneyMessage } from "@features/attribution/server/journey-message";
import {
  getReportPriceQuoteForContext,
  getReportPriceQuotesForContext,
} from "@features/pricing/logic/reportPricing";

describe("GET /api/price", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 59,
      resetAt: new Date(),
    });
  });

  it("returns a single quote for a valid plan and report session", async () => {
    vi.mocked(getReportPriceQuoteForContext).mockResolvedValueOnce({
      id: 1,
      plan: "full_report",
      currency: "EUR",
      experimentGroup: "B",
      basePriceBucket: "full_center",
      basePriceCents: 2999,
      currentPriceCents: 2749,
      chargedPriceCents: 2749,
      initialPriceCents: 2999,
      discountMultiplier: 1,
      discountStep: 0,
      pricingClusterId: "cluster",
      countryTier: "tier_2",
      countryMultiplier: 1,
      deviceType: "Desktop",
      deviceMultiplier: 1.05,
      trafficSource: "google",
      trafficMultiplier: 1.1,
      behavioralBucket: "serious",
      behavioralMultiplier: 1.2,
      engagementScore: 40,
      engagementMultiplier: 1.1,
      reportPreviewViews: 2,
      fantasySignalCount: 1,
      surveyDurationMs: 600000,
      initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
      expiresAt: "2026-05-05T10:00:00.000Z",
      checkoutStartedAt: null,
      purchasedAt: null,
      viewCount: 1,
    });

    const res = await GET(
      new Request(
        "http://localhost/api/price?plan=full_report&reportSessionId=02d88f31-eceb-4402-940d-c8cd98d01848",
        {
          headers: {
            "x-csrf-token": "valid",
            "user-agent": "Mozilla/5.0",
          },
        }
      )
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      quote: expect.objectContaining({
        currentPriceCents: 2749,
        chargedPriceCents: 2749,
        plan: "full_report",
      }),
    });
  });

  it("returns all plan quotes when plan is omitted", async () => {
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValueOnce({
      essentials: {
        id: 1,
        plan: "essentials",
        currency: "EUR",
        experimentGroup: "A",
        basePriceBucket: "essentials_center",
        basePriceCents: 1499,
        currentPriceCents: 1499,
        chargedPriceCents: 1499,
        initialPriceCents: 1499,
        discountMultiplier: 1,
        discountStep: 0,
        pricingClusterId: "a1",
        countryTier: "tier_2",
        countryMultiplier: 1,
        deviceType: "Desktop",
        deviceMultiplier: 1.05,
        trafficSource: "direct",
        trafficMultiplier: 1.1,
        behavioralBucket: "moderate",
        behavioralMultiplier: 1,
        engagementScore: 20,
        engagementMultiplier: 1,
        reportPreviewViews: 1,
        fantasySignalCount: 0,
        surveyDurationMs: 400000,
        initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
        expiresAt: "2026-05-05T10:00:00.000Z",
        checkoutStartedAt: null,
        purchasedAt: null,
        viewCount: 1,
      },
      full_report: {
        id: 2,
        plan: "full_report",
        currency: "EUR",
        experimentGroup: "A",
        basePriceBucket: "full_center",
        basePriceCents: 2999,
        currentPriceCents: 2999,
        chargedPriceCents: 2999,
        initialPriceCents: 2999,
        discountMultiplier: 1,
        discountStep: 0,
        pricingClusterId: "a2",
        countryTier: "tier_2",
        countryMultiplier: 1,
        deviceType: "Desktop",
        deviceMultiplier: 1.05,
        trafficSource: "direct",
        trafficMultiplier: 1.1,
        behavioralBucket: "moderate",
        behavioralMultiplier: 1,
        engagementScore: 20,
        engagementMultiplier: 1,
        reportPreviewViews: 1,
        fantasySignalCount: 0,
        surveyDurationMs: 400000,
        initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
        expiresAt: "2026-05-05T10:00:00.000Z",
        checkoutStartedAt: null,
        purchasedAt: null,
        viewCount: 1,
      },
      all_reports: {
        id: 3,
        plan: "all_reports",
        currency: "EUR",
        experimentGroup: "A",
        basePriceBucket: "all_center",
        basePriceCents: 12999,
        currentPriceCents: 12999,
        chargedPriceCents: 12999,
        initialPriceCents: 12999,
        discountMultiplier: 1,
        discountStep: 0,
        pricingClusterId: "a3",
        countryTier: "tier_2",
        countryMultiplier: 1,
        deviceType: "Desktop",
        deviceMultiplier: 1.05,
        trafficSource: "direct",
        trafficMultiplier: 1.1,
        behavioralBucket: "moderate",
        behavioralMultiplier: 1,
        engagementScore: 20,
        engagementMultiplier: 1,
        reportPreviewViews: 1,
        fantasySignalCount: 0,
        surveyDurationMs: 400000,
        initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
        expiresAt: "2026-05-05T10:00:00.000Z",
        checkoutStartedAt: null,
        purchasedAt: null,
        viewCount: 1,
      },
    });

    const res = await GET(
      new Request("http://localhost/api/price?token=rpt_ABCDEFGHIJKLMNOPQRST", {
        headers: { "user-agent": "Mozilla/5.0" },
      })
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      quotes: expect.objectContaining({
        all_reports: expect.objectContaining({ currentPriceCents: 12999 }),
      }),
    });
  });
});

/**
 * Arming the urgency window — the three minutes after which every plan costs two euros
 * more.
 *
 * A POST rather than a flag on the GET: the GET is fetched by things that are not
 * readers (a shared report link unfurling in Slack), and arming has a price
 * consequence, so it must only be reachable from our own page.
 */
/**
 * The POST used to arm a three-minute urgency window that added 2 EUR to every plan.
 * That surcharge and its countdown were removed on 2026-08-31; the endpoint survives
 * for the one thing only it can do — tell the server, consent-independently, that a
 * reader reached the paywall, so the Slack journey message can fill "Paywall hit".
 */
describe("POST /api/price", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 59,
      resetAt: new Date(),
    });
  });

  function armRequest(body: unknown, userAgent?: string) {
    return new Request("http://localhost/api/price", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": "valid",
        ...(userAgent ? { "user-agent": userAgent } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it("advances the journey message to Paywall hit", async () => {
    const res = await POST(armRequest({ token: "rpt_ABCDEFGHIJKLMNOPQRST" }));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(refreshJourneyMessage).toHaveBeenCalledWith(4242, "paywall");
  });

  it("returns no price or deadline — this endpoint no longer moves money", async () => {
    const res = await POST(armRequest({ token: "rpt_ABCDEFGHIJKLMNOPQRST" }));
    const body = (await res.json()) as Record<string, unknown>;

    expect(Object.keys(body)).toEqual(["success"]);
  });

  it("refuses a request without a CSRF token", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);

    const res = await POST(armRequest({ token: "rpt_ABCDEFGHIJKLMNOPQRST" }));

    expect(res.status).toBe(403);
    expect(refreshJourneyMessage).not.toHaveBeenCalled();
  });

  it("refuses a request with no report context", async () => {
    const res = await POST(armRequest({}));

    expect(res.status).toBe(400);
    expect(refreshJourneyMessage).not.toHaveBeenCalled();
  });

  it("never fails the reader when the journey write throws", async () => {
    vi.mocked(refreshJourneyMessage).mockRejectedValueOnce(new Error("supabase down"));

    const res = await POST(armRequest({ token: "rpt_ABCDEFGHIJKLMNOPQRST" }));

    expect(res.status).toBe(200);
  });

  /**
   * This POST is the only SERVER-SIDE witness that a reader reached the paywall.
   * It used to write nothing durable — it just passed a transient `reachedFloor`
   * to the Slack message — which left `paywall_initiated` in the funnel as the
   * one stage with no consent-independent signal behind it. That matters now
   * that `begin_checkout` reads `checkout_started_at`: a consent-gated stage
   * sitting directly above a consent-independent one can invert.
   */
  it("stamps the paywall server-side, not only in the Slack message", async () => {
    const res = await POST(armRequest({ token: "rpt_ABCDEFGHIJKLMNOPQRST" }));

    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(markReportPriceQuotePaywallReached).toHaveBeenCalledWith({
        submissionId: 4242,
        crawler: false,
      })
    );
  });

  it("still advances the Slack message when the durable stamp fails", async () => {
    // Two independent writes: the funnel reads one, a human reads the other, and
    // a failure in the first must not cost the second.
    vi.mocked(markReportPriceQuotePaywallReached).mockRejectedValueOnce(new Error("db down"));

    const res = await POST(armRequest({ token: "rpt_ABCDEFGHIJKLMNOPQRST" }));

    expect(res.status).toBe(200);
    // Both writes happen after the response, and the rejected stamp costs an
    // extra microtask turn before the journey call is reached — so wait for it
    // rather than asserting on the same tick.
    await vi.waitFor(() => expect(refreshJourneyMessage).toHaveBeenCalledWith(4242, "paywall"));
  });

  it("stamps nothing when there is no report context", async () => {
    const res = await POST(armRequest({}));

    expect(res.status).toBe(400);
    expect(markReportPriceQuotePaywallReached).not.toHaveBeenCalled();
  });

  /**
   * Crawlers run the page too, Google's ad crawler (AdsBot-Google) above all: it opens readers'
   * report links days later, so it reaches their paywall. A crawler's mark is kept apart, in its
   * own column, and the team's journey message is left alone. It gets the same answer as a person:
   * Google Ads penalises a site that shows its checker something different.
   */
  describe("a crawler, Google's ad crawler above all", () => {
    // Its user agents, as Google lists them: desktop, mobile web, and mobile web's older iPhone one.
    const ADSBOT = [
      "AdsBot-Google (+http://www.google.com/adsbot.html)",
      "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; AdsBot-Google-Mobile; +http://www.google.com/mobile/adsbot.html)",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 14_7_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1.2 Mobile/15E148 Safari/604.1 (compatible; AdsBot-Google-Mobile; +http://www.google.com/mobile/adsbot.html)",
    ];
    // A headless browser, which AP's SQL leaves out of report sessions too.
    const HEADLESS =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36";
    const CRAWLERS = [...ADSBOT, HEADLESS];
    const PERSON =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    const TOKEN = { token: "rpt_ABCDEFGHIJKLMNOPQRST" };

    it.each(CRAWLERS)(
      "keeps its mark apart and leaves the journey message alone: %s",
      async (ua) => {
        const res = await POST(armRequest(TOKEN, ua));

        expect(res.status).toBe(200);
        await expect(res.json()).resolves.toEqual({ success: true });
        await vi.waitFor(() =>
          expect(markReportPriceQuotePaywallReached).toHaveBeenCalledWith({
            submissionId: 4242,
            crawler: true,
          })
        );
        expect(refreshJourneyMessage).not.toHaveBeenCalled();
      }
    );

    it("tells a crawler apart as ap_facts (20261215150000) tells its report sessions apart", () => {
      const facts = readFileSync(
        "supabase/migrations/20261215150000_crawler_paywall_label.sql",
        "utf8"
      );
      const ap = new RegExp(/crawler_q AS \([\s\S]*?~\* '([^']+)'/.exec(facts)![1]!, "i");
      for (const ua of [...CRAWLERS, PERSON]) expect(isCrawler(ua), ua).toBe(ap.test(ua));
      expect(isCrawler(PERSON)).toBe(false);
    });

    it("answers it exactly as it answers a person", async () => {
      const robot = await POST(armRequest(TOKEN, ADSBOT[0]));
      const person = await POST(armRequest(TOKEN, PERSON));

      expect(robot.status).toBe(person.status);
      expect([...robot.headers]).toEqual([...person.headers]);
      expect(await robot.json()).toEqual(await person.json());
    });

    it("takes a person's mark as a reader's, as before", async () => {
      const res = await POST(armRequest(TOKEN, PERSON));

      expect(res.status).toBe(200);
      await vi.waitFor(() => expect(refreshJourneyMessage).toHaveBeenCalledWith(4242, "paywall"));
      expect(markReportPriceQuotePaywallReached).toHaveBeenCalledWith({
        submissionId: 4242,
        crawler: false,
      });
    });
  });
});
