/**
 * The one mailer every LoveIQ email goes out through: Amazon SES, since 5 Dec 2026 (Resend before).
 * It takes the payload Resend's SDK took and answers in its result shape ({ data: { id }, error:
 * { name, message, statusCode } }), both declared here, so no caller changed with the move and
 * nothing here needs the resend package.
 */
import type { SESv2Client } from "@aws-sdk/client-sesv2";

/** The error names the callers already handle (Resend's); sesFailure says which SES failure is which. */
type ErrorName =
  "missing_api_key" | "validation_error" | "rate_limit_exceeded" | "application_error";

/** What a send answers, in Resend's shape. */
type SendResult =
  | { data: { id: string }; error: null; headers: null }
  | {
      data: null;
      error: { name: ErrorName; message: string; statusCode: number | null };
      headers: null;
    };

/**
 * A send's tags, its template first: which email it is (snake_case, as `mira_sign_in`, or the
 * email's stage). SES echoes the tags on every event of the email, so the webhook counts each
 * template's deliveries, opens, clicks, bounces and complaints (resend_webhook_event.template).
 * Letters, digits, _ and - only, as SES takes a tag.
 */
type Tags = [{ name: "template"; value: string }, ...Array<{ name: string; value: string }>];

/**
 * All a caller uses of a mailer: a send that names its template. The idempotencyKey option is
 * Resend's: SES ignores it.
 */
export interface Mailer {
  emails: {
    send: (
      payload: Payload & { tags: Tags },
      options?: { idempotencyKey?: string }
    ) => Promise<SendResult>;
  };
}

/** Whether this deployment can send email at all: both SES keys set. Every send path asks first. */
export const sesKeysSet = (): boolean =>
  Boolean(process.env.SES_ACCESS_KEY_ID && process.env.SES_SECRET_ACCESS_KEY);

/**
 * Every email's sender: RESEND_FROM (the name is from Resend's time; both stages set it), else
 * LoveIQ <hello@loveiq.org>. Amazon SES sends only from @loveiq.org addresses and, for the Libido
 * Blueprint, from hello@appliedpsychometrics.org.
 */
export const fromAddress = (): string => process.env.RESEND_FROM || "LoveIQ <hello@loveiq.org>";

export function getMailer(): Mailer {
  return sesMailer();
}

const failed = (name: ErrorName, message: string, statusCode: number | null): SendResult => ({
  data: null,
  error: { name, message, statusCode },
  headers: null,
});

/** SES allows letters, digits, _ and - in tag names and values, up to 256 characters. */
const tagText = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 256);
const list = (v: string | string[] | undefined) => (v === undefined ? undefined : [v].flat());
const some = <T>(items: T[]) => (items.length ? items : undefined);

/** Throttled or over the sending quota: nothing went. */
const THROTTLED = new Set([
  "TooManyRequestsException",
  "LimitExceededException",
  "ThrottlingException",
  "Throttling",
]);

/**
 * SES or IAM refusing the account or its setup, not this email: a paused or suspended account, an
 * unverified MAIL FROM domain, a missing configuration set, denied access, bad or expired keys.
 * Nothing went, and every email would fail alike until it is fixed.
 */
const SETUP = new Set([
  "AccountSuspendedException",
  "SendingPausedException",
  // eslint-disable-next-line no-secrets/no-secrets -- SES error name, not a secret
  "MailFromDomainNotVerifiedException",
  "NotFoundException",
  "AccessDeniedException",
  "UnrecognizedClientException",
  "InvalidClientTokenId",
  // eslint-disable-next-line no-secrets/no-secrets -- AWS error name, not a secret
  "InvalidSignatureException",
  "SignatureDoesNotMatch",
  "ExpiredToken",
  "ExpiredTokenException",
  "CredentialsProviderError",
]);

/** SES refusing this email itself: it would be refused again. */
const REFUSED = new Set(["MessageRejected", "BadRequestException"]);

/**
 * An SES failure in Resend's terms, for the callers' existing handling. A 429 sent nothing and a
 * later try is fine (claimAndSend frees its claim): throttling, the quota, and a broken account or
 * setup, so an SES outage never settles every due email as failed for good. A refusal of this
 * email (MessageRejected, a bad request) is a 4xx and would be refused again. Anything else (a
 * 5xx, a timeout, no answer) may have sent it and is a 5xx.
 */
function sesFailure(err: unknown): SendResult {
  const e = (err ?? {}) as {
    name?: unknown;
    message?: unknown;
    $fault?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  const name = typeof e.name === "string" ? e.name : "Error";
  const message = `SES ${name}: ${typeof e.message === "string" ? e.message : String(err)}`;
  const status = typeof e.$metadata?.httpStatusCode === "number" ? e.$metadata.httpStatusCode : 0;
  if (THROTTLED.has(name) || status === 429) return failed("rate_limit_exceeded", message, 429);
  if (SETUP.has(name) || status === 403) return failed("application_error", message, 429);
  if (REFUSED.has(name)) {
    return failed("validation_error", message, status >= 400 && status < 500 ? status : 400);
  }
  return failed("application_error", message, status >= 500 ? status : 500);
}

/** An email, as Resend's payload had it: the fields the SES side reads. */
interface Payload {
  from?: string;
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string | string[];
  subject?: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  attachments?: Array<{
    filename?: string | false;
    content?: string | Buffer;
    contentType?: string;
  }>;
  react?: unknown;
  template?: unknown;
  scheduledAt?: string;
}

function sesMailer(): Mailer {
  let client: SESv2Client | undefined;
  return {
    emails: {
      // ponytail: Resend's idempotencyKey (the second argument) has no SES counterpart and is
      // ignored, so a retried request can send twice; add a claim (as email_journey_send) if it bites.
      send: async (payload) => {
        const p = payload as Payload;
        const accessKeyId = process.env.SES_ACCESS_KEY_ID;
        const secretAccessKey = process.env.SES_SECRET_ACCESS_KEY;
        if (!accessKeyId || !secretAccessKey) {
          // A setup failure like any other: nothing went, and a later try may find the keys.
          return failed(
            "missing_api_key",
            "SES_ACCESS_KEY_ID or SES_SECRET_ACCESS_KEY is not set",
            429
          );
        }
        // Never sent as something else: no React rendering, templates or scheduling on this side.
        if (p.react || p.template || p.scheduledAt || p.attachments?.some((a) => !a.content)) {
          return failed(
            "validation_error",
            "SES mailer: html and text only, attachments by content",
            422
          );
        }
        try {
          const ses = await import("@aws-sdk/client-sesv2");
          client ??= new ses.SESv2Client({
            region: process.env.SES_REGION || "eu-central-1",
            credentials: { accessKeyId, secretAccessKey },
            // One attempt, like Resend's SDK: a retried 5xx or timeout could send the email twice.
            maxAttempts: 1,
            requestHandler: { connectionTimeout: 5_000, requestTimeout: 10_000 },
          });
          const out = await client.send(
            new ses.SendEmailCommand({
              FromEmailAddress: p.from,
              Destination: {
                ToAddresses: list(p.to),
                CcAddresses: list(p.cc),
                BccAddresses: list(p.bcc),
              },
              ReplyToAddresses: list(p.replyTo),
              Content: {
                Simple: {
                  Subject: { Data: p.subject ?? "", Charset: "UTF-8" },
                  Body: {
                    ...(p.html === undefined ? {} : { Html: { Data: p.html, Charset: "UTF-8" } }),
                    ...(p.text === undefined ? {} : { Text: { Data: p.text, Charset: "UTF-8" } }),
                  },
                  Headers: some(
                    Object.entries(p.headers ?? {}).map(([Name, Value]) => ({ Name, Value }))
                  ),
                  Attachments: some(
                    (p.attachments ?? []).map((a) => ({
                      FileName: a.filename || "attachment",
                      // Resend reads a string as base64; the SDK encodes the bytes itself.
                      RawContent:
                        typeof a.content === "string"
                          ? Buffer.from(a.content, "base64")
                          : a.content,
                      ContentType: a.contentType,
                      ContentDisposition: "ATTACHMENT" as const,
                    }))
                  ),
                },
              },
              // The tags come back on every event (mail.tags), which is how the webhook reads them.
              EmailTags: some(
                (p.tags ?? [])
                  .map((t) => ({ Name: tagText(t.name), Value: tagText(t.value) }))
                  .filter((t) => t.Name && t.Value)
              ),
              // Its event destination sends every send, delivery, open, click, bounce and complaint
              // to the SNS topic /api/ses/webhook is subscribed to.
              ConfigurationSetName: process.env.SES_CONFIGURATION_SET || "loveiq",
            })
          );
          return { data: { id: out.MessageId ?? "" }, error: null, headers: null };
        } catch (err) {
          return sesFailure(err);
        }
      },
    },
  };
}
