/**
 * U3's look inside the full report: the first card of "What turns you on" as a sample reader's report
 * draws it (ui/report/screens/Tiles.tsx), and what else the full report holds. Marked as a sample, and
 * the same for every reader. The report's own sentences are private rows of libido_blueprint_text, so
 * they are named here and read from there. Sizes are the board's (see kit.ts).
 */
import { C, GRADIENT, SANS, e, row } from "@features/email-journeys/emails/kit";

import { resolveText, type ReportTexts } from "../logic/report";
import { CARD, TABLE, caps, gap, lock, picture, plain, rich, sans, serif, type Block } from "./kit";

const ROWS = {
  intro: "C07-INTRO",
  line: "C07-SRC-MIND-MORE",
  studies: ["C07-RES-MIND-1", "C07-RES-MIND-2"],
  tip: "C07-PTR-MIND-TOUCH",
};

/** The reader's own line, which the report puts together from parts (logic/report.ts, `kindText`). */
const STANDS_OUT =
  "**Closeness and touch**, with words a close second. Being held and touched, and hearing that you’re wanted, get you going more than anything else.";

/** Chapters every full report has. The board's third is one that some leave out. */
const ALSO = [
  { title: "What turns you off", body: "Your three turn-offs, next to other people’s" },
  { title: "What’s behind it", body: "Up to four reasons, and what helps with each" },
  { title: "Your next step", body: "One step that fits you" },
  {
    title: "Track your change",
    body: "When to take the test again, with a reminder if you want one",
  },
];

const card = (inner: string) => `
${TABLE} style="border-collapse:separate; ${CARD}">
  <tr><td style="padding:16px 18px;">${inner}</td></tr>
</table>`;
const badge = (inner: string) =>
  `<td width="36" height="36" align="center" bgcolor="${C.lilac}" style="width:36px; height:36px; border-radius:13px; background-color:${C.lilac}; font-family:${SANS}; font-size:15px; line-height:21px; font-weight:800; color:${C.violet};">${inner}</td>`;
const name = (words: string) =>
  `<td style="padding-left:10px; ${serif(17, 21.3, 700)}">${e(words)}</td>`;

const closed = (n: number, words: string) =>
  card(`
${TABLE}><tr>
  ${badge(String(n))}${name(words)}
  <td align="right" style="${sans(12, 17, C.muted)} font-weight:600;">${lock(14, "Locked")}<span class="wide" style="padding-left:6px;">In your full report</span></td>
</tr></table>
${gap(20)}<div style="height:4px; line-height:4px; font-size:0; border-radius:2px; background-color:#ddd0f7; background:linear-gradient(90deg,#f3ecff 0%,#ddd0f7 50%,#bfaaf0 100%);">&nbsp;</div>${gap(6)}`);

export function sampleCard(texts: ReportTexts | undefined): Block {
  const say = (id: string): string => {
    if (!texts?.blocks.has(id)) throw new Error(`libido_blueprint_text has no ${id}`);
    return resolveText("W", texts, id);
  };
  const [intro, line, tip] = [say(ROWS.intro), say(ROWS.line), say(ROWS.tip)];
  const studies = ROWS.studies.map(say);
  const scale = (words: string, align: string, style: string) =>
    `<td width="33%" align="${align}" style="${sans(12, 17, C.faint)}${style}">${words}</td>`;
  const first = card(`
${TABLE}><tr>
  ${badge(`<img src="${e(picture("icon-mind.png"))}" width="22" height="22" alt="" style="display:block; border:0; width:22px; height:22px; margin:0 auto;">`)}${name("Your own mind")}
</tr></table>
${gap(10)}<img src="${e(picture("slider-more.png"))}" width="436" alt="More than average" style="display:block; border:0; width:100%; max-width:436px; height:auto;">${gap(4)}
${TABLE}><tr>
  ${scale("Less", "left", "")}${scale("Average", "center", "")}${scale("More", "right", ` font-weight:700; color:${C.ink};`)}
</tr></table>
<div style="padding:14px 0; ${sans(15, 22.5)}">${rich(line)}</div>
${TABLE}><tr>
  <td width="3" bgcolor="#9d8ad7" style="width:3px; border-radius:3px; background-color:#9d8ad7; font-size:0; line-height:0;">&nbsp;</td>
  <td style="padding-left:12px;">
    <div style="${serif(18, 22, 700)}">What stands out for you</div>
    <div style="padding-top:6px; ${sans(15, 22.5, C.ink)}">${rich(STANDS_OUT)}</div>
  </td>
</tr></table>
${gap(14)}
${TABLE}>${studies
    .map(
      (words, i) => `<tr>
  <td width="15" valign="top" style="width:15px; padding-top:${i ? 16 : 8}px;"><div style="width:5px; height:5px; border-radius:9999px; background-color:${C.violet}; font-size:0; line-height:0;">&nbsp;</div></td>
  <td style="${i ? "padding-top:8px; " : ""}${sans(14, 21)}">${rich(words)}</td>
</tr>`
    )
    .join("")}</table>
${gap(14)}
${TABLE} bgcolor="${C.pink}" style="border-collapse:separate; background-color:${C.pink}; background:${GRADIENT}; border-radius:14px;"><tr><td style="padding:2px;">
  ${TABLE} bgcolor="${C.card}" style="border-collapse:separate; background-color:${C.card}; border-radius:12px;"><tr>
    <td style="padding:12px 16px; ${serif(16, 23, 400)} font-style:italic;">${rich(tip)}</td>
  </tr></table>
</td></tr></table>`);
  return {
    html: row(`
${TABLE} bgcolor="#f6f2fd" style="border-collapse:separate; background-color:#f6f2fd; border:1px solid #ece4fb; border-radius:28px;">
  <tr><td class="panel-pad" style="padding:22px 22px 24px;">
    ${TABLE}><tr>
      <td width="28" style="width:28px;"><img src="${e(picture("mark.png"))}" width="28" height="28" alt="" style="display:block; border:0; width:28px; height:28px;"></td>
      <td style="padding-left:10px; ${sans(13, 18, C.ink)} font-weight:700;">Turn-ons and turn-offs<div style="${sans(12, 17, C.muted)} font-weight:400;">7 of 16</div></td>
      <td align="right" style="font-size:0; line-height:0;"><span style="display:inline-block; padding:4px 10px; border:1px solid #e6dcfa; border-radius:9999px; background-color:${C.card}; ${sans(12, 17, C.linkViolet)} font-weight:700; white-space:nowrap;">Sample report</span></td>
    </tr></table>
    <div style="padding-top:16px; ${serif(26, 30.7, 600)} letter-spacing:-0.3px;">What turns you on</div>
    <div style="padding:6px 0 16px; ${sans(15, 21.75, C.muted)}">${rich(intro)}</div>
    ${first}${gap(16)}${closed(2, "Your second turn-on")}${gap(16)}${closed(3, "Your third turn-on")}
  </td></tr>
</table>
${gap(20)}
${TABLE} style="border-collapse:separate; border:1px solid ${C.line}; border-radius:20px; background-color:${C.card};">
  <tr><td style="padding:18px 22px 8px;">
    <div style="padding-bottom:10px; ${sans(12, 17, C.linkViolet)} font-weight:800; ${caps(0.96)}">Also in your full report</div>
    ${TABLE}>${ALSO.map(
      (a) => `<tr>
      <td style="padding:12px 0; border-top:1px solid #ece8f2; ${sans(15, 21, C.ink)} font-weight:700;">${e(a.title)}<div style="padding-top:2px; ${sans(13, 18, C.muted)} font-weight:400;">${e(a.body)}</div></td>
      <td width="26" align="right" style="width:26px; border-top:1px solid #ece8f2; font-size:0; line-height:0;">${lock(14)}</td>
    </tr>`
    ).join("")}</table>
  </td></tr>
</table>`),
    text: [
      "A card from a sample report:",
      plain(intro),
      `Your own mind: more than average. ${plain(line)}`,
      `What stands out for you: ${plain(STANDS_OUT)}`,
      ...studies.map((words) => `- ${plain(words)}`),
      plain(tip),
      "",
      "Also in your full report: your second and third turn-on, and:",
      ...ALSO.map((a) => `- ${a.title}: ${a.body}`),
    ],
  };
}
