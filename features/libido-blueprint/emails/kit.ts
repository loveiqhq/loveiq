/**
 * The Libido Blueprint's look on LoveIQ's email kit (features/email-journeys/emails/kit.ts): Applied
 * Psychometrics' logo, fonts and sign-off, and the blocks only its boards draw (Mark, 29 Dec 2026).
 *
 * An email is a list of blocks, each with its HTML and its plain text, so the two parts can't drift
 * apart. The company's site hands the app only what lies under /libido-blueprint, so the pictures do.
 */
import { GUARANTEE_DAYS } from "@features/email-journeys/emails/facts";
import {
  C,
  SANS,
  SERIF,
  accentHeading,
  badge,
  button,
  e,
  gradientEndHeading,
  gradientTextStyle,
  heading,
  joinText,
  paragraphs,
  pricePanel,
  row,
  sectionTitle,
  shell,
  signOff,
  steps,
  textFooter,
  textSteps,
  type KitEmail,
  type Sender,
  type Step,
  GRADIENT,
} from "@features/email-journeys/emails/kit";
import { getEmailImageBaseUrl, getEmailSiteUrl } from "@shared/emails/site-url";
import { buildUnsubscribeUrl } from "@shared/emails/unsubscribe-token";
import { fontFaces } from "@shared/emails/web-fonts";
import { COMPANY_SITE } from "@shared/env/company-site";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";

/** Where an answer goes: nobody reads the sender's own address. */
export const SUPPORT_EMAIL = "hello@loveiq.org";
const SENDER: Sender = { team: "Your Applied Psychometrics team", support: SUPPORT_EMAIL };

/** Where the test lives: on the company's site once live, on the app's own address elsewhere. */
export const testOrigin = () => (isProductionSite() ? COMPANY_SITE : getEmailSiteUrl());
/** Where pictures and fonts load from: the same place, or EMAIL_IMAGE_BASE_URL's. */
const fileOrigin = () => getEmailImageBaseUrl(testOrigin());
export const picture = (file: string) => `${fileOrigin()}/libido-blueprint/images/email/${file}`;

/** Out of every email that sells or informs, from the one named. Undefined without a secret to sign it. */
export function unsubscribeUrl(address: string, email: string): string | undefined {
  const secret = process.env.UNSUBSCRIBE_SECRET;
  return secret
    ? buildUnsubscribeUrl(address, testOrigin(), secret, email, "/api/libido-blueprint/unsubscribe")
    : undefined;
}

export interface Block {
  html: string;
  /** Left out where the HTML only decorates. */
  text?: string | string[];
}

/** Copy written once for both parts: "**bold**", line breaks, and "\u00a0" where words stay together. */
export const rich = (copy: string) =>
  e(copy)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replaceAll("\n", "<br>");
export const plain = (copy: string) => copy.replaceAll("**", "").replaceAll("\u00a0", " ");

/** "\n": where the board breaks it, which a phone has no room for. */
export const title = (words: string): Block => ({
  html: heading(words).replace("\n", ' <br class="wide">'),
  text: plain(words).replace("\n", " "),
});
/** With some of its words in italics and gradient, "\n" beside them, and a board's own size. */
export const titleAccent = (
  before: string,
  accent: string,
  after = "",
  [size, line] = [32, 38]
): Block => ({
  html: accentHeading(before, accent, after)
    .replace("font-size:32px; line-height:38px", `font-size:${size}px; line-height:${line}px`)
    .replace(/\n(?=<em)|(?<=<\/em>)\n/g, "<br>"),
  text: plain(before + accent + after).replaceAll("\n", " "),
});
/** On two lines, the second in the buttons' gradient. */
export const titleEnd = (first: string, second: string): Block => ({
  html: gradientEndHeading(first, second, GRADIENT).replace("<span", "<br><span"),
  text: `${first} ${second}`,
});

/** The greeting and the first words. */
export const lead = (...copy: string[]): Block => ({
  html: paragraphs(copy.map(rich)),
  text: copy.map(plain).join("\n\n"),
});
export const body = (...copy: string[]): Block => ({
  html: paragraphs(copy.map(rich), 16, 26),
  text: copy.map(plain).join("\n\n"),
});
export const aside = (copy: string): Block => ({
  html: paragraphs([rich(copy)], 15),
  text: plain(copy),
});
/** What has to be said and nobody comes for. `text` where a link needs its address written out. */
export const smallPrint = (html: string[], text: string[]): Block => ({
  html: row(
    html
      .map(
        (line, i) =>
          `<p style="margin:${i ? "8px" : "0"} 0 0; font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">${line}</p>`
      )
      .join("")
  ),
  text: text.join("\n\n"),
});

/** In a note, the guarantee stays on one line: a phone would split it at a hyphen. */
const whole = (note: string) =>
  e(note).replace(GUARANTEE, '<span style="white-space:nowrap;">$&</span>');

export const cta = (href: string, label: string, notes: string[] = [], wide = false): Block => ({
  html: button({ href, label, notes: notes.map(whole), wide }),
  text: [`${label}:`, href, ...notes],
});

/** The wide button, and a quieter link under it for whoever wants something else. */
export const ctaOr = (
  main: { href: string; label: string; note: string },
  or: { href: string; label: string }
): Block => ({
  html: button({
    href: main.href,
    label: main.label,
    notes: [e(main.note)],
    wide: true,
    below: `<p style="margin:14px 0 0; text-align:center; font-family:${SANS}; font-size:15px; line-height:22px; font-weight:600;"><a href="${e(or.href)}" target="_blank" rel="noopener noreferrer" style="color:${C.body}; text-decoration:underline;">${e(or.label)}</a></p>`,
  }),
  text: [`${main.label}:`, main.href, main.note, "", `${or.label}:`, or.href],
});

/** What happens next, one step after the other. A ring of one colour where gradients aren't drawn. */
export const numbered = (list: string[]): Block => ({
  html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page}; border-radius:20px;">
  <tr><td class="panel-pad" style="padding:24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${list
      .map((words, i) => {
        const disc = badge(
          `padding:1.5px; border-radius:9999px; background-color:${C.pink}; background-image:${GRADIENT};`,
          badge(
            `width:25px; height:25px; border-radius:9999px; background-color:#fcf9ff; text-align:center; vertical-align:middle; font-family:${SANS}; font-size:14px; line-height:25px; font-weight:700; color:#3a2a55;`,
            String(i + 1)
          )
        );
        return `
      <tr>
        <td width="42" valign="top" style="width:42px; padding-top:${i ? 19 : 1}px;">${disc}</td>
        <td valign="top" style="padding-top:${i ? 18 : 0}px; font-family:${SANS}; font-size:17px; line-height:26px; color:${C.ink};">${e(words)}</td>
      </tr>`;
      })
      .join("")}
    </table>
  </td></tr>
</table>`),
  text: list.map((words, i) => `${i + 1}. ${words}`),
});

/** One picture for every reader, of letters that spell nothing: no email carries a result. */
export const hiddenTurnOn = (): Block => ({
  html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.lilac}" style="background-color:${C.lilac}; border-radius:27px;">
  <tr><td class="panel-pad" style="padding:32px 28px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="background-color:${C.card}; border-radius:24px; box-shadow:0 20px 80px -24px rgba(255,106,61,0.28);">
      <tr><td class="panel-pad" align="center" style="padding:28px 24px 6px;">
        <div style="font-family:${SANS}; font-size:12px; line-height:16px; font-weight:800; ${gradientTextStyle("#bf66d9", GRADIENT)}">Your top turn-on</div>
        <img src="${e(picture("turn-on-hidden.png"))}" width="320" alt="Your top turn-on, shown in your full report" style="display:block; border:0; width:100%; max-width:320px; height:auto; margin:0 auto;">
      </td></tr>
    </table>
  </td></tr>
</table>`),
});

export const progress = (list: Step[]): Block => ({
  html: steps(list),
  text: textSteps(list, "Where you are now"),
});

const INSIDE = [
  {
    icon: "icon-archetype.png",
    title: "Your turn-ons and turn-offs",
    body: "The three that switch your libido on, and the three that switch it off.",
  },
  {
    icon: "icon-turn-ons.png",
    title: "What’s behind it",
    body: "What might be behind your desire right now.",
  },
  {
    icon: "icon-partner.png",
    title: "Your next step",
    body: "One next step that fits you, and how to track your change.",
  },
];

/** Three tiles of one height, side by side; under each other on a phone. */
export function inside(): Block {
  const heading = "What you’ll find inside";
  const tiles = INSIDE.map(
    (t) => `
<td class="choice" width="131" valign="top" style="width:131px; padding:20px 16px; border:1px solid ${C.line}; border-radius:20px;">
  <img src="${e(picture(t.icon))}" width="40" height="40" alt="" style="display:block; border:0; width:40px; height:40px;">
  <div style="padding-top:12px; font-family:${SERIF}; font-size:17px; line-height:22px; font-weight:500; color:${C.ink};">${e(t.title)}</div>
  <div style="padding-top:12px; font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">${e(t.body)}</div>
</td>`
  ).join(
    `<td class="choice-gap" width="12" style="width:12px; font-size:0; line-height:0;">&nbsp;</td>`
  );
  return {
    html: row(
      `${sectionTitle(heading)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${tiles}</tr></table>`
    ),
    text: [heading, ...INSIDE.map((t) => `- ${t.title}: ${t.body}`)],
  };
}

/**
 * The report's chapters under Mark's names, the same list for everyone, so it says nothing about the
 * reader it is sent to. The survey's own map (ui/LibidoSheets.tsx) words two of them differently.
 */
export const REPORT_PARTS = [
  {
    label: "Free · Your profile",
    chapters: [
      "Your profile",
      "How your libido works",
      "Where your desire goes",
      "What’s getting in the way",
    ],
  },
  {
    label: "Full report · The why",
    chapters: ["What turns you on", "What turns you off", "What’s behind it"],
  },
  {
    label: "Full report · What to do",
    chapters: [
      "What you can stop worrying about",
      "What’s in the way",
      "Your next step",
      "Track your change",
      "Sources",
    ],
  },
];

const FREE = `<span style="display:inline-block; padding:1px 5px; border:1px solid #a8cfc0; border-radius:4px; background-color:${C.card}; font-family:${SANS}; font-size:10px; line-height:12px; font-weight:700; color:#2f7a60;">Free</span>`;
export const lock = (size: number, alt = "") =>
  `<img src="${e(picture("icon-lock.png"))}" width="${size}" height="${size}" alt="${e(alt)}" style="display:inline-block; border:0; width:${size}px; height:${size}px; vertical-align:middle;">`;

/** Two of them are left out where they don't fit: "What you can stop worrying about", "What’s in the way". */
const DEPENDS = "Some chapters depend on your answers.";

/** `marked`: each chapter says whether it is free or still locked. */
function chapterList(marked = false): string {
  const chapter = (name: string, first: boolean, free: boolean) => `
<tr><td style="padding:0 0 3px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${first ? "#e6dcfa" : C.card}; border-radius:8px; background-color:${first ? C.lilac : C.card};"><tr>
    <td height="26" style="height:26px; padding:0 ${first ? 8 : 12}px; font-family:${SANS}; font-size:12px; line-height:16px; font-weight:${first ? 600 : 500}; color:${C.ink};">${first ? `<span style="font-size:8px; color:#a78bfa;">&#9679;</span>&nbsp; ` : ""}${e(name)}</td>${
      marked
        ? `
    <td align="right" style="padding-right:8px; line-height:16px;">${free ? FREE : lock(11)}</td>`
        : ""
    }
  </tr></table>
</td></tr>`;
  const parts = REPORT_PARTS.map(
    (part, i) =>
      `<tr><td style="padding:${i && !marked ? "20px 6px 18px" : "11px 6px 6px"}; font-family:${SANS}; font-size:11px; line-height:13px; font-weight:700; color:${C.partRed};">${e(part.label)}</td></tr>` +
      part.chapters.map((name, j) => chapter(name, i + j === 0, i === 0)).join("")
  );
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1.5px solid #e6dcfa; border-radius:18px; background-color:${C.card}; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
  <tr><td style="padding:8px 10px 7px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${parts.join("")}</table>
    <div style="padding:8px 6px 6px; font-family:${SANS}; font-size:11px; line-height:15px; color:${C.muted};">${DEPENDS}</div>
  </td></tr>
</table>`;
}

/** The chapters, and beside them what is open now and what the full report adds. */
export function chapterMap(): Block {
  const point = (mark: string, words: string) => `
<div style="padding-top:20px; line-height:16px;">${mark}</div>
<div style="padding-top:8px; font-family:${SANS}; font-size:15px; line-height:22px; color:${C.body};">${rich(words)}</div>`;
  const open = "Open now: **your profile and the next three chapters**.";
  const more = "At the price you choose, read **every other chapter in full**.";
  return {
    html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr>
    <td class="stack" width="266" valign="top" style="width:266px;">${chapterList(true)}</td>
    <td class="stack below" valign="middle" style="padding-left:28px; vertical-align:middle;">
      <div style="font-family:${SERIF}; font-size:28px; line-height:34px; letter-spacing:-0.3px; color:${C.ink};">Your report,<br><span style="font-size:22px; line-height:30px;">in 3 parts</span></div>
      <div style="height:4px; line-height:4px; font-size:0;">&nbsp;</div>${point(FREE, open)}${point(lock(16), more)}
    </td>
  </tr>
</table>`),
    text: ["Your report, in 3 parts", `- ${plain(open)}`, `- ${plain(more)}`, DEPENDS],
  };
}

/** A heading in the middle of an email, its second line partly in gradient. */
const bigHeading = (first: string, accent: string, after: string) =>
  `<h2 class="big" style="margin:0; text-align:center; font-family:${SERIF}; font-size:38px; line-height:44px; font-weight:400; letter-spacing:-0.4px; color:${C.ink};">${e(first)}<br><span style="${gradientTextStyle("#c167cf")}">${e(accent)}</span>${e(after)}</h2>`;

/** Each question beside the chapters that answer it: its height down to the next one. */
const QUESTIONS: { q: string; more?: string; height: number }[] = [
  {
    q: "Start with how your libido works.",
    more: "Your profile, your turn-on and turn-off dials, and where your desire goes right now.",
    height: 175,
  },
  { q: "What switches your libido on, and what switches it off?", height: 99 },
  { q: "What might be behind it?", height: 124 },
  { q: "What’s one next step that fits\u00a0you?", height: 62 },
];

export function questions(): Block {
  const rows = QUESTIONS.map(
    ({ q, more, height }) => `
<tr>
  <td width="30" valign="top" style="width:30px; padding-top:12px;"><div style="width:18px; height:2px; margin-left:6px; background-color:#e8a3b3; font-size:0; line-height:0;">&nbsp;</div></td>
  <td class="question" height="${height}" valign="top" style="height:${height}px;">
    <div style="font-family:${SERIF}; font-size:19px; line-height:25px; font-weight:${more ? 600 : 500}; color:${C.ink};">${e(q)}</div>${
      more
        ? `
    <div style="padding-top:8px; font-family:${SANS}; font-size:15px; line-height:22px; font-weight:300; color:${C.body};">${e(more)}</div>`
        : ""
    }
  </td>
</tr>`
  ).join("");
  return {
    html: row(`
${bigHeading("The questions", "your report", " answers.")}
<div style="height:32px; line-height:32px; font-size:0;">&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr>
    <td class="stack" width="262" valign="top" style="width:262px;">${chapterList()}</td>
    <td class="stack" valign="top">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td class="question-top" height="40" style="height:40px; font-size:0; line-height:0;">&nbsp;</td></tr>${rows}
      </table>
    </td>
  </tr>
</table>`),
    text: [
      "The questions your report answers",
      ...QUESTIONS.map(({ q, more }) => `- ${plain(q)}${more ? ` ${more}` : ""}`),
      DEPENDS,
    ],
  };
}

/** The main report's guarantee (Mark, 30 Dec 2026). */
export const GUARANTEE = `${GUARANTEE_DAYS}-day money-back guarantee`;

const REASONS: { title: string; titleInk?: string; accent: string; ink: string; body: string }[] = [
  {
    title: `${GUARANTEE}. `,
    titleInk: C.green,
    accent: "Zero risk.",
    ink: "color:#8887f6;",
    body: `Learn what switches your libido on and off, and what might be behind it. If it doesn’t land within ${GUARANTEE_DAYS} days, every cent back, no questions asked.`,
  },
  {
    title: "Your turn-ons and turn-offs, ",
    accent: "explained.",
    ink: "color:#bf66d9;",
    body: "The three that switch your libido on, the three that switch it off, and what each one means for you.",
  },
  {
    title: "",
    accent: "Built on published research.",
    ink: gradientTextStyle(
      C.partRed,
      "linear-gradient(105deg,#fe6839 0%,#d05976 45%,#bf66d9 100%)"
    ),
    body: "Your report lists the studies it draws on in its last chapter, Sources.",
  },
  {
    title: "Learn ",
    accent: "what might be behind your desire.",
    ink: gradientTextStyle(
      C.partRed,
      "linear-gradient(105deg,#bf66d9 0%,#d05976 60%,#fe6839 100%)"
    ),
    body: "The reasons that fit your answers, what helps with each, and one next step that fits you.",
  },
];

export const whyUnlock = (): Block => ({
  html: row(
    bigHeading("Why unlock your", "Full Report", "?") +
      REASONS.map(
        (r) => `
<div style="height:24px; line-height:24px; font-size:0;">&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:20px; background-color:${C.card}; box-shadow:0 2px 5px rgba(20,15,33,0.05);">
  <tr><td class="panel-pad" style="padding:22px 24px;">
    <div style="font-family:${SERIF}; font-size:23px; line-height:30px; font-weight:600; letter-spacing:-0.2px; color:${r.titleInk ?? C.ink};">${e(r.title)}<em style="font-weight:400; ${r.ink}">${e(r.accent)}</em></div>
    <div style="padding-top:10px; font-family:${SANS}; font-size:16px; line-height:24px; font-weight:300; color:${C.body};">${e(r.body)}</div>
  </td></tr>
</table>`
      ).join("")
  ),
  text: [
    "Why unlock your full report?",
    ...REASONS.map((r) => `- ${r.title}${r.accent} ${r.body}`),
  ],
});

export const offer = (from: string): Block => ({
  html: pricePanel({
    kicker: "Your full report",
    line: "Every chapter in full",
    now: `from ${from}`,
    chip: "You choose the price",
  }),
  text: `Your full report: every chapter in full, from ${from}. You choose the price.`,
});

/** The same panel in the email that asks instead of selling: its line is the only way to the prices. */
export function stillOpen(from: string, href: string): Block {
  const [kicker, line] = ["If you change your mind", "Your full report, at a price you choose"];
  return {
    html: pricePanel({ kicker, line, now: `from ${from}`, chip: "You choose the price" }).replace(
      e(line),
      `<a href="${e(href)}" target="_blank" rel="noopener noreferrer" style="color:${C.body}; text-decoration:underline;">${e(line)}</a>`
    ),
    text: [`${kicker}: ${line}, from ${from}.`, href],
  };
}

/** Answers to tap. Label and arrow open the same link, so the whole row does. */
export function answers(list: { label: string; href: string }[]): Block {
  const link = (a: { href: string }, inner: string, padding: string, rest = "") =>
    `<a href="${e(a.href)}" target="_blank" rel="noopener noreferrer"${rest} style="display:block; padding:${padding}; font-family:${SANS}; font-size:15px; line-height:22px; font-weight:600; color:${C.ink}; text-decoration:none;">${inner}</a>`;
  return {
    html: row(
      list
        .map(
          (a, i) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${i ? "margin-top:10px; " : ""}border-collapse:separate; border:1.5px solid ${C.line}; border-radius:14px; background-color:${C.card};"><tr>
  <td>${link(a, e(a.label), "14px 0 14px 18px")}</td>
  <td width="46" align="right" valign="middle" style="width:46px;">${link(a, `<span style="color:${C.pink};">&rarr;</span>`, "14px 18px 14px 0", ' aria-hidden="true" tabindex="-1"')}</td>
</tr></table>`
        )
        .join("")
    ),
    text: list.map((a) => `${a.label}\n${a.href}`).join("\n\n"),
  };
}

/** The last words, small and in the middle. */
export const closing = (words: string): Block => ({
  html: row(
    `<p style="margin:0; text-align:center; font-family:${SANS}; font-size:14px; line-height:22px; color:${C.muted};">${e(words)}</p>`
  ),
  text: words,
});

/** Chapters worth opening next, each with its own link. */
export function picks(
  heading: string,
  list: { part: string; question: string; chapter: string; href: string }[]
): Block {
  return {
    html: row(
      sectionTitle(heading) +
        list
          .map(
            (p, i) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${i ? "margin-top:12px; " : ""}border:1px solid ${C.line}; border-radius:20px; background-color:${C.card}; box-shadow:0 2px 5px rgba(20,15,33,0.05);">
  <tr><td style="padding:18px 20px;">
    <div style="font-family:${SANS}; font-size:12px; line-height:15px; font-weight:700; color:${C.pink};">${e(p.part)}</div>
    <div style="padding-top:6px; font-family:${SERIF}; font-size:18px; line-height:24px; font-weight:500; color:${C.ink};">${e(p.question)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px;"><tr>
      <td style="font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">${e(p.chapter)}</td>
      <td align="right" style="font-family:${SANS}; font-size:14px; line-height:20px; white-space:nowrap;"><a href="${e(p.href)}" target="_blank" rel="noopener noreferrer" aria-label="Read: ${e(p.chapter)}" style="font-weight:700; color:${C.deepViolet}; text-decoration:none;">Read&nbsp;&rarr;</a></td>
    </tr></table>
  </td></tr>
</table>`
          )
          .join("")
    ),
    text: [heading, ...list.map((p) => `- ${p.question} ${p.chapter}: ${p.href}`)],
  };
}

/** A last word on a panel of sand. */
export const note = (heading: string, words: string): Block => ({
  html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#faf6f4" style="background-color:#faf6f4; border:1px solid #f2e7dd; border-radius:20px;">
  <tr><td style="padding:20px 24px;">
    <div style="font-family:${SERIF}; font-style:italic; font-size:17px; line-height:24px; color:#794f00;">${e(heading)}</div>
    <div style="padding-top:6px; font-family:${SANS}; font-size:14px; line-height:22px; color:${C.body};">${e(words)}</div>
  </td></tr>
</table>`),
  text: `${heading}. ${words}`,
});

/**
 * Asks for a review on Trustpilot: its logo over five stars, then the button. The stars are all alike
 * and open the button's link, since Trustpilot's form takes no star from an address; one is read out.
 * They share the panel's width, so a phone fits them.
 */
export function review(a: {
  href: string;
  question: string;
  hint: string;
  label: string;
  notes: string[];
}): Block {
  const star = (rest: string) =>
    `<td align="center" bgcolor="${C.card}" style="background-color:${C.card}; border:1px solid ${C.line}; border-radius:12px;"><a href="${e(a.href)}" target="_blank" rel="noopener noreferrer" ${rest} style="display:block; font-family:${SANS}; font-size:28px; line-height:46px; color:#c3bbd8; text-decoration:none;">★</a></td>`;
  const icon = `<img src="${e(picture("icon-trustpilot.png"))}" width="16" height="15" alt="" style="border:0; width:16px; height:15px; vertical-align:-2px;">&nbsp;&nbsp;`;
  return {
    html:
      row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.lilac}" style="background-color:${C.lilac}; border-radius:27px;">
  <tr><td class="panel-pad" align="center" style="padding:28px 24px;">
    <img src="${e(picture("trustpilot.png"))}" width="136" height="33" alt="Trustpilot" style="display:block; border:0; width:136px; height:33px; margin:0 auto;">
    <div style="padding-top:14px; font-family:${SERIF}; font-size:20px; line-height:26px; font-weight:500; color:${C.ink};">${e(a.question)}</div>
    <table role="presentation" align="center" width="272" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:272px; table-layout:fixed; border-collapse:separate; margin:14px auto 0;"><tr>
      ${[`aria-label="${e(a.hint)}"`, ...Array<string>(4).fill('aria-hidden="true" tabindex="-1"')].map(star).join('<td width="8" style="width:8px; font-size:0;">&nbsp;</td>')}
    </tr></table>
    <div style="padding-top:14px; font-family:${SANS}; font-size:13px; line-height:20px; color:${C.muted};">${e(a.hint)}</div>
  </td></tr>
</table>`) +
      button({
        href: a.href,
        label: a.label,
        notes: a.notes.map((words, i) => (i ? "" : icon) + e(words)),
        wide: true,
      }),
    text: [a.question, "", `${a.label}:`, a.href, ...a.notes],
  };
}

/** The test's public page: what a reader passes on to someone else, never their own report's link. */
const TEST_PAGE = `${COMPANY_SITE}/libido-test`;

/**
 * An invitation to pass the test on. `tag` marks the button's link as this email's. The address
 * itself is what a friend gets: no tag, and `ses:no-track` keeps SES from making it a tracking link.
 */
export function invite(a: { heading: string; body: string; tag: (url: string) => string }): Block {
  const address = "Send them this address:";
  return {
    html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.lilac}" style="background-color:${C.lilac}; border-radius:27px;">
  <tr><td class="panel-pad" style="padding:28px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle; padding-right:6px;"><img src="${e(picture("icon-share.png"))}" width="13" height="13" alt="" style="display:block; border:0; width:13px; height:13px;"></td>
      <td style="vertical-align:middle; font-family:${SANS}; font-size:12px; line-height:16px; font-weight:700; color:#5b3fb0;">Share the test</td>
    </tr></table>
    <div style="padding-top:14px; font-family:${SERIF}; font-size:20px; line-height:26px; font-weight:500; letter-spacing:-0.2px; color:${C.ink};">${e(a.heading)}</div>
    <div style="padding-top:14px; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};">${e(a.body)}</div>
    <div style="padding-top:8px; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};">${address}<br><a ses:no-track href="${TEST_PAGE}" target="_blank" rel="noopener noreferrer" style="font-size:14px; color:${C.deepViolet}; text-decoration:underline; word-break:break-word;">${TEST_PAGE.replace("https://", "")}</a></div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;"><tr>
      <td style="border:1.5px solid ${C.violet}; border-radius:9999px; background-color:${C.card};"><a href="${e(a.tag(TEST_PAGE))}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 22px; font-family:${SANS}; font-size:14px; line-height:20px; font-weight:700; color:${C.deepViolet}; text-decoration:none; border-radius:9999px;">See the page they’ll open&nbsp;&rarr;</a></td>
    </tr></table>
  </td></tr>
</table>`),
    text: [a.heading, a.body, `${address} ${TEST_PAGE}`],
  };
}

const PHONE = `<style>
  @media only screen and (max-width: 520px) {
    h1, .big { font-size: 30px !important; line-height: 36px !important; text-wrap: balance; }
    .question { height: auto !important; padding-bottom: 16px !important; }
    .question-top { height: 8px !important; }
    .below { padding-top: 28px !important; }
    .wide { display: none !important; }
  }
</style>`;

/** A narrow screen would split "turn-offs" at its hyphen. In the words only: a picture's address has it too. */
const unsplit = (html: string) =>
  html.replace(/(?<=>[^<>]*)\bturn-o(?:n|ff)s?\b/gi, '<span style="white-space:nowrap;">$&</span>');

export function companyEmail(a: {
  subject: string;
  previewText: string;
  blocks: Block[];
  /** "You get this email because …" */
  reason: string;
  /** For a reader who gets our hints and insights: the footer's way out of them. */
  unsubscribeUrl?: string;
  signedBy?: Sender;
}): KitEmail {
  const sender = a.signedBy ?? SENDER;
  return {
    subject: a.subject,
    html: shell({
      siteUrl: testOrigin(),
      title: a.subject,
      previewText: a.previewText,
      rows: [...a.blocks.map((b) => unsplit(b.html)), signOff(sender)],
      reason: a.reason,
      unsubscribeUrl: a.unsubscribeUrl,
      logo: `<img src="${e(picture("lockup.png"))}" width="148" height="38" alt="Applied Psychometrics" style="display:block; border:0; width:148px; height:38px;">`,
      head: `\n${fontFaces(fileOrigin())}\n${PHONE}`,
    }),
    text: joinText([
      ...a.blocks.map((b) => b.text),
      textFooter(a.reason, a.unsubscribeUrl, sender),
    ]),
  };
}
