/**
 * What the guide's checkout and status routes answer, shared with the pages that call them.
 * Pure: safe for the browser.
 */

/**
 * POST: start (or resume) this browser's checkout; GET: from the company's site to a guide bought
 * there (app/api/stripe/guide/route.ts).
 */
export const GUIDE_CHECKOUT_API = "/api/stripe/guide";
/** GET ?session_id=: has this session paid? (app/api/stripe/guide/status/route.ts) */
export const GUIDE_STATUS_API = "/api/stripe/guide/status";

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
  /** `measured: false`: bought on the company's site without a yes to analytics, so no tool hears of it. */
  | { state: "paid"; purchase: GuidePurchaseSummary; measured?: false }
  | { state: Exclude<GuideStatusState, "paid"> }
  | { state: "unavailable"; message: string };
