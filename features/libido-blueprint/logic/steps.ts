import type { Part } from "./items";

/**
 * The steps we count ourselves (libido_blueprint_step) for everyone who takes the test, cookies or
 * not, in the order they come. The table's CHECK lists the same ones (20261225230000). Part 6 is left
 * out, because only a reader with a partner gets it. The last three are of a report not paid for yet
 * (reportCounter, server/store.ts).
 */
export const LIBIDO_STEPS = [
  "libido_view",
  "libido_start",
  "libido_part_1",
  "libido_part_2",
  "libido_part_3",
  "libido_part_4",
  "libido_part_5",
  "libido_closing",
  "libido_details",
  "libido_report",
  "libido_paywall",
  "libido_prices",
] as const;

export type LibidoStepName = (typeof LIBIDO_STEPS)[number];

/** The step each part of the survey counts as, once its first screen shows. */
export const PART_STEP: Partial<Record<Part, LibidoStepName>> = {
  sesii: "libido_part_1",
  sdi2: "libido_part_2",
  desire: "libido_part_3",
  body: "libido_part_4",
  lately: "libido_part_5",
  closing: "libido_closing",
};
