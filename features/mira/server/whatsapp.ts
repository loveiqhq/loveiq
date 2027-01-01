import { createHash, randomInt } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { z } from "zod";
import { supabaseFetch } from "@features/admin/server/supabase";
import miraConfig from "@features/mira/content/mira-config.json";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { checkRateLimit } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { getCoachConfig } from "./coach-config";
import { HISTORY_TURNS, MAX_MESSAGE_CHARS, WHATSAPP_CONSENT_VERSION } from "./config";
import { crisisFor } from "./crisis";
import { cleanHistory } from "./history";
import { DAILY, DAY_MS, everyoneMayAsk } from "./limits";
import { accountIsMinor, stopAccountForMinor } from "./minor";
import { askModel } from "./model";
import { outcomeOf } from "./outcome";
import { personFor } from "./person";
import { personalInstructions, stableInstructionsFor } from "./prompt";
import { isCrisisMessage } from "./safety";
import { sendNeutralEmail, whatsappConnectedNotice } from "./sign-in";
import { addMessages, createChat, getMessages, getProfile, logMiraEvent } from "./store";
import type { MiraProfile } from "./store";
import { sendText, showTyping, WHATSAPP_USER, type WhatsAppConfig } from "./whatsapp-api";

/**
 * Mira on WhatsApp (1 Jan 2027, Eman): the same Mira as on the web, for a person with an account.
 *
 * - CONNECTING. In Settings the person agrees to their messages going through WhatsApp and gets a
 *   link that opens WhatsApp with a one-time code already typed. Mira then names the account it
 *   belongs to, and a YES connects the WhatsApp it came from: no number to type, none for us to
 *   keep (whatsapp-api.ts), and nobody led into someone else's account by a link they were sent.
 * - ONE CHAT. Everything written here is kept in one ordinary chat of the account's, so Mira picks
 *   up where they left off, and the person can read, continue or delete it on the web. It needs
 *   "Remember our conversations": with it off she could not follow a conversation here at all.
 * - THE SAME RAILS, in the chat route's order: a crisis message is answered before anything else,
 *   connected or not, database or not; then the under-18 stop, the caps, the model, and its
 *   markers (outcome.ts). She only ever answers; nothing here writes to a person first.
 * - SEVERAL MESSAGES IN A ROW get one reply: each is kept at once, and after SETTLE_MS only the
 *   newest is answered, with all of them.
 */

/** How long a person may take to send the next part of a thought. */
const SETTLE_MS = 2_500;
/** Everything the model may take, its fallback included (model.ts has its own, shorter, budget). */
const REPLY_BUDGET_MS = 65_000;
const CODE_MS = 15 * 60_000;
/** The same fixed line to one person: enough to be understood, never a flood. */
const NOTICES_PER_DAY = 3;
const CODES_PER_DAY = 10;
const CRISES_KEPT_PER_DAY = 50;

const STOP = /^\s*(?:stop|stopp|unsubscribe|abmelden)\s*[.!]*\s*$/i;
const YES = /^\s*(?:yes|ja)\s*[.!]*\s*$/i;
/** No 0/O, 1/I/L or U/V to mix up. 12 of these 29 can't be guessed in 15 minutes. */
const LETTERS = ["ABCDEFGH", "JKMN", "PQRST", "WXYZ", "23456789"].join("");
const CODE = new RegExp(`\\b[${LETTERS}]{4}-[${LETTERS}]{4}-[${LETTERS}]{4}\\b`);
const MEDIA = new Set(["audio", "contacts", "document", "image", "location", "sticker", "video"]);

const settings = (section: string) => `${getEmailSiteUrl()}/mira/settings#${section}`;

/** Mira's fixed lines here. To be checked by Sanjin with her other fixed messages. */
const SAYS = {
  connect: () =>
    `Hi, I'm Mira, the AI coach by LoveIQ. To talk with me here, connect your WhatsApp to your free account first: ${settings("whatsapp")}`,
  expired: () =>
    `That code doesn't work any more. You can get a new one here: ${settings("whatsapp")}`,
  stopped: () =>
    `You're disconnected, so I won't answer here any more. Our chat stays in your account until you delete it. To come back: ${settings("whatsapp")}`,
  memory: () =>
    `I can only follow a chat here while “Remember our conversations” is on. You can turn it on here: ${settings("privacy")}`,
  media: () => "I can only read text here for now. Could you write it to me instead?",
  long: () => "That's more than I can read in one go. Could you send it in shorter messages?",
  limit: () => "That's today's limit for the beta. I'm here again tomorrow.",
  resting: () => "I'm resting for today. Please write to me again tomorrow.",
  busy: () => "Something went wrong on my side. Please send that again in a minute.",
} as const;

/** The whole address, so that nobody takes another account for their own. */
const whose = (email: string) =>
  `This would connect your WhatsApp to the LoveIQ account ${email}. Whoever owns that account can read everything you write to me here.\n\nIs it yours? Answer YES to connect. If someone else sent you this link, don't answer, and nothing is connected.`;

const welcome = (name: string | null | undefined) =>
  `Hi${name ? ` ${name}` : ""}, you're connected. You can write to me here any time, and I keep our chat in your account so I can follow it. I'm an AI coach, not a doctor or therapist. To stop, write STOP.\n\nWhat's on your mind?`;

const enc = encodeURIComponent;
const NO_QUESTION = { pending_wa_user: null, code_expires_at: null };

type Call = { method?: string; headers?: Record<string, string>; body?: string };
async function db<T = unknown>(path: string, init: Call = {}): Promise<T[]> {
  const res = await supabaseFetch(path, {
    ...init,
    headers: { Prefer: "return=representation", ...init.headers },
  });
  if (!res.ok) throw new Error(`mira whatsapp ${init.method ?? "GET"} failed (${res.status})`);
  return (await res.json()) as T[];
}

// ── Connecting (app/api/mira/whatsapp) ────────────────────────────────────────────────────────

const codeHash = (code: string) => createHash("sha256").update(code).digest("hex");

function newCode(): string {
  const four = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  return `${four()}-${four()}-${four()}`;
}

/** When the account's WhatsApp was connected, or null. */
export async function connectedSince(userId: string): Promise<string | null> {
  const [link] = await db<{ linked_at: string | null }>(
    `/rest/v1/mira_whatsapp?user_id=eq.${enc(userId)}&wa_user=not.is.null&select=linked_at&limit=1`
  );
  return link?.linked_at ?? null;
}

/**
 * The person agreed (the caller checked the tick and its wording): a link that opens WhatsApp with
 * their code typed. A new one voids the one before; a WhatsApp already connected stays until then.
 */
export async function startConnecting(
  config: WhatsAppConfig,
  userId: string
): Promise<{ url: string; expiresAt: string }> {
  const code = newCode();
  const expiresAt = new Date(Date.now() + CODE_MS).toISOString();
  // eslint-disable-next-line no-secrets/no-secrets -- a path, not a secret
  await db("/rest/v1/mira_whatsapp?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      user_id: userId,
      consent_at: new Date().toISOString(),
      consent_version: WHATSAPP_CONSENT_VERSION,
      code_hash: codeHash(code),
      code_expires_at: expiresAt,
      pending_wa_user: null,
    }),
  });
  const text = `Hi Mira, please connect me. My code: ${code}`;
  return { url: `https://wa.me/${config.number}?text=${enc(text)}`, expiresAt };
}

/** Takes back a code just made; a WhatsApp that was already connected stays. */
export async function withdrawCode(userId: string): Promise<void> {
  const mine = `/rest/v1/mira_whatsapp?user_id=eq.${enc(userId)}`;
  await db(`${mine}&wa_user=is.null&select=user_id`, { method: "DELETE" });
  await db(`${mine}&select=user_id`, {
    method: "PATCH",
    body: JSON.stringify({ code_hash: null, ...NO_QUESTION }),
  });
}

/** Disconnect, in Settings or by STOP. The chat stays, as any chat does. False when there was none. */
export async function disconnect(
  userId: string,
  how: "settings" | "message" | "everywhere"
): Promise<boolean> {
  const res = await supabaseFetch(
    `/rest/v1/mira_whatsapp?user_id=eq.${enc(userId)}&select=user_id`,
    { method: "DELETE", headers: { Prefer: "return=representation" } }
  );
  // A database without the table yet: nobody is connected, and signing out must still work.
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`mira whatsapp DELETE failed (${res.status})`);
  const gone = (await res.json()) as unknown[];
  if (gone.length > 0) logMiraEvent("whatsapp_disconnected", { userId }, { how });
  return gone.length > 0;
}

/**
 * A code arrived. It says which account asked, never that this person owns it: somebody could send
 * another person their own link, and would then read that person's chat. So nothing is connected
 * yet: Mira names the account, and waits for a YES.
 */
async function askWhose(config: WhatsAppConfig, from: string, code: string): Promise<null> {
  const tries = { bucket: "mira-wa-code", limit: CODES_PER_DAY, windowMs: DAY_MS };
  if (!(await checkRateLimit(from, tries)).allowed) return null;
  const hash = codeHash(code);
  const [asked] = await db<{ user_id: string }>(
    `/rest/v1/mira_whatsapp?code_hash=eq.${hash}&code_expires_at=gt.${enc(new Date().toISOString())}&select=user_id&limit=1`
  );
  const profile = asked ? await getProfile(asked.user_id) : null;
  if (!profile) return notice(config, from, "expired");
  // Only the newest question to a person counts.
  await dropQuestion(from);
  // The code is in the filter, so it works once even if it arrives twice at the same moment.
  const held = await db(
    `/rest/v1/mira_whatsapp?user_id=eq.${enc(profile.id)}&code_hash=eq.${hash}&select=user_id`,
    {
      method: "PATCH",
      body: JSON.stringify({
        pending_wa_user: from,
        code_hash: null,
        code_expires_at: new Date(Date.now() + CODE_MS).toISOString(),
      }),
    }
  );
  if (held.length === 0) return notice(config, from, "expired");
  await sendText(config, from, whose(profile.email));
  return null;
}

/** Nothing asked any more: a later "yes" to something else must never connect anyone. */
const dropQuestion = (from: string) =>
  db(`/rest/v1/mira_whatsapp?pending_wa_user=eq.${enc(from)}&select=user_id`, {
    method: "PATCH",
    body: JSON.stringify(NO_QUESTION),
  });

/** Their answer to that question: YES connects the account it named, anything else drops it. */
async function answersWhose(config: WhatsAppConfig, from: string, text: string): Promise<boolean> {
  const [asked] = await db<{ user_id: string; wa_user: string | null }>(
    `/rest/v1/mira_whatsapp?pending_wa_user=eq.${enc(from)}&code_expires_at=gt.${enc(new Date().toISOString())}&select=user_id,wa_user&limit=1`
  );
  if (!asked) return false;
  if (!YES.test(text)) {
    await dropQuestion(from);
    return false;
  }
  // One WhatsApp, one account: the last they said yes to has it.
  await db(
    `/rest/v1/mira_whatsapp?wa_user=eq.${enc(from)}&user_id=neq.${enc(asked.user_id)}&select=user_id`,
    { method: "DELETE" }
  );
  const taken = await db(
    `/rest/v1/mira_whatsapp?user_id=eq.${enc(asked.user_id)}&pending_wa_user=eq.${enc(from)}&select=user_id`,
    {
      method: "PATCH",
      body: JSON.stringify({
        wa_user: from,
        linked_at: new Date().toISOString(),
        // Another WhatsApp than before starts its own chat, never in the middle of the old one.
        ...(asked.wa_user === from ? {} : { chat_id: null }),
        ...NO_QUESTION,
      }),
    }
  );
  if (taken.length === 0) return false;
  const profile = await getProfile(asked.user_id);
  await sendText(config, from, welcome(profile?.name));
  logMiraEvent("whatsapp_connected", { userId: asked.user_id });
  // The owner hears of it where a stranger with their browser can't, as for a passkey.
  if (
    profile &&
    !(await sendNeutralEmail(profile.email, whatsappConnectedNotice(), "mira_whatsapp_connected"))
  ) {
    logger.warn("mira: the WhatsApp notice was not sent");
  }
  return true;
}

/**
 * The daily cleanup (api/cron/mira-memory): codes and questions nobody answered in time go, and
 * with them the row of anyone who never connected, so no stranger's id stays behind.
 */
export async function forgetUnanswered(): Promise<void> {
  const now = enc(new Date().toISOString());
  await db(`/rest/v1/mira_whatsapp?wa_user=is.null&code_expires_at=lt.${now}&select=user_id`, {
    method: "DELETE",
  });
  await db(`/rest/v1/mira_whatsapp?code_expires_at=lt.${now}&select=user_id`, {
    method: "PATCH",
    body: JSON.stringify({ code_hash: null, ...NO_QUESTION }),
  });
  // A question that was dropped leaves nothing to answer and nobody connected.
  await db("/rest/v1/mira_whatsapp?wa_user=is.null&code_expires_at=is.null&select=user_id", {
    method: "DELETE",
  });
}

// ── Messages (app/api/mira/whatsapp/webhook) ──────────────────────────────────────────────────

const inbound = z.object({
  id: z.string().min(1).max(300),
  type: z.string(),
  from_user_id: z.string().regex(WHATSAPP_USER).optional(),
  /** Their phone number: for handleMessages' test number only. */
  from: z.string().optional(),
  text: z.object({ body: z.string() }).optional(),
  system: z
    .object({
      previous_user_id: z.string().regex(WHATSAPP_USER).optional(),
      user_id: z.string().regex(WHATSAPP_USER).optional(),
    })
    .optional(),
});
type Inbound = z.infer<typeof inbound>;

const webhook = z.object({
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            messages: z.array(inbound).optional(),
            statuses: z
              .array(
                z.object({
                  status: z.string(),
                  errors: z.array(z.object({ code: z.number() })).optional(),
                })
              )
              .optional(),
          }),
        })
      ),
    })
  ),
});

/** The messages a webhook brings for Mira's own number, or null when it isn't one we can read. */
export function messagesIn(config: WhatsAppConfig, raw: string): Inbound[] | null {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = webhook.safeParse(body);
  if (!parsed.success) return null;
  const values = parsed.data.entry
    .flatMap((e) => e.changes.map((c) => c.value))
    .filter((v) => v.metadata?.phone_number_id === config.phoneNumberId);
  const failed = values.flatMap((v) => v.statuses ?? []).filter((s) => s.status === "failed");
  if (failed.length > 0) {
    const codes = failed.flatMap((s) => s.errors ?? []).map((e) => e.code);
    logger.warn({ codes }, "mira: WhatsApp did not deliver a message");
  }
  return values.flatMap((v) => v.messages ?? []);
}

/** One of Mira's fixed lines, at most NOTICES_PER_DAY times a day to the same person. */
async function notice(config: WhatsAppConfig, to: string, line: keyof typeof SAYS): Promise<null> {
  const often = { bucket: "mira-wa-notice", limit: NOTICES_PER_DAY, windowMs: DAY_MS };
  if ((await checkRateLimit(`${line}:${to}`, often)).allowed) {
    await sendText(config, to, SAYS[line]());
  }
  return null;
}

type Link = { user_id: string; chat_id: string | null };
async function linkOf(from: string): Promise<Link | null> {
  const [link] = await db<Link>(
    `/rest/v1/mira_whatsapp?wa_user=eq.${enc(from)}&select=user_id,chat_id&limit=1`
  );
  return link ?? null;
}

/** The account's WhatsApp chat; a new one when there is none yet, or the person deleted it. */
async function chatOf(link: Link): Promise<string> {
  if (link.chat_id) return link.chat_id;
  const id = await createChat(link.user_id, "WhatsApp");
  await db(`/rest/v1/mira_whatsapp?user_id=eq.${enc(link.user_id)}&select=user_id`, {
    method: "PATCH",
    body: JSON.stringify({ chat_id: id }),
  });
  return id;
}

/** Their country: the one in Settings, else the one WhatsApp's id starts with. */
const countryOf = (from: string, profile: MiraProfile | null) =>
  profile?.country && profile.country !== "OTHER" ? profile.country : from.slice(0, 2);

/** The support lines as text, as the web's panel shows them (ui/SupportPanel.tsx). */
export function supportText(country: string): string {
  const c = crisisFor(country);
  const lines = c.lines.map((l) => {
    const ways = [
      l.phone ? `call ${l.phone}` : "",
      l.text ? `text ${l.keyword ? `${l.keyword} to ` : ""}${l.text}` : "",
    ].filter(Boolean);
    const rest = [ways.join(" or "), l.hours, l.url].filter(Boolean).join(" · ");
    return `• ${l.name}${l.who ? ` (${l.who})` : ""}: ${rest}`;
  });
  const danger = `If you are in danger, call ${c.emergency ?? "your local emergency number"} now.`;
  return [danger, ...lines].join("\n");
}

const CHANNEL = { signedIn: true, channel: "whatsapp" };

/** Sanjin's message E and the support lines. Nothing here can stop it; keeping it is best effort. */
async function answerCrisis(config: WhatsAppConfig, from: string, text: string): Promise<null> {
  const link = await linkOf(from).catch(() => null);
  const profile = link ? await getProfile(link.user_id).catch(() => null) : null;
  const country = countryOf(from, profile);
  const help = `${miraConfig.crisisMessage}\n\n${supportText(country)}`;
  // The one reply that is tried again: twice is better than not at all.
  if (!(await sendText(config, from, help))) await sendText(config, from, help);
  await dropQuestion(from).catch(() => undefined);
  if (!link || !profile) return null;
  const who = { userId: profile.id };
  const often = { bucket: "mira-wa-crisis", limit: CRISES_KEPT_PER_DAY, windowMs: DAY_MS };
  if (!(await checkRateLimit(from, often)).allowed) return null;
  logMiraEvent("message_sent", who, { ...CHANNEL, chars: text.length });
  logMiraEvent("reply_shown", who, { ...CHANNEL, sources: [], crisis: true });
  logMiraEvent("crisis_shown", who, { ...CHANNEL, country });
  if (profile.remember_chats) {
    await addMessages(await chatOf(link), [
      { role: "user", content: text.slice(0, MAX_MESSAGE_CHARS) },
      { role: "assistant", content: miraConfig.crisisMessage },
    ]);
  }
  return null;
}

/** A kept message waiting for its reply. */
type Turn = { from: string; profile: MiraProfile; chatId: string; messageId: number };

/** One message: answered here with a fixed line, or kept for Mira to answer (the turn it opens). */
async function take(config: WhatsAppConfig, m: Inbound): Promise<Turn | null> {
  // Meta repeats a webhook until it is answered, for up to 7 days.
  const once = { bucket: "mira-wa-message", limit: 1, windowMs: 7 * DAY_MS };
  if (!(await checkRateLimit(m.id, once)).allowed) return null;
  if (m.type === "system") {
    const { previous_user_id: was, user_id: now } = m.system ?? {};
    // A new phone number is a new id for the same person, in the same WhatsApp.
    if (was && now) {
      await db(`/rest/v1/mira_whatsapp?wa_user=eq.${enc(was)}&select=user_id`, {
        method: "PATCH",
        body: JSON.stringify({ wa_user: now }),
      });
    }
    return null;
  }
  const from = m.from_user_id;
  if (!from) return null;
  const text = m.text?.body.trim() ?? "";
  if (isCrisisMessage(text)) return answerCrisis(config, from, text);
  const code = CODE.exec(text)?.[0];
  if (code) return askWhose(config, from, code);
  if (await answersWhose(config, from, text)) return null;
  const link = await linkOf(from);
  if (!link) return notice(config, from, "connect");
  if (STOP.test(text)) {
    await disconnect(link.user_id, "message");
    await sendText(config, from, SAYS.stopped());
    return null;
  }
  if (!text) return MEDIA.has(m.type) ? notice(config, from, "media") : null;
  const profile = await getProfile(link.user_id);
  if (!profile) return null;
  if (await accountIsMinor(profile.id)) {
    await sendText(config, from, miraConfig.minorMessage);
    return null;
  }
  if (!profile.remember_chats) return notice(config, from, "memory");
  if (text.length > MAX_MESSAGE_CHARS) return notice(config, from, "long");
  if (!(await checkRateLimit(profile.id, DAILY)).allowed) return notice(config, from, "limit");
  void showTyping(config, m.id);
  const chatId = await chatOf(link);
  const [messageId] = await addMessages(chatId, [{ role: "user", content: text }]);
  logMiraEvent("message_sent", { userId: profile.id }, { ...CHANNEL, chars: text.length });
  logMiraEvent("whatsapp_message", { userId: profile.id });
  return { from, profile, chatId, messageId: messageId! };
}

/**
 * Whether Mira may still answer this turn: the WhatsApp still connected to this account, its chats
 * still kept (STOP, Disconnect or the switch may come while she thinks), and nothing written since
 * (a later message answers for both).
 */
async function due(t: Turn): Promise<boolean> {
  const [link, profile, [last]] = await Promise.all([
    linkOf(t.from),
    getProfile(t.profile.id),
    db<{ id: number }>(
      `/rest/v1/mira_message?chat_id=eq.${enc(t.chatId)}&role=eq.user&select=id&order=id.desc&limit=1`
    ),
  ]);
  return (
    link?.user_id === t.profile.id && profile?.remember_chats === true && last?.id === t.messageId
  );
}

async function reply(config: WhatsAppConfig, t: Turn): Promise<void> {
  const { from, profile } = t;
  await pause(SETTLE_MS);
  if (!(await due(t))) return;
  if (!(await everyoneMayAsk())) return void (await notice(config, from, "resting"));
  const live = await getCoachConfig();
  const { questions, sources, style, model } = live.config;
  const [person, stored] = await Promise.all([
    personFor(profile, profile.email),
    getMessages(profile.id, t.chatId, HISTORY_TURNS),
  ]);
  // Their message goes last, even when the reply to the one before it was kept a moment later.
  const theirs = stored.filter((m) => m.id === t.messageId);
  const before = stored.filter((m) => m.id !== t.messageId);
  const result = await askModel(
    stableInstructionsFor(live.config),
    personalInstructions(profile.style, person, { whatsapp: true, scales: style.scales }),
    cleanHistory([...before, ...theirs].map(({ role, content }) => ({ role, content }))),
    Date.now() + REPLY_BUDGET_MS,
    live.version ? { main: model.main, fallback: model.fallback } : undefined
  );
  if (!(await due(t))) return;
  if (!result.ok) {
    return void (await notice(
      config,
      from,
      result.reason === "budget_exhausted" ? "resting" : "busy"
    ));
  }
  const out = outcomeOf(result, {
    intakeIds: new Set(questions.map((q) => q.id)),
    card: (id) => sources.find((s) => s.id === id),
  });
  const who = { userId: profile.id };
  const country = countryOf(from, profile);
  const answers = questions.find((q) => q.id === out.ask)?.options ?? [];
  await sendText(
    config,
    from,
    [
      out.reply,
      answers.map((a) => `• ${a}`).join("\n"),
      out.sources.map((s) => `Source: ${[s.label, s.link].filter(Boolean).join(", ")}`).join("\n"),
      out.crisis || out.refused || out.support ? supportText(country) : "",
    ]
      .filter(Boolean)
      .join("\n\n")
  );
  if (out.minor) {
    // The stop keeps nothing: this chat goes with the account's others.
    await stopAccountForMinor(profile.id);
    logMiraEvent("minor_stop", who, CHANNEL);
  } else {
    await addMessages(t.chatId, [
      {
        role: "assistant",
        content: out.reply,
        sources: out.sources,
        ask: out.ask,
        ...(live.version ? { configVersion: live.version } : {}),
      },
    ]);
  }
  logMiraEvent("reply_shown", who, {
    ...CHANNEL,
    sources: out.sources.map((s) => s.id),
    crisis: out.crisis,
  });
  if (out.crisis) logMiraEvent("crisis_shown", who, { ...CHANNEL, country });
  if (out.refer && !out.refused) logMiraEvent("referred", who, CHANNEL);
  if (out.refused) {
    const why = result.refused ? "refusal" : "empty";
    logMiraEvent("reply_declined", who, { ...CHANNEL, why, category: result.category ?? null });
  }
}

/** Everything a webhook brought, after it was answered. One person's trouble never stops another's. */
export async function handleMessages(ours: WhatsAppConfig, messages: Inbound[]): Promise<void> {
  // Meta's free test number (+1 555, on staging) answers only phone numbers on its list and refuses
  // an id (error 131030): there, and nowhere else, a reply goes to the number that just wrote.
  const testPhones = new Map(messages.map((m) => [m.from_user_id ?? "", m.from ?? ""]));
  const config = ours.number.startsWith("1555") ? { ...ours, testPhones } : ours;
  const trouble = async (err: unknown, from: string | undefined) => {
    logger.error({ err }, "mira: a WhatsApp message was not answered");
    if (from) await notice(config, from, "busy");
  };
  // Kept in the order they came, then answered once per person.
  const turns = new Map<string, Turn>();
  for (const m of messages) {
    try {
      const turn = await take(config, m);
      if (turn) turns.set(turn.from, turn);
    } catch (err) {
      await trouble(err, m.from_user_id);
    }
  }
  await Promise.all(
    [...turns.values()].map((t) => reply(config, t).catch((e) => trouble(e, t.from)))
  );
}
