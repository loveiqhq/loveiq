"use client";

import { useEffect, useState } from "react";
import { analyticsAllowed } from "@shared/consent/browser";
import { getCsrfToken } from "@shared/http/csrf-client";
import { captureUtmFromUrl, getStoredUtm } from "@shared/url/utm";
import { SOURCE_COOKIE, SOURCE_HEADER, VOICE_NOTICE_VERSION } from "../server/config";
import { serverEvents } from "../sse";
import { ADULTS_ONLY } from "./kit";

export type ApiResult<T> = {
  ok: boolean;
  status: number;
  data: T & { error?: string };
  /**
   * Refused for good: the under-18 stop (a 403 with `minor: true`, rail 15). Show the kit's
   * `<AdultsOnly />` ("Mira is only for adults."), never "didn't load" or Try again.
   */
  minor?: true;
  /** The sign-in ran out (any 401): say so with a way back in (signInHref), never Try again. */
  signedOut?: true;
};

/** The one refusal after the under-18 stop, whatever words the route used (ui/kit's). */
export { ADULTS_ONLY };
/** The one answer to a lost sign-in (another device's "Sign out everywhere", or expiry). */
export const SIGNED_OUT = "You were signed out. Please sign in again.";
/** After "Send a new code" (sign-in or a new address): the code before no longer works. */
export const NEW_CODE = "A new code is on its way. Only the newest code works.";
/** Told on the window whenever a Mira route answers 401, so a page can say so once. */
export const SIGNED_OUT_EVENT = "mira:signed-out";

/**
 * Where this browser's visit came from, from the site's campaign tracker (shared/url/utm.ts):
 * the link's utm_source, utm_medium and utm_campaign or, untagged, the referring site; `{}` for
 * neither. URI-encoded JSON, so any character fits a header or a cookie. Mira's KPI events
 * record it (server/attribution.ts).
 */
export function miraSource(): string {
  // This page's own tags, should Mira call before the site-wide capture (UtmCapture) ran.
  if (analyticsAllowed()) captureUtmFromUrl();
  let tracker: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(getStoredUtm() ?? "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) tracker = v as Record<string, unknown>;
  } catch {
    // Not JSON: nothing known.
  }
  const s = (k: string) => (typeof tracker[k] === "string" ? (tracker[k] as string) : undefined);
  const tags = { source: s("utm_source"), medium: s("utm_medium"), campaign: s("utm_campaign") };
  const sent =
    tags.source || tags.medium || tags.campaign ? tags : { referrer_host: s("referrer_host") };
  return encodeURIComponent(JSON.stringify(sent));
}

/**
 * Google sign-in is a full-page hand-over that carries no header, so its link leaves the source
 * in a cookie only the Google routes receive, for 10 minutes; the callback's sign-up event reads it.
 */
export function rememberSourceForGoogle(): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${SOURCE_COOKIE}=${miraSource()}; Path=/api/mira/auth/google; Max-Age=600; SameSite=Lax${secure}`;
}

/**
 * JSON call to a Mira API route, with the CSRF header every write needs. `keepalive`: the call
 * outlives the page (a voice session ending as the tab closes). A 401 comes back `signedOut` and a
 * 403 with `minor: true` comes back `minor`, each with its one wording (see ApiResult).
 */
export async function miraApi<T = Record<string, unknown>>(
  url: string,
  init: { method?: string; body?: unknown; keepalive?: boolean } = {}
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": getCsrfToken(),
        [SOURCE_HEADER]: miraSource(),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
      ...(init.keepalive ? { keepalive: true } : {}),
    });
    return settle<T>(res.status, (await res.json().catch(() => ({}))) as Answer<T>);
  } catch {
    return offline<T>();
  }
}

type Answer<T> = T & { error?: string; minor?: unknown };

/** A route's answer as the pages read it: a lost sign-in and the under-18 stop in their one wording. */
function settle<T>(status: number, data: Answer<T>): ApiResult<T> {
  if (status === 401) {
    window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    return { ok: false, status: 401, signedOut: true, data: { ...data, error: SIGNED_OUT } };
  }
  if (status === 403 && data.minor === true) {
    return { ok: false, status: 403, minor: true, data: { ...data, error: ADULTS_ONLY } };
  }
  return { ok: status >= 200 && status < 300, status, data };
}

function offline<T>(): ApiResult<T> {
  return {
    ok: false,
    status: 0,
    data: { error: "No connection. Please check your internet and try again." } as Answer<T>,
  };
}

/**
 * A message to Mira with her reply streamed as she writes it (29 Nov 2026, server/reply-stream.ts):
 * `onText` gets her reply so far each time it grows. Resolves with the route's answer, as miraApi
 * does (one sent whole, such as a crisis reply or the sign-up card, too); Stop (`signal`) rejects
 * with the browser's AbortError.
 */
export async function streamChat<T = Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>,
  onText: (shown: string) => void,
  signal: AbortSignal,
  /** After her answer: what the person might say next (the route's `followups`). */
  onFollowUps?: (items: string[]) => void
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": getCsrfToken(),
        [SOURCE_HEADER]: miraSource(),
      },
      body: JSON.stringify({ ...body, stream: true }),
      credentials: "same-origin",
      signal,
    });
  } catch (err) {
    if (signal.aborted) throw err;
    return offline<T>();
  }
  if (!res.body || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    return settle<T>(res.status, (await res.json().catch(() => ({}))) as Answer<T>);
  }
  const events = serverEvents(res.body);
  // Answered at `done`; the stream is read on after it, for the suggestions that may follow.
  return new Promise<ApiResult<T>>((resolve, reject) => {
    let answered = false;
    let shown = "";
    void (async () => {
      try {
        for await (const { event, data } of events) {
          const d = (data ?? {}) as Record<string, unknown>;
          if (event === "delta" && typeof d.t === "string") onText((shown += d.t));
          else if (event === "replace" && typeof d.t === "string") onText((shown = d.t));
          else if (event === "done" && !answered) {
            answered = true;
            const { status, ...rest } = d;
            resolve(settle<T>(typeof status === "number" ? status : 200, rest as Answer<T>));
          } else if (event === "followups" && Array.isArray(d.items)) {
            onFollowUps?.(d.items.filter((s): s is string => typeof s === "string"));
          }
        }
        if (!answered) resolve(offline<T>()); // the stream ended before its answer
      } catch (err) {
        if (answered) return;
        if (signal.aborted) reject(err);
        else resolve(offline<T>());
      }
    })();
  });
}

/**
 * After a sign-out from this tab (Settings' Sign out, Devices' "Sign out this device" or "Sign out
 * everywhere"), nothing of a pending sign-in or change of email (addresses in them) stays for the
 * next person on the tab, nor a check-in kept through a lost sign-in (round-4 R4-CORE-3).
 */
export function forgetPendingSteps(): void {
  try {
    sessionStorage.removeItem("mira.signin.code.v1");
    sessionStorage.removeItem("mira.email.code.v1");
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("mira.journal.draft.v1:")) sessionStorage.removeItem(key);
    }
  } catch {
    // Blocked storage: nothing was kept there.
  }
}

/**
 * The sign-in page, coming back afterwards to this page, with its query and its Settings section
 * (the sign-in page lets `next` through only where server/session.ts safeNext allows it).
 */
export function signInHref(): string {
  if (typeof window === "undefined") return "/mira/start";
  const { pathname, search, hash } = window.location;
  return `/mira/start?next=${encodeURIComponent(pathname + search + hash)}`;
}

/**
 * True once a Mira route answered 401 on this page: the page can then show SignedOutNotice
 * (ui/account/SignedOut.tsx) in place of what can no longer be read or saved.
 */
export function useSignedOut(): boolean {
  const [out, setOut] = useState(false);
  useEffect(() => {
    const heard = () => setOut(true);
    window.addEventListener(SIGNED_OUT_EVENT, heard);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, heard);
  }, []);
  return out;
}

export type Turn = { role: "user" | "assistant"; content: string };
export type Source = { id: string; label: string; link: string | null };
/**
 * A turn as this browser keeps it: a reply's sources, its rating, the intake question it asked
 * (its answer buttons) and whether a stop rail fired on it (`crisis`) survive a reload.
 */
export type LocalTurn = Turn & {
  sources?: Source[];
  rated?: 1 | -1;
  ask?: string | null;
  crisis?: boolean;
};

/**
 * A page the browser brings back from its back/forward cache still shows the signed-in state it
 * was left with, which a sign-in or sign-out since may have changed: load it fresh instead.
 */
export function useReloadWhenRestored(): void {
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
}

/**
 * The anonymous chat lives in this browser until sign-up carries it into the account; from 24 Nov
 * 2026 Mira also keeps a copy of it, under the tick that names that.
 */
const LOCAL_CHAT = "mira.chat.v1";
const LOCAL_CONSENT = "mira.consent.v1";
const LOCAL_STYLE = "mira.style.v1";
const LOCAL_NPS = "mira.nps.v1";
const LOCAL_BODY_CHECK = "mira.bodycheck.v1";
/** When this browser was shown the "Make Mira yours" tip on the coaching-style button. */
const LOCAL_STYLE_TIP = "mira.tip.style.v1";
/** The version of the notice about the browser's speech service this browser's person agreed to. */
const LOCAL_VOICE_NOTICE = "mira.voice.notice.v1";
/** The weekly session this browser last opened (its key): each one's opening is sent once. */
const LOCAL_SESSION = "mira.session.v1";
/** "Not now" on the body check offer waits this long before it is offered again. */
const BODY_CHECK_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or blocked storage: the chat still works for this visit.
  }
}

/**
 * This browser's anonymous chat; `gate` is set once the free messages are used, `keepOff` once
 * "Not now" put the "Keep this chat" card away for this chat, `anonChat` once Mira kept it on the
 * server (24 Nov 2026; the chat route's `anonChat`, which sign-up moves into the account).
 */
type LocalChat = {
  turns: LocalTurn[];
  freeLeft: number | null;
  gate?: boolean;
  keepOff?: boolean;
  anonChat?: string;
};

/** The first-message consent: its wording's version. */
export type LocalConsent = { version: string };

export const local = {
  /** A chat saved in another shape (an older page, a hand edit) is no chat: never a broken page. */
  chat: () => {
    const c = read<LocalChat>(LOCAL_CHAT);
    if (!c || typeof c !== "object" || !Array.isArray(c.turns)) return null;
    // Only turns the page can show: one broken turn (an old version's, a hand edit) stopped the
    // page on every load, Try again included (2 Dec 2026 audit).
    const turns = c.turns.filter(
      (t) =>
        !!t &&
        typeof t === "object" &&
        (t.role === "user" || t.role === "assistant") &&
        typeof t.content === "string"
    );
    return { ...c, turns };
  },
  saveChat: (v: LocalChat | null) => write(LOCAL_CHAT, v),
  /** A tick from before 21 Nov 2026 was its version alone (a string), so it is asked again. */
  consent: () => {
    const c = read<LocalConsent>(LOCAL_CONSENT);
    return c && typeof c === "object" && typeof c.version === "string" ? c : null;
  },
  saveConsent: (v: LocalConsent) => write(LOCAL_CONSENT, v),
  /** Under 18 (the chat's `minor`): this browser forgets its chat and its 18+ tick. */
  forget: () => {
    write(LOCAL_CHAT, null);
    write(LOCAL_CONSENT, null);
  },
  style: () => read<Record<string, number>>(LOCAL_STYLE),
  saveStyle: (v: Record<string, number> | null) => write(LOCAL_STYLE, v),
  /** For the NPS question: conversations this browser started, and when it last asked. */
  nps: () =>
    read<{ convos: number; asked: number | null }>(LOCAL_NPS) ?? { convos: 0, asked: null },
  saveNps: (v: { convos: number; asked: number | null }) => write(LOCAL_NPS, v),
  /** True while a "Not now" on the body check is less than three days old. */
  bodyCheckSnoozed: () => {
    const at = read<{ snoozedAt: number }>(LOCAL_BODY_CHECK)?.snoozedAt;
    return typeof at === "number" && Date.now() - at < BODY_CHECK_SNOOZE_MS;
  },
  snoozeBodyCheck: () => write(LOCAL_BODY_CHECK, { snoozedAt: Date.now() }),
  /** The coaching-style tip is shown once per browser. */
  styleTipSeen: () => read<number>(LOCAL_STYLE_TIP) !== null,
  saveStyleTipSeen: () => write(LOCAL_STYLE_TIP, Date.now()),
  /**
   * Talking to Mira: the notice about the browser's speech service is agreed to once per browser,
   * and asked again when its wording's version changes (an older agreement, or one from before
   * versions, doesn't count).
   */
  voiceNoticeSeen: () =>
    read<{ version?: unknown }>(LOCAL_VOICE_NOTICE)?.version === VOICE_NOTICE_VERSION,
  saveVoiceNoticeSeen: () => write(LOCAL_VOICE_NOTICE, { version: VOICE_NOTICE_VERSION }),
  sessionOpened: () => read<string>(LOCAL_SESSION),
  saveSessionOpened: (key: string | null) => write(LOCAL_SESSION, key),
};
