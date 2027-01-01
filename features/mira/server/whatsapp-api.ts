import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";

/**
 * Meta's WhatsApp Cloud API, as far as Mira uses it: telling Meta's webhooks from anyone else's,
 * and sending text. A person is only ever the id WhatsApp gives them for our business (a
 * "business-scoped user ID" such as DE.13491208655302741918, whose first two letters are their
 * country). Their phone number, which some webhooks carry too, is never kept or logged, and neither
 * are their words; it is used only to answer on Meta's own test number (testPhones).
 */
const MESSAGES = (phoneNumberId: string) =>
  `https://graph.facebook.com/v27.0/${phoneNumberId}/messages`;

/** WhatsApp's limit for one text message. */
const MAX_TEXT = 4096;

/** A person's id on WhatsApp, for our business only. */
export const WHATSAPP_USER = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/;

export type WhatsAppConfig = {
  /** Mira's number, digits only, for the link that opens the chat. */
  number: string;
  phoneNumberId: string;
  token: string;
  verifyToken: string;
  appSecret: string;
  /** On Meta's test number only: a person's id → the phone number they just wrote from. */
  testPhones?: Map<string, string>;
};

/** The connection's settings, or null while one is missing: then Mira isn't on WhatsApp at all. */
export function whatsappConfig(): WhatsAppConfig | null {
  const config = {
    number: process.env.WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "",
    token: process.env.WHATSAPP_ACCESS_TOKEN?.trim() ?? "",
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN?.trim() ?? "",
    appSecret: process.env.META_APP_SECRET?.trim() ?? "",
  };
  return Object.values(config).every(Boolean) ? config : null;
}

/** Signed with our app's secret (X-Hub-Signature-256), over the body exactly as it was sent. */
export function signedByMeta(raw: string, header: string | null, appSecret: string): boolean {
  const want = createHmac("sha256", appSecret).update(raw).digest();
  const got = Buffer.from(/^sha256=([0-9a-f]{64})$/i.exec(header ?? "")?.[1] ?? "", "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Two secrets compared in constant time, whatever their lengths. */
export function sameSecret(a: string, b: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** One call; false when WhatsApp refused it or couldn't be reached. Never tried again here. */
async function call(config: WhatsAppConfig, body: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(MESSAGES(config.phoneNumberId), {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
      timeoutMs: 15_000,
    });
    if (res.ok) return true;
    // Meta's error text can name the person, so only its code is logged.
    const answer = (await res.json().catch(() => ({}))) as { error?: { code?: number } };
    logger.error(
      { status: res.status, code: answer.error?.code ?? null },
      "mira: WhatsApp refused a call"
    );
  } catch (err) {
    logger.error({ err }, "mira: WhatsApp could not be reached");
  }
  return false;
}

/** A long text in pieces WhatsApp takes, cut between lines or words. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > MAX_TEXT) {
    const gap = Math.max(rest.lastIndexOf("\n", MAX_TEXT), rest.lastIndexOf(" ", MAX_TEXT));
    const end = gap > 0 ? gap : MAX_TEXT;
    out.push(rest.slice(0, end).trimEnd());
    rest = rest.slice(end).trimStart();
  }
  return rest ? [...out, rest] : out;
}

/** Sends text to a person who wrote in the last 24 hours (the only time WhatsApp allows it). */
export async function sendText(config: WhatsAppConfig, to: string, text: string): Promise<boolean> {
  const phone = config.testPhones?.get(to);
  for (const body of pieces(text)) {
    const sent = await call(config, {
      recipient_type: "individual",
      ...(phone ? { to: phone } : { recipient: to }),
      type: "text",
      text: { preview_url: false, body },
    });
    if (!sent) return false;
  }
  return true;
}

/** Marks their message read and shows "typing…" until Mira answers, for at most 25 seconds. */
export async function showTyping(config: WhatsAppConfig, messageId: string): Promise<void> {
  await call(config, {
    status: "read",
    message_id: messageId,
    typing_indicator: { type: "text" },
  });
}
