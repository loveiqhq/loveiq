/**
 * Amazon SES's email events reach /api/ses/webhook through SNS. This checks that an SNS message
 * really is SNS's (its signature, against a certificate fetched from SNS's own host), and maps an SES
 * event into the shape the shared handler takes (shared/emails/events.ts).
 */
import { createVerify, X509Certificate } from "node:crypto";
import type { EmailEvent } from "@shared/emails/events";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";

export interface SnsMessage {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation";
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: "1" | "2";
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  SubscribeURL?: string;
  Token?: string;
}

/**
 * An https address on SNS's own host for the topic's region (sns.<region>.amazonaws.com, the
 * region read from the topic's ARN), else null: the only place a certificate or a confirmation is
 * fetched from. The exact host, never a pattern: an S3 bucket named "sns" answers on
 * sns.s3-website-<region>.amazonaws.com and sns.s3-accelerate.amazonaws.com, and its owner could
 * serve a certificate there and sign forged events.
 */
export function snsUrl(raw: string, topicArn: string): URL | null {
  const region = topicArn.split(":")[3] ?? "";
  try {
    const url = new URL(raw);
    return /^[a-z]{2}-[a-z-]+-\d+$/.test(region) &&
      url.protocol === "https:" &&
      url.host === `sns.${region}.amazonaws.com`
      ? url
      : null;
  } catch {
    return null;
  }
}

/** Where SNS keeps its signing certificates on that host. */
const CERT_PATH = /^\/SimpleNotificationService-[0-9a-f]+\.pem$/;

/** The fields SNS signs, in its order. A notification's Subject only when it has one. */
const SIGNED: Record<SnsMessage["Type"], Array<keyof SnsMessage>> = {
  Notification: ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"],
  SubscriptionConfirmation: [
    "Message",
    "MessageId",
    "SubscribeURL",
    "Timestamp",
    "Token",
    "TopicArn",
    "Type",
  ],
  UnsubscribeConfirmation: [
    "Message",
    "MessageId",
    "SubscribeURL",
    "Timestamp",
    "Token",
    "TopicArn",
    "Type",
  ],
};

/** SNS's signing certificates by address: a handful, rotated rarely. Only good ones are kept. */
const certs = new Map<string, X509Certificate>();

async function signingCert(url: string): Promise<X509Certificate> {
  const known = certs.get(url);
  if (known) return known;
  const res = await fetchWithTimeout(url, { timeoutMs: 5000 });
  if (!res.ok) throw new Error(`SNS signing certificate: HTTP ${res.status}`);
  const cert = new X509Certificate(await res.text());
  certs.set(url, cert);
  return cert;
}

/**
 * Whether SNS signed this message: SignatureVersion 1 is SHA1withRSA and 2 SHA256withRSA, over
 * the signed fields as "name\nvalue\n" pairs, checked with the certificate at SigningCertURL,
 * which must be https://sns.<the topic's region>.amazonaws.com/SimpleNotificationService-<hex>.pem
 * exactly. Throws when the certificate can't be fetched (worth SNS retrying); false otherwise.
 */
export async function verifySnsSignature(m: SnsMessage): Promise<boolean> {
  const certUrl = snsUrl(m.SigningCertURL, m.TopicArn);
  if (!certUrl || !CERT_PATH.test(certUrl.pathname) || certUrl.search) return false;
  let signed = "";
  for (const field of SIGNED[m.Type]) {
    const value = m[field];
    if (value === undefined && field === "Subject") continue;
    if (typeof value !== "string") return false;
    signed += `${field}\n${value}\n`;
  }
  const cert = await signingCert(m.SigningCertURL);
  return createVerify(m.SignatureVersion === "1" ? "RSA-SHA1" : "RSA-SHA256")
    .update(signed, "utf8")
    .verify(cert.publicKey, m.Signature, "base64");
}

/** Each SES event type under the name the shared handler knows it by (Resend's). */
const SES_TYPES = new Map([
  ["Send", "email.sent"],
  ["Delivery", "email.delivered"],
  ["Open", "email.opened"],
  ["Click", "email.clicked"],
  ["Bounce", "email.bounced"],
  ["Complaint", "email.complained"],
  ["Reject", "email.failed"],
  ["Rendering Failure", "email.failed"],
  ["DeliveryDelay", "email.delivery_delayed"],
]);

type Recipients = Array<{ emailAddress?: unknown }>;

/** The parts of an SES event (SES's event publishing format) that are read. */
interface SesEvent {
  eventType?: string;
  mail?: { messageId?: unknown; timestamp?: unknown; destination?: unknown[]; tags?: unknown };
  bounce?: {
    bounceType?: unknown;
    bounceSubType?: unknown;
    timestamp?: unknown;
    bouncedRecipients?: Recipients;
  };
  complaint?: { timestamp?: unknown; complainedRecipients?: Recipients };
  delivery?: { timestamp?: unknown };
  open?: { timestamp?: unknown };
  click?: { timestamp?: unknown; link?: unknown; userAgent?: unknown };
  deliveryDelay?: { timestamp?: unknown; delayedRecipients?: Recipients };
}

/**
 * An SES event (an SNS notification's Message) as the shared handler takes it, or null when there
 * is nothing to do with it. A permanent bounce is the hard bounce that suppresses the address, and
 * SES refusing an address already on a suppression list is Resend's email.suppressed (suppressed,
 * no ops alert). A soft bounce (Transient, Undetermined) suppresses and counts nothing.
 */
export function normaliseSesEvent(raw: unknown): EmailEvent | null {
  const e = (raw ?? {}) as SesEvent;
  const mail = e.mail;
  let type = SES_TYPES.get(String(e.eventType));
  if (!type || !mail) return null;
  if (e.bounce) {
    if (e.bounce.bounceType !== "Permanent") return null;
    const sub = e.bounce.bounceSubType;
    if (sub === "OnAccountSuppressionList" || sub === "Suppressed") type = "email.suppressed";
  }
  // The address the event is about: the bounced, complaining or delayed one, else the first sent to.
  const to =
    e.bounce?.bouncedRecipients?.[0]?.emailAddress ??
    e.complaint?.complainedRecipients?.[0]?.emailAddress ??
    e.deliveryDelay?.delayedRecipients?.[0]?.emailAddress ??
    mail.destination?.[0];
  const tags = Object.entries((mail.tags ?? {}) as Record<string, unknown>).flatMap(([name, v]) =>
    Array.isArray(v) && typeof v[0] === "string" ? [{ name, value: v[0] }] : []
  );
  const detail = e.delivery ?? e.open ?? e.click ?? e.bounce ?? e.complaint ?? e.deliveryDelay;
  return {
    type,
    // When it happened; mail.timestamp is when the email was sent.
    created_at: detail?.timestamp ?? mail.timestamp,
    data: {
      email_id: mail.messageId,
      created_at: mail.timestamp,
      to: typeof to === "string" ? [to] : [],
      tags,
      ...(e.click ? { click: { link: e.click.link, userAgent: e.click.userAgent } } : {}),
    },
  };
}
