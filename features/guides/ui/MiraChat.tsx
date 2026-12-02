"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { MIRA_PREVIEW } from "@features/guides/content/body-confidence";
import type { ChatNode } from "@features/guides/content/body-confidence-lists";
import { isCrisisMessage } from "@features/mira/content/crisis-words";
import { SupportPanel } from "@features/mira/ui/SupportPanel";
import { GRAD } from "./styles";
import { trackGuide } from "./track";

type Copy = Pick<typeof MIRA_PREVIEW, "name" | "role" | "inputLabel" | "placeholder" | "send">;
type Message = { id: number; who: "bot" | "user"; text: string };
/**
 * Mira's own answer to a message about harming oneself, her button to the support lines, and the
 * visitor's country (two letters, or null), whose lines come first.
 */
export type Crisis = { reply: string; support: string; country: string | null };

/**
 * Which scripted answer a typed message gets, word for word the board's route(): a mention of
 * hurt or feeling unsafe first, then the topics; anything else gets the fallback.
 */
export function routeMessage(text: string): string {
  const t = text.toLowerCase();
  if (/(hurt|pain|unsafe|trauma|abuse|hate myself|scared|cry)/.test(t)) return "safety";
  if (/(watch|outside|spectat|camera|look like)/.test(t)) return "watch";
  if (/(light|dark|cover)/.test(t)) return "lights";
  if (/(compliment|beautiful|believe|says i)/.test(t)) return "compl";
  if (/(science|study|research|evidence)/.test(t)) return "science";
  if (/(dare|challenge)/.test(t)) return "dare";
  if (/(say|tell|partner|ask)/.test(t)) return "line";
  if (/(exercise|quick|minute|calm)/.test(t)) return "quick";
  if (/(mood|setting|relax)/.test(t)) return "cond";
  return "fallback";
}

/** The board keeps the last eight messages. */
const KEEP = 8;

/** The board's suggestion chip, and the button to the support lines once the script stops. */
const CHIP =
  "min-h-[40px] py-[8px] px-[14px] rounded-full border border-ap-lavender bg-white text-ap-link text-[14px] font-semibold max-[640px]:flex-none max-[640px]:text-left";

/**
 * The Mira block's chat, as the board scripts it: Mira answers from a fixed set of replies, picked
 * by the chip tapped or by the words typed (routeMessage). Nothing typed leaves the page: a chip
 * is counted by its reply's id (mira_chip), a typed message bare (mira_message), as which reply
 * it got would say what the words were about.
 *
 * Mira's first safety rule holds here too (features/mira/server/safety.ts): a message that plainly
 * says the person may harm themselves gets her fixed answer and the support lines before any
 * scripted reply, and the script stops: no more suggestions, and every later message gets her
 * answer again, with the lines a tap away.
 */
export function MiraChat({
  copy,
  start,
  startChips,
  chat,
  crisis,
}: {
  copy: Copy;
  start: string;
  startChips: string[];
  chat: Record<string, ChatNode>;
  crisis: Crisis;
}) {
  const [messages, setMessages] = useState<Message[]>([{ id: 0, who: "bot", text: start }]);
  const [chips, setChips] = useState(startChips);
  const [draft, setDraft] = useState("");
  /** A message about harming oneself stopped the script. */
  const [stopped, setStopped] = useState(false);
  const [linesOpen, setLinesOpen] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const chipBox = useRef<HTMLDivElement>(null);
  /** A focused suggestion's answer replaces it, so focus moves on to the next suggestions. */
  const refocus = useRef(false);

  // A new answer scrolls the log to its end (on phones the log is a 700px box that scrolls).
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    chipBox.current?.querySelector("button")?.focus();
  }, [messages]);

  const exchange = (userText: string, botText: string) =>
    setMessages((m) => {
      const id = (m.at(-1)?.id ?? 0) + 1;
      return [
        ...m,
        { id, who: "user" as const, text: userText },
        { id: id + 1, who: "bot" as const, text: botText },
      ].slice(-KEEP);
    });

  const reply = (key: string, userText: string) => {
    const node = chat[key];
    if (!node) return;
    exchange(userText, node.b);
    setChips(node.next);
    setDraft("");
  };

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    const danger = isCrisisMessage(text);
    if (danger || stopped) {
      exchange(text, crisis.reply);
      setChips([]);
      setDraft("");
      setStopped(true);
      if (danger) setLinesOpen(true);
    } else {
      reply(routeMessage(text), text);
    }
    trackGuide("mira_message");
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !draft.trim()) return;
    e.preventDefault();
    send();
  };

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
            <span className="text-[12px] text-ap-good">{copy.role}</span>
          </div>
        </div>

        <div
          ref={log}
          className="m-chatlog p-[22px] flex flex-col gap-[12px] min-h-[360px] box-content bg-white max-[640px]:flex-[1_1_auto] max-[640px]:overflow-y-auto max-[640px]:min-h-0 max-[640px]:py-[18px] max-[640px]:px-[16px]"
          aria-live="polite"
        >
          {messages.map((m) =>
            m.who === "bot" ? (
              <div
                key={m.id}
                className="self-start max-w-[82%] box-content bg-ap-ground rounded-[18px_18px_18px_6px] py-[14px] px-[16px] text-[15px] leading-[1.6] text-ap-ink whitespace-pre-line max-[640px]:text-[16px]"
              >
                {m.text}
              </div>
            ) : (
              <div
                key={m.id}
                className="self-end max-w-[82%] box-content bg-ap-purple rounded-[18px_18px_6px_18px] py-[12px] px-[16px] text-[15px] leading-[1.55] text-white max-[640px]:text-[16px]"
              >
                {m.text}
              </div>
            )
          )}
        </div>

        <div
          ref={chipBox}
          className="m-chips pt-0 px-[22px] pb-[14px] flex flex-wrap gap-[8px] max-[640px]:px-[16px]"
        >
          {chips.map((key) => (
            <button
              key={key}
              className={CHIP}
              type="button"
              onClick={(e) => {
                refocus.current = e.currentTarget === document.activeElement;
                reply(key, chat[key]?.u ?? "");
                trackGuide("mira_chip", key);
              }}
            >
              {chat[key]?.u}
            </button>
          ))}
          {stopped && (
            <button className={CHIP} type="button" onClick={() => setLinesOpen(true)}>
              {crisis.support}
            </button>
          )}
        </div>

        <div className="flex gap-[10px] pt-[14px] px-[22px] pb-[22px] [border-top:1px_solid_#e9e6ee]">
          <label
            className="absolute w-[1px] h-[1px] overflow-hidden [clip:rect(0_0_0_0)]"
            htmlFor={inputId}
          >
            {copy.inputLabel}
          </label>
          <input
            className="flex-1 min-w-0 min-h-[48px] box-content py-0 px-[18px] rounded-full border border-[#1610212e] [font-family:inherit] text-[16px] text-ap-ink bg-white placeholder:text-[#757575]"
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            placeholder={copy.placeholder}
            autoComplete="off"
          />
          <button
            className={`min-h-[48px] py-0 px-[22px] rounded-full border-0 ${GRAD} text-white font-bold text-[15px]`}
            type="button"
            onClick={send}
          >
            {copy.send}
          </button>
        </div>
      </div>
      {linesOpen && (
        <SupportPanel
          highlight={crisis.country ? { code: crisis.country } : null}
          onClose={() => setLinesOpen(false)}
        />
      )}
    </>
  );
}
