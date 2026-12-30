/**
 * Renders a SubmissionJourney into Block Kit, for the survey-completion and
 * purchase notifications.
 *
 * Written for a non-technical reader. Every arm goes through labels.ts, so nobody
 * in Slack ever meets a raw value like `white_prev`, and the notification and the
 * /admin dashboard cannot disagree about what an arm is called.
 *
 * Everything interpolated here is escaped. utm_* values arrive on the landing URL
 * and are fully attacker-controlled; a first name is user-supplied too, and the
 * old purchase message interpolated it raw into `*bold*`, so a name containing an
 * asterisk broke the layout.
 */

import {
  armLabel,
  AXIS_TITLES,
  GATE_REVEAL_LABELS,
  gateTestTitle,
  GIFT_EMAIL_LABELS,
  GIFT_EMAIL_TITLE,
  NO_LANDING_PAGE,
} from "@features/attribution/server/labels";
import { getPricingBucketsForPlan } from "@features/pricing/logic/reportPricing";
import {
  DEFAULT_REPORT_PURCHASE_PLAN_ID,
  isReportPurchasePlanId,
} from "@features/checkout/server/reportPurchase";
import {
  countryLabel,
  type FreeUnlock,
  type SubmissionJourney,
} from "@features/attribution/server/journey";
import { getPayToStartOffer } from "@features/pay-to-start/server/offer";
import { isGatePickerArm } from "@shared/experiments/gatePriceArm";
import { INITIAL_UNLOCK_PRICE_CENTS } from "@features/report/logic/initialUnlockGate";
import { REPORTING_TIME_ZONE } from "@shared/time/reporting-day";
import { EMAIL_LINKS } from "@shared/emails/email-link";
import { SOURCES } from "@features/admin/server/ap/filters";
import { escapeSlack, type SlackBlock } from "@shared/observability/slack";
import { describeQuestionCount } from "@features/survey/server/utils";
import { isPosthogSessionId } from "@features/analytics/posthog-session-id";
import {
  codeSpan,
  context,
  fields,
  fitBlocks,
  header,
  linkButton,
  section,
  SECTION_BUDGET,
} from "@shared/observability/slack-blocks";

/** The tag fulfillment.ts puts on ops lines about our own payments, so one search finds both. */
const INTERNAL_TAG = ":test_tube: [internal] ";

/** ms → "45s" / "12 min" / "1h 4m". Returns null so callers can omit the row entirely. */
export function formatDuration(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function money(amount: number | null, currency: string): string | null {
  if (amount === null || !Number.isFinite(amount)) return null;
  return `${currency} ${amount.toFixed(2)}`;
}

/**
 * Where they came from, with every user-controllable part escaped.
 *
 * Google Ads is asserted from the auto-tagging CLICK ID, not from `utm_source`,
 * which any link can set to "google". Measured over 30 days: 287 of 335
 * submissions carried a click id and only 2 carried a campaign — because
 * auto-tagging appends the click id and nothing else. So an ad click with no
 * campaign says so, instead of printing a bare "Paid — google / cpc" that reads
 * like complete attribution when the campaign is simply not being sent.
 */
/**
 * Split rather than flat, because the compact layout bolds only the SOURCE —
 * "*Google Ads* — performance_max (x)" — and rebuilding that from a finished
 * string would mean splitting on an em dash that also appears inside campaign
 * names. `head` is a classification we produce ("Google Ads", "Paid",
 * "Direct"); `detail` is assembled from utm values and is already escaped.
 */
/**
 * Google's ValueTrack codes, in words.
 *
 * This file's whole premise is that nobody reading Slack meets a raw value, and
 * these were the last ones that slipped through: over 30 days the live messages
 * printed "(x)" 146 times, "(p)" 70 and "(e)" 41 — Google's codes for
 * cross-network, phrase match and exact match, which mean nothing to the person
 * this message is written for.
 *
 * An unrecognised code falls through to itself rather than to a guess, and is
 * escaped by the caller either way: these arrive as URL parameters and are fully
 * attacker-controlled.
 */
function valueTrackLabel(kind: "network" | "matchtype", code: string): string {
  const key = code.trim().toLowerCase();
  if (kind === "network") {
    switch (key) {
      case "g":
        return "Google search";
      case "s":
        return "search partner";
      case "d":
        return "Display";
      case "ytv":
        return "YouTube";
      case "vp":
        return "video partner";
      case "x":
        // What Performance Max and Demand Gen report — the campaign type that
        // produced most of the 146.
        return "cross-network";
      default:
        return code;
    }
  }
  switch (key) {
    case "e":
      return "exact match";
    case "p":
      return "phrase match";
    case "b":
      return "broad match";
    default:
      return code;
  }
}

function trafficParts(journey: SubmissionJourney): { head: string; detail: string | null } {
  const { bucket, source, medium, campaign, isGoogleAds, keyword, matchType, network } =
    journey.traffic;
  const esc = (v: string) => escapeSlack(v);

  if (isGoogleAds) {
    const detail: string[] = [];
    if (campaign) detail.push(esc(campaign));
    if (keyword) detail.push(`"${esc(keyword)}"`);
    const qualifiers = [
      matchType ? valueTrackLabel("matchtype", matchType) : null,
      network ? valueTrackLabel("network", network) : null,
    ]
      .filter(Boolean)
      .map((v) => esc(v!));
    const tail = qualifiers.length > 0 ? ` (${qualifiers.join(", ")})` : "";
    if (detail.length === 0) {
      // The gap is named, with its cause, because a missing campaign here is a
      // Google Ads settings problem — not an ad that has no campaign.
      return {
        head: "Google Ads",
        detail: "campaign not tagged (auto-tagging sends only the click id)",
      };
    }
    return { head: "Google Ads", detail: `${detail.join(" / ")}${tail}` };
  }

  const parts = [source, medium, campaign].filter(Boolean).map((p) => esc(p!));
  const { channel, referrerHost } = journey.traffic;
  return {
    // AP-Analytics' name for the channel (its source filter's), so the line and the dashboard
    // agree; the old bucket only for a journey assembled without one.
    head: (channel && CHANNEL_NAMES.get(channel)) || bucket,
    detail: parts.length > 0 ? parts.join(" / ") : referrerHost ? esc(referrerHost) : null,
  };
}

/** AP-Analytics' source names (SOURCES in features/admin/server/ap/filters.ts). */
const CHANNEL_NAMES = new Map<string, string>(SOURCES.map((s) => [s.value, s.label]));

/**
 * The flat form — still what the purchase message renders.
 *
 * Same `|| "Not recorded"` as the compact layout: `classifyTraffic` assigns a
 * bucket on every branch so this is unreachable from real data, but the two
 * branches of one builder should not disagree about what a malformed journey
 * looks like. Without it the purchase message rendered a literal "undefined".
 */
function trafficLine(journey: SubmissionJourney): string {
  const { head, detail } = trafficParts(journey);
  const label = head || "Not recorded";
  return detail ? `${label} — ${detail}` : label;
}

/**
 * A one-line progress rail, in Marcus's six steps (#all-loveiq, 9 Dec 2026): "Survey done >
 * Report Wizard > Report Tutorial > Paywall hit > Paywall paid [Amount] > Report unlocked".
 * It shows where each reader stops on the journey everyone has taken since that day, and what
 * they paid on Choose your price, EUR 0 included.
 *
 * GREEN means reached, RED means not reached yet — the Formula One convention
 * asked for at the 2026-08-25 strategy meeting, so the rail is readable at a
 * glance without parsing labels. A green "Paywall paid" means a payment was made at the
 * price page, whatever its amount: the label says what it was ("€3.99", "€0", "€0 (gift)",
 * "€1.99 (test)"), and without one, where a checkout was left ("opened checkout at €6.99").
 *
 * Every step keeps its text label, so colour is never the only channel. That is
 * deliberate: green/red is the worst possible pair for a colourblind reader, and
 * the label is what keeps the rail legible for them.
 *
 * The pairing was INVERTED until 2026-08-24, when this was blue/hollow:
 * `:white_circle:` meant done and `:black_circle:` meant not-done, so the solid
 * dot — which every reader takes as "complete" — actually marked the steps that
 * had NOT happened. The message stated the opposite of the truth in a channel
 * people read to judge how the funnel is doing.
 *
 * A later step proves every earlier one: nobody pays without finishing the survey, meeting the
 * tutorial and reaching the price page. So a step whose own record is missing (the browser's
 * events are best-effort) still fills in, and a purchase ping never shows the price page red
 * beside the payment it announces. Two exceptions:
 *  - Opening the report proves a payment only behind the price page (`gateCohort`). Readers
 *    from before it opened their report for free, so their "Paywall paid" stays red.
 *  - E07's gift and the feedback answer unlock the report by email. They prove neither the
 *    tutorial nor the price page.
 */
/**
 * The stored states, in the order readers meet them. Exported so the milestone that a caller
 * KNOWS happened can be named rather than passed as a bare index; FLOOR_DOT below says which
 * dot each one witnesses.
 *
 * Since 9 Dec 2026 everyone meets the price page before the report, and the report opens only
 * once it is paid for, EUR 0 included, so the open comes last. Rows from before keep their
 * tokens: an old `report_opened` now ranks last, which only costs an older reader an
 * immediate redraw.
 */
export const JOURNEY_STEPS = ["completed", "paywall", "checkout", "paid", "report_opened"] as const;
export type JourneyStep = (typeof JOURNEY_STEPS)[number];

const PAYWALL_DOT = 3;
const PAID_DOT = 4;

/**
 * The dot each stored state witnesses. "completed" is the wizard, which is green together
 * with the survey; "paywall" and "checkout" are both the price page, and an opened checkout
 * is told by the "Paywall paid" label.
 */
const FLOOR_DOT = new Map<JourneyStep, number>([
  ["completed", 1],
  ["paywall", PAYWALL_DOT],
  ["checkout", PAYWALL_DOT],
  ["paid", PAID_DOT],
  ["report_opened", 5],
]);

/** "€0" for nothing, else the price as the rest of the message writes it ("€3.99", "USD 9.50"). */
const amountText = (amount: number, currency: string) =>
  amount === 0 ? "€0" : priceText(amount, currency);

/**
 * "Paywall paid" with what was paid at the price page: "€3.99", "€0" chosen on Choose your
 * price, or another EUR 0 unlock and test by its kind ("€0 (gift)", "€1.99 (test)"). With no
 * payment, where a checkout was left: "(opened checkout at €6.99)". The line redraws the moment
 * Stripe opens, before anyone knows whether the reader left it.
 */
function paidLabel(journey: SubmissionJourney, checkoutOpened: boolean): string {
  const payment = journey.paywallPayment;
  if (payment) {
    const kind = payment.kind === "money" || payment.kind === "chosen" ? "" : ` (${payment.kind})`;
    return `Paywall paid ${amountText(payment.amount, payment.currency)}${kind}`;
  }
  if (!checkoutOpened) return "Paywall paid";
  const opened = journey.checkoutAmount;
  return opened
    ? `Paywall paid (opened checkout at ${amountText(opened.amount, opened.currency)})`
    : "Paywall paid (opened checkout)";
}

/**
 * `reachedFloor` is a step the SERVER witnessed directly, and it wins over the
 * derived milestones: the browser's events are best-effort, and the route that just
 * served the price page or wrote `report_session` knows better than they do. Without it a
 * live update could no-op, because the state never appeared to advance.
 *
 * `stopAtPaid` draws the first five dots only, for #payments: posted the moment the money
 * lands, before the reader can open the report, a red "Report unlocked" would read as a
 * failed unlock.
 */
export function journeyRail(
  journey: SubmissionJourney,
  reachedFloor?: JourneyStep,
  options: { stopAtPaid?: boolean } = {}
): string {
  const { milestones } = journey;
  // A stored state the rail does not know draws nothing.
  const floorAt = reachedFloor ? (FLOOR_DOT.get(reachedFloor) ?? -1) : -1;
  const payment = journey.paywallPayment;
  const checkoutOpened = Boolean(milestones.checkoutStartedAt) || reachedFloor === "checkout";
  const surveyDone = Boolean(journey.timings.completedAt);
  const steps: Array<[label: string, ownEvidence: boolean]> = [
    ["Survey done", surveyDone],
    ["Report Wizard", surveyDone],
    ["Report Tutorial", Boolean(milestones.tutorialAt)],
    ["Paywall hit", Boolean(milestones.paywallInitiatedAt) || checkoutOpened],
    [paidLabel(journey, checkoutOpened), Boolean(milestones.purchasedAt) || Boolean(payment)],
    ["Report unlocked", Boolean(milestones.reportViewedAt)],
  ];
  const byEmailUnlock =
    (payment?.kind === "gift" || payment?.kind === "feedback") && !journey.paid?.length;
  // Walk backwards so the FURTHEST step reached fills in everything before it.
  let reached = false;
  const filled: boolean[] = [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    // Reading proves a payment only behind the price page: before it, the report was free.
    if (i === PAID_DOT && !journey.gateCohort) reached = false;
    // A gift or a feedback answer comes by email, not through the tutorial and the price page.
    if (i === PAYWALL_DOT && byEmailUnlock) reached = false;
    reached = reached || steps[i]![1] || i === floorAt;
    filled[i] = reached;
  }
  const drawn = options.stopAtPaid ? steps.slice(0, PAID_DOT + 1) : steps;
  return drawn
    .map(([label], i) => `${filled[i] ? ":large_green_circle:" : ":red_circle:"} ${label}`)
    .join("  →  ");
}

/**
 * The experiments as a two-column fields block.
 *
 * The LIVE axes are shown (landing always, pricing once a price was quoted), so an arm
 * that failed to record stays visible rather than quietly missing. Concluded axes are
 * not: `paywall` since it was settled in favour of the forced wall, and `survey` since
 * the theme test was settled in favour of white on 2026-08-25. An arm nothing randomises is either a
 * permanent "Not recorded" or a permanent constant, and both are noise on every
 * single message — the class of blank row that made these look broken. The
 * historical value is still stored, and still in the structured log line beside
 * this message; no /admin screen renders it, which is the point of retiring the
 * axis rather than the arm.
 */
/** Where a pay-to-start buyer came in: the offer's page, paid before the survey. */
function payToStartPageLabel(journey: SubmissionJourney): string {
  return journey.payToStartOffer === "pre"
    ? "Pay to start (/sexual-archetype/initial)"
    : "Pay to start (/sexual-archetype)";
}

/**
 * One experiment a reader was in, rendered twice: `line` for the posts written as lines (the
 * survey's message, the reactivation post), its arm's NAME bold; `field` for the purchase's
 * "Experiments they were in" grid, plain, as that grid has always shown arms.
 */
interface ExperimentRow {
  title: string;
  line: string;
  field: string;
}

/**
 * Every experiment this reader was in, in one order for every post (sync, 23 Nov 2026:
 * #payments named only the landing page, and the EUR 1.99 page's half reached no other post).
 *
 *  - Landing page: always, so a live arm that failed to stamp stays visible. The pay-to-start
 *    page a buyer paid on stands in for it; a reader whose first page was another one
 *    (/survey, a glossary term) saw no landing page, which is no missing record.
 *  - Report pricing: only when set. Pricing 3.0 ended when the EUR 1.99 gate went on (27 Oct
 *    2026), so the journey sets it only for a reader who finished the survey before that.
 *  - The EUR 1.99 page's half (Mark, 17 Nov), for a reader whose report waits behind it,
 *    off the survey's own stamp: none while the switch was off.
 *  - The E07 gift email's arm, once the cron has drawn it.
 */
function experimentRows(journey: SubmissionJourney): ExperimentRow[] {
  const armRow = (title: string, short: string, retired?: boolean): ExperimentRow => {
    const mark = retired ? " _(retired arm)_" : "";
    return { title, line: `${boldArmName(short)}${mark}`, field: `${short}${mark}` };
  };
  const rows: ExperimentRow[] = [];

  const firstPage = journey.traffic.landingPath;
  if (journey.payToStart) {
    // Paid on the pay-to-start page: in no landing arm, by design (app/api/survey).
    const page = payToStartPageLabel(journey);
    rows.push({ title: AXIS_TITLES.landing, line: `*${page}*`, field: page });
  } else if (!journey.arms.landing && firstPage && firstPage !== "/") {
    const where = ` (started on ${codeSpan(firstPage)})`;
    rows.push({
      title: AXIS_TITLES.landing,
      line: `*${NO_LANDING_PAGE}*${where}`,
      field: `${NO_LANDING_PAGE}${where}`,
    });
  } else {
    const landing = armLabel("landing", journey.arms.landing);
    rows.push(armRow(AXIS_TITLES.landing, landing.short, landing.retired && !landing.served));
  }

  if (journey.arms.pricing) {
    const pricing = armLabel("pricing", journey.arms.pricing);
    rows.push(armRow(AXIS_TITLES.pricing, pricing.short, pricing.retired));
  }
  if (journey.gateCohort && journey.gateRevealArm) {
    rows.push(
      armRow(gateTestTitle(journey.gateRevealArm), GATE_REVEAL_LABELS[journey.gateRevealArm])
    );
  }
  if (journey.giftArm) {
    rows.push(armRow(GIFT_EMAIL_TITLE, GIFT_EMAIL_LABELS[journey.giftArm]));
  }
  return rows;
}

/** The experiments as `Title: value` lines, for the survey's message and the reactivation post. */
export function experimentLines(journey: SubmissionJourney): string[] {
  return experimentRows(journey).map((row) => `${row.title}: ${row.line}`);
}

function armFields(journey: SubmissionJourney): SlackBlock {
  return fields(experimentRows(journey).map((row) => ({ label: row.title, value: row.field })));
}

/**
 * "9 min", or an em dash when nothing recorded it.
 *
 * Rendered with the same `formatDuration` as the survey time beside it, so the
 * two halves of the line are the same kind of number rather than one duration
 * and one bucket.
 *
 * THE PLUS IS GONE, with the thing that made it necessary. This used to be a
 * floor off three milestone events at 1/5/10 minutes, so a reader who stayed
 * eleven minutes and one who stayed fifty both read "10+ min" — and because 79%
 * of readers who record any milestone record only the first, very nearly every
 * message in #incoming-surveys read "1+ min" whatever happened. The value is now
 * measured from the reader's own event stream, so it can be stated plainly.
 *
 * It remains a lower bound (we see their last action, not the moment they
 * closed the tab), which is why the underlying measurement keeps the milestones
 * in the stream: a quiet reader still leaves a heartbeat at 1, 5 and 10 minutes.
 *
 * An em dash — not "0 min", and not "< 1 min" — when nothing was recorded. The
 * stream sits behind the analytics consent gate, and `report_viewed` alone
 * already misses ~44% of real opens (96 of 216 over 2026-08-25 → 09-05), so
 * absence genuinely means "not recorded". Rendering it as a short visit would
 * put a number in a channel people read to judge the funnel that is wrong in the
 * most flattering-to-nobody direction.
 */
export function formatReportDwell(ms: number | null | undefined): string {
  // Guarded against more than null: a journey assembled by any path that
  // predates this field arrives with `undefined` here, and arithmetic on it is
  // NaN — which used to render as a confident "NaN+ min" rather than failing.
  // Non-finite and non-positive fold into the same honest answer.
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return formatDuration(ms) ?? "—";
}

/** AP-Analytics' euros (features/admin/server/ap/pay-to-start.ts): "€29.99", "€1.99", "€30.00". */
const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/** "€1.99"; another currency as "USD 9.99". */
function priceText(amount: number, currency = "EUR"): string {
  return currency === "EUR"
    ? euros(Math.round(amount * 100))
    : `${escapeSlack(currency)} ${amount.toFixed(2)}`;
}

function freeUnlockText(kind: FreeUnlock): string {
  switch (kind) {
    case "gift":
      return `${euros(INITIAL_UNLOCK_PRICE_CENTS)} unlock gifted`;
    case "feedback":
      return "full report for feedback";
    case "chosen":
      return "chose €0 on Choose your price";
    case "test":
      return "team test";
    case "code":
      return "€0 code";
  }
}

/**
 * The funnel by AP-Analytics' own names (Eman, 5 Nov: the Slack message and the dashboard
 * say the same words), built as `buildPayToStart` builds them; slack-journey.test.ts holds
 * the two equal. A survey a pay-to-start payment claimed is "Pay to start · €29.99" or
 * "· €1.99" by the page it was bought on, at the offer's price now. A free survey is "€1.99
 * after the survey" when its submit stamped it into the gate's cohort, else "Pay after the
 * report". The price test's half that chose its price met no EUR 1.99 page, so its funnel is
 * "Choose your price after the survey" (Marcus, #bugs-issues 27 Nov 2026: two recordings, two
 * pages, one label), and so is either half of the picker test that replaced it (7 Dec 2026);
 * AP counts every half in the gate's funnel.
 */
function funnelName(journey: SubmissionJourney): string {
  if (journey.payToStartOffer) {
    return `Pay to start · ${euros(getPayToStartOffer(journey.payToStartOffer).priceCents)}`;
  }
  if (!journey.gateCohort) return "Pay after the report";
  return journey.gateRevealArm === "choose" || isGatePickerArm(journey.gateRevealArm)
    ? "Choose your price after the survey"
    : `${euros(INITIAL_UNLOCK_PRICE_CENTS)} after the survey`;
}

type PaidLedger = NonNullable<SubmissionJourney["paid"]>;

/** "€1.99 + €19.99". */
const pricesText = (paid: PaidLedger) =>
  paid.map((p) => priceText(p.amount, p.currency)).join(" + ");

/** "18 Nov": the Berlin day of a time, as the message's other dates. */
const berlinDay = (at: string) =>
  new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: REPORTING_TIME_ZONE,
  });

/** "18 Nov", "18 Nov and 20 Nov", "18 Nov, 19 Nov and 20 Nov". */
const daysText = (days: string[]) =>
  days.length < 2 ? (days[0] ?? "") : `${days.slice(0, -1).join(", ")} and ${days.at(-1)}`;

/**
 * Each payment placed against a visit: "*Paid €1.99* on 18 Nov, before this visit", "*Paid
 * €1.99 on this visit*", or both. A payment with no time counts as before it, with no day.
 */
function paidAroundVisit(paid: PaidLedger, visitAt: string): string {
  const visit = Date.parse(visitAt);
  const onVisit = paid.filter((p) => Date.parse(p.at ?? "") >= visit);
  const before = paid.filter((p) => !onVisit.includes(p));
  const days = [
    ...new Set(
      before.flatMap((p) => (p.at && Number.isFinite(Date.parse(p.at)) ? [berlinDay(p.at)] : []))
    ),
  ];
  const parts: string[] = [];
  if (before.length > 0) {
    const when = days.length > 0 ? ` on ${daysText(days)},` : "";
    parts.push(`*Paid ${pricesText(before)}*${when} before this visit`);
  }
  if (onVisit.length > 0) {
    parts.push(`*${before.length > 0 ? "" : "Paid "}${pricesText(onVisit)} on this visit*`);
  }
  return parts.join("; ");
}

/**
 * The funnel and what it took: "Funnel: *€1.99 after the survey*  |  *Paid €1.99*".
 *
 * Free or Paid comes off the payment ledger, every payment that took money, so it moves
 * when they buy again (a EUR 1.99 unlock, then the full report). A EUR 0 unlock reads
 * Free and says what it was.
 *
 * `visitAt` is a reactivation's return: each payment then says whether it came before the
 * visit, with its Berlin day, or on it. Without the day, a EUR 1.99 paid at the survey read as
 * this visit's sale, one #payments had missed (Marcus, #report-reactivations, 1 Dec 2026).
 * Without `visitAt`, the line is the reader's whole ledger, as #incoming-surveys shows it.
 */
export function funnelLine(journey: SubmissionJourney, visitAt?: string): string {
  // The tracker's pay-to-start label with no payment yet and no gate stamp: the claim is
  // still settling (an unused token that bought nothing joins the gate's cohort instead).
  // Until a payment claims it, AP counts the survey as pay after the report, and so does
  // the funnel here. ponytail: a refunded pay-to-start purchase reads the same; the ledger
  // query reads only succeeded rows, and refunds of these are rare.
  const pending = Boolean(journey.payToStart) && !journey.payToStartOffer && !journey.gateCohort;
  const paid = journey.paid ?? [];
  const free = (journey.freeUnlocks ?? []).map(freeUnlockText);
  const money =
    paid.length > 0
      ? visitAt
        ? paidAroundVisit(paid, visitAt)
        : `*Paid ${pricesText(paid)}*`
      : pending
        ? "*Payment pending*"
        : free.length > 0
          ? `*Free* (${free.join(", ")})`
          : "*Free*";
  return `Funnel: *${funnelName(journey)}*  |  ${money}`;
}

/**
 * Our emails by their links' utm_campaign: only these are named. `email_return` is posted by
 * the browser, so a made-up campaign reads as any untagged link does, "email link". The "Came
 * back" thread replies name emails by it too (return-ping.ts).
 */
export const EMAIL_NAMES = new Map<string, string>([
  [EMAIL_LINKS.reportReady.campaign, "report-ready email"],
  [EMAIL_LINKS.receipt.campaign, "receipt email"],
  [EMAIL_LINKS.payToStart.campaign, "pay-to-start email"],
  [EMAIL_LINKS.inviteReminder1.campaign, "invite reminder"],
  [EMAIL_LINKS.inviteReminder2.campaign, "invite reminder"],
  [EMAIL_LINKS.surveyPaused.campaign, "survey-paused email"],
  [EMAIL_LINKS.unlockFeedback.campaign, "unlock feedback email"],
  [EMAIL_LINKS.initialGift.campaign, "gift email (E07)"],
  [EMAIL_LINKS.reportShare.campaign, "share email"],
  [EMAIL_LINKS.whatPriceOpens.campaign, "what €1.99 opens email"],
  [EMAIL_LINKS.giftUnopened.campaign, "gift unopened email"],
  [EMAIL_LINKS.surveyPaused2.campaign, "second survey-paused email"],
  [EMAIL_LINKS.backIntoReport.campaign, "back-into-your-report email"],
  // Mark's Choose to Pay emails (16 Dec 2026).
  [EMAIL_LINKS.chooseYourPrice.campaign, "choose-the-price email"],
  [EMAIL_LINKS.priceReminder.campaign, "price reminder"],
  [EMAIL_LINKS.restOfYourReport.campaign, "rest-of-your-report email"],
  [EMAIL_LINKS.chapterTeaser.campaign, "chapter-teaser email"],
  [EMAIL_LINKS.creditReminder.campaign, "€10 credit email"],
  [EMAIL_LINKS.ptsSurveyWaiting.campaign, "survey-waiting email"],
  [EMAIL_LINKS.ptsFifteenMinutes.campaign, "fifteen-minutes email"],
  [EMAIL_LINKS.ptsLastReminder.campaign, "last survey reminder"],
  [EMAIL_LINKS.ptsSurveyPaused.campaign, "survey-paused email"],
  [EMAIL_LINKS.ptsSurveyPaused2.campaign, "second survey-paused email"],
  [EMAIL_LINKS.libidoReportReady.campaign, "Libido Blueprint report-ready email"],
  [EMAIL_LINKS.libidoReportPaid.campaign, "Libido Blueprint receipt email"],
  [EMAIL_LINKS.libidoRetakeReminder.campaign, "Libido Blueprint retake reminder"],
  [EMAIL_LINKS.libidoFullReport.campaign, "Libido Blueprint I2: What the full report opens"],
  [EMAIL_LINKS.libidoChoosePrice.campaign, "Libido Blueprint I3: You choose the price"],
  [EMAIL_LINKS.libidoPriceReminder.campaign, "Libido Blueprint I4: The rest is still waiting"],
  [EMAIL_LINKS.libidoRestOfReport.campaign, "Libido Blueprint U2: The rest of your report"],
  [EMAIL_LINKS.libidoChapterTeaser.campaign, "Libido Blueprint U3: A chapter from a sample report"],
  [EMAIL_LINKS.libidoFounderCall.campaign, "Libido Blueprint U4: A call with Mark and Marcus"],
  [EMAIL_LINKS.libidoStillYours.campaign, "Libido Blueprint U5: Still your price"],
  [EMAIL_LINKS.libidoWhatHeldYouBack.campaign, "Libido Blueprint U6: What held you back?"],
  [EMAIL_LINKS.libidoBackIntoReport.campaign, "Libido Blueprint C2: Back into your report"],
  [EMAIL_LINKS.libidoInviteFriend.campaign, "Libido Blueprint C3: Could this help a friend?"],
  [EMAIL_LINKS.libidoInviteAgain.campaign, "Libido Blueprint C4: Why keep this to yourself?"],
  [EMAIL_LINKS.libidoTrustpilotReview.campaign, "Libido Blueprint C5: Write a review"],
  [EMAIL_LINKS.libidoStateOfDesire.campaign, "Libido Blueprint SD: State of Desire code"],
  // The two that tag their own links with their stage.
  ["72h_no_unlock", "72h email"],
  ["chapter_nudge", "chapter email"],
]);

const emailName = (campaign: string | null) =>
  (campaign !== null && EMAIL_NAMES.get(campaign)) || "email link";

/** "Came back by email: *72h email* 5 Nov, *gift email (E07)* 6 Nov": each email once, first return. */
function emailReturnsLine(journey: SubmissionJourney): string | null {
  const first = new Map<string, string>();
  for (const r of journey.emailReturns ?? []) {
    const name = emailName(r.campaign);
    if (!first.has(name)) first.set(name, r.at);
  }
  if (first.size === 0) return null;
  return `Came back by email: ${[...first].map(([name, at]) => `*${name}* ${berlinDay(at)}`).join(", ")}`;
}

/**
 * Bold the arm's NAME and leave its parenthetical description plain, so
 * "Landing Page V1 (First Design)" renders as "*Landing Page V1* (First
 * Design)" — the emphasis Marcus drew.
 *
 * Safe to split on " (" because these strings are a curated constant table in
 * labels.ts, never user input; that is also why they are not escaped here, which
 * matches how the fields version has always rendered them.
 */
function boldArmName(short: string): string {
  const idx = short.indexOf(" (");
  return idx === -1 ? `*${short}*` : `*${short.slice(0, idx)}*${short.slice(idx)}`;
}

/**
 * "*Google Ads* — performance_max (cross-network)": where they came from, the value of the
 * survey message's "Came from" line and of the reactivation post's "Original acquisition".
 *
 * `|| "Not recorded"` because this is the one place a malformed journey can take the whole
 * message down. `classifyTraffic` assigns a bucket on every branch, so the fallback is
 * unreachable in production — but the previous layout passed the bucket through untouched
 * and rendered a literal "undefined", where escaping it throws instead. A notification
 * builder should never be the thing that throws: the survey route builds this message
 * inside a fire-and-forget task, and the backfill cron turns any throw into a 500 that
 * abandons the rest of the run.
 */
export function cameFromValue(journey: SubmissionJourney): string {
  const traffic = trafficParts(journey);
  return (
    `*${escapeSlack(traffic.head || "Not recorded")}*` +
    `${traffic.detail ? ` — ${traffic.detail}` : ""}`
  );
}

/**
 * The compact incoming-survey layout, as ONE section.
 *
 * Requested by Marcus in #all-loveiq on 2026-09-11 ("a bit more compact like
 * this") and reproduced line for line, including the order — landing arm above
 * country, rail last.
 *
 * One section rather than the previous header + context + section + fields +
 * section + fields stack, because the height came from the container, not the
 * content: Slack puts vertical space between every block, and a `fields` grid
 * additionally puts each label on its own line above its value and reflows into
 * two ragged columns. That is why "Came from" and its value were never on the
 * same line. Newlines inside a single section render tight, which is the whole
 * request.
 *
 * What this deliberately DROPS, both visible in the mock as an absence: the
 * first name and the question count. The submission number carries the title and
 * still identifies the row for anyone who needs to look it up; the question count
 * survives in the notification text. The masked email went with them and was then
 * asked back (#incoming-surveys, 15 Sep) — it rides on the title line, see below.
 */
function compactSurveyLines(journey: SubmissionJourney, reachedFloor?: JourneyStep): string[] {
  const bold = (v: string) => `*${v}*`;

  /**
   * The masked email sits beside the submission number at Marcus's request
   * (#incoming-surveys, 15 Sep): it is the cheapest signal of whether a
   * submission came from someone internal or from a real visitor.
   *
   * A CODE SPAN, which is how Marcus wrote it and how every survey message
   * rendered it before the compact layout dropped it. It also settles the markup
   * problem outright: a mask is three literal asterisks landing beside the bold
   * submission number, and `*` is Slack's bold delimiter — inside backticks they
   * are literal, so nothing has to be escaped and nothing can be re-read as
   * emphasis.
   *
   * Through `codeSpan`, which is how this same field rendered before the compact
   * layout dropped it and how the purchase branch still renders it twenty lines
   * below. It strips backticks — the mask keeps the address's own first character
   * and its whole domain, so the one character that could close the span early is
   * caller-supplied — and also escapes the HTML trio, which a hand-rolled span
   * does not. Dropped entirely when there is no email rather than padded, so the
   * title never ends in a dangling space.
   */
  const title = `${journey.internal ? INTERNAL_TAG : ""}Survey submission ${bold(`#${journey.submissionId}`)}`;
  const lines: string[] = [
    journey.emailMasked ? `${title} ${codeSpan(journey.emailMasked)}` : title,
    // Second, as the line the channel is read for (sync 4 Nov: "paid or free, and where
    // it came from").
    funnelLine(journey),
  ];

  /**
   * Both times on one line, and both sides ALWAYS render.
   *
   * An em dash for whichever is unknown rather than dropping the clause: these
   * messages are read as a vertical column in a channel, and a line that changes
   * shape per message is harder to scan than one with a visible gap. At post
   * time the report has not been opened yet, so "Report time: —" is the normal
   * first state — it fills itself in when the message is edited on a later
   * milestone.
   */
  lines.push(
    `Survey time: ${bold(formatDuration(journey.timings.durationMs) ?? "—")}` +
      `  |  Report time: ${bold(formatReportDwell(journey.timings.reportDwellMs))}`
  );

  // The value and its "Not recorded" guard live in cameFromValue, shared with the
  // reactivation post's "Original acquisition".
  lines.push(`Came from: ${cameFromValue(journey)}`);
  // The first page this browser opened (a glossary term, say): a path, so a code span,
  // where its `*` and `_` stay literal. Omitted when the survey did not carry it.
  if (journey.traffic.landingPath) {
    lines.push(`First page: ${codeSpan(journey.traffic.landingPath)}`);
  }

  if (journey.device) lines.push(`Device: ${bold(escapeSlack(journey.device))}`);

  // The experiments they were in, as #payments and the reactivation post list them.
  lines.push(...experimentLines(journey));

  // Omitted when unknown rather than falling back to the pricing band — a band
  // is not an answer to "where are they from".
  if (journey.country) {
    lines.push(`${countryLabel(journey)}: ${bold(escapeSlack(journey.country))}`);
  }

  const returned = emailReturnsLine(journey);
  if (returned) lines.push(returned);

  /**
   * The rail goes last, and `clampBlock` truncates a section from the END at
   * `SECTION_BUDGET`. So in a one-section layout an oversized line ABOVE the rail
   * does not shorten itself — it pushes the single most important line in the
   * message off the end, silently. The old `fields` layout could not do this:
   * each field was clamped independently and the rail was its own block.
   *
   * Every value above is bounded today (utm at 100 by `classifyTraffic`, country
   * at 100 by `buildSubmissionJourney`, device a closed set, the arm a constant
   * table). This makes that structural rather than a property four separate call
   * sites have to keep true: the facts give, the rail never does.
   */
  const rail = journeyRail(journey, reachedFloor);
  const factsBudget = SECTION_BUDGET - rail.length - 2;
  const facts = lines.join("\n");
  return [facts.length > factsBudget ? `${facts.slice(0, factsBudget - 1)}\u2026` : facts, rail];
}

/**
 * PostHog session-replay deep link.
 *
 * Region and project id are hardcoded, matching how every other vendor identifier
 * in this repo is handled (the GA4 measurement id in app/layout.tsx, the Clarity
 * project id in public/clarity-init.js, the Google Ads tag id): all of them are
 * public, non-secret identifiers that only change if the account moves.
 *
 * NOT derived from `NEXT_PUBLIC_POSTHOG_HOST`. That variable holds the INGESTION
 * host (`eu.i.posthog.com`), which is a different hostname from the app the replay
 * is viewed in (`eu.posthog.com`), and it carries no project id at all — so
 * deriving it would mean a string transform that produces a plausible-looking URL
 * leading nowhere.
 *
 * The id goes in the PATH — `/replay/<id>`. PostHog also accepts it as a query
 * parameter on `/replay/home`, but that form lands on the recordings LIST with a
 * filter applied rather than opening the recording, which reads to whoever clicked
 * it as a broken link.
 */
const POSTHOG_REPLAY_BASE = "https://eu.posthog.com/project/244778/replay";

function recordingLink(sessionId: string): string {
  // recordingButton has checked the id against PostHog's shape; re-encode anyway so this
  // function is safe on its own terms.
  return `${POSTHOG_REPLAY_BASE}/${encodeURIComponent(sessionId)}`;
}

/**
 * The "▶ Watch session recording" button, or null when there is no id or the id is not
 * PostHog's shape: it goes into the link's path. Also under the #report-reactivations post,
 * for the visit a reader came back in.
 */
export function recordingButton(sessionId: string | null | undefined): SlackBlock | null {
  return isPosthogSessionId(sessionId)
    ? linkButton("▶ Watch session recording", recordingLink(sessionId))
    : null;
}

export interface JourneyMessage {
  text: string;
  blocks: SlackBlock[];
  /** True when fitBlocks had to shed detail — worth logging. */
  trimmed: boolean;
  size: number;
}

/**
 * `kind` decides the framing: a completion or a purchase. Both render the same
 * journey and arm blocks underneath, so the two messages stay consistent.
 */
export function buildJourneyMessage(
  journey: SubmissionJourney,
  options:
    | {
        kind: "survey_completed";
        questionCount: number;
        reachedFloor?: JourneyStep;
        /** The reader ticked the State of Desire sheet's box (Mark, 13 Nov: send the study). */
        stateOfDesireTicked?: boolean;
      }
    | {
        kind: "purchase";
        planLabel: string;
        archetype: string | null;
        amountText: string | null;
        reachedFloor?: JourneyStep;
      }
): JourneyMessage {
  const name = journey.firstName ? escapeSlack(journey.firstName) : "anonymous";
  const email = journey.emailMasked ? codeSpan(journey.emailMasked) : "no email";
  const surveyTime = formatDuration(journey.timings.durationMs);

  const blocks: SlackBlock[] = [];
  let text: string;

  if (options.kind === "purchase") {
    const amount =
      options.amountText ?? money(journey.money?.amount ?? null, journey.money?.currency ?? "EUR");
    // The fallback text is what lands in the dead-letter table when delivery fails
    // (blocks are NOT dead-lettered), and its first 100 chars are the 60s dedup
    // key — so the submission id and amount go early to keep it both standalone
    // and unique between two same-plan buyers in the same minute. The internal tag
    // is 23 characters and leaves both inside it.
    const tag = journey.internal ? INTERNAL_TAG : "";
    text = `${tag}:credit_card: Purchase #${journey.submissionId} — ${amount ?? "amount unknown"} — ${escapeSlack(options.planLabel)} — ${name} (${email})`;
    blocks.push(header(`${tag}💳 ${amount ?? "Purchase"} — ${options.planLabel}`));
    const archetypeSuffix = options.archetype ? ` · ${escapeSlack(options.archetype)}` : "";
    // Verbatim: the reader's name can't become an @here mention or a link (slack-blocks.ts).
    blocks.push(
      context(`*${name}* (${email}) · submission #${journey.submissionId}${archetypeSuffix}`, {
        verbatim: true,
      })
    );
    /**
     * The purchase message keeps the fields layout, deliberately.
     *
     * Only the incoming-survey hook was asked to be compacted, and the two are
     * not the same job: a purchase is rare, read once, and carries money rows
     * the survey ping has no equivalent for. Compacting it as a side effect
     * would be an unrequested change to the one notification where height
     * costs nothing.
     *
     * Its rail stops at "Paywall paid €X": it is posted the moment the money lands.
     */
    blocks.push(section(journeyRail(journey, options.reachedFloor, { stopAtPaid: true })));

    // Where they came from and on what.
    const whereRows: Array<{ label: string; value: string }> = [
      { label: "Came from", value: trafficLine(journey) },
    ];
    if (journey.device) whereRows.push({ label: "Device", value: escapeSlack(journey.device) });
    // The country only — never the pricing band. The band is an internal key
    // ("tier_1"), and showing it was the whole reason this row read as broken to
    // the team. If the country is unknown the row is omitted rather than falling
    // back to the band, because a band is not an answer to "where are they from".
    if (journey.country) {
      whereRows.push({
        label: countryLabel(journey),
        value: escapeSlack(journey.country),
      });
    }
    const toPurchase = formatDuration(journey.timings.msToPurchase);
    if (toPurchase) whereRows.push({ label: "Bought after finishing", value: toPurchase });
    const hesitation = formatDuration(journey.timings.msCheckoutHesitation);
    if (hesitation) whereRows.push({ label: "Time on checkout page", value: hesitation });

    blocks.push(fields(whereRows));
    /**
     * Header AND fields, or neither.
     *
     * With no axis being randomised (`armFields` returns an empty field list as
     * of 2026-09-19) this pushed a heading over a `section` with `fields: []`,
     * which Slack rejects outright — the whole message fails, not just the
     * block. A heading with nothing under it would be wrong even if it posted.
     */
    const armBlock = armFields(journey);
    if ((armBlock as { fields?: unknown[] }).fields?.length) {
      blocks.push(section("*Experiments they were in*"));
      blocks.push(armBlock);
    }
  } else {
    /**
     * The notification text, which is NOT the message.
     *
     * It is what a phone shows on the lock screen, what lands in the dead-letter
     * table when delivery fails (blocks are not dead-lettered), and its first 100
     * characters are the 60-second dedup key. So the submission id goes first —
     * it is the only field guaranteed unique between two people finishing within
     * the same minute.
     *
     * The question count lives on here rather than being lost with the header:
     * it is genuinely useful (57 vs 58 after the survey work order) and costs
     * nothing in a line nobody reads in-channel.
     */
    text = `:memo: Survey submission #${journey.submissionId} — ${describeQuestionCount(options.questionCount, journey.survey2, journey.details)}${surveyTime ? ` in ${surveyTime}` : ""}`;
    const lines = compactSurveyLines(journey, options.reachedFloor);
    // Mark, 13 Nov: "just record the tick for now"; he sends the study by hand, so the
    // message that announces the submission says who asked for it. Off the row's consent
    // stamp too, as every later edit of the message (report opened, paid) carries no options:
    // the first post alone used to lose it within minutes.
    if (options.stateOfDesireTicked || journey.stateOfDesireTicked) {
      lines.push("State of Desire: *ticked* (send the study)");
    }
    blocks.push(section(lines.join("\n")));
  }

  /**
   * The session recording, and nothing else.
   *
   * NO ADMIN LINK ON EITHER MESSAGE (removed 2026-08-27, on request). On the survey
   * message it promised a "full journey" that does not exist yet — report-open,
   * paywall, checkout and payment all read from rows written later, which is why the
   * progress rail above shows one green dot and four red — and everything that IS
   * known by then is already in the message, so it was a click to a restatement. On
   * the purchase message the timeline is real, but the same judgement was applied:
   * whoever wants /admin can search a submission id, and a button nobody presses is
   * a button that makes the two that matter harder to find.
   *
   * The recording button is absent rather than disabled when there is no session id,
   * which is the honest rendering: no id means no recording exists to open. That is
   * the normal state for every submission before 2026-08-27 and for anyone whose
   * replay was blocked or sampled out — so a message legitimately carries no buttons
   * at all, and the block is only pushed when there is something to put in it.
   * Slack rejects an actions block with zero elements.
   */
  const replay = recordingButton(journey.recordingSessionId);
  if (replay) blocks.push(replay);

  const fitted = fitBlocks(blocks, text);
  return { text, blocks: fitted.blocks, trimmed: fitted.trimmed, size: fitted.size };
}
