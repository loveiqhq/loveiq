"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import miraConfig from "@features/mira/content/mira-config.json";
import { SESSION_OPENING } from "@features/mira/server/calendar";
import {
  ANON_FREE_CHATS,
  CONSENT_VERSION,
  MVP_ONLY,
  SKIP_ANSWER,
} from "@features/mira/server/config";
import { BodyCheck } from "./BodyCheck";
import { CoachingStylePanel, type Style } from "./CoachingStylePanel";
import { track } from "./coaches/data";
import { GOAL_STARTER, GoalSuggestion } from "./goals/GoalSuggestion";
import { ANSWER_CHIP, IntakeAnswers } from "./IntakeAnswers";
import { ADULTS_ONLY, ConfirmDelete, FOCUS_RING, SIGN_UP_BUTTON } from "./kit";
import { SupportPanel, type SupportCountry } from "./SupportPanel";
import { LegalLinks, MiraCloud, Wordmark } from "./MiraShell";
import { useMiraScreenSettings } from "./MiraScreenSettings";
import {
  MenuButton,
  MiraMenu,
  MiraSidebar,
  WithMiraNav,
  useMiraNav,
  type ChatSummary,
} from "./MiraSidebar";
import { Marquee } from "./Marquee";
import { ReportReviews } from "./reviews/ReportReviews";
import { ReviewsWelcome } from "./reviews/PublicReviews";
import { defaultSpeaker, type Speaker } from "./voice/say";
import { forSpeech, recognitionLang, sentences } from "./voice/speech";
import { AfterReveal, RevealText, moves, revealMs, wordsIn } from "./reveal";
import { SignedOutNotice } from "./account/SignedOut";
import { ReviewAsk, THUMBS_FOR_ASK, reviewAskDue } from "./reviews/ReviewAsk";
import { useDictation } from "./voice/Dictate";
import { SpeechNotice, TalkButton, VoiceEnded, VoicePanel } from "./voice/VoicePanel";
import { useVoice } from "./voice/useVoice";
import {
  streamChat,
  type ApiResult,
  local,
  miraApi,
  signInHref,
  useReloadWhenRestored,
  type LocalTurn,
  type Source,
  type Turn,
} from "./api";

/**
 * Boards 01 (anonymous chat), 01b (free limit reached), 03 (coaching style) and 08a (chats,
 * signed in) as one screen, laid out as Mark's "01 Anonymous chat · minimal (Gemini-style) V2"
 * (21 Nov 2026, after Marcus asked for a less noisy phone version): no frame around the chat, a
 * welcome line in the middle, one pill-shaped composer, Mira's words as plain text and the
 * person's in a grey bubble. On phones the composer sits at the bottom from the start.
 * Since 22 Nov: Talk (voice, ui/voice) beside typing; V2's "trained on 100+ scientific papers &
 * 100M+ words" line (Eman's call, 21 Nov); a rating line only from real ratings (ui/reviews,
 * nothing below the threshold). Kept: the 18+ and sensitive-data consent before the first
 * anonymous message (a short step when it is sent), and the sign-up card once an anonymous
 * person's free message is answered. That card also carries the promise of board "01 Anonymous
 * chat (embed) copy"'s "Keep this chat" card (the chat comes with the account), which could no
 * longer show with one free message and went (round-2 audit CHAT-25, lead decision 2). The
 * composer stays beside it: a crisis message is always answered, any other gets the card again.
 */

/** `live`: written in this page view, so it animates in (a restored chat does not replay). */
type Message = LocalTurn & {
  messageId?: number | null;
  live?: boolean;
  /** Her words as she writes them (a streamed reply): growing in place, until `done`. */
  streaming?: boolean;
  /** Written as a stream: its words resolved as they came, so nothing replays once it is done. */
  streamed?: boolean;
  /** Stopped mid-reply by the person (Stop): her words so far, kept as they were shown. */
  stopped?: boolean;
  /** What the person might say next, as Mira suggests it after this reply (signed in). */
  followUps?: string[];
  /**
   * A small goal Mira offers with this reply (Challenges & goals), kept with the reply (round-2
   * audit CHAT-9); `goalAdded` once the account's goals hold it (a reopened chat says "Added").
   */
  goal?: string;
  goalAdded?: boolean;
};
type BodyDue = "baseline" | "week4" | null;
type CrisisCountry = SupportCountry;
/** A stored message as /api/mira/chats/[id] returns it. */
type StoredTurn = Message & {
  id: number;
  rating: number | null;
  ask: string | null;
  goal?: string | null;
};

/** Sanjin's intake invitation: Mira's own message after her first reply, with two reply buttons. */
const isInvitation = (m: Turn) =>
  m.role === "assistant" && m.content === miraConfig.intakeInvitation;
/** A stop rail fired in this chat (the fixed message, or a reply the model marked): no questions
 *  or cards of ours follow it. */
const crisisIn = (turns: LocalTurn[]) =>
  turns.some(
    (t) => t.role === "assistant" && (t.crisis === true || t.content === miraConfig.crisisMessage)
  );
const STYLE_KEYS = miraConfig.styleScales.map((s) => s.key) as Array<keyof Style>;
/** A reply that ends by asking the person something (any script's question mark, then quotes). */
const endsAsking = (text: string) => /[?？؟][\s"'”’»)]*$/u.test(text);
export { SESSION_OPENING };

/**
 * The NPS question (Marcus's MVP success board) after the 3rd conversation, then at most
 * monthly: once this browser has started 3 chats and Mira has answered twice in this one, never
 * right after a crisis reply. Counts the chat and notes the asking in this browser.
 */
export function npsDue(firstOfChat: boolean, turns: Message[], crisisReply: boolean): boolean {
  const seen = local.nps();
  const now = Date.now();
  const convos = seen.convos + (firstOfChat ? 1 : 0);
  const replies = turns.filter((t) => t.role === "assistant" && !isInvitation(t)).length;
  const due = seen.asked === null || now - seen.asked > 30 * 24 * 60 * 60 * 1000;
  // Never in a chat where a stop rail fired, whether now or earlier in it.
  const crisisInChat = crisisReply || crisisIn(turns);
  const ask = !crisisInChat && convos >= 3 && replies >= 2 && due;
  local.saveNps({ convos, asked: ask ? now : seen.asked });
  return ask;
}

type ChatProps = {
  signedIn: boolean;
  initialChatId: string | null;
  /**
   * This browser or account was stopped as under 18 (app/mira/page.tsx reads it): the chat starts
   * as after a stop, with the one refusal and no 18+ tick, prompts or sign-up asks.
   */
  stopped?: boolean;
  /**
   * The words for `?ask=N` (the guide's "Ask Mira about this") or `?say=<check>`, which the page
   * builds from the id: they wait in the composer while the address still asks for them, and only
   * the person sends them.
   */
  starter?: string | null;
  /**
   * Opened from the weekly session's link: a new chat that Mira opens as the session. With the
   * session's key (app/mira/session), this browser opens each session once: Back can bring the
   * page back from the router's cache, and without "Remember our conversations" there is no
   * stored chat for the page to reopen instead.
   */
  session?: boolean | string;
};

/** The chat, under the sidebar's state: the layout's (MiraSidebar.tsx), or its own when rendered
 * on its own. */
export default function MiraChat(props: ChatProps) {
  return (
    <WithMiraNav>
      <Chat {...props} />
    </WithMiraNav>
  );
}

function Chat({
  signedIn,
  initialChatId,
  starter = null,
  session = false,
  stopped = false,
}: ChatProps) {
  // The coach studio's published chips, invitation, buttons and disclaimer (app/mira/layout.tsx).
  const screen = useMiraScreenSettings();
  const isInvite = (m: Turn) =>
    m.role === "assistant" && screen.invitationTexts.includes(m.content);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; signIn?: boolean } | null>(null);
  // The saved chat didn't load: said with Try again, whatever else fails meanwhile (a send's
  // error doesn't replace it), and it stays the chat being continued (CHAT-16, R3-CHAT-10).
  const [unloaded, setUnloaded] = useState(false);
  // The saved chat's own read found the sign-in gone: the one notice in its place, never the
  // welcome and its prompts, which read as a new chat (round-4 R4-CORE-5).
  const [lost, setLost] = useState(false);
  // A calm line about the chat itself (it isn't here any more), read out as a status.
  const [notice, setNotice] = useState<string | null>(stopped ? ADULTS_ONLY : null);
  // What a screen reader hears from the hidden live line: that Mira is writing, then her new reply
  // (with her invitation), never the person's own words or the buttons and cards (round-2 audit
  // A11Y-11). Set as each send goes, so a turn taken back never reads the reply before it again.
  const [said, setSaid] = useState("");
  const [freeLeft, setFreeLeft] = useState<number | null>(null);
  const [gate, setGate] = useState(false);
  const [consented, setConsented] = useState(signedIn);
  // The consent step sits in the chat, under the box, not in a pop-up (Mark, LoveIQ Sync 30 Nov
  // 2026: "not a popup that you need to click away … integrated into the chat window to have less
  // friction"), with the two ticks of Marcus's board "01 · confirm 18+ and terms": 18+ with the
  // consent to sensitive data, and the terms apart from it (GDPR Art. 7(2)). Both ticked is the
  // agreement; a message or Talk tried before it waits, and goes the moment both are ticked.
  const [ticks, setTicks] = useState({ adult: false, terms: false });
  // What was tried before the ticks ("" Talk), so the step can say why it is pointed out.
  const [consentAsked, setConsentAsked] = useState(false);
  // A first message waiting for the consent step: sent once the person agrees.
  const [pending, setPending] = useState<string | null>(null);
  // Until this browser's chat (or the opened one) is loaded, the consent tick and the starter
  // prompts may not belong on screen: they are left out rather than flashed.
  const [ready, setReady] = useState(signedIn && !initialChatId);
  const [style, setStyle] = useState<Style>({});
  // "Mira replies in" (Settings): Talk listens and speaks in it too.
  const [replyLanguage, setReplyLanguage] = useState<string | null>(null);
  // Settings' "Where you're based": "Need support right now?" lists its lines first (SET-9).
  const [country, setCountry] = useState<string | null>(null);
  // The account's chats live with the sidebar (MiraSidebar.tsx); this page keeps them current as
  // chats start, go on and go. The phone opens the sidebar as the menu.
  const { setChats, resetChats } = useMiraNav()!;
  const sidebarClosed = useMiraNav()!.closed;
  const [menuOpen, setMenuOpen] = useState(false);
  const [chatId, setChatId] = useState<string | null>(initialChatId);
  /** A chat picked in the list, on its way (switchChat): no welcome or prompts meanwhile. */
  const [opening, setOpening] = useState(false);
  /** The chat asked for last: one asked for earlier that loads after it never takes its place. */
  const wanted = useRef<string | null>(initialChatId);
  /** The chat on screen, for what finishes later (a delete from the list) to check against. */
  const onScreen = useRef<string | null>(initialChatId);
  useEffect(() => {
    onScreen.current = chatId;
  }, [chatId]);
  /** What was typed and not sent, per chat: back in a chat, its draft is there again. */
  const drafts = useRef(new Map<string, string>());
  // Signed out: the chat Mira keeps from this browser (from 24 Nov 2026, under the tick that names
  // it), sent back with each message and carried into an account at sign-up.
  const [anonChat, setAnonChat] = useState<string | null>(null);
  const [crisis, setCrisis] = useState<CrisisCountry | null>(null);
  // Said they are under 18: nothing of this chat is kept in the browser any more.
  const [minor, setMinor] = useState(stopped);
  const [supportOpen, setSupportOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  // "Delete this chat" (round-2 audit CHAT-29): its question, open ("ask") or deleting ("busy").
  const [deleting, setDeleting] = useState<"ask" | "busy" | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteOpener = useRef<HTMLButtonElement | null>(null);
  // The logo while the sign-up card shows: back to the start without losing the chat the card
  // promises to bring along (a message sent from there goes on in that chat, which comes back).
  const [atStart, setAtStart] = useState(false);
  // The one-time "Make Mira yours" tip on the coaching-style button: null until this browser's
  // record is read after mount, then whether it was shown here before.
  const [tipSeen, setTipSeen] = useState<boolean | null>(null);
  // The NPS question (Marcus's MVP success board): "ask" while open, "thanks" once answered.
  const [nps, setNps] = useState<"ask" | "thanks" | null>(null);
  // The body check (Marcus's MVP success board): due from the account, offered once a page view.
  const [bodyDue, setBodyDue] = useState<BodyDue>(null);
  const [bodyOpen, setBodyOpen] = useState(false);
  const bodyOffered = useRef(false);
  const bodyStarted = useRef(false);
  // The thank-you ask for a rating (reviews/ReviewAsk.tsx): after a 9 or 10, or the third
  // thumbs-up in a chat; never after a referral in this page view.
  const [reviewFrom, setReviewFrom] = useState<"nps" | "thumbs" | null>(null);
  const referred = useRef(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  /** The index of the reply that just arrived, for the scroll to its start. */
  const replyAt = useRef<number | null>(null);
  /** The next change of the list leaves the view as it is (a streamed reply, read where it is). */
  const stay = useRef(false);
  /** Stops the reply on its way (the composer's Stop). */
  const stopper = useRef<AbortController | null>(null);
  /** Editing the person's last message (Edit): Send takes its place and Mira's reply to it. */
  const [editing, setEditing] = useState(false);
  /** The reply just copied (its index), for a moment's "Copied". */
  const [copied, setCopied] = useState<number | null>(null);
  useReloadWhenRestored();
  // Talking to Mira (features/mira/ui/voice): spoken turns go through send like typed ones, and
  // the microphone waits while a panel is open over the chat (the support lines above all).
  const voice = useVoice({
    onTurn: (text, o) => void send(text, { ...o, voice: true }),
    chatId: () => chatId,
    held: supportOpen || crisis !== null || styleOpen || menuOpen,
    replyLanguage,
  });
  const voiceOn = voice.phase !== "off";
  // The message box's microphone (voice/Dictate.tsx): words into the box, sent like typing.
  const dictation = useDictation({
    replyLanguage,
    base: () => inputRef.current?.value ?? "",
    onText: setInput,
    onTrouble: setNotice,
  });
  const dictating = dictation.phase === "listening";
  const micRef = useRef<HTMLButtonElement>(null);
  // Another chat, an edit begun or ended, a session opening: the box is no longer the one the
  // microphone was writing into (review, 1 Dec 2026).
  useEffect(() => {
    dictation.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, editing, opening]);

  // A voice session's panel goes when the session ends (End, the notice's "Not now", a stop), and
  // the button that had the focus goes with it: focus goes back to Talk, or to the message box
  // when Talk isn't there (round 2, from the voice stream's audit). Not when something else took
  // it meanwhile (a dialog, or the person).
  const hadVoice = useRef(false);
  useEffect(() => {
    if (voiceOn) {
      hadVoice.current = true;
      return;
    }
    if (!hadVoice.current) return;
    hadVoice.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    const talkButton = formRef.current?.querySelector<HTMLButtonElement>(
      'button[aria-label="Talk to Mira"]:not(:disabled)'
    );
    (talkButton ?? inputRef.current)?.focus();
  }, [voiceOn]);

  /**
   * A saved chat, opened by its link (Home, the list, a nudge): on screen; gone (deleted: said so,
   * the address forgets it and a new chat begins); or not loaded (a blip: said so with Try again,
   * and the chat is kept, so what is typed goes on in it). Round-2 audit CHAT-16. Only the chat
   * asked for last shows (false for one overtaken by another).
   */
  const openChat = useCallback(async (id: string) => {
    wanted.current = id;
    const chat = await miraApi<{ messages: StoredTurn[]; added?: string[] }>(
      `/api/mira/chats/${id}`
    );
    if (wanted.current !== id) return false;
    if (chat.ok) {
      setError(null);
      setUnloaded(false);
      setMessages(
        chat.data.messages.map((m) => ({
          role: m.role,
          content: m.content,
          sources: m.sources ?? undefined,
          messageId: m.id,
          rated: m.rating === 1 || m.rating === -1 ? m.rating : undefined,
          ask: m.ask ?? undefined,
          ...(m.goal ? { goal: m.goal, goalAdded: chat.data.added?.includes(m.goal) } : {}),
        }))
      );
    } else if (chat.status === 404) {
      setChatId(null);
      window.history.replaceState({ miraChat: null }, "", "/mira");
      setNotice("That chat isn't here any more. It may have been deleted.");
    } else if (chat.status === 401) {
      setLost(true);
    } else {
      setUnloaded(true);
    }
    return true;
  }, []);

  useEffect(() => {
    void miraApi("/api/mira/event", { body: { type: "track", name: "chat_opened" } });
    if (!signedIn) {
      // Restoring this browser's own chat after mount (localStorage is not readable on the server).
      /* eslint-disable react-hooks/set-state-in-effect */
      const saved = local.chat();
      if (saved) {
        setMessages(saved.turns);
        setFreeLeft(saved.freeLeft);
        if (saved.gate) setGate(true);
        setAnonChat(saved.anonChat ?? null);
      }
      const given = local.consent();
      setConsented(given?.version === CONSENT_VERSION);
      setStyle(local.style() ?? {});
      setTipSeen(local.styleTipSeen());
      setReady(true);
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }
    setTipSeen(local.styleTipSeen());
    void (async () => {
      // Back from another page draws this page as it was first served, before chats were opened in
      // place (switchChat) or begun anew: the chat this entry of the history last showed (marked by
      // this page as it changed the address) comes back, else the one the page was served with.
      const marked = (window.history.state as { miraChat?: string | null } | null)?.miraChat;
      const asked = marked === undefined ? initialChatId : marked;
      if (asked !== initialChatId) {
        setChatId(asked);
        setOpening(Boolean(asked));
      }
      const me = await miraApi<{
        chats: ChatSummary[];
        profile: { style: Style; reply_language?: string | null; country?: string | null };
        bodyCheck?: { due: BodyDue };
      }>("/api/mira/me");
      if (me.ok) {
        resetChats(me.data.chats);
        setStyle(me.data.profile.style ?? {});
        setReplyLanguage(me.data.profile.reply_language ?? null);
        setCountry(me.data.profile.country ?? null);
        setBodyDue(MVP_ONLY ? null : (me.data.bodyCheck?.due ?? null)); // no checks in the MVP
      }
      // A chat picked meanwhile (switchChat) is on its way: its own load ends the wait.
      const shown = asked ? await openChat(asked) : true;
      if (shown) setOpening(false);
      setReady(true);
    })();
  }, [signedIn, initialChatId, openChat, resetChats]);

  // Only the message list scrolls, never the page: the composer stays where the person typed.
  // A new reply of Mira's is shown from its start, so a long one (or a question with its answer
  // buttons, on a small phone) is read from the top; anything else goes to the bottom.
  useEffect(() => {
    const list = listRef.current;
    if (!list || messages.length === 0) return;
    if (stay.current) {
      stay.current = false;
      return;
    }
    const reply =
      replyAt.current === null ? null : list.querySelector(`[data-msg="${replyAt.current}"]`);
    replyAt.current = null;
    const top = reply
      ? // Below the list's 20px top fade, so the reply's first line is read at full strength.
        list.scrollTop + reply.getBoundingClientRect().top - list.getBoundingClientRect().top - 24
      : list.scrollHeight;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;
    if (typeof list.scrollTo === "function")
      list.scrollTo({ top, behavior: calm ? "auto" : "smooth" });
    else list.scrollTop = top;
  }, [messages.length, sending]); // not on a rating: that rewrites a message, not adds one

  // The anonymous chat lives in this browser, with its sources and ratings, after every change
  // (nothing is written for a first visit until there is something to keep), and with the id of
  // the copy Mira keeps of it.
  useEffect(() => {
    if (!ready || signedIn || minor || (messages.length === 0 && !local.chat())) return;
    // A reply still being written is kept once it is whole, with the message it answers: a reload
    // mid-reply shows the chat as it was before that message, never a cut-off reply passed off as
    // whole, and the model never reads one back (2 Dec 2026 audit).
    const kept = messages.at(-1)?.streaming ? messages.slice(0, -2) : messages;
    local.saveChat({
      turns: kept.map(({ role, content, sources, rated, ask, crisis, goal }) => ({
        role,
        content,
        sources,
        rated,
        ask,
        crisis,
        goal, // a goal offer survives a reload here too (round-2 audit CHAT-9)
      })),
      freeLeft,
      ...(gate ? { gate: true } : {}),
      ...(anonChat ? { anonChat } : {}),
    });
  }, [ready, signedIn, minor, messages, freeLeft, gate, anonChat]);

  // A starter from the address waits in the composer, unsent: "Ask Mira to help" on the goals
  // card (?prompt=goal), the guide's "Ask Mira about this" (?ask=N, counted once as guide_ask) and
  // a check's "Talk to Mira" (?say=…). The address then loses it, so neither a reload nor Back
  // (which can bring this page back from the router's cache, starter and all) puts it there
  // again or counts it twice.
  useEffect(() => {
    const url = new URL(window.location.href);
    const asked = url.searchParams;
    const goal = asked.get("prompt") === "goal";
    const practice = asked.get("ask");
    if (!goal && practice === null && !asked.has("say")) return;
    for (const key of ["prompt", "ask", "say"]) asked.delete(key);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    if (goal) {
      setInput(GOAL_STARTER); // eslint-disable-line react-hooks/set-state-in-effect
      inputRef.current?.focus();
    } else if (starter) {
      setInput(starter);
      if (practice !== null) track("guide_ask", practice);
    }
  }, [starter]);

  // The composer grows with what is typed, up to about six lines, then scrolls inside.
  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 168)}px`;
  }, [input]);

  async function send(
    text: string,
    opts: {
      skip?: boolean;
      agreed?: boolean;
      voice?: boolean;
      session?: boolean;
      /** Edit, or a rewrite: this message takes the place of the person's last one and her reply. */
      replace?: boolean;
      rewrite?: "shorter" | "practical";
    } = {}
  ) {
    const message = text.trim();
    // Past the free message too: the server answers a crisis message whatever the limits, and
    // gives any other the sign-up card (round-2 audit CHAT-22).
    if (!message || sending || opening) return;
    dictation.stop(); // nothing more is written into the box once it is sent
    // A message right after Mira asked an intake question answers it, tapped or typed; a skip
    // doesn't. Only the question's id is sent, for the "how well Mira knows you" figures.
    // Edit, or her last reply shorter or more practical: this message takes the place of the
    // person's last one and Mira's reply to it (the server drops that exchange once this is kept).
    const cut = opts.replace ? messages.map((m) => m.role).lastIndexOf("user") : -1;
    const base = cut >= 0 ? messages.slice(0, cut) : messages;
    const last = base.at(-1);
    const answering = !opts.skip && last?.role === "assistant" ? last.ask : null;
    // An offer nobody started gives way to the conversation; a check in progress stays.
    if (bodyOpen && !bodyStarted.current) setBodyOpen(false);
    setReviewFrom(null); // so does the ask for a rating
    // Nothing reaches Mira before the consent: the message waits for the consent step. Not after
    // an under-18 stop: that browser stays stopped, every message gets the fixed reply (or the
    // crisis lines) and none reaches the model, so nobody under 18 is asked to tick 18+.
    if (!consented && !opts.agreed && !minor) {
      setPending(message);
      askConsent();
      return;
    }
    setError(null);
    setNotice(null);
    setAtStart(false); // sent from the start screen: the chat it goes on comes back
    if (showTip) setTipSeen(true);
    const firstOfChat = !chatId && messages.length === 0;
    const history = base.map(({ role, content }) => ({ role, content })).slice(-24);
    const next: Message[] = [...base, { role: "user", content: message, live: true }];
    setEditing(false); // any send ends an edit: the box it was in is emptied below
    setMessages(next);
    setInput("");
    setSending(true);
    // A spoken turn has the voice panel's own status ("Mira is thinking"), so not this line too.
    setSaid(opts.voice ? "" : "Mira is writing…");
    // Mira's words as she writes them (server/reply-stream.ts): one message of hers that grows in
    // place, shown from where it starts; Stop keeps what she wrote so far.
    const controller = new AbortController();
    stopper.current = controller;
    let shownSoFar = "";
    const showing = (text: string) => {
      if (!shownSoFar) replyAt.current = next.length;
      shownSoFar = text;
      // A spoken turn: she says each sentence as soon as it is written (useVoice's partial).
      if (opts.voice) voice.partial(text);
      setMessages([
        ...next,
        { role: "assistant", content: text, live: true, streaming: true, streamed: true },
      ]);
    };
    let res: ApiResult<ChatAnswer>;
    try {
      res = await streamChat<ChatAnswer>(
        "/api/mira/chat",
        chatBody(),
        showing,
        controller.signal,
        // Her suggestions, under her reply while it is still the last thing in the chat.
        (items) =>
          setMessages((all) => {
            const at = next.length;
            if (all.length !== at + 1 || all[at]?.role !== "assistant") return all;
            return all.map((m, i) => (i === at ? { ...m, followUps: items } : m));
          })
      );
    } catch {
      // Stopped: her words so far stay as they were shown (the server keeps them too, in a chat
      // that exists); with none yet, the message goes back in the box, as if never sent.
      stopper.current = null;
      setSending(false);
      setSaid("");
      if (shownSoFar) {
        stay.current = true;
        setMessages([
          ...next,
          { role: "assistant", content: shownSoFar, live: true, streamed: true, stopped: true },
        ]);
      } else {
        setMessages(messages);
        setInput(message);
      }
      inputRef.current?.focus();
      return;
    }
    stopper.current = null;
    function chatBody(): Record<string, unknown> {
      return {
        message,
        consent: true,
        ...(chatId ? { chatId } : {}),
        // Always what the page shows: with "Remember our conversations" off nothing new is stored,
        // so a saved chat needs it too (round-3 R3-CHAT-1); the server reads its own copy while on.
        history,
        // Signed in: a sign-in that ended meanwhile asks for a new one, never goes anonymous.
        ...(signedIn ? { signedIn: true } : { style }),
        // Signed out, once this wording was agreed to (now, or before): the server keeps the chat
        // only under it, in the chat it kept before.
        ...(!signedIn && (consented || opts.agreed) ? { consentVersion: CONSENT_VERSION } : {}),
        ...(!signedIn && anonChat ? { anonChat } : {}),
        ...(answering ? { answering } : {}),
        ...(opts.voice ? { voice: { session: voice.sessionId() ?? undefined } } : {}),
        ...(opts.session ? { session: true } : {}),
        ...(opts.replace ? { replaceLast: true } : {}),
        ...(opts.rewrite ? { rewrite: opts.rewrite } : {}),
      };
    }
    type ChatAnswer = {
      reply?: string;
      sources?: Source[];
      crisis?: boolean;
      crisisLines?: CrisisCountry;
      chatId?: string | null;
      /** A new chat's title as the server named it (never crisis words: lead decision 5). */
      title?: string;
      messageId?: number | null;
      freeLeft?: number | null;
      gate?: boolean;
      invitation?: string;
      ask?: string;
      goal?: string;
      signIn?: boolean;
      minor?: boolean;
      refer?: boolean;
      /** Signed out: the chat Mira kept this exchange in (24 Nov 2026). */
      anonChat?: string;
    };
    setSending(false);
    if (opts.voice) voice.answered(res); // she says the reply, or listens again
    // Said out loud: not read out by the live line as well (round-3 R3-CHAT-12). A device with no
    // voice for her answers in writing, and that reply is read out.
    const spoken = Boolean(opts.voice) && voice.speaking();
    if (res.data.gate) {
      // Never sent (a crisis message never gets here: the server answers it): the words go back
      // in the box and the page says why, rather than a message left waiting for a reply that
      // can't come (round-3 R3-CHAT-4).
      setMessages(messages);
      setInput(message);
      setSaid("");
      setNotice(NOT_SENT);
      setGate(true);
      setFreeLeft(0);
      return;
    }
    if (!res.ok || !res.data.reply) {
      if (opts.session) local.saveSessionOpened(null); // not opened: a later visit tries again
      setMessages(messages);
      setInput(message);
      setSaid(""); // the alert below says what went wrong
      setError({
        text: res.data.error ?? "Mira couldn't answer just now. Please try again.",
        signIn: res.status === 401 && res.data.signIn === true,
      });
      return;
    }
    const withReply: Message[] = [
      ...next,
      {
        role: "assistant",
        live: true,
        ...(shownSoFar ? { streamed: true } : {}),
        content: res.data.reply,
        sources: res.data.sources,
        messageId: res.data.messageId,
        ask: res.data.ask ?? undefined,
        ...(res.data.crisis ? { crisis: true } : {}),
        ...(res.data.goal ? { goal: res.data.goal } : {}),
      },
      ...(res.data.invitation
        ? [{ role: "assistant" as const, content: res.data.invitation, live: true }]
        : []),
    ];
    // Streamed, it is already where it was written: nothing moves. Whole, it is shown from its start.
    if (shownSoFar) stay.current = true;
    else replyAt.current = next.length;
    setMessages(withReply);
    setSaid(
      spoken ? "" : `Mira: ${[res.data.reply, res.data.invitation].filter(Boolean).join(" ")}`
    );
    setFreeLeft(res.data.freeLeft ?? freeLeft);
    if (res.data.anonChat) setAnonChat(res.data.anonChat);
    // The last free conversation goes on to its end: only a new chat past it gets the sign-up
    // card (the server's gate, or New chat with none left), never beside a crisis or an under-18 stop.
    if (res.data.crisis && res.data.crisisLines) setCrisis(res.data.crisisLines);
    if (res.data.refer) referred.current = true;
    if (res.data.minor) {
      // Under 18 (rail 15): the reply stays on screen, but this browser forgets the chat and the
      // 18+ tick, and no question of ours follows. An account's chats are gone on the server, and
      // so is what Mira kept from this browser.
      local.forget();
      setAnonChat(null);
      setMinor(true);
      setConsented(false);
      setTicks({ adult: false, terms: false });
      if (signedIn) resetChats([]);
      return;
    }
    if (npsDue(firstOfChat, withReply, Boolean(res.data.crisis))) setNps("ask");
    else if (
      bodyDue &&
      !bodyOffered.current &&
      !res.data.crisis &&
      !res.data.invitation &&
      !res.data.ask &&
      !res.data.goal && // one ask at a time: Mira's goal offer goes first (round-2 audit CHAT-4)
      !endsAsking(res.data.reply) && // and her own question (round-3 R3-CHAT-9): a later reply
      !crisisIn(withReply) &&
      !local.bodyCheckSnoozed()
    ) {
      bodyOffered.current = true;
      setBodyOpen(true);
      void miraApi("/api/mira/event", { body: { type: "track", name: "body_check_offered" } });
    }
    const keptIn = res.data.chatId;
    if (keptIn && keptIn !== chatId) {
      setChatId(keptIn);
      if (signedIn)
        setChats((c) => [
          {
            id: keptIn,
            title: res.data.title ?? message.slice(0, 80),
            updated_at: new Date().toISOString(),
          },
          ...c.filter((x) => x.id !== keptIn),
        ]);
      window.history.replaceState({ miraChat: keptIn }, "", `/mira?chat=${keptIn}`);
    } else if (keptIn && signedIn) {
      // A chat that goes on moves to the top of the list, where the next load puts it too, under
      // the name Mira gives it once its words say what it is about.
      setChats((c) => {
        const at = c.findIndex((x) => x.id === keptIn);
        if (at < 0) return c;
        const title = res.data.title ?? c[at]!.title;
        return [
          { ...c[at]!, title, updated_at: new Date().toISOString() },
          ...c.slice(0, at),
          ...c.slice(at + 1),
        ];
      });
    }
  }

  /** One tick of the consent step; the second one ticked is the agreement. */
  function setConsentTick(which: "adult" | "terms", value: boolean) {
    const next = { ...ticks, [which]: value };
    setTicks(next);
    if (next.adult && next.terms) agree();
  }

  /** Both ticked: recorded, then what waited goes ("" was Talk: the microphone starts). */
  function agree() {
    const text = pending;
    // The step goes with the box that had the keyboard's focus: the focus moves on to the message
    // box (2 Dec 2026 audit, WCAG 2.4.3). Never after a tap, which would open a phone's keyboard.
    const keys = (() => {
      const at = document.activeElement;
      try {
        return !!at?.closest("#mira-consent") && at.matches(":focus-visible");
      } catch {
        return false;
      }
    })();
    local.saveConsent({ version: CONSENT_VERSION });
    setConsented(true);
    void miraApi("/api/mira/event", { body: { type: "consent", version: CONSENT_VERSION } });
    setPending(null);
    setConsentAsked(false);
    if (text === "") voice.start();
    else if (text) void send(text, { agreed: true });
    else if (keys) inputRef.current?.focus({ preventScroll: true });
  }

  /** A message or Talk before the ticks: the step is pointed out and the first box left takes focus. */
  function askConsent() {
    setConsentAsked(true);
    document
      .querySelector<HTMLInputElement>('#mira-consent input[type="checkbox"]:not(:checked)')
      ?.focus({ preventScroll: true });
    // On a phone the step can sit under the box: scroll it, its words included, into view (2 Dec
    // 2026, Eman: Talk "doesn't do anything" signed out).
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const step = document.getElementById("mira-consent");
    if (typeof step?.scrollIntoView === "function") {
      step.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    }
  }

  /**
   * The thank-you ask, at a good moment only: signed in, never in a chat with a crisis, after an
   * under-18 stop, a referral or the body check, and at most once in 30 days in this browser.
   */
  function askForReview(from: "nps" | "thumbs"): boolean {
    const ok =
      signedIn &&
      !minor &&
      !referred.current &&
      !bodyOffered.current &&
      !reviewFrom &&
      !crisisIn(messages) &&
      reviewAskDue();
    if (ok) setReviewFrom(from);
    return ok;
  }

  /**
   * Talk: the first-message consent comes first, as for typing ("" marks it as Talk's); never
   * after an under-18 stop, as for typing (round-3 R3-ACCT-8).
   */
  function talk() {
    dictation.stop();
    if (consented || minor) voice.start();
    else {
      setPending("");
      askConsent();
    }
  }

  /** "Type instead" on a voice problem: back to the composer. */
  function typeInstead() {
    voice.end();
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  /** A reply tool's moment, for AP › Mira (no words). */
  const note = (name: string) => void miraApi("/api/mira/event", { body: { type: "track", name } });

  /** Edit: the person's last message back in the box; Send takes its place and Mira's reply. */
  function editLast(text: string) {
    setEditing(true);
    setInput(text);
    window.setTimeout(() => {
      const box = inputRef.current;
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }, 0);
  }
  function cancelEdit() {
    setEditing(false);
    setInput("");
    inputRef.current?.focus();
  }

  /** Her last reply again, shorter or more practical, in its place (the person's message stays). */
  function rewrite(kind: "shorter" | "practical") {
    const at = messages.map((m) => m.role).lastIndexOf("user");
    if (at >= 0) void send(messages[at]!.content, { replace: true, rewrite: kind });
  }

  /** Read aloud: one of her replies in her voice (say.ts: the best voice this device has). */
  const reader = useRef<Speaker | null>(null);
  // Leaving the chat stops her reading aloud (2 Dec 2026 audit).
  useEffect(() => {
    const leaving = reader;
    return () => {
      leaving.current?.stop();
      leaving.current?.close();
    };
  }, []);
  const [readingAt, setReadingAt] = useState<number | null>(null);
  function stopReading() {
    reader.current?.stop();
    reader.current?.close();
    reader.current = null;
    setReadingAt(null);
  }
  async function readAloud(i: number, text: string) {
    const again = readingAt === i;
    stopReading();
    if (again) return;
    // Made inside the tap, so a phone lets it play.
    const speaker = defaultSpeaker(recognitionLang(replyLanguage, navigator.language));
    reader.current = speaker;
    setReadingAt(i);
    note("reply_read_aloud");
    const parts = sentences(forSpeech(text));
    for (let k = 0; k < parts.length; k++) {
      if (reader.current !== speaker) return;
      if (parts[k + 1]) speaker.prefetch(parts[k + 1]!);
      await speaker.speak(parts[k]!);
    }
    if (reader.current === speaker) stopReading();
  }

  function copy(i: number, text: string) {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(i);
        note("reply_copied");
        window.setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500);
      })
      .catch(() => setNotice("Copying didn't work here. You can select her words and copy them."));
  }

  /** An answer button: answered out loud in voice mode, as typed when the session can't take it. */
  const reply = (text: string, o?: { skip?: boolean }) => {
    if (!voiceOn || !voice.say(text, o)) void send(text, o);
  };

  function answerNps(score: number | null) {
    void miraApi("/api/mira/event", { body: { type: "nps", score } });
    // A 9 or 10: the thanks becomes the ask for a rating, which takes the focus, when the moment
    // is right.
    if (score !== null && score >= 9 && askForReview("nps")) return setNps(null);
    document.getElementById("mira-input")?.focus(); // the pressed button is about to go
    if (score === null) return setNps(null);
    setNps("thanks");
    window.setTimeout(() => setNps(null), 2500);
  }

  async function rate(m: Message, rating: 1 | -1) {
    if (m.role !== "assistant" || m.rated) return;
    const rated = { ...m, rated: rating };
    const swap = (from: Message, to: Message) =>
      setMessages((all) => all.map((x) => (x === from ? to : x)));
    swap(m, rated);
    const res = await miraApi("/api/mira/event", {
      body: {
        type: "rating",
        rating,
        ...(m.messageId ? { messageId: m.messageId } : {}),
        // The thumbs only: a reply's words are never sent (Eman, 21 Nov 2026).
      },
    });
    if (!res.ok) {
      swap(rated, m);
      setError({ text: res.data.error ?? "Your rating didn't go through. Please try again." });
    } else if (
      rating === 1 &&
      !nps &&
      messages.filter((x) => x.rated === 1).length + 1 >= THUMBS_FOR_ASK
    ) {
      askForReview("thumbs"); // the third thumbs-up in this chat
    }
  }

  /** What the chat on screen leaves behind when another takes its place (New chat, the list). */
  function leave() {
    wanted.current = null;
    voice.dismissEnded();
    setMessages([]);
    setAnonChat(null); // a new chat is kept apart from the last one
    setError(null);
    setUnloaded(false);
    setNotice(null);
    setNps(null);
    setOpening(false);
    setDeleting(null); // a question about the last chat is none about the next
    setDeleteError(null);
    setEditing(false);
    stopReading();
    setReviewFrom(null);
    if (!bodyStarted.current) setBodyOpen(false); // an offer nobody started; a check under way stays
    setSaid("");
  }

  /**
   * A chat picked in the sidebar or the menu opens in place, with no page load: the address names
   * it (Back and Forward step through the chats opened), the list stays as it was scrolled, and
   * nothing of the last chat comes along (leave). Held, as New chat is, while Mira writes or a
   * voice session runs.
   */
  async function switchChat(id: string | null, push = true) {
    if (id === chatId || sending || voiceOn) return;
    drafts.current.set(chatId ?? "", input);
    setInput(drafts.current.get(id ?? "") ?? "");
    leave();
    setChatId(id);
    if (!id) return; // Back to the new chat this page began with
    setOpening(true);
    if (push) window.history.pushState({ miraChat: id }, "", `/mira?chat=${id}`);
    if (!(await openChat(id))) return;
    setOpening(false);
    // Wide screens, where the list stays in view: on to the message box. Phones: the conversation,
    // so the keyboard doesn't cover it.
    const wide = window.matchMedia?.("(min-width: 1024px)").matches;
    (wide ? inputRef.current : listRef.current)?.focus({ preventScroll: true });
  }

  /** A chat deleted from the list: the one on screen ends as with "Delete this chat". */
  function chatGone(id: string) {
    if (id !== onScreen.current) return; // the delete may answer after another chat was opened
    newChat();
    setNotice("Chat deleted.");
  }

  // Back and Forward between chats opened in place: the address says which chat is on screen.
  // While Mira writes or a voice session runs, the chat stays (as the sidebar holds it).
  useEffect(() => {
    if (!signedIn) return;
    const moved = () => {
      const here = new URL(window.location.href);
      if (here.pathname !== "/mira") return; // back to another page: that page's own
      const id = here.searchParams.get("chat");
      if (id === chatId) return;
      if (sending || voiceOn) {
        window.history.pushState(
          { miraChat: chatId },
          "",
          chatId ? `/mira?chat=${chatId}` : "/mira"
        );
      } else {
        void switchChat(id, false);
      }
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  });

  /** Off while the sign-up card shows, so the chat it promises to bring along isn't wiped. */
  function newChat() {
    if (sending || voiceOn) return; // a reply on its way, or a voice session, belongs to this chat
    leave();
    setChatId(null);
    window.history.replaceState({ miraChat: null }, "", "/mira");
    if (signedIn) return;
    // The free messages are used: a new chat needs the free account too.
    if (freeLeft === 0) {
      setGate(true);
      void miraApi("/api/mira/event", { body: { type: "track", name: "gate_shown" } });
    }
  }

  /**
   * The confirm step's Delete: the open saved chat goes (its messages and voice sessions with it),
   * leaves the list at once, and a new chat begins. One already gone (404) ends the same way.
   * Signed out (24 Nov 2026): every chat Mira kept from this browser goes, and this browser's copy.
   */
  async function deleteThisChat() {
    const id = signedIn ? chatId : anonChat;
    if (!id || deleting === "busy") return;
    setDeleting("busy");
    setDeleteError(null);
    const res = await miraApi(signedIn ? `/api/mira/chats/${id}` : "/api/mira/chat", {
      method: "DELETE",
    });
    if (!res.ok && res.status !== 404) {
      setDeleting("ask");
      setDeleteError(res.data.error ?? "That didn't go through. Please try again.");
      return;
    }
    setDeleting(null);
    if (signedIn) setChats((all) => all.filter((c) => c.id !== id));
    if (!signedIn) local.saveChat(null);
    newChat();
    setNotice("Chat deleted.");
  }

  // The question opens on "Keep it" (the kit's ConfirmDelete, as every delete in Mira: round-3
  // R3-UXA-9). Once it goes, the focus goes back to "Delete this chat", or to the conversation when
  // the button went with the chat: never to the page (R3-CHAT-5). After the commit, so it lands.
  const askedToDelete = useRef(false);
  useEffect(() => {
    if (deleting) askedToDelete.current = true;
    else if (askedToDelete.current) {
      askedToDelete.current = false;
      if (deleteOpener.current) deleteOpener.current.focus();
      else listRef.current?.focus({ preventScroll: true });
    }
  }, [deleting]);

  /** The logo: back to Mira's start. A new chat, unless that would wipe the one sign-up keeps. */
  function goToStart() {
    if (sending || voiceOn) return;
    if (gate && !signedIn) setAtStart(true);
    else newChat();
  }

  /**
   * The panel's Save: only the scales changed in it, onto the newest saved style, so a change made
   * meanwhile in Settings or another tab isn't undone (round-2 audit SET-3). A point moved back to
   * balanced is sent as 3, so it replaces what was there either way.
   */
  async function saveStyle(next: Style): Promise<string | null> {
    const changed = STYLE_KEYS.filter((k) => (next[k] ?? 3) !== (style[k] ?? 3));
    let saved: Style = style;
    if (signedIn) {
      const me = await miraApi<{ profile: { style: Style | null } }>("/api/mira/me");
      if (me.ok) saved = me.data.profile.style ?? {};
    } else saved = local.style() ?? {};
    const merged: Style = { ...saved };
    for (const k of changed) merged[k] = next[k] ?? 3;
    if (signedIn) {
      const res = await miraApi("/api/mira/me", { method: "PATCH", body: { style: merged } });
      if (res.minor) {
        // Stopped as under 18 meanwhile (another device): no error to try again, the panel goes
        // and the chat says the one refusal (decision 9), as its other asks stop.
        setStyleOpen(false);
        setMinor(true);
        setNotice(ADULTS_ONLY);
        return null;
      }
      if (!res.ok) return res.data.error ?? "Unable to save. Please try again.";
    } else local.saveStyle(merged);
    setStyle(merged);
    setStyleOpen(false);
    void miraApi("/api/mira/event", { body: { type: "track", name: "style_saved" } });
    return null;
  }

  /** The coaching-style panel, from its header button or the tip that points at it. */
  function openStyle() {
    setStyleOpen(true);
    if (!showTip) return;
    setTipSeen(true);
    void miraApi("/api/mira/event", { body: { type: "track", name: "style_tip_opened" } });
  }

  function closeTip() {
    setTipSeen(true);
    document.getElementById("mira-input")?.focus(); // the pressed button is about to go
  }

  const started = messages.length > 0;
  const last = messages.at(-1);
  // The sign-up card, never right under a reply that brought the support lines, nor after an
  // under-18 stop; a later message that needs the account (held back, NOT_SENT) brings it back.
  const lastHadLines = last?.role === "assistant" && last.crisis === true;
  const showGate = gate && !minor && (!lastHadLines || notice === NOT_SENT);

  // A tapped prompt (or the consent step it opened) goes away with the welcome: focus moves to
  // the conversation rather than being lost, without opening a phone's keyboard.
  useEffect(() => {
    if (started && document.activeElement === document.body)
      listRef.current?.focus({ preventScroll: true });
  }, [started]);

  // "Make Mira yours": once per browser, after a reply of Mira's when nothing else asks for the
  // person's attention (no question with answer buttons, card, check, panel or crisis), nor her own
  // question (round-4 R4-CORE-2: two asks at once).
  const showTip =
    tipSeen === false &&
    !sending &&
    !gate &&
    !minor &&
    !nps &&
    !reviewFrom &&
    !bodyOpen &&
    !styleOpen &&
    !supportOpen &&
    pending === null &&
    last?.role === "assistant" &&
    !isInvite(last) &&
    !last.ask &&
    !last.goal &&
    !endsAsking(last.content) &&
    !crisisIn(messages);

  useEffect(() => {
    if (!showTip) return;
    local.saveStyleTipSeen(); // shown once: a reload does not bring it back
    void miraApi("/api/mira/event", { body: { type: "track", name: "style_tip_shown" } });
  }, [showTip]);

  // The weekly session's link: Mira opens the session, once, as soon as the page is up. The
  // address becomes Mira's own, so a reload is a new chat rather than a second opening.
  const sessionOpened = useRef(false);
  useEffect(() => {
    if (!session || !signedIn || sessionOpened.current) return;
    sessionOpened.current = true;
    if (typeof session === "string") {
      if (local.sessionOpened() === session) return;
      local.saveSessionOpened(session);
    }
    window.history.replaceState(null, "", "/mira");
    void send(SESSION_OPENING, { session: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [session, signedIn]);

  const empty = !started || atStart;
  // A saved chat that didn't load is no new chat: no welcome or prompts in its place.
  // A chat opened by its link loads first: the welcome would only flash before it.
  const showWelcome = empty && (ready || !initialChatId) && !unloaded && !lost && !opening;
  const showChips = ready && empty && !gate && !unloaded && !minor && !lost && !opening;
  /** Signed out and not agreed yet: the consent step shows in the chat, under the box. */
  const needsConsent = ready && !signedIn && !consented && !minor;
  // Mira's words arrive word by word (ui/reveal.tsx): a reply's second part (the invitation) waits
  // for the first, and what follows each comes once its words are in. A crisis reply is there at
  // once, as is every reply where nothing moves.
  const moving = moves();
  /** The person's last message: the one Edit offers to change. */
  const lastUserAt = messages.map((m) => m.role).lastIndexOf("user");
  const reveal = new Map<number, { delay: number; after: number }>();
  if (moving) {
    let at = 0;
    messages.forEach((m, i) => {
      if (m.role !== "assistant") return void (at = 0);
      if (!m.live || m.crisis || m.streamed) return;
      const takes = revealMs(wordsIn(withGuideLinks(m.content)));
      reveal.set(i, { delay: at, after: at + takes });
      at += takes;
    });
  }
  const after = (i: number) => reveal.get(i)?.after ?? 0;

  return (
    <div className="bg-white font-sans text-ap-ink selection:bg-ap-lilac">
      {/* Signed in, wide screens: the sidebar beside the chat (MiraSidebar.tsx), the same one every
          signed-in page has; phones open it as the menu from the header. A chat in its list opens
          in place (switchChat), with nothing of the last one carried over. */}
      <div className="lg:flex">
        {signedIn || !minor ? (
          <MiraSidebar
            guest={!signedIn}
            active="chats"
            chatId={chatId}
            onNewChat={newChat}
            newChatBusy={sending || gate || voiceOn}
            onSupport={() => setSupportOpen(true)}
            onOpenChat={(id) => void switchChat(id)}
            onChatDeleted={chatGone}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          {/* Exactly one screen: header, the chat (or the welcome), the composer. Only the messages
          scroll, so the composer stays where the person typed. The legal lines follow below. */}
          <div className="relative flex h-dvh flex-col overflow-hidden">
            <MiraCloud />

            <header className="relative z-[2] flex shrink-0 items-center justify-between gap-2 px-3 pb-1 pt-3 min-[360px]:px-4 sm:px-8 sm:pt-6">
              <div className="flex min-w-0 items-center gap-1">
                {signedIn || !minor ? (
                  <span className="lg:hidden">
                    <MenuButton open={menuOpen} onOpen={() => setMenuOpen(true)} />
                  </span>
                ) : null}
                {/* Wide screens, signed in: the sidebar carries the logo, unless it is closed. */}
                <span className={(signedIn || !minor) && !sidebarClosed ? "lg:hidden" : undefined}>
                  <Wordmark onHome={goToStart} />
                </span>
              </div>
              <div className="flex items-center gap-0.5">
                {/* Signed out, the board's "About body confidence" (the guide) and Coaching style show
                on the welcome too (Hana's final board, 1 Dec 2026); New chat once a chat is under way.
                Phones: the icons only. */}
                {!signedIn && !minor ? (
                  <Link
                    href="/mira/guide"
                    aria-label="About body confidence"
                    title="About body confidence"
                    className={`${ICON_BUTTON} ${FOCUS_RING} max-[359px]:hidden`}
                  >
                    <BookIcon />
                    <span className="hidden md:inline">About body confidence</span>
                  </Link>
                ) : null}
                {started || chatId || (!signedIn && !minor) ? (
                  <span className="relative">
                    <button
                      type="button"
                      onClick={openStyle}
                      disabled={!ready}
                      aria-label="Coaching style"
                      title="How Mira coaches you"
                      className={`${ICON_BUTTON} ${showTip ? "bg-ap-ground ring-2 ring-ap-mist" : ""}`}
                    >
                      <SlidersIcon />
                      <span className="hidden md:inline">Coaching style</span>
                      {tipSeen === false ? (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[#bf66d9] ring-2 ring-white md:right-0.5 md:top-0.5"
                        />
                      ) : null}
                    </button>
                  </span>
                ) : null}
                {started || chatId ? (
                  <button
                    type="button"
                    onClick={newChat}
                    disabled={sending || gate || voiceOn}
                    aria-label="New chat"
                    title="New chat"
                    className={`${ICON_BUTTON} ${signedIn || !minor ? "lg:hidden" : ""}`}
                  >
                    <NewChatIcon />
                    <span className="hidden md:inline">New chat</span>
                  </button>
                ) : null}
                {/* Signed in, Home and every other place are in the sidebar (the menu on phones). */}
                {signedIn || minor ? null : (
                  <Link
                    href="/mira/start"
                    className="ml-1.5 inline-flex min-h-[44px] items-center whitespace-nowrap rounded-full bg-ap-ink px-4 text-[14px] font-bold text-white min-[360px]:px-[18px]"
                  >
                    Sign in
                  </Link>
                )}
              </div>
            </header>

            {/* "Make Mira yours", in its own room under the header, beside the highlighted button:
            drawn over the conversation it hid the start of the reply it came with (round-4
            R4-CORE-2), as the chat shows a new reply from its first line. */}
            {showTip ? (
              <div className="relative z-[2] shrink-0 px-3 pb-2 min-[360px]:px-4 sm:flex sm:justify-end sm:px-8">
                <div
                  role="note"
                  aria-label="Tip"
                  className="rounded-[18px] border border-ap-line bg-white p-4 text-left shadow-[0_18px_40px_-18px_rgba(22,16,33,0.35)] motion-safe:animate-mira-in sm:w-[300px]"
                >
                  <p className="font-serif text-[17px] font-semibold">Make Mira yours</p>
                  <p className="mt-1 text-[14px] leading-snug text-ap-body">
                    Choose how she coaches you: softer or more direct, solutions or root causes.
                  </p>
                  <div className="mt-3 flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={closeTip}
                      className="min-h-[40px] px-3 text-[14px] font-semibold text-ap-muted"
                    >
                      Not now
                    </button>
                    <button
                      type="button"
                      onClick={openStyle}
                      className="inline-flex min-h-[40px] items-center rounded-full bg-ap-ink px-4 text-[14px] font-bold text-white transition-transform active:scale-[0.98]"
                    >
                      Set it up
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="relative z-[1] flex min-h-0 flex-1">
              <main id="main-content" className="flex min-w-0 flex-1 flex-col">
                {/* Wider screens: the welcome, the composer and the prompts sit together in the
                middle (the board); the spacers give way to the chat once it starts. */}
                {empty ? (
                  <div aria-hidden="true" className="hidden min-h-0 flex-1 sm:block" />
                ) : null}
                {/* Not a live region (round-2 audit A11Y-11: readers repeated the person's own words
                and read the buttons as text): `said` below announces Mira's new reply. */}
                <div
                  ref={listRef}
                  role="region"
                  aria-label="Conversation"
                  tabIndex={-1}
                  className={
                    empty
                      ? "flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-[6dvh] outline-none before:flex-1 before:content-[''] after:flex-1 after:content-[''] sm:flex-initial sm:px-6 sm:pb-0"
                      : "min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none [mask-image:linear-gradient(to_bottom,transparent,#000_20px)] [scrollbar-color:rgb(var(--ap-mist))_transparent] [scrollbar-width:thin]"
                  }
                >
                  {lost ? (
                    <div className="mx-auto w-full max-w-[760px]">
                      <SignedOutNotice />
                    </div>
                  ) : null}
                  {showWelcome ? (
                    <div className="mx-auto flex max-w-[760px] flex-col items-center gap-3 py-6 text-center sm:gap-3.5 sm:pb-7 sm:pt-0">
                      <h1 className="text-balance font-serif text-[30px] font-medium leading-[1.2] tracking-[-0.01em] motion-safe:animate-mira-in sm:text-[40px] [@media(max-height:480px)]:text-[24px]">
                        Talk to{" "}
                        <Image
                          src="/images/mira/mira.webp"
                          alt=""
                          width={46}
                          height={46}
                          preload
                          unoptimized
                          className="inline-block h-[34px] w-[34px] rounded-full object-cover align-[-7px] [animation-delay:120ms] motion-safe:animate-mira-pop sm:h-[46px] sm:w-[46px] sm:align-[-10px]"
                        />{" "}
                        <span className={MIRA_INK}>Mira</span> about your body confidence
                      </h1>
                      <p className="max-w-[36ch] text-balance text-[13px] leading-snug text-ap-muted [animation-delay:260ms] motion-safe:animate-mira-in sm:max-w-none sm:text-[14px] [@media(max-height:780px)]:hidden">
                        <SparkIcon />
                        Trained on{" "}
                        <b className="font-semibold text-ap-body">
                          100+ scientific papers
                        </b> &amp; <b className="font-semibold text-ap-body">100M+ words</b> of
                        research on body confidence
                      </p>
                      <ReviewsWelcome place="under" />{" "}
                    </div>
                  ) : null}
                  {!empty ? (
                    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-5 pb-4 pt-5 sm:px-6">
                      <h1 className="sr-only">Your chat with Mira</h1>
                      {messages.map((m, i) => (
                        <div
                          key={i}
                          data-msg={i}
                          className={
                            m.role === "user" ? "flex flex-col items-end" : "flex flex-col gap-2"
                          }
                        >
                          {m.role === "user" ? (
                            <p
                              dir="auto"
                              className={`max-w-[85%] origin-bottom-right whitespace-pre-wrap rounded-[20px] bg-ap-ground px-4 py-2.5 text-[16px] leading-[1.6] [overflow-wrap:anywhere] sm:max-w-[70%] sm:px-[18px] sm:py-3 ${m.live ? "motion-safe:animate-mira-rise" : ""}`}
                            >
                              {m.content}
                            </p>
                          ) : null}
                          {m.role === "user" &&
                          signedIn &&
                          i === lastUserAt &&
                          !sending &&
                          !voiceOn &&
                          !editing ? (
                            <button
                              type="button"
                              onClick={() => editLast(m.content)}
                              className={`-mr-2 inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-ap-muted transition-colors hover:text-ap-ink ${FOCUS_RING}`}
                            >
                              <PencilIcon />
                              Edit
                            </button>
                          ) : null}
                          {m.role === "user" ? null : (
                            <p
                              dir="auto"
                              className={`whitespace-pre-wrap text-[16px] leading-[1.65] [overflow-wrap:anywhere] sm:max-w-[88%] ${m.live && !reveal.has(i) && !m.streamed ? "motion-safe:animate-mira-reply" : ""}`}
                            >
                              {reveal.has(i) || (m.streamed && moving) ? (
                                <RevealText delayMs={reveal.get(i)?.delay ?? 0} paced={!m.streamed}>
                                  {withGuideLinks(m.content)}
                                </RevealText>
                              ) : (
                                withGuideLinks(m.content)
                              )}
                            </p>
                          )}
                          {m.role === "assistant" &&
                          m.ask &&
                          i === messages.length - 1 &&
                          !sending &&
                          !gate ? (
                            <AfterReveal afterMs={after(i)}>
                              <IntakeAnswers
                                questionId={m.ask}
                                onAnswer={(answer) => reply(answer)}
                                onSkip={() => reply(SKIP_ANSWER, { skip: true })}
                              />
                            </AfterReveal>
                          ) : null}
                          {isInvite(m) && i === messages.length - 1 && !sending && !gate ? (
                            <AfterReveal afterMs={after(i)}>
                              <div className="flex flex-wrap gap-2">
                                {screen.intakeReplyButtons.map((label) => (
                                  <button
                                    key={label}
                                    type="button"
                                    onClick={() => reply(label)}
                                    className={ANSWER_CHIP}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </AfterReveal>
                          ) : null}
                          {m.role === "assistant" && m.goal && !minor ? (
                            <AfterReveal afterMs={after(i)}>
                              <GoalSuggestion
                                text={m.goal}
                                signedIn={signedIn}
                                added={m.goalAdded}
                              />
                            </AfterReveal>
                          ) : null}
                          {m.role === "assistant" && !isInvite(m) && !m.streaming && !m.stopped ? (
                            <AfterReveal afterMs={after(i)}>
                              <div
                                className={`-ml-2 flex flex-wrap items-center text-[12px] text-ap-muted ${m.live && !reveal.has(i) ? "[animation-delay:250ms] motion-safe:animate-mira-reply" : ""}`}
                              >
                                <button
                                  type="button"
                                  aria-label="Helpful"
                                  aria-pressed={m.rated === 1}
                                  aria-disabled={m.rated === -1 || undefined}
                                  onClick={() => rate(m, 1)}
                                  className={`${RATE_BUTTON} ${m.rated === 1 ? "text-ap-purple" : ""}`}
                                >
                                  <ThumbIcon up />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Not helpful"
                                  aria-pressed={m.rated === -1}
                                  aria-disabled={m.rated === 1 || undefined}
                                  onClick={() => rate(m, -1)}
                                  className={`${RATE_BUTTON} ${m.rated === -1 ? "text-ap-purple" : ""}`}
                                >
                                  <ThumbIcon />
                                </button>
                                {!voiceOn ? (
                                  <button
                                    type="button"
                                    aria-label={readingAt === i ? "Stop reading" : "Read aloud"}
                                    aria-pressed={readingAt === i}
                                    onClick={() => void readAloud(i, m.content)}
                                    className={`${RATE_BUTTON} ${readingAt === i ? "text-ap-purple" : ""}`}
                                  >
                                    <SpeakerIcon on={readingAt === i} />
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  aria-label={copied === i ? "Copied" : "Copy"}
                                  onClick={() => copy(i, m.content)}
                                  className={`${RATE_BUTTON} ${copied === i ? "text-ap-purple" : ""}`}
                                >
                                  {copied === i ? <CheckIcon /> : <CopyIcon />}
                                </button>
                                {signedIn &&
                                i === messages.length - 1 &&
                                lastUserAt >= 0 &&
                                !sending &&
                                !voiceOn &&
                                !m.crisis ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => rewrite("shorter")}
                                      className={TOOL_CHIP}
                                    >
                                      Shorter
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => rewrite("practical")}
                                      className={TOOL_CHIP}
                                    >
                                      More practical
                                    </button>
                                  </>
                                ) : null}
                                {m.sources?.length ? (
                                  <span className="ml-1.5 [overflow-wrap:anywhere]">
                                    Sources:{" "}
                                    {m.sources.map((s, j) => (
                                      <span key={s.id}>
                                        {j > 0 ? ", " : ""}
                                        {s.link ? (
                                          <a
                                            href={s.link}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="underline"
                                          >
                                            {s.label}
                                          </a>
                                        ) : (
                                          s.label
                                        )}
                                      </span>
                                    ))}
                                  </span>
                                ) : null}
                              </div>
                            </AfterReveal>
                          ) : null}
                          {m.role === "assistant" &&
                          m.followUps?.length &&
                          i === messages.length - 1 &&
                          !sending &&
                          !gate &&
                          !voiceOn ? (
                            <AfterReveal afterMs={after(i)}>
                              <div
                                role="group"
                                aria-label="Things you might say next"
                                className="flex flex-wrap gap-2"
                              >
                                {m.followUps.map((s) => (
                                  <button
                                    key={s}
                                    type="button"
                                    onClick={() => {
                                      note("followup_used");
                                      reply(s);
                                    }}
                                    className={ANSWER_CHIP}
                                  >
                                    {s}
                                  </button>
                                ))}
                              </div>
                            </AfterReveal>
                          ) : null}
                        </div>
                      ))}
                      {signedIn && voice.ended && voice.ended.chatId === chatId ? (
                        <VoiceEnded voice={voice} />
                      ) : null}
                      {nps ? (
                        <div className={CARD}>
                          {nps === "thanks" ? (
                            <p role="status" className="text-[14px] text-ap-body">
                              Thank you, that helps us a lot.
                            </p>
                          ) : (
                            <fieldset>
                              <legend className="text-[14px] font-semibold">
                                Quick question: how likely are you to recommend Mira to a friend?
                              </legend>
                              <div className="mt-3 flex flex-wrap gap-1.5">
                                {Array.from({ length: 11 }, (_, n) => (
                                  <button
                                    key={n}
                                    type="button"
                                    onClick={() => answerNps(n)}
                                    aria-label={`${n} out of 10`}
                                    className="h-10 min-w-[40px] rounded-full border border-ap-line bg-white text-[14px] hover:border-ap-mist hover:bg-ap-ground"
                                  >
                                    {n}
                                  </button>
                                ))}
                              </div>
                              <div className="mt-2 flex justify-between text-[12px] text-ap-muted">
                                <span>0 = not at all likely</span>
                                <span>10 = extremely likely</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => answerNps(null)}
                                className="mt-1 min-h-[44px] text-[13px] text-ap-muted underline"
                              >
                                Not now
                              </button>
                            </fieldset>
                          )}
                        </div>
                      ) : null}
                      {reviewFrom ? (
                        <ReviewAsk from={reviewFrom} onClose={() => setReviewFrom(null)} />
                      ) : null}
                      {bodyOpen && bodyDue ? (
                        <BodyCheck
                          due={bodyDue}
                          onStart={() => {
                            bodyStarted.current = true;
                          }}
                          onClose={(done) => {
                            setBodyOpen(false);
                            bodyStarted.current = false;
                            if (done) setBodyDue(null);
                            else local.snoozeBodyCheck();
                          }}
                        />
                      ) : null}
                      {sending && !messages.at(-1)?.streaming ? (
                        <div className="flex items-center gap-2.5 py-1 motion-safe:animate-mira-reply">
                          <span className="relative flex h-6 w-6 shrink-0">
                            <span
                              aria-hidden="true"
                              className="absolute -inset-1 rounded-full bg-ap-mist opacity-70 motion-safe:animate-mira-listen"
                            />
                            <Image
                              src="/images/mira/mira.webp"
                              alt=""
                              width={24}
                              height={24}
                              unoptimized
                              className="relative h-6 w-6 rounded-full object-cover"
                            />
                          </span>
                          <span aria-hidden="true" className="flex items-center gap-1.5">
                            {[0, 140, 280].map((delay) => (
                              <span
                                key={delay}
                                style={{ animationDelay: `${delay}ms` }}
                                className="h-[7px] w-[7px] rounded-full bg-ap-purple opacity-60 motion-safe:animate-mira-dot"
                              />
                            ))}
                          </span>
                        </div>
                      ) : null}
                      {/* A saved chat can be deleted on its own (Settings deletes them all). Here,
                      at its end, rather than in a header that has no room on a small phone.
                      Signed out, a chat Mira kept (24 Nov 2026), with any other she kept here. */}
                      {(signedIn ? chatId : anonChat) && !sending && !voiceOn ? (
                        deleting ? (
                          <ConfirmDelete
                            question={
                              signedIn
                                ? "Delete this chat? Its messages, and any voice session in it, are deleted for good. Your other chats stay. This can't be undone."
                                : "Delete this chat? It goes for good, here and on our servers, and so does any other chat Mira kept from this browser. This can't be undone."
                            }
                            action={deleting === "busy" ? "Deleting…" : "Delete"}
                            busy={deleting === "busy"}
                            error={deleteError}
                            onConfirm={() => void deleteThisChat()}
                            onKeep={() => setDeleting(null)}
                          />
                        ) : (
                          <div className="flex justify-center">
                            <button
                              ref={deleteOpener}
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleting("ask");
                              }}
                              className="min-h-[44px] px-3 text-[13px] text-ap-muted underline underline-offset-4 hover:text-ap-body"
                            >
                              Delete this chat
                            </button>
                          </div>
                        )
                      ) : null}
                    </div>
                  ) : null}
                  {/* In the chat itself, under the welcome or the messages, so on a phone the box
                  below keeps its place and nothing hides the welcome (Mark, 30 Nov 2026). */}
                  {needsConsent ? (
                    <div className="mx-auto w-full max-w-[760px] px-3 pb-3 sm:px-6">
                      <ConsentStep
                        ticks={ticks}
                        onTick={setConsentTick}
                        asked={consentAsked ? (pending === "" ? "talk" : "message") : null}
                      />
                    </div>
                  ) : null}
                  {/* Phones: the example reviews after the consent step, which comes first (the
                  centring above lets a tall welcome scroll instead of losing its top). */}
                  {showWelcome && !signedIn ? <ReportReviews place="under" /> : null}
                </div>

                <p aria-live="polite" className="sr-only">
                  {said}
                </p>
                <div className="mx-auto w-full max-w-[760px] shrink-0 px-3 pt-1 sm:px-6 sm:pt-0">
                  {/* A voice session keeps its panel (and End) while Mira says her last free reply;
                  the sign-up card follows once the session ends, above the composer, which
                  stays: a crisis message is answered whatever the limits. */}
                  {voiceOn ? (
                    <VoicePanel voice={voice} onType={typeInstead} />
                  ) : (
                    <>
                      {dictation.phase === "notice" ? (
                        <div className="mb-2.5">
                          <SpeechNotice
                            title="Before you dictate"
                            action="Start dictating"
                            onCancel={() => {
                              dictation.stop();
                              micRef.current?.focus();
                            }}
                            onAgree={() => {
                              dictation.agree();
                              micRef.current?.focus();
                            }}
                            focus
                          />
                        </div>
                      ) : null}
                      {showGate ? (
                        <div className="mb-2.5 flex flex-col gap-3 rounded-[20px] border border-ap-mist bg-white/95 p-4 shadow-[0_6px_24px_-14px_rgba(22,16,33,0.25)] sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                          <div className="flex flex-1 items-start gap-3 sm:items-center sm:gap-4">
                            <Image
                              src="/images/mira/mira.webp"
                              alt=""
                              width={52}
                              height={52}
                              unoptimized
                              className="h-11 w-11 shrink-0 rounded-full object-cover sm:h-[52px] sm:w-[52px]"
                            />
                            <div className="min-w-0">
                              <p className="font-serif text-[18px] font-semibold">
                                You&apos;ve used your {ANON_FREE_CHATS} free conversations
                              </p>
                              <p className="mt-1 text-[14px] leading-normal text-ap-body">
                                Create a free account to keep talking with Mira. Your chats are
                                saved, and she remembers what matters to you.
                              </p>
                            </div>
                          </div>
                          {/* This browser's chat goes into the new account at sign-up. */}
                          <div className="flex shrink-0 flex-col items-stretch gap-1.5 sm:items-center">
                            <Link href="/mira/start" className={`${SIGN_UP_BUTTON} px-6`}>
                              Sign up free
                            </Link>
                            <Link
                              href="/mira/start"
                              className={`text-center text-[13px] text-ap-muted ${FOCUS_RING}`}
                            >
                              Have an account?{" "}
                              <span className="font-semibold text-ap-ink underline">Sign in</span>
                            </Link>
                          </div>
                        </div>
                      ) : null}
                      <div
                        className={`flex flex-col gap-2.5 sm:gap-3.5 ${empty ? "[animation-delay:360ms] motion-safe:animate-mira-in" : ""}`}
                      >
                        {/* The pill's edge is a field's (A11Y-8): 3:1 or more on the page in both
                        themes, and so is its focused purple (lavender is under 3:1 on white). */}
                        {editing ? (
                          <div className="mb-2 flex items-center justify-between gap-3 rounded-full bg-ap-ground px-4 py-1.5 text-[13px] text-ap-body">
                            <span>
                              Editing your message: Send puts it in place of the last one.
                            </span>
                            <button
                              type="button"
                              onClick={cancelEdit}
                              className={`shrink-0 rounded-full px-2 font-semibold text-ap-ink hover:underline ${FOCUS_RING}`}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : null}
                        <form
                          ref={formRef}
                          className="flex items-end gap-1.5 rounded-[28px] border border-ap-field bg-white py-1.5 pl-5 pr-1.5 shadow-[0_6px_24px_-14px_rgba(22,16,33,0.25)] transition-colors focus-within:border-ap-purple sm:py-2 sm:pl-6 sm:pr-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void send(input, editing ? { replace: true } : {});
                          }}
                        >
                          <label htmlFor="mira-input" className="sr-only">
                            Message Mira
                          </label>
                          <textarea
                            id="mira-input"
                            ref={inputRef}
                            value={input}
                            onChange={(e) => {
                              if (dictating) dictation.stop(); // their own typing takes over
                              setInput(e.target.value);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Escape" && editing) {
                                e.preventDefault();
                                cancelEdit();
                                return;
                              }
                              // Enter that picks a word in an input method (Japanese, Chinese…) is not a send.
                              const composing = e.nativeEvent.isComposing || e.keyCode === 229;
                              if (e.key === "Enter" && !e.shiftKey && !composing) {
                                e.preventDefault();
                                // Through the form, so Enter sends as Send does (an edit too).
                                e.currentTarget.form?.requestSubmit();
                              }
                            }}
                            rows={1}
                            maxLength={2000}
                            enterKeyHint="send"
                            placeholder="Ask Mira anything…"
                            className="max-h-[168px] min-h-[44px] flex-1 resize-none bg-transparent py-2.5 text-[16px] leading-6 caret-ap-purple outline-none placeholder:text-ap-muted sm:min-h-[48px] sm:py-3"
                          />
                          {dictation.supported && !minor ? (
                            <button
                              ref={micRef}
                              type="button"
                              disabled={!ready || opening}
                              onClick={() => (dictating ? dictation.stop(true) : dictation.start())}
                              aria-pressed={dictating}
                              aria-label="Dictate a message"
                              title={dictating ? "Stop dictating" : "Dictate a message"}
                              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors sm:h-12 sm:w-12 ${dictating ? "bg-ap-lilac text-ap-plum" : "text-ap-body hover:bg-ap-ground"} ${FOCUS_RING}`}
                            >
                              <MicIcon />
                            </button>
                          ) : null}
                          {sending && !voiceOn ? (
                            <button
                              key="stop"
                              type="button"
                              aria-label="Stop"
                              onClick={() => stopper.current?.abort()}
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ap-ink text-white transition-[background-color,transform] active:scale-95 sm:h-12 sm:w-12"
                            >
                              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
                                <rect
                                  x="1"
                                  y="1"
                                  width="12"
                                  height="12"
                                  rx="2.5"
                                  fill="currentColor"
                                />
                              </svg>
                            </button>
                          ) : voice.supported && !input.trim() ? (
                            <TalkButton
                              onClick={talk}
                              disabled={sending || !ready || opening}
                              invited={voice.invited}
                            />
                          ) : (
                            <button
                              type="submit"
                              aria-label="Send"
                              disabled={sending || !input.trim()}
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ap-ink text-white transition-[background-color,transform] active:scale-95 disabled:cursor-not-allowed disabled:bg-ap-muted disabled:active:scale-100 sm:h-12 sm:w-12"
                            >
                              <svg
                                aria-hidden="true"
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M12 19V5" />
                                <path d="M5 12l7-7 7 7" />
                              </svg>
                            </button>
                          )}
                        </form>
                        {/* Phones: one row above the composer that scrolls sideways. Wider screens: under
                      it, centred, never more than two rows (Mark, 21 Nov). */}
                        {showChips ? (
                          // Phones: one row above the box that glides sideways (2 Dec 2026, Eman:
                          // "the suggested texts above the chat as well"), within WCAG 2.2.2 as
                          // Marquee.tsx keeps it (round-2 A11Y-6 had stopped an endless glide that
                          // nothing could pause). Wider screens: the board's two still rows.
                          <Marquee
                            label="Things to ask Mira"
                            seconds={34}
                            phoneOnly
                            className="order-first -mx-3 px-3 sm:order-none sm:mx-0 sm:px-0 lg:-mx-12 [@media(max-height:480px)]:hidden"
                            fadeClassName="[mask-image:linear-gradient(to_right,transparent,#000_14px,#000_calc(100%-24px),transparent)] sm:[mask-image:none]"
                            rowClassName="flex w-max shrink-0 gap-1.5 pr-1.5 sm:w-auto sm:shrink sm:flex-wrap sm:justify-center sm:pr-0"
                            render={(copy) =>
                              screen.starterChips.map((chip, i) => (
                                <button
                                  key={(copy ? "copy-" : "") + chip}
                                  type="button"
                                  tabIndex={copy ? -1 : undefined}
                                  onClick={() => send(chip)}
                                  style={{ animationDelay: `${440 + Math.min(i, 7) * 45}ms` }}
                                  className={CHIP}
                                >
                                  {chip}
                                </button>
                              ))
                            }
                          />
                        ) : null}
                      </div>
                    </>
                  )}
                  {/* Never after an under-18 stop (nobody under 18 is pointed at an account), nor
                  right under a reply that brought the support lines, like the card. */}
                  {!gate &&
                  !minor &&
                  !lastHadLines &&
                  freeLeft !== null &&
                  freeLeft <= 3 &&
                  !signedIn ? (
                    <p className="mt-2 text-center text-[12px] text-ap-muted">
                      {freeLeft === 0
                        ? "This is your last free conversation: a new one needs a free account."
                        : `${freeLeft} more free ${freeLeft === 1 ? "conversation" : "conversations"} before you need a free account.`}
                    </p>
                  ) : null}
                  {/* Always there, so a screen reader hears the line when it comes. */}
                  <p
                    aria-live="polite"
                    className="mt-2 text-center text-[13px] text-ap-muted empty:mt-0"
                  >
                    {notice}
                  </p>
                  {error || (unloaded && chatId) ? (
                    <div className="mt-2 text-center">
                      {unloaded && chatId ? (
                        <p role="alert" className="text-[13px] text-ap-bad-ink">
                          This chat didn&apos;t load. Please try again.{" "}
                          <button
                            type="button"
                            onClick={() => void openChat(chatId)}
                            className="font-semibold underline"
                          >
                            Try again
                          </button>
                        </p>
                      ) : null}
                      {error ? (
                        <p role="alert" className="text-[13px] text-ap-bad-ink">
                          {error.text}
                          {error.signIn ? (
                            <>
                              {" "}
                              {/* Back to this chat afterwards (round-3 R3-CHAT-11). */}
                              <a href={signInHref()} className="font-semibold underline">
                                Sign in again
                              </a>
                            </>
                          ) : null}
                        </p>
                      ) : null}
                      <p className="mt-0.5 text-[12px] text-ap-muted">
                        If you&apos;re in danger right now, open{" "}
                        <button
                          type="button"
                          onClick={() => setSupportOpen(true)}
                          className="underline"
                        >
                          Need support
                        </button>
                      </p>
                    </div>
                  ) : null}
                </div>
                {empty ? (
                  <div aria-hidden="true" className="hidden min-h-0 flex-1 sm:block" />
                ) : null}
                {showWelcome ? <ReviewsWelcome place="foot" /> : null}
                {showWelcome && !signedIn ? <ReportReviews place="foot" /> : null}
                <p className="shrink-0 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5 text-center text-[12px] leading-snug text-ap-muted sm:pb-5">
                  Mira is an AI and can be wrong. She is not a therapist ·{" "}
                  <button type="button" onClick={() => setSupportOpen(true)} className="underline">
                    Need support right now?
                  </button>
                </p>
              </main>
            </div>
          </div>

          <footer className="mx-auto max-w-[760px] px-4 pb-8 pt-4 sm:px-6">
            <p className="text-[12px] leading-relaxed text-ap-muted">{screen.disclaimer}</p>
            <LegalLinks className="mt-4" />
          </footer>
        </div>
      </div>

      {menuOpen ? (
        <MiraMenu
          guest={!signedIn}
          active="chats"
          chatId={chatId}
          onNewChat={newChat}
          newChatBusy={sending || gate || voiceOn}
          onSupport={() => setSupportOpen(true)}
          onOpenChat={(id) => void switchChat(id)}
          onChatDeleted={chatGone}
          onClose={() => setMenuOpen(false)}
        />
      ) : null}
      {styleOpen ? (
        <CoachingStylePanel value={style} onClose={() => setStyleOpen(false)} onSave={saveStyle} />
      ) : null}
      {supportOpen || crisis ? (
        <SupportPanel
          highlight={crisis ?? (country ? { code: country } : null)}
          onClose={() => {
            setSupportOpen(false);
            setCrisis(null);
          }}
        />
      ) : null}
    </div>
  );
}

const MIRA_INK =
  "bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)] bg-clip-text font-semibold text-transparent";
const CARD = "rounded-[20px] border border-ap-line bg-white/90 p-4";
const CHIP =
  "h-[34px] shrink-0 whitespace-nowrap rounded-full border border-ap-line bg-white px-[13px] text-[13px] font-medium text-ap-body transition-[background-color,border-color,transform] hover:border-ap-mist hover:bg-ap-ground active:scale-[0.97] motion-safe:animate-mira-in sm:h-[30px]";
/** A message after the free one(s), back in the box (R3-CHAT-4). */
const NOT_SENT = "That message wasn't sent: create a free account to send it.";
const ICON_BUTTON =
  "relative inline-flex h-9 w-9 items-center justify-center gap-2 rounded-full text-[14px] font-semibold text-ap-body transition-colors hover:bg-ap-ground disabled:opacity-40 min-[360px]:h-10 min-[360px]:w-10 sm:w-auto sm:px-3";
/** A rating is final: once one thumb is chosen, the other says it's unavailable (CHAT-6). */
const RATE_BUTTON =
  "inline-flex h-9 min-w-[36px] items-center justify-center rounded-full hover:bg-ap-ground hover:text-ap-body aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ap-muted";

/**
 * Mira cites a guide practice by its address, "loveiq.org/mira/guide#practice-1" (prompt.ts): it
 * becomes a link to this site's own guide (staging's on staging), so it can be tapped (round-2
 * audit CHAT-5). Nothing else in her words is ever a link.
 */
const GUIDE_ADDRESS = /(?:https?:\/\/)?(?:www\.)?loveiq\.org(\/mira\/guide(?:#practice-[1-7])?)/g;

function withGuideLinks(text: string): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(GUIDE_ADDRESS)) {
    out.push(
      text.slice(at, m.index),
      <Link key={m.index} href={m[1]!} className="font-semibold text-ap-link underline">
        {m[0]}
      </Link>
    );
    at = m.index + m[0].length;
  }
  return out.length ? [...out, text.slice(at)] : text;
}

function SlidersIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

function NewChatIcon() {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.4 2.6a1 1 0 0 1 3 3l-9 9a2 2 0 0 1-.85.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.85z" />
    </svg>
  );
}

function SparkIcon() {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#bf66d9"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mr-1.5 inline-block align-[-2px]"
    >
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    </svg>
  );
}

/** A reply tool beside the thumbs: a quiet text pill (Shorter, More practical). */
const TOOL_CHIP = `inline-flex h-8 items-center rounded-full px-3 text-[12px] font-medium text-ap-muted transition-colors hover:bg-ap-ink/[0.05] hover:text-ap-ink ${FOCUS_RING}`;

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
      {on ? (
        <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
      ) : (
        <path d="M16 9.5a3.5 3.5 0 0 1 0 5" />
      )}
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" />
    </svg>
  );
}

function ThumbIcon({ up = false }: { up?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {up ? (
        <>
          <path d="M7 10v11" />
          <path d="M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.4 21H7V10l4-8a3 3 0 0 1 4 3.9z" />
        </>
      ) : (
        <>
          <path d="M17 14V3" />
          <path d="M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 5.6 3H17v11l-4 8a3 3 0 0 1-4-3.9z" />
        </>
      )}
    </svg>
  );
}

/**
 * The consent step, in the chat under the box (Mark, LoveIQ Sync 30 Nov 2026), worded as Marcus's
 * board "01 · confirm 18+ and terms": 18+ with the consent to sensitive data (the wording
 * CONSENT_VERSION names), then the terms on their own. Ticking both is the agreement (MiraChat).
 */
function ConsentStep({
  ticks,
  onTick,
  asked,
}: {
  ticks: { adult: boolean; terms: boolean };
  onTick: (which: "adult" | "terms", value: boolean) => void;
  /** Something waits for the ticks: a typed message, or Talk. */
  asked: "message" | "talk" | null;
}) {
  const box = "mt-[2px] h-[18px] w-[18px] shrink-0 cursor-pointer accent-ap-purple";
  const link = "underline underline-offset-2";
  return (
    <section
      id="mira-consent"
      aria-labelledby="mira-consent-title"
      className={`mt-3 rounded-[22px] border bg-white px-4 py-3.5 text-left shadow-[0_6px_24px_-18px_rgba(22,16,33,0.3)] transition-colors sm:px-5 ${asked ? "border-ap-purple" : "border-ap-field"}`}
    >
      <h2 id="mira-consent-title" className="font-serif text-[17px] font-medium text-ap-ink">
        Before you talk to Mira
      </h2>
      <div className="mt-2 flex flex-col gap-2.5 text-[14px] leading-snug text-ap-body">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={ticks.adult}
            onChange={(e) => onTick("adult", e.target.checked)}
            className={box}
          />
          <span>
            I&apos;m 18 or older, and I agree that Mira may process what I share about my sex life
            and health to coach me, and to count, without my words, how Mira is used and whether she
            helps. Mira keeps our conversation, to coach me and so her team can read it to improve
            her. Our analytics tools also see what I type.{" "}
            <Link href="/mira/privacy" className={link}>
              How Mira handles your data
            </Link>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={ticks.terms}
            onChange={(e) => onTick("terms", e.target.checked)}
            className={box}
          />
          <span>
            I accept the{" "}
            <a href="/terms-and-conditions" target="_blank" className={link}>
              Terms &amp; Conditions
            </a>
            ,{" "}
            <a href="/terms-of-use" target="_blank" className={link}>
              Terms of Use
            </a>{" "}
            and{" "}
            <a href="/digital-content-terms" target="_blank" className={link}>
              Digital Content &amp; Subscription Terms
            </a>
            , and I have read the{" "}
            <a href="/privacy-policy" target="_blank" className={link}>
              Privacy Policy
            </a>{" "}
            and the{" "}
            <a href="/medical-disclaimer" target="_blank" className={link}>
              Medical &amp; Psychological Disclaimer
            </a>
            .
          </span>
        </label>
      </div>
      <p
        role="status"
        className={`mt-2.5 text-[13px] ${asked ? "font-semibold text-ap-plum" : "text-ap-muted"}`}
      >
        {asked === "talk"
          ? "Tick both boxes and Talk starts."
          : asked
            ? "Tick both boxes and your message goes to Mira."
            : "No account needed. Mira can be wrong and is not a therapist."}
      </p>
    </section>
  );
}
