/**
 * What the guide's checkout and status routes answer, shared with the pages that call them.
 * Pure types: safe for the browser.
 */

export type GuideCheckoutResponse =
  /** Off to Stripe (or, for a payment still settling, to the status page). */
  | { state: "redirect"; url: string }
  /** This browser already owns the guide: open it. */
  | { state: "paid" }
  /** Checkout is switched off; the message says so. */
  | { state: "unavailable"; message: string }
  /** The page showed an old price: this is the one on sale. */
  | { state: "price_changed"; priceCents: number };

/** The purchase as the browser's own purchase events read it. */
export interface GuidePurchaseSummary {
  value: number;
  currency: string;
  transaction_id: string;
  item_name: string;
  isTest: boolean;
}

export type GuideStatusState =
  "paid" | "processing" | "open" | "expired" | "failed" | "refunded" | "unknown";

export type GuideStatusResponse =
  | { state: "paid"; purchase: GuidePurchaseSummary }
  | { state: Exclude<GuideStatusState, "paid"> }
  | { state: "unavailable"; message: string };
