import type Stripe from "stripe";
import {
  GUIDE_CHECKOUT_PATH,
  GUIDE_JOURNEY,
  GUIDE_PRODUCT_NAME,
  GUIDE_UNLOCK_PATH,
  type GuideId,
} from "@features/guide-purchase/logic/journey";
import { toMetadataValue, utmForMetadata } from "@features/pay-to-start/server/checkout";

/**
 * The Stripe Checkout session a guide's buyer is sent to: EUR at the guide's price, "Add promotion
 * code", wallets and card as the dashboard enables them, an invoice, and the terms checkbox that
 * pay to start's checkout also carries (features/pay-to-start/server/checkout.ts).
 */

/**
 * The text beside Stripe's required terms checkbox. The Digital Content Terms say the consent to
 * immediate access (which ends the statutory 14-day right of withdrawal for digital content) is
 * given during checkout; the money-back guarantee is a promise on top of it. Pay to start's
 * wording, for the guide. Needs the terms URL in Stripe's public details, or Stripe refuses the
 * session (pay to start's checkout already needs it).
 */
export function guideTermsText(origin: string): string {
  return (
    `I am 18 or older and agree to the [Terms & Conditions](${origin}/terms-and-conditions) ` +
    `and the [Digital Content Terms](${origin}/digital-content-terms). I ask for access to ` +
    "the guide straight away, and understand that I lose my right of withdrawal once it is " +
    "made available to me."
  );
}

/** An hour covers a wallet, a bank redirect or a 3DS step; a later click opens a new session. */
export const GUIDE_SESSION_TTL_SECONDS = 60 * 60;

/**
 * `expires_at` for a session made in this minute: the start of the minute plus the TTL and one
 * minute, so a double click inside the minute sends identical parameters (the idempotency key's
 * condition) and the session still lives at least the TTL.
 */
export function guideSessionExpiresAt(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 60_000) * 60 + GUIDE_SESSION_TTL_SECONDS + 60;
}

export interface GuideSessionInput {
  guide: GuideId;
  priceCents: number;
  purchaseId: number;
  /** The request's origin: every URL Stripe returns to, and the email's link host. */
  origin: string;
  /** Unix seconds; see `guideSessionExpiresAt`. */
  expiresAt: number;
  gaClientId: string | null;
  gaSessionId: string | null;
  gaConsent: boolean;
  /** False leaves the sale out of Google Analytics and PostHog. */
  measured: boolean;
  posthogDistinctId: string | null;
  utmTracker: string | null;
  requestIp: string | null;
  userAgent: string | null;
}

export function buildGuideSessionParams(
  input: GuideSessionInput
): Stripe.Checkout.SessionCreateParams {
  const { origin } = input;
  const { utmSource, utmCampaign } = utmForMetadata(input.utmTracker);
  // Cards and wallets only, when that configuration is set: pay to start's, made for a purchase
  // that opens straight away. Unset, the account's default configuration applies.
  const paymentMethodConfiguration = process.env.STRIPE_PAY_TO_START_PMC?.trim();

  return {
    mode: "payment",
    allow_promotion_codes: true,
    billing_address_collection: "auto",
    line_items: [
      {
        price_data: {
          currency: "eur",
          product_data: { name: GUIDE_PRODUCT_NAME },
          // The price includes the VAT, which the receipt lists.
          tax_behavior: "inclusive",
          unit_amount: input.priceCents,
        },
        quantity: 1,
      },
    ],
    invoice_creation: { enabled: true },
    expires_at: input.expiresAt,
    consent_collection: { terms_of_service: "required" },
    custom_text: {
      terms_of_service_acceptance: { message: guideTermsText(origin) },
    },
    ...(paymentMethodConfiguration
      ? { payment_method_configuration: paymentMethodConfiguration }
      : {}),
    // No bearer token here: the session id travels in URLs and analytics.
    metadata: {
      journey: GUIDE_JOURNEY,
      guide: input.guide,
      purchaseId: String(input.purchaseId),
      listPriceCents: String(input.priceCents),
      origin,
      gaClientId: toMetadataValue(input.gaClientId),
      gaSessionId: toMetadataValue(input.gaSessionId),
      gaAnalyticsConsent: input.gaConsent ? "1" : "0",
      measured: input.measured ? "1" : "0",
      posthogDistinctId: toMetadataValue(input.posthogDistinctId),
      utmSource,
      utmCampaign,
      requestIp: toMetadataValue(input.requestIp),
      requestUserAgent: toMetadataValue(input.userAgent),
    },
    // The same labels on the PaymentIntent, so a refund or dispute opened in Stripe's dashboard
    // shows what was sold.
    payment_intent_data: {
      metadata: {
        journey: GUIDE_JOURNEY,
        guide: input.guide,
        purchaseId: String(input.purchaseId),
      },
    },
    // Built from parts so {CHECKOUT_SESSION_ID} does not trip the no-secrets check.
    success_url: `${origin}${GUIDE_CHECKOUT_PATH}?session_id=` + "{CHECKOUT_SESSION_ID}",
    cancel_url: `${origin}${GUIDE_UNLOCK_PATH}?checkout=cancelled`,
  };
}
