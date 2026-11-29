"use client";

import { Children, useEffect, useState, type ReactNode } from "react";

/**
 * Mira's words as they arrive (29 Nov 2026): a new reply resolves word by word, each word rising out
 * of a soft blur, the way a streamed answer reads in ChatGPT but calmer, and paced so a short reply
 * takes about half a second and a long one never much more than two. What follows it (her answer
 * buttons, a goal, the thumbs) comes once she has finished, so nothing waits invisible yet
 * focusable. Only a reply written in this page view; a reopened chat is there at once.
 *
 * Nothing moves for anyone who asks for less motion, nor where the browser can't say, nor in the unit
 * tests' simulated browser (jsdom, whose tests read a reply's text whole): the words are then plain
 * text. Screen readers get the whole reply at once either way, from the chat's
 * one live line.
 */

/** Each word's own fade, and the window the last word starts in, whatever the length. */
const WORD_MS = 380;
const SPREAD_MS = 1900;
/** Per word: never faster than this, never slower. */
const MIN_STEP_MS = 9;
const MAX_STEP_MS = 24;

/** True where words may move: the browser can say, and the person hasn't asked for less motion. */
export function moves(): boolean {
  return (
    typeof window !== "undefined" &&
    !/jsdom/i.test(window.navigator.userAgent) &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** A reply's words, and a link (the guide's address) as one. */
export function wordsIn(nodes: ReactNode): number {
  let n = 0;
  for (const part of Children.toArray(nodes)) {
    n += typeof part === "string" ? part.split(/\s+/).filter(Boolean).length : 1;
  }
  return n;
}

/** The pause between one word and the next, for a reply of `words` words. */
export function stepMs(words: number): number {
  return Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, SPREAD_MS / Math.max(words, 1)));
}

/** How long a reply of `words` words takes to arrive (ms). */
export function revealMs(words: number): number {
  return words > 0 ? Math.round((words - 1) * stepMs(words) + WORD_MS) : 0;
}

/**
 * The reply's words (strings, and elements such as a guide link), each in its own span with its
 * own delay, after `delayMs` (a reply's second part waits for the first). Whitespace stays text,
 * so lines break as they always did.
 */
export function RevealText({
  children,
  delayMs = 0,
  paced = true,
}: {
  children: ReactNode;
  delayMs?: number;
  /** False for words that arrive as she writes them (a streamed reply): each resolves as it comes. */
  paced?: boolean;
}) {
  const step = paced ? stepMs(wordsIn(children)) : 0;
  let i = 0;
  const at = () => ({ animationDelay: `${delayMs + Math.round(i++ * step)}ms` });
  const out: ReactNode[] = [];
  Children.toArray(children).forEach((part, k) => {
    if (typeof part !== "string") {
      out.push(
        <span key={`e${k}`} style={at()} className="motion-safe:animate-mira-word">
          {part}
        </span>
      );
      return;
    }
    part.split(/(\s+)/).forEach((token, j) => {
      if (!token) return;
      out.push(
        /^\s+$/.test(token) ? (
          token
        ) : (
          <span key={`w${k}-${j}`} style={at()} className="motion-safe:animate-mira-word">
            {token}
          </span>
        )
      );
    });
  });
  return <>{out}</>;
}

/**
 * What follows a reply (answer buttons, a goal, the thumbs), shown once its words have arrived,
 * then settling in. Not in the page before that, so the keyboard never lands on something unseen.
 */
export function AfterReveal({ afterMs, children }: { afterMs: number; children: ReactNode }) {
  const [shown, setShown] = useState(afterMs <= 0);
  // Another wait in this place (a chat opened in place reuses it) starts over.
  const [was, setWas] = useState(afterMs);
  if (afterMs !== was) {
    setWas(afterMs);
    setShown(afterMs <= 0);
  }
  useEffect(() => {
    if (afterMs <= 0) return;
    const timer = window.setTimeout(() => setShown(true), afterMs);
    return () => window.clearTimeout(timer);
  }, [afterMs]);
  if (!shown) return null;
  return afterMs > 0 ? (
    <div className="motion-safe:animate-mira-reply">{children}</div>
  ) : (
    <>{children}</>
  );
}
