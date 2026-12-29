/**
 * U3's look inside the full report: the first card of "What turns you on" as a sample reader's report
 * draws it (ui/report/screens/Tiles.tsx), and what else the full report holds. Marked as a sample, and
 * the same for every reader. The report's own sentences are private rows of libido_blueprint_text, so
 * they are named here and read from there.
 */
import { C, GRADIENT, SANS, SERIF, e, row } from "@features/email-journeys/emails/kit";

import { resolveText, type ReportTexts } from "../logic/report";
import { lock, picture, plain, rich, type Block } from "./kit";

const ROWS = {
  intro: "C07-INTRO",
  line: "C07-SRC-MIND-MORE",
  studies: ["C07-RES-MIND-1", "C07-RES-MIND-2"],
  tip: "C07-PTR-MIND-TOUCH",
};

/** The reader's own line, which the report puts together from parts (logic/report.ts, `kindText`). */
const STANDS_OUT =
  "**Closeness and touch**, with words a close second. Being held and touched, and hearing that you’re wanted, get you going more than anything else.";

const ALSO = [
  { title: "What turns you off", body: "Your three turn-offs, and what each one means for you" },
  {
    title: "What’s behind it",
    body: "The reasons that fit your answers, and what helps with each",
  },
  { title: "What you can stop worrying about", body: "What your answers don’t point to" },
  { title: "Your next step", body: "One step that fits you" },
];

const gap = (px: number) =>
  `<div style="height:${px}px; line-height:${px}px; font-size:0;">&nbsp;</div>`;
const card = (inner: string) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="background-color:${C.card}; border:1px solid ${C.line}; border-radius:20px; box-shadow:0 2px 5px rgba(20,15,33,0.05);">
  <tr><td style="padding:16px 18px;">${inner}</td></tr>
</table>`;
const badge = (inner: string) =>
  `<td width="36" height="36" align="center" bgcolor="${C.lilac}" style="width:36px; height:36px; border-radius:13px; background-color:${C.lilac}; font-family:${SANS}; font-size:15px; line-height:20px; font-weight:800; color:${C.violet};">${inner}</td>`;
const name = (words: string) =>
  `<td style="padding-left:10px; font-family:${SERIF}; font-size:17px; line-height:22px; font-weight:700; color:${C.ink};">${e(words)}</td>`;
const track = (from: string, to: string) =>
  `<div style="height:4px; line-height:4px; font-size:0; border-radius:2px; background-color:#ddd0f7; background-image:linear-gradient(90deg,${from} 0%,${to} 100%);">&nbsp;</div>`;

const closed = (n: number, words: string) =>
  card(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  ${badge(String(n))}${name(words)}
  <td align="right" style="font-family:${SANS}; font-size:12px; line-height:16px; font-weight:600; color:${C.muted};">${lock(14, "Locked")}<span class="wide">&nbsp; In your full report</span></td>
</tr></table>
${gap(20)}${track(C.lilac, "#bfaaf0")}${gap(6)}`);

export function sampleCard(texts: ReportTexts | undefined): Block {
  const say = (id: string): string => {
    if (!texts?.blocks.has(id)) throw new Error(`libido_blueprint_text has no ${id}`);
    return resolveText("W", texts, id);
  };
  const [intro, line, tip] = [say(ROWS.intro), say(ROWS.line), say(ROWS.tip)];
  const studies = ROWS.studies.map(say);
  const text = (px: number, words: string, ink: string = C.body) =>
    `<div style="font-family:${SANS}; font-size:${px}px; line-height:${Math.round(px * 1.5)}px; color:${ink};">${rich(words)}</div>`;
  const scale = (words: string, align: string, style = `color:${C.faint};`) =>
    `<td width="33%" align="${align}" style="font-family:${SANS}; font-size:12px; line-height:16px; ${style}">${words}</td>`;
  const first = card(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  ${badge(`<img src="${e(picture("icon-mind.png"))}" width="22" height="22" alt="" style="display:block; border:0; width:22px; height:22px; margin:0 auto;">`)}${name("Your own mind")}
</tr></table>
${gap(10)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  <td style="vertical-align:middle;">${track(C.lilac, "#c6b3f2")}</td>
  <td width="24" style="width:24px; vertical-align:middle;"><div style="width:11px; height:11px; margin:0 auto; border:2.5px solid ${C.card}; border-radius:9999px; background-color:${C.violet}; box-shadow:0 0 0 4px #e7e0f5; font-size:0; line-height:0;">&nbsp;</div></td>
  <td width="14" style="width:14px; vertical-align:middle;">${track("#c6b3f2", "#bfaaf0")}</td>
</tr></table>
${gap(4)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  ${scale("Less", "left")}${scale("Average", "center")}${scale("More", "right", `font-weight:700; color:${C.ink};`)}
</tr></table>
${gap(14)}${text(15, line)}${gap(14)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  <td width="3" bgcolor="#9d8ad7" style="width:3px; border-radius:3px; background-color:#9d8ad7; font-size:0; line-height:0;">&nbsp;</td>
  <td style="padding-left:12px;">
    <div style="padding-bottom:6px; font-family:${SERIF}; font-size:18px; line-height:22px; font-weight:700; color:${C.ink};">What stands out for you</div>
    ${text(15, STANDS_OUT, C.ink)}
  </td>
</tr></table>
${gap(6)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${studies
    .map(
      (s) => `<tr>
  <td width="15" valign="top" style="width:15px; padding-top:8px; font-family:${SANS}; font-size:7px; line-height:21px; color:${C.violet};">&#9679;</td>
  <td style="padding-top:8px;">${text(14, s)}</td>
</tr>`
    )
    .join("")}</table>
${gap(14)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.pink}" style="background-color:${C.pink}; background-image:${GRADIENT}; border-radius:14px;"><tr><td style="padding:2px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="background-color:${C.card}; border-radius:12px;"><tr>
    <td style="padding:12px 16px; font-family:${SERIF}; font-style:italic; font-size:16px; line-height:23px; color:${C.ink};">${rich(tip)}</td>
  </tr></table>
</td></tr></table>`);
  return {
    html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f6f2fd" style="background-color:#f6f2fd; border:1px solid #ece4fb; border-radius:28px;">
  <tr><td class="panel-pad" style="padding:22px 22px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="28" style="width:28px;"><img src="${e(picture("mark.png"))}" width="28" height="28" alt="" style="display:block; border:0; width:28px; height:28px;"></td>
      <td style="padding-left:10px; font-family:${SANS}; font-size:13px; line-height:18px; font-weight:700; color:${C.ink};">Turn-ons and turn-offs<div style="font-size:12px; line-height:16px; font-weight:400; color:${C.muted};">7 of 16</div></td>
      <td align="right"><span style="display:inline-block; padding:4px 10px; border:1px solid #e6dcfa; border-radius:9999px; background-color:${C.card}; font-family:${SANS}; font-size:12px; line-height:16px; font-weight:700; white-space:nowrap; color:${C.linkViolet};">Sample report</span></td>
    </tr></table>
    <div style="padding-top:16px; font-family:${SERIF}; font-size:26px; line-height:31px; font-weight:600; letter-spacing:-0.3px; color:${C.ink};">What turns you on</div>
    <div style="padding:6px 0 16px; font-family:${SANS}; font-size:15px; line-height:22px; color:${C.muted};">${rich(intro)}</div>
    ${first}${gap(16)}${closed(2, "Your second turn-on")}${gap(16)}${closed(3, "Your third turn-on")}
  </td></tr>
</table>
${gap(20)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line}; border-radius:20px; background-color:${C.card};">
  <tr><td style="padding:18px 22px 8px;">
    <div style="padding-bottom:10px; font-family:${SANS}; font-size:12px; line-height:16px; font-weight:800; color:${C.linkViolet};">Also in your full report</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${ALSO.map(
      (a) => `<tr>
      <td style="padding:12px 0; border-top:1px solid #ece8f2; font-family:${SANS}; font-size:15px; line-height:20px; font-weight:700; color:${C.ink};">${e(a.title)}<div style="padding-top:2px; font-size:13px; line-height:18px; font-weight:400; color:${C.muted};">${e(a.body)}</div></td>
      <td width="26" align="right" style="width:26px; border-top:1px solid #ece8f2;">${lock(14)}</td>
    </tr>`
    ).join("")}</table>
  </td></tr>
</table>`),
    text: [
      "A card from a sample report:",
      plain(intro),
      `Your own mind: more than average. ${plain(line)}`,
      `What stands out for you: ${plain(STANDS_OUT)}`,
      ...studies.map((s) => `- ${plain(s)}`),
      plain(tip),
      "",
      "Also in your full report: your second and third turn-on, and:",
      ...ALSO.map((a) => `- ${a.title}: ${a.body}`),
    ],
  };
}
