/**
 * Mira's fixed numbers, in one place. The calls behind them (Eman delegated them on 18 Nov
 * 2026, after the AI Mira Synch of 17 Nov and Marcus's canvas):
 *
 * - FREE CONVERSATIONS. Marcus's gate board (MVP Scope, 30 Nov 2026) "You've used your 6 free
 *   conversations"; Eman chose it the same evening (before: 1 message from 21 Nov, 10 on 20 Nov).
 *   An anonymous browser may start six chats (counted per browser id over 30 days; a crisis
 *   message is never counted); the rest of each chat is free within the daily caps, and a
 *   seventh chat needs the free account.
 * - DAILY MESSAGES. Free in the beta, so a daily cap per person (and per network for anonymous
 *   chats) keeps cost and abuse in check; it never applies to a crisis message.
 * - MODEL. Sanjin's coach config (09, "RFD" 18 Nov): Claude Sonnet as the main model and Claude
 *   Haiku when it is down, through MIRA_LLM_KEY. MIRA_LLM_MODEL and MIRA_LLM_FALLBACK_MODEL swap
 *   them without a deploy. Low effort: a chat reply is short and the person is waiting. The board
 *   also asks for EU-only processing, which Anthropic's own API doesn't offer (that needs Google
 *   Cloud or Amazon Bedrock in the EU): open, with the key decision.
 */
export const ANON_FREE_CHATS = 6;

/**
 * The MVP (LoveIQ Sync 30 Nov 2026, Marcus and Mark: "only a chat window and somebody to sign
 * up"; Eman: staging first). Only the chat, the sign-up and Settings show: Home, the journal,
 * goals, assessments, voice sessions, coaches and weekly sessions stay built but hidden (the
 * menu, their pages, which open the chat, and Mira's offers of a goal or a session) until Marcus
 * approves his MVP Scope page. false brings them all back.
 */
export const MVP_ONLY = true;
/** Where a signed-in person lands: the chat in the MVP, else Home. */
export const MIRA_HOME = MVP_ONLY ? "/mira" : "/mira/home";
export const DAILY_MESSAGES = 50;

/**
 * Every cap above is per browser, network or account; this one is everyone's together, so a busy
 * or abusive day can't spend the month's API budget ($500, about $16 a day; a message costs
 * roughly $0.01 to $0.06). It counts model calls only: a crisis message is never counted or stopped.
 */
export const GLOBAL_DAILY_MESSAGES = 800;
/**
 * Signed-out messages' half of that ceiling: their model calls count here as well, so however
 * many browsers or networks someone uses, signed-in accounts always keep the other half (round-4
 * security SEC-R4-1).
 */
export const ANON_GLOBAL_DAILY_MESSAGES = GLOBAL_DAILY_MESSAGES / 2;

/** One message, as typed. Longer is refused, not cut, so nothing is silently lost. */
export const MAX_MESSAGE_CHARS = 2000;

/** Turns sent back to the model with each message (the newest ones). */
export const HISTORY_TURNS = 24;

/**
 * What the chat sends for the person when they skip an intake question. The prompt names it, so
 * it never sets the language Mira replies in (round-2 SET-S4, server/prompt.ts).
 */
export const SKIP_ANSWER = "I’d rather skip this one.";

/**
 * Bumped whenever the consent wording on the chat or the sign-up changes: a browser that ticked
 * an older version is asked again. Pure constants, so the chat page imports this file too.
 * Signed out, a chat is kept only under this version (the chat route), and with it.
 */
export const CONSENT_VERSION = "mira-2026-12-01"; // 1 Dec: the step moved into the chat, with the terms as a second tick

/**
 * The wording of "Mira may use my check results" (ui/checks/ChecksSettings.tsx), recorded with
 * every turn of the switch (use_checks_set). Bump it when that wording changes.
 */
export const USE_CHECKS_VERSION = "mira-checks-2026-11-22";

/**
 * The wording of the WhatsApp tick (ui/WhatsAppSettings.tsx), kept with the yes in mira_whatsapp.
 * Bump it when that wording changes: a page still showing the old one is asked to reload.
 */
export const WHATSAPP_CONSENT_VERSION = "mira-whatsapp-2027-01-01";

/**
 * The wording of Talk's notice about the browser's speech service (ui/voice/VoicePanel.tsx),
 * kept in the browser once agreed and recorded as voice_notice_agreed. Bump it when that wording
 * changes: a browser that agreed to an older one is asked again.
 */
export const VOICE_NOTICE_VERSION = "mira-voice-2026-11-30b"; // 30 Nov 2026: ElevenLabs' voice, signed out too

export const DEFAULT_MODEL = "claude-sonnet-5-5";
export const DEFAULT_FALLBACK_MODEL = "claude-haiku-5-5";
export const MODEL_EFFORT = "low";
export const MODEL_MAX_TOKENS = 2000;

/**
 * The model's time, inside the chat route's 75 s (its maxDuration): the main model gets at most
 * 30 s, the fallback whatever is left of 50 s, so a hung main model still leaves the fallback 20 s
 * and the route time to store and answer. A low-effort reply of at most 250 words takes seconds.
 */
export const MODEL_FIRST_TRY_MS = 30_000;
export const MODEL_BUDGET_MS = 50_000;

/** The cookie holding a signed-in Mira session; separate from the admin and Jarvis sign-in. */
export const MIRA_AUTH_COOKIE = "mira-auth";

/** A random browser id: counts free messages and links anonymous events, nothing else. */
export const ANON_COOKIE = "mira_anon";

/** Set once a person in this browser said they are under 18 (rail 15, server/minor.ts). */
export const MINOR_COOKIE = "mira_minor";
/**
 * Where the visit came from (server/attribution.ts): the header every Mira call carries, and the
 * cookie Google sign-in's link leaves for the Google routes. Here because both sides use them.
 */
export const SOURCE_HEADER = "x-mira-source";
export const SOURCE_COOKIE = "mira_source";

/**
 * The sidebar's and the phone menu's moments (ui/MiraSidebar.tsx, 29 Nov 2026), counted on AP ›
 * Mira › Menu: a place or a chat opened from it, a new chat, the phone menu opened, the wide
 * screens' sidebar closed or opened. Ids only: never a chat's id or words.
 */
export const NAV_EVENTS = [
  "menu_opened",
  "search_opened",
  "chat_pinned",
  "sidebar_closed",
  "sidebar_opened",
  "place_opened",
  "chat_opened",
  "new_chat",
  // Signed out (1 Dec 2026): a part that needs an account was tried, or its sign-up opened.
  "locked_opened",
  "signup_opened",
] as const;
export const NAV_PLACES = [
  "home",
  "journal",
  "goals",
  "assessments",
  "recordings",
  "coaches",
  "guide",
  "settings",
] as const;
export const NAV_SURFACES = ["sidebar", "menu"] as const;
export type NavEvent = (typeof NAV_EVENTS)[number];
export type NavPlace = (typeof NAV_PLACES)[number];
export type NavSurface = (typeof NAV_SURFACES)[number];
