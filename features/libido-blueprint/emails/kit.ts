/**
 * The Libido Blueprint's emails, to the pixel of Mark's boards of 29 Dec 2026 (Eman, 1 Jan 2027): every
 * size, colour and gap below is the board's own. LoveIQ's kit (features/email-journeys/emails/kit.ts) is
 * another design, so only its palette and a few small parts are shared.
 *
 * An email is a list of blocks, each with its HTML and its plain text, so the two parts can't drift
 * apart. The company's site hands the app only what lies under /libido-blueprint, so the pictures do.
 *
 * Gmail shows neither our fonts nor shadows. Gradients are written as `background`, which its Android app
 * reads and `background-image` it doesn't, each after the plain colour every other app falls back on.
 */
import { GUARANTEE_DAYS } from "@features/email-journeys/emails/facts";
import {
  C,
  CARD_TOP,
  GRADIENT,
  SANS,
  badge,
  e,
  joinText,
  row,
  textSteps,
  type KitEmail,
} from "@features/email-journeys/emails/kit";
import { getEmailImageBaseUrl, getEmailSiteUrl } from "@shared/emails/site-url";
import { buildUnsubscribeUrl } from "@shared/emails/unsubscribe-token";
import { fontFaces } from "@shared/emails/web-fonts";
import { COMPANY_SITE } from "@shared/env/company-site";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";

/** Where an answer goes: nobody reads the sender's own address. */
const SUPPORT_EMAIL = "hello@loveiq.org";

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

// ── The boards' type, colours and shapes ─────────────────────────────────────────────────

/**
 * Behind Lora, what runs most like it: Apple's own serif (Safari, iPhone), PT Serif (a Mac's other
 * browsers), then Georgia, whose bold is a tenth wider and breaks lines the boards don't. Georgia also
 * draws a 0 like an o, so a figure on its own goes to Times New Roman first.
 */
const SERIF = "Lora, ui-serif, 'PT Serif', Georgia, 'Times New Roman', serif";
const FIGURES = "Lora, ui-serif, 'PT Serif', 'Times New Roman', Georgia, serif";
export const sans = (size: number, line: number, ink: string = C.body) =>
  `font-family:${SANS}; font-size:${size}px; line-height:${line}px; color:${ink};`;
export const serif = (size: number, line: number, weight: number, ink: string = C.ink) =>
  `font-family:${SERIF}; font-size:${size}px; line-height:${line}px; font-weight:${weight}; color:${ink};`;
/**
 * A small label, in capitals as the boards draw every one. Mark's rule of 14 Dec 2026 wants sentence
 * case; his boards are newer. Should he want the rule here too, this is the one line to change.
 */
export const caps = (spacing: number) => `letter-spacing:${spacing}px; text-transform:uppercase;`;

const ACCENT = "linear-gradient(105deg,#d05976 20%,#c167cf 55%,#8887f6 85%)";
const BIG_ACCENT = "linear-gradient(105deg,#d05976 20.51%,#c167cf 48.14%,#8887f6 79.16%)";
/** The boards' gradients for words, by the class that draws each (GRADIENTS, with the other styles). */
const WORDS = {
  brand: GRADIENT,
  accent: ACCENT,
  big: BIG_ACCENT,
  proof: "linear-gradient(105deg,#fe6839 0%,#d05976 45%,#bf66d9 100%)",
  desire: "linear-gradient(105deg,#bf66d9 0%,#d05976 60%,#fe6839 100%)",
};
/** Attributes for words in a gradient, `solid` where a mail app draws none. */
const inGradient = (gradient: keyof typeof WORDS, solid: string, style = "") =>
  `class="g-${gradient}" style="${style}color:${solid};"`;
const slanted = (gradient: keyof typeof WORDS, solid: string, words: string, style = "") =>
  `<em ${inGradient(gradient, solid, `${style}font-style:italic; `)}>${words}</em>`;

/** #161021 at the boards' 18% and 8%, on white. */
const DONE = "#d5d4d7";
const STEP_RULE = "#edecee";
/** A white card with the boards' faint shadow. */
export const CARD = `background-color:${C.card}; border:1px solid ${C.line}; border-radius:20px; box-shadow:0 2px 5px rgba(20,15,33,0.05);`;
export const LILAC_PANEL = `bgcolor="${C.lilac}" style="background-color:${C.lilac}; border-radius:27px;"`;
export const TABLE = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"`;
/** Around an inline block that has to be as tall as itself: no line of its own, which would add to it. */
export const tight = (inner: string, style = "") =>
  `<div style="${style}font-size:0; line-height:0;">${inner}</div>`;
const INLINE = "display:inline-block; vertical-align:top;";
export const gap = (px: number) =>
  `<div style="height:${px}px; line-height:${px}px; font-size:0;">&nbsp;</div>`;

const circle = (size: number, style: string, content: string) =>
  badge(
    `width:${size}px; height:${size}px; border-radius:9999px; text-align:center; vertical-align:middle; ${style}`,
    content
  );
/**
 * In a ring: a circle on a slightly larger one, since no mail app draws a border in a gradient. It is a hair
 * thinner than it says: an ordinary screen would round 1.5px up on one side and down on the other.
 */
const ringed = (size: number, width: number, ring: string, style: string, content: string) =>
  badge(
    `padding:${width - 0.05}px; border-radius:9999px; ${ring}`,
    circle(Number((size - 2 * width + 0.1).toFixed(1)), style, content)
  );
const BRAND_RING = `background-color:${C.pink}; background:linear-gradient(135deg,#fe6839 0%,#bf66d9 50%,#958ef6 100%);`;
const IN_RING = "background-color:#fcf9ff; color:#3a2a55;";

// ── Words ────────────────────────────────────────────────────────────────────────────────

/**
 * Copy written once for both parts: "**bold**", "^^a size up^^" (I1's board sets one sentence so), line
 * breaks, and "\u00a0" where words stay together.
 */
export const rich = (copy: string) =>
  e(copy)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\^\^([^^]+)\^\^/g, '<span style="font-size:17px;">$1</span>')
    .replaceAll("\n", "<br>");
export const plain = (copy: string) => copy.replace(/\*\*|\^\^/g, "").replaceAll("\u00a0", " ");

/** "\n" is where the board breaks a line, which a phone has no room for. */
const asOnBoard = (html: string) => html.replaceAll("\n", ' <br class="wide">');

/** The boards' 32px under the logo: one less here, its picture is one taller so no letter is cut. */
const heading = (size: number, line: number, html: string) =>
  row(
    `<h1 style="margin:0; ${serif(size, line, 500)} letter-spacing:${-size / 100}px;">${asOnBoard(html)}</h1>`,
    "31px 40px 20px"
  );
export const title = (words: string): Block => ({
  html: heading(32, 38.4, e(words)),
  text: words.replaceAll("\n", " "),
});
/** With some of its words in italics and gradient, and a board's own size. */
export const titleAccent = (
  before: string,
  accent: string,
  after = "",
  [size, line]: [number, number] = [32, 38.4]
): Block => ({
  html: heading(size, line, `${e(before)}${slanted("accent", "#c167cf", e(accent))}${e(after)}`),
  text: (before + accent + after).replaceAll("\n", " "),
});
/** On two lines, the second in the buttons' gradient. */
export const titleEnd = (first: string, second: string): Block => ({
  html: heading(
    32,
    38.4,
    `${e(first)}<br><span ${inGradient("brand", C.pink, "font-weight:600; ")}>${e(second)}</span>`
  ),
  text: `${first} ${second}`,
});

/** Paragraphs of one size, a blank line of it apart, as the boards set them. */
export const paragraphs = (size: number, line: number, copy: string[], after = 28): Block => ({
  html: row(
    copy
      .map(
        (p, i) =>
          `<p style="margin:0${i < copy.length - 1 ? ` 0 ${line}px` : ""}; ${sans(size, line)}">${rich(p)}</p>`
      )
      .join(""),
    `0 40px ${after}px`
  ),
  text: copy.map(plain).join("\n\n"),
});
/** The greeting and the first words. */
export const lead = (...copy: string[]) => paragraphs(17, 27, copy);
export const body = (...copy: string[]) => paragraphs(16, 25.6, copy);
export const aside = (copy: string) => paragraphs(15, 24, [copy]);

const sectionTitle = (words: string) =>
  `<h2 style="margin:0 0 16px; ${serif(20, 24, 500)} letter-spacing:-0.2px;">${e(words)}</h2>`;
/** A heading in the middle of an email, its second line partly in gradient. */
const bigHeading = (first: string, accent: string, after: string) =>
  `<h2 class="big" style="margin:0; text-align:center; ${serif(38, 44, 400)} letter-spacing:-0.38px;">${e(first)}<br><span ${inGradient("big", "#c167cf")}>${e(accent)}</span>${e(after)}</h2>`;

// ── Buttons ──────────────────────────────────────────────────────────────────────────────

/** The arrow after a button's words, at the boards' distance. */
const arrow = (px: number) => `<span style="padding-left:${px}px;">&rarr;</span>`;

/**
 * What the line under a button shows: the link without our tags and its page's part, which only a click
 * needs, and where it may break. Without that, its longest part is too wide for a small phone.
 */
function shown(href: string): string {
  const url = new URL(href);
  for (const key of [...url.searchParams.keys()])
    if (key.startsWith("utm_")) url.searchParams.delete(key);
  url.hash = "";
  return e(url.href.replace(/^https?:\/\/|\/$/g, ""))
    .replaceAll("/", "/<wbr>")
    .replace(/[\w-]{16}(?=[\w-]{8})/g, "$&<wbr>");
}

interface ButtonOptions {
  href: string;
  label: string;
  /** Lines under it, trusted HTML. */
  notes?: string[];
  /** Across the whole card, larger and without the arrow, its notes larger and further apart. */
  wide?: boolean;
  /** Under all of it, trusted HTML. */
  below?: string;
}

/** The gradient pill, its twin in Outlook's own drawing language, the notes and the line to paste. */
function button({ href, label, notes = [], wide = false, below = "" }: ButtonOptions): string {
  const url = e(href);
  const apart = wide ? 14 : 12;
  const note = `margin:${apart}px 0 0; text-align:center; ${wide ? sans(14, 21, C.muted) : sans(13, 20, C.muted)}`;
  const width = wide ? 520 : Math.max(220, Math.round(label.length * 9.4 + 96));
  return row(`
<table role="presentation"${wide ? ' width="100%"' : ""} cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
  <tr>
    <td align="center" bgcolor="${C.violet}" style="border-radius:9999px; background-color:${C.violet}; background:${wide ? "linear-gradient(90deg,#fe6839 0%,#d27aa0 50%,#a78bfa 100%)" : GRADIENT}; box-shadow:0 10px 26px -12px rgba(191,102,217,0.75);">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:${wide ? 58 : 52}px; v-text-anchor:middle; width:${width}px;" arcsize="50%" stroke="f" fillcolor="${C.violet}">
        <w:anchorlock/>
        <center style="color:#ffffff; font-family:Arial, sans-serif; font-size:16px; font-weight:bold;">${e(label)}${wide ? "" : "&nbsp;&rarr;"}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-- -->
      <a class="btn" href="${url}" target="_blank" rel="noopener noreferrer" style="${wide ? "display:block; padding:18px 32px" : "display:inline-block; padding:16px 32px"}; ${wide ? sans(18, 22, "#ffffff") : sans(16, 20, "#ffffff")} font-weight:700; text-decoration:none; border-radius:9999px;">${e(label)}${wide ? "" : arrow(10)}</a>
      <!--<![endif]-->
    </td>
  </tr>
</table>
${notes.map((n) => `<p class="even" style="${note}">${n}</p>`).join("")}<p style="margin:${apart}px auto 0; max-width:440px; text-align:center; ${sans(11, 16, C.faint)} overflow-wrap:anywhere;">Or paste this link into your browser: <a href="${url}" style="color:${C.faint}; text-decoration:underline;">${shown(href)}</a></p>${below}`);
}

/** The main report's guarantee (Mark, 30 Dec 2026). */
export const GUARANTEE = `${GUARANTEE_DAYS}-day money-back guarantee`;

export const cta = (href: string, label: string, notes: string[] = [], wide = false): Block => ({
  // A dot stays with the words before it: no line starts with one.
  html: button({ href, label, notes: notes.map((n) => e(n).replaceAll(" · ", "\u00a0· ")), wide }),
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
    below: `<p style="margin:14px 0 0; text-align:center; ${sans(15, 22)} font-weight:600;"><a href="${e(or.href)}" target="_blank" rel="noopener noreferrer" style="color:${C.body}; text-decoration:underline;">${e(or.label)}</a></p>`,
  }),
  text: [`${main.label}:`, main.href, main.note, "", `${or.label}:`, or.href],
});

// ── The report and what it holds ─────────────────────────────────────────────────────────

/** What happens next, one step after the other. */
export const numbered = (list: string[]): Block => ({
  html: row(`
${TABLE} bgcolor="${C.page}" style="background-color:${C.page}; border-radius:20px;">
  <tr><td class="panel-pad" style="padding:24px;">
    ${TABLE}>${list
      .map(
        (words, i) => `
      <tr>
        <td width="42" valign="top" style="width:42px; padding-top:${i ? 19 : 1}px;">${ringed(28, 1.5, BRAND_RING, `${IN_RING} font-family:${SANS}; font-size:14px; line-height:14px; font-weight:700;`, String(i + 1))}</td>
        <td valign="top" style="padding-top:${i ? 18 : 0}px; ${sans(17, 26, C.ink)}">${e(words)}</td>
      </tr>`
      )
      .join("")}
    </table>
  </td></tr>
</table>`),
  text: list.map((words, i) => `${i + 1}. ${words}`),
});

/** One picture for every reader, of letters that spell nothing: no email carries a result. */
export const hiddenTurnOn = (): Block => ({
  html: row(`
${TABLE} ${LILAC_PANEL}>
  <tr><td class="panel-pad" style="padding:32px 28px;">
    ${TABLE} bgcolor="${C.card}" style="background-color:${C.card}; border-radius:24px; box-shadow:0 20px 80px -24px rgba(255,106,61,0.28);">
      <tr><td class="panel-pad" align="center" style="padding:28px 24px 6px;">
        ${tight(`<span ${inGradient("brand", C.pink, `${INLINE} font-family:${SANS}; font-size:12px; line-height:16px; font-weight:800; ${caps(0.96)} `)}>Your top turn-on</span>`)}
        <img class="still" src="${e(picture("turn-on-hidden.png"))}" width="320" alt="Your top turn-on, shown in your full report" style="display:block; border:0; width:100%; max-width:320px; height:auto; margin:0 auto;">
      </td></tr>
    </table>
  </td></tr>
</table>`),
});

/** A step of "Where you are now": behind the reader, where they stand (the ring), or further on. */
interface Stage {
  look: "done" | "ring" | "plain";
  title: string;
  detail: string;
  /** Wears the chip "Next". */
  next?: boolean;
}

const WHERE = "Where you are now";
const DIGIT = `font-family:${FIGURES}; font-size:16px; line-height:16px; font-weight:600;`;
/** In the boards' own fonts: Apple's serif has a tick too, a thinner one. */
const TICK =
  "font-family:Lora, 'Times New Roman', Georgia, serif; font-size:16px; line-height:16px; font-weight:600;";
const DISC = {
  done: () => circle(36, `${TICK} background-color:${DONE}; color:#ffffff;`, "&#10003;"),
  ring: (n: number) => ringed(36, 2, BRAND_RING, `${IN_RING} ${DIGIT}`, String(n)),
  plain: (n: number) =>
    ringed(
      36,
      1.5,
      `background-color:${DONE};`,
      `background-color:${C.card}; color:${C.muted}; ${DIGIT}`,
      String(n)
    ),
};

export const progress = (list: Stage[]): Block => ({
  html: row(`${sectionTitle(WHERE)}
${TABLE} style="${CARD}">
  <tr><td style="padding:4px 24px;">${list
    .map(
      ({ look, title: name, detail, next }, i) => `
    ${TABLE}><tr>
      <td width="36" style="width:36px; padding:16px 0; border-bottom:1px solid ${STEP_RULE}; vertical-align:middle;">${DISC[look](i + 1)}</td>
      <td style="padding:16px 0 16px 16px; border-bottom:1px solid ${STEP_RULE}; vertical-align:middle;">
        <div style="${sans(15, 22, look === "done" ? DONE : C.ink)} font-weight:700;">${e(name)}</div>
        <div style="padding-top:2px; ${sans(14, 20, look === "done" ? DONE : C.muted)}">${e(detail)}</div>
      </td>${
        next
          ? `
      <td align="right" style="padding:16px 0 16px 16px; border-bottom:1px solid ${STEP_RULE}; vertical-align:middle; white-space:nowrap;">${tight(chip("Next", C.nextBg, C.nextInk))}</td>`
          : ""
      }
    </tr></table>`
    )
    .join("")}
  </td></tr>
</table>`),
  text: textSteps(
    list.map(({ look, next, ...step }) => ({
      ...step,
      state: look === "done" ? "done" : next ? "next" : "todo",
    })),
    WHERE
  ),
});

const chip = (words: string, fill: string, ink: string) =>
  `<span style="${INLINE} padding:4px 10px; border-radius:9999px; background-color:${fill}; ${sans(12, 16, ink)} font-weight:700; white-space:nowrap;">${e(words)}</span>`;

const INSIDE = [
  {
    icon: "icon-archetype.png",
    title: "Your turn-ons and turn-offs",
    body: "The three that switch your libido on, and the three that switch it off.",
  },
  {
    icon: "icon-turn-ons.png",
    title: "What’s behind it",
    body: "What might be behind your desire right now, and what helps with each reason.",
  },
  {
    icon: "icon-partner.png",
    title: "Your next step",
    body: "One next step that fits you, and how to track your change.",
  },
];

/** Three tiles of one height, side by side; under each other on a phone. */
export function inside(): Block {
  const words = "What you’ll find inside";
  const tiles = INSIDE.map(
    (t) => `
<td class="choice" width="131" valign="top" style="width:131px; padding:20px 16px; ${CARD}">
  <img src="${e(picture(t.icon))}" width="40" height="40" alt="" style="display:block; border:0; width:40px; height:40px;">
  <div class="snug" style="padding-top:12px; ${serif(17, 22, 500)}">${e(t.title)}</div>
  <div style="padding-top:12px; ${sans(13, 20, C.muted)}">${e(t.body)}</div>
</td>`
  ).join(
    `<td class="choice-gap" width="12" style="width:12px; font-size:0; line-height:0;">&nbsp;</td>`
  );
  return {
    html: row(`${sectionTitle(words)}
${TABLE} style="border-collapse:separate;"><tr>${tiles}</tr></table>`),
    text: [words, ...INSIDE.map((t) => `- ${t.title}: ${t.body}`)],
  };
}

/**
 * The boards' chapters under Mark's names, the same list for everyone, so it says nothing about the
 * reader it is sent to. His boards name the sample reader's three reasons; here they are counted.
 */
const REPORT_PARTS = [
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
    chapters: [
      "Your turn-ons",
      "Your turn-offs",
      "Your first reason",
      "Your second reason",
      "Your third reason",
    ],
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

/**
 * What a full report adds at most, and holds at most: two pages of turn-ons and turn-offs, up to four
 * reasons (logic/report.ts), the two pages some answers leave out, and the last three. The fewest is
 * seven, so no email names one number (journey-emails.test.ts holds both to the engine).
 */
export const MORE_PAGES = "up to 11 more pages";
const ALL_CHAPTERS = "up to 15 Chapters";
const DEPENDS = "Some chapters depend on your answers.";

const FREE = `<span style="${INLINE} padding:2px 5px; border:1px solid #a6d0c2; border-radius:4px; background-color:${C.card}; ${sans(8.5, 8.5, "#2f7a60")} font-weight:700; ${caps(0.51)}">Free</span>`;
export const lock = (size: number, alt = "") =>
  `<img src="${e(picture("icon-lock.png"))}" width="${size}" height="${size}" alt="${e(alt)}" style="display:inline-block; border:0; width:${size}px; height:${size}px; vertical-align:middle;">`;
const DOT = `<span style="display:inline-block; width:6px; height:6px; margin:0 6px 2px 0; border-radius:9999px; background-color:#a78bfa; font-size:0; line-height:0; vertical-align:middle;"></span>`;

/** The two lists the boards draw: with what is free and what is locked (I2, I3), and the plain tall one beside its questions (U2, C1). */
const LISTS = {
  marked: {
    frame: "border:1px solid #e9e6ee; border-radius:16px;",
    padding: "6px 10px 10px",
    row: 27,
    ink: C.body,
    label: (i: number) => `${i ? 8 : 11}px 5px 5px`,
  },
  tall: {
    frame: "border:1.5px solid #e6dcfa; border-radius:18px;",
    padding: "8px 10px 0",
    row: 28,
    ink: C.ink,
    label: (i: number) => `11px 6px ${i ? 22 : 9}px`,
  },
};

function chapterList(kind: keyof typeof LISTS): string {
  const list = LISTS[kind];
  const chapter = (name: string, first: boolean, free: boolean) => {
    const height = list.row - (first ? 2 : 0);
    return `
<tr><td style="padding:0 0 3px;">
  ${TABLE} style="border-collapse:separate;${first ? ` border:1px solid #e6dcfa; border-radius:8px; background-color:${C.lilac};` : ""}"><tr>
    <td height="${height}" style="height:${height}px; padding:0 0 0 ${first ? 8 : 13}px; ${sans(12, 17, first ? C.ink : list.ink)} font-weight:${first ? 600 : 500};">${first ? DOT : ""}${e(name)}</td>${
      kind === "marked"
        ? `
    <td align="right" style="padding-right:${first ? 8 : 9}px; font-size:0; line-height:0; white-space:nowrap;">${free ? FREE : lock(11)}</td>`
        : ""
    }
  </tr></table>
</td></tr>`;
  };
  return `
${TABLE} ${kind === "tall" ? 'class="tall" height="610" ' : ""}style="${kind === "tall" ? "height:610px; " : ""}border-collapse:separate; ${list.frame} background-color:${C.card}; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
  <tr><td valign="top" style="padding:${list.padding};">
    ${TABLE}>${REPORT_PARTS.map(
      (part, i) =>
        `<tr><td style="padding:${list.label(i)}; ${sans(10, 13, C.partRed)} font-weight:700; ${caps(1)}">${e(part.label)}</td></tr>` +
        part.chapters.map((name, j) => chapter(name, i + j === 0, i === 0)).join("")
    ).join("")}</table>${
      kind === "tall"
        ? `
    <div style="padding:4px 6px 10px; ${sans(11, 15, C.muted)}">${DEPENDS}</div>`
        : ""
    }
  </td></tr>
</table>`;
}

/**
 * The chapters, and beside them what is open now and what the full report adds: in the middle of the
 * list's height, as on the boards, with a line of ours at its foot and as much room at its top.
 */
export function chapterMap(): Block {
  const point = (above: number, mark: string, before: string, strong: string) => `
${tight(mark, `padding-top:${above}px; `)}
<div style="padding-top:8px; ${sans(15, 22)}">${e(before)}<strong style="color:${C.ink};">${e(strong)}</strong>.</div>`;
  const open = ["Open now: ", "your profile and the next three chapters"] as const;
  const more = ["At the price you choose, read ", "every other chapter in full"] as const;
  return {
    html: row(`
${TABLE}>
  <tr>
    <td class="stack" width="266" valign="top" style="width:266px;">${chapterList("marked")}</td>
    <td class="stack below" valign="top" style="padding-left:28px;">
      ${TABLE} class="tall" height="518" style="height:518px;">
        <tr><td class="question-top" height="16" style="height:16px; font-size:0; line-height:0;">&nbsp;</td></tr>
        <tr><td valign="middle">
          <div style="${serif(28, 34, 400)} letter-spacing:-0.28px;">3 Parts,<br><span style="font-size:22px; line-height:30px;">${ALL_CHAPTERS}</span></div>${point(24, FREE, ...open)}${point(20, lock(16), ...more)}
        </td></tr>
        <tr><td class="foot" height="15" valign="bottom" style="height:15px; ${sans(11, 15, C.muted)}">${DEPENDS}</td></tr>
      </table>
    </td>
  </tr>
</table>`),
    text: [
      `Your report: 3 parts, ${ALL_CHAPTERS}`,
      `- ${open.join("")}.`,
      `- ${more.join("")}.`,
      DEPENDS,
    ],
  };
}

/** Each question beside the chapters that answer it: its height is the way to the next one. */
const QUESTIONS: { q: string; more?: string; height: number }[] = [
  {
    q: "Start with how your libido works.",
    more: "Your profile, your turn-on and turn-off dials, and where your desire goes right now.",
    height: 179,
  },
  { q: "What switches your\nlibido on, and what\nswitches it off?", height: 102 },
  { q: "What might be behind it?", height: 179 },
  { q: "What’s one next\nstep that fits you?", height: 105 },
];

/**
 * Four of the boards' five questions, each where its board has it. The fifth, "What can you stop
 * worrying about?", is one that some reports don't answer.
 */
export function questions(): Block {
  return {
    html: row(`
${bigHeading("The questions", "your report", " answers.")}
${gap(32)}
${TABLE}>
  <tr>
    <td class="stack" width="262" valign="top" style="width:262px;">${chapterList("tall")}</td>
    <td class="stack" valign="top">
      ${TABLE}>
        <tr><td class="question-top" height="45" style="height:45px; font-size:0; line-height:0;">&nbsp;</td></tr>${QUESTIONS.map(
          ({ q, more, height }) => `
        <tr>
          <td width="30" valign="top" style="width:30px; padding-top:10px;"><div style="width:18px; height:1.5px; margin-left:6px; background-color:#e8a3b3; font-size:0; line-height:0;">&nbsp;</div></td>
          <td class="question" height="${height}" valign="top" style="height:${height}px;">
            <div style="${serif(19, 25, more ? 600 : 500)}">${asOnBoard(e(q))}</div>${
              more
                ? `
            <div style="padding-top:8px; ${sans(15, 22)} font-weight:300;">${e(more)}</div>`
                : ""
            }
          </td>
        </tr>`
        ).join("")}
      </table>
    </td>
  </tr>
</table>`),
    text: [
      "The questions your report answers",
      ...QUESTIONS.map(({ q, more }) => `- ${q.replaceAll("\n", " ")}${more ? ` ${more}` : ""}`),
      DEPENDS,
    ],
  };
}

const REASONS: { title: string; html: string; body: string }[] = [
  {
    title: `${GUARANTEE}. Zero risk.`,
    html: `<span style="color:#009148;">${GUARANTEE}.</span> <em style="font-weight:400; color:#958ef6;">Zero risk.</em>`,
    body: `Learn what switches your libido on and off, and what might be behind it. If it doesn’t land within ${GUARANTEE_DAYS} days, every cent back, no questions asked.`,
  },
  {
    title: "Your turn-ons and turn-offs, explained.",
    html: `Your turn-ons and turn-offs, <em style="font-weight:400; color:${C.pink};">explained.</em>`,
    body: "The three that switch your libido on, the three that switch it off, and what each one means for you.",
  },
  {
    title: "Built on published research.",
    html: slanted("proof", C.partRed, "Built on published research.", "font-weight:400; "),
    body: "Your report lists the studies it draws on in its last chapter, Sources.",
  },
  {
    title: "Learn what might be behind your desire.",
    html: `Learn ${slanted("desire", C.partRed, "what might be behind your desire.", "font-weight:400; ")}`,
    body: "The reasons that fit your answers, what helps with each, and one next step that fits you.",
  },
];

export const whyUnlock = (): Block => ({
  html: row(
    bigHeading("Why unlock your", "Full Report", "?") +
      REASONS.map(
        (r) => `
${gap(24)}
${TABLE} style="border-collapse:separate; ${CARD}">
  <tr><td class="panel-pad" style="padding:22px 24px;">
    <div style="${serif(23, 30, 600)} letter-spacing:-0.23px;">${r.html}</div>
    <div style="padding-top:10px; ${sans(16, 24)} font-weight:300;">${e(r.body)}</div>
  </td></tr>
</table>`
      ).join("")
  ),
  text: ["Why unlock your full report?", ...REASONS.map((r) => `- ${r.title} ${r.body}`)],
});

/** The lilac panel with the price: the words left, the price right; on a phone under the words. */
const pricePanel = (kicker: string, line: string, from: string) =>
  row(`
${TABLE} ${LILAC_PANEL}>
  <tr><td class="panel-pad" style="padding:24px 28px;">
    ${TABLE}><tr>
      <td class="stack" valign="middle" style="vertical-align:middle; padding-right:20px;">
        ${tight(`<div style="${INLINE}">
          <div ${inGradient("accent", "#c167cf", `font-family:${SANS}; font-size:12px; line-height:17px; font-weight:800; ${caps(1.2)} `)}>${e(kicker)}</div>
          <div style="padding-top:4px; ${sans(15, 22)}">${line}</div>
        </div>`)}
      </td>
      <td class="stack last" valign="middle" align="right" style="vertical-align:middle; text-align:right; white-space:nowrap;">
        ${tight(`<span ${inGradient("accent", "#c167cf", `${INLINE} font-family:${FIGURES}; font-size:26px; line-height:26px; font-weight:600; `)}>from ${e(from)}</span>`)}
        ${tight(chip("You choose the price", "#f0e1de", C.creditInk), "padding-top:6px; ")}
      </td>
    </tr></table>
  </td></tr>
</table>`);

export function offer(from: string): Block {
  const line = `${MORE_PAGES[0]!.toUpperCase()}${MORE_PAGES.slice(1)}, every chapter in full`;
  return {
    html: pricePanel("Your full report", line, from),
    text: `Your full report: ${MORE_PAGES}, every chapter in full, from ${from}. You choose the price.`,
  };
}

/** The same panel in the email that asks instead of selling: its line is the only way to the prices. */
export function stillOpen(from: string, href: string): Block {
  const [kicker, line] = ["If you change your mind", "Your full report, at a price you choose"];
  return {
    html: pricePanel(
      kicker,
      `<a href="${e(href)}" target="_blank" rel="noopener noreferrer" style="color:${C.body}; text-decoration:none;">${e(line)}</a>`,
      from
    ),
    text: [`${kicker}: ${line}, from ${from}.`, href],
  };
}

/** Answers to tap. Label and arrow open the same link, so the whole row does. */
export function answers(list: { label: string; href: string }[]): Block {
  const link = (a: { href: string }, inner: string, padding: string, rest = "") =>
    `<a href="${e(a.href)}" target="_blank" rel="noopener noreferrer"${rest} style="display:block; padding:${padding}; ${sans(15, 22, C.ink)} font-weight:600; text-decoration:none;">${inner}</a>`;
  return {
    html: row(
      list
        .map(
          (a, i) => `
${TABLE} style="${i ? "margin-top:10px; " : ""}border-collapse:separate; border:1.5px solid ${C.line}; border-radius:14px; background-color:${C.card};"><tr>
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
  html: row(`<p style="margin:0; text-align:center; ${sans(14, 22, C.muted)}">${e(words)}</p>`),
  text: words,
});

/** Chapters worth opening next, each with its own link. */
export function picks(
  words: string,
  list: { part: string; question: string; chapter: string; href: string }[]
): Block {
  return {
    html: row(
      sectionTitle(words) +
        list
          .map(
            (p, i) => `
${TABLE} style="${i ? "margin-top:12px; " : ""}border-collapse:separate; ${CARD}">
  <tr><td style="padding:18px 20px;">
    <div style="${sans(11, 15, C.pink)} font-weight:700; ${caps(0.88)}">${e(p.part)}</div>
    <div style="padding-top:6px; ${serif(18, 24, 500)}">${e(p.question)}</div>
    ${TABLE} style="margin-top:6px;"><tr>
      <td style="${sans(13, 18, C.muted)}">${e(p.chapter)}</td>
      <td align="right" style="${sans(14, 19)} white-space:nowrap;"><a href="${e(p.href)}" target="_blank" rel="noopener noreferrer" aria-label="Read: ${e(p.chapter)}" style="font-weight:700; color:${C.deepViolet}; text-decoration:none;">Read&nbsp;&rarr;</a></td>
    </tr></table>
  </td></tr>
</table>`
          )
          .join("")
    ),
    text: [words, ...list.map((p) => `- ${p.question} ${p.chapter}: ${p.href}`)],
  };
}

/** A last word on a panel of sand. */
export const note = (words: string, more: string): Block => ({
  html: row(`
${TABLE} bgcolor="#faf6f4" style="border-collapse:separate; background-color:#faf6f4; border:1px solid #f2e7dd; border-radius:20px;">
  <tr><td style="padding:20px 24px;">
    <div style="${serif(17, 24, 400, "#794f00")} font-style:italic;">${e(words)}</div>
    <div style="padding-top:6px; ${sans(14, 22.4)}">${e(more)}</div>
  </td></tr>
</table>`),
  text: `${words}. ${more}`,
});

/**
 * Asks for a review on Trustpilot: its logo over five stars, then the button. The stars are all alike
 * and open the button's link, since Trustpilot's form takes no star from an address; one is read out.
 */
export function review(a: {
  href: string;
  question: string;
  hint: string;
  label: string;
  note: string;
}): Block {
  const star = (rest: string) =>
    `<td align="center" bgcolor="${C.card}" style="background-color:${C.card}; border:1px solid ${C.line}; border-radius:12px;"><a href="${e(a.href)}" target="_blank" rel="noopener noreferrer" ${rest} style="display:block; font-family:${SANS}; font-size:28px; line-height:48px; color:#c3bbd8; text-decoration:none;">★</a></td>`;
  const icon = `<img src="${e(picture("icon-trustpilot.png"))}" width="16" height="15" alt="" style="border:0; width:16px; height:15px; margin-right:8px; vertical-align:-2px;">`;
  return {
    html:
      row(`
${TABLE} ${LILAC_PANEL}>
  <tr><td class="panel-pad" align="center" style="padding:28px 24px;">
    <img src="${e(picture("trustpilot.png"))}" width="136" height="33" alt="Trustpilot" style="display:block; border:0; width:136px; height:auto; margin:0 auto;">
    <div style="padding-top:14px; ${serif(20, 26, 500)}">${e(a.question)}</div>
    <table role="presentation" align="center" width="282" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:282px; table-layout:fixed; border-collapse:separate; margin:14px auto 0;"><tr>
      ${[`aria-label="${e(a.hint)}"`, ...Array<string>(4).fill('aria-hidden="true" tabindex="-1"')].map(star).join('<td width="8" style="width:8px; font-size:0;">&nbsp;</td>')}
    </tr></table>
    <div style="padding-top:14px; ${sans(13, 20, C.muted)}">${e(a.hint)}</div>
  </td></tr>
</table>`) + button({ href: a.href, label: a.label, notes: [icon + e(a.note)], wide: true }),
    text: [a.question, "", `${a.label}:`, a.href, a.note],
  };
}

/** The test's public page: what a reader passes on to someone else, never their own report's link. */
const TEST_PAGE = `${COMPANY_SITE}/libido-test`;

/** In the board's second line, which its own words leave half empty. */
const HOW = "Send them the page this button opens.";

/**
 * An invitation to pass the test on, where the boards share the report: that is the reader's alone. `tag`
 * marks the button's link as this email's.
 */
export const invite = (a: {
  heading: string;
  body: string;
  tag: (url: string) => string;
}): Block => ({
  html: row(`
${TABLE} ${LILAC_PANEL}>
  <tr><td class="panel-pad" style="padding:28px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle; padding-right:6px;"><img src="${e(picture("icon-share.png"))}" width="12" height="12" alt="" style="display:block; border:0; width:12px; height:12px;"></td>
      <td style="vertical-align:middle; ${sans(10, 13, "#5b3fb0")} font-weight:700; ${caps(1)}">Share the test</td>
    </tr></table>
    <div style="padding-top:14px; ${serif(20, 26, 500)} letter-spacing:-0.2px;">${e(a.heading)}</div>
    <div style="max-width:447px; padding-top:14px; ${sans(15, 24)}">${e(a.body)} ${HOW}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 0;"><tr>
      <td style="border:1.5px solid ${C.violet}; border-radius:9999px; background-color:${C.card};"><a href="${e(a.tag(TEST_PAGE))}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 22px; ${sans(14, 20, C.deepViolet)} font-weight:700; text-decoration:none; border-radius:9999px;">Share the test${arrow(8)}</a></td>
    </tr></table>
  </td></tr>
</table>`),
  text: [a.heading, a.body, `Send them this address: ${TEST_PAGE}`],
});

// ── The frame ────────────────────────────────────────────────────────────────────────────

/** Who signs an email, and the last line above it (none on C5's board). */
export interface SignOff {
  line?: string;
  thanks: string;
  team: string;
  role?: string;
}
const TEAM: SignOff = { thanks: "With kindness,", team: "Your Applied Psychometrics team" };
const HELP = `Something not working? Write to ${SUPPORT_EMAIL} and we’ll sort it out.`;

/** `under`: from the rule to the first words, 32px on the boards of I1, I3 and C1, 24px on the others. */
const signOff = ({ line, thanks, team, role }: SignOff, under: number) =>
  row(
    `
${TABLE}>
  <tr><td style="padding-top:${under}px; border-top:1px solid ${C.line};">${
    line
      ? `
    <p style="margin:0 0 16px; ${sans(15, 24)}">${e(line).replace(SUPPORT_EMAIL, `<a href="mailto:${SUPPORT_EMAIL}" style="color:${C.linkViolet}; font-weight:600; text-decoration:underline;">$&</a>`)}</p>`
      : ""
  }
    <div style="${serif(17, 24, 400, C.body)} font-style:italic;">${e(thanks)}</div>
    <div style="padding-top:2px; ${serif(17, 24, 600)}">${e(team)}</div>${
      role
        ? `
    <div style="padding-top:2px; ${sans(13, 20, C.muted)}">${e(role)}</div>`
        : ""
    }
  </td></tr>
</table>`,
    "0 40px 40px"
  );

const COMPANY = "Applied Psychometrics UG · Berlin";

/**
 * Words in a gradient. The letters go clear to let it through, so a mail app must get both or neither:
 * Outlook draws no gradient and reads no `@supports`. Gmail doesn't read that either, nor -webkit-; it is the
 * one that puts a `u` before the body. A slanted last letter leans out of its own box, where no gradient is:
 * the box is a tenth wider for it, and `pre-wrap` keeps the space at a line's end for the same.
 */
const gradients = (app: string, more: string) =>
  Object.entries(WORDS)
    .map(([name, gradient]) => `${app}.g-${name} { background: ${gradient}; ${more} }`)
    .join("\n  ");
const GRADIENTS = `<style>
  @supports (-webkit-background-clip: text) {
  ${gradients("", "-webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;")}
  em[class] { margin-right: -0.1em; padding-right: 0.1em; white-space: pre-wrap; }
  }
</style>
<style>
  ${gradients("u + .body ", "background-clip: text; color: transparent !important;")}
  u + .body em { padding-right: 0.1em; white-space: pre-wrap; }
</style>`;

/**
 * Each rule for one mail app stands in a block of its own: an app that can't read it drops that block
 * only. Gmail makes a map link of an address (`plain`), lays a Download button over a larger picture
 * (`still`), and on a Mac its letters are wider than ours (`snug`, where a title would break). The last one
 * keeps an iPhone from turning dates and addresses into blue links.
 */
const STYLES = `<style>
  @media only screen and (max-width: 520px) {
    h1, .big { font-size: 30px !important; line-height: 36px !important; text-wrap: balance; }
    .px { padding-left: 24px !important; padding-right: 24px !important; }
    .panel-pad { padding-left: 16px !important; padding-right: 16px !important; }
    .btn { padding: 14px 22px !important; }
    .stack { display: block !important; width: 100% !important; padding: 0 0 12px 0 !important; box-sizing: border-box; }
    .last { padding-bottom: 0 !important; text-align: left !important; }
    .cover { display: block !important; width: auto !important; padding: 24px 16px 0 !important; }
    .beside { display: block !important; width: auto !important; padding: 16px 16px 24px !important; }
    .below { padding-top: 12px !important; }
    .choice { display: block !important; width: 100% !important; box-sizing: border-box; }
    .choice-gap { display: block !important; width: 100% !important; height: 12px !important; }
    .tall { height: auto !important; }
    .question { height: auto !important; padding-bottom: 16px !important; }
    .question-top { height: 8px !important; }
    .foot { padding-top: 16px !important; }
    .wide { display: none !important; }
    .even { text-wrap: balance; }
    .whole { white-space: nowrap !important; }
  }
</style>
${GRADIENTS}
<style>
  u + .body .plain a { color: inherit !important; text-decoration: none !important; }
  u + .body .still + div { display: none !important; }
  u + .body .snug { letter-spacing: -0.25px; }
</style>
<style>
  a[x-apple-data-detectors] { color: inherit !important; font: inherit !important; text-decoration: none !important; }
</style>`;

/** The card on its page, and the company's lines under it. */
function frame(a: { title: string; previewText: string; rows: string[]; under: string }): string {
  // Padded, so the email's first words never trail into the preview.
  const pad = "&#8199;&#65279;&#847; ".repeat(60);
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${e(a.title)}</title>
<!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
${fontFaces(fileOrigin())}
${STYLES}
</head>
<body class="body" style="margin:0; padding:0; background-color:${C.page}; -webkit-text-size-adjust:100%;">
<div style="display:none; max-height:0; max-width:0; overflow:hidden; opacity:0; mso-hide:all; font-size:1px; line-height:1px; color:${C.page};">${e(a.previewText)}${pad}</div>
${TABLE} bgcolor="${C.page}" style="background-color:${C.page};">
  <tr>
    <td align="center" style="padding:24px 12px 32px;">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      ${TABLE} bgcolor="${C.card}" style="max-width:600px; background-color:${C.card}; border-radius:24px; overflow:hidden; box-shadow:0 22px 54px -20px rgba(103,60,120,0.3);">
        <tr><td height="4" bgcolor="${C.violet}" style="height:4px; font-size:0; line-height:0; background-color:${C.violet}; background:${GRADIENT};">&nbsp;</td></tr>
        ${CARD_TOP}
        <tr><td class="px" style="padding:28px 40px 0;"><img src="${e(picture("lockup.png"))}" width="147" height="34" alt="Applied Psychometrics" style="display:block; border:0; width:147px; height:34px;"></td></tr>
        ${a.rows.join("\n")}
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
      ${TABLE} style="max-width:600px;">
        <tr><td class="px even" align="center" style="padding:24px 40px 0; text-align:center; ${sans(12, 18, C.muted)}">
          ${a.under}
        </td></tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/**
 * A narrow screen would split "turn-offs" and the guarantee at their hyphens: `whole` keeps each on one
 * line there. In the words only: a picture's address has them too.
 */
const unsplit = (html: string) =>
  html.replace(
    new RegExp(`(?<=>[^<>]*)(\\bturn-o(?:n|ff)s?\\b|${GUARANTEE}(?!\\.))`, "gi"),
    '<span class="whole">$&</span>'
  );

export function companyEmail(a: {
  subject: string;
  previewText: string;
  blocks: Block[];
  /** "You get this email because …" */
  reason: string;
  /** The footer's way out of our follow-ups, for whoever gets them. */
  unsubscribeUrl?: string;
  signedBy?: SignOff;
  /** Under the sign-off's rule: 24px, or 32px where the board has it. */
  under?: number;
  /** What has to be said and nobody comes for, below the card. `text` where a link needs its address written out. */
  terms?: { html: string[]; text: string[] };
}): KitEmail {
  const signed = { line: HELP, ...TEAM, ...a.signedBy };
  const footer = [
    ...(a.terms
      ? [
          `<div style="padding-bottom:24px; text-align:left;">${a.terms.html.map((line, i) => `<p style="margin:${i ? "8px" : "0"} 0 0; ${sans(12, 18, C.muted)}">${line}</p>`).join("")}</div>`,
        ]
      : []),
    `<div style="font-weight:600; color:${C.body};">${COMPANY}</div>`,
    ...[
      "A science-led psychometric research and insights platform",
      e(a.reason),
      a.unsubscribeUrl
        ? `<a href="${e(a.unsubscribeUrl)}" style="color:${C.muted}; text-decoration:underline;">Unsubscribe from these emails</a>`
        : "",
    ]
      .filter(Boolean)
      .map((line) => `<div style="padding-top:6px;">${line}</div>`),
  ].join("\n          ");
  return {
    subject: a.subject,
    html: frame({
      title: a.subject,
      previewText: a.previewText,
      rows: [...a.blocks.map((b) => unsplit(b.html)), signOff(signed, a.under ?? 24)],
      under: footer,
    }),
    text: joinText([
      ...a.blocks.map((b) => b.text),
      a.terms?.text.join("\n\n"),
      [
        ...(signed.line
          ? [
              signed.line.replace(
                HELP,
                `Questions? Reply to this email or write to ${SUPPORT_EMAIL}.`
              ),
              "",
            ]
          : []),
        signed.thanks,
        signed.team,
        ...(signed.role ? [signed.role] : []),
        "",
        "-- ",
        COMPANY,
        a.reason,
        ...(a.unsubscribeUrl ? [`Unsubscribe: ${a.unsubscribeUrl}`] : []),
      ],
    ]),
  };
}
