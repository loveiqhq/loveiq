/**
 * The Libido Blueprint's two emails (Fatih's "What happens when": survey sent in → an email with the
 * link; paid → an email too). Off unless LIBIDO_BLUEPRINT_EMAILS is "true": staging sends real email
 * (Amazon SES, production's account), so a test run must not write to anyone by accident.
 *
 * The private link's token is never stored (only its sha256), so only the first email can carry it.
 * The paid email says where that link is.
 */
import { isUndeliverable } from "@shared/emails/suppression";
import { getMailer, sesKeysSet } from "@shared/emails/mailer";
import { EMAIL_FONT, escapeHtml, renderCtaButton, wrapEmailShell } from "@shared/emails/shared";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import logger from "@shared/observability/logger";

export const libidoEmailsEnabled = (): boolean =>
  process.env.LIBIDO_BLUEPRINT_EMAILS === "true" && sesKeysSet();

/**
 * The sender. Amazon SES sends only from @loveiq.org addresses; an Applied Psychometrics address is
 * still to be set up (Fatih's "Before the switch goes on"), so the name says who it is from.
 */
const from = () => process.env.LIBIDO_BLUEPRINT_FROM || "Applied Psychometrics <hello@loveiq.org>";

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

export function reportReadyEmail({ name, reportUrl }: { name: string | null; reportUrl: string }) {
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
  <tr><td style="padding:0 32px 24px;"><p style="${SMALL}">If the button doesn’t work, paste this link into your browser:<br><a href="${escapeHtml(reportUrl)}" style="color:#6b5b95; word-break:break-all;">${escapeHtml(reportUrl)}</a></p></td></tr>`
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

export function reportPaidEmail({ name, amountText }: { name: string | null; amountText: string }) {
  const subject = "Your full report is open";
  const previewText = "Payment received. Your full report opens with the same link as before.";
  const html = shell(
    subject,
    previewText,
    `<tr><td style="padding:24px 32px 8px;"><h1 style="${H1}">Payment received. Your full report is open.</h1></td></tr>
  <tr><td style="padding:16px 32px 24px;">
    <p style="${P}">${greeting(name)}</p>
    <p style="${P}">Thank you for your payment of <strong style="font-weight:700;">${escapeHtml(amountText)}</strong>.</p>
    <p style="${P}">Your full report opens with the same link as before: the button in the email we sent when you finished the survey. In this browser, it’s already open.</p>
  </td></tr>`
  );
  const text = [
    hi(name),
    "",
    `Thank you for your payment of ${amountText}.`,
    "",
    "Your full report opens with the same link as before: the button in the email we sent when you finished the survey. In this browser, it’s already open.",
  ].join("\n");
  return { subject, html, text };
}

async function send(
  template: "libido_report_ready" | "libido_report_paid",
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
      from: from(),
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

/** After the survey: the private link. `origin` is the site the reader is on. */
export const sendReportReadyEmail = (a: {
  to: string;
  name: string | null;
  origin: string;
  reportPath: string;
  responseId: string;
}) =>
  send(
    "libido_report_ready",
    a.to,
    reportReadyEmail({ name: a.name, reportUrl: `${a.origin}${a.reportPath}` }),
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
