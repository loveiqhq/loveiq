/**
 * Sends the Libido Blueprint's three emails (their words: emails/journey.ts): the link once the
 * survey is in, the confirmation once the report is paid (Fatih's "What happens when"), and the
 * retake reminder the report's "Remind me" promises (/api/cron/libido-reminders). Off unless
 * LIBIDO_BLUEPRINT_EMAILS is "true": staging sends real email (Amazon SES, production's account), so
 * a test run must not write to anyone by accident.
 */
import { isUndeliverable } from "@shared/emails/suppression";
import { getMailer, sesKeysSet } from "@shared/emails/mailer";
import logger from "@shared/observability/logger";

import { reportPaidEmail, reportReadyEmail, retakeReminderEmail } from "../emails/journey";
import { SUPPORT_EMAIL, testOrigin } from "../emails/kit";

export const libidoEmailsEnabled = (): boolean =>
  process.env.LIBIDO_BLUEPRINT_EMAILS === "true" && sesKeysSet();

/**
 * The sender (Mark, 21 Dec 2026): the one address on its domain that SES may send from. Nobody reads
 * it, so an answer goes to our own inbox (replyTo). Setup: docs/runbooks/SECURITY.md, "DNS
 * email-authentication records".
 */
const FROM = "Applied Psychometrics <hello@appliedpsychometrics.org>";

/** One mailbox however it's written, for the daily cap: lower case, no +tag, Gmail's dots ignored. */
export function mailboxKey(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const base = local.split("+")[0] ?? "";
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  return gmail ? `${base.replaceAll(".", "")}@gmail.com` : `${base}@${domain}`;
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
      replyTo: process.env.RESEND_REPLY_TO || SUPPORT_EMAIL,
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

/** After the payment: the full report, and the order. */
export const sendReportPaidEmail = (a: {
  to: string;
  name: string | null;
  amountText: string;
  /** Null for a buyer who isn't the reader, or when the link can't be made again. */
  reportPath: string | null;
  responseId: string;
}) =>
  send(
    "libido_report_paid",
    a.to,
    reportPaidEmail({
      name: a.name,
      amountText: a.amountText,
      reportUrl: a.reportPath && `${testOrigin()}${a.reportPath}`,
    }),
    a.responseId
  );

/** On the day the reader chose: the test again. */
export const sendRetakeReminderEmail = (a: {
  to: string;
  name: string | null;
  responseId: string;
}) => send("libido_retake_reminder", a.to, retakeReminderEmail({ name: a.name }), a.responseId);
