/**
 * The radar's emails, through Amazon SES. Internal mail to colleagues: no unsubscribe, no suppression
 * list. FUNDING_ALERT_TO (Ajna) and FUNDING_TECH_ALERT_TO (Eman's credits) unset means no email
 * for that desk at all (the switch to turn them on).
 */
import { fromAddress, getMailer, sesKeysSet } from "@shared/emails/mailer";

import type { Composed } from "../logic/emails";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * The addresses in FUNDING_ALERT_TO (Ajna's desk) or FUNDING_TECH_ALERT_TO (Eman's), comma-separated;
 * at most three, all real addresses. The setting is named, not passed as a value: an unset one must
 * mean nobody, never fall back to the other desk's people.
 */
export function alertRecipients(
  setting: "FUNDING_ALERT_TO" | "FUNDING_TECH_ALERT_TO" = "FUNDING_ALERT_TO"
): string[] {
  return (process.env[setting] ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => EMAIL.test(s))
    .slice(0, 3);
}

export async function sendFundingEmail(
  email: Composed,
  to: string[] = alertRecipients()
): Promise<string | null> {
  if (!to.length) return null;
  if (!sesKeysSet()) throw new Error("SES_ACCESS_KEY_ID or SES_SECRET_ACCESS_KEY is unset");
  const replyTo = process.env.FUNDING_REPLY_TO?.trim();
  const res = await getMailer().emails.send({
    from: fromAddress(),
    to,
    ...(replyTo && EMAIL.test(replyTo) ? { replyTo } : {}),
    subject: email.subject,
    html: email.html,
    text: email.text,
    tags: [{ name: "template", value: "funding_radar" }],
  });
  if (res.error) throw new Error(res.error.message ?? "resend_error");
  return res.data?.id ?? null;
}
