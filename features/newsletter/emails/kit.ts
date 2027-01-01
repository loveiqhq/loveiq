/**
 * The newsletter's building blocks, drawn from Mark's component library (artifact "LoveIQ Weekly
 * Newsletter – Concept & Issue #1", page "Component Library") as the six emails use them: the
 * header with its reading time (C02), the section banners (HB4b), the stat cards (BCG4, C30), the
 * callout (C38), the practice card, the long-read card (C57), the one-question card (BCG3), the
 * sign-off (C14) and the footer (C15), and the blocks only one email has (C21, C42, C50, C23, C18,
 * C16, BCG6). Email 4 is drawn on its own board (NL-Email4-Promo, canvas "Body Confidence Guide",
 * 7 Dec 2026): its head, compact number card, "What you get" (BCG1), quote and offer (C41 + C42).
 *
 * Email-safe the way features/email-journeys/emails/kit.ts is: tables and inline styles only, a
 * solid colour under every gradient (Outlook draws neither gradient text nor gradient borders, and
 * Gmail gradient text only with the guides' rule in nlShell), a VML twin for every pill button, live text for everything that carries meaning and
 * images only for icons and covers, each with its alt text. Unlike the journeys, it loads Lora and
 * Manrope where the inbox allows a web font (fontFaces below).
 */

import { getEmailImageBaseUrl } from "@shared/emails/site-url";
import {
  C,
  CARD_TOP,
  GRADIENT,
  SANS,
  SERIF,
  SERIF_FIGURES,
  badge,
  buttonWidth,
  e,
} from "@features/email-journeys/emails/kit";
import {
  GUIDE_GUARANTEE_DAYS,
  GUIDE_PRICE_CENTS,
  guideEuros,
} from "@features/guide-purchase/logic/journey";
import { SENDER_NAME } from "../logic/catalog";

export { e };

const TEXT_GRADIENT = "linear-gradient(105deg,#d05976 20%,#c167cf 55%,#8887f6 85%)";
/** The wordmark's "IQ" as email 4's board draws it. */
const BRAND_TEXT_GRADIENT = "linear-gradient(105deg,#d05976 20.51%,#c167cf 48.14%,#8887f6 79.16%)";
const NUMBER_GRADIENT = "linear-gradient(135deg,#fe6839 0%,#bf66d9 43%,#958ef6 100%)";
/**
 * The buttons' gradient: the brand's three hues a step deeper, so their white text reads at
 * 4.5:1 or more at every stop (WCAG AA; on the brand gradient it fell to 2.8:1 at its ends).
 * Eman, 14 Dec 2026, on Mark's open question about the buttons' contrast. Clients that drop
 * gradients (Gmail, Outlook) draw the solid violet under it, 4.9:1.
 */
export const CTA_GRADIENT = "linear-gradient(135deg,#d1401a 0%,#a64cc4 43%,#6a62e0 100%)";
const BANNER = {
  number: {
    label: "Today’s number",
    ink: "#bf66d9",
    text: "linear-gradient(90deg,#fe6839 0%,#bf66d9 43%,#958ef6 100%)",
    line: "#bf66d9",
    lineImg: "linear-gradient(90deg,#fe6839 0%,#bf66d9 43%,#958ef6 100%)",
  },
  means: {
    label: "What it means",
    ink: "#a97ae6",
    text: "linear-gradient(90deg,#bf66d9 0%,#958ef6 100%)",
    line: "#a97ae6",
    lineImg: "linear-gradient(90deg,#bf66d9 0%,#958ef6 100%)",
  },
  try: { label: "Try this", ink: "#7a4e12", text: null, line: "#7a4e12", lineImg: null },
} as const;
export type BannerKind = keyof typeof BANNER;

/** Images under /images/email/newsletter/, drawn at a half or a third of their pixel size. */
export const NL_IMAGES = {
  inbox: "/images/email/newsletter/icon-inbox.png",
  check: "/images/email/newsletter/icon-check.png",
  understand: "/images/email/newsletter/icon-understand.png",
  talk: "/images/email/newsletter/icon-talk.png",
  change: "/images/email/newsletter/icon-change.png",
  podcast: "/images/email/newsletter/icon-podcast.png",
  shield: "/images/email/newsletter/icon-shield.png",
  bookComeAsYouAre: "/images/email/newsletter/book-come-as-you-are.jpg",
  bookMatingInCaptivity: "/images/email/newsletter/book-mating-in-captivity.jpg",
  bookTellMeWhatYouWant: "/images/email/newsletter/book-tell-me-what-you-want.jpg",
  stateOfDesire: "/images/email/newsletter/state-of-desire-2026.jpg",
  /** Email 4: the mark without its tile, its "What you get" tiles and Dijana's portrait. */
  mark: "/images/email/newsletter/loveiq-mark.png",
  tileTheory: "/images/email/newsletter/tile-theory.png",
  tilePractices: "/images/email/newsletter/tile-practices.png",
  tileMira: "/images/email/newsletter/tile-mira.png",
  tileReading: "/images/email/newsletter/tile-reading.png",
  portraitDijana: "/images/email/newsletter/portrait-dijana.png",
} as const;
export type NlImage = keyof typeof NL_IMAGES;

function img(siteUrl: string, key: NlImage, w: number, h: number, alt: string, style = ""): string {
  const src = `${getEmailImageBaseUrl(siteUrl)}${NL_IMAGES[key]}`;
  return `<img src="${e(src)}" width="${w}" height="${h}" alt="${e(alt)}" style="display:block; border:0; outline:none; width:${w}px; height:${h}px; ${style}">`;
}

const space = (px: number) =>
  `<div style="height:${px}px; line-height:${px}px; font-size:0;">&nbsp;</div>`;

/** A row of the card: content inside the card's 40px side padding (24px on a phone). */
export function row(inner: string, padding = "0 40px 40px"): string {
  return `<tr><td class="px" style="padding:${padding};">${inner}</td></tr>`;
}

/** A footnote mark, as the boards set it: "1)". */
export function note(n: number): string {
  return `<sup style="font-size:9px; line-height:0; vertical-align:super; color:${C.faint}; font-weight:600; margin-left:1px;">${n})</sup>`;
}

function gradientText(
  text: string,
  size: number,
  opts: {
    serif?: boolean;
    family?: string;
    weight?: number;
    ink?: string;
    gradient?: string;
    spacing?: string;
  } = {}
): string {
  return `<span class="nl-grad" style="font-family:${opts.family ?? (opts.serif ? SERIF : SANS)}; font-size:${size}px; font-weight:${opts.weight ?? 600}; line-height:1; ${opts.spacing ? `letter-spacing:${opts.spacing};` : ""} color:${opts.ink ?? "#bf66d9"}; background:${opts.gradient ?? NUMBER_GRADIENT}; -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent;">${text}</span>`;
}

/** The pill button: gradient over solid violet, and its VML twin for Outlook on Windows. */
export function pill(
  href: string,
  label: string,
  opts: { width?: number; full?: boolean; gradient?: string; family?: string } = {}
): string {
  const url = e(href);
  const spaced = `${e(label)}&nbsp;<span style="padding-left:6px;">&rarr;</span>`;
  // Across a card (email 4's boards): lower, without a shadow, the arrow a little closer. Outlook's twin
  // keeps the space: it reads no padding on a span.
  const text = opts.full ? `${e(label)}<span style="padding-left:8px;">&rarr;</span>` : spaced;
  const width = opts.width ?? buttonWidth(label);
  const gradient = opts.gradient ?? CTA_GRADIENT;
  const td = opts.full ? 'width="100%"' : "";
  return `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" ${opts.full ? 'width="100%"' : ""} style="margin:0 auto;">
  <tr>
    <td align="center" ${td} bgcolor="${C.violet}" style="border-radius:9999px; background-color:${C.violet}; background-image:${gradient};${opts.full ? "" : " box-shadow:0 10px 26px -12px rgba(166,76,196,0.75);"}">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:${opts.full ? 48 : 52}px; v-text-anchor:middle; width:${opts.full ? 480 : width}px;" arcsize="50%" stroke="f" fillcolor="${C.violet}">
        <w:anchorlock/>
        <center style="color:#ffffff; font-family:Arial, sans-serif; font-size:16px; font-weight:bold;">${spaced}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-- -->
      <a class="btn" href="${url}" target="_blank" rel="noopener noreferrer" style="display:${opts.full ? "block" : "inline-block"}; padding:${opts.full ? 14 : 16}px 32px; font-family:${opts.family ?? SANS}; font-size:${opts.full ? 18 : 16}px; font-weight:700; line-height:20px; color:#ffffff; text-decoration:none; border-radius:9999px;">${text}</a>
      <!--<![endif]-->
    </td>
  </tr>
</table>`;
}

/**
 * "Or paste this link into your browser: …", under every main button (Marcus, 5 Nov). `shown` is what it
 * says where the link itself is long.
 */
export function pasteLine(href: string, margin = "8px auto 0", shown = href): string {
  return `<p style="margin:${margin}; max-width:440px; text-align:center; font-family:${SANS}; font-size:11px; line-height:16px; color:${C.faint}; word-break:${shown === href ? "break-all" : "break-word"};">Or paste this link into your browser: <a href="${e(href)}" style="color:${C.faint}; text-decoration:underline;">${e(shown)}</a></p>`;
}

// ── Open ─────────────────────────────────────────────────────────────────────────────────

/** C02: the headline, then the opening paragraphs. Lines are trusted HTML. */
export function opening(
  headlineLines: string[],
  paragraphsHtml: string[],
  size = 17,
  padding = "24px 40px 40px"
): string {
  const h1 = `<h1 class="nl-h1" style="margin:0; font-family:${SERIF}; font-size:32px; line-height:38.4px; font-weight:500; letter-spacing:-0.32px; text-wrap:balance; color:${C.ink};">${headlineLines.join("<br>")}</h1>`;
  const paras = paragraphsHtml
    .map(
      (p, i) =>
        `<p style="margin:${i === 0 ? "20px" : "14px"} 0 0; font-family:${SANS}; font-size:${size}px; line-height:${size >= 17 ? 27 : 26}px; color:${C.body};">${p}</p>`
    )
    .join("");
  return row(h1 + paras, padding);
}

// ── Body ─────────────────────────────────────────────────────────────────────────────────

/** HB4b: a section's label and the line that runs to the card's edge. */
export function banner(kind: BannerKind, padding = "0 40px 22px"): string {
  const b = BANNER[kind];
  const label = b.text
    ? `<span style="font-family:${SANS}; font-size:13px; line-height:18px; font-weight:800; letter-spacing:1.3px; white-space:nowrap; color:${b.ink}; background:${b.text}; -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent;">${b.label}</span>`
    : `<span style="font-family:${SANS}; font-size:13px; line-height:18px; font-weight:800; letter-spacing:1.3px; white-space:nowrap; color:${b.ink};">${b.label}</span>`;
  const line = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="2" bgcolor="${b.line}" style="height:2px; font-size:0; line-height:0; border-radius:2px; background-color:${b.line};${b.lineImg ? ` background-image:${b.lineImg};` : ""}">&nbsp;</td></tr></table>`;
  return row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="white-space:nowrap; padding-right:14px; vertical-align:middle;">${label}</td><td width="100%" style="vertical-align:middle;">${line}</td></tr></table>`,
    padding
  );
}

/** C03: paragraphs of body copy (16px). Each item is trusted HTML. */
export function paras(items: string[], padding?: string): string {
  return row(
    items
      .map(
        (html, i) =>
          `<p style="margin:${i === items.length - 1 ? "0" : "0 0 14px"}; font-family:${SANS}; font-size:16px; line-height:26px; color:${C.body};">${html}</p>`
      )
      .join(""),
    padding
  );
}

/** A heading inside the body (Lora 24px), above a list or a card. */
function blockTitle(text: string, size = 24, weight = 500): string {
  return `<h2 style="margin:0 0 14px; font-family:${SERIF}; font-size:${size}px; line-height:${size + 6}px; font-weight:${weight}; letter-spacing:-0.2px; color:${C.ink};">${e(text)}</h2>`;
}

/** C03 under a heading: the heading, then paragraphs of body copy. Each item is trusted HTML. */
export function titledParas(title: string, items: string[], padding = "0 40px 28px"): string {
  return row(
    blockTitle(title) +
      items
        .map(
          (html, i) =>
            `<p style="margin:${i === items.length - 1 ? "0" : "0 0 14px"}; font-family:${SANS}; font-size:16px; line-height:26px; color:${C.body};">${html}</p>`
        )
        .join(""),
    padding
  );
}

/**
 * Email 4's number card: a small lead-in over the number, and what it means beside it, behind a
 * hairline (under it on a phone). Text is trusted HTML.
 */
export function statCompact(
  lead: string,
  value: string,
  textHtml: string,
  padding: string
): string {
  return row(
    `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:20px; background-color:#ffffff; box-shadow:0 2px 5px rgba(20,15,33,0.05);">
  <tr><td style="padding:20px 22px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td class="nl-stat-num" style="padding-right:18px; white-space:nowrap; vertical-align:middle;">
        ${lead && `<div style="padding-bottom:2px; font-family:${SANS}; font-size:12px; line-height:16px; font-weight:700; color:${C.muted};">${e(lead)}</div>`}
        ${gradientText(e(value), 40, { family: SERIF_FIGURES })}
      </td>
      <td class="nl-stat-text" width="100%" style="padding-left:18px; border-left:1px solid ${C.line}; vertical-align:middle; font-family:${SANS}; font-size:14px; line-height:22px; color:${C.body};">${textHtml}</td>
    </tr></table>
  </td></tr>
</table>`,
    padding
  );
}

/** BCG1: what the guide holds, two to a row (one on a phone), a last odd one the row wide. */
export function featureGrid(
  siteUrl: string,
  title: string,
  items: Array<{ icon: NlImage; title: string; text: string }>
): string {
  const cell = (it: { icon: NlImage; title: string; text: string }, wide = false) =>
    `<td class="nl-cell" ${wide ? `colspan="3" width="520"` : `width="246"`} valign="top" style="width:${wide ? 520 : 246}px; padding:24px 0; border-top:1px solid ${C.line}; vertical-align:top;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
    <td width="44" style="width:44px; padding-right:18px; vertical-align:top;">${img(siteUrl, it.icon, 44, 44, "")}</td>
    <td style="vertical-align:top;">
      <h3 style="margin:0; font-family:${SANS}; font-size:16.5px; line-height:22.69px; font-weight:700; color:${C.ink};">${e(it.title)}</h3>
      <p style="margin:5px 0 0; font-family:${SANS}; font-size:14.5px; line-height:21.75px; color:#5f6675;">${e(it.text)}</p>
    </td>
  </tr></table>
</td>`;
  const gap = `<td class="nl-gap" width="28" style="width:28px; font-size:0; line-height:0;">&nbsp;</td>`;
  const rows: string[] = [];
  for (let i = 0; i < items.length; i += 2) {
    const [a, b] = [items[i]!, items[i + 1]];
    rows.push(`<tr>${b ? `${cell(a)}${gap}${cell(b)}` : cell(a, true)}</tr>`);
  }
  return row(
    `${blockTitle(title)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join("")}</table>`,
    "0 40px 28px"
  );
}

/** A quote and who said it: the round portrait, the words in Lora italic, the name and role. */
export function quote(
  siteUrl: string,
  o: { portrait: NlImage; alt: string; words: string; name: string; role: string },
  padding: string
): string {
  return row(
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
  <td width="44" style="width:44px; padding-right:14px; vertical-align:middle;">${img(siteUrl, o.portrait, 44, 44, o.alt, "border-radius:9999px;")}</td>
  <td style="vertical-align:middle;">
    <div style="font-family:${SERIF}; font-style:italic; font-size:15px; line-height:22px; color:${C.ink};">${e(o.words)}</div>
    <div style="padding-top:4px; font-family:${SANS}; font-size:12px; line-height:18px; color:${C.muted};"><b style="color:${C.body};">${e(o.name)}</b> &middot; ${e(o.role)}</div>
  </td>
</tr></table>`,
    padding
  );
}

/** BCG4: one big number and what it means, with optional lines under them. Text is trusted HTML. */
export function statCard(value: string, textHtml: string, notesHtml: string[] = []): string {
  const notes = notesHtml.length
    ? `<tr><td colspan="2" style="padding-top:16px; font-family:${SANS}; font-size:15px; line-height:23px; color:${C.body};">${notesHtml.join("<br>")}</td></tr>`
    : "";
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:27px; background-color:#ffffff; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
  <tr><td class="panel-pad" style="padding:28px 32px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td class="stack-num" style="padding-right:24px; white-space:nowrap; vertical-align:middle;">${gradientText(e(value), 56, { serif: true, spacing: "-0.5px" })}</td>
        <td class="stack-text" width="100%" style="vertical-align:middle; font-family:${SERIF}; font-size:21px; line-height:30px; color:${C.ink};">${textHtml}</td>
      </tr>
      ${notes}
    </table>
  </td></tr>
</table>`);
}

/** C30: three numbers side by side (stacked on a phone). Text is trusted HTML. */
export function statTriple(items: Array<{ value: string; textHtml: string }>): string {
  const cells = items
    .map(
      (it, i) => `
<td class="stack" width="33%" valign="top" style="padding:${i === 0 ? "0 6px 0 0" : i === items.length - 1 ? "0 0 0 6px" : "0 6px"};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:20px; background-color:#ffffff;">
    <tr><td style="padding:22px 18px;">
      ${gradientText(e(it.value), 44, { serif: true })}
      ${space(12)}
      <p style="margin:0; font-family:${SANS}; font-size:15px; line-height:23px; color:${C.body};">${it.textHtml}</p>
    </td></tr>
  </table>
</td>`
    )
    .join("");
  return row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table>`
  );
}

/** C38: one line set apart, a gradient rule beside it. */
export function callout(text: string): string {
  return row(
    `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr>
    <td width="3" bgcolor="#bf66d9" style="width:3px; border-radius:3px; background-color:#bf66d9; background-image:linear-gradient(135deg,#fe6839 0%,#bf66d9 50%,#958ef6 100%); font-size:0; line-height:0;">&nbsp;</td>
    <td style="padding-left:14px; font-family:${SERIF}; font-size:19px; line-height:27px; font-weight:700; color:${C.ink};">${e(text)}</td>
  </tr>
</table>`,
    "0 40px 32px"
  );
}

/** The practice card under "Try this": its time, the practice, and the reply ask. */
export function practice(minutes: number, leadText: string, bodyText: string): string {
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fdfaf4" style="border:1px solid #f0d39d; border-radius:27px; background-color:#fdfaf4; background-image:linear-gradient(180deg,#fdfaf4 0%,#ffffff 100%);">
  <tr><td class="panel-pad" style="padding:24px 28px;">
    <p style="margin:0; font-family:${JAKARTA}; font-size:12px; line-height:12px; color:#7a4e12;"><span style="font-weight:300;">Practice Time: </span><span style="font-weight:700;">~${minutes} MIN.</span></p>
    ${space(12)}
    <p style="margin:0; font-family:${SANS}; font-size:16px; line-height:26px; color:${C.body};"><b style="color:${C.ink};">${e(leadText)}</b> ${e(bodyText)}</p>
    ${space(12)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding-top:12px; border-top:1px solid #f6e5c6; font-family:${SANS}; font-size:14px; line-height:20px; color:${C.body};">Tried it? Hit reply with one word on how it went.</td></tr></table>
  </td></tr>
</table>`);
}

export interface ChapterLink {
  href: string;
  label: string;
}

function readingTime(minutes: number): string {
  return `<p style="margin:0; font-family:${JAKARTA}; font-size:12px; line-height:12px; color:#2e7d5b;"><span style="font-weight:300;">Reading Time: ~</span><span style="font-weight:700;">${minutes} MIN.</span></p>`;
}

/** The chapter's title: "Fantasy vs. Reality – of the Spiritual Lover" (or "– for your archetype"). */
function chapterTitle(chapter: string, joiner: string, archetype: string | null): string {
  const who = archetype
    ? `${e(joiner)} the <span style="color:#c2410c;">${e(archetype)}</span>`
    : `${e(joiner === "of" ? "for" : joiner)} your archetype`;
  return `<h2 style="margin:0; font-family:${SERIF}; font-size:20px; line-height:26px; font-weight:400; letter-spacing:-0.24px; color:${C.deepViolet};"><span style="font-weight:700;">${e(chapter)}</span> – ${who}</h2>`;
}

/**
 * The teaser fades out as Mark's board draws it (C57): one gradient down the whole paragraph,
 * clipped to the text, where the client can (Apple Mail, iPhone Mail). Elsewhere each paragraph
 * keeps its own step of the fade (FADE).
 */
const TEASER_FADE =
  "linear-gradient(180deg,#000000 0%,#000000 52%,#7e7e7e 72%,#c4c4c4 88%,#ececec 100%)";
const FADE = ["#000000", "#7e7e7e", "#b5b5b5", "#e5e5e5"];

/**
 * C57: a chapter's opening, fading out, and the button that opens it; under the card, the line
 * for readers who already have the full report, and the paste-this-link line.
 * teaser: the opening in up to four parts, each lighter than the last (the board's fade, drawn
 * in colours an email can show).
 */
export function longRead(opts: {
  minutes: number;
  chapter: string;
  archetype: string | null;
  teaser: string[];
  cta: ChapterLink;
  priceNote?: string | null;
  owner: ChapterLink;
}): string {
  const teaser = opts.teaser
    .map((t, i) => `<span style="color:${FADE[Math.min(i, FADE.length - 1)]};">${e(t)}</span>`)
    .join("<br>");
  const price = opts.priceNote
    ? `<p style="margin:12px 0 0; text-align:center; font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">${e(opts.priceNote)}</p>`
    : "";
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f8f7fc" style="border:1px solid #e9e5f6; border-radius:27px; background-color:#f8f7fc; background-image:linear-gradient(180deg,#f8f7fc 0%,#ffffff 100%);">
  <tr><td class="panel-pad" style="padding:18px 22px 22px;">
    ${readingTime(opts.minutes)}
    ${space(12)}
    ${chapterTitle(opts.chapter, "of", opts.archetype)}
    ${space(12)}
    <p style="margin:0; font-family:${JAKARTA}; font-size:14px; line-height:22.4px; color:#000000; background:${TEASER_FADE}; -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent;">${teaser}</p>
    ${space(18)}
    ${pill(opts.cta.href, opts.cta.label)}
    ${price}
  </td></tr>
</table>
<p style="margin:16px 0 0; text-align:center; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.body};">Already have your full report? <a href="${e(opts.owner.href)}" style="color:${C.linkViolet}; font-weight:700;">${e(opts.owner.label)}&nbsp;&rarr;</a></p>
${pasteLine(opts.cta.href)}`);
}

/** C57's list form: the chapters written for the reader's archetype, and one button. */
export function chapterList(opts: {
  minutes: number;
  archetype: string | null;
  chapters: Array<{ title: string; text: string }>;
  cta: ChapterLink;
  owner: ChapterLink;
}): string {
  const rows = opts.chapters
    .map(
      (c, i) => `<tr><td style="padding:14px 0;${i === 0 ? "" : " border-top:1px solid #e9e5f6;"}">
  <div style="font-family:${SERIF}; font-size:17px; line-height:23px; font-weight:700; color:${C.ink};">${e(c.title)}</div>
  <div style="padding-top:4px; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.body};">${e(c.text)}</div>
</td></tr>`
    )
    .join("");
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f8f7fc" style="border:1px solid #e9e5f6; border-radius:27px; background-color:#f8f7fc; background-image:linear-gradient(180deg,#f8f7fc 0%,#ffffff 100%);">
  <tr><td class="panel-pad" style="padding:18px 22px 22px;">
    ${readingTime(opts.minutes)}
    ${space(12)}
    ${chapterTitle("Four chapters", "written for", opts.archetype)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
    ${space(6)}
    ${pill(opts.cta.href, opts.cta.label)}
  </td></tr>
</table>
<p style="margin:16px 0 0; text-align:center; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.body};">Already have your full report? <a href="${e(opts.owner.href)}" style="color:${C.linkViolet}; font-weight:700;">${e(opts.owner.label)}&nbsp;&rarr;</a></p>
${pasteLine(opts.cta.href)}`);
}

/** BCG3: the one question every email ends on. */
export function question(opts: {
  kicker: string;
  text: string;
  noteText: string;
  lead?: string;
}): string {
  const lead = opts.lead
    ? `<p style="margin:0 0 10px; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.muted};">${e(opts.lead)}</p>`
    : "";
  return row(
    `${lead}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#faf7fe" style="border:1px solid #e2dcf3; border-radius:24px; background-color:#faf7fe; background-image:linear-gradient(180deg,#faf7fe 0%,#ffffff 100%); box-shadow:0 30px 60px -40px rgba(60,30,110,0.4);">
  <tr><td class="panel-pad" style="padding:28px 32px 30px;">
    <div style="font-family:${SANS}; font-size:11px; line-height:14px; font-weight:700; letter-spacing:1.1px; text-transform:uppercase; color:#c2410c;">${e(opts.kicker)}</div>
    ${space(12)}
    <p style="margin:0; font-family:${SERIF}; font-size:24px; line-height:30px; font-weight:500; color:${C.ink};">${e(opts.text)}</p>
    ${space(12)}
    <p style="margin:0; font-family:${SANS}; font-size:13.5px; line-height:21px; color:#5f6675;">${e(opts.noteText)}</p>
  </td></tr>
</table>`,
    "0 40px 40px"
  );
}

/** Who signs the newsletter, unless an email's board names someone else (email 4: the team). */
const SIGNER = `${SENDER_NAME}, for the LoveIQ team`;

/** C14: the contact line, the sign-off and the P.S. that names next Tuesday's email. */
export function signOff(ps?: string, o: { signer?: string; padding?: string } = {}): string {
  const psHtml = ps
    ? `<p style="margin:16px 0 0; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};"><b style="color:${C.ink};">P.S.</b> ${e(ps)}</p>`
    : "";
  return row(
    `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr><td style="padding-top:24px; border-top:1px solid ${C.line};">
    <p style="margin:0 0 16px; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};">Questions or ideas? Reply to this email or write to <a href="mailto:hello@loveiq.org" style="color:${C.linkViolet}; font-weight:600;">hello@loveiq.org</a>.</p>
    <div style="font-family:${SERIF}; font-style:italic; font-size:17px; line-height:24px; color:${C.body};">With kindness,</div>
    <div style="${o.signer ? "padding-top:2px; " : ""}font-family:${SERIF}; font-size:17px; line-height:24px; font-weight:600; color:${C.ink};">${e(o.signer ?? SIGNER)}</div>
    ${psHtml}
  </td></tr>
</table>`,
    o.padding ?? "0 40px 44px"
  );
}

// ── Blocks of one email ──────────────────────────────────────────────────────────────────

/** C21: "One quick favour: move us to your main inbox" (email 1). */
export function favour(siteUrl: string): string {
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.lilac}" style="border-radius:27px; background-color:${C.lilac};">
  <tr><td class="panel-pad" style="padding:28px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle; padding-right:6px;">${img(siteUrl, "inbox", 12, 12, "")}</td>
      <td style="vertical-align:middle; font-family:${SANS}; font-size:10px; line-height:13px; font-weight:700; letter-spacing:1px; text-transform:uppercase; color:#5b3fb0;">One quick favour</td>
    </tr></table>
    ${space(14)}
    <div style="font-family:${SERIF}; font-size:20px; line-height:26px; font-weight:500; letter-spacing:-0.2px; color:${C.ink};">Move us to your main inbox</div>
    ${space(14)}
    <p style="margin:0; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};">In Gmail, drag this email to the Primary tab. In Apple Mail or Outlook, add us to your contacts. Then our emails won’t get lost.</p>
  </td></tr>
</table>`);
}

function checkRows(siteUrl: string, items: string[], firstBorder = false): string {
  return items
    .map(
      (
        html,
        i
      ) => `<tr><td style="padding:10px 0;${i > 0 || firstBorder ? " border-top:1px solid #efedf2;" : ""}">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
    <td style="vertical-align:top; padding-right:9px;">${img(siteUrl, "check", 24, 24, "")}</td>
    <td style="${firstBorder ? "padding-top:1px; " : ""}vertical-align:middle; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.body};">${html}</td>
  </tr></table>
</td></tr>`
    )
    .join("");
}

/** C42: a titled list with green ticks (email 1). Items are trusted HTML. */
export function checklist(siteUrl: string, title: string, items: string[]): string {
  return row(
    `${blockTitle(title)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${checkRows(siteUrl, items)}</table>`
  );
}

/** C50: what to expect, three items with icons (email 1). */
export function expectList(
  siteUrl: string,
  title: string,
  items: Array<{ icon: NlImage; title: string; text: string }>
): string {
  const rows = items
    .map(
      (it, i) => `<tr><td style="padding:${i === 0 ? "0" : "20px"} 0 0;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
    <td style="vertical-align:middle; padding-right:8px;">${img(siteUrl, it.icon, 20, 20, "")}</td>
    <td style="vertical-align:middle; font-family:${SANS}; font-size:15px; line-height:22px; font-weight:800; color:${C.ink};">${e(it.title)}</td>
  </tr></table>
  <p style="margin:6px 0 0; padding-left:28px; font-family:${SANS}; font-size:15px; line-height:23px; color:${C.body};">${e(it.text)}</p>
</td></tr>`
    )
    .join("");
  return row(
    `${blockTitle(title)}${space(6)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`
  );
}

/** C23 box: "How your emails will look", the three parts every email has (email 1). */
export function partsBox(): string {
  const part = (
    kind: BannerKind,
    text: string,
    last: boolean
  ) => `<tr><td style="padding:0 0 ${last ? 0 : 22}px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td>${banner(
    kind,
    "0"
  )
    .replace(/^<tr><td class="px" style="padding:0;">/, "")
    .replace(/<\/td><\/tr>$/, "")}</td></tr></table>
  <p style="margin:6px 0 0; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.body};">${e(text)}</p>
</td></tr>`;
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:27px; background-color:#ffffff; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
  <tr><td class="panel-pad" style="padding:24px 28px;">
    <h3 style="margin:0; font-family:${SERIF}; font-size:22px; line-height:28px; font-weight:500; color:${C.ink};">How your emails will look</h3>
    ${space(8)}
    <p style="margin:0; font-family:${SANS}; font-size:16px; line-height:26px; color:${C.body};">From next Tuesday, every email follows the same three parts, so you know where to look.</p>
    ${space(22)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${part("number", "One finding from our own survey data, with where it comes from.", false)}
      ${part("means", "The research behind it, in plain words, with its source.", false)}
      ${part("try", "One small thing to try that week.", true)}
    </table>
  </td></tr>
</table>`);
}

/** C18: a numbered list in a bordered card (email 6). */
export function numberedList(
  title: string,
  items: Array<{ title: string; textHtml: string }>
): string {
  const rows = items
    .map(
      (
        it,
        i
      ) => `<tr><td style="padding:16px 0;${i === items.length - 1 ? "" : " border-bottom:1px solid #ebeaec;"}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td width="36" style="width:36px; vertical-align:top;">${badge(`width:32px; height:32px; border:2px solid #bf66d9; border-radius:9999px; background-color:#fcf9ff; text-align:center; vertical-align:middle; font-family:${SERIF}; font-size:16px; font-weight:600; line-height:32px; color:#3a2a55;`, String(i + 1))}</td>
    <td style="padding-left:16px; vertical-align:top;">
      <div style="padding-top:7px; font-family:${SANS}; font-size:15px; line-height:22px; font-weight:700; color:${C.ink};">${e(it.title)}</div>
      <div style="padding-top:3px; font-family:${SANS}; font-size:14px; line-height:21px; color:${C.muted};">${it.textHtml}</div>
    </td>
  </tr></table>
</td></tr>`
    )
    .join("");
  return row(`${blockTitle(title)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:20px; box-shadow:0 2px 5px rgba(20,15,33,0.05);">
  <tr><td style="padding:4px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr>
</table>`);
}

export interface Pick {
  image?: NlImage;
  title: string;
  by: string;
  text: string;
  href: string;
  /** Extra links under the text ("Spotify · Apple Podcasts"). */
  links?: Array<{ href: string; label: string }>;
}

/** BCG6: books (cover, title, author, why) or a podcast (its tile), each linked. */
export function picks(siteUrl: string, title: string, items: Pick[], podcast = false): string {
  const rows = items
    .map((p, i) => {
      const visual = podcast
        ? `<a href="${e(p.href)}" target="_blank" rel="noopener noreferrer">${img(siteUrl, "podcast", 64, 64, "")}</a>`
        : `<a href="${e(p.href)}" target="_blank" rel="noopener noreferrer">${img(siteUrl, p.image!, 96, 144, `Cover of ${p.title}`, "border-radius:3px; background-color:#e4ddf3;")}</a>`;
      const extra = p.links?.length
        ? `<p style="margin:8px 0 0; font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">${p.links
            .map(
              (l) =>
                `<a href="${e(l.href)}" target="_blank" rel="noopener noreferrer" style="color:${C.linkViolet}; font-weight:700;">${e(l.label)}</a>`
            )
            .join(" &middot; ")}</p>`
        : "";
      return `<tr><td style="padding:${i === 0 ? "0" : "16px"} 0 ${i === items.length - 1 ? "0" : "16px"};${i === items.length - 1 ? "" : " border-bottom:1px solid #ebeaec;"}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td width="96" align="center" style="width:96px; vertical-align:${podcast ? "middle" : "top"};">${visual}</td>
    <td style="padding-left:22px; padding-top:4px; vertical-align:top;">
      <div style="font-family:${SERIF}; font-size:22px; line-height:27.5px; font-weight:500; color:${C.ink};"><a href="${e(p.href)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none; color:${C.ink};">${e(p.title)}</a><br><span style="font-family:${SANS}; font-size:13px; line-height:20px; font-weight:500; color:${C.muted};">${e(p.by)}</span></div>
      <p style="margin:10px 0 0; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};">${e(p.text)}</p>
      ${extra}
    </td>
  </tr></table>
</td></tr>`;
    })
    .join("");
  return row(`<h3 style="margin:0 0 16px; font-family:${SERIF}; font-size:20px; line-height:26px; font-weight:600; color:${C.ink};">${e(title)}</h3>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`);
}

const OFFER_EDGE = "1.5px solid #baa2fa";
const OFFER_FILL = "background-color:#f5f6ff;";

/**
 * C41 + C42: a guide's offer card (email 4's boards). Its badge sits on the card's top edge. No
 * email app can lay one thing over another, so the edge is drawn up to the badge on either side. The
 * button is the series' pill in its usual ramp (the board's two-colour one is the look Mark asked to
 * change on the guide's paywall, 7 Dec 2026). The price and the guarantee are the guide's own.
 * `items` are trusted HTML.
 */
export function guideOffer(
  siteUrl: string,
  href: string,
  o: {
    name: string;
    lead: readonly [string, string];
    items: string[];
  }
): string {
  const beside = `<td width="50%" height="12" style="width:50%; height:12px; font-size:0; line-height:0; mso-line-height-rule:exactly;">&nbsp;</td>`;
  const corner = (side: "left" | "right") =>
    `<td bgcolor="#f5f6ff" style="height:22.5px; font-size:0; line-height:0; mso-line-height-rule:exactly; ${OFFER_FILL} border-top:${OFFER_EDGE}; border-${side}:${OFFER_EDGE}; border-top-${side}-radius:20px;">&nbsp;</td>`;
  return row(
    `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
  <tr>
    ${beside}
    <td rowspan="2" valign="top" bgcolor="#f5f6ff" style="vertical-align:top; ${OFFER_FILL} background:linear-gradient(#ffffff 12px,#f5f6ff 12px);">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="position:relative; margin:0 auto;"><tr>
        <td height="24" bgcolor="#5c5ef2" style="height:24px; padding:0 13px; border-radius:9999px; background-color:#5c5ef2; background-image:linear-gradient(180deg,#6668f7,#5c5ef2); box-shadow:0 6px 12px -2px rgba(254,106,61,0.28); font-family:${JAKARTA}; font-size:12px; line-height:24px; font-weight:700; color:#ffffff; text-transform:uppercase; white-space:nowrap;">New guide</td>
      </tr></table>
    </td>
    ${beside}
  </tr>
  <tr>${corner("left")}${corner("right")}</tr>
  <tr><td colspan="3" class="panel-pad" bgcolor="#f5f6ff" style="padding:11.5px 22px 24px; ${OFFER_FILL} border:${OFFER_EDGE}; border-top:0; border-radius:0 0 20px 20px;">
    <div style="font-family:${SERIF}; font-size:26px; line-height:32px; font-weight:700; color:#5558f0;">${e(o.name)}</div>
    ${space(16)}
    <p style="margin:0; font-family:${JAKARTA}; font-size:15px; line-height:24px; color:#4b5563;">${e(o.lead[0])}<br>${e(o.lead[1])}</p>
    ${space(16)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${checkRows(siteUrl, o.items, true)}</table>
    ${space(16)}
    ${pill(href, "Get my guide", { full: true, family: JAKARTA })}
    ${space(16)}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;"><tr>
      <td style="vertical-align:middle; padding-right:8px;">${img(siteUrl, "shield", 20, 20, "")}</td>
      <td style="vertical-align:middle; font-family:${JAKARTA}; font-size:14px; line-height:20px; font-weight:700; color:#00892f;">${GUIDE_GUARANTEE_DAYS}-day money-back guarantee</td>
    </tr></table>
    <p style="margin:8px 0 0; text-align:center; font-family:${SANS}; font-size:13px; line-height:20px; color:#4b5563;">${e(guideEuros(GUIDE_PRICE_CENTS))}, paid once</p>
    ${pasteLine(href, "8px auto 0", href.replace(/^https?:\/\/|\?.*$/g, ""))}
  </td></tr>
</table>`,
    "0 40px 28px"
  );
}

/** C16: the State of Desire report card (email 6). */
export function reportCard(siteUrl: string, href: string): string {
  return row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.lilac}" style="border-radius:27px; background-color:${C.lilac};">
  <tr><td class="panel-pad" style="padding:24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="96" style="width:96px; vertical-align:middle;"><a href="${e(href)}" target="_blank" rel="noopener noreferrer">${img(siteUrl, "stateOfDesire", 96, 134, "State of Desire 2026 report cover", "border-radius:4px;")}</a></td>
      <td style="padding-left:20px; vertical-align:middle;">
        <div style="font-family:${SANS}; font-size:11px; line-height:14px; font-weight:700; letter-spacing:0.9px; text-transform:uppercase; color:${C.linkViolet};">The full study</div>
        ${space(8)}
        <div style="font-family:${SERIF}; font-size:24px; line-height:30px; font-weight:500; color:${C.ink};">State of Desire 2026</div>
        ${space(8)}
        <p style="margin:0; font-family:${SANS}; font-size:15px; line-height:23px; color:${C.body};">Our full study of 2,369 adults: 12 key findings, all 14 archetypes, what switches each one on, and what holds people back.</p>
      </td>
    </tr></table>
    ${space(22)}
    ${pill(href, "Get the report")}
    <p style="margin:12px 0 0; text-align:center; font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">Sent as a PDF to your inbox.</p>
  </td></tr>
</table>
${pasteLine(href, "16px auto 0")}`);
}

// ── The card ─────────────────────────────────────────────────────────────────────────────

export interface NlShellOptions {
  siteUrl: string;
  title: string;
  previewText: string;
  /** "Reading Time: ~N MIN." in the card's head, or null for a promotional email's (cardHead). */
  readingMinutes: number | null;
  rows: string[];
  /** "1) LoveIQ State of Desire 2026 · …", one per line. */
  footnotes: string[];
  tagline: string;
  /** The topics page, or null for someone with no newsletter row (email 4's one-off send). */
  prefsUrl: string | null;
  unsubscribeUrl: string;
}

/**
 * The card's head. The series' emails show their reading time; a promotional one (email 4's
 * board) has none, and runs the brand gradient along the card's top over the mark without its tile.
 */
function cardHead(siteUrl: string, readingMinutes: number | null): string {
  const wordmark = (gradient: string) =>
    `<span style="color:${C.ink};">Love</span><span class="nl-grad" style="color:#c167cf; background:${gradient}; -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent;">IQ</span>`;
  if (readingMinutes === null) {
    return `<tr><td height="4" bgcolor="#bf66d9" style="height:4px; font-size:0; line-height:0; background-color:#bf66d9; background-image:${GRADIENT};">&nbsp;</td></tr>
        ${CARD_TOP}
        <tr><td class="px" style="padding:28px 40px 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="vertical-align:middle; padding-right:10px;">${img(siteUrl, "mark", 32, 28, "")}</td>
            <td style="vertical-align:middle; font-family:${SERIF}; font-size:20px; font-weight:700; line-height:20px;">${wordmark(BRAND_TEXT_GRADIENT)}</td>
          </tr></table>
        </td></tr>`;
  }
  return `${CARD_TOP}
        <tr><td class="px" style="padding:28px 40px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="42" style="vertical-align:middle; width:32px; padding-right:10px;">${img(siteUrl, "mark", 32, 28, "")}</td>
            <td style="vertical-align:middle; font-family:${SERIF}; font-size:20px; font-weight:700; line-height:20px;">${wordmark(TEXT_GRADIENT)}</td>
            <td align="right" style="vertical-align:middle; white-space:nowrap; font-family:${JAKARTA}; font-size:12px; line-height:12px; color:${C.muted};"><span style="font-weight:300;">Reading Time: </span><span style="font-weight:700;">~${readingMinutes} MIN.</span></td>
          </tr></table>
        </td></tr>`;
}

const REASON = "You get this email because you asked for LoveIQ hints and insights in the test.";

const LATIN =
  "U+0-FF, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const LATIN_EXT =
  "U+100-2BA, U+2BD-2C5, U+2C7-2CC, U+2CE-2D7, U+2DD-2FF, U+304, U+308, U+329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF";

/** The site's own Manrope and Lora files and ranges (app/fonts.css), the latin alphabets only. */
const FONT_FACES = [
  ["Manrope", "normal", "300 800", "manrope-latin.e310b55a.woff2", LATIN],
  ["Manrope", "normal", "300 800", "manrope-latin-ext.ce093b34.woff2", LATIN_EXT],
  ["Lora", "normal", "400 700", "lora-normal-latin.6b102ab3.woff2", LATIN],
  ["Lora", "normal", "400 700", "lora-normal-latin-ext.55606fbc.woff2", LATIN_EXT],
  ["Lora", "italic", "400 700", "lora-italic-latin.3d536d49.woff2", LATIN],
  ["Lora", "italic", "400 700", "lora-italic-latin-ext.9568adfa.woff2", LATIN_EXT],
  ["Plus Jakarta Sans", "normal", "200 800", "plus-jakarta-sans-latin.cd8db90c.woff2", LATIN],
  [
    "Plus Jakarta Sans",
    "normal",
    "200 800",
    "plus-jakarta-sans-latin-ext.0303e02b.woff2",
    LATIN_EXT,
  ],
] as const;

/** Mark's boards set the reading and practice times and the long-read teaser in Plus Jakarta Sans. */
const JAKARTA = `'Plus Jakarta Sans', ${SANS}`;

/**
 * Lora and Manrope for the inboxes that load a web font (Apple Mail and iPhone Mail, Outlook for
 * Mac, Samsung Mail, Thunderbird). Gmail and Outlook on Windows never do and draw the Georgia and
 * Arial behind SERIF and SANS (Mark, 7 Dec 2026: "Fonts dont match"). Hidden from Outlook on
 * Windows, which draws Times New Roman for a font it sees declared but can't load, and in a
 * <style> of its own, so a client that drops it keeps the layout rules. The files need
 * Access-Control-Allow-Origin (next.config.js): Chromium and Firefox refuse a font without it.
 */
function fontFaces(base: string): string {
  const rules = FONT_FACES.map(
    ([family, style, weight, file, range]) =>
      `@font-face { font-family: "${family}"; font-style: ${style}; font-weight: ${weight}; font-display: swap; src: url("${base}/fonts/${file}") format("woff2"); unicode-range: ${range}; }`
  ).join("\n  ");
  return `<!--[if !mso]><!-->\n<style>\n  ${rules}\n</style>\n<!--<![endif]-->`;
}

function preheader(text: string): string {
  const pad = "&#8199;&#65279;&#847; ".repeat(60);
  return `<div style="display:none; max-height:0; max-width:0; overflow:hidden; opacity:0; mso-hide:all; font-size:1px; line-height:1px; color:${C.page};">${e(text)}${pad}</div>`;
}

export function nlShell(o: NlShellOptions): string {
  const base = getEmailImageBaseUrl(o.siteUrl);
  // A promotional email as its board draws it: the lines under the card apart, no letter thinned, and its
  // gradient words in Gmail too. Gmail keeps the gradient but not what makes the letters clear; it is the
  // one that puts a `u` before the body.
  const promo = o.readingMinutes === null;
  const line = promo ? ' style="padding-top:6px;"' : "";
  const footnotes = o.footnotes.length
    ? `<div style="padding-bottom:10px; margin-bottom:${promo ? 10 : 8}px; border-bottom:1px solid ${C.line}; font-size:11px; line-height:16px; color:${C.faint};">${o.footnotes.map((f, i) => `<div${promo && i ? ' style="padding-top:2px;"' : ""}>${e(f)}</div>`).join("")}</div>`
    : "";
  const topics = o.prefsUrl
    ? `<a href="${e(o.prefsUrl)}" style="color:${C.muted}; text-decoration:underline;">Choose your topics</a> &middot; `
    : "";
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${e(o.title)}</title>
<!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
${fontFaces(base)}
<style>
  @media only screen and (max-width: 520px) {
    .px { padding-left: 24px !important; padding-right: 24px !important; }
    .stack { display: block !important; width: 100% !important; padding: 0 0 12px 0 !important; box-sizing: border-box; }
    .stack-num { display: block !important; padding: 0 0 12px 0 !important; }
    .stack-text { display: block !important; width: 100% !important; }
    .panel-pad { padding-left: 20px !important; padding-right: 20px !important; }
    .nl-h1 { font-size: 28px !important; line-height: 34px !important; }
    .btn { padding: 14px 22px !important; }
    .nl-cell { display: block !important; width: 100% !important; box-sizing: border-box; }
    .nl-gap { display: none !important; }
    .nl-stat-num { display: block !important; padding: 0 0 12px 0 !important; }
    .nl-stat-text { display: block !important; width: auto !important; padding: 12px 0 0 0 !important; border-left: 0 !important; border-top: 1px solid #e9e6ee !important; }
  }
</style>${promo ? "\n<style>\n  u + .body .nl-grad { color: transparent !important; }\n</style>" : ""}
</head>
<body class="body" style="margin:0; padding:0; background-color:${C.page};${promo ? "" : " -webkit-font-smoothing:antialiased;"}">
${preheader(o.previewText)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page};">
  <tr>
    <td align="center" style="padding:24px 12px 32px;">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="max-width:600px; background-color:${C.card}; border-radius:24px; overflow:hidden; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
        ${cardHead(o.siteUrl, o.readingMinutes)}
        ${o.rows.join("\n")}
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
        <tr><td align="center" style="padding:24px 40px 0; font-family:${SANS}; font-size:12px; line-height:18px; color:${C.muted}; text-align:center;">
          ${footnotes}
          <div style="font-weight:600; color:${C.body};">Applied Psychometrics UG &middot; Berlin</div>
          <div${line}>${e(o.tagline)}</div>
          <div${line}>${REASON}</div>
          <div style="padding-top:6px;">${topics}<a href="${e(o.unsubscribeUrl)}" style="color:${C.muted}; text-decoration:underline;">Unsubscribe from these emails</a></div>
        </td></tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

// ── Plain text ───────────────────────────────────────────────────────────────────────────

export function textFooter(
  footnotes: string[],
  tagline: string,
  prefsUrl: string | null,
  unsubscribeUrl: string,
  signer: string = SIGNER
): string[] {
  return [
    "Questions or ideas? Reply to this email or write to hello@loveiq.org.",
    "",
    "With kindness,",
    signer,
    "",
    "-- ",
    ...footnotes,
    "Applied Psychometrics UG · Berlin",
    tagline,
    REASON,
    ...(prefsUrl ? [`Choose your topics: ${prefsUrl}`] : []),
    `Unsubscribe: ${unsubscribeUrl}`,
  ];
}
