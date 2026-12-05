import { NextResponse } from "next/server";
import { z } from "zod";
import { handleEmailEvent } from "@shared/emails/events";
import { normaliseSesEvent, snsUrl, verifySnsSignature } from "@shared/emails/sns";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { notifySlack } from "@shared/observability/slack";

export const runtime = "nodejs";

/** An SNS message as SNS posts it: JSON, sent as text/plain. */
const snsMessage = z.object({
  Type: z.enum(["Notification", "SubscriptionConfirmation", "UnsubscribeConfirmation"]),
  MessageId: z.string().min(1).max(100),
  TopicArn: z.string().min(1).max(256),
  Message: z.string(),
  Timestamp: z.string().max(64),
  SignatureVersion: z.enum(["1", "2"]),
  Signature: z.string().min(1).max(4096),
  SigningCertURL: z.string().max(2048),
  Subject: z.string().max(256).optional(),
  SubscribeURL: z.string().max(2048).optional(),
  Token: z.string().max(2048).optional(),
});

/** What the "nothing to do" log line names of an event. */
type SesPeek = { eventType?: unknown; bounce?: { bounceType?: unknown } } | null;

async function alertOps(text: string) {
  await notifySlack({
    channel: "ops",
    kind: "ses_webhook",
    text: `:no_entry_sign: SES webhook: ${text}`,
    username: "ops_alerts",
  });
}

/**
 * Amazon SES's email events (EMAIL_PROVIDER=ses), through the SNS topic the `loveiq`
 * configuration set publishes them to: only SES_SNS_TOPIC_ARN's messages, and only signed by SNS.
 * Then everything Resend's webhook does (shared/emails/events.ts). Server to server and signed:
 * no CSRF token, and no rate limit, since SNS retries a failed delivery only a few times.
 */
export async function POST(request: Request) {
  const topicArn = process.env.SES_SNS_TOPIC_ARN;
  if (!topicArn) {
    logger.warn("SES_SNS_TOPIC_ARN not set — rejecting webhook");
    return NextResponse.json({ error: "Not configured." }, { status: 503 });
  }

  let message: z.infer<typeof snsMessage>;
  try {
    message = snsMessage.parse(JSON.parse(await request.text()));
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  // A 4xx is final for SNS (it retries 5xx only), so a wrong SES_SNS_TOPIC_ARN would drop every
  // event without a word: ops hears of it.
  if (message.TopicArn !== topicArn) {
    logger.warn({ topicArn: message.TopicArn }, "SES webhook: a message from another topic");
    // Anyone can post another account's ARN: only one of our own account's topics (a topic set up
    // wrong) is worth ops' time.
    const account = topicArn.split(":")[4];
    if (account && message.TopicArn.split(":")[4] === account) {
      await alertOps(
        "a message from another of our SNS topics was refused. Check SES_SNS_TOPIC_ARN."
      );
    }
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  let verified: boolean;
  try {
    verified = await verifySnsSignature(message);
  } catch (err) {
    logger.warn({ err }, "SES webhook: SNS signing certificate unavailable");
    return NextResponse.json({ error: "Try again." }, { status: 503 });
  }
  if (!verified) {
    logger.warn({ type: message.Type }, "SES webhook signature verification failed");
    await alertOps("an SNS message failed signature verification.");
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  if (message.Type === "SubscriptionConfirmation") {
    // SNS asks once whether this endpoint wants the topic's messages: yes, by visiting its link.
    const url = message.SubscribeURL ?? "";
    if (!snsUrl(url, topicArn)) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    try {
      const res = await fetchWithTimeout(url, { timeoutMs: 5000 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      logger.error({ err }, "SES webhook: SNS subscription not confirmed");
      return NextResponse.json({ error: "Not confirmed." }, { status: 502 });
    }
    logger.info({ topicArn }, "SES webhook: SNS subscription confirmed");
    return NextResponse.json({ ok: true });
  }
  if (message.Type === "UnsubscribeConfirmation") {
    logger.warn({ topicArn }, "SES webhook: SNS subscription removed, no more SES events arrive");
    await alertOps(
      "the SNS subscription was removed: bounces and complaints no longer arrive. Re-subscribe /api/ses/webhook."
    );
    return NextResponse.json({ ok: true });
  }

  let ses: SesPeek = null;
  try {
    ses = JSON.parse(message.Message) as SesPeek;
  } catch {
    // not an SES event: nothing to do
  }
  const event = normaliseSesEvent(ses);
  if (!event) {
    logger.info(
      { eventType: ses?.eventType, bounceType: ses?.bounce?.bounceType },
      "SES webhook: an event with nothing to do"
    );
    return NextResponse.json({ ok: true });
  }
  return handleEmailEvent(event, message.MessageId, "SES");
}
