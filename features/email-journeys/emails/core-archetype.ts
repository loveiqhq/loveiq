/**
 * Mark's Choose to Pay journey (canvas FyCZBkAZcRG3QrPonPkDy3, 7 Dec 2026), for a reader who holds
 * the Core Archetype at the price they chose, EUR 0 included, and not the full report: U2 "The
 * rest of your report" 3 h after it opened, U3 "A chapter from your full report" a day after, U5
 * "Your EUR 10 credit" five days after.
 *
 * Prices come from the code that charges them: the full report's list price (A3, every gate
 * reader's since 8 Dec) less the credit (applyInitialCredit). The plain text is Mark's
 * plain-text version.
 *
 * SERVER ONLY: U3 quotes the reader's chapter from data/report3-accelerators.ts, premium copy
 * that must never reach a browser bundle (__tests__/security/premium-content-bundle.test.ts).
 */
import { buildAccelerators, type Report3TriggerRow } from "@/data/report3-accelerators";
import type { Report3Run } from "@/data/report3-archetype-page";
import { buildChapterReadingTimes } from "@features/report/server/chapterReadingTimes";
import { greetingName } from "@features/unlock-feedback/logic/audience";
import { CHAPTER_COUNT, PART_QUESTIONS, initialReportMap, questionsMap } from "./chapters";
import { CREDIT, FULL_PRICE, FULL_WITH_CREDIT, GUARANTEE_DAYS } from "./facts";
import { lockSrc, type ReaderEmailParams } from "./free-funnel";
import {
  C,
  SANS,
  SERIF,
  accentHeading,
  button,
  e,
  gradientTextStyle,
  heading,
  hiLine,
  joinText,
  paragraphs,
  pricePanel,
  row,
  shell,
  signOff,
  textFooter,
  whyUnlock,
  type KitEmail,
} from "./kit";
import { chapterLink } from "./purchase";

/** U2, U3 and U5 go to readers who have opened their Light Report, at any price. */
const OPENED_REASON = "You get this email because you opened your LoveIQ Light Report.";

const WITH_CREDIT = `${FULL_WITH_CREDIT} with your ${CREDIT} credit`;

/** "Your full report", the list price struck through and the price with the credit (U2, U5). */
function fullReportPanel(): string {
  return pricePanel({
    kicker: "Your full report",
    line: `${CHAPTER_COUNT} chapters, every part in full`,
    was: FULL_PRICE,
    now: FULL_WITH_CREDIT,
    chip: `${CREDIT} credit applied`,
  });
}

// ── U2 · The rest of your report ─────────────────────────────────────────────────────────────

/**
 * The questions C1's map answers, as Mark's U2 plain text words them: its first, "Who are you?",
 * stands for Part 1's "Start with who you are."
 */
const QUESTIONS_TEXT = [
  "THE QUESTIONS YOUR REPORT ANSWERS",
  "- Who are you? Start with your Core Archetype.",
  ...Object.entries(PART_QUESTIONS)
    .filter(([part]) => part !== "Part 1")
    .map(([, q]) => `- ${q.title}`),
];

/** U2, 3 h after the Core Archetype opened: what the full report goes on to answer. */
export function restOfReportEmail({
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
}: ReaderEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = "Your Core Archetype is only the start";
  const previewText = `${CHAPTER_COUNT} chapters on how your desire works. ${WITH_CREDIT}.`;
  const body =
    "Your Core Archetype shows which archetype leads for you. The full report shows how it plays out: what turns you on, where partners misread you, and which fantasies you’d actually want to try.";
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: OPENED_REASON,
    unsubscribeUrl,
    rows: [
      accentHeading("Your Core Archetype is ", "only the start"),
      paragraphs([`${e(hiLine(name))}<br>${e(body)}`]),
      questionsMap(),
      fullReportPanel(),
      button({
        href: reportUrl,
        label: "Unlock my full report",
        notes: [`${GUARANTEE_DAYS}-day money-back guarantee &middot; No subscription`],
      }),
      signOff(),
    ],
  });
  const text = joinText([
    subject,
    hiLine(name),
    body,
    QUESTIONS_TEXT,
    `Your full report: ${CHAPTER_COUNT} chapters, ${WITH_CREDIT} (instead of ${FULL_PRICE}).`,
    [`Unlock my full report (${GUARANTEE_DAYS}-day money-back guarantee):`, reportUrl],
    textFooter(OPENED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

// ── U3 · A chapter from your full report ─────────────────────────────────────────────────────

/** The featured chapter U3 opens: Accelerators & Brakes, Part 4. */
export const TEASER_CHAPTER_ID = "typical_arousal_accelerators_turn_ons_of_the_core_archetype";

/**
 * Mark's plain text stops the intro's second paragraph at its 29th word ("…a reason to slow
 * down…"), so it reads as a teaser in every mail app: his fallback board's note, since Outlook
 * drops the fade the main board draws over it.
 */
const INTRO_WORDS = 29;
/** The fading row keeps the start of its text, as the report's ramp is sharp only at its top. */
const RAMP_WORDS = 8;

/** One card of the chapter, as a locked reader's report draws it. */
export interface TeaserCard {
  /** The rows the report shows sharp (its first two). */
  sharp: readonly Report3TriggerRow[];
  /** The row that fades into the blur, legible at its top. */
  ramp: Report3TriggerRow | null;
  /** How many rows sit under the blur after it. */
  locked: number;
}

export interface ChapterTeaser {
  archetype: string;
  chapterId: string;
  /** "Accelerators & Brakes", the report's own title for it. */
  chapterTitle: string;
  /** "Part 4" and "Your Erotic Engine", from the report's map. */
  part: string;
  partLabel: string;
  /** The chapter's reading time for this archetype, as the report states it; null if unknown. */
  readingMinutes: number | null;
  /** The intro's first two paragraphs, the second cut short. */
  intro: Report3Run[][];
  brakes: TeaserCard;
  accelerators: TeaserCard;
}

/** The first `words` words of a paragraph's runs, then "…" (no stray comma or full stop). */
function cutRuns(runs: readonly Report3Run[], words: number): Report3Run[] {
  const full = runs.map((r) => r.text).join("");
  const found = [...full.matchAll(/\S+/g)];
  if (found.length <= words) return [...runs];
  const last = found[words - 1]!;
  let end = (last.index ?? 0) + last[0].length;
  while (end > 0 && /[,.;:!?]/.test(full[end - 1]!)) end--;
  const out: Report3Run[] = [];
  let at = 0;
  for (const r of runs) {
    const take = r.text.slice(0, Math.max(0, end - at));
    if (take) out.push({ ...r, text: take });
    at += r.text.length;
  }
  out.push({ text: "…" });
  return out;
}

function cutText(text: string, words: number): string {
  return cutRuns([{ text }], words)
    .map((r) => r.text)
    .join("");
}

/**
 * The start of the reader's Accelerators & Brakes, exactly what their report shows them while it
 * is locked: the universal intro, rows 1-2 of each card, row 3 fading, and only the count of the
 * rows under the blur (buildAccelerators with `locked`). Null when the archetype has no such
 * chapter yet, so nobody is sent someone else's.
 */
export function chapterTeaserFor(archetype: string): ChapterTeaser | null {
  const view = buildAccelerators(archetype, { locked: true });
  const part = initialReportMap().find((p) => p.rows.some((r) => r.id === TEASER_CHAPTER_ID));
  const chapter = part?.rows.find((r) => r.id === TEASER_CHAPTER_ID);
  if (!view || view.lockedFrom === null || !part || !chapter) return null;
  const from = view.lockedFrom;
  const card = (rows: readonly Report3TriggerRow[]): TeaserCard => ({
    sharp: rows.slice(0, from),
    ramp: rows[from] ?? null,
    locked: Math.max(0, rows.length - from - 1),
  });
  const paras = view.intro.flatMap((b) => (b.kind === "para" ? [b.runs] : [])).slice(0, 2);
  if (paras.length === 0) return null;
  const minutes = buildChapterReadingTimes(archetype)[TEASER_CHAPTER_ID];
  return {
    archetype,
    chapterId: TEASER_CHAPTER_ID,
    chapterTitle: chapter.label,
    part: part.part,
    partLabel: part.label,
    readingMinutes: typeof minutes === "number" && minutes > 0 ? minutes : null,
    intro: paras.map((runs, i) =>
      i === paras.length - 1 ? cutRuns(runs, INTRO_WORDS) : [...runs]
    ),
    brakes: card(view.brakes),
    accelerators: card(view.accelerators),
  };
}

const runsHtml = (runs: readonly Report3Run[]) =>
  runs
    .map((r) => {
      const text = e(r.text);
      const bold = r.weight !== undefined && r.weight >= 700;
      const inner = bold ? `<strong style="color:${C.ink};">${text}</strong>` : text;
      return r.italic ? `<em>${inner}</em>` : inner;
    })
    .join("");

const runsText = (runs: readonly Report3Run[]) => runs.map((r) => r.text).join("");

/** The two cards' colours, flattened from the report's tints for mail apps without rgba. */
const CARD_TONES = {
  brakes: {
    label: "WHAT BRAKES YOU",
    mark: "&minus;",
    noun: ["brake", "brakes"],
    ink: "#c2542f",
    border: "#f0d6cd",
    bg: "#fdf8f7",
    headBg: "#f8ece8",
    headRule: "#f3ddd5",
    markBg: "#f0d7ce",
    markBorder: "#eac4b8",
    rowRule: "#f6e7e2",
  },
  accelerators: {
    label: "WHAT ACCELERATES YOU",
    mark: "+",
    noun: ["accelerator", "accelerators"],
    ink: "#2e7d5b",
    border: "#cde0d8",
    bg: "#f7faf8",
    headBg: "#e8f1ed",
    headRule: "#d5e5de",
    markBg: "#cee1d9",
    markBorder: "#b8d3c7",
    rowRule: "#e2ede8",
  },
} as const;

function triggerCard(kind: keyof typeof CARD_TONES, card: TeaserCard, lock: string): string {
  const t = CARD_TONES[kind];
  const rowHtml = (r: Report3TriggerRow, faded: boolean) => `
<div style="padding:13px 0 14px; border-bottom:1px solid ${t.rowRule};">
  <div style="font-family:${SANS}; font-size:15px; line-height:22px; font-weight:700; color:${faded ? "#c9c4d2" : C.ink};">${e(r.label)}</div>
  <div style="padding-top:4px; font-family:${SANS}; font-size:13px; line-height:20px; color:${faded ? "#dcd8e2" : "#8f8a9c"};">${e(faded ? cutText(r.subtext, RAMP_WORDS) : r.subtext)}</div>
</div>`;
  const more = card.locked
    ? `
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
  <td style="padding:14px 8px 4px 0; vertical-align:middle;"><img src="${e(lock)}" width="14" height="14" alt="" style="display:block; border:0; width:14px; height:14px;"></td>
  <td style="padding:14px 0 4px; vertical-align:middle; font-family:${SANS}; font-size:13px; line-height:18px; font-weight:700; color:${t.ink};">${card.locked} more ${t.noun[card.locked === 1 ? 0 : 1]} in your full report</td>
</tr></table>`
    : "";
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.bg}" style="background-color:${t.bg}; border:1px solid ${t.border}; border-radius:20px; border-collapse:separate;">
  <tr><td bgcolor="${t.headBg}" style="background-color:${t.headBg}; border-bottom:1px solid ${t.headRule}; border-radius:20px 20px 0 0; padding:14px 16px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="26" height="26" align="center" valign="middle" style="width:26px; height:26px; background-color:${t.markBg}; border:1px solid ${t.markBorder}; border-radius:9px; font-family:${SANS}; font-size:16px; line-height:16px; font-weight:700; color:${t.ink};">${t.mark}</td>
      <td style="padding-left:11px; font-family:${SANS}; font-size:12px; line-height:19px; font-weight:800; letter-spacing:1.56px; color:${t.ink};">${t.label}</td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:2px 16px 14px;">
    ${card.sharp.map((r) => rowHtml(r, false)).join("")}${card.ramp ? rowHtml(card.ramp, true) : ""}${more}
  </td></tr>
</table>`;
}

/**
 * The excerpt, rebuilt from the report's own chapter as Mark's U3 board does: the Part header,
 * the reading time, the title with the archetype, the intro and the two cards. Email apps ignore
 * CSS blur, so the fading row is pale text; the glow behind the Part header has no email-safe
 * form and is left out.
 */
function excerpt(teaser: ChapterTeaser, link: string, siteUrl: string): string {
  const number = teaser.part.replace(/^Part\s*/i, "");
  const minutes = teaser.readingMinutes
    ? `<div style="font-family:${SANS}; font-size:11px; line-height:14px; font-weight:300; color:#2e7d5b;">Reading time: <span style="font-weight:700; text-transform:uppercase;">~${teaser.readingMinutes} min.</span></div>
<div style="height:8px; line-height:8px; font-size:0;">&nbsp;</div>`
    : "";
  const gap = (px: number) =>
    `<div style="height:${px}px; line-height:${px}px; font-size:0;">&nbsp;</div>`;
  return row(`
<div style="text-align:center; padding:6px 0 26px;">
  <div style="font-family:${SANS}; font-size:14px; line-height:19px; font-weight:600; letter-spacing:1.85px; text-transform:uppercase; color:${C.linkViolet};">Part&nbsp;<span style="font-family:${SERIF}; font-size:15px; font-weight:700; letter-spacing:0; ${gradientTextStyle("#e88c8c", "linear-gradient(160deg,#fb683e 0%,#e88c8c 30%,#ac88ed 100%)")}">${e(number)}</span></div>
  ${gap(10)}
  <div style="font-family:${SERIF}; font-size:30px; line-height:34px; font-weight:400; letter-spacing:-0.47px; color:#191a1b;">${e(teaser.partLabel)}</div>
</div>
${minutes}
<div style="font-family:${SERIF}; font-size:26px; line-height:32px; font-weight:500; letter-spacing:-0.24px; color:${C.ink};">${e(teaser.chapterTitle)}</div>
<div style="font-family:${SERIF}; font-size:15px; line-height:22px; font-weight:500; color:${C.ink};">of the <span style="color:#d63200;">${e(teaser.archetype)}</span></div>
${gap(14)}
${teaser.intro
  .map(
    (runs) =>
      `<p style="margin:0 0 14px; font-family:${SANS}; font-size:16px; line-height:26px; color:${C.body};">${runsHtml(runs)}</p>`
  )
  .join("")}
<div style="text-align:center; padding:4px 0 22px;"><a href="${e(link)}" style="display:inline-block; padding:8px 20px; border:1.5px solid ${C.pink}; border-radius:999px; font-family:${SANS}; font-size:12px; line-height:14px; font-weight:700; color:#575757; text-decoration:none;">Show all</a></div>
${triggerCard("brakes", teaser.brakes, lockSrc(siteUrl))}
${gap(22)}
${triggerCard("accelerators", teaser.accelerators, lockSrc(siteUrl))}`);
}

/** "3 more in your full report": the plain text has no fading row, so it counts it too. */
function textCard(label: string, card: TeaserCard): string[] {
  const more = card.locked + (card.ramp ? 1 : 0);
  return [
    label,
    ...card.sharp.map((r) => `- ${r.label}`),
    ...(more ? [`- ${more} more in your full report`] : []),
  ];
}

export interface ChapterTeaserEmailParams extends ReaderEmailParams {
  teaser: ChapterTeaser;
}

/** U3, a day after the Core Archetype opened: how the full report reads, in their own chapter. */
export function chapterTeaserEmail({
  firstName,
  reportUrl,
  siteUrl,
  teaser,
  unsubscribeUrl,
}: ChapterTeaserEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = "What turns you on, and what shuts you down";
  const previewText = `A look inside ${teaser.chapterTitle}, written for the ${teaser.archetype}.`;
  const link = chapterLink(reportUrl, teaser.chapterId);
  const reads = "This is how your full report reads. Here’s the start of ";
  const forYou = `, written for your archetype, the ${teaser.archetype}.`;
  const minutes = teaser.readingMinutes
    ? ` (reading time about ${teaser.readingMinutes} ${teaser.readingMinutes === 1 ? "minute" : "minutes"})`
    : "";
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: OPENED_REASON,
    unsubscribeUrl,
    rows: [
      heading("A look inside your full report"),
      paragraphs([
        `${e(hiLine(name))}<br>${e(reads)}<strong style="color:${C.ink};">${e(teaser.chapterTitle)}</strong>${e(forYou)}`,
      ]),
      excerpt(teaser, link, siteUrl),
      button({
        href: link,
        label: "Read the full chapter",
        notes: [`${WITH_CREDIT} &middot; ${GUARANTEE_DAYS}-day money-back guarantee`],
      }),
      signOff(),
    ],
  });
  const text = joinText([
    "A look inside your full report",
    hiLine(name),
    `${reads}${teaser.chapterTitle}${forYou}`,
    [
      `${teaser.part.toUpperCase()} · ${teaser.partLabel.toUpperCase()}`,
      `${teaser.chapterTitle}, of the ${teaser.archetype}${minutes}`,
    ],
    teaser.intro.map(runsText).join(" "),
    textCard("WHAT BRAKES YOU", teaser.brakes),
    textCard("WHAT ACCELERATES YOU", teaser.accelerators),
    [`Read the full chapter (${WITH_CREDIT}, ${GUARANTEE_DAYS}-day money-back guarantee):`, link],
    textFooter(OPENED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}

// ── U5 · Your EUR 10 credit ──────────────────────────────────────────────────────────────────

/** U5, five days after the Core Archetype opened: the credit has no deadline, in the code too. */
export function creditReminderEmail({
  firstName,
  reportUrl,
  siteUrl,
  unsubscribeUrl,
}: ReaderEmailParams): KitEmail {
  const name = greetingName(firstName);
  const subject = `Your ${CREDIT} credit is still there`;
  const previewText = `Your full report for ${FULL_WITH_CREDIT}. ${GUARANTEE_DAYS} days to change your mind.`;
  const body = `Your Core Archetype came with ${CREDIT} off the full report, and it’s still yours. There’s no deadline.`;
  const html = shell({
    siteUrl,
    title: subject,
    previewText,
    reason: OPENED_REASON,
    unsubscribeUrl,
    rows: [
      accentHeading("Your ", `${CREDIT} credit`, " is still there"),
      paragraphs([`${e(hiLine(name))}<br>${e(body)}`]),
      fullReportPanel(),
      button({ href: reportUrl, label: `Use my ${CREDIT} credit` }),
      whyUnlock(GUARANTEE_DAYS),
      signOff(),
    ],
  });
  const text = joinText([
    subject,
    hiLine(name),
    body,
    `Your full report: ${CHAPTER_COUNT} chapters, every part in full. ${WITH_CREDIT} (instead of ${FULL_PRICE}).`,
    [
      "WHY UNLOCK YOUR FULL REPORT",
      `- ${GUARANTEE_DAYS}-day money-back guarantee: if it doesn’t land within ${GUARANTEE_DAYS} days, every cent back, no questions asked.`,
      "- Your Core Archetype, explained: what it means for your desire and your relationships.",
      "- Built on hundreds of research papers and books on sexuality.",
    ],
    [`Use my ${CREDIT} credit:`, reportUrl],
    textFooter(OPENED_REASON, unsubscribeUrl),
  ]);
  return { subject, html, text };
}
