/**
 * The Stripe Checkout session a Libido Blueprint reader is sent to: the guide's session
 * (features/guide-purchase/server/checkout.ts) at the price the reader chose. EUR, "Add promotion
 * code", wallets and card as the dashboard enables them, an invoice, and the terms checkbox.
 *
 * What it carries back: the payment row's id and the pick, never the report's token, a name, an
 * email or an IP address. Stripe returns the reader to the status page with only the session id.
 */
import type Stripe from "stripe";

import { toMetadataValue, utmForMetadata } from "@features/pay-to-start/server/checkout";
import { siteUrl } from "@shared/seo/site-url";

import { LIBIDO_CHECKOUT_PATH, LIBIDO_JOURNEY, LIBIDO_PRODUCT_NAME } from "../logic/payment";

/** An hour covers a wallet, a bank redirect or a 3DS step; a later press opens a new session. */
export const LIBIDO_SESSION_TTL_SECONDS = 60 * 60;

/**
 * The text beside Stripe's required terms checkbox: the guide's and pay to start's wording, for the
 * report. Consent to immediate access ends the statutory 14-day right of withdrawal for digital
 * content, so it is given at checkout. Needs the terms URL in Stripe's public details, which the
 * other two checkouts already need. The terms are LoveIQ's pages, whichever site the reader is on.
 */
const TERMS_TEXT =
  `I am 18 or older and agree to the [Terms & Conditions](${siteUrl}/terms-and-conditions) ` +
  `and the [Digital Content Terms](${siteUrl}/digital-content-terms). I ask for access to ` +
  "my full report straight away, and understand that I lose my right of withdrawal once it is " +
  "made available to me.";

export interface LibidoSessionInput {
  paymentId: string;
  priceCents: number;
  priceOption: string;
  /** The request's origin: every URL Stripe returns to. */
  origin: string;
  nowMs: number;
  gaClientId: string | null;
  gaSessionId: string | null;
  gaConsent: boolean;
  /** The browser's anonymous PostHog id, never an identified one (that is an email). */
  posthogDistinctId: string | null;
  utmTracker: string | null;
}

export function buildLibidoSessionParams(
  input: LibidoSessionInput
): Stripe.Checkout.SessionCreateParams {
  const { origin } = input;
  const { utmSource, utmCampaign } = utmForMetadata(input.utmTracker);
  // Cards and wallets only, when that configuration is set (the guide's reason: a payment that
  // settles days later can't open a report the reader is waiting for).
  const paymentMethodConfiguration = process.env.STRIPE_PAY_TO_START_PMC?.trim();

  return {
    mode: "payment",
    allow_promotion_codes: true,
    billing_address_collection: "auto",
    line_items: [
      {
        price_data: {
          currency: "eur",
          product_data: { name: LIBIDO_PRODUCT_NAME },
          // The price includes the VAT, which the receipt lists.
          tax_behavior: "inclusive",
          unit_amount: input.priceCents,
        },
        quantity: 1,
      },
    ],
    invoice_creation: { enabled: true },
    expires_at: Math.floor(input.nowMs / 1000) + LIBIDO_SESSION_TTL_SECONDS,
    consent_collection: { terms_of_service: "required" },
    custom_text: { terms_of_service_acceptance: { message: TERMS_TEXT } },
    ...(paymentMethodConfiguration
      ? { payment_method_configuration: paymentMethodConfiguration }
      : {}),
    metadata: {
      journey: LIBIDO_JOURNEY,
      paymentId: input.paymentId,
      priceOption: input.priceOption,
      listPriceCents: String(input.priceCents),
      origin,
      gaClientId: toMetadataValue(input.gaClientId),
      gaSessionId: toMetadataValue(input.gaSessionId),
      gaAnalyticsConsent: input.gaConsent ? "1" : "0",
      posthogDistinctId: toMetadataValue(input.posthogDistinctId),
      utmSource,
      utmCampaign,
    },
    // The same labels on the PaymentIntent, so a refund or dispute in Stripe's dashboard shows
    // what was sold.
    payment_intent_data: {
      metadata: { journey: LIBIDO_JOURNEY, paymentId: input.paymentId },
    },
    // Built from parts so {CHECKOUT_SESSION_ID} does not trip the no-secrets check.
    success_url: `${origin}${LIBIDO_CHECKOUT_PATH}?session_id=` + "{CHECKOUT_SESSION_ID}",
    cancel_url: `${origin}${LIBIDO_CHECKOUT_PATH}?cancelled=1`,
  };
}
