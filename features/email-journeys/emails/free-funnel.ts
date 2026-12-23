/**
 * The EUR 1.99 funnel's emails before a purchase ("1.99€ Unlock Initial Report" page of the
 * canvas): I1 report ready, I2 what €1.99 opens, I3 the gift, I4 gift still unopened. While
 * Choose your price is on (`choosePrice`), I1, I2 and I3 name no EUR 1.99: the reader picks
 * the price on the gate (9 Dec 2026).
 */

import { ZERO_SHEET_PARAM } from "@features/report/logic/choosePrice";
import { greetingName } from "@features/unlock-feedback/logic/audience";
import { chapterMap } from "./chapters";
import { ARCHETYPES, CREDIT, GUARANTEE_DAYS, PRICE, eur } from "./facts";
import {
  EMAIL_IMAGES,
  INSIDE_TILES,
  archetypeCard,
  button,
  e,
  gradientEndHeading,
  heading,
  hiLine,
  joinText,
  paragraphs,
  priceChoices,
  shell,
  signOff,
  steps,
  textFooter,
  textSteps,
  tiles,
  whyUnlock,
  type KitEmail,
  type Step,
} from "./kit";
import { getEmailImageBaseUrl } from "@shared/emails/site-url";

export interface ReaderEmailParams {
  firstName?: string | null;
  reportUrl: string;
  siteUrl: string;
  unsubscribeUrl?: string;
  /**
   * Choose your price is on (`report_gate_choose_price`, read as the gate reads it): the
   * reader picks the price, so no EUR 1.99 is named. Off or absent, the email is as it was.
   */
  choosePrice?: boolean;
}

export const FINISHED_REASON = "You get this email because you finished the LoveIQ test.";
export const MATCHED = `We read the pattern in your answers and matched it to one of ${ARCHETYPES} archetypes. It describes how desire, connection and attraction tend to work for you.`;

export function lockSrc(siteUrl: string): string {
  return `${getEmailImageBaseUrl(siteUrl)}${EMAIL_IMAGES.iconLock}`;
}

// ── I1 · Your report is ready ────────────────────────────────────────────────────────────

/**
 * The €1.99 step and the full report after it, as I1 names them; R1 takes both (Mark, 9 Nov).
 * While Choose your price is on, the step names no price.
 */
export const openCoreStep = (choosePrice = false) => ({
  title: "Open your Core Archetype",
  detail: `${choosePrice ? "A price you choose" : PRICE}, with a preview of every chapter`,
});
export const UNLOCK_FULL_STEP: Step = {
  state: "todo",
  title: "Unlock the full report",
  detail: `Every chapter in full, ${CREDIT} off with your Core Archetype`,
  chip: `${CREDIT} off`,
};

const i1Steps = (next: Omit<Step, "state">): Step[] => [
  { state: "done", title: "Take the survey", detail: "Done, every question answered" },
  { state: "done", title: "Get your result", detail: `Matched to 1 of ${ARCHETYPES} archetypes` },
  { state: "next", ...next },
  UNLOCK_FULL_STEP,
];

/**
 * I1, for a reader the gate will stop. While Choose your price is on, €0 first; off, it names
 * the EUR 1.99 the gate sells, up front.
 */
export function reportReadyEmail(params: ReaderEmailParams): KitEmail {
  return params.choosePrice ? zeroFirstReportReadyEmail(params) : priceReportReadyEmail(params);
}

/** The free pick on Choose your price: an own amount of 0, after "Are you sure?" (choosePrice.ts). */
const ZERO = eur(0);

/** The report link that opens the price page with “Are you sure?” up (`free=1`, choosePrice.ts). */
function withZeroSheet(reportUrl: string): string {
  const url = new URL(reportUrl);
  url.searchParams.set(ZERO_SHEET_PARAM, "1");
  return url.toString();
}

/**
 * I1 while Choose your price is on: €0 first (Mark's board "I1 · Your report is ready · €0
 * first", 18 Dec 2026). Since #967 the gate takes €0 with the same credit as any price, so €0
 * leads the subject line, the heading and the button, with paying what feels fair beside it.
 */
function zeroFirstReportReadyEmail({
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
}: ReaderEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = name ? `${name}, open your Core Archetype for ${ZERO}` : "Your archetype is in";
  const previewText = "Free if you want. Pay what feels fair only if it helped.";
  const h1 = ["Your result is ready. ", "Open it for free."] as const;
  const fair = "If your result helps you, pay what feels fair. If money is tight, keep it free.";
  const fairNote = `${GUARANTEE_DAYS}-day money-back guarantee on paid unlocks`;
  // Fatih, 18 Dec 2026: the button lands on "Are you sure?", as the exit page's €0 card does.
  const openUrl = withZeroSheet(reportUrl);
  const list = i1Steps({
    title: "Open your Core Archetype",
    detail: `For ${ZERO}, or a price you choose`,
  });
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      gradientEndHeading(...h1),
      paragraphs([
        `${e(hiLine(name))}<br>You answered every question, which took honesty.<br>It shows in your result.`,
        e(MATCHED),
        `Your Core Archetype opens at <strong style="color:#161021;">a price you choose</strong>, even ${ZERO}.<br>${fair} Either way, you’ll receive <strong style="color:#161021;">${CREDIT} off the full report</strong>.`,
      ]),
      archetypeCard(
        siteUrl,
        priceChoices({
          price: ZERO,
          label: "Open it free",
          other: "Or pay what feels fair",
          otherLine: "Only if it helped you",
        })
      ),
      button({
        href: openUrl,
        label: `Open it for ${ZERO}`,
        notes: [`Or pay what feels fair &middot; ${fairNote}`],
      }),
      steps(list),
      tiles(siteUrl, "What you’ll find inside", INSIDE_TILES),
      signOff(),
    ],
  });
  const text = joinText([
    h1.join(""),
    hiLine(name),
    "You answered every question, which took honesty. It shows in your result.",
    MATCHED,
    `Your Core Archetype opens at a price you choose, even ${ZERO}. ${fair} Either way, you'll receive ${CREDIT} off the full report.`,
    [`Open it for ${ZERO} (or pay what feels fair, ${fairNote}):`, openUrl],
    textSteps(list),
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

/** I1 while the gate sells the EUR 1.99 page: the price up front. */
function priceReportReadyEmail({
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
}: ReaderEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = name ? `${name}, your Core Archetype is ready` : "Your archetype is in";
  const previewText = `It opens for ${PRICE}, with ${CREDIT} off the full report.`;
  const notes = [`${PRICE}, paid once &middot; ${GUARANTEE_DAYS}-day money-back guarantee`];
  const list = i1Steps(openCoreStep());
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      heading("Your answers point to one archetype"),
      paragraphs([
        `${e(hiLine(name))}<br>You answered every question, which took honesty. It shows in your result.`,
        e(MATCHED),
        `Your Core Archetype opens for <strong style="color:#161021;">${PRICE}</strong>, paid once. Once unlocked, you’ll receive <strong style="color:#161021;">${CREDIT} off the full report</strong>.`,
      ]),
      archetypeCard(siteUrl),
      button({ href: reportUrl, label: "Open my Core Archetype", notes }),
      steps(list),
      tiles(siteUrl, "What you’ll find inside", INSIDE_TILES),
      signOff(),
    ],
  });
  const text = joinText([
    "Your answers point to one archetype",
    hiLine(name),
    `You answered every question, which took honesty. We matched your answers to one of ${ARCHETYPES} archetypes: the one that describes how desire, connection and attraction tend to work for you.`,
    `Your Core Archetype opens for ${PRICE}, paid once. It comes with ${CREDIT} off the full report.`,
    [`Open my Core Archetype (${PRICE}, ${GUARANTEE_DAYS}-day money-back guarantee):`, reportUrl],
    textSteps(list),
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

// ── I2 · What €1.99 opens ────────────────────────────────────────────────────────────────

/**
 * I2, 3 h after I1 to a reader who still hasn't paid the EUR 1.99 step, or, while Choose your
 * price is on, the step at a price they choose.
 */
export function whatPriceOpensEmail({
  choosePrice = false,
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
}: ReaderEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = choosePrice
    ? "Here’s what your Core Archetype opens for you"
    : `Here’s what ${PRICE} opens for you`;
  const previewText = "Your Core Archetype, three chapters in full and four more partly open.";
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      heading(subject),
      paragraphs([
        choosePrice
          ? `${e(hiLine(name))}<br>Your Initial Report is ready and your Core Archetype was determined. You can open both at a price you choose.`
          : `${e(hiLine(name))}<br>Your Initial Report is ready and your Core Archetype was determined. You can unlock both for just <strong style="color:#161021;">${PRICE}</strong>.`,
        "You’ll unlock your Core Archetype and your Summary, three chapters in full, and a first look at four featured chapters.",
        `It also gives you <strong style="color:#161021;">${CREDIT} off the full report</strong>.`,
      ]),
      archetypeCard(siteUrl),
      button({
        href: reportUrl,
        label: choosePrice ? "Open my Core Archetype" : `Open my Core Archetype for ${PRICE}`,
        notes: [`Paid once, no subscription &middot; ${GUARANTEE_DAYS}-day money-back guarantee`],
      }),
      chapterMap(lockSrc(siteUrl), {
        freeTag: choosePrice ? "Included" : PRICE,
        freeLine: choosePrice
          ? "With your Core Archetype, read these chapters in full."
          : `With ${PRICE}, read these chapters in full.`,
        featuredLine: "The featured chapters open partly.",
        lockedLine: `Every other chapter shows what it covers. Unlock them later with ${CREDIT} off.`,
      }),
      signOff(),
    ],
  });
  const text = joinText([
    subject,
    hiLine(name),
    choosePrice
      ? "Your Initial Report is ready and your Core Archetype was determined. You can open both at a price you choose."
      : `Your Initial Report is ready and your Core Archetype was determined. You can unlock both for just ${PRICE}.`,
    `You’ll unlock your Core Archetype and your Summary, three chapters in full, and a first look at four featured chapters. It also gives you ${CREDIT} off the full report.`,
    [
      choosePrice
        ? `Open my Core Archetype (a price you choose, paid once, ${GUARANTEE_DAYS}-day money-back guarantee):`
        : `Open my Core Archetype for ${PRICE} (paid once, ${GUARANTEE_DAYS}-day money-back guarantee):`,
      reportUrl,
    ],
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

// ── I3 · Core Archetype gifted, I4 · gift still unopened ─────────────────────────────────

const GIFT_STEPS: Step[] = [
  { state: "done", title: "Take the survey", detail: "Done, every question answered" },
  { state: "done", title: "Get your Core Archetype", detail: "Unlocked for you, free" },
  {
    state: "next",
    title: "Read your initial report",
    detail: "Your Core Archetype, plus a preview of every chapter",
  },
  {
    state: "todo",
    title: "Unlock the full report",
    detail: `Every chapter in full, with your ${CREDIT} credit`,
    chip: `${CREDIT} credit`,
  },
];

export interface GiftEmailParams extends ReaderEmailParams {
  /** The survey was about a day ago, so the email can say "Yesterday". */
  answeredYesterday?: boolean;
  /** The minutes the reader spent on the questions, when known (surveyMinutesFromDuration). */
  surveyMinutes?: number | null;
}

/** The FREE-tagged map's legend: I3, the day-1 gift, whose chapters really are free. */
export const FREE_MAP_LEGEND = {
  freeTag: "FREE",
  freeLine: "Read through your <strong>free chapters</strong>.",
  featuredLine: "Explore our <strong>featured</strong> chapters.",
  lockedLine: `See the <strong>insights waiting for you</strong> in each chapter preview. Use <strong>your ${CREDIT} credit</strong> to unlock them anytime.`,
};

/**
 * U1's legend: a EUR 1.99 buyer paid for those chapters, so they are IN FULL, never "free",
 * as the report itself has said since 27.10 (free wording, 14 Nov).
 */
export const PAID_MAP_LEGEND = {
  ...FREE_MAP_LEGEND,
  freeTag: "IN FULL",
  freeLine: "Read your opening chapters <strong>in full</strong>.",
};

/** I3, the day-1 gift: the initial report unlocked for free, sent with the unlock. */
export function giftEmail({
  answeredYesterday = false,
  choosePrice = false,
  firstName,
  reportUrl,
  siteUrl,
  surveyMinutes = null,
  unsubscribeUrl,
}: GiftEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = name
    ? `${name}, we unlocked your Core Archetype for you, for free`
    : "We unlocked your Core Archetype for you, for free";
  const previewText = `No payment needed. Your result is waiting, with ${CREDIT} off the full report.`;
  const invested =
    surveyMinutes !== null ? `invested ${surveyMinutes} minutes and answered` : "answered";
  const opening = answeredYesterday
    ? `Yesterday you ${invested} some very personal questions. Your result has been waiting ever since, and we’d rather you read it than leave it there.`
    : `You ${invested} some very personal questions. Your result has been waiting ever since, and we’d rather you read it than leave it there.`;
  // While Choose your price is on, no "worth €1.99": the gate sells no fixed price then.
  const worth = choosePrice ? "" : ` (worth ${PRICE})`;
  const unlocked = `unlocked your Initial Report for you, for free${worth}, including your Core Archetype. No payment, no catch.`;
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      heading("We unlocked your Core Archetype for you"),
      paragraphs([
        `${e(hiLine(name))}<br>${e(opening)}`,
        `So we’ve ${e(unlocked)}`,
        e(MATCHED),
        `To learn even more about your Sexual Personality, use the <strong style="color:#161021;">${CREDIT} credit</strong> to unlock the full report.`,
      ]),
      archetypeCard(siteUrl),
      button({ href: reportUrl, label: "Read my Core Archetype" }),
      steps(GIFT_STEPS),
      chapterMap(lockSrc(siteUrl), FREE_MAP_LEGEND),
      whyUnlock(),
      signOff(),
    ],
  });
  const text = joinText([
    "We unlocked your Core Archetype for you",
    hiLine(name),
    opening,
    `So we've ${unlocked}`,
    `To learn even more about your Sexual Personality, use the ${CREDIT} credit to unlock the full report.`,
    ["Read my Core Archetype:", reportUrl],
    textSteps(GIFT_STEPS),
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

export interface GiftUnopenedParams extends ReaderEmailParams {
  /** The gift went the calendar day before: only then does it say "Yesterday". */
  openedYesterday?: boolean;
}

/** I4, a day after I3 (at most two), to a gifted reader who hasn't opened their report since. */
export function giftUnopenedEmail({
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
  openedYesterday = false,
}: GiftUnopenedParams): KitEmail {
  const name = greetingName(firstName);
  const subject = "Your Core Archetype is still unopened";
  const previewText = `We unlocked it for you${openedYesterday ? " yesterday" : ""}. It’s one tap away.`;
  const we = openedYesterday ? "Yesterday we" : "We";
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      heading("Your Core Archetype is still waiting."),
      paragraphs([
        `${e(hiLine(name))}<br>${we} opened your Initial Report for you, for free. It looks like you haven’t read it yet.`,
      ]),
      archetypeCard(siteUrl),
      button({ href: reportUrl, label: "Read my Core Archetype" }),
      steps(GIFT_STEPS),
      signOff(),
    ],
  });
  const text = joinText([
    "Your Core Archetype is still waiting.",
    hiLine(name),
    `${we} opened your Initial Report for you, for free. It looks like you haven't read it yet.`,
    ["Read my Core Archetype:", reportUrl],
    textSteps(GIFT_STEPS),
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}
