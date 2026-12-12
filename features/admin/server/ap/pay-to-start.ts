/**
 * AP-Analytics, Assessment A · Pay to start: every funnel that sells the report, counted the
 * same way and side by side (Marcus's board "Funnel metrics compared", 23.10: "reduce clutter
 * & interpretations and focus on hard KPI that matter such as ROAS, Visit to paying CVR and
 * Revenue per visitor").
 *
 * - `after`  pay after the report: the free survey, its report, then a purchase.
 * - `full`   pay to start, the full report on /sexual-archetype: the payment, then the survey.
 * - `pre`    pay to start, the EUR 1.99 initial report on /sexual-archetype/initial.
 * - `gate`   the pre-unlock page after the survey (docs/runbooks/PRE_UNLOCK.md): the free survey,
 *            then the pre-unlock page instead of the report, from 27 Oct 2026 (the EUR 1.99 page,
 *            Choose your price for half from 26 Nov 2026 and for everyone since 9 Dec 2026).
 *
 * `after` ran until the gate went on (27 Oct 2026) and pay to start from 22 Oct until it was
 * retired (27 Nov 2026): a range outside their days has them off, never as running funnels.
 *
 * Each funnel's ads are those landing on its page (Google Ads' landing_page_view): the two
 * pay-to-start pages, and every other page for the free survey. `after` and `gate` share the
 * free landing, and the gate takes every survey submitted while it is on, so a day belongs to
 * the funnel its finished surveys went to; on the day the switch moves, the landing's visits,
 * ads and survey starts are split by the gate's share of that day's finished surveys.
 *
 * Counted alike for every funnel, among the people who came in during the range (finished the
 * free survey, or paid to start):
 * - Visits: unique visitors per day (funnel_event). The free survey's are every visit not
 *   labelled `pay_to_start`; pay to start's carry that label and their page's `offer`.
 * - Paying customers: those who kept a payment that took money (refunds and EUR 0 left out).
 * - Revenue: everything they paid on their report, upgrades included, refunds left out.
 * - A survey is pay to start's only when a completed purchase claimed it. A browser that
 *   opened a checkout and never paid (its row still gets bound to the survey) takes the free
 *   survey like anyone, and counts with the free funnels.
 * - Paid traffic only: the visits are the ad clicks, the people those whose survey (free) or
 *   purchase (pay to start) carries a Google Ads click (classifySource), as on the Traffic page.
 * Staff and test buys are left out, as on every AP page.
 */
import { googleAdsSearch } from "@shared/http/google-ads";
import { isStaffEmail } from "@shared/env/staff-email";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";
import { isInitialUnlockGateEnabled } from "@features/report/server/initialGateState";
import { INITIAL_UNLOCK_PRICE_CENTS } from "@features/report/logic/initialUnlockGate";
import { getPayToStartOffer } from "@features/pay-to-start/server/offer";

import { fetchAllRows } from "../supabase";
import { addDays, shortDate } from "./days";
import {
  FULL_PLANS,
  PAY_TO_START_FROM,
  classifySource,
  preBuysOf,
  type Facts,
  type SubFact,
} from "./facts";
import { buckets, rangeLabel, windowOf, type ApFilters } from "./filters";
import { GATE_PICKER_FROM, GATE_PRICE_FROM, type PriceTestBlock } from "./gate-price-test";
import { VISITS_FROM, type FreeAds } from "./metrics";
import { FREE_GATE_ON_DAY } from "./payment";
import { teamUserIds } from "./team";
import type { GateTestBlock } from "./gate-reveal-test";
import { contribution, DEFAULT_ASSUMPTIONS } from "./traffic-math";

export type PtsOffer = "full" | "pre";

/**
 * The first whole Berlin day a buyer's first saved answer stamps the purchase
 * (survey_started_at, 20261025170000): set to the deploy's next day. A paying buyer before it
 * who hasn't finished can't be told apart from one who never started.
 */
export const SURVEY_STARTED_FROM = "2026-10-28";
export type FunnelKey = "after" | PtsOffer | "gate";

/**
 * Pay to start's last day: `pay_to_start_checkout` went off at 05:59 Berlin on 27 Nov 2026 and its
 * pages redirect to the survey since. A range from the day after has it off, never running.
 */
export const PAY_TO_START_LAST_DAY = "2026-11-27";

/**
 * The page the gate's finishers met after the survey, named for the range (Eman, 12 Dec 2026):
 * the EUR 1.99 page until Choose your price took half the split (26 Nov 2026, 20:23 Berlin),
 * Choose your price for a range from the day after every reader began to choose (9 Dec 2026, 03:30
 * Berlin), and "the pre-unlock page" for a range across them. `label` is the funnel's name, as the
 * Slack journey names a survey's (features/attribution/server/slack-journey.ts).
 */
export function gatePageOf(from: string, to: string): { page: string; label: string } {
  if (to < GATE_PRICE_FROM) return { page: "the €1.99 page", label: "€1.99 after the survey" };
  if (from > GATE_PICKER_FROM)
    return { page: "Choose your price", label: "Choose your price after the survey" };
  return { page: "the pre-unlock page", label: "Pre-unlock page after the survey" };
}

export interface EntitlementRow {
  id: number;
  offer: string | null;
  status: string;
  amount_cents: number | null;
  list_price_cents: number | null;
  is_test: boolean | null;
  customer_email: string | null;
  created_at: string;
  paid_at: string | null;
  consumed_submission_id: number | null;
  /** The page's attribution snapshot at checkout (utm tags, the Google Ads click id). */
  utm_tracker: string | null;
  /** When the buyer's survey first saved an answer (20261025170000); absent from older reads. */
  survey_started_at?: string | null;
  /** For Stripe's refund and chargeback notices (refundNotices). */
  stripe_payment_intent_id?: string | null;
}

export interface AdsLanding {
  url: string;
  day: string;
  cost: number;
  clicks: number;
  impressions: number;
}

export type AdsLandingResult = { ok: true; value: AdsLanding[] } | { ok: false; error: string };

export interface GateMember {
  sid: number;
  cohortAt: string;
  seenAt: string | null;
  /**
   * What the reader did on the €1.99 page, from its own events (analytics_event): pressed
   * "Unlock now" on the card or on the bar, pressed "Not ready to unlock yet" (stored since
   * 27 Oct 2026), or, on the exit page that opens since 28.10, pressed Unlock there
   * (`exit_card` / `exit_sticky`); and pressed the browser's or phone's own Back on it, which
   * opens that exit page too (`initial_gate_browser_back`, stored since #700). Absent: none of them.
   */
  taps?: { card: boolean; bar: boolean; notReady: boolean; exit?: boolean; browserBack?: boolean };
  /**
   * E07's draw, a day after the page for a reader still unpaid (live from 28 Oct 2026): the
   * Core Archetype gifted, or held out. Absent: not drawn (paid, never saw the page, too soon).
   */
  giftArm?: "gift" | "holdout";
}

/** A sale on a pay-to-start buyer's report after the purchase itself (an upgrade). */
export interface LaterPay {
  amount: number;
  plan: string | null;
}

export interface PtsRecords {
  entitlements: EntitlementRow[];
  /**
   * Pay to start's visits per Berlin day, page (offer null: recorded before 20261023150000) and
   * utm_source (to leave our own checks out); null when unreadable.
   */
  ptsVisits: Array<{ day: string; offer: string | null; src: string | null; n: number }> | null;
  /** Submissions a completed pay-to-start purchase claimed (refunded since or not): its journey's. */
  boughtFirst: ReadonlySet<number>;
  /** Pay-to-start buyers' survey starts per Berlin day: ap_facts counts them among its starts. */
  boughtFirstStarts: Readonly<Record<string, number>>;
  /**
   * Claimed surveys taken by the team (a team account: teamUserIds) or by our own checks (the
   * survey's tracker): their purchases are left out, as ap_facts leaves those surveys out,
   * whatever address paid.
   */
  ourClaims: ReadonlySet<number>;
  /** Pay-to-start buyers' submissions whose report was opened. */
  openedSubmissions: ReadonlySet<number>;
  /** Per pay-to-start buyer's submission: what they bought on the report after the purchase. */
  laterPays: ReadonlyMap<number, LaterPay[]>;
  /**
   * Submissions with a payment refunded in full or in part (real, above EUR 0), whenever it was
   * paid: the Dashboard's refund rate per funnel. Absent: not read, so no refund rate.
   */
  refundedSubs?: ReadonlySet<number>;
  /**
   * The payment intents of Stripe's refund and chargeback notices (payment_webhook_event), read
   * with refundedSubs: a refund in part before the survey claimed a purchase is on no payment
   * row, and a chargeback voids a purchase as a full refund does.
   */
  refundNotices?: { refunded: ReadonlySet<string>; disputed: ReadonlySet<string> };
  /** Reports in the gate's cohort, stamped in the range. */
  gateMembers: GateMember[];
  /** The gate's switch as it is now. */
  gateOn: boolean;
}

export interface PtsInput extends PtsRecords {
  facts: Pick<Facts, "visits" | "starts" | "subs">;
  ads: AdsLandingResult;
  from: string;
  to: string;
  today: string;
  /** Each offer's price in cents, for the funnels' names. */
  prices: { full: number; pre: number; gate: number };
}

/** A funnel's counts in one traffic view: what its measures are worked out from. */
export interface PtsView {
  /** Unique visitors per day; in the paid view, the ad clicks. Null when unreadable. */
  visits: number | null;
  finished: number;
  paid: number;
  revenue: number;
  /**
   * The revenue of those who finished the survey: all of it after the report; before it, a
   * buyer who has not taken the survey yet paid too, and is no survey completion's money.
   */
  revenueFinished: number;
  /**
   * Paid sales (a purchase and each later buy): the card fee's per-payment part of the profit.
   * Absent: one per paying customer.
   */
  sales?: number;
  /** Those of the finishers, for their profit (ppf). Absent: sales. */
  salesFinished?: number;
}

/** The board's measures. Rates are 0..1; each is null when what it divides by is missing or 0. */
export interface PtsMeasures {
  cpc: number | null;
  /** Finished surveys ÷ visits. */
  finishRate: number | null;
  /** Paying customers ÷ visits (a core KPI). */
  cvr: number | null;
  clickCvr: number | null;
  /** Revenue ÷ visits (a core KPI). */
  rpv: number | null;
  /** Revenue ÷ finished surveys. */
  rpf: number | null;
  cac: number | null;
  /** Ad spend ÷ finished surveys. */
  cpf: number | null;
  /** Revenue ÷ ad spend (a core KPI). */
  roas: number | null;
  /** Revenue − ad spend. */
  net: number | null;
  /**
   * Contribution, as on the Traffic page (its default assumptions): revenue less card fees, the
   * reports' running cost and the ad spend. Blank when the ad spend can't be read.
   */
  profit: number | null;
  /** Contribution ÷ paying customers (Mark, 23 Oct). */
  ppc: number | null;
  /**
   * The finishers' contribution ÷ finished surveys (Mark, 23 Oct): their own money, as in rpf,
   * less the whole ad spend, as in cpf.
   */
  ppf: number | null;
}

export interface PtsStep {
  label: string;
  n: number | null;
  /** A step that takes money. */
  pays: boolean;
  /** A line under it: how the step splits, or who left from it. */
  detail?: string;
}

export interface PtsFunnel {
  key: FunnelKey;
  label: string;
  /**
   * Whether it ran in the range: pay after the report until 27 Oct 2026, pay to start from 22 Oct
   * until it was retired (27 Nov 2026), the gate while it is switched on or met someone.
   */
  live: boolean;
  /** Ad spend (EUR) and clicks on the funnel's pages; null when Google Ads is unreadable. */
  spend: number | null;
  clicks: number | null;
  all: PtsView & { m: PtsMeasures };
  ads: PtsView & { m: PtsMeasures };
  steps: PtsStep[];
  /**
   * All traffic: the customers who paid money (refunded since or not) and those refunded since,
   * in full or in part: the Dashboard's refund rate. Absent when refunds weren't read.
   */
  refunds?: { payers: number; refunded: number };
  /** Pay to start: its paying buyers (the "Paid ..." step) who then finished the survey. */
  paidFinished?: number;
  /**
   * Pay to start: its paying buyers who started the survey (a saved answer, or a finished
   * survey); null while one of them paid before SURVEY_STARTED_FROM and hasn't finished.
   */
  paidStarted?: number | null;
  /** The stretch it is read over, when not the page's range (Funnel and paywall). */
  period?: string;
}

export interface PtsWeek {
  /** Monday-to-Sunday, cut at the range's ends. */
  from: string;
  to: string;
  /** Its first day in the range ("20 Oct"): the Monday, unless the range starts later. */
  label: string;
  /** All traffic, by the week each customer came in. */
  funnels: Record<FunnelKey, { cac: number | null; cvr: number | null; roas: number | null }>;
}

export interface PtsPayload {
  range: { from: string; to: string };
  funnels: PtsFunnel[];
  weeks: PtsWeek[];
  notes: string[];
}

/**
 * The free funnel's last stretch before the paywall, as Marcus drew it (19 Nov 2026): the free
 * report from 1 to 22 Oct 2026, before pay to start (22 Oct) and the EUR 1.99 page (27 Oct).
 */
export const BEFORE_PAYWALL = { from: "2026-10-01", to: "2026-10-22" } as const;

/**
 * Marcus's "Funnel and paywall": the paywall tests on top (the running Choose your price test,
 * #1015, and #13 before it, as AP › Payment builds them; #11, ended), then the free funnel before
 * and since the paywall.
 */
export interface FunnelPaywallPayload extends PtsPayload {
  gateTest: GateTestBlock;
  pickerTest: PriceTestBlock;
  priceTest: PriceTestBlock;
}

/** The notes about pay to start's own pages, and about the funnel now read over a past stretch. */
const PAY_TO_START_NOTE = /pay[- ]to[- ]start|Pay after the report/i;

/**
 * Marcus's Pay to start copy board (19 Nov 2026), renamed "Funnel and paywall": pay to start was
 * retired (27 Nov 2026), so its two funnels leave the page; the free funnel before the paywall is
 * read over BEFORE_PAYWALL whatever the range (`before`), beside the pre-unlock page's funnel
 * over the range (`current`), and the paywall tests sit on top. The week chart keeps the range's
 * own weeks, the free funnel's line ending where the pre-unlock page's begins.
 */
export function funnelAndPaywall(
  current: PtsPayload,
  before: PtsPayload,
  tests: Pick<FunnelPaywallPayload, "gateTest" | "pickerTest" | "priceTest">
): FunnelPaywallPayload {
  const free = before.funnels.find((f) => f.key === "after");
  const gate = current.funnels.find((f) => f.key === "gate");
  const funnels: PtsFunnel[] = [
    ...(free
      ? [
          {
            ...free,
            label: "Before the paywall",
            period: `Free report · ${rangeLabel(BEFORE_PAYWALL.from, BEFORE_PAYWALL.to)}`,
          },
        ]
      : []),
    ...(gate
      ? [
          {
            ...gate,
            // From its first day: a range reaching back further didn't have it before then.
            period: gate.live
              ? `Live · ${rangeLabel(
                  current.range.from > FREE_GATE_ON_DAY ? current.range.from : FREE_GATE_ON_DAY,
                  current.range.to
                )}`
              : undefined,
          },
        ]
      : []),
  ];
  // The free funnel's line ends where the pre-unlock page's begins: from the first week the page has
  // a figure, a finisher outside its cohort is not "before the paywall", so the line stops there
  // (review, 22 Nov 2026: such weeks were drawn and exported under that name).
  const has = (v: Record<string, number | null> | undefined) =>
    !!v && Object.values(v).some((x) => x !== null);
  const firstGate = current.weeks.findIndex((w) => has(w.funnels.gate));
  const weeks =
    firstGate < 0
      ? current.weeks
      : current.weeks.map((w, i) =>
          i < firstGate
            ? w
            : { ...w, funnels: { ...w.funnels, after: { cac: null, cvr: null, roas: null } } }
        );
  const kept = (notes: string[]) => notes.filter((n) => !PAY_TO_START_NOTE.test(n));
  // The free funnel's own stretch can lack what the range has (Google Ads unreadable, say): its
  // notes are kept too, named by its stretch.
  const beforeNotes = kept(before.notes)
    .filter((n) => !current.notes.includes(n))
    .map((n) => `Before the paywall (${rangeLabel(BEFORE_PAYWALL.from, BEFORE_PAYWALL.to)}): ${n}`);
  return { ...current, funnels, weeks, notes: [...kept(current.notes), ...beforeNotes], ...tests };
}

/** Which offer an ad's landing page sells, from its path; null for every other page. */
export function offerOfLanding(url: string): PtsOffer | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  // ValueTrack placeholders stay in an unexpanded URL ("/{ignore}" is live on our account),
  // percent-encoded: decode, drop them, then match the page.
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  path = path.replace(/\{[^}]*\}/g, "").replace(/\/+$/, "");
  if (path === "/sexual-archetype/initial") return "pre";
  if (path === "/sexual-archetype") return "full";
  return null;
}

const ratio = (a: number | null, b: number | null): number | null =>
  a !== null && b !== null && b > 0 ? a / b : null;
const cents = (n: number) => Math.round(n * 100) / 100;
const dayOf = (iso: string) => reportingDay(new Date(iso));
const euros = (priceCents: number) => `€${(priceCents / 100).toFixed(2)}`;

/**
 * The measures of one view. A cost per customer or survey, ROAS and the return on ad spend need
 * ad spend: with none they are blank, not EUR 0 (a funnel no ad sent anyone to did not get its
 * customers for free, nor earn its ads back).
 */
export function measuresOf(spend: number | null, clicks: number | null, v: PtsView): PtsMeasures {
  const paidFor = spend !== null && spend > 0 ? spend : null;
  const counts = {
    spend,
    clicks,
    impressions: null,
    visitors: v.visits,
    starts: null,
    completes: v.finished,
    payers: v.paid,
    sales: v.sales ?? v.paid,
    revenue: v.revenue,
    fullPayers: 0,
  };
  const profitOf = (c: typeof counts) => {
    const x = contribution(c, DEFAULT_ASSUMPTIONS);
    return x === null ? null : cents(x);
  };
  const profit = profitOf(counts);
  // A buyer who hasn't taken the survey yet is no completion's money (rpf).
  const finishersProfit = profitOf({
    ...counts,
    sales: v.salesFinished ?? counts.sales,
    revenue: v.revenueFinished,
  });
  return {
    cpc: ratio(spend, clicks),
    finishRate: ratio(v.finished, v.visits),
    cvr: ratio(v.paid, v.visits),
    clickCvr: ratio(v.paid, clicks),
    rpv: ratio(v.revenue, v.visits),
    rpf: ratio(v.revenueFinished, v.finished),
    cac: ratio(paidFor, v.paid),
    cpf: ratio(paidFor, v.finished),
    roas: ratio(v.revenue, paidFor),
    net: paidFor === null ? null : cents(v.revenue - paidFor),
    profit,
    ppc: ratio(profit, v.paid),
    ppf: ratio(finishersProfit, v.finished),
  };
}

/** A tracker's tags as ap_facts reads them from SQL, for classifySource. */
export function taggedOf(tracker: string | null): Parameters<typeof classifySource>[0] {
  let j: Record<string, unknown> = {};
  try {
    const v: unknown = tracker ? JSON.parse(tracker) : null;
    if (v && typeof v === "object" && !Array.isArray(v)) j = v as Record<string, unknown>;
  } catch {
    // Not JSON: no tags.
  }
  const s = (k: string) => (typeof j[k] === "string" && j[k] !== "" ? (j[k] as string) : null);
  return {
    src: s("utm_source"),
    med: s("utm_medium"),
    ads: Boolean(s("gclid") || s("gbraid") || s("wbraid")),
    ref: s("referrer_host"),
    fb: Boolean(s("fbclid")),
  };
}

/** The checkout completed (a 100% code's EUR 0 too), refunded since or not. */
const isCompleted = (e: EntitlementRow) =>
  e.paid_at !== null && (e.status === "succeeded" || e.status === "refunded");

/** Money was taken for it: a completed checkout above EUR 0. */
const isPaid = (e: EntitlementRow) => isCompleted(e) && (e.amount_cents ?? 0) > 0;

/**
 * Of the paying buyers, those who started the survey: its first saved answer stamped the
 * purchase, or a finished survey claimed it. Null while one paid before the stamp existed and
 * hasn't finished: not started and not stamped look the same then.
 */
function paidStartedOf(paying: EntitlementRow[]): number | null {
  const started = (e: EntitlementRow) =>
    Boolean(e.survey_started_at) || e.consumed_submission_id !== null;
  if (
    paying.some(
      (e) => !started(e) && reportingDay(new Date(e.paid_at as string)) < SURVEY_STARTED_FROM
    )
  )
    return null;
  return paying.filter(started).length;
}

/** Our own probes and verification runs, never counted (classifySource "test"). */
const isOurTest = (t: Parameters<typeof classifySource>[0], known = true) =>
  known && classifySource(t) === "test";

/** A pay-to-start buyer's row: an offer, not a test, not one of us. */
function counts(e: EntitlementRow): e is EntitlementRow & { offer: PtsOffer } {
  return (
    (e.offer === "full" || e.offer === "pre") &&
    e.is_test !== true &&
    !isStaffEmail(e.customer_email) &&
    !isOurTest(taggedOf(e.utm_tracker))
  );
}

/**
 * A cohort stamp made by the survey's own submit, within the hour. The old-user campaign
 * stamps reports long after their survey (PRE_UNLOCK.md): those readers came in through
 * pay after the report, and stay in it.
 */
export const STAMPED_AT_SUBMIT_MS = 60 * 60_000;

/**
 * The gate's share of each day's free landing: the share of that day's finished free surveys
 * in its cohort. A day without one keeps the day before's share (the switch stays as it was),
 * or the first one after; a range without any has the switch as it is now.
 */
export function gateShares(
  days: string[],
  free: Array<Pick<SubFact, "id" | "day">>,
  gate: ReadonlySet<number>,
  gateOn: boolean
): Map<string, number> {
  const per = new Map<string, { all: number; gate: number }>();
  for (const s of free) {
    const e = per.get(s.day) ?? { all: 0, gate: 0 };
    e.all += 1;
    if (gate.has(s.id)) e.gate += 1;
    per.set(s.day, e);
  }
  const known = days.map((d) => {
    const e = per.get(d);
    return e && e.all > 0 ? e.gate / e.all : null;
  });
  const firstKnown = known.find((k) => k !== null) ?? null;
  const out = new Map<string, number>();
  let last: number | null = null;
  days.forEach((d, i) => {
    last = known[i] ?? last;
    out.set(d, last ?? firstKnown ?? (gateOn ? 1 : 0));
  });
  return out;
}

function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = nextDay(d)) out.push(d);
  return out;
}

function nextDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const sumBy = <T>(xs: T[], f: (x: T) => number) => xs.reduce((sum, x) => sum + f(x), 0);

export function buildPayToStart(input: PtsInput): PtsPayload {
  const { from, to } = input;
  const days = daysOf(from, to);
  const gate = gatePageOf(from, to);
  // Pay to start ran from its launch until it was retired.
  const ptsRan = to >= PAY_TO_START_FROM && from <= PAY_TO_START_LAST_DAY;
  const inRange = (iso: string | null) => {
    if (!iso) return false;
    const day = dayOf(iso);
    return day >= from && day <= to;
  };

  // Ads per page and day: the two pay-to-start pages, and the free survey's (every other).
  type Ads = { cost: number; clicks: number };
  const adsDay: Record<"free" | PtsOffer, Map<string, Ads>> = {
    free: new Map(),
    full: new Map(),
    pre: new Map(),
  };
  if (input.ads.ok) {
    for (const line of input.ads.value) {
      const m = adsDay[offerOfLanding(line.url) ?? "free"];
      const a = m.get(line.day) ?? { cost: 0, clicks: 0 };
      a.cost += line.cost;
      a.clicks += line.clicks;
      m.set(line.day, a);
    }
  }

  // The free survey's finishers, and which of them met the EUR 1.99 page.
  const free = input.facts.subs.filter((s) => !input.boughtFirst.has(s.id) && !isOurTest(s));
  const atOf = new Map(free.map((s) => [s.id, Date.parse(s.at)]));
  const gateIds = new Set(
    input.gateMembers
      .filter((g) => {
        const at = atOf.get(g.sid);
        const gap = at === undefined ? NaN : Date.parse(g.cohortAt) - at;
        return gap >= -60_000 && gap < STAMPED_AT_SUBMIT_MS;
      })
      .map((g) => g.sid)
  );
  const seenAt = new Map(input.gateMembers.map((g) => [g.sid, g.seenAt]));
  const tapsOf = new Map(input.gateMembers.map((g) => [g.sid, g.taps]));
  const armOf = new Map(input.gateMembers.map((g) => [g.sid, g.giftArm]));
  /**
   * Who went on to buy the full report, by E07's draw: the gift's effect, read side by side. The
   * holdout ended on 7 Dec 2026 (registry #9): every reader the page stopped gets the gift since.
   */
  const giftSplit = (subs: SubFact[]) => {
    const gift = subs.filter((s) => armOf.get(s.id) === "gift");
    const held = subs.filter((s) => armOf.get(s.id) === "holdout");
    if (gift.length + held.length === 0) return null;
    const bought = (xs: SubFact[]) => xs.filter((s) => s.full).length;
    return `E07's gift: ${bought(gift)} of ${gift.length} gifted bought it${held.length ? ` · held out until 7 Dec 2026: ${bought(held)} of ${held.length}` : ""}`;
  };
  const subsOf: Record<"after" | "gate", SubFact[]> = {
    after: free.filter((s) => !gateIds.has(s.id)),
    gate: free.filter((s) => gateIds.has(s.id)),
  };
  const gateLive = input.gateOn || subsOf.gate.length > 0;
  const share = gateShares(days, free, gateIds, input.gateOn);
  const partOf = (part: "after" | "gate", day: string) => {
    const s = share.get(day) ?? 0;
    return part === "gate" ? s : 1 - s;
  };

  const perDay = <T>(rows: T[], day: (r: T) => string, n: (r: T) => number) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(day(r), (m.get(day(r)) ?? 0) + n(r));
    return m;
  };
  const freeVisits = perDay(
    input.facts.visits.filter((v) => !isOurTest({ src: v.src, med: null, ads: false })),
    (v) => v.day,
    (v) => v.n
  );
  const ptsStarts = input.boughtFirstStarts;
  const freeStarts = perDay(
    input.facts.starts.filter((s) => !isOurTest(s, s.known)),
    (s) => s.day,
    (s) => s.n
  );
  for (const [day, n] of freeStarts) freeStarts.set(day, Math.max(0, n - (ptsStarts[day] ?? 0)));

  /** A free-landing count over some days, the part of each day that went to `part`. */
  const freePart = (m: Map<string, number>, part: "after" | "gate", ds: string[] = days) =>
    sumBy(ds, (d) => (m.get(d) ?? 0) * partOf(part, d));
  const adsOf = (key: FunnelKey, ds: string[] = days): Ads | null => {
    if (!input.ads.ok) return null;
    const m = key === "after" || key === "gate" ? adsDay.free : adsDay[key];
    const w = (d: string) => (key === "after" || key === "gate" ? partOf(key, d) : 1);
    return {
      cost: cents(sumBy(ds, (d) => (m.get(d)?.cost ?? 0) * w(d))),
      clicks: Math.round(sumBy(ds, (d) => (m.get(d)?.clicks ?? 0) * w(d))),
    };
  };

  const isAd = (t: Parameters<typeof classifySource>[0]) => classifySource(t) === "google_ads";
  const paidSub = (s: SubFact) => s.paidAt !== null && s.sales > 0;

  // Pay to start's buyers: who paid in the range (refunded since or not), and what they kept
  // of it and of what they bought on the report after.
  const rows = input.entitlements.filter(
    (e) =>
      counts(e) &&
      !(e.consumed_submission_id !== null && input.ourClaims.has(e.consumed_submission_id))
  );
  // A 100% code's checkout completes at EUR 0: that buyer came in too, and what they buy later
  // is the journey's money (a paying customer only once something was paid).
  const bought = rows.filter((e) => isCompleted(e) && inRange(e.paid_at));
  const later = (e: EntitlementRow) =>
    e.consumed_submission_id === null ? [] : (input.laterPays.get(e.consumed_submission_id) ?? []);
  const kept = (e: EntitlementRow) => e.status === "succeeded";
  const moneyOf = (e: EntitlementRow) =>
    (kept(e) ? (e.amount_cents ?? 0) / 100 : 0) + sumBy(later(e), (p) => p.amount);
  const customers = (xs: EntitlementRow[]) => xs.filter((e) => moneyOf(e) > 0);
  // Days with pay-to-start visits recorded before the two pages were counted apart: an offer
  // that sold on one of them has visits missing for its own buyers, so no rate per visit.
  const unsplitDays = new Set(
    (input.ptsVisits ?? [])
      .filter(
        (v) =>
          v.offer !== "full" &&
          v.offer !== "pre" &&
          !isOurTest({ src: v.src, med: null, ads: false })
      )
      .map((v) => v.day)
  );
  const soldUnsplit = (offer: PtsOffer, ds: string[] = days) =>
    customers(bought).some(
      (e) =>
        e.offer === offer &&
        unsplitDays.has(dayOf(e.paid_at as string)) &&
        ds.includes(dayOf(e.paid_at as string))
    );
  const ptsVisitsOf = (offer: PtsOffer, ds: string[] = days): number | null => {
    if (!input.ptsVisits || soldUnsplit(offer, ds)) return null;
    const set = new Set(ds);
    return sumBy(
      input.ptsVisits.filter(
        (v) =>
          v.offer === offer && set.has(v.day) && !isOurTest({ src: v.src, med: null, ads: false })
      ),
      (v) => v.n
    );
  };

  const view = (
    visits: number | null,
    finished: number,
    paid: number,
    revenue: number,
    revenueFinished: number,
    sales: number,
    salesFinished = sales
  ): PtsView => ({
    visits,
    finished,
    paid,
    revenue: cents(revenue),
    revenueFinished: cents(revenueFinished),
    sales,
    salesFinished,
  });
  const withMeasures = (a: Ads | null, v: PtsView) => ({
    ...v,
    m: measuresOf(a ? a.cost : null, a ? a.clicks : null, v),
  });
  /** Both views. An ad click → paying customer is the ad's customers per click in each. */
  const views = (a: Ads | null, all: PtsView, paid: PtsView) => {
    const ads = withMeasures(a, paid);
    const both = withMeasures(a, all);
    return { all: { ...both, m: { ...both.m, clickCvr: ads.m.clickCvr } }, ads };
  };

  const freeFunnel = (key: "after" | "gate"): PtsFunnel => {
    const subs = subsOf[key];
    const ads = adsOf(key);
    const adSubs = subs.filter(isAd);
    // The visit log is whole from VISITS_FROM: before, pay after the report's visits are blank.
    // The gate's days all come later (27 Oct 2026), so its share is whole whatever the range.
    const visits =
      key === "after" && from < VISITS_FROM ? null : Math.round(freePart(freeVisits, key));
    const paid = subs.filter(paidSub);
    const all = view(
      visits,
      subs.length,
      paid.length,
      sumBy(subs, (s) => s.revenue),
      sumBy(subs, (s) => s.revenue),
      sumBy(subs, (s) => s.sales)
    );
    const paidView = view(
      ads ? ads.clicks : null,
      adSubs.length,
      adSubs.filter(paidSub).length,
      sumBy(adSubs, (s) => s.revenue),
      sumBy(adSubs, (s) => s.revenue),
      sumBy(adSubs, (s) => s.sales)
    );
    const started = Math.round(freePart(freeStarts, key));
    const paidPre = (s: SubFact) => preBuysOf(s).length > 0;
    // Into the report for EUR 0 without paying: a EUR 0 choice on Choose your price, or E07's gift.
    const zero = subs.filter((s) => s.gifted && !paidPre(s));
    const steps: PtsStep[] =
      key === "after"
        ? [
            { label: "Visits", n: visits, pays: false },
            { label: "Survey started", n: started, pays: false },
            { label: "Survey finished", n: subs.length, pays: false },
            { label: "Report opened", n: subs.filter((s) => s.openedAt).length, pays: false },
            { label: "Checkout started", n: subs.filter((s) => s.checkoutAt).length, pays: false },
            { label: "Paid", n: paid.length, pays: true },
          ]
        : [
            { label: "Visits", n: visits, pays: false },
            { label: "Survey started", n: started, pays: false },
            { label: "Survey finished", n: subs.length, pays: false },
            {
              label: `Saw ${gate.page}`,
              n: subs.filter((s) => seenAt.get(s.id)).length,
              pays: false,
              // Since 28.10 "Not ready to unlock yet" opens the exit page, where readers can still
              // unlock: pressing it no longer means they left. The browser's Back opens it too
              // (#700).
              detail: `${subs.filter((s) => tapsOf.get(s.id)?.notReady).length} pressed “Not ready to unlock yet” · ${subs.filter((s) => tapsOf.get(s.id)?.browserBack).length} pressed the browser's Back`,
            },
            // Its two buttons (sync 23.10: the bar is there from the first paint). A reader who
            // pressed both counts once here, and on both lines under it.
            {
              label: "Pressed Unlock",
              n: subs.filter(
                (s) => tapsOf.get(s.id)?.card || tapsOf.get(s.id)?.bar || tapsOf.get(s.id)?.exit
              ).length,
              pays: false,
              detail: `on the card ${subs.filter((s) => tapsOf.get(s.id)?.card).length} · on the bar ${subs.filter((s) => tapsOf.get(s.id)?.bar).length} · on the exit page ${subs.filter((s) => tapsOf.get(s.id)?.exit).length}`,
            },
            {
              label: gate.page === "the €1.99 page" ? `Paid ${euros(input.prices.gate)}` : "Paid",
              n: subs.filter(paidPre).length,
              pays: true,
            },
            // A EUR 0 choice is no sale (Eman, 12 Dec 2026): its own step, beside E07's gift.
            {
              label: "Unlocked for €0",
              n: zero.length,
              pays: false,
              detail: `${zero.filter((s) => armOf.get(s.id) !== "gift").length} chose €0 on the page · ${zero.filter((s) => armOf.get(s.id) === "gift").length} got E07's gift a day later`,
            },
            // A view of the gate is no report session (PRE_UNLOCK.md): a session is the report,
            // opened by those who paid or got in for EUR 0.
            { label: "Report opened", n: subs.filter((s) => s.visits > 0).length, pays: false },
            {
              label: "Bought the full report",
              n: subs.filter((s) => s.full).length,
              pays: true,
              ...(giftSplit(subs) !== null && { detail: giftSplit(subs)! }),
            },
          ];
    const refunded = input.refundedSubs;
    return {
      key,
      label: key === "after" ? "Pay after the report" : gate.label,
      // Pay after the report ran until the gate took every free finisher (27 Oct 2026).
      live: key === "after" ? from <= FREE_GATE_ON_DAY : gateLive,
      spend: ads ? ads.cost : null,
      clicks: ads ? ads.clicks : null,
      ...views(ads, all, paidView),
      steps,
      ...(refunded && {
        // A full refund took the sale away, so its buyer is counted back among those who paid.
        refunds: {
          payers: subs.filter((s) => paidSub(s) || refunded.has(s.id)).length,
          refunded: subs.filter((s) => refunded.has(s.id)).length,
        },
      }),
    };
  };

  const ptsFunnel = (offer: PtsOffer): PtsFunnel => {
    const ads = adsOf(offer);
    const mine = bought.filter((e) => e.offer === offer);
    const adBuyers = mine.filter((e) => isAd(taggedOf(e.utm_tracker)));
    const finished = (xs: EntitlementRow[]) => xs.filter((e) => e.consumed_submission_id !== null);
    const visits = ptsVisitsOf(offer);
    // Each payment that took money and stands: the purchase, and each later buy.
    const salesOf = (xs: EntitlementRow[]) =>
      sumBy(xs, (e) => (kept(e) && isPaid(e) ? 1 : 0) + later(e).length);
    const all = view(
      visits,
      finished(mine).length,
      customers(mine).length,
      sumBy(mine, moneyOf),
      sumBy(finished(mine), moneyOf),
      salesOf(mine),
      salesOf(finished(mine))
    );
    const paidView = view(
      ads ? ads.clicks : null,
      finished(adBuyers).length,
      customers(adBuyers).length,
      sumBy(adBuyers, moneyOf),
      sumBy(finished(adBuyers), moneyOf),
      salesOf(adBuyers),
      salesOf(finished(adBuyers))
    );
    const price = euros(input.prices[offer]);
    const steps: PtsStep[] = [
      { label: "Visits", n: visits, pays: false },
      {
        // A checkout reopened later keeps its row's first day: one paid in the range started
        // its checkout by then too.
        label: "Checkout started",
        n: rows.filter((e) => e.offer === offer && (inRange(e.created_at) || inRange(e.paid_at)))
          .length,
        pays: false,
      },
      { label: `Paid ${price}`, n: mine.filter((e) => kept(e) && isPaid(e)).length, pays: true },
      { label: "Survey finished", n: finished(mine).length, pays: false },
      {
        label: "Report opened",
        n: finished(mine).filter((e) =>
          input.openedSubmissions.has(e.consumed_submission_id as number)
        ).length,
        pays: false,
      },
    ];
    if (offer === "pre") {
      steps.push({
        label: "Bought the full report",
        n: mine.filter((e) => later(e).some((p) => FULL_PLANS.has(p.plan ?? ""))).length,
        pays: true,
      });
    }
    const refunded = input.refundedSubs;
    const notices = input.refundNotices;
    const refundedSub = (e: EntitlementRow) =>
      e.consumed_submission_id !== null && (refunded?.has(e.consumed_submission_id) ?? false);
    const noticed = (set: ReadonlySet<string> | undefined, e: EntitlementRow) =>
      Boolean(e.stripe_payment_intent_id && set?.has(e.stripe_payment_intent_id));
    // A chargeback voids the purchase as a full refund does: one not won back leaves the rate,
    // both sides, as a disputed payment leaves the free funnels'.
    const paidUndisputed = (e: EntitlementRow) =>
      isPaid(e) && !(e.status === "refunded" && noticed(notices?.disputed, e));
    return {
      key: offer,
      label: `Pay to start · ${price}`,
      // Its pages were live from PAY_TO_START_FROM until it was retired: a range outside those
      // days has none, "off", never 0 and never running.
      live: ptsRan,
      spend: ads ? ads.cost : null,
      clicks: ads ? ads.clicks : null,
      ...views(ads, all, paidView),
      steps,
      ...(refunded &&
        notices && {
          // The purchase refunded, in full or in part (before its survey claimed it too), or a
          // payment on the report.
          refunds: {
            payers: mine.filter((e) => paidUndisputed(e) || later(e).length > 0 || refundedSub(e))
              .length,
            refunded: mine.filter(
              (e) =>
                (paidUndisputed(e) && (e.status === "refunded" || noticed(notices.refunded, e))) ||
                refundedSub(e)
            ).length,
          },
        }),
      paidFinished: mine.filter((e) => kept(e) && isPaid(e) && e.consumed_submission_id !== null)
        .length,
      paidStarted: paidStartedOf(mine.filter((e) => kept(e) && isPaid(e))),
    };
  };

  const funnels = [freeFunnel("after"), ptsFunnel("full"), ptsFunnel("pre"), freeFunnel("gate")];

  // Week by week, all traffic, each customer in the week they came in.
  const weeks: PtsWeek[] = buckets(from, to, "week").map((b) => {
    const ds = days.filter((d) => d >= b.from && d <= b.to);
    const inWeek = (day: string) => day >= b.from && day <= b.to;
    const point = (spend: number | null, visits: number | null, paid: number, revenue: number) => {
      const paidFor = spend !== null && spend > 0 ? spend : null;
      return {
        cac: ratio(paidFor, paid),
        cvr: ratio(paid, visits),
        roas: ratio(revenue, paidFor),
      };
    };
    const freePoint = (key: "after" | "gate") => {
      const subs = subsOf[key].filter((s) => inWeek(s.day));
      const ads = adsOf(key, ds);
      return point(
        ads ? ads.cost : null,
        b.from < VISITS_FROM ? null : freePart(freeVisits, key, ds),
        subs.filter(paidSub).length,
        sumBy(subs, (s) => s.revenue)
      );
    };
    const ptsPoint = (offer: PtsOffer) => {
      const mine = bought.filter((e) => e.offer === offer && inWeek(dayOf(e.paid_at as string)));
      const ads = adsOf(offer, ds);
      return point(
        ads ? ads.cost : null,
        ptsVisitsOf(offer, ds),
        customers(mine).length,
        sumBy(mine, moneyOf)
      );
    };
    const none = { cac: null, cvr: null, roas: null };
    return {
      from: b.from,
      to: b.to,
      label: shortDate(b.from),
      funnels: {
        after: freePoint("after"),
        full: ptsPoint("full"),
        pre: ptsPoint("pre"),
        gate: gateLive ? freePoint("gate") : none,
      },
    };
  });

  const notes: string[] = [];
  if (!input.ads.ok) notes.push(input.ads.error);
  else if (ptsRan && adsDay.full.size + adsDay.pre.size === 0)
    notes.push("No ad in this range landed on a pay-to-start page.");
  if (from < VISITS_FROM)
    notes.push(
      `The visit log counts every visitor from ${rangeLabel(VISITS_FROM, VISITS_FROM)}: the free survey's visits before its pre-unlock page (pay after the report), and the rates over them, are blank for this range.`
    );
  // Pay to start's own visits, only for a range it ran in (retired 27 Nov 2026).
  if (ptsRan && input.ptsVisits === null)
    notes.push("Pay to start's visits could not be read just now.");
  else if (ptsRan && input.ptsVisits !== null) {
    const unsplit = sumBy(
      input.ptsVisits.filter(
        (v) =>
          v.offer !== "full" &&
          v.offer !== "pre" &&
          !isOurTest({ src: v.src, med: null, ads: false })
      ),
      (v) => v.n
    );
    if (unsplit > 0)
      notes.push(
        `${unsplit} ${unsplit === 1 ? "visit" : "visits"} to the pay-to-start pages came before the two pages were counted apart, so neither offer's visits include ${unsplit === 1 ? "it" : "them"}.`
      );
    for (const offer of ["full", "pre"] as const)
      if (soldUnsplit(offer))
        notes.push(
          `Pay to start · ${euros(input.prices[offer])} sold on a day its visits can't be told apart from the other page's, so its rates per visit are left blank for this range.`
        );
  }
  if (days.some((d) => (share.get(d) ?? 0) > 0 && (share.get(d) ?? 0) < 1))
    notes.push(
      `The pre-unlock page after the survey was on for part of a day here (it went on on ${rangeLabel(FREE_GATE_ON_DAY, FREE_GATE_ON_DAY)}): that day's free-landing visits, ads and survey starts are split by its share of the day's finished surveys.`
    );
  if (to >= input.today)
    notes.push("Today is still running: its figures are so far, and the ads lag a few hours.");
  // Since June, 9 in 10 of pay after the report's customers paid within 4 days of their survey:
  // only its own last days in the range can still grow, and it ran until the gate's first day.
  if ((to < FREE_GATE_ON_DAY ? to : FREE_GATE_ON_DAY) >= addDays(input.today, -4))
    notes.push(
      "Pay after the report is paid after the survey, sometimes days later (the 72-hour email): its last few days here will still grow."
    );

  return { range: { from, to }, funnels, weeks, notes };
}

const UNREADABLE = "Google Ads could not be read just now.";

/** Cost, clicks and impressions per landing page and day over [from, to] (the account's days). */
export async function fetchAdsByLanding(
  from: string,
  to: string,
  oidcToken?: string | null
): Promise<AdsLandingResult> {
  try {
    const rows = await googleAdsSearch<{
      landingPageView?: { unexpandedFinalUrl?: string };
      segments?: { date?: string };
      metrics?: { impressions?: string; clicks?: string; costMicros?: string };
    }>(
      "SELECT landing_page_view.unexpanded_final_url, segments.date, metrics.impressions, " +
        "metrics.clicks, metrics.cost_micros FROM landing_page_view " +
        `WHERE segments.date BETWEEN '${from}' AND '${to}'`,
      { oidcToken, timeoutMs: 15_000 }
    );
    if (!rows) return { ok: false, error: UNREADABLE };
    const num = (v: unknown) => {
      const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
      return Number.isFinite(n) ? n : 0;
    };
    return {
      ok: true,
      value: rows
        .map((r) => ({
          url: r.landingPageView?.unexpandedFinalUrl ?? "",
          day: r.segments?.date ?? "",
          cost: num(r.metrics?.costMicros) / 1_000_000,
          clicks: num(r.metrics?.clicks),
          impressions: num(r.metrics?.impressions),
        }))
        .filter((l) => l.url && l.day && (l.cost || l.clicks || l.impressions)),
    };
  } catch (err) {
    logger.warn({ err }, "AP pay to start: Google Ads read failed");
    return { ok: false, error: UNREADABLE };
  }
}

/**
 * Under "Free survey": whether every ad over the days a page's spend covers ([from, to]: its
 * range, the period before, its charts' windows) landed on the free survey's pages (Google Ads'
 * landing pages), so the account's spend is the free survey's. Before pay to start's launch no
 * ad could land on its pages.
 */
export async function freeAdsOnly(
  from: string,
  to: string,
  oidcToken?: string | null
): Promise<FreeAds> {
  const start = from > PAY_TO_START_FROM ? from : PAY_TO_START_FROM;
  if (to < start) return { ok: true };
  const ads = await fetchAdsByLanding(start, to, oidcToken);
  if (!ads.ok)
    return {
      ok: false,
      why: "Ad spend can't be told apart by funnel just now (Google Ads' landing pages couldn't be read): pick All funnels.",
    };
  return ads.value.some((a) => a.cost > 0 && offerOfLanding(a.url) !== null)
    ? {
        ok: false,
        why: "Some ads in the days these figures cover landed on pay to start's pages, and the account's spend isn't split by funnel here: pick All funnels, or see the Dashboard's funnel comparison for each funnel's own spend.",
      }
    : { ok: true };
}

/** One query's rows, or the page stops: a part read as empty would read as zero. */
async function must<T>(path: string, what: string): Promise<T[]> {
  const rows = await fetchAllRows<T>(path);
  if (!rows) throw new Error(`${what} could not be read`);
  return rows;
}

/** Ids in chunks of 100, to keep the URLs short. */
function chunks<T>(xs: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

interface SubmissionRow {
  id: number;
  user_id: number | null;
  start_date_time: string | null;
  created_date_time: string;
  utm_tracker: string | null;
}

/**
 * The refund rate's records: the submissions with a real payment refunded in full or in part,
 * whenever it was paid, and Stripe's refund and chargeback notices. Neither when they can't be
 * read: the pages then show no refund rate rather than failing.
 */
async function fetchRefunds(): Promise<Pick<PtsRecords, "refundedSubs" | "refundNotices">> {
  try {
    // Refunds are few: every real payment refunded in full, or in part, of any day.
    const refundRead = (status: string) =>
      must<{ personal_report_id: number }>(
        `/rest/v1/payment?status=eq.${status}&amount=gt.0&is_test=is.false` +
          (status === "succeeded" ? "&refund_amount=gt.0" : "") +
          "&select=personal_report_id&order=id.asc",
        "payment"
      );
    const noticeRead = async (type: string) =>
      new Set(
        (
          await must<{ stripe_payment_intent_id: string }>(
            `/rest/v1/payment_webhook_event?event_type=eq.${type}&stripe_payment_intent_id=not.is.null` +
              "&select=stripe_payment_intent_id&order=id.asc",
            "payment_webhook_event"
          )
        ).map((n) => n.stripe_payment_intent_id)
      );
    const [full, part, refunded, disputed] = await Promise.all([
      refundRead("refunded"),
      refundRead("succeeded"),
      noticeRead("charge.refunded"),
      noticeRead("charge.dispute.created"),
    ]);
    const refundedSubs = new Set<number>();
    for (const ids of chunks([...new Set([...full, ...part].map((p) => p.personal_report_id))])) {
      const reports = await must<{ survey_submission_id: number | null }>(
        `/rest/v1/personal_report?id=in.(${ids.join(",")})&select=survey_submission_id&order=id.asc`,
        "personal_report"
      );
      for (const r of reports)
        if (r.survey_submission_id !== null) refundedSubs.add(r.survey_submission_id);
    }
    return { refundedSubs, refundNotices: { refunded, disputed } };
  } catch (err) {
    logger.warn({ err }, "AP: pay to start's refunds could not be read");
    return {};
  }
}

/** Everything the page reads from our database for [from, to], besides ap_facts. */
export async function fetchPayToStartRecords(
  filters: Pick<ApFilters, "from" | "to">
): Promise<PtsRecords> {
  const { since, until } = windowOf(filters);
  const sinceIso = since.toISOString();
  const untilIso = until.toISOString();
  const [entitlements, visitRows, cohort, gateOn, refunds] = await Promise.all([
    must<EntitlementRow>(
      "/rest/v1/prepaid_report_access?offer=not.is.null" +
        `&created_at=lt.${untilIso}` +
        "&select=id,offer,status,amount_cents,list_price_cents,is_test,customer_email,created_at,paid_at,consumed_submission_id,utm_tracker,survey_started_at,stripe_payment_intent_id" +
        "&order=id.asc",
      "prepaid_report_access"
    ),
    fetchAllRows<{ day: string; offer: string | null; utm_source: string | null }>(
      "/rest/v1/funnel_event?event_type=eq.unique_visitor&landing_variant=eq.pay_to_start" +
        `&day=gte.${filters.from}&day=lte.${filters.to}` +
        "&select=day,offer,utm_source&order=day.asc,visitor_id.asc"
    ),
    must<{
      survey_submission_id: number;
      initial_gate_cohort_at: string;
      initial_gate_seen_at: string | null;
      initial_gift_arm: string | null;
    }>(
      `/rest/v1/personal_report?initial_gate_cohort_at=gte.${sinceIso}` +
        `&initial_gate_cohort_at=lt.${new Date(until.getTime() + STAMPED_AT_SUBMIT_MS).toISOString()}` +
        "&select=survey_submission_id,initial_gate_cohort_at,initial_gate_seen_at,initial_gift_arm&order=id.asc",
      "personal_report"
    ),
    isInitialUnlockGateEnabled(),
    fetchRefunds(),
  ]);

  const visitCount = new Map<
    string,
    { day: string; offer: string | null; src: string | null; n: number }
  >();
  for (const r of visitRows ?? []) {
    const key = `${r.day}|${r.offer ?? ""}|${r.utm_source ?? ""}`;
    const v = visitCount.get(key) ?? {
      day: r.day,
      offer: r.offer ?? null,
      src: r.utm_source ?? null,
      n: 0,
    };
    v.n += 1;
    visitCount.set(key, v);
  }

  // Bought first: claimed by a completed purchase (a 100% code's EUR 0 one too: its report was
  // unlocked by the journey). A checkout left unpaid is bound to the survey as well (claim.ts
  // binds a pending row), and its browser took the free survey like anyone.
  const claimedBy = new Map<number, EntitlementRow>();
  for (const e of entitlements)
    if (e.consumed_submission_id !== null && isCompleted(e))
      claimedBy.set(e.consumed_submission_id, e);
  const boughtFirst = new Set(claimedBy.keys());

  // Their survey starts, which ap_facts counts among the free survey's: a finished survey's
  // start, unless ap_facts left it out (a team account's, our own checks).
  // ponytail: a buyer's unfinished start (no submission to tie it to the purchase) stays in.
  const claimedSubs: SubmissionRow[] = [];
  for (const ids of chunks([...boughtFirst])) {
    claimedSubs.push(
      ...(await must<SubmissionRow>(
        `/rest/v1/survey_submission?id=in.(${ids.join(",")})&status=eq.completed` +
          "&select=id,user_id,start_date_time,created_date_time,utm_tracker&order=id.asc",
        "survey_submission"
      ))
    );
  }
  const team = claimedSubs.length ? await teamUserIds() : new Set<number>();
  const ours = (x: SubmissionRow) =>
    (x.user_id !== null && team.has(x.user_id)) || isOurTest(taggedOf(x.utm_tracker));
  const ourClaims = new Set(claimedSubs.filter(ours).map((x) => x.id));
  const boughtFirstStarts: Record<string, number> = {};
  for (const x of claimedSubs) {
    // A day outside the range matches none of ap_facts' starts, so it takes nothing off.
    if (ourClaims.has(x.id)) continue;
    const day = reportingDay(new Date(x.start_date_time ?? x.created_date_time));
    boughtFirstStarts[day] = (boughtFirstStarts[day] ?? 0) + 1;
  }

  // Each buyer's report: opened, and what they bought on it after the purchase itself.
  const openedSubmissions = new Set<number>();
  const laterPays = new Map<number, LaterPay[]>();
  for (const subs of chunks([...claimedBy.keys()])) {
    const reports = await must<{ id: number; survey_submission_id: number }>(
      `/rest/v1/personal_report?survey_submission_id=in.(${subs.join(",")})` +
        "&select=id,survey_submission_id&order=id.asc",
      "personal_report"
    );
    const subOfReport = new Map(reports.map((r) => [r.id, r.survey_submission_id]));
    const ids = [...subOfReport.keys()];
    if (ids.length === 0) continue;
    const [sessionRows, payments] = await Promise.all([
      must<{ personal_report_id: number }>(
        `/rest/v1/report_session?personal_report_id=in.(${ids.join(",")})` +
          "&select=personal_report_id&order=personal_report_id.asc",
        "report_session"
      ),
      must<{
        personal_report_id: number;
        amount: number | string | null;
        plan: string | null;
        journey: string | null;
      }>(
        `/rest/v1/payment?is_test=is.false&status=eq.succeeded&amount=gt.0&personal_report_id=in.(${ids.join(",")})` +
          "&select=personal_report_id,amount,plan:metadata->>plan,journey:metadata->>journey&order=id.asc",
        "payment"
      ),
    ]);
    for (const s of sessionRows) {
      const sub = subOfReport.get(s.personal_report_id);
      if (sub !== undefined) openedSubmissions.add(sub);
    }
    for (const p of payments) {
      const sub = subOfReport.get(p.personal_report_id);
      const amount = Number(p.amount ?? 0);
      // The purchase itself is written on the report at the claim, labelled with the journey.
      if (sub === undefined || p.journey || !Number.isFinite(amount) || amount <= 0) continue;
      laterPays.set(sub, [...(laterPays.get(sub) ?? []), { amount, plan: p.plan }]);
    }
  }

  // The €1.99 page's buttons and its ways out, one row a press: pressed "Unlock now" on the card
  // or the bar, pressed "Not ready to unlock yet" (stored since 27 Oct 2026), Unlock on the exit
  // page that opens since 28.10 (`exit_card` / `exit_sticky`), or the browser's own Back, which
  // opens that exit page too (stored once a page since #700). The "Are you sure?" sheet's buttons
  // (`zero_sheet`) follow a press on the card or the bar that opened it, counted there.
  const taps = new Map<number, NonNullable<GateMember["taps"]>>();
  for (const ids of chunks(cohort.map((c) => c.survey_submission_id))) {
    const rows = await must<{
      survey_submission_id: number;
      event_type: string;
      place: string | null;
    }>(
      `/rest/v1/analytics_event?survey_submission_id=in.(${ids.join(",")})` +
        "&event_type=in.(initial_gate_cta_click,initial_gate_back,initial_gate_browser_back)" +
        "&select=survey_submission_id,event_type,place:metadata->>place&order=id.asc",
      "analytics_event"
    );
    for (const r of rows) {
      const t = taps.get(r.survey_submission_id) ?? {
        card: false,
        bar: false,
        notReady: false,
        exit: false,
        browserBack: false,
      };
      if (r.event_type === "initial_gate_back") t.notReady = true;
      else if (r.event_type === "initial_gate_browser_back") t.browserBack = true;
      else if (r.place?.startsWith("exit_")) t.exit = true;
      else if (r.place === "sticky") t.bar = true;
      else if (r.place !== "zero_sheet") t.card = true;
      taps.set(r.survey_submission_id, t);
    }
  }

  return {
    entitlements,
    ptsVisits: visitRows ? [...visitCount.values()] : null,
    boughtFirst,
    boughtFirstStarts,
    ourClaims,
    openedSubmissions,
    laterPays,
    ...refunds,
    gateMembers: cohort.map((c) => ({
      sid: c.survey_submission_id,
      cohortAt: c.initial_gate_cohort_at,
      seenAt: c.initial_gate_seen_at,
      ...(taps.has(c.survey_submission_id) && { taps: taps.get(c.survey_submission_id) }),
      ...((c.initial_gift_arm === "gift" || c.initial_gift_arm === "holdout") && {
        giftArm: c.initial_gift_arm,
      }),
    })),
    gateOn,
  };
}

/** Each offer's price as the site charges it: the page's labels and step names. */
export function payToStartPrices(): PtsInput["prices"] {
  return {
    full: getPayToStartOffer("full").priceCents,
    pre: getPayToStartOffer("pre").priceCents,
    gate: INITIAL_UNLOCK_PRICE_CENTS,
  };
}

/**
 * Every funnel's figures for a range, read as the Funnel and paywall route reads them (the Pay to
 * start page until 19 Nov 2026), for the pages that show them too (the Dashboard's funnel
 * comparison, the Landing page's pay-to-start table), so every page gives the same numbers. Null
 * when its records could not be read.
 */
export async function payToStartFor(
  range: Pick<ApFilters, "from" | "to">,
  facts: Facts,
  today: string,
  oidcToken?: string | null
): Promise<PtsPayload | null> {
  try {
    const [records, ads] = await Promise.all([
      fetchPayToStartRecords(range),
      fetchAdsByLanding(range.from, range.to, oidcToken),
    ]);
    return buildPayToStart({
      ...records,
      facts,
      ads,
      from: range.from,
      to: range.to,
      today,
      prices: payToStartPrices(),
    });
  } catch (err) {
    logger.warn({ err }, "AP: pay to start's figures unavailable");
    return null;
  }
}
