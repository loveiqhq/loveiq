/**
 * Sends the Libido Blueprint's three emails (their words: emails/journey.ts): the link once the
 * survey is in, the confirmation once the report is paid (Fatih's "What happens when"), and the
 * retake reminder the report's "Remind me" promises (/api/cron/libido-reminders). The follow-ups:
 * server/journey.ts. Off unless LIBIDO_BLUEPRINT_EMAILS is "true": staging sends real email (Amazon
 * SES, production's account), so a test run must not write to anyone by accident.
 */
import type { KitEmail } from "@features/email-journeys/emails/kit";
import {
  claimSend,
  sendKitEmail,
  settleClaim,
  type SendSpec,
} from "@features/email-journeys/server/send";
import { isUndeliverable } from "@shared/emails/suppression";
import { getMailer, sesKeysSet } from "@shared/emails/mailer";
import { checkRateLimit } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

import { reportPaidEmail, reportReadyEmail, retakeReminderEmail } from "../emails/journey";
import { testOrigin, unsubscribeUrl } from "../emails/kit";
import { hashToken, sendTarget } from "./store";

export const libidoEmailsEnabled = (): boolean =>
  process.env.LIBIDO_BLUEPRINT_EMAILS === "true" && sesKeysSet();

/**
 * The sender (Mark, 21 Dec 2026): the one address on its domain that SES may send from. Nobody reads
 * it, so an answer goes to our own inbox (replyTo). Setup: docs/runbooks/SECURITY.md, "DNS
 * email-authentication records".
 */
export const FROM = "Applied Psychometrics <hello@appliedpsychometrics.org>";
/** U4 is Mark's and Marcus's own invitation, from the same address. */
export const FROM_FOUNDERS = `Mark and Marcus from ${FROM}`;

/** What every email about a report carries: who writes, and whose report it is for the opens. */
export const asCompany = (responseId: string, from = FROM): Pick<SendSpec, "from" | "tags"> => ({
  from,
  tags: [
    { name: "journey", value: "libido_blueprint" },
    { name: "sub", value: responseId },
  ],
});

/** One mailbox however it's written, for the daily cap: lower case, no +tag, Gmail's dots ignored. */
export function mailboxKey(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const base = local.split("+")[0] ?? "";
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  return gmail ? `${base.replaceAll(".", "")}@gmail.com` : `${base}@${domain}`;
}

/** Three a day to one mailbox, whatever the IP: nobody checks an address, so it may be anyone's. */
export const mailboxHasRoom = async (email: string, bucket: string): Promise<boolean> =>
  (
    await checkRateLimit(hashToken(mailboxKey(email)), {
      bucket,
      limit: 3,
      windowMs: 24 * 60 * 60 * 1000,
    })
  ).allowed;
/** The follow-ups' own three: no reader's times ever come to more in a day. */
export const FOLLOW_UPS_TO = "libido-blueprint-follow-up-to";

async function send(
  template: "libido_report_ready" | "libido_report_paid" | "libido_retake_reminder",
  to: string,
  email: KitEmail,
  responseId: string,
  whose: "reader" | "payer" = "reader"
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
  // Noted for AP's count only: they asked for this one, so it goes whatever our record says.
  const noted = await claimSend({
    emailKey: template,
    target: sendTarget(responseId, whose),
  }).catch(() => null);
  const result = await sendKitEmail(getMailer(), {
    to,
    email,
    stage: template,
    ...asCompany(responseId),
  });
  if (noted !== null) await settleClaim(noted, result);
  if (!result.sent)
    logger.error(
      { template, responseId, error: result.reason },
      "libido-blueprint: email not sent"
    );
  return result.sent;
}

/** After the survey: the private link. */
export const sendReportReadyEmail = (a: {
  to: string;
  name: string | null;
  reportPath: string;
  responseId: string;
  /** They said yes to our hints and insights, so it shows how to stop those. */
  hints: boolean;
}) =>
  send(
    "libido_report_ready",
    a.to,
    reportReadyEmail({
      name: a.name,
      reportUrl: `${testOrigin()}${a.reportPath}`,
      unsubscribeUrl: a.hints ? unsubscribeUrl(a.to, "libido_report_ready") : undefined,
    }),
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
  hints: boolean;
  /** The copy to a buyer who isn't the reader. */
  payer?: boolean;
}) =>
  send(
    "libido_report_paid",
    a.to,
    reportPaidEmail({
      name: a.name,
      amountText: a.amountText,
      reportUrl: a.reportPath && `${testOrigin()}${a.reportPath}`,
      unsubscribeUrl: a.hints ? unsubscribeUrl(a.to, "libido_report_paid") : undefined,
    }),
    a.responseId,
    a.payer ? "payer" : "reader"
  );

/** On the day the reader chose: the test again. */
export const sendRetakeReminderEmail = (a: {
  to: string;
  name: string | null;
  responseId: string;
}) => send("libido_retake_reminder", a.to, retakeReminderEmail({ name: a.name }), a.responseId);
