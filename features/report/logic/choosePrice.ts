import type { GatePickerArm } from "@shared/experiments/gatePriceArm";

/**
 * What a reader on "Choose your price" can pay for the pre-unlock, on either half of the picker
 * test (shared/experiments/gatePriceArm.ts). Every price opens the same pre-unlock as the
 * EUR 1.99 page does, its EUR 10 credit included ("Every price includes €10 off").
 *
 * - `choose_199`, today's picker (Marcus's board "Paygate · €1,99 (Figma recreation) copy 3",
 *   his hotfix of 27 Nov 2026 to the RFD's "copy 2" of 24 Nov): EUR 1.99 ("If money is tight"),
 *   6.99 (picked as the page opens), 19.99, or an amount they type.
 * - `choose_399`, Marcus's (board "copy 4", 7 Dec 2026): EUR 6.99 first and picked, 3.99 ("If
 *   the money is tight", Fatih's words) where 1.99 was, 19.99, or an amount they type. EUR 3.99
 *   is a pick of its own, `tight399`, so its sales never mix with the EUR 1.99 `tight` ones.
 *
 * EUR 0 has had no tile since 27 Nov: a reader who types 0 as their own amount is asked "Are you
 * sure?" first (the board "Custom €0,00 · Are you sure?"), and only its "Yes, continue for free"
 * sends the pick `free`. The pick keeps its name, so every reader of `priceOption: "free"` (the
 * EUR 0 row, its credit, the admin's free claims) reads it as before.
 *
 * One list for the page and the server: the page draws the reader's picker, and POST
 * /api/stripe/initial-unlock charges only what `chosenPriceCents` gives back for it, never a
 * price the browser names and never a tile the reader's picker doesn't show.
 */

export type ChoosePriceOption = "free" | "tight" | "tight399" | "fair" | "support" | "custom";

/** The picks with a tile and a price of their own. */
export type ChoosePriceTileOption = "tight" | "tight399" | "fair" | "support";

export interface ChoosePriceTile {
  option: ChoosePriceTileOption;
  cents: number;
}

const TILE_CENTS: Readonly<Record<ChoosePriceTileOption, number>> = {
  tight: 199,
  tight399: 399,
  fair: 699,
  support: 1999,
};

const tile = <O extends ChoosePriceTileOption>(option: O) => ({
  option,
  // eslint-disable-next-line security/detect-object-injection -- a typed key of a constant table.
  cents: TILE_CENTS[option],
});

/**
 * Each picker's three tiles with a price, in its board's order: the grid fills two to a row,
 * and the fourth tile is the reader's own amount.
 */
export const CHOOSE_PRICE_MENUS = {
  choose_199: [tile("tight"), tile("fair"), tile("support")],
  choose_399: [tile("fair"), tile("tight399"), tile("support")],
} as const satisfies Readonly<Record<GatePickerArm, ReadonlyArray<ChoosePriceTile>>>;

/** The tiles a picker shows, by their picks. */
export type MenuOption<A extends GatePickerArm> = (typeof CHOOSE_PRICE_MENUS)[A][number]["option"];

/** The tile picked as the page opens, on both pickers: EUR 6.99. */
export const CHOOSE_PRICE_DEFAULT: ChoosePriceTileOption = "fair";

/** A picker's tile for when money is tight: EUR 1.99 on today's, 3.99 on Marcus's. */
export function tightOption(arm: GatePickerArm): ChoosePriceTileOption {
  return arm === "choose_399" ? "tight399" : "tight";
}

/**
 * The reader's own amount, in cents. The floor is Stripe's: it takes no card payment under
 * EUR 0.50 (reportPricing.ts STRIPE_MIN_CHARGE_CENTS), and EUR 0 is the `free` pick, asked for
 * again on the page. The ceiling keeps a slipped decimal ("699" for 6.99) from becoming a EUR 699
 * charge.
 */
export const CHOOSE_PRICE_CUSTOM_MIN_CENTS = 50;
export const CHOOSE_PRICE_CUSTOM_MAX_CENTS = 10_000;

const OPTIONS: ReadonlySet<unknown> = new Set<ChoosePriceOption>([
  "free",
  "tight",
  "tight399",
  "fair",
  "support",
  "custom",
]);

export function isChoosePriceOption(value: unknown): value is ChoosePriceOption {
  return OPTIONS.has(value);
}

/** A tile's price in cents. */
export function tileCents(option: ChoosePriceTileOption): number {
  // eslint-disable-next-line security/detect-object-injection -- a typed key of a constant table.
  return TILE_CENTS[option];
}

/**
 * What the reader pays for an option on their picker, in cents: EUR 0 for `free`, a tile's own
 * price when their picker shows that tile, or for their own amount, the amount when it lies
 * within the floor and the ceiling. Null when it can't be charged.
 */
export function chosenPriceCents(
  arm: GatePickerArm,
  option: ChoosePriceOption,
  amountCents?: number | null
): number | null {
  if (option === "free") return 0;
  if (option !== "custom") {
    // eslint-disable-next-line security/detect-object-injection -- a typed key of a constant table.
    return CHOOSE_PRICE_MENUS[arm].find((t) => t.option === option)?.cents ?? null;
  }
  if (typeof amountCents !== "number" || !Number.isSafeInteger(amountCents)) return null;
  return amountCents >= CHOOSE_PRICE_CUSTOM_MIN_CENTS &&
    amountCents <= CHOOSE_PRICE_CUSTOM_MAX_CENTS
    ? amountCents
    : null;
}

/**
 * The amount a reader typed, in cents: "6,99", "6.99", "7" and "€ 7" all read, a comma or a
 * point for the cents (a German keyboard's decimal key types a comma). Null for anything else,
 * three decimals included: a price has cents, never a fraction of one.
 */
export function parseAmountCents(text: string): number | null {
  const plain = text.replace(/[\s€]/g, "").replace(",", ".");
  const [whole = "", cents, ...more] = plain.split(".");
  if (more.length > 0 || !/^\d{0,6}$/.test(whole)) return null;
  if (cents !== undefined && !/^\d{0,2}$/.test(cents)) return null;
  if (!whole && !cents) return null;
  return Math.round(Number.parseFloat(plain) * 100);
}

/** An own amount of EUR 0 ("0", "0,00", "€ 0"): the free result, asked about before it is taken. */
export function isFreeOwnAmount(text: string): boolean {
  return parseAmountCents(text) === 0;
}

/**
 * A link's way to "Are you sure?" (Fatih, 18 Dec 2026, for I1's "Open it for €0"): `?free=1` on
 * the report opens a picker's page with that sheet up, as the exit page's "Unlock for €0" opens
 * it. It takes nothing itself: only the sheet's "Yes, continue for free" takes EUR 0. ReportPage
 * reads it, and drops it from the address once the page has used it.
 */
export const ZERO_SHEET_PARAM = "free";
