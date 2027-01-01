import { describe, expect, it } from "vitest";
import {
  GUIDE_SESSION_TTL_SECONDS,
  buildGuideSessionParams,
  guideSessionExpiresAt,
  guideTermsText,
} from "@features/guide-purchase/server/checkout";

const ORIGIN = "https://staging.loveiq.org";

function params(overrides: Partial<Parameters<typeof buildGuideSessionParams>[0]> = {}) {
  return buildGuideSessionParams({
    guide: "body_confidence",
    priceCents: 399,
    purchaseId: 7,
    origin: ORIGIN,
    expiresAt: 1_800_000_000,
    gaClientId: "123.456",
    gaSessionId: "789",
    gaConsent: true,
    measured: true,
    posthogDistinctId: "anon-1",
    utmTracker: '{"utm_source":"instagram","utm_campaign":"guide <b>"}',
    requestIp: "1.2.3.4",
    userAgent: "Mozilla/5.0",
    ...overrides,
  });
}

describe("buildGuideSessionParams", () => {
  it("sells the guide at €3.99, tax included, once", () => {
    const p = params();
    expect(p.mode).toBe("payment");
    expect(p.line_items).toEqual([
      {
        price_data: {
          currency: "eur",
          product_data: { name: "Body confidence guide" },
          tax_behavior: "inclusive",
          unit_amount: 399,
        },
        quantity: 1,
      },
    ]);
    expect(p.allow_promotion_codes).toBe(true);
    expect(p.invoice_creation).toEqual({ enabled: true });
    expect(p.expires_at).toBe(1_800_000_000);
  });

  it("labels the session and its payment as the guide journey, without the token", () => {
    const p = params();
    expect(p.metadata).toMatchObject({
      journey: "guide",
      guide: "body_confidence",
      purchaseId: "7",
      listPriceCents: "399",
      origin: ORIGIN,
      gaClientId: "123.456",
      gaSessionId: "789",
      gaAnalyticsConsent: "1",
      posthogDistinctId: "anon-1",
      utmSource: "instagram",
      utmCampaign: "guide b",
    });
    expect(p.payment_intent_data?.metadata).toEqual({
      journey: "guide",
      guide: "body_confidence",
      purchaseId: "7",
    });
    expect(JSON.stringify(p)).not.toContain("gde_");
  });

  it("returns to the guide's status page, and a cancel to its paywall", () => {
    const p = params();
    expect(p.success_url).toBe(`${ORIGIN}/mira/guide/checkout?session_id={CHECKOUT_SESSION_ID}`);
    expect(p.cancel_url).toBe(`${ORIGIN}/mira/guide/unlock?checkout=cancelled`);
  });

  it("asks for the terms, with the right of withdrawal in plain words", () => {
    const p = params();
    expect(p.consent_collection).toEqual({ terms_of_service: "required" });
    expect(p.custom_text?.terms_of_service_acceptance?.message).toBe(guideTermsText(ORIGIN));
    expect(guideTermsText(ORIGIN)).toContain(`(${ORIGIN}/terms-and-conditions)`);
    expect(guideTermsText(ORIGIN)).toContain(`(${ORIGIN}/digital-content-terms)`);
    expect(guideTermsText(ORIGIN)).toContain("18 or older");
  });
});

describe("guideSessionExpiresAt", () => {
  it("is the same for every click inside one minute, and lives at least the TTL", () => {
    const start = Date.UTC(2026, 11, 4, 18, 0, 5);
    const a = guideSessionExpiresAt(start);
    const b = guideSessionExpiresAt(start + 50_000);
    expect(a).toBe(b);
    expect(a - Math.floor((start + 50_000) / 1000)).toBeGreaterThanOrEqual(
      GUIDE_SESSION_TTL_SECONDS
    );
    expect(GUIDE_SESSION_TTL_SECONDS).toBe(60 * 60);
  });
});
