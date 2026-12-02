"use client";

import { useEffect, useRef, useState } from "react";
import { VOICE_NOTICE_VERSION } from "../../server/config";
import { local, miraApi } from "../api";
import { recognitionLang, recognizerClass, type Recognizer, type RecognizerClass } from "./speech";

/**
 * The message box's microphone (Hana's final board, 1 Dec 2026): what the person says is written
 * into the box as they say it, to read, change and send like typing; nothing is sent on its own.
 * The browser's own speech recognition, as Talk's (speech.ts): on the device where the browser
 * can, else its maker's service, and then Talk's notice comes first (SpeechNotice, the same
 * agreement and VOICE_NOTICE_VERSION). Counted on AP › Mira › Reply tools (dictation_started).
 */
export type Dictation = ReturnType<typeof useDictation>;

const TROUBLE: Record<string, string> = {
  "not-allowed":
    "The microphone is blocked for this site. Allow it in your browser's settings, or type instead.",
  "service-not-allowed":
    "Your browser's speech service is off here (on an iPhone, turn on Dictation in Settings). You can type instead.",
  "audio-capture": "No microphone found. Connect one, or type instead.",
  network: "Speech recognition lost its connection. Check your internet, or type instead.",
};
const STOPPED = "Dictation stopped. Try again, or type instead.";

export function useDictation(options: {
  /** The language Mira replies in (Settings), so speech becomes text in it, as for Talk. */
  replyLanguage: string | null;
  /** What the box holds as the microphone starts: the words are added after it. */
  base: () => string;
  onText: (text: string) => void;
  /** The microphone stopped on a problem: one line for the person. */
  onTrouble: (message: string) => void;
}) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<"off" | "notice" | "listening">("off");
  const rec = useRef<Recognizer | null>(null);
  /** Each start and stop: a start still waiting on the browser's answer never opens the microphone. */
  const gen = useRef(0);

  useEffect(() => {
    // After mount: the server can't know the browser. Not offered where it can't listen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(recognizerClass() !== null);
    const token = gen; // the same ref: a start still waiting never opens the microphone after this
    return () => {
      token.current++;
      rec.current?.abort();
    };
  }, []);

  const lang = () => recognitionLang(latest.current.replyLanguage, navigator.language);

  function listen(Recognizer: RecognizerClass, onDevice: boolean) {
    const base = latest.current.base().trimEnd();
    const r = new Recognizer();
    r.lang = lang();
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    if (onDevice) r.processLocally = true;
    r.onresult = (e) => {
      if (rec.current !== r) return;
      const said = Array.from(e.results, (x) => x[0]?.transcript ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      latest.current.onText(base && said ? `${base} ${said}` : base || said);
    };
    r.onerror = (e) => {
      if (rec.current !== r || e.error === "no-speech" || e.error === "aborted") return;
      latest.current.onTrouble(TROUBLE[e.error] ?? STOPPED);
    };
    r.onend = () => {
      if (rec.current !== r) return;
      rec.current = null;
      setPhase("off");
    };
    rec.current = r;
    setPhase("listening");
    void miraApi("/api/mira/event", { body: { type: "track", name: "dictation_started" } });
    try {
      r.start();
    } catch {
      rec.current = null;
      setPhase("off");
      latest.current.onTrouble(STOPPED);
    }
  }

  /** The microphone's tap: listening, or the notice first wherever speech leaves the device. */
  function start() {
    const Recognizer = recognizerClass();
    if (!Recognizer || phase !== "off") return;
    const mine = ++gen.current;
    const go = (onDevice: boolean) => {
      if (gen.current !== mine) return; // stopped (sent, Talk, a double tap) before the browser answered
      if (onDevice || local.voiceNoticeSeen()) listen(Recognizer, onDevice);
      else setPhase("notice");
    };
    // Safari can't say whether the device hears the language: its service, within the tap.
    if (typeof Recognizer.available !== "function") return go(false);
    Recognizer.available({ langs: [lang()], processLocally: true }).then(
      (status) => go(status === "available"),
      () => go(false)
    );
  }

  /** The notice's tick and button: kept in this browser and recorded as Talk's is, then listening. */
  function agree() {
    const Recognizer = recognizerClass();
    if (phase !== "notice" || !Recognizer) return;
    local.saveVoiceNoticeSeen();
    void miraApi("/api/mira/event", {
      body: { type: "voice_notice", version: VOICE_NOTICE_VERSION },
    });
    listen(Recognizer, false);
  }

  /**
   * Off. `keep`: the browser hands over its last words first (the microphone tapped again), and
   * if it never says it has stopped, off anyway after a moment; without it nothing more is
   * written (the message sent, typing, Talk, another chat).
   */
  function stop(keep = false) {
    gen.current++;
    const r = rec.current;
    if (!r) return setPhase("off");
    const done = () => {
      if (rec.current !== r) return;
      rec.current = null;
      r.onresult = r.onerror = r.onend = null;
      setPhase("off");
    };
    try {
      r[keep ? "stop" : "abort"]();
    } catch {
      // Already stopped.
    }
    if (keep) window.setTimeout(done, 1500);
    else done();
  }

  return { supported, phase, start, agree, stop };
}
