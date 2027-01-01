/**
 * AP-Analytics, Mira (beta): the AI coach's success figures as Marcus's "MVP success" boards lay
 * them out (canvas page "MVP success", 17 Nov 2026), read from Mira's own tables
 * (supabase/migrations/20261118120000_mira_mvp.sql), never from PostHog.
 *
 * Who is who: a person is their account (user_id) or, before signing in, their browser
 * (anon_id). A browser that signed in counts as that account throughout: signup_completed holds
 * both ids. The team is left out by its accounts' address (ADMIN_TEST_EMAIL_REGEX), with the
 * browsers they signed in from, and, from 20 Nov 2026 (#758), by its browsers (loveiq_team=1 or
 * loveiq_probe=1, shared/http/team-cookie.ts): an event from one carries props.team, an account
 * created or signed in from one is_team, and such an account or browser is left out with all it
 * did before. A browser never marked can't be told from a visitor's, so it is counted; a deleted
 * account's events (both links go with the account) still count in event totals, but as nobody.
 *
 * Where people came from (21 Nov 2026): chat_opened, chat_started and signup_completed carry the
 * visit's campaign tags or referring site (features/mira/server/attribution.ts); a person counts
 * under the first one recorded for them.
 *
 * A conversation is the design's "session with 3 or more messages from the user": a person's
 * messages split wherever more than 30 minutes pass between two (SESSION_GAP_MS), each part with
 * 3 or more of them, counted when its 3rd message is sent. Messages carry no chat id, so it is
 * read from their times alone, and a deleted account's own messages, which belong to nobody any
 * more, make no conversation.
 *
 * Outcomes (20 Nov 2026): body image from the body check (the Body Appreciation Scale-2, at the
 * start and after four weeks, mira_body_check), counted as improved or worse at a change of
 * BODY_RELIABLE_CHANGE or more; profile depth from the intake questions answered, the body check,
 * the coaching style and a LoveIQ result; topics and referrals from the markers Mira's replies
 * carry (features/mira/server/safety.ts), as ids, never words.
 *
 * Voice (22 Nov 2026, features/mira/server/voice.ts): the two voice events are read with their
 * props (seconds, recognition mode, the session's id), not through mira_ap_events, which keeps
 * one prop per event; the team is left out by the same rules (Prepared.personOf).
 * Self-checks (22 Nov 2026, features/mira/content/checks.ts): each check's starts (the browser's
 * <check>_check_started) and finishes (the server's <check>_check_done), retakes (a finish that
 * is not the person's first of that check), the support lines the mood check's question 9 opened
 * (check_support_shown, a count) and, of today's accounts that finished one, the share that let
 * Mira use their results (mira_user.use_checks). Events carry no answers, scores or bands.
 *
 * The MVP (features/mira/server/config.ts MVP_ONLY, production since 2 Dec 2026) shows only the
 * chat, the sign-up and Settings: what it hides has nothing to count, and the page says so.
 *
 * The guides (sold since 11 Dec 2026): their events in mira_event (guide_…,
 * features/guides/events.ts), read with their props, and their checkouts (guide_purchase). An
 * event that names no guide is the body confidence guide's.
 */
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDE_IDS,
  type GuideId,
} from "@features/guide-purchase/logic/journey";
import { guideEventName } from "@features/guides/events";
import miraConfig from "@features/mira/content/mira-config.json";
import { CHECKS } from "@features/mira/content/checks";
import nudgeConfig from "@features/mira/content/nudges.json";
import { REPLY_LANGUAGES } from "@features/mira/reply-languages";
import { FOLLOW_UP_DAYS } from "@features/mira/server/body-check";
import { isStaffEmail } from "@shared/env/staff-email";
import { reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { fetchAllRows, supabaseFetch } from "../supabase";
import { COACH_KPI_EVENTS, coachesKpi, type CoachesKpi } from "./mira-coaches";
import { MVP_ONLY, NAV_PLACES, type NavPlace } from "@features/mira/server/config";
import type { PageHead, Tile } from "./common";
import { addDays } from "./days";
import {
  bucketCaption,
  comparisonRange,
  rangeLabel,
  trendBuckets,
  windowOf,
  type ApFilters,
} from "./filters";
import { fmt } from "./format";
import { mean, median, ratio } from "./metrics";
import {
  feedbackOf,
  fetchFeedback,
  type FeedbackItem,
  type MiraFeedbackRow,
} from "./mira-feedback";
import { fetchGoalRows, goalFigures, type GoalFigures, type MiraGoalRows } from "./mira-goals";
import { REVIEW_SELECT, ratingsOf, type MiraReviewRow, type Ratings } from "./mira-ratings";
import {
  fetchJournal,
  journalFigures,
  type JournalFigures,
  type JournalRows,
} from "./mira-journal";

/** A chat's first message is written up to this long before its chat_started, or after it. */
const TOLERANCE_MS = 2_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** More than this between two messages starts a new session; one of 3+ is a conversation. */
export const SESSION_GAP_MS = 30 * MINUTE_MS;
const CONVERSATION_MSGS = 3;
/** Daily time spent: the gaps between messages up to this count as time with Mira. */
const ACTIVE_GAP_MS = 5 * MINUTE_MS;
/** A nudge starts a conversation when its person writes within this of clicking it. */
const NUDGE_REPLY_MS = 24 * HOUR_MS;
/** Reactivated by nudges: no message for this long when the nudge went, one within 48 h of it. */
const INACTIVE_MS = 7 * 24 * HOUR_MS;
const REACTIVATED_MS = 48 * HOUR_MS;
/**
 * The smallest change in a body check score (the mean of ten answers, 1 to 5) that is more than
 * the scale's noise: the reliable change index (Jacobson & Truax 1991), 1.96 × SD × √2 × √(1 − r),
 * with the BAS-2's community SD of about 0.90 and its 3-week test–retest reliability of .90
 * (Tylka & Wood-Barcalow 2015, Tables 2 and Study 1), which is 0.79; scores move in tenths.
 */
export const BODY_RELIABLE_CHANGE = 0.8;
/** The intake questions that make up the root-cause screen and the goal (mira-config.json). */
const ROOT_CAUSE_QUESTIONS = ["where", "onset"];
const GOAL_QUESTION = "change";
const EVENT_NAMES = [
  "chat_opened",
  "consent_given",
  "chat_started",
  "message_sent",
  "gate_shown",
  "signup_completed",
  "rating",
  "crisis_shown",
  "nps",
  "nudge_prefs_saved",
  "nudge_stopped",
  "intake_answered",
  "chat_topic",
  "referred",
  "body_check_offered",
  "body_check_started",
  // The coaching-style tip on the chat's header button, and styles saved there (21 Nov 2026).
  "style_tip_shown",
  "style_tip_opened",
  "style_saved",
  // Two safety stops, logged from 20 Nov 2026 (#758).
  "reply_declined",
  "minor_stop",
  // Coaches & picks: Notify me, the coaches page, the finder, Home's picks and search, the
  // guide's "Ask Mira about this" (22 Nov 2026, mira-coaches.ts).
  ...COACH_KPI_EVENTS,
  // Settings (21 Nov 2026): a changed theme, text size or reply language (PATCH /api/mira/me).
  "theme_changed",
  "text_size_changed",
  "reply_language_changed",
  // Challenges & goals (22 Nov 2026): Mira's goal suggestions in the chat.
  "goal_suggested",
  // Ratings and quotes (22 Nov 2026): the ask shown and put off, ratings given and taken back
  // (mira-ratings.ts reads them; no prop is needed).
  "review_prompt_shown",
  "review_prompt_not_now",
  "review_given",
  "review_withdrawn",
  // Sign-in & security (22 Nov 2026): the "Sign-in" card. signup_completed's method also reads
  // "passkey" now (every sign-in logs one, so it counts sign-ins by method as well as sign-ups).
  "passkey_offer_shown",
  "passkey_offer_accepted",
  "signed_out_everywhere",
  "email_changed",
  // The self-checks (22 Nov 2026): started, finished, and the support lines from question 9.
  ...CHECKS.flatMap((c) => [`${c.id}_check_started`, `${c.id}_check_done`]),
  "check_support_shown",
  // Weekly sessions (21 Nov 2026): booked, cancelled, a reminder sent, a reminded start joined.
  "session_scheduled",
  "session_cancelled",
  "session_reminder_sent",
  "session_attended",
  // The Sign-in card's account moments: a sign-in code emailed, one chat deleted (signed in or
  // out: no id, no words) and an account deleted (no link to the person at all).
  "signup_code_sent",
  "chat_deleted",
  "account_deleted",
  // The sidebar and the phone menu (29 Nov 2026, features/mira/ui/MiraSidebar.tsx): the "Sidebar &
  // menu" card. The place is in the name (nav_place_home…), so mira_ap_events needs no new detail.
  ...NAV_PLACES.map((p) => `nav_place_${p}`),
  "nav_chat_opened",
  "nav_new_chat",
  "nav_menu_opened",
  "nav_sidebar_closed",
  "nav_search_opened",
  "nav_locked_opened",
  "nav_signup_opened",
  "nav_chat_pinned",
  "chat_renamed",
  "chat_titled",
  // Mira's reply tools (29 Nov 2026): Stop, Edit, Shorter, More practical, Copy, suggestions.
  "reply_stopped",
  "message_edited",
  "reply_rewritten_shorter",
  "reply_rewritten_practical",
  "reply_copied",
  "reply_read_aloud",
  "dictation_started",
  "followup_shown",
  "followup_used",
  // Mira on WhatsApp (1 Jan 2027): a link asked for, connected, a message written, disconnected.
  "whatsapp_connect_started",
  "whatsapp_connected",
  "whatsapp_message",
  "whatsapp_disconnected",
];

/** A self-check event's check, and whether it is the finish. */
const CHECK_EVENTS = new Map(
  CHECKS.flatMap((c) => [
    [`${c.id}_check_started`, { check: c.id, done: false }],
    [`${c.id}_check_done`, { check: c.id, done: true }],
  ])
);

export interface MiraUserRow {
  id: string;
  email: string;
  created_at: string;
  style: Record<string, unknown> | null;
  use_assessment: boolean;
  /** Created or signed in from a team browser (20261121030000_mira_team_and_source.sql). */
  is_team?: boolean;
  /** Settings' choices, null where never made (20261122060000_mira_settings.sql). */
  theme?: string | null;
  text_size?: string | null;
  reply_language?: string | null;
  /** "Mira may use my check results" (20261122090000_mira_checks.sql). */
  use_checks?: boolean;
  /** Who the nudge cron may write to (features/mira/server/nudges.ts nudgeCandidates). */
  nudges_on?: boolean;
  nudges_stopped_at?: string | null;
  nudges_paused_until?: string | null;
  remember_chats?: boolean;
  minor_at?: string | null;
}

/** An event's source when the visit had neither campaign tags nor a referring site. */
export const DIRECT = "direct";

export interface MiraEventRow {
  name: string;
  anon_id: string | null;
  user_id: string | null;
  /** created_at, in milliseconds. */
  at: number;
  /**
   * The one prop read (supabase/migrations/20261120040000_mira_ap_events_props.sql): rating's
   * rating ("1", "-1"), chat_started's chip ("3", "-1" for own words), signup_completed's method
   * ("email", "google"), nps's score ("0" to "10", null for "Not now"), nudge_prefs_saved's
   * choice ("pause", …); null on any other event.
   */
  detail: string | null;
  /** Sent from a team browser (props.team); absent otherwise. */
  team?: true;
  /**
   * Where the visit came from, on chat_opened, chat_started and signup_completed: the link's
   * utm_source, else the referring site's host (no "www."), else DIRECT; absent where nothing
   * was recorded (before 21 Nov 2026, or a page that sent nothing).
   */
  source?: string;
}

export interface MiraNudgeRow {
  user_id: string;
  type: string;
  sent_at: string;
  clicked_at: string | null;
  /**
   * The email provider's first delivery and first open (Amazon SES since 5 Dec 2026, Resend
   * before; Apple Mail's privacy opens included).
   */
  delivered_at: string | null;
  opened_at: string | null;
}

export interface MiraBodyCheckRow {
  user_id: string;
  score: number;
  created_at: string;
}

/** One of Mira's stored replies: who it was for, which published settings wrote it, its thumb. */
export interface MiraReplyRow {
  at: number;
  user_id: string | null;
  anon_id: string | null;
  /** The published coach-studio version that wrote it; null: the settings in code did. */
  version: number | null;
  /** 1 thumbs up, -1 thumbs down, null unrated. */
  rating: number | null;
}

/** A voice session's end (voice_session_ended) or its key points' first opening. */
export interface MiraVoiceRow {
  name: "voice_session_ended" | "voice_points_opened";
  anon_id: string | null;
  user_id: string | null;
  /** created_at, in milliseconds. */
  at: number;
  seconds: number | null;
  mode: string | null;
  /** The session's id: on an ended session that was kept, and on every opening. */
  session: string | null;
  /** Key points written at the end (0: none, or not yet). */
  points: number;
  team?: true;
}

export interface MiraData {
  users: MiraUserRow[];
  events: MiraEventRow[];
  /** Nudge emails that went out (sent_at set). */
  nudges: MiraNudgeRow[];
  /** Every finished body check, oldest first. */
  bodyChecks: MiraBodyCheckRow[];
  /** Accounts that let Mira use their LoveIQ result and whose address has a finished survey. */
  withResult: Set<string>;
  /** Challenges & goals: the goal tables (mira-goals.ts); null when they can't be read. */
  goals?: MiraGoalRows | null;
  /** Ratings and quotes (mira-ratings.ts); null: mira_review could not be read. */
  reviews?: MiraReviewRow[] | null;
  /** Voice sessions' ends and key points opened, oldest first (absent before 22 Nov 2026). */
  voice?: MiraVoiceRow[];
  /** The accounts with a passkey today (mira_passkey); null when it could not be read. */
  passkeyUsers?: string[] | null;
  /** The daily journal's days and settings (mira-journal.ts); null when they could not be read. */
  journal?: JournalRows | null;
  /** Beta feedback, newest first (mira-feedback.ts); null when it could not be read. */
  feedback?: MiraFeedbackRow[] | null;
  /** Mira's stored replies, for the settings-versions card; null when they can't be read. */
  replies?: MiraReplyRow[] | null;
  /** The guide cards' events (GUIDE_READ), oldest first; null when they can't be read. */
  guide?: MiraGuideRow[] | null;
  /** The guides' checkouts (guide_purchase); null when they can't be read. */
  guidePurchases?: GuidePurchaseRow[] | null;
  /** MIRA_NUDGES_ENABLED on this server: without it the nudge cron sends nothing. */
  nudgesOn?: boolean;
}

/** One of a guide's events, with its one prop the card reads (MiraGuideRow.detail). */
export interface MiraGuideRow {
  guide: GuideId;
  name: string;
  anon_id: string | null;
  user_id: string | null;
  /** created_at, in milliseconds. */
  at: number;
  /** buy_click's place, unlock_view's notice, checkout_failed's reason; null on the rest. */
  detail: string | null;
  team?: true;
}

/** One checkout of a guide (guide_purchase); its address only tells the team's apart. */
export interface GuidePurchaseRow {
  guide: GuideId;
  status: "pending" | "paid" | "refunded" | "expired";
  amount_cents: number | null;
  is_test: boolean;
  customer_email: string | null;
  created_at: string;
}

/** The guides' events the cards read (features/guides/events.ts). */
const GUIDE_READ = [
  "landing_view",
  "buy_click",
  "unlock_view",
  "checkout_failed",
  "opened",
  "mira_chip",
  "mira_message",
] as const;

/**
 * Every Mira account and every counted event since the beta began.
 * ponytail: counts in memory, fine for the beta; move the counting into SQL once mira_ap_events'
 * answer (every event's time) nears tens of megabytes.
 */
export async function fetchMira(): Promise<MiraData> {
  // Only the guides' cards: unreadable, their card says so and the page stays.
  const guideReads = Promise.all([
    fetchAllRows<{
      name: string;
      anon_id: string | null;
      user_id: string | null;
      created_at: string;
      props: Record<string, unknown> | null;
    }>(
      `/rest/v1/mira_event?name=in.(${GUIDE_READ.map(guideEventName).join(",")})&select=name,anon_id,user_id,created_at,props&order=id.asc`
    ).catch(() => null),
    fetchAllRows<GuidePurchaseRow>(
      "/rest/v1/guide_purchase?select=guide,status,amount_cents,is_test,customer_email,created_at&order=id.asc"
    ).catch(() => null),
  ]);
  const [users, events, nudges, bodyChecks, goals, reviews, voice, passkeys, feedback, replies] =
    await Promise.all([
      fetchAllRows<MiraUserRow>(
        "/rest/v1/mira_user?select=id,email,created_at,style,use_assessment,is_team,theme,text_size,reply_language,use_checks,nudges_on,nudges_stopped_at,nudges_paused_until,remember_chats,minor_at&order=id.asc"
      ),
      fetchEvents(),
      fetchAllRows<MiraNudgeRow>(
        "/rest/v1/mira_nudge?sent_at=not.is.null&select=user_id,type,sent_at,clicked_at,delivered_at,opened_at&order=created_at.asc"
      ),
      fetchAllRows<MiraBodyCheckRow>(
        "/rest/v1/mira_body_check?select=user_id,score,created_at&order=id.asc"
      ),
      // Apart from the rest: the page still shows if these tables can't be read.
      fetchGoalRows(),
      // Only the Ratings card needs it: unreadable, that card says so and the page stays.
      fetchAllRows<MiraReviewRow>(`/rest/v1/mira_review?select=${REVIEW_SELECT}&order=id.asc`),
      // ponytail: one row per voice session, paged; into mira_ap_events if it ever nears 100,000.
      fetchAllRows<{
        name: MiraVoiceRow["name"];
        anon_id: string | null;
        user_id: string | null;
        created_at: string;
        props: Record<string, unknown> | null;
      }>(
        "/rest/v1/mira_event?name=in.(voice_session_ended,voice_points_opened)&select=name,anon_id,user_id,created_at,props&order=id.asc"
      ),
      // Only the Sign-in card's adoption: a failed read leaves it "not measured", not the page.
      fetchAllRows<{ user_id: string }>("/rest/v1/mira_passkey?select=user_id&order=id.asc").catch(
        () => null
      ),
      // Only the Beta feedback card: unreadable, that card says so and the page stays.
      fetchFeedback(),
      // Only the settings-versions card: unreadable (or before config_version), it says so.
      fetchAllRows<{
        created_at: string;
        rating: number | null;
        config_version: number | null;
        mira_chat: { user_id: string | null; anon_id: string | null } | null;
      }>(
        "/rest/v1/mira_message?role=eq.assistant&select=created_at,rating,config_version,mira_chat(user_id,anon_id)&order=id.asc"
      ).catch(() => null),
    ]);
  if (!users || !events || !nudges || !bodyChecks || !voice) {
    throw new Error("Mira's tables could not be read");
  }
  const asked = users.filter((u) => u.use_assessment && !isStaffEmail(u.email) && !u.is_team);
  const [guide, guidePurchases] = await guideReads;
  return {
    users,
    events,
    nudges,
    bodyChecks: bodyChecks.map((b) => ({ ...b, score: Number(b.score) })),
    withResult: await withLoveIqResult(asked),
    goals,
    reviews,
    voice: voice.map(({ props: p, created_at, ...row }) => {
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      const str = (v: unknown) => (typeof v === "string" ? v : null);
      return {
        ...row,
        at: Date.parse(created_at),
        seconds: num(p?.seconds),
        mode: str(p?.mode),
        session: str(p?.session),
        points: num(p?.points) ?? 0,
        ...(p?.team === true ? { team: true as const } : {}),
      };
    }),
    passkeyUsers: passkeys ? passkeys.map((p) => p.user_id) : null,
    // Its own card: a failed read says so there and leaves the rest of the page standing.
    journal: await fetchJournal(),
    feedback,
    replies:
      replies?.map((r) => ({
        at: Date.parse(r.created_at),
        user_id: r.mira_chat?.user_id ?? null,
        anon_id: r.mira_chat?.anon_id ?? null,
        version: r.config_version,
        rating: r.rating,
      })) ?? null,
    guide:
      guide?.map(({ props: p, created_at, ...row }) => {
        const detail = p?.place ?? p?.notice ?? p?.reason;
        return {
          ...row,
          guide: GUIDE_IDS.find((id) => id === p?.guide) ?? BODY_CONFIDENCE_GUIDE,
          at: Date.parse(created_at),
          detail: typeof detail === "string" ? detail : null,
          ...(p?.team === true ? { team: true as const } : {}),
        };
      }) ?? null,
    guidePurchases,
    nudgesOn: process.env.MIRA_NUDGES_ENABLED === "true",
  };
}

/**
 * The counted events, in one request however many there are: mira_ap_events
 * (supabase/migrations/20261120040000_mira_ap_events_props.sql) groups them per person, name and
 * the prop read, each group's times in milliseconds, groups in the order of their first event (so
 * a browser's first sign-in still comes first). Paging through the rows a thousand at a time
 * stopped at 100,000 of them. From 20261121030000 each group also says whether a team browser
 * sent it, and where the visit came from ('' for a recorded visit without tags).
 */
async function fetchEvents(): Promise<MiraEventRow[] | null> {
  const res = await supabaseFetch("/rest/v1/rpc/mira_ap_events", {
    method: "POST",
    body: JSON.stringify({ p_names: EVENT_NAMES }),
    timeoutMs: 30_000,
  });
  if (!res.ok) return null;
  const groups = (await res.json()) as Array<
    [
      name: string,
      anon: string | null,
      user: string | null,
      detail: string | null,
      at: number[],
      team?: boolean,
      source?: string | null,
      referrerHost?: string | null,
    ]
  >;
  return groups.flatMap(([name, anon_id, user_id, detail, times, team, source, ref]) => {
    const from = typeof source === "string" ? source || ref?.replace(/^www\./, "") || DIRECT : null;
    return times.map((at) => ({
      name,
      anon_id,
      user_id,
      at,
      detail,
      ...(team === true ? { team: true as const } : {}),
      ...(from ? { source: from } : {}),
    }));
  });
}

/** The accounts whose address has a finished LoveIQ survey: what Mira reads into the chat. */
async function withLoveIqResult(users: MiraUserRow[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < users.length; i += 50) {
    const chunk = users.slice(i, i + 50);
    const list = encodeURIComponent(chunk.map((u) => `"${u.email}"`).join(","));
    const rows = await fetchAllRows<{ email: string }>(
      `/rest/v1/app_user?email=in.(${list})` +
        "&select=email,survey_submission!fk_survey_submission_user!inner(id)" +
        "&survey_submission.status=eq.completed&order=id.asc"
    );
    if (!rows) throw new Error("LoveIQ results could not be read");
    const found = new Set(rows.map((r) => r.email));
    for (const u of chunk) if (found.has(u.email)) out.add(u.id);
  }
  return out;
}

interface Person {
  /**
   * Chats started, oldest first: when, the starter chip that opened it (its index in today's
   * starterChips, -1 for the person's own words, null where none was recorded: a crisis first
   * message, or before 20 Nov 2026) and whether it was started signed out.
   */
  starts: Array<{ at: number; chip: number | null; anon: boolean }>;
  /** message_sent, chat_opened, consent_given and gate_shown times (ms); messages oldest first. */
  msgs: number[];
  opens: number[];
  consents: number[];
  gates: number[];
  /** Berlin days with a message, each with its time with Mira (ms; see ACTIVE_GAP_MS). */
  msgDays: Map<string, number>;
  /** When each of the person's conversations reached its 3rd message. */
  convs: number[];
  account: MiraUserRow | null;
  /** The intake questions they answered (ids), signed out or in. */
  answered: Set<string>;
  /** Their new chats' topics (own words only), and Mira's referrals to a professional. */
  topics: Array<{ at: number; topic: string }>;
  refers: number[];
  /** When the body check was offered to them, and when they started it. */
  bodyOffers: number[];
  bodyStarts: number[];
  /** When the "Make Mira yours" tip was shown to them, opened, and when they saved a style. */
  tipShown: number[];
  tipOpened: number[];
  styleSaved: number[];
  /** Their weekly-session events and under-18 stops (which end a session), as they came. */
  sessions: Array<{ at: number; name: string }>;
  /** The first source recorded for them (MiraEventRow.source), and when; null: none recorded. */
  from: { at: number; source: string } | null;
  /** Their self-check starts and finishes, oldest first. */
  checks: Array<{ at: number; check: string; done: boolean }>;
  /**
   * The sidebar and the phone menu: places opened from it, chats picked from its list, new chats
   * started there, the phone menu opened, the wide screens' sidebar closed.
   */
  navPlaces: Array<{ at: number; place: NavPlace }>;
  navChats: number[];
  navNew: number[];
  navMenu: number[];
  navClosed: number[];
  navSearch: number[];
  navLocked: number[];
  navSignup: number[];
  navPinned: number[];
  renamed: number[];
  titled: number[];
  stopped: number[];
  edited: number[];
  shorter: number[];
  practical: number[];
  copied: number[];
  readAloud: number[];
  dictated: number[];
  waAsked: number[];
  waConnected: number[];
  waWrote: number[];
  waLeft: number[];
  followShown: number[];
  followUsed: number[];
}

interface Counted {
  name: string;
  at: number;
  detail: string | null;
  /** The person (people's key: the account, or `anon:` and the browser id), if any. */
  who: string | null;
}

interface CountedNudge {
  user: string;
  type: string;
  sent: number;
  clicked: number | null;
  delivered: boolean;
  /** Delivered and opened. */
  opened: boolean;
  /** The last nudge its person got before a stop or a pause. */
  stopped: boolean;
}

export interface Prepared {
  people: Map<string, Person>;
  /** The events counted (the team's left out), a deleted account's too. */
  events: Counted[];
  /** The accounts that are not the team's. */
  accounts: MiraUserRow[];
  /** Each account's sign-up method: its first sign-in's ("email", "google"). */
  methods: Map<string, string | null>;
  /** The day of Mira's first record, the team's included. */
  firstDay: string | null;
  /** Nudges sent to accounts that are not the team's. */
  nudges: CountedNudge[];
  withResult: Set<string>;
  /** Each account's body checks (not the team's), oldest first. */
  bodyChecks: Map<string, Array<{ at: number; score: number }>>;
  /**
   * Who a row read outside mira_ap_events belongs to, by the rules above: its account (a browser
   * that signed in is that account), `anon:` its browser, or null for the team's (voice, 22 Nov).
   */
  personOf: (row: { anon_id: string | null; user_id: string | null; team?: true }) => string | null;
}

const dayOfHour = new Map<number, string>();
/** An instant's Berlin day. Berlin is whole hours off UTC, so it is looked up once per hour. */
function dayOf(at: number): string {
  const hour = Math.floor(at / HOUR_MS);
  let day = dayOfHour.get(hour);
  if (!day) dayOfHour.set(hour, (day = reportingDay(new Date(hour * HOUR_MS))));
  return day;
}

/** A person's messages (oldest first) split wherever more than 30 minutes pass between two. */
function sessions(msgs: number[]): number[][] {
  const out: number[][] = [];
  for (const m of msgs) {
    const last = out.at(-1);
    if (last && m - last.at(-1)! <= SESSION_GAP_MS) last.push(m);
    else out.push([m]);
  }
  return out;
}

/** A person's conversations (sessions of 3+ messages), each by the time of its 3rd message. */
export function conversationsOf(msgs: number[]): number[] {
  return sessions(msgs)
    .filter((s) => s.length >= CONVERSATION_MSGS)
    .map((s) => s[CONVERSATION_MSGS - 1]!);
}

/** The session that begins with the person's first message at or after `t`. */
const sessionFrom = (msgs: number[], t: number): number[] =>
  sessions(msgs.filter((m) => m >= t))[0] ?? [];

export function prepare(data: MiraData): Prepared {
  // The team: accounts with a team address or marked is_team, and the accounts and browsers
  // that sent anything from a team browser, with all they did before it was marked.
  const staff = new Set(
    data.users.filter((u) => isStaffEmail(u.email) || u.is_team).map((u) => u.id)
  );
  const teamBrowsers = new Set<string>();
  for (const e of data.events) {
    if (!e.team) continue;
    if (e.user_id) staff.add(e.user_id);
    if (e.anon_id) teamBrowsers.add(e.anon_id);
  }
  const accounts = data.users.filter((u) => !staff.has(u.id));
  const byId = new Map(accounts.map((u) => [u.id, u]));
  // A browser is the account it first signed in to; an account's method is its first sign-in's.
  const signedIn = new Map<string, string>();
  const firstSignIn = new Map<string, { at: number; method: string | null }>();
  for (const e of data.events) {
    if (e.name !== "signup_completed" || !e.user_id) continue;
    if (e.anon_id && !signedIn.has(e.anon_id)) signedIn.set(e.anon_id, e.user_id);
    const known = firstSignIn.get(e.user_id);
    if (!known || e.at < known.at) firstSignIn.set(e.user_id, { at: e.at, method: e.detail });
  }
  const people = new Map<string, Person>();
  const events: Counted[] = [];
  /** Each account's stops and pauses of its nudges. */
  const stops = new Map<string, number[]>();
  let first = Infinity;
  for (const e of data.events) {
    const { at } = e;
    first = Math.min(first, at);
    const user = e.user_id ?? (e.anon_id ? signedIn.get(e.anon_id) : undefined) ?? null;
    if ((user && staff.has(user)) || e.team || (e.anon_id && teamBrowsers.has(e.anon_id))) {
      continue;
    }
    const key = user ?? (e.anon_id ? `anon:${e.anon_id}` : null);
    events.push({ name: e.name, at, detail: e.detail, who: key });
    if (
      user &&
      (e.name === "nudge_stopped" || (e.name === "nudge_prefs_saved" && e.detail === "pause"))
    ) {
      stops.set(user, [...(stops.get(user) ?? []), at]);
    }
    if (!key) continue;
    let p = people.get(key);
    if (!p) {
      p = {
        starts: [],
        msgs: [],
        opens: [],
        consents: [],
        gates: [],
        msgDays: new Map(),
        convs: [],
        account: user ? (byId.get(user) ?? null) : null,
        answered: new Set(),
        topics: [],
        refers: [],
        bodyOffers: [],
        bodyStarts: [],
        tipShown: [],
        tipOpened: [],
        styleSaved: [],
        sessions: [],
        from: null,
        checks: [],
        navPlaces: [],
        navChats: [],
        navNew: [],
        navMenu: [],
        navClosed: [],
        navSearch: [],
        navLocked: [],
        navSignup: [],
        navPinned: [],
        renamed: [],
        titled: [],
        stopped: [],
        edited: [],
        shorter: [],
        practical: [],
        copied: [],
        readAloud: [],
        dictated: [],
        waAsked: [],
        waConnected: [],
        waWrote: [],
        waLeft: [],
        followShown: [],
        followUsed: [],
      };
      people.set(key, p);
    }
    if (e.source && (!p.from || at < p.from.at)) p.from = { at, source: e.source };
    if (e.name === "chat_started") {
      const chip = e.detail === null ? null : Number(e.detail);
      p.starts.push({ at, chip: Number.isInteger(chip) ? chip : null, anon: e.user_id === null });
    } else if (e.name === "message_sent") p.msgs.push(at);
    else if (e.name === "chat_opened") p.opens.push(at);
    else if (e.name === "consent_given") p.consents.push(at);
    else if (e.name === "gate_shown") p.gates.push(at);
    else if (e.name === "intake_answered" && e.detail) p.answered.add(e.detail);
    else if (e.name === "chat_topic" && e.detail) p.topics.push({ at, topic: e.detail });
    else if (e.name === "referred") p.refers.push(at);
    else if (e.name === "body_check_offered") p.bodyOffers.push(at);
    else if (e.name === "body_check_started") p.bodyStarts.push(at);
    else if (e.name === "style_tip_shown") p.tipShown.push(at);
    else if (e.name === "style_tip_opened") p.tipOpened.push(at);
    else if (e.name === "style_saved") p.styleSaved.push(at);
    else if (CHECK_EVENTS.has(e.name)) p.checks.push({ at, ...CHECK_EVENTS.get(e.name)! });
    else if (e.name.startsWith("nav_place_")) {
      const place = e.name.slice("nav_place_".length) as NavPlace;
      if ((NAV_PLACES as readonly string[]).includes(place)) p.navPlaces.push({ at, place });
    } else if (e.name === "nav_chat_opened") p.navChats.push(at);
    else if (e.name === "nav_new_chat") p.navNew.push(at);
    else if (e.name === "nav_menu_opened") p.navMenu.push(at);
    else if (e.name === "nav_sidebar_closed") p.navClosed.push(at);
    else if (e.name === "nav_search_opened") p.navSearch.push(at);
    else if (e.name === "nav_locked_opened") p.navLocked.push(at);
    else if (e.name === "nav_signup_opened") p.navSignup.push(at);
    else if (e.name === "nav_chat_pinned") p.navPinned.push(at);
    else if (e.name === "chat_renamed") p.renamed.push(at);
    else if (e.name === "chat_titled") p.titled.push(at);
    else if (e.name === "reply_stopped") p.stopped.push(at);
    else if (e.name === "message_edited") p.edited.push(at);
    else if (e.name === "reply_rewritten_shorter") p.shorter.push(at);
    else if (e.name === "reply_rewritten_practical") p.practical.push(at);
    else if (e.name === "reply_copied") p.copied.push(at);
    else if (e.name === "reply_read_aloud") p.readAloud.push(at);
    else if (e.name === "dictation_started") p.dictated.push(at);
    else if (e.name === "whatsapp_connect_started") p.waAsked.push(at);
    else if (e.name === "whatsapp_connected") p.waConnected.push(at);
    else if (e.name === "whatsapp_message") p.waWrote.push(at);
    else if (e.name === "whatsapp_disconnected") p.waLeft.push(at);
    else if (e.name === "followup_shown") p.followShown.push(at);
    else if (e.name === "followup_used") p.followUsed.push(at);
    else if (e.name.startsWith("session_") || e.name === "minor_stop") {
      p.sessions.push({ at, name: e.name });
    }
  }
  for (const p of people.values()) {
    p.starts.sort((a, b) => a.at - b.at);
    p.msgs.sort((a, b) => a - b);
    p.msgs.forEach((m, i) => {
      // A gap of 5 minutes or less is time with Mira, on the later message's day.
      const gap = i ? m - p.msgs[i - 1]! : Infinity;
      const day = dayOf(m);
      p.msgDays.set(day, (p.msgDays.get(day) ?? 0) + (gap <= ACTIVE_GAP_MS ? gap : 0));
    });
    p.convs = conversationsOf(p.msgs);
    p.refers.sort((a, b) => a - b);
    p.checks.sort((a, b) => a.at - b.at);
  }

  const bodyChecks = new Map<string, Array<{ at: number; score: number }>>();
  for (const b of data.bodyChecks ?? []) {
    if (staff.has(b.user_id)) continue;
    const list = bodyChecks.get(b.user_id) ?? [];
    list.push({ at: Date.parse(b.created_at), score: b.score });
    bodyChecks.set(b.user_id, list);
  }
  for (const list of bodyChecks.values()) list.sort((a, b) => a.at - b.at);

  const nudges: CountedNudge[] = (data.nudges ?? [])
    .filter((n) => !staff.has(n.user_id))
    .map((n) => ({
      user: n.user_id,
      type: n.type,
      sent: Date.parse(n.sent_at),
      clicked: n.clicked_at ? Date.parse(n.clicked_at) : null,
      delivered: Boolean(n.delivered_at),
      opened: Boolean(n.delivered_at && n.opened_at),
      stopped: false,
    }));
  // A stop or pause counts against the last nudge its person got before it.
  for (const [user, times] of stops) {
    const theirs = nudges.filter((n) => n.user === user).sort((a, b) => a.sent - b.sent);
    for (const t of times) {
      const last = theirs.findLast((n) => n.sent < t);
      if (last) last.stopped = true;
    }
  }

  const personOf: Prepared["personOf"] = (row) => {
    const user = row.user_id ?? (row.anon_id ? signedIn.get(row.anon_id) : undefined) ?? null;
    if ((user && staff.has(user)) || row.team || (row.anon_id && teamBrowsers.has(row.anon_id))) {
      return null;
    }
    return user ?? (row.anon_id ? `anon:${row.anon_id}` : null);
  };

  return {
    personOf,
    people,
    events,
    accounts,
    methods: new Map([...firstSignIn].map(([id, s]) => [id, s.method])),
    firstDay: Number.isFinite(first) ? dayOf(first) : null,
    withResult: data.withResult,
    nudges,
    bodyChecks,
  };
}

interface Win {
  since: number;
  until: number;
}

function win(from: string, to: string): Win {
  const w = windowOf({ from, to });
  return { since: w.since.getTime(), until: w.until.getTime() };
}

const within = (at: number, w: Win) => at >= w.since && at < w.until;

interface Flags {
  opened: boolean;
  /** Gave the first-message consent by the range's end; an account's sign-up includes it. */
  consented: boolean;
  /** Started a chat in the range. */
  started: boolean;
  /** Conversations that reached their 3rd message in the range, and since the beta began. */
  convsIn: number;
  convs: number;
  /** Had a free account by the range's end. */
  account: boolean;
  /** The first chat they started signed out in the range. */
  anonStart: number | null;
}

function flags(p: Person, w: Win): Flags {
  const done = p.convs.filter((t) => t < w.until);
  const account = p.account !== null && Date.parse(p.account.created_at) < w.until;
  return {
    opened: p.opens.some((at) => within(at, w)),
    consented: account || p.consents.some((at) => at < w.until),
    started: p.starts.some((s) => within(s.at, w)),
    convsIn: done.filter((t) => t >= w.since).length,
    convs: done.length,
    account,
    anonStart: p.starts.find((s) => s.anon && within(s.at, w))?.at ?? null,
  };
}

export interface Nps {
  /** Scores given (0 to 10), and "Not now" taps. */
  answers: number;
  notNow: number;
  promoters: number;
  detractors: number;
  /** % promoters (9–10) − % detractors (0–6) of the scores given: −100 to +100. */
  score: number | null;
}

function npsOf(scores: Array<string | null>): Nps {
  const given = scores.filter((s): s is string => s !== null).map(Number);
  const promoters = given.filter((s) => s >= 9).length;
  const detractors = given.filter((s) => s <= 6).length;
  return {
    answers: given.length,
    notNow: scores.length - given.length,
    promoters,
    detractors,
    score: given.length ? (100 * (promoters - detractors)) / given.length : null,
  };
}

export interface NudgeCounts {
  sent: number;
  delivered: number;
  /** Of the delivered, opened (Apple Mail's privacy opens included). */
  opened: number;
  clicked: number;
  /** Clicked, then a message within 24 h of the click; the messages of those conversations. */
  started: number;
  messages: number;
  /** Of the delivered, the last nudge before a stop or pause. */
  stopped: number;
}

/**
 * The nudges sent in the range. One "started a conversation" when its person wrote within 24 h
 * of clicking it; that conversation's messages are theirs from then to a gap over 30 minutes.
 */
function nudgeCounts(prep: Prepared, w: Win, type?: string): NudgeCounts {
  const out = { sent: 0, delivered: 0, opened: 0, clicked: 0, started: 0, messages: 0, stopped: 0 };
  for (const n of prep.nudges) {
    if (!within(n.sent, w) || (type && n.type !== type)) continue;
    out.sent++;
    if (n.delivered) out.delivered++;
    if (n.opened) out.opened++;
    if (n.delivered && n.stopped) out.stopped++;
    if (n.clicked === null) continue;
    out.clicked++;
    const said = sessionFrom(prep.people.get(n.user)?.msgs ?? [], n.clicked);
    if (said.length && said[0]! < n.clicked + NUDGE_REPLY_MS) {
      out.started++;
      out.messages += said.length;
    }
  }
  return out;
}

/** The people a nudge in the range found 7+ days without a message, and who wrote within 48 h. */
function reactivated(prep: Prepared, w: Win): { back: number; of: number } {
  const away = new Set<string>();
  const back = new Set<string>();
  for (const n of prep.nudges) {
    if (!within(n.sent, w)) continue;
    const msgs = prep.people.get(n.user)?.msgs ?? [];
    if (msgs.some((m) => m < n.sent && m >= n.sent - INACTIVE_MS)) continue;
    away.add(n.user);
    if (msgs.some((m) => m >= n.sent && m < n.sent + REACTIVATED_MS)) back.add(n.user);
  }
  return { back: back.size, of: away.size };
}

export interface Figures {
  /** Conversations in the range (by their 3rd message), and the people who had them. */
  conversations: number;
  conversed: number;
  /** Of them: with 10 conversations so far. */
  passedTen: number;
  /**
   * People who started a chat signed out in the range; of them, those with an account created
   * after it, by the range's end.
   */
  anonChatters: number;
  converted: number;
  /** Accounts created in the range. */
  signups: number;
  dau: number | null;
  wau: number | null;
  /** Time with Mira (ms) per active account and day. */
  timeSpent: number | null;
  ups: number;
  downs: number;
  crisis: number;
  /** Replies Mira declined (support lines instead), and coaching stopped for someone under 18. */
  declined: number;
  minorStops: number;
  nps: Nps;
  weekFour: { returned: number; of: number };
  nudge: NudgeCounts;
  reactivated: { back: number; of: number };
  body: BodyChange;
  /** Referrals to a therapist or doctor, at most one per person and conversation. */
  referred: number;
}

export interface BodyChange {
  /** Four-week body checks finished in the range, each against its person's first. */
  pairs: number;
  improved: number;
  worse: number;
  /** The average change in score (points on the 1 to 5 scale). */
  change: number | null;
}

/**
 * The four-week body checks finished in the range: each person's first check after 28 days or
 * more, against their first. Improved or worse at BODY_RELIABLE_CHANGE or more, else no clear
 * change. Without a control group this is change, not cause.
 */
function bodyChange(prep: Prepared, w: Win): BodyChange {
  const changes: number[] = [];
  for (const list of prep.bodyChecks.values()) {
    const base = list[0];
    const follow = base && list.find((c) => c.at - base.at >= FOLLOW_UP_DAYS * 24 * HOUR_MS);
    if (!base || !follow || !within(follow.at, w)) continue;
    // In hundredths, so 3.5 → 4.3 is 0.8 and not 0.7999….
    changes.push(Math.round((follow.score - base.score) * 100) / 100);
  }
  return {
    pairs: changes.length,
    improved: changes.filter((c) => c >= BODY_RELIABLE_CHANGE).length,
    worse: changes.filter((c) => c <= -BODY_RELIABLE_CHANGE).length,
    change: mean(changes),
  };
}

/** Referrals in the range; one within 30 minutes of the person's last is the same conversation's. */
function referrals(prep: Prepared, w: Win): number {
  let n = 0;
  for (const p of prep.people.values()) {
    p.refers.forEach((at, i) => {
      if (within(at, w) && (i === 0 || at - p.refers[i - 1]! > SESSION_GAP_MS)) n++;
    });
  }
  return n;
}

/** Every tile's figure for one range: the range itself, the one before, or a trend point. */
export function figures(prep: Prepared, from: string, to: string, today: string): Figures {
  const w = win(from, to);
  let conversations = 0;
  let conversed = 0;
  let passedTen = 0;
  let anonChatters = 0;
  let converted = 0;
  for (const p of prep.people.values()) {
    const f = flags(p, w);
    conversations += f.convsIn;
    if (f.convsIn) {
      conversed++;
      if (f.convs >= 10) passedTen++;
    }
    if (f.anonStart !== null) {
      anonChatters++;
      const created = p.account ? Date.parse(p.account.created_at) : NaN;
      if (created > f.anonStart && created < w.until) converted++;
    }
  }
  const inRange = prep.events.filter((e) => within(e.at, w));
  const count = (name: string, detail?: string) =>
    inRange.filter((e) => e.name === name && (detail === undefined || e.detail === detail)).length;
  const fourth = cohorts(prep, to, today, 5).filter((c) => c.cells[4]);
  return {
    conversations,
    conversed,
    passedTen,
    anonChatters,
    converted,
    signups: prep.accounts.filter((a) => within(Date.parse(a.created_at), w)).length,
    ...active(prep, from, to),
    ups: count("rating", "1"),
    downs: count("rating", "-1"),
    crisis: count("crisis_shown"),
    declined: count("reply_declined"),
    minorStops: count("minor_stop"),
    nps: npsOf(inRange.filter((e) => e.name === "nps").map((e) => e.detail)),
    nudge: nudgeCounts(prep, w),
    reactivated: reactivated(prep, w),
    body: bodyChange(prep, w),
    referred: referrals(prep, w),
    weekFour: {
      returned: fourth.reduce((n, c) => n + c.cells[4]!.active, 0),
      of: fourth.reduce((n, c) => n + c.users, 0),
    },
  };
}

/**
 * DAU % and WAU %: each day, the share of the accounts open by then that sent a message that
 * day, or in the 7 days to it; averaged over the range's days that had an account. Daily time
 * spent: each day, the average time with Mira of the accounts that wrote that day; averaged
 * over the range's days that had one.
 */
function active(
  prep: Prepared,
  from: string,
  to: string
): { dau: number | null; wau: number | null; timeSpent: number | null } {
  const dau: number[] = [];
  const wau: number[] = [];
  const time: number[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const end = reportingDayStart(addDays(d, 1)).getTime();
    const open = prep.accounts.filter((a) => Date.parse(a.created_at) < end);
    if (!open.length) continue;
    const week = Array.from({ length: 7 }, (_, k) => addDays(d, -k));
    const days = open.map((a) => prep.people.get(a.id)?.msgDays);
    const wrote = days.filter((s) => s?.has(d));
    dau.push(wrote.length / open.length);
    wau.push(days.filter((s) => week.some((x) => s?.has(x))).length / open.length);
    if (wrote.length) time.push(wrote.reduce((t, s) => t + s!.get(d)!, 0) / wrote.length);
  }
  return { dau: mean(dau), wau: mean(wau), timeSpent: mean(time) };
}

const monday = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

export interface CohortRow {
  /** The sign-up week's Monday. */
  week: string;
  users: number;
  /**
   * Week 0 (the sign-up week) on, Monday to Sunday: how many of the week's accounts sent a
   * message that week, and their conversations so far (all of them, by its end). Null until
   * the week is over.
   */
  cells: Array<{ active: number; convos: number } | null>;
}

/** The accounts by sign-up week, to the range's last day, oldest first. */
export function cohorts(prep: Prepared, to: string, today: string, weeks = 8): CohortRow[] {
  const groups = new Map<string, MiraUserRow[]>();
  for (const a of prep.accounts) {
    const day = dayOf(Date.parse(a.created_at));
    if (day > to) continue;
    const w = monday(day);
    groups.set(w, [...(groups.get(w) ?? []), a]);
  }
  return [...groups.keys()].sort().map((week) => {
    const users = groups.get(week)!;
    const cells = Array.from({ length: weeks }, (_, k) => {
      const start = addDays(week, 7 * k);
      const end = addDays(start, 6);
      if (end > to || end >= today) return null;
      const until = reportingDayStart(addDays(end, 1)).getTime();
      const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      let active = 0;
      let convos = 0;
      for (const u of users) {
        const p = prep.people.get(u.id);
        if (!p) continue;
        if (days.some((d) => p.msgDays.has(d))) active++;
        convos += p.convs.filter((t) => t < until).length;
      }
      return { active, convos };
    });
    return { week, users: users.length, cells };
  });
}

export interface ChipRow {
  /** The starter chip as written, or "Their own words". */
  label: string;
  /** New chats in the range it opened, and their share of those with a chip recorded. */
  chats: number;
  share: number | null;
  /** Of those chats, the share that reached 3 messages before a gap over 30 minutes. */
  real: number | null;
}

/**
 * The starter chips before Hana's design (#861, live from 2026-12-02T00:15:31Z): a chat records
 * its chip's index in the list it was started from, and from 20 Nov 2026 (#750) to then it was
 * this one (mira-config.json at #750).
 */
const OLD_CHIPS_UNTIL = Date.parse("2026-12-02T00:15:31Z");
const OLD_CHIPS = [
  "What are body confidence root causes?",
  "How to solve body confidence issues?",
  "I avoid mirrors",
  "I hide during sex",
  "Compliments feel fake",
  "I compare myself a lot",
  "I don’t know where to start",
  "I’m not sure how to put it",
];

/**
 * Which starter chip opened the range's new chats, most used first, the person's own words last;
 * a chip of the list before 2 Dec 2026 only where it opened one of them.
 * ponytail: a chat records its chip's index, not its text, so a coach-studio version that changes
 * the chips (none is published yet) relabels the chats after it; log the chip's text to end this.
 */
function chips(prep: Prepared, w: Win): ChipRow[] {
  const today = miraConfig.starterChips;
  const rows = [
    ...today,
    ...OLD_CHIPS.map((c) => `${c} (until 2 Dec 2026)`),
    "Their own words",
  ].map((label) => ({ label, chats: 0, real: 0 }));
  const own = rows.at(-1)!;
  let all = 0;
  for (const p of prep.people.values()) {
    for (const s of p.starts) {
      if (s.chip === null || !within(s.at, w)) continue;
      const old = s.at < OLD_CHIPS_UNTIL;
      const list = old ? OLD_CHIPS : today;
      const row =
        s.chip === -1
          ? own
          : s.chip < list.length
            ? rows[(old ? today.length : 0) + s.chip]
            : undefined;
      if (!row) continue;
      all++;
      row.chats++;
      const third = sessionFrom(p.msgs, s.at - TOLERANCE_MS)[2];
      if (third !== undefined && third < w.until) row.real++;
    }
  }
  const out = rows.map((r) => ({
    label: r.label,
    chats: r.chats,
    share: ratio(r.chats, all),
    real: ratio(r.real, r.chats),
  }));
  const chipRows = out.slice(0, -1).filter((r, i) => i < today.length || r.chats > 0);
  return [...chipRows.sort((a, b) => b.chats - a.chats), out.at(-1)!];
}

/** What Mira knows of today's accounts: the five areas of Marcus's "Profile depth". */
function knowsOf(prep: Prepared): Knows {
  const rows = prep.accounts.map((a) => {
    const said = prep.people.get(a.id)?.answered ?? new Set<string>();
    return {
      rootCause: ROOT_CAUSE_QUESTIONS.every((q) => said.has(q)),
      baseline: (prep.bodyChecks.get(a.id)?.length ?? 0) > 0,
      goals: said.has(GOAL_QUESTION),
      style: Object.keys(a.style ?? {}).length > 0,
      result: prep.withResult.has(a.id),
    };
  });
  const count = (pick: (r: (typeof rows)[number]) => boolean) => rows.filter(pick).length;
  return {
    accounts: rows.length,
    rootCause: count((r) => r.rootCause),
    baseline: count((r) => r.baseline),
    goals: count((r) => r.goals),
    style: count((r) => r.style),
    result: count((r) => r.result),
    depth: mean(rows.map((r) => Object.values(r).filter(Boolean).length / 5)),
  };
}

/**
 * The range's new chats opened in the person's own words, by the topic Mira gave the first
 * message (a starter chip is its own row in the chips table), with the period before's shares.
 */
function topics(
  prep: Prepared,
  w: Win,
  before: Win | null
): { topics: TopicRow[]; untopical: number } {
  const tally = (range: Win) => {
    const n = new Map<string, number>();
    let all = 0;
    for (const p of prep.people.values()) {
      for (const t of p.topics) {
        if (!within(t.at, range)) continue;
        n.set(t.topic, (n.get(t.topic) ?? 0) + 1);
        all++;
      }
    }
    return { n, all };
  };
  const cur = tally(w);
  const prev = before ? tally(before) : null;
  let own = 0;
  for (const p of prep.people.values()) {
    own += p.starts.filter((st) => st.chip === -1 && within(st.at, w)).length;
  }
  const rows = (miraConfig.topics as Array<{ id: string; label: string; example: string }>).map(
    (t) => ({
      id: t.id,
      label: t.label,
      example: t.example,
      chats: cur.n.get(t.id) ?? 0,
      share: ratio(cur.n.get(t.id) ?? 0, cur.all),
      prevShare: prev ? ratio(prev.n.get(t.id) ?? 0, prev.all) : null,
    })
  );
  const other = rows.filter((r) => r.id === "other");
  return {
    topics: [...rows.filter((r) => r.id !== "other").sort((a, b) => b.chats - a.chats), ...other],
    untopical: Math.max(0, own - cur.all),
  };
}

/** People offered and starting the body check in the range, and the checks finished in it. */
function bodyFunnel(prep: Prepared, w: Win) {
  let offered = 0;
  let started = 0;
  for (const p of prep.people.values()) {
    if (p.bodyOffers.some((at) => within(at, w))) offered++;
    if (p.bodyStarts.some((at) => within(at, w))) started++;
  }
  let baselines = 0;
  let followUps = 0;
  for (const list of prep.bodyChecks.values()) {
    list.forEach((c, i) => {
      if (!within(c.at, w)) return;
      if (i === 0) baselines++;
      else followUps++;
    });
  }
  return { offered, started, baselines, followUps };
}

/**
 * The coaching-style tip in the range: the people shown it; of them, those who opened the panel
 * from it, and those who saved a style after first seeing it, by the range's end.
 */
/**
 * Weekly sessions in the range: the people who booked one; the sessions in place at the range's
 * end (booked, and not since cancelled or ended by an under-18 stop, whatever their reminders);
 * the reminder emails sent; the reminded starts opened within 30 minutes of their time; the
 * people who cancelled.
 */
function weeklySessions(prep: Prepared, w: Win) {
  const out = { scheduled: 0, active: 0, reminders: 0, attended: 0, cancelled: 0 };
  const states = new Set(["session_scheduled", "session_cancelled", "minor_stop"]);
  for (const p of prep.people.values()) {
    if (!p.sessions.length) continue;
    const inRange = p.sessions.filter((e) => within(e.at, w));
    const count = (name: string) => inRange.filter((e) => e.name === name).length;
    if (count("session_scheduled")) out.scheduled++;
    if (count("session_cancelled")) out.cancelled++;
    out.reminders += count("session_reminder_sent");
    out.attended += count("session_attended");
    const last = p.sessions
      .filter((e) => e.at < w.until && states.has(e.name))
      .sort((a, b) => a.at - b.at)
      .at(-1);
    if (last?.name === "session_scheduled") out.active++;
  }
  return out;
}

/**
 * The sidebar and the phone menu (29 Nov 2026): of the signed-in people who opened the chat or
 * used the sidebar or menu in the range, how many used it (a place, a chat or New chat), people per
 * place opened from it, and how many went back into a chat, started a new one, opened the phone
 * menu or closed the sidebar. Each person counts once per row.
 */
export interface MenuFigures {
  people: number;
  used: number;
  places: Record<NavPlace, number>;
  chats: number;
  newChats: number;
  menu: number;
  closed: number;
  /** Opened Search chats. */
  search: number;
  /** Pinned a chat (in this browser). */
  pinned: number;
  /** Renamed a chat from its ⋯. */
  renamed: number;
  /** Had a chat named by Mira from its first words. */
  titled: number;
  /**
   * Signed out: browsers without an account that opened the chat or used the sidebar or menu in
   * the range, the base of the two rows below (round 4, 13 Dec 2026: they were shown as a share of
   * the signed-in people, "2 (200.0%)").
   */
  guests: number;
  /** Signed out: browsers that tried a part that needs an account (Search chats, Your chats). */
  guestLocked: number;
  /** Signed out: browsers that went on to sign up from the sidebar, the menu or its prompt. */
  guestSignup: number;
}

function menuFigures(prep: Prepared, w: Win): MenuFigures {
  const places = new Map<NavPlace, number>(NAV_PLACES.map((p) => [p, 0]));
  const out: MenuFigures = {
    people: 0,
    used: 0,
    places: {} as Record<NavPlace, number>,
    chats: 0,
    newChats: 0,
    menu: 0,
    closed: 0,
    search: 0,
    pinned: 0,
    renamed: 0,
    titled: 0,
    guests: 0,
    guestLocked: 0,
    guestSignup: 0,
  };
  for (const p of prep.people.values()) {
    const any = (times: number[]) => times.some((at) => within(at, w));
    const opened = p.navPlaces.filter((e) => within(e.at, w));
    const used = opened.length > 0 || any(p.navChats) || any(p.navNew);
    const touched = [p.opens, p.navMenu, p.navClosed, p.navSearch, p.renamed, p.titled].some(any);
    // Signed out (1 Dec 2026): the same sidebar, with search and the chats behind an account.
    if (!p.account) {
      const locked = any(p.navLocked);
      const signup = any(p.navSignup);
      if (used || touched || locked || signup) out.guests++;
      if (locked) out.guestLocked++;
      if (signup) out.guestSignup++;
      continue;
    }
    if (!used && !touched) continue;
    out.people++;
    if (used) out.used++;
    for (const place of new Set(opened.map((e) => e.place))) {
      places.set(place, (places.get(place) ?? 0) + 1);
    }
    if (any(p.navChats)) out.chats++;
    if (any(p.navNew)) out.newChats++;
    if (any(p.navMenu)) out.menu++;
    if (any(p.navClosed)) out.closed++;
    if (any(p.navSearch)) out.search++;
    if (any(p.navPinned)) out.pinned++;
    if (any(p.renamed)) out.renamed++;
    if (any(p.titled)) out.titled++;
  }
  return { ...out, places: Object.fromEntries(places) as Record<NavPlace, number> };
}

/** Accounts on WhatsApp in the range (1 Jan 2027), each once per row; `people` did any of it. */
export type WhatsAppFigures = {
  people: number;
  asked: number;
  connected: number;
  wrote: number;
  left: number;
};
function whatsappFigures(prep: Prepared, w: Win): WhatsAppFigures {
  const people = [...prep.people.values()];
  const did = (...rows: number[][]) => rows.some((times) => times.some((at) => within(at, w)));
  return {
    people: people.filter((p) => did(p.waAsked, p.waConnected, p.waWrote, p.waLeft)).length,
    asked: people.filter((p) => did(p.waAsked)).length,
    connected: people.filter((p) => did(p.waConnected)).length,
    wrote: people.filter((p) => did(p.waWrote)).length,
    left: people.filter((p) => did(p.waLeft)).length,
  };
}

/** Mira's reply tools (29 Nov 2026): people who wrote to her in the range, and who used each. */
export interface ToolFigures {
  people: number;
  stopped: number;
  edited: number;
  shorter: number;
  practical: number;
  copied: number;
  readAloud: number;
  dictated: number;
  followShown: number;
  followUsed: number;
}

function toolFigures(prep: Prepared, w: Win): ToolFigures {
  const out: ToolFigures = {
    people: 0,
    stopped: 0,
    edited: 0,
    shorter: 0,
    practical: 0,
    copied: 0,
    readAloud: 0,
    dictated: 0,
    followShown: 0,
    followUsed: 0,
  };
  for (const p of prep.people.values()) {
    const any = (times: number[]) => times.some((at) => within(at, w));
    if (!any(p.msgs)) continue;
    out.people++;
    if (any(p.stopped)) out.stopped++;
    if (any(p.edited)) out.edited++;
    if (any(p.shorter)) out.shorter++;
    if (any(p.practical)) out.practical++;
    if (any(p.copied)) out.copied++;
    if (any(p.readAloud)) out.readAloud++;
    if (any(p.dictated)) out.dictated++;
    if (any(p.followShown)) out.followShown++;
    if (any(p.followUsed)) out.followUsed++;
  }
  return out;
}

function styleTipFunnel(prep: Prepared, w: Win) {
  const out = { shown: 0, opened: 0, saved: 0 };
  for (const p of prep.people.values()) {
    const shown = p.tipShown.filter((at) => within(at, w));
    if (!shown.length) continue;
    out.shown++;
    if (p.tipOpened.some((at) => within(at, w))) out.opened++;
    const first = Math.min(...shown);
    if (p.styleSaved.some((at) => at > first && at < w.until)) out.saved++;
  }
  return out;
}

/**
 * The people who opened Mira in the range, by where they first came from, and of them those who
 * started a chat and created an account in the range. Most opened first, nothing recorded last.
 */
function sources(prep: Prepared, w: Win): SourceRow[] {
  const rows = new Map<string | null, SourceRow>();
  for (const p of prep.people.values()) {
    if (!p.opens.some((at) => within(at, w))) continue;
    const source = p.from?.source ?? null;
    let r = rows.get(source);
    if (!r) {
      const label = source === null ? "Not recorded" : source === DIRECT ? "Direct" : source;
      rows.set(source, (r = { source, label, opened: 0, started: 0, accounts: 0, rate: null }));
    }
    r.opened++;
    if (p.starts.some((s) => within(s.at, w))) r.started++;
    if (p.account && within(Date.parse(p.account.created_at), w)) r.accounts++;
  }
  return [...rows.values()]
    .map((r) => ({ ...r, rate: ratio(r.accounts, r.opened) }))
    .sort(
      (a, b) =>
        Number(a.source === null) - Number(b.source === null) ||
        b.opened - a.opened ||
        String(a.source).localeCompare(String(b.source))
    );
}

export interface SelfChecks {
  /** Per check, in the range: starts, finishes, finishes ÷ starts, and finishes that were retakes. */
  checks: Array<{
    id: string;
    title: string;
    started: number;
    finished: number;
    completion: number | null;
    retakes: number;
  }>;
  /** Of today's accounts that finished a check, those that let Mira use their results. */
  miraUse: { on: number; of: number };
  /** Times the mood check's question 9 opened the support lines, in the range. */
  supportShown: number;
}

/** The self-checks in the range (and the "Mira may use" share, today). */
function selfChecks(prep: Prepared, w: Win): SelfChecks {
  const checks = CHECKS.map((c) => {
    let started = 0;
    let finished = 0;
    let retakes = 0;
    for (const p of prep.people.values()) {
      const mine = p.checks.filter((e) => e.check === c.id);
      const firstDone = mine.find((e) => e.done);
      for (const e of mine) {
        if (!within(e.at, w)) continue;
        if (!e.done) started++;
        else {
          finished++;
          if (e !== firstDone) retakes++;
        }
      }
    }
    return {
      id: c.id,
      title: c.title,
      started,
      finished,
      completion: started ? Math.min(1, finished / started) : null,
      retakes,
    };
  });
  const finishers = prep.accounts.filter((a) => prep.people.get(a.id)?.checks.some((e) => e.done));
  return {
    checks,
    miraUse: { on: finishers.filter((a) => a.use_checks).length, of: finishers.length },
    supportShown: prep.events.filter((e) => e.name === "check_support_shown" && within(e.at, w))
      .length,
  };
}

const PER_USER = [
  { label: "1 conversation", min: 1, max: 1 },
  { label: "2–3", min: 2, max: 3 },
  { label: "4–9", min: 4, max: 9 },
  { label: "10–19", min: 10, max: 19 },
  { label: "20+", min: 20, max: Infinity },
];

export interface MiraStep {
  key: string;
  label: string;
  note: string;
  /** People; null where nothing can be counted yet. */
  n: number | null;
  ofFirst: number | null;
  ofPrev: number | null;
}

export interface TopicRow {
  id: string;
  label: string;
  /** A paraphrased example from the design, never a person's words. */
  example: string;
  /** New chats in the range opened in the person's own words with this topic, and their share. */
  chats: number;
  share: number | null;
  /** The share in the period before, when the page compares. */
  prevShare: number | null;
}

export interface Knows {
  accounts: number;
  /** Answered where it shows up and when it started (the intake's root-cause questions). */
  rootCause: number;
  /** Did the first body check. */
  baseline: number;
  /** Said what they would do if it felt easier (the intake's goal question). */
  goals: number;
  /** A coaching style saved. */
  style: number;
  /** A LoveIQ result Mira may use. */
  result: number;
  /** Profile depth: the average share of the five areas Mira knows, per account. */
  depth: number | null;
}

export interface SourceRow {
  /** The link's utm_source, an untagged visit's referring site, DIRECT, or null: not recorded. */
  source: string | null;
  /** As the page writes it. */
  label: string;
  /** People who opened Mira in the range; of them, who started a chat and created an account. */
  opened: number;
  started: number;
  accounts: number;
  /** accounts ÷ opened. */
  rate: number | null;
}

export interface SettingsShare {
  label: string;
  n: number;
  share: number | null;
}

/** AP › Mira › Settings: how today's accounts set Mira up, and how often people change it. */
export interface SettingsKpi {
  accounts: number;
  theme: SettingsShare[];
  textSize: SettingsShare[];
  replyLanguage: SettingsShare[];
  /**
   * Changes per week (its Monday), oldest first: of the 8 weeks to the range's last day, those
   * that reach Mira's first record (a week before her is no week of zeros).
   */
  weeks: Array<{ week: string; theme: number; textSize: number; replyLanguage: number }>;
}

/** Settings reached production with the MVP (#861, live 2 Dec 2026 at 01:15 Berlin). */
const SETTINGS_FROM = "2026-12-02";

const CHANGES = new Map<string, "theme" | "textSize" | "replyLanguage">([
  ["theme_changed", "theme"],
  ["text_size_changed", "textSize"],
  ["reply_language_changed", "replyLanguage"],
]);

/**
 * Today's accounts by their theme, text size and reply language (never chosen counts as the
 * default: System, Default, Match my messages), and the changes in each week: every change made
 * in Settings.
 */
export function settingsKpi(prep: Prepared, to: string): SettingsKpi {
  const accounts = prep.accounts.length;
  /** Each option's accounts; an account that never chose counts as the first (the default). */
  const shares = (
    pick: (a: MiraUserRow) => string | null | undefined,
    options: Array<[string, string]>
  ): SettingsShare[] => {
    const counts = new Map<string, number>(options.map(([v]) => [v, 0]));
    for (const a of prep.accounts) {
      const v = pick(a);
      const key = v && counts.has(v) ? v : options[0]![0];
      counts.set(key, counts.get(key)! + 1);
    }
    return options.map(([v, label]) => {
      const n = counts.get(v)!;
      return { label, n, share: ratio(n, accounts) };
    });
  };
  const [match, ...languages] = shares(
    (a) => a.reply_language,
    [
      ["match", "Match my messages (the default)"],
      ...REPLY_LANGUAGES.map((l): [string, string] => [l.code, l.name]),
    ]
  );
  const last = monday(to);
  const weeks = Array.from({ length: 8 }, (_, k) => ({
    week: addDays(last, 7 * (k - 7)),
    theme: 0,
    textSize: 0,
    replyLanguage: 0,
  }));
  for (const e of prep.events) {
    const kind = CHANGES.get(e.name);
    const day = kind ? dayOf(e.at) : null;
    const row = day && day <= to ? weeks.find((w) => w.week === monday(day)) : undefined;
    // eslint-disable-next-line security/detect-object-injection -- kind is a closed union.
    if (row && kind) row[kind]++;
  }
  return {
    accounts,
    theme: shares(
      (a) => a.theme,
      [
        ["system", "System (the default)"],
        ["light", "Light"],
        ["dark", "Dark"],
      ]
    ),
    textSize: shares(
      (a) => a.text_size,
      [
        ["default", "Default"],
        ["small", "Small"],
        ["large", "Large"],
      ]
    ),
    // Only the languages someone chose, most chosen first.
    replyLanguage: [match!, ...languages.filter((l) => l.n > 0).sort((a, b) => b.n - a.n)],
    // From the week Settings reached production with the MVP (2 Dec 2026): earlier weeks read 0
    // changes for a page nobody could open.
    weeks: weeks.filter(
      (w) =>
        prep.firstDay !== null &&
        addDays(w.week, 6) >= (prep.firstDay > SETTINGS_FROM ? prep.firstDay : SETTINGS_FROM)
    ),
  };
}

export interface VoiceFigures {
  /** Voice sessions that ended in the range (signed in or not), and the people who had them. */
  sessions: number;
  people: number;
  /** Their median length (ms). */
  median: number | null;
  /** Kept sessions with key points that ended in the range; of them, opened by its last day. */
  withPoints: number;
  opened: number;
  /** Sessions whose speech became text on the device (the rest: the browser's service). */
  device: number;
}

/** Talking to Mira by voice in the range, the team left out. */
export function voiceFigures(prep: Prepared, rows: MiraVoiceRow[], w: Win): VoiceFigures {
  const theirs = rows.filter((r) => prep.personOf(r) !== null);
  const ended = theirs.filter((r) => r.name === "voice_session_ended" && within(r.at, w));
  const opened = new Set(
    theirs
      .filter((r) => r.name === "voice_points_opened" && r.session && r.at < w.until)
      .map((r) => r.session)
  );
  const withPoints = ended.filter((r) => r.session && r.points > 0);
  return {
    sessions: ended.length,
    people: new Set(ended.map((r) => prep.personOf(r))).size,
    median: median(ended.flatMap((r) => (r.seconds === null ? [] : [r.seconds * 1000]))),
    withPoints: withPoints.length,
    opened: withPoints.filter((r) => opened.has(r.session)).length,
    device: ended.filter((r) => r.mode === "device").length,
  };
}

export interface VersionFigures {
  /** The published settings version; null: the settings in code. */
  version: number | null;
  replies: number;
  rated: number;
  ups: number;
}

/** Replies in the range per settings version, newest version first, the settings in code last. */
export function versionFigures(prep: Prepared, rows: MiraReplyRow[], w: Win): VersionFigures[] {
  const by = new Map<number | null, VersionFigures>();
  for (const r of rows) {
    if (!within(r.at, w) || prep.personOf(r) === null) continue;
    const f = by.get(r.version) ?? { version: r.version, replies: 0, rated: 0, ups: 0 };
    f.replies++;
    if (r.rating === 1 || r.rating === -1) f.rated++;
    if (r.rating === 1) f.ups++;
    by.set(r.version, f);
  }
  return [...by.values()].sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
}

/** A guide's card: from its landing page to the guide, in the range. */
export interface GuideFigures {
  id: GuideId;
  /** People (an account, or a browser before it signs in), the team left out. */
  landing: number;
  pressedBuy: number;
  opened: number;
  /** Sent Mira a message or a suggestion from her card inside the guide. */
  wroteToMira: number;
  /** Times: buy buttons pressed by place, the paywall's notices, why a checkout didn't open. */
  clicks: Record<string, number>;
  notices: Record<string, number>;
  failures: Record<string, number>;
  /**
   * Checkouts opened in the range (guide_purchase), not the team's, by how they stand now: paid
   * (a real amount), paid €0 (a code), refunded, expired unpaid, still open. Null: unreadable.
   */
  checkouts: {
    opened: number;
    paid: number;
    free: number;
    refunded: number;
    expired: number;
    open: number;
  } | null;
}

/**
 * The guides' cards for the range, a later guide's from its first event on; null when the events
 * can't be read.
 */
function guideFigures(
  prep: Prepared,
  rows: MiraGuideRow[] | null,
  purchases: GuidePurchaseRow[] | null,
  w: Win
): GuideFigures[] | null {
  if (!rows) return null;
  // A browser whose checkout is the team's (a test payment, or one from a team address) is the
  // team's: its buy press and its checkout's opening are written within milliseconds of each
  // other (11 Dec 2026's launch check: 2 to 5 ms apart).
  // ponytail: matched by time, fine at the guide's volume; keep the browser on the checkout if
  // two buyers ever press within the same second.
  const teamOpened = (purchases ?? [])
    .filter((p) => p.is_test || isStaffEmail(p.customer_email ?? ""))
    .map((p) => Date.parse(p.created_at));
  const teamBrowsers = new Set(
    rows
      .filter(
        (r) => r.name === "guide_buy_click" && teamOpened.some((t) => Math.abs(t - r.at) < 1000)
      )
      .map((r) => prep.personOf(r))
      .filter((p): p is string => p !== null)
  );
  return GUIDE_IDS.filter(
    (id) => id === BODY_CONFIDENCE_GUIDE || rows.some((r) => r.guide === id)
  ).map((id) =>
    oneGuide(
      id,
      prep,
      rows.filter((r) => r.guide === id && !teamBrowsers.has(prep.personOf(r) ?? "")),
      purchases?.filter((p) => p.guide === id) ?? null,
      w
    )
  );
}

function oneGuide(
  id: GuideId,
  prep: Prepared,
  rows: MiraGuideRow[],
  purchases: GuidePurchaseRow[] | null,
  w: Win
): GuideFigures {
  const people = new Map<string, Set<string>>();
  // Times per detail: buy buttons, the paywall's notices, a checkout's failures.
  const times = new Map(
    ["buy_click", "unlock_view", "checkout_failed"].map((k) => [k, new Map<string, number>()])
  );
  for (const r of rows) {
    const who = prep.personOf(r);
    if (who === null || !within(r.at, w)) continue;
    const name = r.name.slice("guide_".length);
    const seen = people.get(name) ?? new Set<string>();
    people.set(name, seen.add(who));
    const tally = times.get(name);
    if (tally && r.detail) tally.set(r.detail, (tally.get(r.detail) ?? 0) + 1);
  }
  const n = (name: string) => people.get(name)?.size ?? 0;
  const theirs = purchases?.filter(
    (p) =>
      !p.is_test && !isStaffEmail(p.customer_email ?? "") && within(Date.parse(p.created_at), w)
  );
  const status = (s: GuidePurchaseRow["status"], paid?: boolean) =>
    theirs!.filter(
      (p) => p.status === s && (paid === undefined || paid === (p.amount_cents ?? 0) > 0)
    ).length;
  return {
    id,
    landing: n("landing_view"),
    pressedBuy: n("buy_click"),
    opened: n("opened"),
    wroteToMira: new Set([
      ...(people.get("mira_chip") ?? []),
      ...(people.get("mira_message") ?? []),
    ]).size,
    clicks: Object.fromEntries(times.get("buy_click")!),
    notices: Object.fromEntries(times.get("unlock_view")!),
    failures: Object.fromEntries(times.get("checkout_failed")!),
    checkouts: theirs
      ? {
          opened: theirs.length,
          paid: status("paid", true),
          free: status("paid", false),
          refunded: status("refunded"),
          expired: status("expired"),
          open: status("pending"),
        }
      : null,
  };
}

/**
 * The "Sign-in" card (22 Nov 2026), the team left out: sign-ins in the range by method (every
 * sign-in logs signup_completed with its method), today's accounts with a passkey, the "Use Face
 * ID next time?" offer shown and accepted in the range (times: it shows once per browser), and in
 * the range how often people signed out everywhere and changed their email, sign-in codes were
 * emailed, and chats and accounts were deleted.
 */
export interface SignInFigures {
  byMethod: { email: number; google: number; passkey: number };
  /** Accounts with a passkey, of all accounts, today; null where it could not be read. */
  passkeys: { accounts: number; of: number } | null;
  offer: { shown: number; accepted: number };
  signedOutEverywhere: number;
  emailChanges: number;
  /** Sign-in codes emailed (to sign up or in), one chat deleted, an account deleted: times. */
  codesSent: number;
  chatsDeleted: number;
  accountsDeleted: number;
}

function signInFigures(prep: Prepared, w: Win, passkeyUsers: string[] | null): SignInFigures {
  const out: SignInFigures = {
    byMethod: { email: 0, google: 0, passkey: 0 },
    passkeys: null,
    offer: { shown: 0, accepted: 0 },
    signedOutEverywhere: 0,
    emailChanges: 0,
    codesSent: 0,
    chatsDeleted: 0,
    accountsDeleted: 0,
  };
  for (const e of prep.events) {
    if (!within(e.at, w)) continue;
    if (e.name === "signup_completed") {
      if (e.detail === "email" || e.detail === "google" || e.detail === "passkey") {
        out.byMethod[e.detail]++;
      }
    } else if (e.name === "passkey_offer_shown") out.offer.shown++;
    else if (e.name === "passkey_offer_accepted") out.offer.accepted++;
    else if (e.name === "signed_out_everywhere") out.signedOutEverywhere++;
    else if (e.name === "email_changed") out.emailChanges++;
    else if (e.name === "signup_code_sent") out.codesSent++;
    else if (e.name === "chat_deleted") out.chatsDeleted++;
    else if (e.name === "account_deleted") out.accountsDeleted++;
  }
  if (passkeyUsers) {
    const withKey = new Set(passkeyUsers);
    out.passkeys = {
      accounts: prep.accounts.filter((a) => withKey.has(a.id)).length,
      of: prep.accounts.length,
    };
  }
  return out;
}

export interface MiraPayload extends PageHead {
  tiles: Record<string, Tile>;
  funnel: MiraStep[];
  /** "Where people came from": the range's people who opened Mira, by their first source. */
  sources: SourceRow[];
  /** People shown the free-account card in the range, each once however often it showed. */
  gate: number;
  /** The range's sign-ups by their first sign-in's method. */
  signupsBy: { email: number; google: number };
  perUser: Array<{ label: string; n: number; share: number | null; pastTen: boolean }>;
  cohorts: CohortRow[];
  /** Today's accounts, and what Mira knows of them. */
  knows: Knows;
  /** Settings: today's accounts' choices, and the changes per week (settingsKpi). */
  settings: SettingsKpi;
  safety: {
    conversations: number;
    crisis: number;
    declined: number;
    minorStops: number;
    notHelpful: number;
    referred: number;
  };
  /** The "Make Mira yours" tip in the range (styleTipFunnel). */
  styleTip: { shown: number; opened: number; saved: number };
  /** Mira on WhatsApp in the range (whatsappFigures). */
  whatsapp: WhatsAppFigures;
  /** The sidebar and the phone menu in the range (menuFigures). */
  menu: MenuFigures;
  /** Mira's reply tools in the range (toolFigures). */
  tools: ToolFigures;
  /** The "Sign-in" card (signInFigures). */
  signIn: SignInFigures;
  /** Weekly sessions in the range (weeklySessions). */
  weeklySessions: {
    scheduled: number;
    active: number;
    reminders: number;
    attended: number;
    cancelled: number;
  };
  chips: ChipRow[];
  topics: TopicRow[];
  /** New chats in the range opened in the person's own words that carry no topic. */
  untopical: number;
  /** The body check in the range: offered to, started by, first and four-week checks finished. */
  bodyCheck: BodyChange & {
    offered: number;
    started: number;
    baselines: number;
    followUps: number;
    reliableChange: number;
  };
  nps: Nps;
  /** The nudge emails by kind, in the range. */
  nudgeTypes: Array<{ type: string; title: string } & NudgeCounts>;
  /** Coaches & picks in the range (mira-coaches.ts). */
  coaches: CoachesKpi;
  /** Challenges & goals in the range (mira-goals.ts); null when the tables can't be read. */
  goals?: GoalFigures | null;
  /** The Ratings card (mira-ratings.ts). */
  ratings: Ratings;
  /** Talking to Mira by voice, in the range (voiceFigures). */
  voice: VoiceFigures;
  /** Replies per settings version in the range (versionFigures); null when they can't be read. */
  versions: VersionFigures[] | null;
  /** The self-checks (selfChecks). */
  selfChecks: SelfChecks;
  /** The daily journal's KPI card (mira-journal.ts). */
  journal: JournalFigures;
  /** Beta feedback in the range, newest first (mira-feedback.ts); null when it can't be read. */
  feedback: FeedbackItem[] | null;
  /** The guides' cards (guideFigures); null when their events can't be read. */
  guides: GuideFigures[] | null;
  /**
   * The daily nudges today: switched on on this server (MIRA_NUDGES_ENABLED), and the accounts
   * the cron may write to now (nudges on, chats remembered, not stopped, paused or under 18).
   */
  nudgeStatus: { on: boolean; accounts: number };
}

export function buildMiraPage(input: {
  data: MiraData;
  filters: ApFilters;
  today: string;
  now: Date;
}): MiraPayload {
  const { filters: f, today, now } = input;
  const prep = prepare(input.data);
  const first = prep.firstDay;
  const cmp = comparisonRange(f);
  // A period before Mira's first record would read as growth.
  const compared = Boolean(cmp && first && cmp.from >= first);
  const notes: string[] = [];
  if (!first) notes.push("Nothing recorded yet: the figures start with Mira's first visitor.");
  else if (first > f.to)
    notes.push(`Mira's records start on ${rangeLabel(first, first)}: pick a range from then.`);
  else if (cmp && !compared)
    notes.push(
      `Not compared with the period before: Mira's records start on ${rangeLabel(first, first)}.`
    );

  const w = win(f.from, f.to);
  const cur = figures(prep, f.from, f.to, today);
  const prev = compared && cmp ? figures(prep, cmp.from, cmp.to, today) : null;
  // A point that ends before Mira's first record has no figure: she wasn't there to count.
  const points = trendBuckets(f.from, f.to).map((b) =>
    first && b.to >= first ? figures(prep, b.from, b.to, today) : null
  );
  const trend = bucketCaption(f.from, f.to);
  const n = (v: number) => v.toLocaleString("en-US");
  const of = (a: number, b: number, who: string) => `${n(a)} of ${n(b)} ${who}`;
  const many = (k: number, one: string, more: string) => `${n(k)} ${k === 1 ? one : more}`;

  const tile = (
    key: string,
    label: string,
    unit: Tile["unit"],
    pick: (x: Figures) => number | null,
    foot: string,
    goodWhen: Tile["goodWhen"] = "up"
  ): Tile => ({
    key,
    label,
    unit,
    value: pick(cur),
    prev: prev ? pick(prev) : null,
    goodWhen,
    spark: points.map((x) => (x ? pick(x) : null)),
    foot,
    blocked: null,
    trend,
  });
  const blocked = (key: string, label: string, why: string): Tile => ({
    key,
    label,
    unit: "pct",
    value: null,
    prev: null,
    goodWhen: "up",
    spark: [],
    foot: "",
    blocked: why,
    trend: "",
  });
  const notYet = (key: string, label: string, why: string) =>
    blocked(key, label, `Not measured yet: ${why}`);
  const afterBeta = "paid plans start after the beta.";
  const knows = knowsOf(prep);
  const { nps } = cur;
  const notNow = fmt("pct", ratio(nps.notNow, nps.answers + nps.notNow));
  const tiles: Record<string, Tile> = Object.fromEntries(
    [
      tile(
        "conversations",
        "Conversations",
        "count",
        (x) => x.conversations,
        `by ${many(cur.conversed, "person", "people")}`
      ),
      tile(
        "passTen",
        "Pass 10 conversations",
        "pct",
        (x) => ratio(x.passedTen, x.conversed),
        of(cur.passedTen, cur.conversed, "who had a conversation")
      ),
      tile("signups", "Signed-up users", "count", (x) => x.signups, "free accounts created"),
      tile(
        "signupRate",
        "Conversation started → user CVR",
        "pct",
        (x) => ratio(x.converted, x.anonChatters),
        of(cur.converted, cur.anonChatters, "anonymous chatters signed up")
      ),
      tile("dau", "DAU %", "pct", (x) => x.dau, "of signed-up users, per day"),
      tile("wau", "WAU %", "pct", (x) => x.wau, "of signed-up users, per 7 days"),
      tile("stickiness", "Stickiness", "ratio", (x) => ratio(x.dau, x.wau), "DAU ÷ WAU"),
      tile(
        "timeSpent",
        "Daily time spent",
        "mmss",
        (x) => x.timeSpent,
        "per account that wrote, per day"
      ),
      tile(
        "weekFour",
        "Week-4 return rate",
        "pct",
        (x) => ratio(x.weekFour.returned, x.weekFour.of),
        cur.weekFour.of
          ? of(cur.weekFour.returned, cur.weekFour.of, "accounts past week 4")
          : "no sign-up week has reached week 4"
      ),
      tile(
        "helpful",
        "Helpful answers",
        "pct",
        (x) => ratio(x.ups, x.ups + x.downs),
        of(cur.ups, cur.ups + cur.downs, "thumbs were up")
      ),
      {
        ...tile(
          "nps",
          "NPS",
          "count",
          (x) => x.nps.score,
          `${many(nps.answers, "answer", "answers")}, ${notNow} “Not now”`
        ),
        // A score from −100 to +100: a change in it is points, never a percentage of it.
        prev: null,
      },
      // The MVP's chat offers no body check: with none in the range, there is nothing to count.
      MVP_ONLY && !cur.body.pairs
        ? blocked(
            "bodyImage",
            "Body image improvement",
            "Hidden in the MVP since 2 Dec 2026: the chat offers no body check."
          )
        : tile(
            "bodyImage",
            "Body image improvement",
            "pct",
            (x) => ratio(x.body.improved, x.body.pairs),
            cur.body.pairs
              ? of(cur.body.improved, cur.body.pairs, "four-week body checks improved")
              : "no four-week body check in the range yet"
          ),
      {
        ...tile(
          "profileDepth",
          "Profile depth",
          "pct",
          () => knows.depth,
          "of the 5 areas, per account, today"
        ),
        // Today's accounts as they are now: no earlier value to compare or chart.
        prev: null,
        spark: [],
      },
      tile("nudgesSent", "Nudges sent", "count", (x) => x.nudge.sent, "daily nudge emails"),
      tile(
        "nudgeOpen",
        "Open rate",
        "pct",
        (x) => ratio(x.nudge.opened, x.nudge.delivered),
        of(cur.nudge.opened, cur.nudge.delivered, "delivered were opened")
      ),
      tile(
        "nudgeCtr",
        "CTR",
        "pct",
        (x) => ratio(x.nudge.clicked, x.nudge.sent),
        of(cur.nudge.clicked, cur.nudge.sent, "nudges clicked")
      ),
      tile(
        "nudgeStarted",
        "Conversations started",
        "pct",
        (x) => ratio(x.nudge.started, x.nudge.sent),
        of(cur.nudge.started, cur.nudge.sent, "led to a message within 24 h of the click")
      ),
      tile(
        "nudgeMessages",
        "Avg. messages / conv.",
        "ratio",
        (x) => ratio(x.nudge.messages, x.nudge.started),
        `in ${many(cur.nudge.started, "conversation", "conversations")} from a nudge`
      ),
      tile(
        "nudgeUnsub",
        "Unsubscribe",
        "pct",
        (x) => ratio(x.nudge.stopped, x.nudge.delivered),
        of(cur.nudge.stopped, cur.nudge.delivered, "delivered were followed by a stop or pause"),
        "down"
      ),
      tile(
        "reactivated",
        "Reactivated by nudges",
        "pct",
        (x) => ratio(x.reactivated.back, x.reactivated.of),
        of(cur.reactivated.back, cur.reactivated.of, "away 7+ days wrote within 48 h")
      ),
      notYet("subscription", "Subscription rate", afterBeta),
      notYet("churn", "Subscriber churn", afterBeta),
    ].map((t) => [t.key, t])
  );

  // The people of the range, each step also passing every step above it, so it never rises.
  const range = [...prep.people.values()].map((p) => flags(p, w));
  let left = range;
  const steps: Array<[string, string, string, (x: Flags) => boolean]> = [
    ["opened", "Opened Mira", "Her chat page loaded", (x) => x.opened],
    ["consent", "Gave consent", "18+ and sensitive data, now or before", (x) => x.consented],
    ["started", "Started a chat", "Sent a first message", (x) => x.started],
    ["real", "Real conversation", "3+ messages, no gap over 30 min", (x) => x.convsIn > 0],
    ["account", "Created a free account", "By the range's last day", (x) => x.account],
    ["ten", "Reached 10 conversations", "Counted since the beta began", (x) => x.convs >= 10],
  ];
  const all: Array<Pick<MiraStep, "key" | "label" | "note" | "n">> = steps.map(
    ([key, label, note, keep]) => {
      left = left.filter(keep);
      return { key, label, note, n: left.length };
    }
  );
  all.push({ key: "paid", label: "Subscribed", note: "After the beta", n: null });
  const funnel = all.map((s, i) => ({
    ...s,
    ofFirst: s.n === null ? null : ratio(s.n, all[0]!.n),
    ofPrev: s.n === null || i === 0 ? null : ratio(s.n, all[i - 1]!.n),
  }));

  const conversed = range.filter((x) => x.convsIn > 0).map((x) => x.convs);
  const perUser = PER_USER.map((b) => {
    const k = conversed.filter((c) => c >= b.min && c <= b.max).length;
    return { label: b.label, n: k, share: ratio(k, conversed.length), pastTen: b.min >= 10 };
  });
  const signedUp = prep.accounts.filter((a) => within(Date.parse(a.created_at), w));
  const by = (method: string) => signedUp.filter((a) => prep.methods.get(a.id) === method).length;

  return {
    range: { from: f.from, to: f.to, label: rangeLabel(f.from, f.to) },
    compare: compared && cmp ? { ...cmp, label: rangeLabel(cmp.from, cmp.to) } : null,
    generatedAt: now.toISOString(),
    notes,
    narrowed: null,
    tiles,
    funnel,
    sources: sources(prep, w),
    gate: [...prep.people.values()].filter((p) => p.gates.some((at) => within(at, w))).length,
    signupsBy: { email: by("email"), google: by("google") },
    perUser,
    cohorts: cohorts(prep, f.to, today).slice(-8),
    knows,
    settings: settingsKpi(prep, f.to),
    safety: {
      conversations: cur.conversations,
      crisis: cur.crisis,
      notHelpful: cur.downs,
      referred: cur.referred,
      declined: cur.declined,
      minorStops: cur.minorStops,
    },
    styleTip: styleTipFunnel(prep, w),
    menu: menuFigures(prep, w),
    whatsapp: whatsappFigures(prep, w),
    tools: toolFigures(prep, w),
    // Data from before passkeys (a fixture) has none; null is a failed read.
    signIn: signInFigures(
      prep,
      w,
      input.data.passkeyUsers === undefined ? [] : input.data.passkeyUsers
    ),
    weeklySessions: weeklySessions(prep, w),
    chips: chips(prep, w),
    ...topics(prep, w, compared && cmp ? win(cmp.from, cmp.to) : null),
    bodyCheck: { ...cur.body, ...bodyFunnel(prep, w), reliableChange: BODY_RELIABLE_CHANGE },
    nps,
    nudgeTypes: nudgeConfig.types.map((k) => ({
      type: k.id,
      title: k.title,
      ...nudgeCounts(prep, w, k.id),
    })),
    coaches: coachesKpi(prep.events, w),
    goals:
      input.data.goals === null
        ? null
        : goalFigures(input.data.goals ?? { goals: [], logs: [] }, prep, w, now.getTime()),
    ratings: ratingsOf(prep, input.data.reviews, w.since, w.until),
    voice: voiceFigures(prep, input.data.voice ?? [], w),
    versions:
      input.data.replies === null ? null : versionFigures(prep, input.data.replies ?? [], w),
    selfChecks: selfChecks(prep, w),
    journal: journalFigures(
      input.data.journal,
      new Set(prep.accounts.map((a) => a.id)),
      f.from,
      f.to
    ),
    feedback: feedbackOf(input.data.feedback, prep, w.since, w.until),
    // Data from before the guides (a fixture) has none; null is a failed read.
    guides: guideFigures(
      prep,
      input.data.guide === undefined ? [] : input.data.guide,
      input.data.guidePurchases === undefined ? [] : input.data.guidePurchases,
      w
    ),
    nudgeStatus: {
      on: input.data.nudgesOn === true,
      accounts: prep.accounts.filter(
        (a) =>
          a.nudges_on &&
          a.remember_chats &&
          !a.nudges_stopped_at &&
          !a.minor_at &&
          !(a.nudges_paused_until && Date.parse(a.nudges_paused_until) > now.getTime())
      ).length,
    },
  };
}
