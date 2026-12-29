/**
 * SD: €5 off LoveIQ's State of Desire report, for a reader who ticked "Email me a 5€ off code" in the
 * survey (Mark's board of 29 Dec 2026). Who gets it and when: server/stateOfDesire.ts.
 */
import { eur } from "@features/email-journeys/emails/facts";
import { C, SANS, SERIF, e, hiLine, row, type KitEmail } from "@features/email-journeys/emails/kit";
import { DESIRE_SHEET_COPY } from "@features/survey/surveySheetsCopy";
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";
import { REPORTING_TIME_ZONE } from "@shared/time/reporting-day";

import { greetingName } from "./journey";
import { companyEmail, cta, lead, picture, titleAccent, type Block } from "./kit";

/** The price the survey's sheet shows beside the tick, and what €5 off leaves of it. */
const { price: PRICE, titleLead, titleEmphasis, titleEnd, coverLabel } = DESIRE_SHEET_COPY;
const WITH_CODE = eur(Math.round(Number(PRICE.slice(1)) * 100) - 500);

function theReport(): Block {
  const heading = titleLead + titleEmphasis + titleEnd;
  const words =
    "What 2,369 adults told us, including where women and men want the same thing, and where they don’t.";
  return {
    html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.lilac}" style="background-color:${C.lilac}; border-radius:27px;">
  <tr>
    <td width="96" valign="middle" style="width:96px; padding:24px 0 24px 24px;"><img src="${e(picture("state-of-desire.jpg"))}" width="96" height="134" alt="${e(coverLabel)}" style="display:block; border:0; width:96px; height:134px; border-radius:4px; box-shadow:0 10px 18px -10px rgba(107,91,149,0.65);"></td>
    <td valign="middle" style="padding:24px 24px 24px 20px;">
      <div style="font-family:${SERIF}; font-size:21px; line-height:27px; font-weight:500; color:${C.ink};">${e(heading)}</div>
      <div style="padding-top:8px; font-family:${SANS}; font-size:15px; line-height:23px; color:${C.body};">${e(words)}</div>
    </td>
  </tr>
</table>`),
    text: [heading, words],
  };
}

const yourCode = (code: string, until: string): Block => ({
  html: row(`
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fcf9ff" style="background-color:#fcf9ff; border:2px dashed #cdb8f5; border-radius:20px;">
  <tr><td class="panel-pad" align="center" style="padding:22px 24px;">
    <div style="font-family:${SANS}; font-size:12px; line-height:16px; font-weight:700; color:#6b5b95;">Your code</div>
    <div style="padding-top:10px; font-family:ui-monospace,Menlo,Consolas,monospace; font-size:26px; line-height:32px; font-weight:800; letter-spacing:2px; color:${C.ink};">${e(code)}</div>
    <div style="padding-top:10px; font-family:${SANS}; font-size:15px; line-height:22px; color:${C.body};"><del style="color:${C.faint};">${PRICE}</del>&nbsp; <strong style="font-weight:800; color:#2e7d5b;">${WITH_CODE}</strong> with your code &middot; valid until ${e(until)}</div>
  </td></tr>
</table>`),
  text: [`Your code: ${code}`, `${WITH_CODE} instead of ${PRICE}, valid until ${until}`],
});

export function stateOfDesireEmail(a: {
  name: string | null;
  code: string;
  /** The last day the code works, in Berlin. */
  validUntil: Date;
  /** Where the report is sold. */
  shopUrl: string;
  unsubscribeUrl: string;
}): KitEmail {
  const until = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeZone: REPORTING_TIME_ZONE,
  }).format(a.validUntil);
  return companyEmail({
    subject: "What 2,369 adults told us, now €5 off",
    previewText: "You asked for it in the survey. Here’s your code, and the link to the report.",
    blocks: [
      titleAccent("Your €5 off for the\n", "State of Desire 2026", " report", [34, 41]),
      lead(
        `${hiLine(greetingName(a.name))}\nDuring your survey you asked us to send you a code for our State of Desire study. Here it is: €5 off and the link to the report.`
      ),
      theReport(),
      yourCode(a.code, until),
      cta(
        tagEmailLink(a.shopUrl, EMAIL_LINKS.libidoStateOfDesire),
        "Get the report",
        ["Enter your code at checkout. It works once."],
        true
      ),
    ],
    reason: "You get this email because you asked for a State of Desire code during your test.",
    unsubscribeUrl: a.unsubscribeUrl,
  });
}
