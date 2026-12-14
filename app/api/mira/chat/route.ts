/**
 * POST /api/mira/chat — one message to Mira, one reply back.
 *
 * Anonymous: the browser keeps the chat and sends the recent turns, and every new chat is counted
 * per browser id (ANON_FREE_CHATS, then the sign-up card), with a daily message cap per browser
 * and per network against cost and abuse. From 24 Nov 2026 (Eman) each answered exchange is also
 * kept under the browser id (store.ts keepAnonExchange; a crisis one too), but only when the
 * browser agreed to the consent that names keeping it (`consentVersion` is CONSENT_VERSION) and
 * never for a browser stopped as under 18; the kept chat's id comes back as `anonChat`, for the
 * browser to send with its next message. A message the sign-up card holds back is not kept.
 * Signed in: turns come from the account's stored chat, and the exchange is stored when
 * "Remember our conversations" is on. Both need the first-message consent (18+ and the
 * sensitive-data yes), sent with every message. Over everyone together, GLOBAL_DAILY_MESSAGES
 * caps the model calls a day, signed-out chats at most half of it (ANON_GLOBAL_DAILY_MESSAGES).
 *
 * A crisis message is read before anything can stop it: whatever the limits, the rest of the
 * body or the database say, it gets Sanjin's message E and the support lines (crisisReply).
 * A reply the model declines (or leaves empty) is a short fixed line with the support lines too,
 * counted as reply_declined, not as a crisis. Once a person says they are under 18 ([[MINOR]]),
 * their browser and account get message G from then on, without the model (server/minor.ts).
 *
 * For the MVP success board, the reply's markers (safety.ts parseReply) are logged as events,
 * never with the person's words: which intake question a message answered (`answering`, sent
 * by the browser when Mira's last reply asked one), a referral to a therapist or doctor, and a
 * new chat's topic when it opened in the person's own words.
 *
 * A spoken turn (features/mira/ui/voice) is the same message with `voice`: the same rails, limits
 * and sign-up gate, a reply asked to sound spoken, and, when stored, its messages tagged with the
 * voice session (`voice.session`) that keeps them as a session to look back on (server/voice.ts).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import miraConfig from "@features/mira/content/mira-config.json";
import { alertAnonShare, alertDailyCeiling } from "@features/mira/server/alerts";
import { anonId, knownAnonId } from "@features/mira/server/anon";
import {
  ANON_FREE_CHATS,
  ANON_GLOBAL_DAILY_MESSAGES,
  CONSENT_VERSION,
  DAILY_MESSAGES,
  GLOBAL_DAILY_MESSAGES,
  HISTORY_TURNS,
  MAX_MESSAGE_CHARS,
  MVP_ONLY,
} from "@features/mira/server/config";
import { checksForMira } from "@features/mira/server/checks";
import { crisisFor, requestCountry } from "@features/mira/server/crisis";
import { goalsForPrompt } from "@features/mira/server/goals";
import { invitationShown } from "@features/mira/server/intake";
import { getCoachConfig } from "@features/mira/server/coach-config";
import { journalContext } from "@features/mira/server/journal";
import {
  cleanFollowUps,
  cleanTitle,
  neutralTitle,
  shownTitle,
} from "@features/mira/server/chat-titles";
import { isMinor, stopForMinor } from "@features/mira/server/minor";
import {
  askTitle,
  askFollowUps,
  askModel,
  streamModel,
  type MiraTurn,
  type ModelResult,
} from "@features/mira/server/model";
import { streamReply, type Finished } from "@features/mira/server/reply-stream";
import { CRISIS_QUIET_DAYS, hadCrisis, lastChat } from "@features/mira/server/nudges";
import {
  stableInstructionsFor,
  personalInstructions,
  sessionOpeningInstructions,
  weeklySessionInstructions,
  type CoachingStyle,
} from "@features/mira/server/prompt";
import { isCrisisMessage, parseReply, type CitedSource } from "@features/mira/server/safety";
import { getMiraAccount } from "@features/mira/server/session";
import {
  addMessages,
  createChat,
  deleteMessages,
  renameChat,
  openingTitle,
  deleteAnonChats,
  findAssessment,
  getMessages,
  getProfile,
  keepAnonExchange,
  logMiraEvent,
  ownsChat,
} from "@features/mira/server/store";
import { getSlot, type StoredSlot } from "@features/mira/server/weekly-sessions";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
// The model gets at most MODEL_BUDGET_MS (50 s, the fallback included); the rest is for loading
// and storing the chat. A literal, because Next reads it statically.
export const maxDuration = 75;

const scale = z.number().int().min(1).max(5);
const styleSchema = z
  .object({
    guidance: scale.optional(),
    challenge: scale.optional(),
    depth: scale.optional(),
    practical: scale.optional(),
    tone: scale.optional(),
  })
  .strict();

const turnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(4000),
});

/** What the model is sent of the earlier turns: the newest ones that fit. */
const MAX_HISTORY_CHARS = 24_000;

const schema = z.object({
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  consent: z.literal(true),
  chatId: z.string().uuid().optional(),
  // The hard cap: 24 turns of at most 4,000 characters (96,000). A long chat is trimmed to
  // MAX_HISTORY_CHARS in cleanHistory, never refused, or it would fail on every later message.
  history: z.array(turnSchema).max(HISTORY_TURNS).optional(),
  style: styleSchema.optional(),
  /** The intake question this message answers (Mira's last reply asked it). */
  answering: z
    .string()
    .regex(/^[a-z]{2,16}$/)
    .optional(),
  /** Spoken, not typed: the voice session it belongs to (an id the browser made for it). */
  voice: z.object({ session: z.string().uuid().optional() }).strict().optional(),
  /** The first message of a weekly session opened from its link (signed in only). */
  session: z.literal(true).optional(),
  /** Sent from a page rendered signed in: without the sign-in now, ask for it again. */
  signedIn: z.literal(true).optional(),
  /** Signed out: the consent wording this browser agreed to; only CONSENT_VERSION's is kept. */
  consentVersion: z.string().max(40).optional(),
  /** Signed out: the chat Mira kept from this browser (her last answer's `anonChat`). */
  anonChat: z.string().uuid().optional(),
  /** The reply comes as it is written (reply-stream.ts), not whole (29 Nov 2026). */
  stream: z.literal(true).optional(),
  /**
   * Signed in, in a stored chat: this message takes the place of the person's last one, and of
   * Mira's reply to it (Edit, 29 Nov 2026); with `rewrite`, the same message again, for her
   * last reply shorter or more practical.
   */
  replaceLast: z.literal(true).optional(),
  rewrite: z.enum(["shorter", "practical"]).optional(),
});

/** A rewrite of Mira's last reply, asked from its buttons (29 Nov 2026), for this reply only. */
const REWRITE = {
  shorter:
    "For this reply: the person asked for your last answer again, shorter. Say the same in two or three short sentences, in the same language.",
  practical:
    "For this reply: the person asked for your last answer again, more practical. Give one or two small, concrete steps they can try today, briefly, in the same language.",
} as const;

/**
 * A reply that may meet Mira's under-18 stop is answered whole, never streamed (security review,
 * 29 Nov 2026): the stop ([[MINOR]]) replaces whatever she wrote, which must not show first. The
 * prompt also asks her to put that marker first, and the stream shows nothing from a marker on;
 * this is the net under it, fail-closed. The new message: any number from 5 to 17, in digits or
 * words, or school words. Earlier messages: an age stated outright (an age given then met her
 * stop then). Bounded quantifiers only, so no message can slow it.
 */
const AGE_WORDS =
  "ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|zehn|elf|zwölf|dreizehn|vierzehn|fünfzehn|sechzehn|siebzehn|diez|once|doce|trece|catorce|quince|dieciséis|diecisiete|dix|onze|douze|treize|quatorze|quinze|seize|dix-sept|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|doze|treze|catorze|dezesseis|dezessete";
const AGE = `(?:1[0-7]|[5-9]|${AGE_WORDS})`;
const STATED_AGE =
  `\\b(?:i[’']?m|i am|age|aged|ich bin|bin|tengo|tenho|j[’']?ai|ho|mam|ik ben|soy|sono|je suis)\\s{1,3}(?:(?:only|just|nur|erst|solo|seulement)\\s{1,3})?${AGE}(?!\\d)` +
  `|(?<!\\d)${AGE}[\\s-]{0,3}(?:years?|yrs?|y\\/?o|jahre?|j\\.|ans|años|anni|anos|lat|jaar|yaş)` +
  "|\\b(?:underage|minor|minderjährig|teen(?:ager)?s?|high school|middle school|schüler(?:in)?)\\b";
const MAY_BE_MINOR_NOW = new RegExp(
  `${STATED_AGE}|(?<!\\d)(?:1[0-7]|[5-9])(?!\\d)|\\b(?:${AGE_WORDS})\\b|\\b(?:school|schule|klasse|grade|class|eltern|parents|mum|mom)\\b`,
  "i"
);
const MAY_HAVE_BEEN_MINOR = new RegExp(STATED_AGE, "i");

/** Signed out, a chat is kept only under the consent that names keeping it (24 Nov 2026). */
const keepsSignedOut = (raw: Record<string, unknown>) => raw.consentVersion === CONSENT_VERSION;

/** A spoken crisis message's session, read leniently: the crisis reply never waits for the body. */
function spokenSession(raw: Record<string, unknown>): string | undefined {
  const v =
    raw.voice && typeof raw.voice === "object" ? (raw.voice as { session?: unknown }) : null;
  return typeof v?.session === "string" && z.string().uuid().safeParse(v.session).success
    ? v.session
    : undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_CHARS = 200_000;
/** The function's own limit (maxDuration, 75 s) less time to store the reply and answer. */
const ROUTE_BUDGET_MS = 65_000;
const PER_MINUTE = { bucket: "mira-chat", limit: 20, windowMs: 60_000 };
const RESTING_BODY = { error: "Mira is resting for today. Please come back tomorrow." };
const RESTING = () => NextResponse.json(RESTING_BODY, { status: 503 });
/**
 * Everyone's model calls together, per UTC day (so resting ends at midnight UTC; the team is
 * alerted once that day). Checked only for a message that goes to the model: after the person's
 * own daily caps and, without an account, after the free message, so someone at a cap or past
 * the free message can't spend everyone's (round-4 security SEC-R4-1).
 */
const everyoneMayAsk = async () => {
  const allowed = (
    await checkRateLimit(`all:${new Date().toISOString().slice(0, 10)}`, {
      bucket: "mira-global-day",
      limit: GLOBAL_DAILY_MESSAGES,
      windowMs: DAY_MS,
    })
  ).allowed;
  if (!allowed) alertDailyCeiling();
  return allowed;
};
/**
 * Signed-out messages that go to the model count here first, against their half of everyone's
 * ceiling (ANON_GLOBAL_DAILY_MESSAGES), so signed-in accounts always keep the other half,
 * however many browsers or networks someone uses (SEC-R4-1).
 */
const signedOutMayAsk = async () => {
  const allowed = (
    await checkRateLimit(`anon:${new Date().toISOString().slice(0, 10)}`, {
      bucket: "mira-global-anon-day",
      limit: ANON_GLOBAL_DAILY_MESSAGES,
      windowMs: DAY_MS,
    })
  ).allowed;
  if (!allowed) alertAnonShare();
  return allowed;
};
/**
 * The last chat Mira remembers, for a weekly session's opening. None after the support lines
 * showed in the last 14 days (as nudges and reminders pause then), none when that chat holds the
 * crisis message, and none when either can't be read: she never reopens a crisis.
 */
async function sessionMemory(userId: string) {
  const since = new Date(Date.now() - CRISIS_QUIET_DAYS * DAY_MS);
  const [last, crisis] = await Promise.all([lastChat(userId), hadCrisis(userId, since)]);
  if (crisis || last?.turns.some((t) => t.content === miraConfig.crisisMessage)) return null;
  return last;
}

/** Crisis exchanges stored and counted a day per network: the reply itself is never limited. */
const CRISIS_LOGGED_PER_DAY = 50;
/** A paying-attention daily ceiling per account: model cost and abuse, not a product limit. */
const DAILY = { bucket: "mira-daily", limit: DAILY_MESSAGES, windowMs: DAY_MS };

function cleanHistory(history: MiraTurn[]): MiraTurn[] {
  const turns: MiraTurn[] = [];
  for (const t of history) {
    if (!t.content.trim()) continue;
    const last = turns.at(-1);
    // Mira's first reply and the intake invitation are two messages on screen, one turn here.
    if (last?.role === t.role) last.content += `\n\n${t.content}`;
    else turns.push({ role: t.role, content: t.content });
  }
  const recent = turns.slice(-HISTORY_TURNS);
  // A long chat keeps its newest turns: the oldest go until the rest fits.
  let chars = recent.reduce((n, t) => n + t.content.length, 0);
  while (recent.length > 1 && chars > MAX_HISTORY_CHARS) chars -= recent.shift()!.content.length;
  // The model's conversation must open with the person; Mira's greeting is UI, not history.
  while (recent[0]?.role === "assistant") recent.shift();
  return recent;
}

/**
 * Sanjin's message E and the support lines for the person's country. Nothing here can stop it:
 * the profile's country, the stored copy and the KPI rows are best effort, and past the
 * per-minute limit they are skipped (the reply still goes out) so the tables can't be flooded.
 */
async function crisisReply(request: Request, raw: Record<string, unknown>, message: string) {
  let country = requestCountry(request);
  let who: { anonId: string | null; userId: string | null } | null = null;
  let chatId: string | null = null;
  let messageId: number | null = null;
  let title: string | undefined;
  let anonChat: string | null = null;
  try {
    const ip = getClientIp(request);
    const logged =
      (await checkRateLimit(ip, PER_MINUTE)).allowed &&
      (
        await checkRateLimit(ip, {
          bucket: "mira-crisis-day",
          limit: CRISIS_LOGGED_PER_DAY,
          windowMs: DAY_MS,
        })
      ).allowed;
    if (logged) {
      const account = await getMiraAccount();
      const browser = account ? null : await anonId();
      who = { anonId: browser, userId: account?.id ?? null };
      const profile = account ? await getProfile(account.id) : null;
      if (profile?.country && profile.country !== "OTHER") country = profile.country;
      // Stored like any exchange while remembering is on, but not past the daily cap.
      if (profile?.remember_chats && (await checkRateLimit(profile.id, DAILY)).allowed) {
        const asked = typeof raw.chatId === "string" ? raw.chatId : null;
        // A chat it opens is named by its date, never by these words (lead decision 5).
        const opened =
          asked && (await ownsChat(profile.id, asked))
            ? null
            : neutralTitle(new Date(), profile.time_zone);
        const id = opened ? await createChat(profile.id, opened) : asked!;
        title = opened ?? undefined;
        const voiceSession = spokenSession(raw);
        const ids = await addMessages(id, [
          { role: "user", content: message.trim().slice(0, MAX_MESSAGE_CHARS), voiceSession },
          { role: "assistant", content: miraConfig.crisisMessage, voiceSession },
        ]);
        chatId = id;
        messageId = ids[1] ?? null;
      } else if (browser && keepsSignedOut(raw) && !(await isMinor(null))) {
        // Signed out, kept under the browser's id like any exchange, and named by its date.
        anonChat = await keepAnonExchange(
          { anonId: browser, consentVersion: CONSENT_VERSION },
          typeof raw.anonChat === "string" ? raw.anonChat : null,
          neutralTitle(new Date()),
          [
            { role: "user", content: message.trim().slice(0, MAX_MESSAGE_CHARS) },
            { role: "assistant", content: miraConfig.crisisMessage },
          ]
        );
      }
    }
  } catch (err) {
    logger.error({ err }, "mira: a crisis reply was not stored");
  }
  if (who) {
    const signedIn = who.userId !== null;
    const history = Array.isArray(raw.history) ? raw.history : [];
    if (!raw.chatId && history.length === 0) logMiraEvent("chat_started", who, { signedIn });
    logMiraEvent("message_sent", who, { signedIn, chars: message.length });
    logMiraEvent("reply_shown", who, { sources: [], crisis: true });
    logMiraEvent("crisis_shown", who, { country });
  }
  return NextResponse.json({
    reply: miraConfig.crisisMessage,
    sources: [],
    crisis: true,
    crisisLines: crisisFor(country),
    chatId,
    messageId,
    ...(title ? { title } : {}),
    ...(anonChat ? { anonChat } : {}),
  });
}

export async function POST(request: Request) {
  const started = Date.now();
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  // A real request is at most about 100 KB (24 turns of 4,000 characters); anything far larger
  // is refused before it is parsed or searched for crisis words.
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: "That message is too long." }, { status: 413 });
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  // Read leniently first: a crisis message is answered whatever else the body holds.
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (typeof raw.message === "string" && isCrisisMessage(raw.message)) {
    return crisisReply(request, raw, raw.message);
  }

  const ip = getClientIp(request);
  const perMinute = await checkRateLimit(ip, PER_MINUTE);
  if (!perMinute.allowed) {
    return NextResponse.json(
      { error: "Please slow down a little and try again in a minute." },
      { status: 429 }
    );
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  // The coach studio's published settings (else the ones in code): her instructions, models,
  // starter chips, intake invitation, question ids and sources (server/coach-config.ts).
  const live = await getCoachConfig();
  const intakeIds = new Set(live.config.questions.map((q) => q.id));
  const cards = new Map(live.config.sources.map((s) => [s.id, s]));
  const known = { intakeIds, card: (id: string) => cards.get(id) };
  const models = live.version
    ? { main: live.config.model.main, fallback: live.config.model.fallback }
    : undefined;
  const invitationTexts = [
    ...new Set([live.config.identity.intakeInvitation, miraConfig.intakeInvitation]),
  ];
  const { message, chatId: askedChatId, history, style: bodyStyle, answering, voice } = parsed.data;

  const account = await getMiraAccount();
  // A page rendered signed in whose sign-in has since ended (expired, or signed out on another
  // device) is never turned anonymous: no free message spent, no sign-up card for an account
  // holder (round-2 audit CHAT-19). A crisis message was answered above, whatever the sign-in.
  if (parsed.data.signedIn && !account) {
    return NextResponse.json({ error: "Please sign in again.", signIn: true }, { status: 401 });
  }
  const anon = account ? null : await anonId();
  const who = { anonId: anon, userId: account?.id ?? null };
  // Weekly sessions: the booked slot (undefined: unknown, so Mira is told nothing either way),
  // and whether this message opens a session from its link, with the last chat she remembers.
  const opening = Boolean(parsed.data.session && account);
  let weekly: StoredSlot | null | undefined;
  let earlier: Array<{ role: "user" | "assistant"; content: string }> | null = null;

  let style: CoachingStyle | undefined = bodyStyle;
  let person: Parameters<typeof personalInstructions>[1] = { signedIn: false };
  let turns: MiraTurn[];
  /** The stored rows an edit or a rewrite replaces (their ids), once the new exchange is kept. */
  let replacing: number[] = [];
  let chatId: string | null = null;
  let remember = false;
  let freeLeft: number | null = null;
  let country = requestCountry(request);
  let timeZone: string | null = null;

  try {
    // Under 18 (rail 15): message G from then on, whatever the limits; crisis words came first.
    if (await isMinor(account?.id ?? null)) {
      return NextResponse.json({ reply: miraConfig.minorMessage, sources: [], minor: true });
    }
    if (account) {
      const profile = await getProfile(account.id);
      if (!profile) {
        return NextResponse.json({ error: "Please sign in again.", signIn: true }, { status: 401 });
      }
      const daily = await checkRateLimit(account.id, DAILY);
      if (!daily.allowed) {
        return NextResponse.json(
          { error: "That's today's limit for the beta. Mira is here again tomorrow." },
          { status: 429 }
        );
      }
      if (!(await everyoneMayAsk())) return RESTING();
      style = profile.style;
      remember = profile.remember_chats;
      timeZone = profile.time_zone ?? null;
      country = profile.country && profile.country !== "OTHER" ? profile.country : country;
      // Challenges & goals: their goals on the go, read beside the result, so Mira can check in.
      // The MVP hides goals, self-checks, weekly sessions and the journal: Mira reads none of them.
      const goals = MVP_ONLY
        ? Promise.resolve([])
        : goalsForPrompt(account.id, profile.time_zone).catch((err) => {
            logger.warn({ err }, "mira: goals were not read for the chat");
            return [];
          });
      const [assessment, checks, slot, last] = await Promise.all([
        profile.use_assessment ? findAssessment(account.email).catch(() => null) : null,
        // Self-check bands only with "Mira may use my check results"; a failed read adds none.
        MVP_ONLY ? [] : checksForMira(account.id).catch(() => []),
        MVP_ONLY ? undefined : getSlot(account.id).catch(() => undefined),
        opening && profile.remember_chats ? sessionMemory(account.id).catch(() => null) : null,
      ]);
      weekly = slot;
      earlier = last?.turns.map(({ role, content }) => ({ role, content })) ?? null;
      person = {
        signedIn: true,
        name: profile.name,
        gender: profile.gender,
        country: profile.country,
        archetype: assessment?.archetype ?? null,
        replyLanguage: profile.reply_language,
        goals: await goals,
        checks,
      };
      // The daily journal's last 7 days, only if the person let Mira read it (server/journal.ts).
      person.journal = MVP_ONLY ? null : await journalContext(account.id).catch(() => null);
      // A saved chat is read from storage only while remembering is on: with it off nothing new is
      // stored, so the conversation on the page is the only full one (round-2 audit CHAT-8).
      if (askedChatId && remember && (await ownsChat(account.id, askedChatId))) {
        chatId = askedChatId;
        const stored = await getMessages(account.id, chatId, HISTORY_TURNS);
        // Edit or a rewrite: the last exchange is left out, from the person's last message on, and
        // its rows go once the new exchange is stored.
        const cut = parsed.data.replaceLast ? stored.map((m) => m.role).lastIndexOf("user") : -1;
        if (cut >= 0) replacing = stored.slice(cut).map((m) => m.id);
        turns = cleanHistory(
          (cut >= 0 ? stored.slice(0, cut) : stored).map((m) => ({
            role: m.role,
            content: m.content,
          }))
        );
      } else {
        turns = cleanHistory(history ?? []);
      }
    } else {
      turns = cleanHistory(history ?? []);
      // Messages are capped per day per browser id and, because a cleared cookie is a new id,
      // per network too (generous: a household or office shares one address).
      const caps = await Promise.all([
        checkRateLimit(anon!, {
          bucket: "mira-anon-daily",
          limit: DAILY_MESSAGES,
          windowMs: DAY_MS,
        }),
        checkRateLimit(ip, {
          bucket: "mira-anon-ip",
          limit: DAILY_MESSAGES * 6,
          windowMs: DAY_MS,
        }),
      ]);
      if (caps.some((c) => !c.allowed)) {
        return NextResponse.json(
          { error: "That's today's limit for the beta. Mira is here again tomorrow." },
          { status: 429 }
        );
      }
      // Six free conversations (Marcus's gate board, 30 Nov 2026): a message that starts a chat
      // is counted per browser id, the rest of that chat is free within the daily caps above, and
      // a seventh chat gets the sign-up card. ponytail: a cleared cookie is a new id with six more,
      // and a client that sends made-up turns never starts a chat; the per-browser and per-network
      // daily caps above, and signed-out chats' half of the ceiling below, bound both.
      if (turns.length === 0) {
        const free = await checkRateLimit(anon!, {
          bucket: "mira-anon-chats",
          limit: ANON_FREE_CHATS,
          windowMs: 30 * DAY_MS,
        });
        if (!free.allowed) {
          logMiraEvent("gate_shown", who, { limit: ANON_FREE_CHATS });
          return NextResponse.json({ gate: true, freeLeft: 0 });
        }
        freeLeft = free.remaining;
      }
      // Only now, as this message goes to the model, its half of the ceiling first (SEC-R4-1).
      // ponytail: a resting day spends the browser's free chat; give it back (a release in
      // shared/http/ratelimit.ts) if resting days ever become common.
      if (!(await signedOutMayAsk()) || !(await everyoneMayAsk())) return RESTING();
    }
  } catch (err) {
    logger.error({ err }, "mira: could not load the conversation");
    return NextResponse.json(
      { error: "Mira couldn't load this chat. Please try again." },
      { status: 500 }
    );
  }

  const isFirst = turns.length === 0;
  // Sanjin's intake invitation follows a first reply in the account's first chat only (round-2
  // audit CHAT-2); never after a weekly session's opening: it is their session, not a first chat.
  // The last free chat gets it too: the rest of a chat is free (6 free conversations, 30 Nov
  // 2026). Offered when that can't be read.
  const inviting =
    isFirst &&
    !opening &&
    !(
      account &&
      remember &&
      (await invitationShown(account.id, invitationTexts).catch(() => false))
    );
  // Which starter chip opened the chat, as its index (-1: the person's own words), never text.
  // A weekly session's opening line is the app's, neither (null).
  const chip = isFirst && !opening ? live.config.identity.starterChips.indexOf(message) : null;
  turns = cleanHistory([...turns, { role: "user", content: message }]);

  let reply: string;
  let sources: CitedSource[] = [];
  let crisis = false;
  let refused = false;
  let support = false; // the question-9 check-in's support lines, not a crisis (HAB-11)
  let ask: string | null = null;
  let goal: string | null = null;

  // Mira names the chat for its list while she answers (29 Nov 2026), from the person's own words
  // only: a new chat, or one still named after its opening words (a "hi"), once there are enough
  // words to name. A rename is kept, a crisis is never named (cleanTitle refuses its words too).
  const theirWords = turns
    .filter((t) => t.role === "user")
    .map((t) => (typeof t.content === "string" ? t.content : ""))
    .join("\n");
  // The chat's title while it is still its opening words ("" before the chat is made): Mira's name
  // replaces only that, never a name given meanwhile (renameChat's `from`).
  let openingName = null as string | null;
  const naming: Promise<string | null> =
    account && remember && theirWords.split(/\s+/).filter(Boolean).length >= 4
      ? Promise.resolve()
          .then(() => (chatId ? openingTitle(account.id, chatId) : ""))
          .then(async (was) => {
            openingName = was;
            return was === null ? null : cleanTitle((await askTitle(theirWords)) ?? "");
          })
          .catch(() => null)
      : Promise.resolve(null);

  const personal = [
    personalInstructions(style, person, {
      topic: chip === -1,
      voice: Boolean(voice),
      invitation: inviting,
      scales: live.config.style.scales,
    }),
    ...(weekly === undefined
      ? []
      : [weeklySessionInstructions(weekly, { justBooked: answering === "weekly" })]),
    ...(opening ? [sessionOpeningInstructions(weekly ?? null, earlier)] : []),
    ...(parsed.data.rewrite && parsed.data.replaceLast ? [REWRITE[parsed.data.rewrite]] : []),
  ].join("\n\n");
  const until = started + ROUTE_BUDGET_MS;
  const sent = parsed.data; // the checked body, for finish below

  /**
   * Everything after the model has answered (or failed), the same for a reply sent whole and one
   * streamed as it is written (reply-stream.ts): the reply the person sees, stored and counted.
   * `stopped`: they stopped her mid-reply, and `result` holds the words they saw.
   */
  async function finish(result: ModelResult, stopped = false, seen?: string): Promise<Finished> {
    if (!result.ok) {
      // The AI budget is used up (model.ts alerted the team): the resting answer, not "busy".
      if (result.reason === "budget_exhausted") return { status: 503, body: RESTING_BODY };
      const status = result.reason === "unconfigured" ? 503 : result.reason === "error" ? 502 : 503;
      const error =
        result.reason === "unconfigured"
          ? "Mira isn't switched on yet."
          : "Mira is busy for a moment. Please try again.";
      return { status, body: { error } };
    }
    const out = result.refused ? null : parseReply(result.text, known);
    const minor = Boolean(out?.minor);
    if (out?.crisis && !out.text) {
      // A stop rail fired and the reply held nothing else (the token, perhaps a Sources line):
      // the fixed message, so the support panel still opens.
      reply = miraConfig.crisisMessage;
      crisis = true;
    } else if (minor && !out?.crisis) {
      reply = miraConfig.minorMessage; // Sanjin's message G, whatever the model wrote
    } else if (!out?.text) {
      // Declined or empty: a neutral line, and the support panel opens in case something happened.
      reply = miraConfig.refusalMessage;
      refused = true;
    } else {
      reply = stopped && seen ? seen : out.text; // stopped: only the words that were shown
      sources = out.sources;
      crisis = out.crisis;
      support = out.support;
      ask = out.ask;
      // parseReply never offers one beside a crisis or an under-18 stop; the MVP hides goals.
      goal = MVP_ONLY ? null : (out.goal ?? null);
    }

    // The invitation is its own message after Mira's reply (with reply buttons). Not when her reply
    // already asked an intake question: that question's buttons come first.
    const invitation =
      inviting && !crisis && !refused && !support && !minor && !ask && !stopped
        ? live.config.identity.intakeInvitation
        : null;

    // A declined reply, and the question-9 check-in, open the support lines the way a crisis reply
    // does (the browser's `crisis`); only a crisis is counted as one (crisis_shown).
    const lines = crisis || refused || support;
    let messageId: number | null = null;
    let title: string | undefined; // a new chat's, as it is shown (Home, the chat list)
    let anonChat: string | null = null; // the chat kept from this browser, signed out
    // A new chat is named after its first message, unless the reply to it was a crisis or a
    // declined one: then by its date, never those words (round-2 audit CHAT-17, lead decision 5).
    // The question-9 check-in's lines come from a check, not the message, which names it.
    const now = new Date();
    const named =
      crisis || refused ? neutralTitle(now, timeZone) : message.replace(/\s+/g, " ").slice(0, 80);
    // Mira's name, when it is ready by now or within a moment (never for a crisis, a declined reply
    // or an under-18 stop).
    const better =
      crisis || refused || minor || stopped
        ? null
        : await Promise.race([
            naming,
            new Promise<null>((done) => setTimeout(() => done(null), 1_500)),
          ]);
    // A spoken turn is tagged with its voice session in an account only (server/voice.ts).
    const voiceSession = account ? voice?.session : undefined;
    const exchange = [
      { role: "user" as const, content: message, voiceSession },
      {
        role: "assistant" as const,
        content: reply,
        sources,
        ask,
        goal,
        voiceSession,
        ...(live.version ? { configVersion: live.version } : {}),
      },
      ...(invitation
        ? [
            {
              role: "assistant" as const,
              content: invitation,
              voiceSession,
              ...(live.version ? { configVersion: live.version } : {}),
            },
          ]
        : []),
    ];
    let titled = false; // Mira named the chat just now (AP › Mira › Menu)
    if (minor) {
      // An under-18 stop keeps nothing: stopForMinor deletes the account's chats, this one too,
      // and what this browser had kept signed out.
      chatId = null;
      await stopForMinor(account?.id ?? null);
      // A stopped reply is kept only in a chat that exists: the page that stopped it never hears a
      // new chat's id (reply-stream.ts).
    } else if (account && remember && (!stopped || (chatId && seen))) {
      try {
        if (!chatId) {
          chatId = await createChat(account.id, better ?? named);
          titled = Boolean(better);
          title = shownTitle(better ?? named, now, timeZone);
        } else if (
          better &&
          openingName &&
          (await renameChat(account.id, chatId, better, openingName).catch(() => false))
        ) {
          title = better; // the list shows Mira's name for it from now on
          titled = true;
        }
        const ids = await addMessages(chatId, exchange);
        messageId = ids[1] ?? null;
        // The exchange this one replaced goes now that the new one is kept.
        if (replacing.length > 0) await deleteMessages(account.id, chatId, replacing);
      } catch (err) {
        // The person still gets the reply; only the saved copy is missing.
        logger.error({ err }, "mira: the exchange was not stored");
      }
    } else if (anon && keepsSignedOut(sent) && !stopped) {
      try {
        anonChat = await keepAnonExchange(
          { anonId: anon, consentVersion: CONSENT_VERSION },
          sent.anonChat,
          named,
          exchange
        );
      } catch (err) {
        // As above: the reply still goes out.
        logger.error({ err }, "mira: a signed-out exchange was not kept");
      }
    }

    if (isFirst) logMiraEvent("chat_started", who, { signedIn: Boolean(account), chip });
    if (titled) logMiraEvent("chat_titled", who);
    // With its chat's id, so the picks forget it when that chat is deleted (round-3 R3-DATA-1).
    if (chip === -1 && out?.topic && !crisis) {
      logMiraEvent("chat_topic", who, { topic: out.topic, ...(chatId ? { chat: chatId } : {}) });
    }
    if (answering && intakeIds.has(answering))
      logMiraEvent("intake_answered", who, { q: answering });
    // A reply that was only markers gets the refusal message: it referred nobody.
    if (out?.refer && !refused) logMiraEvent("referred", who);
    logMiraEvent("message_sent", who, { signedIn: Boolean(account), chars: message.length });
    logMiraEvent("reply_shown", who, { sources: sources.map((s) => s.id), crisis });
    if (stopped) logMiraEvent("reply_stopped", who);
    if (sent.replaceLast && replacing.length > 0) {
      // The kind in the name: AP reads events by name (mira_ap_events).
      if (sent.rewrite) logMiraEvent(`reply_rewritten_${sent.rewrite}`, who);
      else logMiraEvent("message_edited", who);
    }
    if (crisis) logMiraEvent("crisis_shown", who, { country });
    if (refused) {
      // Apart from crisis_shown, so the crisis count stays true. The category's id, never text.
      const why = result.refused ? "refusal" : "empty";
      logMiraEvent("reply_declined", who, { why, category: result.category ?? null });
    }
    if (minor) logMiraEvent("minor_stop", who, { signedIn: Boolean(account) });
    if (goal) logMiraEvent("goal_suggested", who, { signedIn: Boolean(account) });
    return {
      status: 200,
      body: {
        reply,
        sources,
        crisis: lines,
        crisisLines: lines ? crisisFor(country) : undefined,
        chatId,
        messageId,
        ...(title ? { title } : {}),
        ...(minor ? { minor: true } : {}),
        // A referral (the event's own rule): the chat asks for no rating after it (reviews/ReviewAsk).
        ...(out?.refer && !refused ? { refer: true } : {}),
        ...(ask ? { ask } : {}),
        ...(goal ? { goal } : {}),
        ...(invitation ? { invitation } : {}),
        ...(freeLeft === null ? {} : { freeLeft }),
        ...(anonChat ? { anonChat } : {}),
      },
    };
  }

  const mayBeMinor =
    MAY_BE_MINOR_NOW.test(message) ||
    turns.some(
      (t) =>
        t.role === "user" && typeof t.content === "string" && MAY_HAVE_BEEN_MINOR.test(t.content)
    );
  if (!parsed.data.stream || mayBeMinor) {
    const done = await finish(
      await askModel(stableInstructionsFor(live.config), personal, turns, until, models)
    );
    return NextResponse.json(done.body, { status: done.status });
  }
  return streamReply({
    signal: request.signal,
    run: (onText) =>
      streamModel(
        stableInstructionsFor(live.config),
        personal,
        turns,
        until,
        onText,
        undefined,
        models
      ),
    finish,
    // What the person might say next: signed in, typed, and never beside the support lines, an
    // under-18 stop, a question with answer buttons, a goal offer or the invitation.
    followUps: async ({ body }) => {
      if (!account || voice || typeof body.reply !== "string") return [];
      if (body.crisis || body.minor || body.ask || body.goal || body.invitation) return [];
      const items = cleanFollowUps(await askFollowUps(message, body.reply));
      if (items.length > 0) logMiraEvent("followup_shown", { userId: account.id });
      return items;
    },
  });
}

/**
 * DELETE /api/mira/chat — "Delete this chat" without an account (24 Nov 2026): every chat Mira
 * kept from this browser goes, with its messages, as the confirm step says. Never makes a browser
 * id; 404 when this browser kept none. Logged as `chat_deleted`, with no id or words.
 */
export async function DELETE(request: Request) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "mira-chat-delete",
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Please try again in a minute." }, { status: 429 });
  }
  const browser = await knownAnonId();
  try {
    if (!browser || (await deleteAnonChats(browser)) === 0) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    logMiraEvent("chat_deleted", { anonId: browser });
    return NextResponse.json({ success: true });
  } catch (err) {
    logger.error({ err }, "mira: could not delete a signed-out chat");
    return NextResponse.json({ error: "Unable to delete this chat." }, { status: 500 });
  }
}
