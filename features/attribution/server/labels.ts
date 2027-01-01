/**
 * Plain-English names for every A/B arm, in one place.
 *
 * Both the Slack notifications and the /admin dashboard render arms through
 * these helpers, so the two surfaces can never disagree about what an arm is
 * called. The audience is non-technical: nobody reading a Slack message should
 * have to know that `white_prev` means the pre-rebuild landing page.
 *
 * Read the RAW stored value, and never substitute an arm for a missing one.
 *
 * This warning used to name three helpers that collapsed anything not `"white"`
 * down to `"control"`. All three are fixed now — `recordVisit.ts` stores the raw
 * value, `get_landing_variant_funnel` was corrected on 2026-08-27 and returns
 * `unknown`, and `features/admin/server/explorer.ts` was the last, on 2026-09-12.
 * A warning that names already-fixed code sends the next reader to the wrong file,
 * so it is rewritten rather than left standing.
 *
 * What the rule protects, measured 2026-09-12: **809 of 1,969 completed submissions
 * carry no arm at all**, and the real `control` arm has 53 and ran for five days in
 * June. Defaulting a missing arm to any real arm therefore does not add a rounding
 * error — it invents a 16x result for a test that was already over.
 */

import { isGatePickerArm, type GateArmStamp } from "@shared/experiments/gatePriceArm";
import type { InitialGiftArm } from "@shared/experiments/initialGiftArm";

/** The four experiment axes we can attribute a person to, server-side. */
export type ExperimentAxis = "landing" | "survey" | "pricing" | "paywall";

/**
 * The chart colours an arm may be drawn in.
 *
 * Validated as a categorical pair against the chart surface (#ffffff) with the
 * data-viz checker: lightness band PASS, chroma PASS, CVD separation 29.2 protan /
 * 33.4 tritan, normal-vision 37.3, contrast PASS. `RETIRED` is deliberately the
 * low-chroma one — a concluded arm should not compete with a live one for the eye.
 *
 * `EMERALD` joined on 2026-11-14 for V4 (round 4), the categorical order's third hue. With
 * BLUE, round 4's live pair, it validates at CVD 24.9 (deutan), normal-vision 27.2, contrast
 * PASS; with BLUE and ORANGE together, as a view of every round draws them, all pairs pass
 * (worst CVD 10.0, protan, against ORANGE; normal-vision 27.2).
 */
const SERIES = {
  BLUE: "#2563eb",
  ORANGE: "#e0552f",
  EMERALD: "#059669",
  RETIRED: "#64748b",
} as const;

export interface ArmLabel {
  /** Short name for a chart axis or a table cell, e.g. "Landing Page V2 (Survey in Hero)". */
  short: string;
  /** Sentence for Slack, e.g. "Landing Page V2: survey in the hero". */
  long: string;
  /**
   * The colour this arm is ALWAYS drawn in. Asked for on the 2026-09-16 sync:
   * "fixed colour codes for variants, e.g. preventing V1 and V2 colours from
   * swapping" — V1 blue, V2 orange, permanently.
   *
   * REQUIRED, not optional, and that is the whole point. The renderer used to
   * colour by POSITION (`first` purple, `last` orange), which meant a chart that
   * filtered an armless series out repainted the SURVIVOR in the first slot's
   * colour. Sorting the arms by label made the two live charts agree with each
   * other but does not survive a one-arm day. Binding the colour to the arm does,
   * and making the field required means a new arm cannot be added without someone
   * deciding its colour — the compiler asks.
   */
  color: string;
  /** Set when the arm is in no running comparison: charts and verdicts leave it out. */
  retired?: boolean;
  /**
   * Set beside `retired` when people still get this version outside a test, so a card doesn't call
   * it a retired arm.
   */
  served?: boolean;
}

const UNKNOWN: ArmLabel = {
  short: "Not recorded",
  long: "not recorded",
  color: SERIES.RETIRED,
};

/**
 * `unknown` is a real, expected state, not an error: the landing and survey arms
 * are only stamped when the visitor actually carried the cookie, so crawlers,
 * direct hits and anyone who predates the stamping (added 2026-06-20) legitimately
 * have no arm. Saying "not recorded" is honest; guessing an arm would not be.
 */
const LABELS: Record<ExperimentAxis, Record<string, ArmLabel>> = {
  landing: {
    // The running test, "Skip the landing page" (LANDING_VARIANT_ARMS), first so charts read it
    // in the test's order: the version that sees the landing page, the one that goes straight to
    // the survey, under the name Mark's card gives it, and the one that skips the survey's wizard
    // too. The colour follows the page, so the shown page has V4 C's emerald; LP skipped takes
    // blue, its validated pair (below), and the third orange. Checked 1 Jan 2027 with the same
    // validator: the three pass it together (CVD 10.0 protan at worst, normal vision 27.2).
    lp_shown: {
      short: "LP shown (V4 C)",
      long: "Landing page shown: V4 C, the pain-point page",
      color: SERIES.EMERALD,
    },
    lp_skipped: {
      short: "LP skipped",
      long: "Landing page skipped: straight to the survey",
      color: SERIES.BLUE,
    },
    lp_wizard_skipped: {
      short: "LP and wizard skipped",
      long: "Landing page and wizard skipped: straight to the first question",
      color: SERIES.ORANGE,
    },
    // Round 4's two arms (LANDING_PAIN_POINT_C_START_DAY to LANDING_PAIN_POINT_C_LAST_DAY).
    // `video` is V3 exactly as round 3 kept it, so it takes V3's name and blue. `pain_point_c` is
    // version C of Marcus's page (sync 24.11): V4 asking Q10003. It keeps V4's emerald, because
    // the colour follows the page. Both retired since the next landing test, so no comparison
    // draws them; #12's own readouts name them. `pain_point_c` is still served: it won, so it is
    // crawlers' page, and everyone's while the running test's switch is off. Checked 24.11 with
    // the data-viz validator: no new hue clears blue, orange and emerald at once (violets fail
    // against blue, pinks against emerald under deutan and orange in plain sight), and emerald
    // with blue passes every check (CVD 24.9 deutan, normal vision 27.2).
    video: {
      short: "Landing Page V3 (Video in Hero)",
      long: "Landing Page V3: video in the hero",
      color: SERIES.BLUE,
      retired: true,
    },
    pain_point_c: {
      short: "Landing Page V4 C (Pain Points, Turn-Ons Question)",
      long: "Landing Page V4 C: the pain-point page, asking about turn-ons",
      color: SERIES.EMERALD,
      retired: true,
      served: true,
    },
    // Round 4's B, the pain-point page as released (V4): paused at the 24.11 sync, when
    // version C took its half. Its name stays V4's, so its readouts read as before.
    pain_point: {
      short: "Landing Page V4 (Pain Points)",
      long: "Landing Page V4: the pain-point page",
      color: SERIES.EMERALD,
      retired: true,
    },
    // Marketing's naming convention (2026-08-27), adopted verbatim so the words in
    // Slack, in AP-Analytics and in a meeting are the same words. It replaced "Landing
    // page A / B (current / previous design)", which had two problems: the A/B
    // letters carried no hint of WHICH came first, and "current design" is a name
    // that goes stale the next time the page is rebuilt — the same failure already
    // documented on the pricing arms below.
    //
    // V2 is the version with question 1 in the hero, hence "Survey in Hero"; V1 is
    // the white landing that preceded that rebuild. The version numbers are the
    // identity and the parenthetical says which is which. Parentheses rather than a
    // dash because these strings are interpolated into whole sentences in the
    // digest, where a second dash reads as a break in the sentence.
    //
    // Round 3 (from LANDING_HERO_VIDEO_LAUNCH_DAY) runs V2 itself against a version
    // with the presenter video in its place. V2's arm there is a NEW value,
    // `white_card` (the page is identical; see landingVariant.ts for why the cookie
    // value had to change), so `white` is now the V2 of round 2 and the weeks after
    // it. Its label says so: the admin explorer groups rows by display name, and the
    // same name on both would pool round 3's arm A with everything before it. Still
    // orange, because V2 is orange permanently.
    white: {
      short: "Landing Page V2 (Survey in Hero, before V3)",
      long: "Landing Page V2: survey in the hero, before the V3 test",
      color: SERIES.ORANGE,
      retired: true,
    },
    // Round 3's two arms, retired with it (round 4 re-rolled their cookies). `white_card` is
    // V2 exactly as it was, so it keeps V2's name and its orange. `white_video` is V3 and
    // kept V1's blue: V1 can never share a chart with V3, as charts draw only live arms.
    // Round 4's `video` is the same V3 under a new value, so this one says "before V4",
    // as `white` says "before V3": the explorer groups by display name, and one name on
    // both would pool round 3's arm B into round 4's arm A.
    white_card: {
      short: "Landing Page V2 (Survey in Hero)",
      long: "Landing Page V2: survey in the hero",
      color: SERIES.ORANGE,
      retired: true,
    },
    white_video: {
      short: "Landing Page V3 (Video in Hero, before V4)",
      long: "Landing Page V3: video in the hero, before the V4 test",
      color: SERIES.BLUE,
      retired: true,
    },
    // CONCLUDED 2026-09-19 in favour of white (V2). proxy.ts no longer assigns it;
    // a returning visitor holding this cookie is re-rolled onto round 3's arms.
    //
    // Keeps SERIES.BLUE rather than taking SERIES.RETIRED. The colour rule Mark
    // asked for is that V1 is blue and V2 is orange PERMANENTLY; repainting V1
    // grey the day it retires would change the colour of every historical chart
    // and /admin screen that still shows the comparison — which is the exact
    // swap the fixed-colour rule exists to prevent. SERIES.RETIRED is for arms
    // with no V-number identity to protect, like the round-1 dark landing below.
    white_prev: {
      short: "Landing Page V1 (First Design)",
      long: "Landing Page V1: the first design",
      color: SERIES.BLUE,
      retired: true,
    },
    // Round-1 dark landing page. Never assigned since 2026-08-21, but ~5% of stored
    // submissions still carry it, so it needs a truthful label of its own.
    //
    // Deliberately NOT called V0 or "first". It predates the V1/V2 numbering, which
    // covers the two white designs only, and "Original dark landing page" beside
    // "Landing Page V1 (First Design)" would put two arms on screen both claiming to
    // be the first one. "before V1" is the one phrase that orders it without
    // competing for the name.
    control: {
      short: "Dark landing page (before V1)",
      long: "Landing page: the original dark design, before V1",
      color: SERIES.RETIRED,
      retired: true,
    },
  },
  survey: {
    white: { short: "White survey", long: "Survey questions: white", color: SERIES.BLUE },
    // Concluded 2026-08-25 in favour of white. The AXIS is retired too — it is
    // absent from every live-axis list, the same as `paywall` — but the flag is
    // what makes `activeArms("survey")` truthful, and it is a second guard: if
    // anyone re-adds the axis to CHART_AXES, `rowsForAxis` drops this arm and the
    // comparison collapses to one arm rather than quietly reviving a dead test.
    dark: {
      short: "Dark survey",
      long: "Survey questions: dark",
      color: SERIES.RETIRED,
      retired: true,
    },
  },
  pricing: {
    // No "(lower)" / "(higher)" here on purpose. These labels said A was the lower
    // arm, which was true for pricing 2.0 and became FALSE on 2026-08-24 when 2.1
    // raised A above B (A 39.99/49.99/59 vs B 29/39/49). Nothing failed — the
    // label just quietly started lying to Slack and /admin about which price a
    // buyer was shown. A direction baked into a name goes stale silently every
    // time the test flips, so the name identifies the arm and the surrounding
    // numbers (the amount paid, the digest's rates) carry the direction.
    // Retired 2026-08-31: the higher-priced arm was dropped and the axis concluded.
    // A was the CHEAPER arm until the 2.1 flip on 2026-08-24 and the dearer one after
    // it, which is why the label says neither.
    A: {
      short: "Pricing A",
      long: "Pricing: group A",
      color: SERIES.RETIRED,
      retired: true,
    },
    // The surviving 2.x list from 2026-08-31 until Pricing 3.0 replaced it. Grey like A
    // and C: it is never drawn beside A3 and B3, which take the live pair below.
    B: {
      short: "Pricing B",
      long: "Pricing: group B",
      color: SERIES.RETIRED,
      retired: true,
    },
    // Retired 2026-06 in the 3-bucket → 2-bucket cut. Legacy quotes still read back as C.
    C: {
      short: "Pricing C",
      long: "Pricing: group C",
      color: SERIES.RETIRED,
      retired: true,
    },
    // Pricing 3.0: "All 14" and the single report on two price lists, 50/50. New
    // letters rather than A and B again, so the concluded 2.x test's rows can never
    // pool into this one (reportPricing.ts, PLAN_BUCKETS). The validated live pair,
    // list A blue and list B orange, for good. Named by what the reader pays, not by
    // letter (founder, 2026-10-06): A3 is the higher list (€39.99 all 14, €29.99
    // single), B3 the lower one (€6.99, €4.99; €19.99 and €14.99 until 2026-10-08).
    A3: { short: "Pricing 3.0 higher", long: "Pricing 3.0: higher prices", color: SERIES.BLUE },
    B3: { short: "Pricing 3.0 lower", long: "Pricing 3.0: lower prices", color: SERIES.ORANGE },
  },
  // Whole axis concluded, and the forced wall itself was removed on 2026-08-31,
  // so NEITHER arm is assigned any more — both carry `retired` for the same
  // second-guard reason as the survey axis above. Stored rows still read back
  // with a truthful label; `activeArms("paywall")` is correctly empty.
  paywall: {
    treatment: {
      short: "Forced paywall",
      long: "Paywall: forced — had to pay to read on",
      color: SERIES.RETIRED,
      retired: true,
    },
    control: {
      short: "Dismissible paywall",
      long: "Paywall: dismissible — could close it",
      color: SERIES.RETIRED,
      retired: true,
    },
  },
};

/**
 * Own-property lookup, never an inherited one.
 *
 * `LABELS[axis]` is an object literal, so it inherits every `Object.prototype`
 * member: `LABELS.landing.constructor` is a function, not `undefined`, and
 * `?? UNKNOWN` cannot catch it because a function is not nullish. That matters
 * because an arm is a RAW string off `utm_tracker` — `readStampedArms`
 * deliberately does not allowlist it, and `app/api/survey/route.ts` stores the
 * client's blob verbatim whenever no arm cookie is present — so `constructor`,
 * `__proto__` or `toString` reaches here from any crafted client.
 *
 * Two things went wrong without this. `armLabel` returned an object whose
 * `short` was `undefined`, which the compact Slack layout then called
 * `.indexOf()` on and THREW — and in the backfill cron one throw abandons the
 * rest of the run. And `isKnownArm`, which is the whitelist deciding what
 * reaches the conversion digest and the axis trends, answered `true` for an arm
 * nobody has ever assigned.
 */
function ownArm(axis: ExperimentAxis, arm: string): ArmLabel | undefined {
  // eslint-disable-next-line security/detect-object-injection -- axis is a closed union.
  const table = LABELS[axis];
  // eslint-disable-next-line security/detect-object-injection -- own-property checked on the line above.
  return Object.prototype.hasOwnProperty.call(table, arm) ? table[arm] : undefined;
}

/** Look up an arm's labels. Never throws; unrecognised or absent values read as "not recorded". */
export function armLabel(axis: ExperimentAxis, arm: string | null | undefined): ArmLabel {
  if (!arm) return UNKNOWN;
  return ownArm(axis, arm) ?? UNKNOWN;
}

/**
 * The colour an arm is drawn in, everywhere, always.
 *
 * Callers pass this into the chart payload rather than letting the renderer pick
 * by series position, so an arm keeps its colour when the other arm has no data
 * that day, across the several charts in one Slack message, and from one day's
 * message to the next.
 */
export function armColor(axis: ExperimentAxis, arm: string | null | undefined): string {
  return armLabel(axis, arm).color;
}

/** Every arm we actively assign for an axis, in a stable order for charts. Excludes retired arms. */
export function activeArms(axis: ExperimentAxis): string[] {
  // eslint-disable-next-line security/detect-object-injection -- axis is a closed union.
  return Object.entries(LABELS[axis])
    .filter(([, label]) => !label.retired)
    .map(([arm]) => arm);
}

/** True when the value is an arm we know about (retired ones included). */
export function isKnownArm(axis: ExperimentAxis, arm: string | null | undefined): boolean {
  return Boolean(arm && ownArm(axis, arm));
}

/** Human name for the experiment itself, for chart titles and Slack section headings. */
export const AXIS_TITLES: Record<ExperimentAxis, string> = {
  landing: "Landing page design",
  survey: "Survey design",
  pricing: "Report pricing",
  paywall: "Paywall style",
};

/**
 * Mark's 50/50 of the EUR 1.99 page (shared/experiments/gateRevealArm.ts), named for
 * #incoming-surveys (Mark, 17 Nov: "whether the Core Archetype was shown or not"), the price
 * test that replaced it (shared/experiments/gatePriceArm.ts, Marcus 24 Nov: "A · Fixed €1.99",
 * "B · Choose your price") and the picker test that replaced that (Marcus 7 Dec: "turn 1.99 to
 * 3.99"), all stamped under the same key. The picker test's halves sit under their own title
 * (gateTestTitle): nobody meets a EUR 1.99 page while it runs. Kept apart from ExperimentAxis
 * on purpose: the axes drive the readouts, the trends and the digest, and none of them reads
 * these tests yet.
 */
export const GATE_REVEAL_TITLE = "€1.99 page";

/** The picker test's title: both its halves choose their price. */
export const GATE_PICKER_TITLE = "Choose your price";

export const GATE_REVEAL_LABELS: Record<GateArmStamp, string> = {
  reveal: "Core Archetype shown (new page)",
  control: "Core Archetype not shown (today's page)",
  choose: "Choose your price (new page)",
  fixed: "Fixed €1.99 (today's page)",
  choose_199: "With €1.99 (today's version)",
  choose_399: "With €3.99 (new version)",
};

/** The title a half's row sits under: the picker test's own, or the EUR 1.99 page's. */
export function gateTestTitle(arm: GateArmStamp): string {
  return isGatePickerArm(arm) ? GATE_PICKER_TITLE : GATE_REVEAL_TITLE;
}

/**
 * The E07 gift email's holdout (shared/experiments/initialGiftArm.ts), named for the Slack
 * posts. Kept apart from ExperimentAxis like the 50/50 above: no readout reads it through the
 * axes. `gift` was handed the Core Archetype free a day after the EUR 1.99 page stopped them.
 */
export const GIFT_EMAIL_TITLE = "Gift email (E07)";

export const GIFT_EMAIL_LABELS: Record<InitialGiftArm, string> = {
  gift: "Gifted (Core Archetype free on day 1)",
  holdout: "Held out (no gift email)",
};

/**
 * A reader whose first page was not the landing page (/survey, a glossary term): the landing
 * test's cookie is set on "/" only, so they were in no arm, and "Not recorded" would read as
 * a stamp that failed.
 */
export const NO_LANDING_PAGE = "No landing page";
