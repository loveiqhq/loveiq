/**
 * Ajna's funding emails, through Resend. Internal mail to a colleague: no unsubscribe, no
 * suppression list; FUNDING_ALERT_TO unset means no email at all (the switch to turn them on).
 */
import { Resend } from "resend";

import type { Composed } from "../logic/emails";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** FUNDING_ALERT_TO, comma-separated; at most three, all real addresses. */
export function alertRecipients(): string[] {
  return (process.env.FUNDING_ALERT_TO ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => EMAIL.test(s))
    .slice(0, 3);
}

export async function sendFundingEmail(email: Composed): Promise<string | null> {
  const to = alertRecipients();
  if (!to.length) return null;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is unset");
  const replyTo = process.env.FUNDING_REPLY_TO?.trim();
  const res = await new Resend(apiKey).emails.send({
    from: process.env.RESEND_FROM || "LoveIQ <hello@send.loveiq.org>",
    to,
    ...(replyTo && EMAIL.test(replyTo) ? { replyTo } : {}),
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
  if (res.error) throw new Error(res.error.message ?? "resend_error");
  return res.data?.id ?? null;
}
