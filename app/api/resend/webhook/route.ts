import { NextResponse } from "next/server";
import { Webhook } from "svix";
import { handleEmailEvent, type EmailEvent } from "@shared/emails/events";
import logger from "@shared/observability/logger";
import { notifySlack } from "@shared/observability/slack";

export const runtime = "nodejs";

// ponytail: remove when the Resend account is closed (Dec 2026), with RESEND_WEBHOOK_SECRET. Amazon
// SES sends every email since 5 Dec 2026, but the opens, clicks, bounces and complaints of the
// emails Resend sent before still arrive here until then.

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    logger.warn("RESEND_WEBHOOK_SECRET not set — rejecting webhook");
    return NextResponse.json({ error: "Not configured." }, { status: 503 });
  }

  const rawBody = await request.text();
  const svixHeaders = {
    "svix-id": request.headers.get("svix-id") ?? "",
    "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
    "svix-signature": request.headers.get("svix-signature") ?? "",
  };

  // Everything after the signature is shared with the SES webhook (shared/emails/events.ts).
  let payload: EmailEvent;
  try {
    const wh = new Webhook(secret);
    payload = wh.verify(rawBody, svixHeaders) as typeof payload;
  } catch (err) {
    logger.warn({ err }, "Resend webhook signature verification failed");
    // D2: signature failures usually indicate either a webhook secret
    // rotation drift between Resend dashboard + RESEND_WEBHOOK_SECRET env
    // var, or a malicious request. Either way ops should know quickly.
    await notifySlack({
      channel: "ops",
      // eslint-disable-next-line no-secrets/no-secrets -- alert kind label, not a secret
      kind: "resend_webhook_signature_fail",
      text: `:no_entry_sign: Resend webhook signature verification failed. Check RESEND_WEBHOOK_SECRET against the Resend dashboard.`,
      username: "ops_alerts",
    });
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  return handleEmailEvent(payload, svixHeaders["svix-id"]);
}
