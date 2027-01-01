/**
 * /api/mira/whatsapp/webhook — WhatsApp tells us someone wrote to Mira (server/whatsapp.ts).
 *
 *   GET   → Meta's check when the address is set: its challenge back, for our verify token only
 *   POST  → messages, signed by Meta with our app's secret. Answered at once; Mira replies after
 *
 * Server to server and signed: no CSRF token, no cookies. Meta repeats a webhook that isn't
 * answered for up to 7 days, so each message is handled once (server/whatsapp.ts take).
 */
import { NextResponse } from "next/server";
import { handleMessages, messagesIn } from "@features/mira/server/whatsapp";
import { sameSecret, signedByMeta, whatsappConfig } from "@features/mira/server/whatsapp-api";
import { scheduleAfterResponse } from "@shared/http/after-response";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
/** The reply comes after the answer: the model's time and the wait for a next message. */
export const maxDuration = 90;

/** Meta sends at most 1,000 updates at once; anything larger isn't Meta's. */
const MAX_BODY_CHARS = 3_000_000;

export async function GET(request: Request) {
  const config = whatsappConfig();
  if (!config) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const q = new URL(request.url).searchParams;
  const asked = q.get("hub.mode") === "subscribe";
  if (!asked || !sameSecret(q.get("hub.verify_token") ?? "", config.verifyToken)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  return new Response(q.get("hub.challenge") ?? "", {
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(request: Request) {
  const config = whatsappConfig();
  if (!config) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: "Invalid request." }, { status: 413 });
  }
  if (!signedByMeta(raw, request.headers.get("x-hub-signature-256"), config.appSecret)) {
    logger.warn("mira: a WhatsApp webhook with a wrong signature was refused");
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }
  const messages = messagesIn(config, raw);
  // Signed but not in a shape we know: Meta changed it. Sending it again wouldn't help.
  if (!messages) logger.error("mira: a WhatsApp webhook could not be read");
  else if (messages.length > 0) {
    scheduleAfterResponse("mira-whatsapp", () => handleMessages(config, messages));
  }
  return NextResponse.json({ ok: true });
}
