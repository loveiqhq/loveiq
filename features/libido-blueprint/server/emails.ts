/**
 * The Libido Blueprint's three emails: the link once the survey is in, a note once the report is paid
 * (Fatih's "What happens when"), and the retake reminder the report's "Remind me" promises
 * (/api/cron/libido-reminders). Off unless LIBIDO_BLUEPRINT_EMAILS is "true": staging sends real
 * email (Amazon SES, production's account), so a test run must not write to anyone by accident.
 *
 * The private link's token is never stored (only its sha256), so only the first email can carry it.
 * The other two say where that link is.
 */
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";
import { isUndeliverable } from "@shared/emails/suppression";
import { getMailer, sesKeysSet } from "@shared/emails/mailer";
import { EMAIL_FONT, escapeHtml, renderCtaButton, wrapEmailShell } from "@shared/emails/shared";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { COMPANY_SITE } from "@shared/env/company-site";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";
import logger from "@shared/observability/logger";

import { SURVEY_MINUTES } from "../logic/items";

export const libidoEmailsEnabled = (): boolean =>
  process.env.LIBIDO_BLUEPRINT_EMAILS === "true" && sesKeysSet();

/**
 * The sender (Mark, 21 Dec 2026): the one address on its domain that SES may send from. Nobody reads
 * it, so an answer goes to our own inbox (replyTo). Setup: docs/runbooks/SECURITY.md, "DNS
 * email-authentication records".
 */
const FROM = "Applied Psychometrics <hello@appliedpsychometrics.org>";

const P = `margin:0 0 16px 0; font-family:${EMAIL_FONT}; font-size:17px; line-height:1.55; color:#000000;`;
const H1 = `margin:0; font-family:${EMAIL_FONT}; font-size:26px; font-weight:600; line-height:1.35; color:#000000; letter-spacing:-0.3px;`;
const SMALL = `margin:0; font-family:${EMAIL_FONT}; font-size:13px; line-height:1.5; color:#6b6678;`;

/**
 * A name goes into the greeting only when the whole of it reads as a name (letters, spaces, hyphens
 * and apostrophes, up to 40 characters), and then only its first word. The address isn't verified,
 * so a stranger's link or phrase must never travel in our email to someone else ("Hi Your account is
 * suspended…" greets "Hi Your,").
 */
export function greetingName(name: string | null | undefined): string | null {
  const n = name?.trim().replace(/\s+/g, " ") ?? "";
  return /^\p{L}[\p{L}\p{M}' -]{0,39}$/u.test(n) ? n.split(" ")[0]! : null;
}

/** One mailbox however it's written, for the daily cap: lower case, no +tag, Gmail's dots ignored. */
export function mailboxKey(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const base = local.split("+")[0] ?? "";
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  return gmail ? `${base.replaceAll(".", "")}@gmail.com` : `${base}@${domain}`;
}
const hi = (name: string | null) => `Hi ${greetingName(name) ?? "there"},`;
const greeting = (name: string | null) => escapeHtml(hi(name));

function shell(title: string, previewText: string, rows: string) {
  return wrapEmailShell({
    bodyHtml: rows,
    previewText,
    siteUrl: getEmailSiteUrl(),
    title,
    hideBrandHeader: true,
  });
}

/** Where the test lives: on the company's site once live, on the app's own address elsewhere. */
const testOrigin = () => (isProductionSite() ? COMPANY_SITE : getEmailSiteUrl());

/** The line under a main button, for mail apps that block buttons. */
const pasteLink = (url: string) =>
  `<p style="${SMALL}">If the button doesn’t work, paste this link into your browser:<br><a href="${escapeHtml(url)}" style="color:#6b5b95; word-break:break-all;">${escapeHtml(url)}</a></p>`;

export function reportReadyEmail(a: { name: string | null; reportUrl: string }) {
  const { name } = a;
  const reportUrl = tagEmailLink(a.reportUrl, EMAIL_LINKS.libidoReportReady);
  // Discreet on purpose: an inbox list shows the subject to anyone looking at the screen.
  const subject = "Your report is ready";
  const previewText = "Keep this email: its button opens your report on any device.";
  const html = shell(
    subject,
    previewText,
    `<tr><td style="padding:24px 32px 8px;"><h1 style="${H1}">Your report is ready</h1></td></tr>
  <tr><td style="padding:16px 32px 0;">
    <p style="${P}">${greeting(name)}</p>
    <p style="${P}">Thank you for taking the Libido Blueprint. Your first results are free: your profile, how your libido works, where your desire goes, and what may be getting in the way.</p>
    <p style="${P}">The button below opens your report on any device. Keep this email, because it’s your way back to your report.</p>
  </td></tr>
  <tr><td style="padding:8px 32px 16px;">${renderCtaButton({ href: reportUrl, label: "Open your report" })}</td></tr>
  <tr><td style="padding:0 32px 24px;">${pasteLink(reportUrl)}</td></tr>`
  );
  const text = [
    hi(name),
    "",
    "Thank you for taking the Libido Blueprint. Your first results are free: your profile, how your libido works, where your desire goes, and what may be getting in the way.",
    "",
    "This link opens your report on any device. Keep this email, because it’s your way back to your report:",
    reportUrl,
  ].join("\n");
  return { subject, html, text };
}

/**
 * Also the contract's written confirmation (§ 312f BGB). The buyer's right of withdrawal ends only
 * once they have it, with their consent and what they confirmed at checkout (§ 356 (6) no. 2): a
 * new design keeps these two sentences.
 */
export function reportPaidEmail({ name, amountText }: { name: string | null; amountText: string }) {
  const subject = "Your full report is open";
  const previewText = "Payment received. Your full report opens with the same link as before.";
  const order = `Your order: the full report of the Libido Blueprint, ${amountText} with all taxes included. You pay once, and there’s no subscription. The seller is Applied Psychometrics UG (haftungsbeschränkt), Hasenheide 62, 10967 Berlin, Germany.`;
  const consent =
    "At checkout, you asked us to open it straight away, before the 14 days to withdraw were over. You also confirmed that you knew this ends your right of withdrawal.";
  const page = (path: string) => tagEmailLink(COMPANY_SITE + path, EMAIL_LINKS.libidoReportPaid);
  const terms = [
    { label: "terms & conditions", url: page("/terms") },
    { label: "digital content terms", url: page("/subscription-terms") },
  ];
  const html = shell(
    subject,
    previewText,
    `<tr><td style="padding:24px 32px 8px;"><h1 style="${H1}">Payment received. Your full report is open.</h1></td></tr>
  <tr><td style="padding:16px 32px 24px;">
    <p style="${P}">${greeting(name)}</p>
    <p style="${P}">Thank you for your payment of <strong style="font-weight:700;">${escapeHtml(amountText)}</strong>.</p>
    <p style="${P}">Your full report opens with the same link as before: the button in the email we sent when you finished the survey. In this browser, it’s already open.</p>
    <p style="${SMALL}">${escapeHtml(order)}</p>
    <p style="${SMALL} margin-top:8px;">${consent} Our ${terms.map((t) => `<a href="${escapeHtml(t.url)}" style="color:#6b5b95;">${escapeHtml(t.label)}</a>`).join(" and ")} apply.</p>
  </td></tr>`
  );
  const text = [
    hi(name),
    "",
    `Thank you for your payment of ${amountText}.`,
    "",
    "Your full report opens with the same link as before: the button in the email we sent when you finished the survey. In this browser, it’s already open.",
    "",
    order,
    "",
    consent,
    ...terms.map((t) => `Our ${t.label}: ${t.url}`),
  ].join("\n");
  return { subject, html, text };
}

export function retakeReminderEmail({ name }: { name: string | null }) {
  // Discreet, like the first email's: the reader asked for it, but not for others to read it.
  const subject = "You asked us to remind you";
  const previewText = `The day you picked is here. It takes about ${SURVEY_MINUTES} minutes.`;
  const surveyUrl = tagEmailLink(
    `${testOrigin()}/libido-blueprint`,
    EMAIL_LINKS.libidoRetakeReminder
  );
  const asked =
    "When you read your Libido Blueprint report, you asked us to remind you to take the test again. Here’s that reminder.";
  const how = `It takes about ${SURVEY_MINUTES} minutes, and like last time, your first results are free. Answer for how things are now, even if that’s different from before.`;
  const compare =
    "The report you have stays open, so you can put the two side by side. Its link is in the email we sent when you finished the survey.";
  const once = "We send this once, because you asked for it in your report.";
  const html = shell(
    subject,
    previewText,
    `<tr><td style="padding:24px 32px 8px;"><h1 style="${H1}">Ready to see what has changed?</h1></td></tr>
  <tr><td style="padding:16px 32px 0;">
    <p style="${P}">${greeting(name)}</p>
    <p style="${P}">${asked}</p>
    <p style="${P}">${how}</p>
    <p style="${P}">${compare}</p>
  </td></tr>
  <tr><td style="padding:8px 32px 16px;">${renderCtaButton({ href: surveyUrl, label: "Take the test again" })}</td></tr>
  <tr><td style="padding:0 32px 16px;">${pasteLink(surveyUrl)}</td></tr>
  <tr><td style="padding:0 32px 24px;"><p style="${SMALL}">${once}</p></td></tr>`
  );
  const text = [hi(name), "", asked, "", how, surveyUrl, "", compare, "", once].join("\n");
  return { subject, previewText, html, text };
}

async function send(
  template: "libido_report_ready" | "libido_report_paid" | "libido_retake_reminder",
  to: string,
  tpl: { subject: string; html: string; text: string },
  responseId: string
): Promise<boolean> {
  if (!libidoEmailsEnabled()) return false;
  // Transactional, as the reader just asked for it: only a hard bounce or a spam complaint stops
  // it, not an unsubscribe from marketing (shared/emails/suppression.ts says why).
  if (await isUndeliverable(to)) {
    logger.info(
      { template, responseId },
      "libido-blueprint: email not sent, address undeliverable"
    );
    return false;
  }
  const { error } = await getMailer().emails.send(
    {
      from: FROM,
      to,
      replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      tags: [
        { name: "template", value: template },
        { name: "journey", value: "libido_blueprint" },
        { name: "sub", value: responseId },
      ],
    },
    { idempotencyKey: `${template}-${responseId}` }
  );
  if (error) {
    logger.error({ template, responseId, error: error.name }, "libido-blueprint: email not sent");
    return false;
  }
  return true;
}

/** After the survey: the private link. */
export const sendReportReadyEmail = (a: {
  to: string;
  name: string | null;
  reportPath: string;
  responseId: string;
}) =>
  send(
    "libido_report_ready",
    a.to,
    reportReadyEmail({ name: a.name, reportUrl: `${testOrigin()}${a.reportPath}` }),
    a.responseId
  );

/** After the payment: where the full report is. */
export const sendReportPaidEmail = (a: {
  to: string;
  name: string | null;
  amountText: string;
  responseId: string;
}) =>
  send(
    "libido_report_paid",
    a.to,
    reportPaidEmail({ name: a.name, amountText: a.amountText }),
    a.responseId
  );

/** On the day the reader chose: the test again. */
export const sendRetakeReminderEmail = (a: {
  to: string;
  name: string | null;
  responseId: string;
}) => send("libido_retake_reminder", a.to, retakeReminderEmail({ name: a.name }), a.responseId);
