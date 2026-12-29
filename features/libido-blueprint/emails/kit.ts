/**
 * The Libido Blueprint's look on LoveIQ's email kit (features/email-journeys/emails/kit.ts): Applied
 * Psychometrics' logo, fonts and sign-off, and the blocks only its boards draw (Mark, 29 Dec 2026).
 *
 * An email is a list of blocks, each with its HTML and its plain text, so the two parts can't drift
 * apart. The company's site hands the app only what lies under /libido-blueprint, so the pictures do.
 */
import {
  C,
  SANS,
  SERIF,
  button,
  e,
  gradientEndHeading,
  gradientTextStyle,
  heading,
  joinText,
  paragraphs,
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
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { fontFaces } from "@shared/emails/web-fonts";
import { COMPANY_SITE } from "@shared/env/company-site";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";

/** Where an answer goes: nobody reads the sender's own address. */
export const SUPPORT_EMAIL = "hello@loveiq.org";
const SENDER: Sender = { team: "Your Applied Psychometrics team", support: SUPPORT_EMAIL };

/** Where the test lives: on the company's site once live, on the app's own address elsewhere. */
export const testOrigin = () => (isProductionSite() ? COMPANY_SITE : getEmailSiteUrl());
const picture = (file: string) => `${testOrigin()}/libido-blueprint/images/email/${file}`;

export interface Block {
  html: string;
  /** Left out where the HTML only decorates. */
  text?: string | string[];
}

/** Copy written once for both parts: "**bold**" and line breaks. */
const rich = (copy: string) =>
  e(copy)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replaceAll("\n", "<br>");
const plain = (copy: string) => copy.replaceAll("**", "");

export const title = (words: string): Block => ({ html: heading(words), text: words });
/** On two lines, the second in the buttons' gradient. */
export const titleEnd = (first: string, second: string): Block => ({
  html: gradientEndHeading(first, second, GRADIENT).replace("<span", "<br><span"),
  text: `${first} ${second}`,
});

/** The greeting and the first words. */
export const lead = (copy: string): Block => ({
  html: paragraphs([rich(copy)]),
  text: plain(copy),
});
export const body = (...copy: string[]): Block => ({
  html: paragraphs(copy.map(rich), 16, 26),
  text: copy.map(plain).join("\n\n"),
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

export const cta = (href: string, label: string, notes: string[] = []): Block => ({
  html: button({ href, label, notes: notes.map(e) }),
  text: [`${label}:`, href, ...notes],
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
    body: "What might be behind your desire right now, and what you can stop worrying about.",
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
 * The report's chapters as the paywall's own map lists them for everyone (ui/LibidoSheets.tsx), so
 * the list says nothing about the reader it is sent to.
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

function chapterList(): string {
  const chapter = (name: string, first: boolean) => `
<tr><td style="padding:0 0 3px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${first ? "#e6dcfa" : C.card}; border-radius:8px; background-color:${first ? C.lilac : C.card};"><tr>
    <td height="26" style="height:26px; padding:0 ${first ? 8 : 12}px; font-family:${SANS}; font-size:12px; line-height:16px; font-weight:${first ? 600 : 500}; color:${C.ink};">${first ? `<span style="font-size:8px; color:#a78bfa;">&#9679;</span>&nbsp; ` : ""}${e(name)}</td>
  </tr></table>
</td></tr>`;
  const parts = REPORT_PARTS.map(
    (part, i) =>
      `<tr><td style="padding:${i ? 20 : 11}px 6px 6px; font-family:${SANS}; font-size:11px; line-height:13px; font-weight:700; color:${C.partRed};">${e(part.label)}</td></tr>` +
      part.chapters.map((name, j) => chapter(name, i + j === 0)).join("")
  );
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1.5px solid #e6dcfa; border-radius:18px; background-color:${C.card}; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
  <tr><td style="padding:8px 10px 7px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${parts.join("")}</table>
  </td></tr>
</table>`;
}

/** A heading in the middle of an email, its second line partly in gradient. */
const bigHeading = (first: string, accent: string, after: string) =>
  `<h2 class="big" style="margin:0; text-align:center; font-family:${SERIF}; font-size:38px; line-height:44px; font-weight:400; letter-spacing:-0.4px; color:${C.ink};">${e(first)}<br><span style="${gradientTextStyle("#c167cf")}">${e(accent)}</span>${e(after)}</h2>`;

/** Each question beside the chapters that answer it: its height down to the next one. */
const QUESTIONS: { q: string; more?: string; height: number }[] = [
  {
    q: "Start with how your libido works.",
    more: "Your profile, your turn-on and turn-off dials, and where your desire goes right now.",
    height: 163,
  },
  { q: "What switches your libido on, and what switches it off?", height: 87 },
  { q: "What might be behind it?", height: 62 },
  { q: "What can you stop worrying about?", height: 62 },
  { q: "What’s one next step that fits you?", height: 62 },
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
      ...QUESTIONS.map(({ q, more }) => `- ${q}${more ? ` ${more}` : ""}`),
    ],
  };
}

/** The test's public page: what a reader passes on to someone else, never their own report's link. */
const TEST_PAGE = `${COMPANY_SITE}/libido-test`;

/** An invitation to pass the test on. `tag` marks the button's link as this email's. */
export function invite(a: { heading: string; body: string; tag: (url: string) => string }): Block {
  const address = "Send them this address: ";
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
    <div style="padding-top:8px; font-family:${SANS}; font-size:15px; line-height:24px; color:${C.body};">${address}<strong style="word-break:break-word;">${TEST_PAGE.replace("https://", "")}</strong></div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;"><tr>
      <td style="border:1.5px solid ${C.violet}; border-radius:9999px; background-color:${C.card};"><a href="${e(a.tag(TEST_PAGE))}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 22px; font-family:${SANS}; font-size:14px; line-height:20px; font-weight:700; color:${C.deepViolet}; text-decoration:none; border-radius:9999px;">See the page they’ll open&nbsp;&rarr;</a></td>
    </tr></table>
  </td></tr>
</table>`),
    text: [a.heading, a.body, address + TEST_PAGE],
  };
}

const PHONE = `<style>
  @media only screen and (max-width: 520px) {
    .big { font-size: 30px !important; line-height: 36px !important; }
    .question { height: auto !important; padding-bottom: 16px !important; }
    .question-top { height: 8px !important; }
  }
</style>`;

export function companyEmail(a: {
  subject: string;
  previewText: string;
  blocks: Block[];
  /** "You get this email because …" */
  reason: string;
}): KitEmail {
  return {
    subject: a.subject,
    html: shell({
      siteUrl: testOrigin(),
      title: a.subject,
      previewText: a.previewText,
      rows: [...a.blocks.map((b) => b.html), signOff(SENDER)],
      reason: a.reason,
      logo: `<img src="${e(picture("lockup.png"))}" width="148" height="38" alt="Applied Psychometrics" style="display:block; border:0; width:148px; height:38px;">`,
      head: `\n${fontFaces(testOrigin())}\n${PHONE}`,
    }),
    text: joinText([...a.blocks.map((b) => b.text), textFooter(a.reason, undefined, SENDER)]),
  };
}
