/**
 * Mark's Choose to Pay journey (canvas FyCZBkAZcRG3QrPonPkDy3, 7 Dec 2026), for a reader the price
 * page stopped: I3 "You choose the price" a day after the survey, I4 "Price reminder" a day after
 * I3. They take the day-1 gift's place (E07 and its reminder) while their switches are on, and
 * name no price: the reader picks it, EUR 0 included.
 *
 * Built on the gift's layout (giftEmail, giftUnopenedEmail), as the boards are. The plain text is
 * Mark's plain-text version, its steps in every email's format (textSteps) and its chapter list
 * from the report's own map, not the board's older one ("A Snapshot").
 */
import { greetingName } from "@features/unlock-feedback/logic/audience";
import {
  CHAPTER_COUNT,
  PART_COUNT,
  chapterMap,
  initialReportMap,
  type MapLegend,
} from "./chapters";
import { CREDIT, GUARANTEE_DAYS } from "./facts";
import {
  FINISHED_REASON,
  FREE_MAP_LEGEND,
  MATCHED,
  lockSrc,
  type GiftEmailParams,
  type ReaderEmailParams,
} from "./free-funnel";
import {
  C,
  archetypeCard,
  button,
  e,
  heading,
  hiLine,
  joinText,
  paragraphs,
  shell,
  signOff,
  steps,
  textFooter,
  textSteps,
  whyUnlock,
  type KitEmail,
  type Step,
} from "./kit";

/** I3's and I4's steps, as both boards draw them: the Core Archetype next, at the reader's price. */
const PRICE_STEPS: Step[] = [
  { state: "done", title: "Take the survey", detail: "Done, every question answered" },
  { state: "next", title: "Unlock your Core Archetype", detail: "At a price you choose, even €0" },
  {
    state: "todo",
    title: "Read your Light Report",
    detail: "Your Core Archetype, plus a preview of every chapter",
  },
  {
    state: "todo",
    title: "Unlock the full report",
    detail: `Every chapter in full, with your ${CREDIT} credit`,
    chip: `${CREDIT} credit`,
  },
];

/** I3's map: the rows the reader's price opens, tagged UNLOCK (the gift's legend otherwise). */
const PRICE_MAP_LEGEND: MapLegend = {
  ...FREE_MAP_LEGEND,
  freeTag: "UNLOCK",
  freeLine: "At the price you choose, read <strong>these chapters in full</strong>.",
};

/** The map in plain text, as Mark's I3 lists it, from the report's own map. */
function textMap(): string[] {
  const rows = initialReportMap().flatMap((p) => p.rows);
  const labels = (access: "free" | "open" | "locked") =>
    rows.filter((r) => r.access === access).map((r) => r.label);
  const locked = labels("locked");
  return [
    `YOUR REPORT: ${PART_COUNT} PARTS, ${CHAPTER_COUNT} CHAPTERS`,
    `- Open at your price: ${labels("free").join(", ")}`,
    `- Partly open: ${labels("open").join(", ")}`,
    `- With the full report: the other chapters, from ${locked[0]} to ${locked.at(-1)}`,
  ];
}

const strong = (text: string) => `<strong style="color:${C.ink};">${e(text)}</strong>`;

/** I3, a day after the survey: the reader decides what their Core Archetype is worth. */
export function choosePriceEmail({
  answeredYesterday = false,
  firstName,
  reportUrl,
  siteUrl,
  surveyMinutes = null,
  unsubscribeUrl,
}: GiftEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = name
    ? `${name}, you decide what your Core Archetype is worth`
    : "You decide what your Core Archetype is worth";
  const previewText =
    "Pay what feels fair. If money is tight right now, you can unlock it for free.";
  // E07's opening, word for word: "Yesterday" only when the survey was about a day ago, the
  // minutes only when the survey's own tracking knows them. The board sets both runs in bold.
  const lead = answeredYesterday ? "Yesterday " : "";
  const you = answeredYesterday ? "you" : "You";
  const invested = surveyMinutes !== null ? `${you} invested ${surveyMinutes} minutes` : null;
  const asked = "some very personal questions.";
  const waiting = "Your result has been waiting ever since";
  const rest = ", and we’d rather you read it than leave it there.";
  const openingText = `${lead}${invested ? `${invested} and answered` : `${you} answered`} ${asked} ${waiting}${rest}`;
  const openingHtml = `${e(lead)}${invested ? `${strong(invested)} and answered` : `${e(you)} answered`} ${e(asked)} ${strong(waiting)}${e(rest)}`;
  const decide = "you decide what your Light Report is worth to you";
  const free = "you can also unlock it for free.";
  const tight = ", including your Core Archetype. Money can be tight these days, so ";
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      heading("You decide what it’s worth"),
      paragraphs([
        `${e(hiLine(name))}<br>${openingHtml}`,
        `So ${strong(decide)}${e(tight)}${strong(free)}`,
      ]),
      paragraphs(
        [
          e(MATCHED),
          `To learn even more about your Sexual Personality, use the ${strong(`${CREDIT} credit`)} to unlock the full report.`,
        ],
        16
      ),
      archetypeCard(siteUrl),
      button({ href: reportUrl, label: "Choose my price" }),
      steps(PRICE_STEPS),
      chapterMap(lockSrc(siteUrl), PRICE_MAP_LEGEND),
      whyUnlock(GUARANTEE_DAYS),
      signOff(),
    ],
  });
  const text = joinText([
    "You decide what it’s worth",
    hiLine(name),
    openingText,
    `So ${decide}${tight}${free}`,
    ["Choose my price:", reportUrl],
    textSteps(PRICE_STEPS),
    textMap(),
    `Your ${CREDIT} credit is applied at checkout whenever you want the rest. ${GUARANTEE_DAYS}-day money-back guarantee.`,
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

export interface PriceReminderParams extends ReaderEmailParams {
  /** You choose the price went the calendar day before: only then does it say "Yesterday". */
  wroteYesterday?: boolean;
}

/** I4, a day after I3 (at most two), to a reader who still hasn't chosen a price. */
export function priceReminderEmail({
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
  wroteYesterday = false,
}: PriceReminderParams): KitEmail {
  const name = greetingName(firstName);
  const subject = "Your Core Archetype is still unopened";
  const previewText = "You decide what it’s worth, even €0. It’s one tap away.";
  const wrote = `${wroteYesterday ? "Yesterday we" : "We"} wrote that you decide what your Core Archetype is worth to you.`;
  const still =
    "It’s still waiting: pay what feels fair, or unlock it for free if money is tight right now.";
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: FINISHED_REASON,
    unsubscribeUrl,
    rows: [
      heading("Your Core Archetype is still waiting."),
      paragraphs([`${e(hiLine(name))}<br>${e(wrote)}<br>${e(still)}`]),
      archetypeCard(siteUrl),
      button({ href: reportUrl, label: "Choose my price" }),
      steps(PRICE_STEPS),
      signOff(),
    ],
  });
  const text = joinText([
    "Your Core Archetype is still waiting.",
    hiLine(name),
    `${wrote} ${still}`,
    ["Choose my price:", reportUrl],
    textSteps(PRICE_STEPS),
    textFooter(FINISHED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}
