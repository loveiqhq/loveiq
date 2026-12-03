"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { MIRA_PREVIEW } from "@features/guides/content/body-confidence";
import { isCrisisMessage } from "@features/mira/content/crisis-words";
import {
  ANON_FREE_CHATS,
  CONSENT_VERSION,
  HISTORY_TURNS,
  MAX_MESSAGE_CHARS,
  SKIP_ANSWER,
} from "@features/mira/server/config";
import {
  local,
  miraApi,
  streamChat,
  type ApiResult,
  type LocalTurn,
  type Source,
} from "@features/mira/ui/api";
import { ConsentStep } from "@features/mira/ui/ConsentStep";
import { IntakeAnswers } from "@features/mira/ui/IntakeAnswers";
import { ADULTS_ONLY, FOCUS_RING, SIGN_UP_BUTTON } from "@features/mira/ui/kit";
import { useMiraScreenSettings } from "@features/mira/ui/MiraScreenSettings";
import { SupportPanel, type SupportCountry } from "@features/mira/ui/SupportPanel";
import { GRAD } from "./styles";
import { trackGuide } from "./track";

type Copy = Pick<typeof MIRA_PREVIEW, "name" | "role" | "inputLabel" | "placeholder" | "send">;
/**
 * Mira's own answer to a message about harming oneself, her button to the support lines, and the
 * visitor's country (two letters, or null), whose lines come first.
 */
export type Crisis = { reply: string; support: string; country: string | null };

/** A message on the card, hers or the person's. */
type Message = {
  id: number;
  who: "mira" | "you";
  text: string;
  /**
   * Shown and never sent: her greeting, and an exchange answered in this browser before the
   * consent step (a crisis message), whose words stay here.
   */
  shownOnly?: true;
  /** Still being written: the dots until her first words, then her words as they come. */
  writing?: true;
  sources?: Source[];
  /** Her intake question's id: its answers are the chips while it is her last word. */
  ask?: string;
  /** Her intake invitation: its two buttons are the chips while it is her last word. */
  invite?: true;
  /** What the person might say next (the route's `followups`, for accounts). */
  followUps?: string[];
  /** Her answer that brought the support lines: the sign-up card never shows right under it. */
  crisis?: true;
};
/** This browser's chat without an account, as /mira keeps it (features/mira/ui/api.ts `local`). */
type KeptChat = NonNullable<ReturnType<typeof local.chat>>;
/** How a message was sent, for its count: typed, or a chip ("1".."6", "followup", "intake"). */
type How = { kind: "typed" } | { kind: "chip"; detail: string; skip?: boolean };
/** What the chat route answers (app/api/mira/chat/route.ts), as far as the card reads it. */
type ChatAnswer = {
  reply?: string;
  sources?: Source[];
  crisis?: boolean;
  crisisLines?: SupportCountry;
  chatId?: string | null;
  gate?: boolean;
  minor?: boolean;
  ask?: string;
  invitation?: string;
  anonChat?: string;
  freeLeft?: number | null;
};

/** The board's suggestion chip, and the button to the support lines after a crisis. */
const CHIP =
  "min-h-[40px] py-[8px] px-[14px] rounded-full border border-ap-lavender bg-white text-ap-link text-[14px] font-semibold max-[640px]:flex-none max-[640px]:text-left";
/** The sign-up card's words and the line under the box, as on /mira (MiraChat.tsx's gate). */
const NOT_SENT = "That message wasn't sent: create a free account to send it.";
const FAILED = "Mira couldn't answer just now. Please try again.";

/**
 * Mira cites a practice by its address, "loveiq.org/mira/guide#practice-1" (prompt.ts). On this
 * page it is a link to the practice right here: a plain fragment link, whose hashchange opens the
 * practice in the carousel (next/link's hash navigation fires none). Nothing else is a link.
 */
const GUIDE_ADDRESS = /(?:https?:\/\/)?(?:www\.)?loveiq\.org\/mira\/guide(#practice-[1-7])?/g;

function withPracticeLinks(text: string): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(GUIDE_ADDRESS)) {
    out.push(
      text.slice(at, m.index),
      <a
        key={m.index}
        href={m[1] ?? "#practices"}
        onClick={reopenPractice}
        className="font-semibold text-ap-link underline"
      >
        {m[0]}
      </a>
    );
    at = m.index + m[0].length;
  }
  return out.length ? [...out, text.slice(at)] : text;
}

/**
 * Her link to the practice the address already names opens it again: the browser fires no
 * hashchange for the address it is on, and the carousel moves on nothing else.
 */
function reopenPractice(e: MouseEvent<HTMLAnchorElement>) {
  const to = e.currentTarget.getAttribute("href");
  if (to && to === window.location.hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** A chip pressed from the keyboard (never a tap, which would open a phone's keyboard). */
function fromKeyboard(el: Element): boolean {
  try {
    return el === document.activeElement && el.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * The Mira block's chat, as Mark's board draws it, with the real Mira in it (Mark, 3 Dec: "Mira
 * should be built into the Guide, as shown on the design"): each message goes to her chat route,
 * as on /mira, under her rules (app/api/mira/chat/route.ts):
 * - Nothing is sent before her consent step (18+ and the sensitive-data yes, then the terms), the
 *   one /mira asks and keeps in this browser, so one agreement covers both. It shows in the card
 *   when a first message is tried; that message waits, and goes the moment both are ticked.
 * - A message about harming oneself is answered by the route first, with her fixed words and the
 *   support lines. Before the step it is answered here, with the same words and lines, and sent
 *   nowhere: the card has no "Need support right now?" of its own until then.
 * - After the free conversations, the sign-up card, with the words back in the box; never right
 *   under her answer that brought the support lines.
 * - Under 18: her reply stays, this browser forgets its chat and its tick, and nothing more is
 *   offered; a browser or account already stopped (`stopped`) starts that way.
 * - Without an account the chat is this browser's chat with Mira, kept as /mira keeps it (its
 *   copy here, mira.chat.v1, and hers, the route's `anonChat`): /mira's page shows it with its
 *   "Delete this chat", sign-up carries it into the account, and a reload carries on with it, as
 *   the privacy notice says. An account's chats are kept in the account, as on /mira.
 *
 * Counted as the guide's own events, never with words: a typed message bare (mira_message), a
 * chip by its place among the board's six or by its kind (mira_chip).
 */
export function MiraChat({
  copy,
  start,
  startChips,
  crisis,
  signedIn = false,
  stopped = false,
}: {
  copy: Copy;
  start: string;
  startChips: string[];
  crisis: Crisis;
  signedIn?: boolean;
  stopped?: boolean;
}) {
  // The coach studio's published invitation buttons and questions (app/mira/layout.tsx).
  const screen = useMiraScreenSettings();
  const [messages, setMessages] = useState<Message[]>([
    { id: 0, who: "mira", text: start, shownOnly: true },
  ]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [consented, setConsented] = useState(signedIn);
  const [ticks, setTicks] = useState({ adult: false, terms: false });
  /** A message tried before the step: the step shows, and this waits for both ticks. */
  const [pending, setPending] = useState<{ text: string; how: How } | null>(null);
  const [consentAsked, setConsentAsked] = useState(false);
  /** Each ask brings the step into view with its first box focused, once it is drawn. */
  const [askTick, setAskTick] = useState(0);
  const [anonChat, setAnonChat] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const [gate, setGate] = useState(false);
  const [minor, setMinor] = useState(stopped);
  const [notice, setNotice] = useState<string | null>(stopped ? ADULTS_ONLY : null);
  const [error, setError] = useState<{ text: string; signIn: boolean } | null>(null);
  /** What a screen reader hears: that she is writing, then her reply (never the person's words). */
  const [said, setSaid] = useState("");
  /** Once a crisis came up, the support lines stay a tap away. */
  const [crisisSeen, setCrisisSeen] = useState(false);
  const [lines, setLines] = useState<Pick<SupportCountry, "code"> | null>(null);
  const [linesOpen, setLinesOpen] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const nextId = useRef(1);
  /** The person's message was just added: the log goes to its end once it is drawn. */
  const toEnd = useRef(false);
  /** The reply on its way, stopped if the page goes. */
  const stopper = useRef<AbortController | null>(null);
  /** This browser's chat as /mira keeps it, without an account (null until there is one). */
  const kept = useRef<KeptChat | null>(null);
  const loaded = useRef(false);
  /** Where focus goes once the step goes with its second tick: the box, or the conversation. */
  const refocus = useRef<"box" | "log" | null>(null);
  const stepShown = consentAsked && !consented && !minor;

  useEffect(() => () => stopper.current?.abort(), []);

  // Without an account, the chat this browser keeps for Mira (on /mira or here) carries on in the
  // card, read after mount as the server can't read the browser; never for an under-18 stop.
  useEffect(() => {
    if (loaded.current || signedIn || stopped) return;
    loaded.current = true;
    const saved = local.chat();
    if (!saved) return;
    kept.current = saved;
    const shown: Message[] = saved.turns.map((t, i) => ({
      id: i + 1,
      who: t.role === "user" ? "you" : "mira",
      text: t.content,
      ...(t.sources?.length ? { sources: t.sources } : {}),
      ...(t.ask ? { ask: t.ask } : {}),
      ...(t.role === "assistant" && (t.crisis || t.content === crisis.reply)
        ? { crisis: true as const }
        : {}),
      ...(t.role === "assistant" && screen.invitationTexts.includes(t.content)
        ? { invite: true as const }
        : {}),
    }));
    nextId.current = shown.length + 1;
    /* eslint-disable react-hooks/set-state-in-effect */
    if (saved.gate) setGate(true);
    if (saved.anonChat) setAnonChat(saved.anonChat);
    if (shown.length) {
      toEnd.current = true;
      setMessages((all) => [...all.slice(0, 1), ...shown]);
    }
    if (shown.some((m) => m.crisis)) {
      setCrisisSeen(true);
      setLines(crisis.country ? { code: crisis.country } : null);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [signedIn, stopped, crisis.reply, crisis.country, screen.invitationTexts]);

  // The step goes with its second tick, and the focus in it with it: from the keyboard focus moves
  // on to the box, else to the conversation, so no phone keyboard opens (as /mira does).
  useEffect(() => {
    const where = refocus.current;
    if (!where || stepShown) return;
    refocus.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    (where === "box" ? box.current : log.current)?.focus({ preventScroll: true });
  }, [stepShown]);

  useEffect(() => {
    if (!toEnd.current) return;
    toEnd.current = false;
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!askTick) return;
    const step = document.getElementById("mira-consent");
    step
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:checked)')
      ?.focus({ preventScroll: true });
    if (typeof step?.scrollIntoView === "function") {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      step.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    }
  }, [askTick]);

  const count = (how: How) => {
    if (how.kind === "typed") trackGuide("mira_message");
    else trackGuide("mira_chip", how.detail);
  };

  /** Before the step: her crisis answer and the lines, here, with nothing sent. */
  const answerHere = (message: string, how: How) => {
    const id = nextId.current;
    nextId.current += 2;
    toEnd.current = true;
    setMessages((all) => [
      ...all,
      { id, who: "you", text: message, shownOnly: true },
      { id: id + 1, who: "mira", text: crisis.reply, shownOnly: true, crisis: true },
    ]);
    if (how.kind === "typed") setDraft("");
    setSaid(`Mira: ${crisis.reply}`);
    setCrisisSeen(true);
    setLines(crisis.country ? { code: crisis.country } : null);
    setLinesOpen(true);
    count(how);
  };

  /**
   * An account agreed at sign-up; this browser may have agreed before, on /mira or here, in
   * today's wording (read as a message goes, as the server can't know it).
   */
  const hasAgreed = () =>
    consented || (!signedIn && !minor && local.consent()?.version === CONSENT_VERSION);

  async function send(text: string, how: How, opts: { agreed?: boolean } = {}) {
    const message = text.trim();
    if (!message || sending) return;
    const agreed = hasAgreed() || Boolean(opts.agreed);
    if (agreed && !consented) setConsented(true);
    if (!agreed && !minor) {
      if (isCrisisMessage(message)) return answerHere(message, how);
      setPending({ text: message, how });
      setConsentAsked(true);
      setAskTick((n) => n + 1);
      return;
    }
    const before = messages;
    const last = before.at(-1);
    // A message right after her intake question answers it, tapped or typed; a skip doesn't.
    const answering =
      how.kind === "chip" && how.skip ? null : last?.who === "mira" ? last.ask : null;
    const history = before
      .filter((m) => !m.shownOnly && !m.writing)
      .map((m) => ({ role: m.who === "you" ? "user" : "assistant", content: m.text }))
      .slice(-HISTORY_TURNS);
    const id = nextId.current;
    nextId.current += 3; // the person's message, her reply, and the invitation that may follow it
    const replyId = id + 1;
    toEnd.current = true;
    setMessages([
      ...before,
      { id, who: "you", text: message },
      { id: replyId, who: "mira", text: "", writing: true },
    ]);
    if (how.kind === "typed") setDraft("");
    setSending(true);
    setError(null);
    setNotice(null);
    setSaid("Mira is writing…");
    count(how);
    const reply = (patch: (m: Message) => Message) =>
      setMessages((all) => all.map((m) => (m.id === replyId ? patch(m) : m)));
    const controller = new AbortController();
    stopper.current = controller;
    let res: ApiResult<ChatAnswer>;
    try {
      res = await streamChat<ChatAnswer>(
        "/api/mira/chat",
        {
          message,
          consent: true,
          ...(chatId ? { chatId } : {}),
          history,
          ...(signedIn ? { signedIn: true } : {}),
          // Signed out, once this wording was agreed to: the route keeps the chat only under it.
          ...(!signedIn && agreed ? { consentVersion: CONSENT_VERSION } : {}),
          ...(!signedIn && anonChat ? { anonChat } : {}),
          ...(answering ? { answering } : {}),
        },
        (shown) => reply((m) => ({ ...m, text: shown })),
        controller.signal,
        (items) => reply((m) => ({ ...m, followUps: items }))
      );
    } catch {
      return; // the page went: nothing is left to show it on
    }
    stopper.current = null;
    setSending(false);
    const data = res.data;
    if (data.gate) {
      // Not sent: the words go back in the box, with the sign-up card (a crisis message never
      // gets here: the route answers it whatever the limits).
      setMessages(before);
      setDraft(message);
      setSaid("");
      setNotice(NOT_SENT);
      setGate(true);
      return;
    }
    if (res.minor) {
      setMessages(before);
      setSaid("");
      stop();
      setNotice(ADULTS_ONLY);
      return;
    }
    if (!res.ok || !data.reply) {
      setMessages(before);
      setDraft(message);
      setSaid(""); // the alert says what went wrong
      setError({ text: data.error ?? FAILED, signIn: Boolean(res.signedOut) });
      return;
    }
    const words = data.reply;
    setMessages((all) => {
      const done = all.map((m) =>
        m.id === replyId
          ? {
              ...m,
              text: words,
              writing: undefined,
              ...(data.sources?.length ? { sources: data.sources } : {}),
              ...(data.ask ? { ask: data.ask } : {}),
              ...(data.crisis ? { crisis: true as const } : {}),
            }
          : m
      );
      return data.invitation
        ? [...done, { id: replyId + 1, who: "mira" as const, text: data.invitation, invite: true }]
        : done;
    });
    setSaid(`Mira: ${[words, data.invitation].filter(Boolean).join(" ")}`);
    if (data.anonChat) setAnonChat(data.anonChat);
    if (data.chatId) setChatId(data.chatId);
    // Without an account, this browser's chat grows as on /mira: the message, her answer (its
    // sources, question and support-lines mark) and her invitation. An under-18 stop forgets it.
    if (!signedIn && !data.minor) {
      const was = kept.current;
      const keptId = data.anonChat ?? anonChat ?? was?.anonChat;
      const turns: LocalTurn[] = [
        ...(was?.turns ?? []),
        { role: "user", content: message },
        {
          role: "assistant",
          content: words,
          ...(data.sources?.length ? { sources: data.sources } : {}),
          ...(data.ask ? { ask: data.ask } : {}),
          ...(data.crisis ? { crisis: true } : {}),
        },
        ...(data.invitation ? [{ role: "assistant" as const, content: data.invitation }] : []),
      ];
      kept.current = {
        ...was,
        turns,
        freeLeft: data.freeLeft ?? was?.freeLeft ?? null,
        ...(keptId ? { anonChat: keptId } : {}),
      };
      local.saveChat(kept.current);
    }
    if (data.crisis) {
      setCrisisSeen(true);
      setLines(data.crisisLines ?? (crisis.country ? { code: crisis.country } : null));
      setLinesOpen(true);
    }
    // Under 18: her reply stays; this browser forgets its chat and its tick.
    if (data.minor) stop();
  }

  function stop() {
    local.forget();
    kept.current = null;
    setAnonChat(null);
    setMinor(true);
    setConsented(false);
    setTicks({ adult: false, terms: false });
  }

  /** One tick of the step; the second one ticked is the agreement, and what waited goes. */
  function setConsentTick(which: "adult" | "terms", value: boolean) {
    const next = { ...ticks, [which]: value };
    setTicks(next);
    if (!next.adult || !next.terms) return;
    const waiting = pending;
    const ticked = document.activeElement;
    refocus.current = ticked instanceof Element && fromKeyboard(ticked) ? "box" : "log";
    local.saveConsent({ version: CONSENT_VERSION });
    setConsented(true);
    void miraApi("/api/mira/event", { body: { type: "consent", version: CONSENT_VERSION } });
    setPending(null);
    setConsentAsked(false);
    if (waiting) void send(waiting.text, waiting.how, { agreed: true });
  }

  /** A chip, or an answer to her question, goes as the person's words. */
  const choose = (text: string, how: How) => {
    const pressed = document.activeElement;
    const keys = pressed instanceof Element && fromKeyboard(pressed);
    // Read before the send, which may take the agreement in this browser as given.
    const goes = hasAgreed() || minor;
    void send(text, how);
    // From the keyboard, the box is next (the chip goes with the reply on its way); a message
    // waiting for the step leaves the focus to it.
    if (keys && goes) box.current?.focus({ preventScroll: true });
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !draft.trim()) return;
    e.preventDefault();
    void send(draft, { kind: "typed" });
  };

  // What the chip row offers: the board's six before anything is sent, then her own next words
  // (her question's answers, her invitation's buttons, or her suggestions); nothing while she
  // writes, while the consent step waits (it needs the room: a phone's card is 700px), at the
  // sign-up card or after an under-18 stop. The lines stay once a crisis came up.
  const last = messages.at(-1);
  const started = messages.some((m) => m.who === "you");
  let offer: ReactNode = null;
  if (!sending && !gate && !minor && !stepShown && last?.who === "mira") {
    if (!started) {
      offer = startChips.map((text, i) => (
        <button
          key={text}
          className={CHIP}
          type="button"
          onClick={() => choose(text, { kind: "chip", detail: String(i + 1) })}
        >
          {text}
        </button>
      ));
    } else if (last.ask) {
      offer = (
        <IntakeAnswers
          questionId={last.ask}
          onAnswer={(answer) => choose(answer, { kind: "chip", detail: "intake" })}
          onSkip={() => choose(SKIP_ANSWER, { kind: "chip", detail: "intake", skip: true })}
        />
      );
    } else if (last.invite) {
      offer = screen.intakeReplyButtons.map((label) => (
        <button
          key={label}
          className={CHIP}
          type="button"
          onClick={() => choose(label, { kind: "chip", detail: "intake" })}
        >
          {label}
        </button>
      ));
    } else if (last.followUps?.length) {
      offer = last.followUps.map((text) => (
        <button
          key={text}
          className={CHIP}
          type="button"
          onClick={() => choose(text, { kind: "chip", detail: "followup" })}
        >
          {text}
        </button>
      ));
    }
  }
  // The sign-up card, never right under her answer that brought the support lines, nor after an
  // under-18 stop; a later message held back for the account (NOT_SENT) brings it back (as /mira).
  const showGate = gate && !minor && (!last?.crisis || notice === NOT_SENT);

  return (
    <>
      <div className="m-chatbox flex-[999_1_560px] box-content min-w-0 border border-ap-line rounded-[27px] overflow-hidden shadow-[0_22px_54px_-20px_rgba(103,60,120,0.3)] max-[640px]:flex max-[640px]:flex-col max-[640px]:h-[700px] max-[640px]:flex-none max-[640px]:rounded-[24px]">
        <div className="flex items-center gap-[12px] py-[16px] px-[22px] [border-bottom:1px_solid_#e9e6ee] bg-ap-lilac">
          <span
            className="w-[40px] h-[40px] rounded-full bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_71.4%)] inline-flex items-center justify-center text-white font-serif font-bold"
            aria-hidden="true"
          >
            M
          </span>
          <div className="flex flex-col">
            <span className="font-bold text-ap-ink">{copy.name}</span>
            <span className="text-[12px] text-[#2d7858]">{copy.role}</span>
          </div>
        </div>

        {/* Her replies are long, so the log scrolls inside the card at every width (the board's
        own card kept its last eight canned lines); on phones the card is a 700px box. Focus lands
        here when the consent step goes, as on /mira's conversation. */}
        <div
          ref={log}
          role="region"
          aria-label="Conversation"
          tabIndex={-1}
          className="m-chatlog p-[22px] flex flex-col gap-[12px] min-h-[360px] max-h-[520px] overflow-y-auto box-content bg-white outline-none max-[640px]:flex-[1_1_auto] max-[640px]:max-h-none max-[640px]:min-h-0 max-[640px]:py-[18px] max-[640px]:px-[16px]"
        >
          {messages.map((m) =>
            m.who === "mira" ? (
              <MiraWords key={m.id} message={m} />
            ) : (
              <div
                key={m.id}
                data-who="you"
                className="self-end max-w-[82%] box-content bg-ap-purple rounded-[18px_18px_6px_18px] py-[12px] px-[16px] text-[15px] leading-[1.55] text-white [overflow-wrap:anywhere] max-[640px]:text-[16px]"
              >
                {m.text}
              </div>
            )
          )}
          {stepShown ? (
            <ConsentStep
              ticks={ticks}
              onTick={setConsentTick}
              asked={pending ? "message" : null}
              heading="h3"
            />
          ) : null}
        </div>
        <p aria-live="polite" className="sr-only">
          {said}
        </p>

        {offer || crisisSeen ? (
          <div className="m-chips pt-0 px-[22px] pb-[14px] flex flex-wrap gap-[8px] max-[640px]:px-[16px]">
            {offer}
            {crisisSeen ? (
              <button className={CHIP} type="button" onClick={() => setLinesOpen(true)}>
                {crisis.support}
              </button>
            ) : null}
          </div>
        ) : null}

        {showGate ? (
          <div className="mx-[22px] mb-[14px] flex flex-col gap-[12px] rounded-[20px] border border-ap-mist bg-white p-[16px] max-[640px]:mx-[16px]">
            <div>
              <p className="m-0 font-serif text-[18px] font-semibold text-ap-ink">
                You&apos;ve used your {ANON_FREE_CHATS} free conversations
              </p>
              <p className="m-0 mt-[4px] text-[14px] leading-normal text-ap-body">
                Create a free account to keep talking with Mira. Your chats are saved, and she
                remembers what matters to you.
              </p>
            </div>
            {/* This browser's chat goes into the new account at sign-up, as from /mira. */}
            <div className="flex flex-wrap items-center gap-x-[16px] gap-y-[8px]">
              <Link href="/mira/start" className={`${SIGN_UP_BUTTON} px-6`}>
                Sign up free
              </Link>
              <Link href="/mira/start" className={`text-[13px] text-ap-muted ${FOCUS_RING}`}>
                Have an account?{" "}
                <span className="font-semibold text-ap-ink underline">Sign in</span>
              </Link>
            </div>
          </div>
        ) : null}

        {notice ? (
          <p
            role="status"
            className="m-0 px-[22px] pb-[12px] text-[14px] text-ap-body max-[640px]:px-[16px]"
          >
            {notice}
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="m-0 px-[22px] pb-[12px] text-[14px] text-ap-ink max-[640px]:px-[16px]"
          >
            {error.text}
            {error.signIn ? (
              <>
                {" "}
                <Link href="/mira/start" className="font-semibold text-ap-link underline">
                  Sign in
                </Link>
              </>
            ) : null}
          </p>
        ) : null}

        <div className="flex gap-[10px] pt-[14px] px-[22px] pb-[22px] [border-top:1px_solid_#e9e6ee]">
          <label
            className="absolute w-[1px] h-[1px] overflow-hidden [clip:rect(0_0_0_0)]"
            htmlFor={inputId}
          >
            {copy.inputLabel}
          </label>
          <input
            ref={box}
            className="flex-1 w-0 min-w-0 min-h-[48px] box-content py-0 px-[18px] rounded-full border border-[#1610212e] [font-family:inherit] text-[16px] text-ap-ink bg-white placeholder:text-[#757575]"
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            placeholder={copy.placeholder}
            maxLength={MAX_MESSAGE_CHARS}
            autoComplete="off"
          />
          <button
            className={`min-h-[48px] py-0 px-[22px] rounded-full border-0 ${GRAD} text-white font-bold text-[15px] disabled:opacity-60`}
            type="button"
            disabled={sending}
            onClick={() => void send(draft, { kind: "typed" })}
          >
            {copy.send}
          </button>
        </div>
      </div>
      {linesOpen ? <SupportPanel highlight={lines} onClose={() => setLinesOpen(false)} /> : null}
    </>
  );
}

/** Her words in the board's bubble: the dots until she starts, then her text, then her sources. */
function MiraWords({ message: m }: { message: Message }) {
  return (
    <>
      <div
        data-who="mira"
        className="self-start max-w-[82%] box-content bg-ap-ground rounded-[18px_18px_18px_6px] py-[14px] px-[16px] text-[15px] leading-[1.6] text-ap-ink whitespace-pre-line [overflow-wrap:anywhere] max-[640px]:text-[16px]"
      >
        {m.writing && !m.text ? (
          <span className="inline-flex gap-[4px] py-[6px]" aria-hidden="true">
            {[0, 150, 300].map((delay) => (
              <span
                key={delay}
                className="w-[6px] h-[6px] rounded-full bg-ap-muted motion-safe:animate-pulse"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </span>
        ) : (
          withPracticeLinks(m.text)
        )}
      </div>
      {m.sources?.length ? (
        <p className="self-start m-0 -mt-[6px] max-w-[82%] text-[12px] leading-[1.5] text-ap-muted [overflow-wrap:anywhere]">
          Sources:{" "}
          {m.sources.map((s, j) => (
            <span key={s.id}>
              {j > 0 ? ", " : ""}
              {s.link ? (
                <a href={s.link} target="_blank" rel="noopener noreferrer" className="underline">
                  {s.label}
                </a>
              ) : (
                s.label
              )}
            </span>
          ))}
        </p>
      ) : null}
    </>
  );
}
