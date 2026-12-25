import { getBreaker } from "@shared/http/circuit-breaker";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import {
  DEFAULT_REPORT_PURCHASE_PLAN_ID,
  OFFERED_REPORT_PURCHASE_PLAN_IDS,
  type ReportPurchasePlanId,
} from "@features/checkout/server/reportPurchase";
import {
  resolveSubmissionAccessContext,
  ensurePersonalReportForSubmission,
} from "@features/report/server/personalReport";
import { parseUtmSource } from "@features/survey/server/utils";
import { hasBoundEntitlement } from "@features/pay-to-start/server/entitlement";
import {
  INITIAL_UNLOCK_CREDIT_CENTS,
  isInitialUnlockPlan,
} from "@features/report/logic/initialUnlock";
import { INITIAL_UNLOCK_GIFT } from "@features/report/logic/initialUnlockGate";
import { readInitialGateState } from "@features/report/server/initialGateState";
import logger from "@shared/observability/logger";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import { supabaseRestUrl } from "@shared/env/supabase-urls";
import { FULL_REPORT_LIST_CENTS } from "./listPrice";

const SUPABASE_TIMEOUT_MS = 8_000;
const QUOTE_VALIDITY_MS = 21 * 24 * 60 * 60 * 1_000;

/**
 * Pricing reset 2026-06: the per-plan time-decay ladder (−10/−30/−50/−70% over
 * 14 days) was RETIRED in favour of flat, predictable prices (see PLAN_BUCKETS).
 * Both ladders now collapse to a single no-decay step, so `getDiscountAdjustment`
 * always returns step 0 / ×1 and `current_price` equals the flat starting price
 * at every age. Nurture discounts still exist as Stripe promotion codes
 * (50/75/100%) applied at checkout — independent of this ladder.
 */
const PLAN_LADDER_ESSENTIALS_FULL = [{ delayMs: 0, multiplier: 1, step: 0 }] as const;
const PLAN_LADDER_ALL = [{ delayMs: 0, multiplier: 1, step: 0 }] as const;
const PLAN_LADDERS = {
  essentials: PLAN_LADDER_ESSENTIALS_FULL,
  full_report: PLAN_LADDER_ESSENTIALS_FULL,
  core: PLAN_LADDER_ESSENTIALS_FULL,
  all_reports: PLAN_LADDER_ALL,
} as const satisfies Record<
  ReportPurchasePlanId,
  ReadonlyArray<{ delayMs: number; multiplier: number; step: number }>
>;

/**
 * The survey answers pricing is allowed to read: country (15001) and the behavioural
 * spend band (16012). Nothing else.
 *
 * `03005`, `03010` and `03012` used to be here. They are sexual-preference answers —
 * Article 9 special-category data — and reading them produced `fantasySignalCount`, which
 * added 20 points to the engagement score, was written to `report_price_quote`, and was
 * passed onward to Stripe as checkout metadata and into purchase analytics. The uplift
 * flag only ever stopped it changing a PRICE; it never stopped the value being derived,
 * stored against a payment record and shared with a processor.
 *
 * They are removed rather than gated, because a gate leaves the derivation running: the
 * quote row keeps a column populated from those answers whether or not anything reads it.
 * Do not add a sexual-preference qid back to this list.
 *
 * 16009 does not belong here either, for a different reason. It asks which of four priced
 * formats someone would buy first, and its options carry euro amounts — hypothetical ones,
 * there to rank the formats against each other, not to charge anyone. Feeding them into
 * pricing would break in both directions: the reader could be quoted a number they were
 * shown in a survey, and the measurement would stop being clean, because a preference
 * stated before the paywall would then be entangled with the price it produced.
 */
const PRICING_SIGNAL_QIDS = ["15001", "16012"] as const;

const PRICING_SIGNAL_SELECT = [
  "answer_text",
  "survey_question!inner(frontend_qid)",
  "answer_option!fk_ssa_answer_option(option_text)",
].join(",");

/**
 * The price list: Pricing 3.0, the `Pricing_3.0` tab of the "Tracking & Pricing" sheet
 * in Drive, agreed at the 1 Oct sync and launched with the new paygate (Figma
 * 1382:2557). Two products, two price lists, 50/50:
 *
 *   all_reports  "All 14 Archetype Reports"     A3 €39.99 (strike €49.99)   B3 €6.99 (strike €9.99)
 *   full_report  "Only Your Highest Archetype"  A3 €29.99 (no strike)       B3 €4.99 (no strike)
 *
 * A3 is the price the Figma frames show; B3 is the "one lower price tier" Marcus asked
 * for beside it. B3 was €19.99 (strike €29.99) and €14.99 until the sheet lowered it on
 * 2026-10-08 (re-synced by 20261008120000). `startingCents` is what the reader is charged and `msrpCents` the
 * struck-out anchor; a bucket priced at its own anchor draws no strike.
 *
 * WHY "A3"/"B3" AND NOT "A"/"B". `experiment_group` already holds A and B from the
 * 2.x test concluded on 2026-08-31 (A 822 / B 829 finished surveys, recorded in the
 * Notion Test Repository), and every reader of the column — get_arm_cohorts, the axis
 * trends, the Slack journey, /admin — treats a value as one arm for all time. Reusing
 * the letters would have pooled the old test into the new one.
 *
 * The arm is a pure function of the report id (`pricingArmForReport`), so all of a
 * reader's quotes agree and the re-sync migration can assign the same arm in SQL.
 *
 * Existing quotes are frozen on create, so a change here reprices ONLY new
 * quotes: the stored msrp/starting_price, initial_price and current_price each
 * independently pin an existing row to its old price. Every change here
 * therefore needs a matching re-sync of unpurchased rows, or it silently does
 * nothing for everyone who already has a quote (see
 * supabase/migrations/*_pricing_3_*.sql). The arm and list price a re-sync moves
 * a quote from are kept by report_price_quote_arm_history's trigger
 * (20261016170000), so an ended test is still read in the list each quote was dealt.
 *
 * `essentials` and `core` are no longer offered (REPORT_PURCHASE_PLANS); their one
 * bucket stays so a historical row still rehydrates, and a fresh quote for either
 * throws in `mustGetBucket` because no 3.0 arm exists for it.
 */
// "C" retired 2026-06, "A"/"B" with the 2.x test on 2026-08-31 and 2026-10-05. All
// stay in the union so legacy quotes stamped with them still rehydrate — they read
// msrp/starting off the stored row, and bucketFromCode → null is handled
// gracefully downstream.
export type PricingBucketCode = "A" | "B" | "C" | "A3" | "B3";
interface PricingBucket {
  code: PricingBucketCode;
  weight: number; // out of 100
  msrpCents: number;
  startingCents: number;
}
const PLAN_BUCKETS: Record<ReportPurchasePlanId, readonly PricingBucket[]> = {
  // Retired (2026-07); kept for historical rows only.
  essentials: [{ code: "B", weight: 100, msrpCents: 2999, startingCents: 999 }],
  full_report: [
    {
      code: "A3",
      weight: 50,
      msrpCents: FULL_REPORT_LIST_CENTS,
      startingCents: FULL_REPORT_LIST_CENTS,
    },
    { code: "B3", weight: 50, msrpCents: 499, startingCents: 499 },
  ],
  // Retired with Pricing 3.0; kept for historical rows only.
  core: [{ code: "B", weight: 100, msrpCents: 8700, startingCents: 3900 }],
  all_reports: [
    { code: "A3", weight: 50, msrpCents: 4999, startingCents: 3999 },
    { code: "B3", weight: 50, msrpCents: 999, startingCents: 699 },
  ],
};

const COUNTRY_CODE_TO_TIER: Record<
  string,
  { multiplier: number; tier: "tier_1" | "tier_2" | "tier_3" | "tier_4" | "tier_5" | "default" }
> = {
  US: { multiplier: 1.2, tier: "tier_1" },
  CH: { multiplier: 1.2, tier: "tier_1" },
  NO: { multiplier: 1.2, tier: "tier_1" },
  DK: { multiplier: 1.2, tier: "tier_1" },
  SG: { multiplier: 1.2, tier: "tier_1" },
  AE: { multiplier: 1.2, tier: "tier_1" },
  DE: { multiplier: 1, tier: "tier_2" },
  FR: { multiplier: 1, tier: "tier_2" },
  UK: { multiplier: 1, tier: "tier_2" },
  GB: { multiplier: 1, tier: "tier_2" },
  NL: { multiplier: 1, tier: "tier_2" },
  SE: { multiplier: 1, tier: "tier_2" },
  CA: { multiplier: 1, tier: "tier_2" },
  AU: { multiplier: 1, tier: "tier_2" },
  PL: { multiplier: 0.8, tier: "tier_3" },
  CZ: { multiplier: 0.8, tier: "tier_3" },
  HU: { multiplier: 0.8, tier: "tier_3" },
  RO: { multiplier: 0.8, tier: "tier_3" },
  GR: { multiplier: 0.8, tier: "tier_3" },
  TR: { multiplier: 0.8, tier: "tier_3" },
  BR: { multiplier: 0.6, tier: "tier_4" },
  MX: { multiplier: 0.6, tier: "tier_4" },
  AR: { multiplier: 0.6, tier: "tier_4" },
  CL: { multiplier: 0.6, tier: "tier_4" },
  CO: { multiplier: 0.6, tier: "tier_4" },
  IN: { multiplier: 0.5, tier: "tier_5" },
  ID: { multiplier: 0.5, tier: "tier_5" },
  PH: { multiplier: 0.5, tier: "tier_5" },
  VN: { multiplier: 0.5, tier: "tier_5" },
};

const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  ARGENTINA: "AR",
  AUSTRALIA: "AU",
  BELGIUM: "BE",
  BRAZIL: "BR",
  CANADA: "CA",
  CHILE: "CL",
  COLOMBIA: "CO",
  CZECHIA: "CZ",
  "CZECH REPUBLIC": "CZ",
  DENMARK: "DK",
  FRANCE: "FR",
  GERMANY: "DE",
  GREECE: "GR",
  HUNGARY: "HU",
  INDIA: "IN",
  INDONESIA: "ID",
  MEXICO: "MX",
  NETHERLANDS: "NL",
  NORWAY: "NO",
  PHILIPPINES: "PH",
  POLAND: "PL",
  ROMANIA: "RO",
  SINGAPORE: "SG",
  SWEDEN: "SE",
  SWITZERLAND: "CH",
  TURKEY: "TR",
  "UNITED ARAB EMIRATES": "AE",
  "UNITED KINGDOM": "GB",
  "UNITED STATES": "US",
  USA: "US",
  VIETNAM: "VN",
};

const PRICING_SESSION_ID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** "A"/"B" are the concluded 2.x test, read back only; new quotes carry "A3"/"B3". */
export type PricingExperimentGroup = "A" | "B" | "A3" | "B3";
export type PricingDeviceType = "iOS" | "Android" | "Desktop";
export type PricingTrafficSource =
  "direct" | "newsletter" | "google" | "instagram" | "tiktok" | "other";
export type PricingBehavioralBucket = "zero" | "light" | "moderate" | "consistent" | "serious";

export interface ReportPriceQuoteSnapshot {
  id: number;
  plan: ReportPurchasePlanId;
  currency: "EUR";
  experimentGroup: PricingExperimentGroup;
  basePriceBucket: string;
  basePriceCents: number;
  /**
   * MSRP / retail anchor for the bucket — this is the strike-out "old price"
   * shown in the discount email and pricing modal. Persisted on the quote row
   * so the strike is stable even if the pricing table changes later.
   */
  msrpCents: number;
  /**
   * Pre-ladder sale price (MSRP × bucket-specific discount: 0.75 for
   * Essentials, 0.5 for Full/All). The time-based discount ladder scales
   * relative to this value, not to MSRP.
   */
  startingPriceCents: number;
  currentPriceCents: number;
  initialPriceCents: number;
  /**
   * What the reader is shown and what Stripe charges. Every price surface and the
   * Stripe line item read THIS, so the screen and the invoice cannot disagree.
   *
   * Equal to `currentPriceCents` since the +2 EUR urgency surcharge was removed on
   * 2026-08-31. Kept as its own field because it is the one name for "the amount we
   * charge", and collapsing it would edit every price surface on the money path for
   * no change in behaviour.
   */
  chargedPriceCents: number;
  /**
   * The credit taken off `chargedPriceCents`, never more than the price. Absent or 0 when
   * nothing is credited. All 14: what was already paid on the report (`applyUpgradeCredit`).
   * The full report: the initial unlock's EUR 10 (`applyInitialCredit`), see `creditKind`.
   */
  upgradeCreditCents?: number;
  /** All 14 only: everything already paid on the report, which the pay screen names. */
  upgradePaidCents?: number;
  /**
   * Which credit `upgradeCreditCents` is: "initial" for the initial unlock's EUR 10 off the
   * full report; absent for All 14's upgrade credit. The pay screen's line and Stripe's
   * coupon name follow it.
   */
  creditKind?: "initial";
  discountMultiplier: number;
  discountStep: number;
  pricingClusterId: string;
  countryTier: string;
  countryMultiplier: number;
  deviceType: PricingDeviceType;
  deviceMultiplier: number;
  trafficSource: PricingTrafficSource;
  trafficMultiplier: number;
  behavioralBucket: PricingBehavioralBucket;
  behavioralMultiplier: number;
  engagementScore: number;
  engagementMultiplier: number;
  reportPreviewViews: number;
  surveyDurationMs: number | null;
  initialPriceTimestamp: string;
  expiresAt: string;
  checkoutStartedAt: string | null;
  purchasedAt: string | null;
  viewCount: number;
}

/**
 * A reader's live quotes, one per OFFERED plan (`OFFERED_REPORT_PURCHASE_PLAN_IDS`).
 * Partial because the retired plans are never quoted: reading `.core` gives
 * undefined, which every price surface already treats as "no price".
 */
export type ReportPriceQuotes = Partial<Record<ReportPurchasePlanId, ReportPriceQuoteSnapshot>>;

interface ServiceFetchOptions {
  body?: string;
  headers?: Record<string, string>;
  method?: string;
  timeoutMs?: number;
}

interface SurveySubmissionContextRow {
  app_user:
    | {
        email?: string | null;
        id?: number | null;
        utm_tracker?: string | null;
        user_profile?:
          | {
              location_primary?: string | null;
            }
          | Array<{
              location_primary?: string | null;
            }>
          | null;
      }
    | Array<{
        email?: string | null;
        id?: number | null;
        utm_tracker?: string | null;
        user_profile?:
          | {
              location_primary?: string | null;
            }
          | Array<{
              location_primary?: string | null;
            }>
          | null;
      }>
    | null;
  duration_ms: number | null;
  id: number;
  user_id: number | null;
  utm_tracker: string | null;
}

interface SubmissionAnswerRow {
  answer_option: {
    option_text?: string | null;
  } | null;
  answer_text: string | null;
  survey_question: {
    frontend_qid: string;
  } | null;
}

interface ReportPriceQuoteRow {
  id: number;
  personal_report_id: number;
  survey_submission_id: number;
  user_id: number | null;
  plan: ReportPurchasePlanId;
  currency: string;
  experiment_group: PricingExperimentGroup;
  /**
   * Forced-paywall A/B arm for this report ("treatment" | "control"), stamped
   * once at first quote persist. Consent-independent denominator for the
   * experiment, which was removed on 2026-08-31. READ-ONLY now: nothing writes
   * this any more, and it survives so historical rows still report truthfully
   * (see get_forced_paywall_ab RPC). Nullable for rows written
   * before the 2026-05 column migration.
   */
  forced_paywall_arm?: "treatment" | "control" | null;
  base_price_bucket: string;
  base_price: number;
  /** MSRP anchor in EUR (numeric). Nullable for rows written before the 2026-04 pricing migration. */
  msrp?: number | null;
  /** Starting-sale price in EUR (numeric). Nullable for legacy rows. */
  starting_price?: number | null;
  current_price: number;
  initial_price: number;
  discount_step: number;
  discount_multiplier: number;
  pricing_cluster_id: string;
  country_tier: string;
  country_multiplier: number;
  device_type: PricingDeviceType;
  device_multiplier: number;
  traffic_source: PricingTrafficSource;
  traffic_multiplier: number;
  behavioral_bucket: PricingBehavioralBucket;
  behavioral_multiplier: number;
  engagement_score: number;
  engagement_multiplier: number;
  report_preview_views: number;
  fantasy_signal_count: number;
  survey_duration_ms: number | null;
  initial_price_timestamp: string;
  expires_at: string;
  checkout_started_at: string | null;
  purchased_at: string | null;
  metadata: Record<string, unknown> | null;
  view_count: number;
}

interface SessionLockedQuote {
  currentPriceCents: number;
  discountMultiplier: number;
  discountStep: number;
  lockedAt: string;
}

interface StoredSessionLock extends SessionLockedQuote {
  pricingSessionId: string;
}

interface SnapshotOverride {
  currentPriceCents: number;
  discountMultiplier: number;
  discountStep: number;
}

interface BuiltQuotePayload {
  payload: {
    base_price: number;
    base_price_bucket: string;
    msrp: number;
    starting_price: number;
    behavioral_bucket: PricingBehavioralBucket;
    behavioral_multiplier: number;
    checkout_started_at: string | null;
    country_multiplier: number;
    country_tier: string;
    currency: "EUR";
    current_price: number;
    device_multiplier: number;
    device_type: PricingDeviceType;
    discount_multiplier: number;
    discount_step: number;
    experiment_group: PricingExperimentGroup;
    engagement_multiplier: number;
    engagement_score: number;
    expires_at: string;
    fantasy_signal_count: number;
    initial_price: number;
    initial_price_timestamp: string;
    last_viewed_at: string;
    metadata: Record<string, unknown>;
    plan: ReportPurchasePlanId;
    pricing_cluster_id: string;
    purchased_at: string | null;
    report_preview_views: number;
    survey_duration_ms: number | null;
    traffic_multiplier: number;
    traffic_source: PricingTrafficSource;
    updated_date_time: string;
    view_count: number;
  };
  snapshotOverride: SnapshotOverride | null;
}

interface PricingContext {
  personalReportId: number;
  reportToken: string | null;
  submissionId: number;
  surveyDurationMs: number | null;
  previewViews: number;
  userId: number | null;
  userAgent: string | null;
  utmTracker: string | null;
  countryCode: string | null;
  behavioralAnswer: string | null;
  /**
   * The EUR 1.99 gate's two facts, when the caller already has them (the report route):
   * the report is in the gate's cohort, the reader holds the initial unlock. Left undefined,
   * a first quote looks them up (`pinsListPrice`).
   */
  initialGateCohort?: boolean;
  initialUnlock?: boolean;
}

/**
 * Who is quoted on arm A3, the list price, instead of their report's hash arm: pay to
 * start's readers (either offer, bound to this survey) and the EUR 1.99 gate's (its cohort,
 * and anyone holding the initial unlock, paid or gifted). They are out of the price test's
 * readouts, the EUR 10 initial credit must leave EUR 19.99 rather than make the EUR 4.99
 * arm free (`applyInitialCredit` credits A3 alone), and a full-journey buyer on B3 got All
 * 14 (EUR 6.99 less what they paid) for nothing. What the caller says in the context is
 * taken as said; the rest is looked up, so a first quote a cron makes is pinned too. A
 * failed lookup counts as no: the hash arm, as before. Once per context: its plans share it.
 */
const listPricePins = new WeakMap<PricingContext, Promise<boolean>>();

function pinsListPrice(
  context: PricingContext,
  loadCredits: () => ReturnType<typeof getReportCredits>
): Promise<boolean> {
  let pinned = listPricePins.get(context);
  if (!pinned) {
    pinned =
      context.initialGateCohort === true || context.initialUnlock === true
        ? Promise.resolve(true)
        : Promise.all([
            context.initialGateCohort === undefined
              ? readInitialGateState(context.personalReportId).then(
                  (state) => state?.cohortAt != null
                )
              : false,
            context.initialUnlock === undefined
              ? loadCredits().then(
                  (credits) => credits.initialCents > 0,
                  () => false
                )
              : false,
            hasBoundEntitlement(context.submissionId),
          ]).then((pins) => pins.some(Boolean));
    listPricePins.set(context, pinned);
  }
  return pinned;
}

function getSupabaseServiceConfig() {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("supabase_not_configured");
  }

  return { serviceRoleKey, url };
}

async function supabaseServiceFetch(path: string, options: ServiceFetchOptions = {}) {
  const { url, serviceRoleKey } = getSupabaseServiceConfig();
  const { method = "GET", body, headers = {}, timeoutMs = SUPABASE_TIMEOUT_MS } = options;

  return getBreaker("supabase").fire(() =>
    fetchWithTimeout(`${url}${path}`, {
      body,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      method,
      timeoutMs,
    })
  );
}

function hashString(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function toEuroAmount(cents: number) {
  return Number((cents / 100).toFixed(2));
}

function fromEuroAmount(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }

  return Math.round(value * 100);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeSessionLock(value: unknown): SessionLockedQuote | null {
  if (!isRecord(value)) {
    return null;
  }

  const currentPriceCents = value.currentPriceCents;
  const discountMultiplier = value.discountMultiplier;
  const discountStep = value.discountStep;
  const lockedAt = value.lockedAt;

  if (
    typeof currentPriceCents !== "number" ||
    !Number.isFinite(currentPriceCents) ||
    typeof discountMultiplier !== "number" ||
    !Number.isFinite(discountMultiplier) ||
    typeof discountStep !== "number" ||
    !Number.isInteger(discountStep) ||
    typeof lockedAt !== "string"
  ) {
    return null;
  }

  return {
    currentPriceCents,
    discountMultiplier,
    discountStep,
    lockedAt,
  };
}

function isPricingSessionId(value: string) {
  return PRICING_SESSION_ID_REGEX.test(value);
}

function getSessionLocks(
  metadata: Record<string, unknown> | null | undefined
): StoredSessionLock[] {
  if (!metadata) {
    return [];
  }

  const rawSessionLocks = metadata.sessionLocks;
  if (Array.isArray(rawSessionLocks)) {
    return rawSessionLocks.flatMap((entry) => {
      if (!isRecord(entry)) {
        return [];
      }

      const pricingSessionId =
        typeof entry.pricingSessionId === "string" && isPricingSessionId(entry.pricingSessionId)
          ? entry.pricingSessionId
          : null;
      const normalized = normalizeSessionLock(entry);

      return pricingSessionId && normalized ? [{ pricingSessionId, ...normalized }] : [];
    });
  }

  if (!isRecord(rawSessionLocks)) {
    return [];
  }

  const locks: StoredSessionLock[] = [];
  for (const [pricingSessionId, value] of Object.entries(rawSessionLocks)) {
    if (!isPricingSessionId(pricingSessionId)) {
      continue;
    }

    const normalized = normalizeSessionLock(value);
    if (normalized) {
      locks.push({ pricingSessionId, ...normalized });
    }
  }

  return locks;
}

function getSessionLockedQuote({
  metadata,
  pricingSessionId,
}: {
  metadata: Record<string, unknown> | null | undefined;
  pricingSessionId?: string | null;
}) {
  if (!pricingSessionId) {
    return null;
  }

  return (
    getSessionLocks(metadata).find((entry) => entry.pricingSessionId === pricingSessionId) ?? null
  );
}

function mergeSessionLockedQuote({
  existingMetadata,
  pricingSessionId,
  sessionLockedQuote,
}: {
  existingMetadata: Record<string, unknown> | null | undefined;
  pricingSessionId?: string | null;
  sessionLockedQuote?: SessionLockedQuote | null;
}) {
  const metadata = isRecord(existingMetadata) ? { ...existingMetadata } : {};

  if (!pricingSessionId || !sessionLockedQuote) {
    return metadata;
  }

  const prunedLocks = [
    { pricingSessionId, ...sessionLockedQuote },
    ...getSessionLocks(existingMetadata).filter(
      (entry) => entry.pricingSessionId !== pricingSessionId
    ),
  ]
    .sort((left, right) => right.lockedAt.localeCompare(left.lockedAt))
    .slice(0, 12);

  metadata.sessionLocks = prunedLocks;
  return metadata;
}

export function normalizePriceEnding(rawCents: number) {
  const rounded = Math.max(49, Math.round(rawCents));
  const euroFloor = Math.floor(rounded / 100);
  const candidates = [
    euroFloor * 100 + 49,
    euroFloor * 100 + 99,
    (euroFloor + 1) * 100 + 49,
    (euroFloor + 1) * 100 + 99,
  ];

  return candidates.find((candidate) => candidate >= rounded) ?? rounded;
}

/**
 * The Pricing 3.0 arm of a report: 50/50 on the report id, by the high bit of a
 * Knuth multiplicative hash rather than plain parity, so a change in how ids are
 * handed out (a sequence that steps by 2) could not put everyone in one arm.
 *
 * A pure function of the id on purpose: every quote of a reader lands in the same
 * arm whenever and in whatever order it is created, and the re-sync migration
 * computes the same expression in SQL —
 *   (personal_report_id::bigint * 2654435761) % 4294967296 < 2147483648  →  'A3'
 * — so the two can never disagree. `Math.imul` is that product mod 2^32 exactly
 * (a plain `*` loses the low bits once it passes 2^53), and `>>> 0` reads it unsigned.
 */
export function pricingArmForReport(personalReportId: number): "A3" | "B3" {
  return Math.imul(personalReportId, 2654435761) >>> 0 < 2147483648 ? "A3" : "B3";
}

function bucketFromCode(
  plan: ReportPurchasePlanId,
  code: string | null | undefined
): PricingBucket | null {
  if (!code) return null;
  // eslint-disable-next-line security/detect-object-injection -- plan is a closed union.
  const buckets = PLAN_BUCKETS[plan];
  return buckets.find((bucket) => bucket.code === code) ?? null;
}

/**
 * The same lookup for the FRESH-quote path, where a miss is a bug rather than a
 * legacy row: throwing means a mis-stamped group fails the quote instead of
 * silently charging whatever bucket happened to be first in the list.
 */
function mustGetBucket(plan: ReportPurchasePlanId, code: string): PricingBucket {
  const bucket = bucketFromCode(plan, code);
  if (!bucket) throw new Error(`pricing_bucket_missing:${plan}:${code}`);
  return bucket;
}

function normalizeCountryCode(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const collapsed = trimmed.toUpperCase();
  if (collapsed.length === 2) {
    return collapsed;
  }

  // eslint-disable-next-line security/detect-object-injection -- normalized country labels resolve against a static internal dictionary.
  return COUNTRY_NAME_TO_CODE[collapsed] ?? null;
}

/** Each price tier's country codes (the rest are "default"), for readers that group by tier. */
export function countryCodesByTier(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [code, { tier }] of Object.entries(COUNTRY_CODE_TO_TIER))
    out.set(tier, [...(out.get(tier) ?? []), code]);
  return out;
}

/** The price tier a country (ISO code or English name) falls in, as quotes record it. */
export function countryTierOf(code: string | null): string {
  return getCountryPricing(code).tier;
}

function getCountryPricing(code: string | null) {
  const resolvedCode = normalizeCountryCode(code);
  return (
    // eslint-disable-next-line security/detect-object-injection -- normalized ISO country codes only index a static pricing tier table.
    (resolvedCode ? COUNTRY_CODE_TO_TIER[resolvedCode] : null) ?? {
      multiplier: 0.9,
      tier: "default" as const,
    }
  );
}

export function getDeviceTypeFromUserAgent(
  userAgent: string | null | undefined
): PricingDeviceType {
  const normalized = (userAgent ?? "").toLowerCase();

  if (
    normalized.includes("iphone") ||
    normalized.includes("ipad") ||
    normalized.includes("ipod") ||
    (normalized.includes("mac os") && normalized.includes("mobile"))
  ) {
    return "iOS";
  }

  if (normalized.includes("android")) {
    return "Android";
  }

  return "Desktop";
}

function getDeviceMultiplier(deviceType: PricingDeviceType) {
  switch (deviceType) {
    case "iOS":
      return 1.15;
    case "Desktop":
      return 1.05;
    case "Android":
      return 0.95;
    default:
      return 1;
  }
}

function normalizeTrafficSource(value: string | null | undefined): PricingTrafficSource {
  const normalized = value?.trim().toLowerCase() ?? "";

  if (!normalized || normalized === "(direct)" || normalized === "direct") {
    return "direct";
  }

  if (normalized.includes("newsletter") || normalized.includes("email")) {
    return "newsletter";
  }

  if (normalized.includes("google")) {
    return "google";
  }

  if (normalized.includes("instagram") || normalized === "ig") {
    return "instagram";
  }

  if (normalized.includes("tiktok") || normalized.includes("tik tok")) {
    return "tiktok";
  }

  return "other";
}

function getTrafficMultiplier(trafficSource: PricingTrafficSource) {
  switch (trafficSource) {
    case "direct":
      return 1.1;
    case "newsletter":
      return 1;
    case "google":
      return 1.1;
    case "instagram":
      return 0.85;
    case "tiktok":
      return 0.65;
    case "other":
    default:
      return 0.95;
  }
}

function normalizeBehavioralAnswer(value: string | null | undefined) {
  return (value ?? "").replace(/[^\d+,-]/g, "").trim();
}

export function getBehavioralPricing(answer: string | null | undefined): {
  bucket: PricingBehavioralBucket;
  multiplier: number;
} {
  const normalized = normalizeBehavioralAnswer(answer);

  if (!normalized || normalized === "0") {
    return { bucket: "zero", multiplier: 0.7 };
  }

  if (normalized.includes("1500")) {
    return { bucket: "serious", multiplier: 1.2 };
  }

  if (normalized.includes("700")) {
    return { bucket: "serious", multiplier: 1.2 };
  }

  if (normalized.includes("300")) {
    return { bucket: "consistent", multiplier: 1.1 };
  }

  if (normalized.includes("100")) {
    return { bucket: "moderate", multiplier: 1 };
  }

  return { bucket: "light", multiplier: 0.9 };
}

/**
 * How engaged this reader looks, from behaviour only: how long they spent on the survey
 * and how many times they came back to the preview.
 *
 * Sexual-fantasy answers used to add a third +20 here. That component is gone — see
 * `PRICING_SIGNAL_QIDS`. The score is therefore capped at 40 rather than 60.
 */
export function getEngagementScore({
  previewViews,
  surveyDurationMs,
}: {
  previewViews: number;
  surveyDurationMs: number | null;
}) {
  let score = 0;

  if ((surveyDurationMs ?? 0) > 8 * 60 * 1_000) {
    score += 20;
  }

  if (previewViews >= 2) {
    score += 20;
  }

  return score;
}

function getEngagementMultiplier(engagementScore: number) {
  return engagementScore >= 40 ? 1.1 : 1;
}

/**
 * The per-visitor factors a quote records and, while `pricing_uplift_enabled` is on, multiplies
 * its arm's price by. For AP-Analytics' Payment page, read off the functions that price, so the
 * page never states a factor the pricing does not use.
 */
export function personalPriceFactors() {
  const tiers = new Map<string, number>();
  for (const { tier, multiplier } of Object.values(COUNTRY_CODE_TO_TIER))
    tiers.set(tier, multiplier);
  tiers.set("default", getCountryPricing(null).multiplier);
  return {
    country: [...tiers].map(([key, multiplier]) => ({ key, multiplier })),
    device: (["iOS", "Desktop", "Android"] as const).map((key) => ({
      key,
      multiplier: getDeviceMultiplier(key),
    })),
    traffic: (["google", "direct", "newsletter", "instagram", "tiktok", "other"] as const).map(
      (key) => ({ key, multiplier: getTrafficMultiplier(key) })
    ),
    behaviour: (
      [
        ["zero", "0"],
        ["light", "50"],
        ["moderate", "100"],
        ["consistent", "300"],
        ["serious", "700"],
      ] as const
    ).map(([key, answer]) => ({ key, multiplier: getBehavioralPricing(answer).multiplier })),
    engagement: [
      { key: "under 40", multiplier: getEngagementMultiplier(0) },
      { key: "40 or more", multiplier: getEngagementMultiplier(40) },
    ],
    discount: PLAN_LADDERS.full_report.map((step) => ({
      key: `step ${step.step}`,
      multiplier: step.multiplier,
    })),
  };
}

export function getDiscountAdjustment({
  initialPriceTimestamp,
  now = new Date(),
  plan = "full_report",
}: {
  initialPriceTimestamp: string;
  now?: Date;
  plan?: ReportPurchasePlanId;
}) {
  const initialTimestampMs = new Date(initialPriceTimestamp).getTime();
  const ageMs = Math.max(0, now.getTime() - initialTimestampMs);

  // eslint-disable-next-line security/detect-object-injection -- plan is a closed union.
  const ladder = PLAN_LADDERS[plan];
  let resolved: (typeof ladder)[number] = ladder[0];

  for (const candidate of ladder) {
    if (ageMs >= candidate.delayMs) {
      resolved = candidate;
    }
  }

  return resolved;
}

function getUserProfileLocation(
  profile:
    | {
        location_primary?: string | null;
      }
    | Array<{
        location_primary?: string | null;
      }>
    | null
) {
  if (Array.isArray(profile)) {
    return profile[0]?.location_primary ?? null;
  }

  return profile?.location_primary ?? null;
}

function getSubmissionAppUser(appUser: SurveySubmissionContextRow["app_user"]) {
  return Array.isArray(appUser) ? (appUser[0] ?? null) : (appUser ?? null);
}

function buildPricingClusterId({
  baseBucket,
  behavioralBucket,
  countryTier,
  deviceType,
  discountStep,
  engagementScore,
  experimentGroup,
  plan,
  trafficSource,
}: {
  baseBucket: string;
  behavioralBucket: PricingBehavioralBucket;
  countryTier: string;
  deviceType: PricingDeviceType;
  discountStep: number;
  engagementScore: number;
  experimentGroup: PricingExperimentGroup;
  plan: ReportPurchasePlanId;
  trafficSource: PricingTrafficSource;
}) {
  const engagementBand = engagementScore >= 40 ? "engaged" : "standard";
  return [
    experimentGroup,
    plan,
    baseBucket,
    countryTier,
    deviceType.toLowerCase(),
    trafficSource,
    behavioralBucket,
    engagementBand,
    `d${discountStep}`,
  ].join("-");
}

function toSnapshot(
  row: ReportPriceQuoteRow,
  override?: SnapshotOverride | null
): ReportPriceQuoteSnapshot {
  // Backfill msrp + starting_price for legacy rows that predate the 2026-04
  // pricing migration. Fall back to the bucket catalogue if the row matches a
  // known bucket code, else to the stored initial_price so the snapshot is
  // always numerically self-consistent.
  const catalogueBucket = bucketFromCode(row.plan, row.base_price_bucket);
  const initialCents = fromEuroAmount(row.initial_price);
  const msrpCents =
    row.msrp != null ? fromEuroAmount(row.msrp) : (catalogueBucket?.msrpCents ?? initialCents);
  const startingCents =
    row.starting_price != null
      ? fromEuroAmount(row.starting_price)
      : (catalogueBucket?.startingCents ?? initialCents);

  const currentPriceCents = override?.currentPriceCents ?? fromEuroAmount(row.current_price);

  return {
    id: row.id,
    plan: row.plan,
    currency: "EUR",
    experimentGroup: row.experiment_group,
    basePriceBucket: row.base_price_bucket,
    basePriceCents: fromEuroAmount(row.base_price),
    msrpCents,
    startingPriceCents: startingCents,
    currentPriceCents,
    initialPriceCents: initialCents,
    chargedPriceCents: currentPriceCents,
    discountMultiplier: override?.discountMultiplier ?? row.discount_multiplier,
    discountStep: override?.discountStep ?? row.discount_step,
    pricingClusterId: row.pricing_cluster_id,
    countryTier: row.country_tier,
    countryMultiplier: row.country_multiplier,
    deviceType: row.device_type,
    deviceMultiplier: row.device_multiplier,
    trafficSource: row.traffic_source,
    trafficMultiplier: row.traffic_multiplier,
    behavioralBucket: row.behavioral_bucket,
    behavioralMultiplier: row.behavioral_multiplier,
    engagementScore: row.engagement_score,
    engagementMultiplier: row.engagement_multiplier,
    reportPreviewViews: row.report_preview_views,
    surveyDurationMs: row.survey_duration_ms,
    initialPriceTimestamp: row.initial_price_timestamp,
    expiresAt: row.expires_at,
    checkoutStartedAt: row.checkout_started_at,
    purchasedAt: row.purchased_at,
    viewCount: row.view_count,
  };
}

async function getPricingContext({
  reportSessionId,
  reportToken,
  submissionId,
  userAgent,
}: {
  reportSessionId?: string | null;
  reportToken?: string | null;
  submissionId?: number | null;
  userAgent?: string | null;
}): Promise<PricingContext | null> {
  const accessContext = await resolveSubmissionAccessContext({
    reportSessionId,
    reportToken,
    submissionId,
  });

  if (!accessContext?.submissionId) {
    return null;
  }

  const personalReport = await ensurePersonalReportForSubmission({
    reportToken: reportToken ?? null,
    submissionId: accessContext.submissionId,
  });

  if (!personalReport?.id) {
    return null;
  }

  const [submissionResponse, answersResponse, previewResponse] = await Promise.all([
    supabaseServiceFetch(
      `/rest/v1/survey_submission?id=eq.${accessContext.submissionId}&select=id,user_id,utm_tracker,duration_ms,app_user!fk_survey_submission_user(id,email,utm_tracker,user_profile(location_primary))&limit=1`
    ),
    supabaseServiceFetch(
      `/rest/v1/survey_submission_answer?survey_submission_id=eq.${accessContext.submissionId}&select=${PRICING_SIGNAL_SELECT}&survey_question.frontend_qid=in.(${PRICING_SIGNAL_QIDS.join(",")})`
    ),
    supabaseServiceFetch(
      `/rest/v1/report_session?personal_report_id=eq.${personalReport.id}&select=id`
    ),
  ]);

  if (!submissionResponse.ok || !answersResponse.ok || !previewResponse.ok) {
    throw new Error("pricing_context_lookup_failed");
  }

  const submissionRows = (await submissionResponse.json()) as SurveySubmissionContextRow[];
  const answerRows = (await answersResponse.json()) as SubmissionAnswerRow[];
  const previewRows = (await previewResponse.json()) as Array<{ id: number }>;
  const submissionRow = submissionRows[0];

  if (!submissionRow) {
    return null;
  }

  const appUser = getSubmissionAppUser(submissionRow.app_user);
  const countryAnswer =
    answerRows.find((row) => row.survey_question?.frontend_qid === "15001")?.answer_option
      ?.option_text ??
    answerRows.find((row) => row.survey_question?.frontend_qid === "15001")?.answer_text ??
    getUserProfileLocation(appUser?.user_profile ?? null);
  const behavioralAnswer =
    answerRows.find((row) => row.survey_question?.frontend_qid === "16012")?.answer_option
      ?.option_text ??
    answerRows.find((row) => row.survey_question?.frontend_qid === "16012")?.answer_text ??
    null;

  return {
    personalReportId: personalReport.id,
    reportToken: reportToken ?? null,
    submissionId: accessContext.submissionId,
    surveyDurationMs: submissionRow.duration_ms ?? null,
    previewViews: previewRows.length,
    userId: submissionRow.user_id ?? accessContext.userId,
    userAgent: userAgent ?? null,
    utmTracker: submissionRow.utm_tracker ?? appUser?.utm_tracker ?? null,
    countryCode: countryAnswer ?? null,
    behavioralAnswer,
  };
}

async function fetchStoredQuote({
  personalReportId,
  plan,
}: {
  personalReportId: number;
  plan: ReportPurchasePlanId;
}) {
  const response = await supabaseServiceFetch(
    `/rest/v1/report_price_quote?personal_report_id=eq.${personalReportId}&plan=eq.${plan}&select=*&limit=1`
  );

  if (!response.ok) {
    throw new Error("pricing_quote_lookup_failed");
  }

  const rows = (await response.json()) as ReportPriceQuoteRow[];
  return rows[0] ?? null;
}

async function fetchStoredQuoteById(quoteId: number) {
  const response = await supabaseServiceFetch(
    `/rest/v1/report_price_quote?id=eq.${quoteId}&select=*&limit=1`
  );

  if (!response.ok) {
    throw new Error("pricing_quote_lookup_failed");
  }

  const rows = (await response.json()) as ReportPriceQuoteRow[];
  return rows[0] ?? null;
}

function buildQuotePayload({
  context,
  existingQuote,
  pinnedArm = null,
  regenerateInitialPrice,
  now,
  plan,
  pricingSessionId,
  upliftEnabled,
}: {
  context: PricingContext;
  existingQuote?: ReportPriceQuoteRow | null;
  pinnedArm?: "A3" | null;
  regenerateInitialPrice: boolean;
  now: Date;
  plan: ReportPurchasePlanId;
  pricingSessionId?: string | null;
  // When false (pricing_uplift_enabled flag OFF), all per-visitor boosts are
  // paused: Group B is charged its flat bucket base, same as Group A. The A/B
  // base prices still differ (bucket.startingCents), but no dynamic uplift.
  upliftEnabled: boolean;
}): BuiltQuotePayload {
  const experimentGroup =
    existingQuote?.experiment_group ?? pinnedArm ?? pricingArmForReport(context.personalReportId);

  // Resolve the bucket — either read the stored code (with MSRP/starting
  // sourced from the row when present) or pick fresh for a brand-new quote.
  const existingBucketFromCode = existingQuote
    ? bucketFromCode(plan, existingQuote.base_price_bucket)
    : null;
  const bucket = existingQuote
    ? {
        code:
          (existingBucketFromCode?.code as PricingBucketCode | undefined) ??
          ((existingQuote.base_price_bucket as PricingBucketCode) || "B"),
        // weight is not read on the re-quote path; 0 is a harmless placeholder
        // for legacy/unknown codes (all live "C" rows were normalized to A/B).
        weight: existingBucketFromCode?.weight ?? 0,
        msrpCents:
          existingQuote.msrp != null
            ? fromEuroAmount(existingQuote.msrp)
            : (existingBucketFromCode?.msrpCents ?? fromEuroAmount(existingQuote.base_price)),
        startingCents:
          existingQuote.starting_price != null
            ? fromEuroAmount(existingQuote.starting_price)
            : (existingBucketFromCode?.startingCents ?? fromEuroAmount(existingQuote.base_price)),
      }
    : // A fresh quote takes its arm's bucket. The lookup is by code rather than
      // `[0]` so a stray group value can never silently price someone off the
      // wrong row — it throws instead, as it does for a retired plan.
      mustGetBucket(plan, experimentGroup);

  const countryPricing = getCountryPricing(context.countryCode);
  const deviceType = existingQuote?.device_type ?? getDeviceTypeFromUserAgent(context.userAgent);
  const deviceMultiplier = existingQuote?.device_multiplier ?? getDeviceMultiplier(deviceType);
  const trafficSource =
    existingQuote?.traffic_source ??
    normalizeTrafficSource(parseUtmSource(context.utmTracker) ?? null);
  const trafficMultiplier =
    existingQuote?.traffic_multiplier ?? getTrafficMultiplier(trafficSource);
  const behavioralPricing = existingQuote
    ? {
        bucket: existingQuote.behavioral_bucket,
        multiplier: existingQuote.behavioral_multiplier,
      }
    : getBehavioralPricing(context.behavioralAnswer);
  const engagementScore =
    existingQuote?.engagement_score ??
    getEngagementScore({
      previewViews: context.previewViews,
      surveyDurationMs: context.surveyDurationMs,
    });
  const engagementMultiplier =
    existingQuote?.engagement_multiplier ?? getEngagementMultiplier(engagementScore);

  const initialPriceTimestamp =
    !regenerateInitialPrice && existingQuote?.initial_price_timestamp
      ? existingQuote.initial_price_timestamp
      : now.toISOString();

  // The charged price is the bucket's flat `starting` price. While
  // `pricing_uplift_enabled` is OFF (current default) NO per-visitor uplift is
  // applied. If uplift is ever re-enabled, the contextual multiplier (country ×
  // device × traffic × behavioral × engagement) is applied to that base,
  // charm-rounded to a .49/.99 ending and clamped to MSRP. Note this used to apply
  // to Group B only; with one group it applies to everyone, which is what the flag
  // has always described.
  const upliftedInitialRaw =
    bucket.startingCents *
    countryPricing.multiplier *
    deviceMultiplier *
    trafficMultiplier *
    behavioralPricing.multiplier *
    engagementMultiplier;
  const computedInitialCents = upliftEnabled
    ? Math.min(
        bucket.msrpCents,
        normalizePriceEnding(Math.min(bucket.msrpCents, upliftedInitialRaw))
      )
    : Math.min(bucket.msrpCents, bucket.startingCents);
  const initialPriceCents =
    !regenerateInitialPrice && existingQuote?.initial_price != null
      ? fromEuroAmount(existingQuote.initial_price)
      : computedInitialCents;

  const discount = getDiscountAdjustment({
    initialPriceTimestamp,
    now,
    plan,
  });
  // Ladder multiplier (currently a no-decay ×1 — the 14-day time-decay ladder is
  // off) is applied to initial_price, so any Group B uplift baked into initial
  // flows through to the charged amount.
  const discountedCents = normalizePriceEnding(initialPriceCents * discount.multiplier);
  const previousCurrentPriceCents =
    !regenerateInitialPrice && existingQuote?.current_price != null
      ? fromEuroAmount(existingQuote.current_price)
      : initialPriceCents;
  const currentPriceCents =
    existingQuote?.purchased_at != null
      ? previousCurrentPriceCents
      : Math.min(previousCurrentPriceCents, discountedCents, initialPriceCents);
  const discountStep =
    existingQuote?.purchased_at != null ? existingQuote.discount_step : discount.step;
  const discountMultiplier =
    existingQuote?.purchased_at != null ? existingQuote.discount_multiplier : discount.multiplier;
  const existingSessionLock = getSessionLockedQuote({
    metadata: existingQuote?.metadata,
    pricingSessionId,
  });
  const sessionLockedQuote =
    pricingSessionId == null
      ? null
      : (existingSessionLock ?? {
          currentPriceCents,
          discountMultiplier,
          discountStep,
          lockedAt: now.toISOString(),
        });
  const pricingClusterId = buildPricingClusterId({
    baseBucket: bucket.code,
    behavioralBucket: behavioralPricing.bucket,
    countryTier: countryPricing.tier,
    deviceType,
    discountStep,
    engagementScore,
    experimentGroup,
    plan,
    trafficSource,
  });

  return {
    payload: {
      // `base_price` retained as the MSRP anchor for analytics continuity —
      // legacy dashboards key off the column name. New `msrp` + `starting_price`
      // columns are the canonical source going forward.
      base_price: toEuroAmount(bucket.msrpCents),
      base_price_bucket: bucket.code,
      msrp: toEuroAmount(bucket.msrpCents),
      starting_price: toEuroAmount(bucket.startingCents),
      behavioral_bucket: behavioralPricing.bucket,
      behavioral_multiplier: behavioralPricing.multiplier,
      checkout_started_at: existingQuote?.checkout_started_at ?? null,
      country_multiplier: countryPricing.multiplier,
      country_tier: countryPricing.tier,
      currency: "EUR",
      current_price: toEuroAmount(currentPriceCents),
      device_multiplier: deviceMultiplier,
      device_type: deviceType,
      discount_multiplier: discountMultiplier,
      discount_step: discountStep,
      experiment_group: experimentGroup,
      engagement_multiplier: engagementMultiplier,
      engagement_score: engagementScore,
      expires_at: new Date(now.getTime() + QUOTE_VALIDITY_MS).toISOString(),
      // Always 0: nothing is derived from sexual-preference answers any more.
      // The column stays because historical rows reference it; the 2026-09-11 migration
      // zeroed those. See PRICING_SIGNAL_QIDS.
      fantasy_signal_count: 0,
      initial_price: toEuroAmount(initialPriceCents),
      initial_price_timestamp: initialPriceTimestamp,
      last_viewed_at: now.toISOString(),
      metadata: mergeSessionLockedQuote({
        existingMetadata: {
          ...(isRecord(existingQuote?.metadata) ? existingQuote.metadata : {}),
          generatedAt: now.toISOString(),
          reportToken: context.reportToken,
        },
        pricingSessionId,
        sessionLockedQuote,
      }),
      plan,
      pricing_cluster_id: pricingClusterId,
      purchased_at: existingQuote?.purchased_at ?? null,
      report_preview_views: context.previewViews,
      survey_duration_ms: context.surveyDurationMs,
      traffic_multiplier: trafficMultiplier,
      traffic_source: trafficSource,
      updated_date_time: now.toISOString(),
      view_count: (existingQuote?.view_count ?? 0) + 1,
    },
    snapshotOverride: sessionLockedQuote
      ? {
          currentPriceCents: sessionLockedQuote.currentPriceCents,
          discountMultiplier: sessionLockedQuote.discountMultiplier,
          discountStep: sessionLockedQuote.discountStep,
        }
      : null,
  };
}

async function persistQuote({
  context,
  existingQuote,
  pinnedArm = null,
  regenerateInitialPrice,
  now,
  plan,
  pricingSessionId,
}: {
  context: PricingContext;
  existingQuote?: ReportPriceQuoteRow | null;
  /** The arm a first quote must take instead of the report's hash arm (`resolveQuote`). */
  pinnedArm?: "A3" | null;
  regenerateInitialPrice: boolean;
  now: Date;
  plan: ReportPurchasePlanId;
  pricingSessionId?: string | null;
}) {
  /**
   * Fails CLOSED, unlike most flags here. `isFeatureEnabled` returns this default
   * when the row is missing OR Supabase is unreachable, and the row has been
   * `false` in production since 2026-08-03 — so defaulting to `true` meant a
   * Supabase blip switched per-visitor price boosts ON for everyone and charged
   * more than the page showed. It was survivable only because Group A
   * short-circuited the uplift branch, covering half of readers; retiring arm A
   * on 2026-08-31 removed that accident. A pricing flag must fail towards
   * charging LESS, the same rule the urgency surcharge followed.
   */
  const upliftEnabled = await isFeatureEnabled("pricing_uplift_enabled", false);

  const builtQuote = buildQuotePayload({
    context,
    existingQuote,
    pinnedArm,
    regenerateInitialPrice,
    now,
    plan,
    pricingSessionId,
    upliftEnabled,
  });

  // The forced-paywall A/B was removed on 2026-08-31, so nothing stamps
  // `forced_paywall_arm` any more. An existing stamp is carried forward
  // untouched rather than nulled, so a re-quote never erases the arm a
  // historical reader actually experienced.
  const payload = {
    ...builtQuote.payload,
    ...(existingQuote?.forced_paywall_arm
      ? { forced_paywall_arm: existingQuote.forced_paywall_arm }
      : {}),
    created_date_time: existingQuote?.id ? undefined : now.toISOString(),
    personal_report_id: context.personalReportId,
    survey_submission_id: context.submissionId,
    user_id: context.userId,
  };

  if (existingQuote?.id) {
    const response = await supabaseServiceFetch(
      `/rest/v1/report_price_quote?id=eq.${existingQuote.id}`,
      {
        body: JSON.stringify(payload),
        headers: { Prefer: "return=representation" },
        method: "PATCH",
      }
    );

    if (!response.ok) {
      throw new Error("pricing_quote_update_failed");
    }

    const rows = (await response.json()) as ReportPriceQuoteRow[];
    return {
      row: rows[0] ?? null,
      snapshotOverride: builtQuote.snapshotOverride,
    };
  }

  const response = await supabaseServiceFetch("/rest/v1/report_price_quote", {
    body: JSON.stringify(payload),
    headers: { Prefer: "return=representation" },
    method: "POST",
  });

  // Two first requests can both find no stored quote. The unique index then refuses the second
  // insert (409), which takes the row the first one wrote.
  if (response.status === 409) {
    const winner = await fetchStoredQuote({ personalReportId: context.personalReportId, plan });
    return { row: winner, snapshotOverride: null };
  }

  if (!response.ok) {
    throw new Error("pricing_quote_create_failed");
  }

  const rows = (await response.json()) as ReportPriceQuoteRow[];
  return {
    row: rows[0] ?? null,
    snapshotOverride: builtQuote.snapshotOverride,
  };
}

async function resolveQuote({
  context,
  loadCredits,
  now,
  plan,
  pricingSessionId,
}: {
  context: PricingContext;
  loadCredits: () => ReturnType<typeof getReportCredits>;
  now: Date;
  plan: ReportPurchasePlanId;
  pricingSessionId?: string | null;
}) {
  const existingQuote = await fetchStoredQuote({
    personalReportId: context.personalReportId,
    plan,
  });
  // Arm A3 for the readers `pinsListPrice` names. Asked only for a first quote: a stored
  // one keeps its arm (the survey's claim binds a pay-to-start purchase, and the gate's
  // cohort is stamped, before the report is first opened).
  const pinnedArm =
    !existingQuote && (await pinsListPrice(context, loadCredits)) ? ("A3" as const) : null;

  const isExpired =
    existingQuote?.expires_at != null &&
    new Date(existingQuote.expires_at).getTime() <= now.getTime();

  const persisted = await persistQuote({
    context,
    existingQuote,
    pinnedArm,
    regenerateInitialPrice: Boolean(isExpired),
    now,
    plan,
    pricingSessionId,
  });

  if (!persisted.row) {
    throw new Error("pricing_quote_missing_after_persist");
  }

  return toSnapshot(persisted.row, persisted.snapshotOverride);
}

async function getValidatedQuoteForContext({
  context,
  now,
  plan,
  pricingSessionId,
  quoteId,
}: {
  context: PricingContext;
  now: Date;
  plan: ReportPurchasePlanId;
  pricingSessionId?: string | null;
  quoteId: number;
}) {
  const storedQuote = await fetchStoredQuoteById(quoteId);

  if (
    !storedQuote ||
    storedQuote.plan !== plan ||
    storedQuote.personal_report_id !== context.personalReportId
  ) {
    return null;
  }

  const sessionLockedQuote = getSessionLockedQuote({
    metadata: storedQuote.metadata,
    pricingSessionId,
  });

  return toSnapshot(
    storedQuote,
    sessionLockedQuote
      ? {
          currentPriceCents: sessionLockedQuote.currentPriceCents,
          discountMultiplier: sessionLockedQuote.discountMultiplier,
          discountStep: sessionLockedQuote.discountStep,
        }
      : null
  );
}

export async function getReportPriceQuoteForContext({
  initialGateCohort,
  initialUnlock,
  now = new Date(),
  plan = DEFAULT_REPORT_PURCHASE_PLAN_ID,
  pricingSessionId,
  quoteId,
  reportSessionId,
  reportToken,
  strictUpgradeCredit = false,
  submissionId,
  userAgent,
}: InitialGateFacts & {
  now?: Date;
  plan?: ReportPurchasePlanId;
  pricingSessionId?: string | null;
  quoteId?: number;
  reportSessionId?: string | null;
  reportToken?: string | null;
  /** Checkout: throw when the All 14 credit cannot be read, never charge without it. */
  strictUpgradeCredit?: boolean;
  submissionId?: number | null;
  userAgent?: string | null;
}) {
  const found = await getPricingContext({
    reportSessionId,
    reportToken,
    submissionId,
    userAgent,
  });

  if (!found) {
    return null;
  }
  const context: PricingContext = { ...found, initialGateCohort, initialUnlock };
  // The pin and the credit read the same payments: once for both.
  let credits: ReturnType<typeof getReportCredits> | null = null;
  const loadCredits = () => (credits ??= getReportCredits(context.personalReportId));

  if (typeof quoteId === "number") {
    const validatedQuote = await getValidatedQuoteForContext({
      context,
      now,
      plan,
      pricingSessionId,
      quoteId,
    });

    if (validatedQuote) {
      return withUpgradeCredit(
        validatedQuote,
        context.personalReportId,
        strictUpgradeCredit,
        loadCredits
      );
    }
  }

  return withUpgradeCredit(
    await resolveQuote({
      context,
      loadCredits,
      now,
      plan,
      pricingSessionId,
    }),
    context.personalReportId,
    strictUpgradeCredit,
    loadCredits
  );
}

/** The EUR 1.99 gate's facts a caller may already hold (`PricingContext`). */
interface InitialGateFacts {
  initialGateCohort?: boolean;
  initialUnlock?: boolean;
}

export async function getReportPriceQuotesForContext({
  initialGateCohort,
  initialUnlock,
  now = new Date(),
  pricingSessionId,
  reportSessionId,
  reportToken,
  submissionId,
  userAgent,
}: InitialGateFacts & {
  now?: Date;
  pricingSessionId?: string | null;
  reportSessionId?: string | null;
  reportToken?: string | null;
  submissionId?: number | null;
  userAgent?: string | null;
}) {
  const found = await getPricingContext({
    reportSessionId,
    reportToken,
    submissionId,
    userAgent,
  });

  if (!found) {
    return null;
  }
  const context: PricingContext = { ...found, initialGateCohort, initialUnlock };

  // Only the plans the paygate sells. Quoting the retired ones as well would write
  // a row per reader that nothing can show or buy — and throw, since no 3.0 arm
  // prices them (`mustGetBucket`).
  // Both credited plans read the same payments: once for the whole pay screen.
  let credits: ReturnType<typeof getReportCredits> | null = null;
  const loadCredits = () => (credits ??= getReportCredits(context.personalReportId));
  const results = await Promise.all(
    OFFERED_REPORT_PURCHASE_PLAN_IDS.map(async (plan) => {
      const quote = await resolveQuote({
        context,
        loadCredits,
        now,
        plan,
        pricingSessionId,
      });
      return [
        plan,
        await withUpgradeCredit(quote, context.personalReportId, false, loadCredits),
      ] as const;
    })
  );

  return Object.fromEntries(results) as ReportPriceQuotes;
}

/** Stripe takes no card payment under €0.50, so a smaller remainder is credited too. */
const STRIPE_MIN_CHARGE_CENTS = 50;

/**
 * What a reader already paid for reports on this personal report: every succeeded payment
 * except All 14 itself, less refunds. All 14 credits it, so singles never add up to more
 * than All 14 costs. Before this, two singles on the lower list (then €29.98) cost more
 * than All 14 (€19.99), and report 165 bought three in one night. €0 comps add nothing, and
 * staff test purchases are left out like everywhere money is counted.
 */
export async function getUpgradeCreditCents(personalReportId: number): Promise<number> {
  return (await getReportCredits(personalReportId)).upgradeCents;
}

/**
 * Both credits a report can carry, from one read of its payments:
 * - `upgradeCents`, All 14's (`getUpgradeCreditCents` above);
 * - `initialCents`, the initial unlock's EUR 10 off the full report
 *   (`features/report/logic/initialUnlock.ts`): granted by a succeeded, non-test EUR 1.99
 *   payment that was not refunded in full, or by E07's day-1 gift (a EUR 0 row marked
 *   `gifted`), which promises the same EUR 10, or by EUR 0 chosen on the price test's "Choose
 *   your price" page (`priceOption` "free": "Every price includes €10 off", Marcus's board,
 *   24 Nov 2026); used up by the report's first full-report
 *   purchase: one EUR 10, "toward the full Premium Report" (Marcus, 14.10: a EUR 10
 *   voucher), never off every single report bought after it. Its money counts towards
 *   All 14 like any single's, so the two never stack on one plan.
 */
export async function getReportCredits(
  personalReportId: number
): Promise<{ upgradeCents: number; initialCents: number }> {
  const response = await supabaseServiceFetch(
    `/rest/v1/payment?personal_report_id=eq.${personalReportId}&status=eq.succeeded&is_test=is.false&select=amount,refund_amount,currency,metadata&limit=100`
  );
  if (!response.ok) {
    throw new Error("upgrade_credit_lookup_failed");
  }
  const rows = (await response.json()) as Array<{
    amount: number | string | null;
    refund_amount: number | string | null;
    currency: string | null;
    metadata: Record<string, unknown> | null;
  }>;
  let upgradeCents = 0;
  let initialCents = 0;
  let fullReportBought = false;
  for (const row of rows) {
    if (row.metadata?.plan === "all_reports") continue;
    if (row.metadata?.plan === "full_report") fullReportBought = true;
    if ((row.currency ?? "EUR").toUpperCase() !== "EUR") continue;
    const paid =
      fromEuroAmount(Number(row.amount)) - fromEuroAmount(Number(row.refund_amount ?? 0));
    upgradeCents += Math.max(0, paid);
    if (
      isInitialUnlockPlan(row.metadata?.plan) &&
      (paid > 0 ||
        row.metadata?.gifted === INITIAL_UNLOCK_GIFT ||
        row.metadata?.priceOption === "free")
    ) {
      initialCents = INITIAL_UNLOCK_CREDIT_CENTS;
    }
  }
  return { upgradeCents, initialCents: fullReportBought ? 0 : initialCents };
}

/** Take the credit off an All 14 quote; every other plan comes back as it is. */
export function applyUpgradeCredit(
  quote: ReportPriceQuoteSnapshot,
  creditCents: number
): ReportPriceQuoteSnapshot {
  if (quote.plan !== "all_reports" || creditCents <= 0) return quote;
  let charged = Math.max(0, quote.chargedPriceCents - creditCents);
  if (charged < STRIPE_MIN_CHARGE_CENTS) charged = 0;
  return {
    ...quote,
    chargedPriceCents: charged,
    upgradeCreditCents: quote.chargedPriceCents - charged,
    upgradePaidCents: creditCents,
  };
}

/**
 * Take the initial unlock's EUR 10 off a full-report quote on arm A3; every other plan, and
 * a quote on any other arm, comes back as it is. Its readers (pay to start's, and the
 * pre-unlock gate's) are quoted on A3 (`pinsListPrice`), so theirs is EUR 29.99 - 10 =
 * EUR 19.99; a quote stored on another arm before (B3's full report is EUR 4.99) keeps its
 * own price, never made free by the credit. A remainder under Stripe's minimum is credited
 * too, as for All 14.
 */
export function applyInitialCredit(
  quote: ReportPriceQuoteSnapshot,
  creditCents: number
): ReportPriceQuoteSnapshot {
  if (quote.plan !== "full_report" || quote.experimentGroup !== "A3" || creditCents <= 0) {
    return quote;
  }
  let charged = Math.max(0, quote.chargedPriceCents - creditCents);
  if (charged < STRIPE_MIN_CHARGE_CENTS) charged = 0;
  return {
    ...quote,
    chargedPriceCents: charged,
    upgradeCreditCents: quote.chargedPriceCents - charged,
    creditKind: "initial",
  };
}

/**
 * A failed lookup shows the full price, as before the credit existed: never a broken pay
 * screen. Checkout passes `strict`: charging the full price after the screen showed the
 * credited one is worse than an error the reader can retry.
 */
async function withUpgradeCredit(
  quote: ReportPriceQuoteSnapshot | null,
  personalReportId: number,
  strict = false,
  loadCredits: () => ReturnType<typeof getReportCredits> = () => getReportCredits(personalReportId)
): Promise<ReportPriceQuoteSnapshot | null> {
  if (!quote || (quote.plan !== "all_reports" && quote.plan !== "full_report")) return quote;
  try {
    const credits = await loadCredits();
    return quote.plan === "all_reports"
      ? applyUpgradeCredit(quote, credits.upgradeCents)
      : applyInitialCredit(quote, credits.initialCents);
  } catch (err) {
    if (strict) throw err;
    logger.warn({ err, personalReportId }, "pricing: upgrade credit lookup failed");
    return quote;
  }
}

/**
 * Record that this reader reached the paywall, server-side.
 *
 * The funnel's `paywall_initiated` stage is a consent-gated client event and was
 * the only stage with no server-side witness behind it — which matters more now
 * that `begin_checkout` reads `checkout_started_at`, because a consent-gated
 * stage sitting directly above a consent-independent one can invert in a quiet
 * window. /api/price POST is that witness; it just never wrote anything down.
 *
 * Scoped to the submission, not one quote: the paywall is reached once per
 * reader, not once per plan, and all four of their quotes get the same stamp so
 * the funnel can count `DISTINCT survey_submission_id` exactly as it does for
 * checkout. The `paywall_reached_at=is.null` filter makes it idempotent AND
 * preserves the FIRST view — reopening the modal cannot move the timestamp
 * later, which is what makes it usable as a funnel entry time.
 *
 * A crawler's mark (Google's ad crawler above all, which opens readers' report
 * links days later) goes to `crawler_paywall_reached_at` instead, first touch as
 * well, so it is kept but never takes a reader's place.
 */
export async function markReportPriceQuotePaywallReached({
  submissionId,
  crawler = false,
}: {
  submissionId: number;
  /** A crawler's request (isCrawler, as /api/price reads it): the mark is kept apart. */
  crawler?: boolean;
}) {
  const column = crawler ? "crawler_paywall_reached_at" : "paywall_reached_at";
  const response = await supabaseServiceFetch(
    `/rest/v1/report_price_quote?survey_submission_id=eq.${submissionId}&${column}=is.null`,
    {
      body: JSON.stringify({ [column]: new Date().toISOString() }),
      headers: { Prefer: "return=minimal" },
      method: "PATCH",
    }
  );

  if (!response.ok) {
    throw new Error("pricing_quote_paywall_reached_update_failed");
  }
}

export async function markReportPriceQuoteCheckoutStarted({ quoteId }: { quoteId: number }) {
  const response = await supabaseServiceFetch(`/rest/v1/report_price_quote?id=eq.${quoteId}`, {
    body: JSON.stringify({
      checkout_started_at: new Date().toISOString(),
      updated_date_time: new Date().toISOString(),
    }),
    headers: { Prefer: "return=minimal" },
    method: "PATCH",
  });

  if (!response.ok) {
    throw new Error("pricing_quote_checkout_started_update_failed");
  }
}

export async function markReportPriceQuotePurchased({
  paymentId,
  quoteId,
}: {
  paymentId?: number | null;
  quoteId: number;
}) {
  const lookupResponse = await supabaseServiceFetch(
    `/rest/v1/report_price_quote?id=eq.${quoteId}&select=metadata&limit=1`
  );

  if (!lookupResponse.ok) {
    throw new Error("quote_purchase_lookup_failed");
  }

  const lookupRows = (await lookupResponse.json()) as Array<{
    metadata: Record<string, unknown> | null;
  }>;
  const existingMetadata = lookupRows[0]?.metadata ?? {};
  // Write-once: the FIRST purchase keeps the stamp and its payment id. One full_report
  // quote serves the single report for every archetype, so a second single bought on it
  // moved `purchased_at` later and replaced `paymentId`, and the first sale's day moved
  // with it in every daily readout. Each payment row carries `pricing_quote_id`, so the
  // later purchases are still found from the payment side.
  const response = await supabaseServiceFetch(
    `/rest/v1/report_price_quote?id=eq.${quoteId}&purchased_at=is.null`,
    {
      body: JSON.stringify({
        metadata: paymentId ? { ...existingMetadata, paymentId } : existingMetadata,
        purchased_at: new Date().toISOString(),
        updated_date_time: new Date().toISOString(),
      }),
      headers: { Prefer: "return=minimal" },
      method: "PATCH",
    }
  );

  if (!response.ok) {
    throw new Error("pricing_quote_purchase_update_failed");
  }
}

/**
 * Exported so tests + admin tools can read the bucket catalogue.
 */
export function getPricingBucketsForPlan(plan: ReportPurchasePlanId) {
  // eslint-disable-next-line security/detect-object-injection -- plan is a closed union.
  return PLAN_BUCKETS[plan];
}
