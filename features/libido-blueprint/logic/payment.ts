/**
 * The payment that opens the full Libido Blueprint report: the constants and the price rule its
 * routes, its sheet, its status page and the webhook share. Pure, and safe for the browser.
 *
 * The price is the reader's to choose, as on the main report since 7 Dec 2026
 * (features/report/logic/choosePrice.ts). The Master File's paywall boards (Mia 06 and 06c) draw no
 * price, so this sells the menu the main report shows its default half (`choose_399`, the half a
 * reader without a survey session gets): EUR 6.99 picked as the sheet opens, 3.99, 19.99, or an own
 * amount from EUR 0.50 to 100. EUR 0 opens nothing here: there is no free tile, and an own amount
 * has the floor.
 */
import {
  CHOOSE_PRICE_DEFAULT,
  CHOOSE_PRICE_MENUS,
  chosenPriceCents,
  type ChoosePriceOption,
} from "@features/report/logic/choosePrice";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";

/** The label on every record of this payment: Stripe metadata, purchase events. */
export const LIBIDO_JOURNEY = "libido_blueprint" as const;

/** What Stripe's page, the receipt and the purchase events call it. */
export const LIBIDO_PRODUCT_NAME = "Libido Blueprint: your full report";

/** The main report's picker whose menu this sells (see above). */
export const LIBIDO_PRICE_ARM: GatePickerArm = "choose_399";
// eslint-disable-next-line security/detect-object-injection -- a typed key of a constant table.
export const LIBIDO_MENU = CHOOSE_PRICE_MENUS[LIBIDO_PRICE_ARM];
export const LIBIDO_DEFAULT_OPTION = CHOOSE_PRICE_DEFAULT;

/** The picks a request may name: the menu's tiles and an own amount. Never `free`. */
export const LIBIDO_PRICE_OPTIONS = ["fair", "tight399", "support", "custom"] as const;
export type LibidoPriceOption = (typeof LIBIDO_PRICE_OPTIONS)[number];

/** What a pick charges in cents, or null when it can't be charged (EUR 0 never can). */
export function libidoPriceCents(
  option: ChoosePriceOption,
  amountCents: number | null | undefined
): number | null {
  if (option === "free") return null;
  return chosenPriceCents(LIBIDO_PRICE_ARM, option, amountCents);
}

/** POST: start this report's checkout. GET ?session_id=: has this session paid? */
export const LIBIDO_CHECKOUT_API = "/api/stripe/libido-blueprint";
export const LIBIDO_STATUS_API = "/api/stripe/libido-blueprint/status";

/** The page Stripe returns to, with ?session_id= after paying and ?cancelled=1 after leaving. */
export const LIBIDO_CHECKOUT_PATH = "/libido-blueprint/checkout";

/** The query the status page sends the reader back with, so the report says it was paid. */
export const LIBIDO_PAID_PARAM = "paid";

/** A private report link's token, as store.ts accepts it. */
export const LIBIDO_TOKEN_REGEX = /^[A-Za-z0-9_-]{20,64}$/;

/** A report's own address; its token is the first group. */
export const LIBIDO_REPORT_PATH_REGEX = /^\/libido-blueprint\/report\/([A-Za-z0-9_-]{20,64})$/;

/**
 * A report's own path, or null. The one gate before any redirect this payment makes: a value that
 * isn't exactly "/libido-blueprint/report/<token>" ("//evil.com", "/\evil.com", "https://evil.com",
 * "/libido-blueprint/report/../../x") is never followed.
 */
export function safeReportPath(path: string | null | undefined): string | null {
  return typeof path === "string" && LIBIDO_REPORT_PATH_REGEX.test(path) ? path : null;
}

/** A story's hash ("#6"), or "" for anything else. */
export function safeStoryHash(hash: string | null | undefined): string {
  return typeof hash === "string" && /^#\d{1,2}$/.test(hash) ? hash : "";
}

/** The reader's report, at a story, told it was just paid when `paid`: built from checked parts. */
export function reportUrl(path: string, hash: string, paid: boolean): string {
  return `${path}${paid ? `?${LIBIDO_PAID_PARAM}=1` : ""}${hash}`;
}

/**
 * The tab's way back to its report across Stripe (sessionStorage): the report's address and the
 * story it was on, "/libido-blueprint/report/<token>#6". The token never goes to Stripe, so the page
 * Stripe returns to can only find the report through what this tab kept.
 */
export const LIBIDO_RETURN_KEY = "libido-blueprint-return";

/**
 * What a tab kept (LIBIDO_RETURN_KEY), split into its checked parts: a report's path and a story's
 * hash. Null for anything else, and then the status page sends the reader nowhere.
 */
export function keptReport(kept: string | null | undefined): { path: string; hash: string } | null {
  if (!kept) return null;
  const at = kept.indexOf("#");
  const path = safeReportPath(at >= 0 ? kept.slice(0, at) : kept);
  const hash = at >= 0 ? safeStoryHash(kept.slice(at)) : "";
  return path && (at < 0 || hash) ? { path, hash } : null;
}

export type LibidoCheckoutResponse =
  /** Off to Stripe, or to the status page while a payment settles. */
  | { state: "redirect"; url: string }
  /** The report is already open: reload it. */
  | { state: "paid" }
  /** Checkout is switched off; the message says so. */
  | { state: "unavailable"; message: string }
  /** The sheet showed a price no longer on sale: reload, never charge a price not shown. */
  | { state: "price_changed" };

/** The purchase as the browser's own purchase events read it. */
export interface LibidoPurchaseSummary {
  value: number;
  currency: string;
  transaction_id: string;
  item_name: string;
  isTest: boolean;
}

export type LibidoSessionState =
  "paid" | "processing" | "open" | "expired" | "failed" | "refunded" | "unknown";

export type LibidoStatusResponse =
  | { state: "paid"; purchase: LibidoPurchaseSummary }
  | { state: Exclude<LibidoSessionState, "paid"> }
  | { state: "unavailable"; message: string };
