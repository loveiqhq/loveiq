import { beforeEach, describe, expect, it, vi } from "vitest";

/** This browser's cookies (the under-18 mark lives here). */
const cookieJar = new Map<string, string>();
const jar = {
  get: vi.fn((name: string) =>
    cookieJar.has(name) ? { name, value: cookieJar.get(name) } : undefined
  ),
  set: vi.fn((name: string, value: string) => void cookieJar.set(name, value)),
};
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => jar) }));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 7, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/mira/server/session", () => ({
  getMiraAccount: vi.fn().mockResolvedValue(null),
}));
vi.mock("@features/mira/server/anon", () => ({
  anonId: vi.fn().mockResolvedValue("anon_test_123456789"),
  knownAnonId: vi.fn().mockResolvedValue("anon_test_123456789"),
}));
vi.mock("@features/mira/server/model", () => ({
  askModel: vi.fn(),
  askTitle: vi.fn().mockResolvedValue(null),
  askFollowUps: vi.fn().mockResolvedValue(""),
  streamModel: vi.fn(),
}));
vi.mock("@features/mira/server/alerts", () => ({
  alertDailyCeiling: vi.fn(),
  alertAnonShare: vi.fn(),
}));
vi.mock("@features/mira/server/store", () => ({
  openingTitle: vi.fn().mockResolvedValue(null),
  renameChat: vi.fn().mockResolvedValue(true),
  addMessages: vi.fn().mockResolvedValue([11, 12]),
  createChat: vi.fn().mockResolvedValue("6f2c4a1e-1111-4222-8333-944455556666"),
  deleteChats: vi.fn().mockResolvedValue(undefined),
  updateProfile: vi.fn().mockResolvedValue(undefined),
  findAssessment: vi.fn().mockResolvedValue(null),
  getMessages: vi.fn().mockResolvedValue([]),
  deleteMessages: vi.fn().mockResolvedValue(undefined),
  getProfile: vi.fn(),
  logMiraEvent: vi.fn(),
  ownsChat: vi.fn().mockResolvedValue(false),
  // Signed-out chats kept under the browser's id (24 Nov 2026).
  keepAnonExchange: vi.fn().mockResolvedValue("9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"),
  deleteAnonChats: vi.fn().mockResolvedValue(undefined),
}));

import miraConfig from "@features/mira/content/mira-config.json";
import { DELETE, POST, maxDuration } from "@/app/api/mira/chat/route";
import { alertAnonShare, alertDailyCeiling } from "@features/mira/server/alerts";
import { anonId, knownAnonId } from "@features/mira/server/anon";
import {
  ANON_FREE_MESSAGES,
  ANON_GLOBAL_DAILY_MESSAGES,
  CONSENT_VERSION,
  GLOBAL_DAILY_MESSAGES,
  MODEL_BUDGET_MS,
  MODEL_FIRST_TRY_MS,
} from "@features/mira/server/config";
import { supabaseFetch } from "@features/admin/server/supabase";
import { cleanFollowUps, cleanTitle } from "@features/mira/server/chat-titles";
import { askFollowUps, askModel, askTitle, streamModel } from "@features/mira/server/model";
import { serverEvents } from "@features/mira/sse";
import { getMiraAccount } from "@features/mira/server/session";
import {
  addMessages,
  createChat,
  deleteMessages,
  deleteAnonChats,
  deleteChats,
  getMessages,
  getProfile,
  keepAnonExchange,
  logMiraEvent,
  openingTitle,
  ownsChat,
  renameChat,
  updateProfile,
} from "@features/mira/server/store";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/mira/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t", ...headers },
      body: JSON.stringify(body),
    })
  );
}

describe("POST /api/mira/chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(getMiraAccount).mockResolvedValue(null);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 7,
      resetAt: new Date(),
    });
    vi.mocked(askModel).mockResolvedValue({ ok: true, text: "That makes sense.", refused: false });
    cookieJar.clear();
    // No account carries the under-18 mark unless a test says so.
    vi.mocked(supabaseFetch).mockImplementation(async () => new Response("[]"));
  });

  it("lives long enough for both models and still answers (Vercel kills it at maxDuration)", () => {
    expect(MODEL_FIRST_TRY_MS).toBeLessThan(MODEL_BUDGET_MS);
    expect(maxDuration * 1000 - MODEL_BUDGET_MS).toBeGreaterThanOrEqual(20_000);
  });

  it("refuses without the CSRF token", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    const res = await post({ message: "hi", consent: true });
    expect(res.status).toBe(403);
  });

  it("refuses a message without the 18+ and sensitive-data consent", async () => {
    const res = await post({ message: "hi" });
    expect(res.status).toBe(400);
    expect(askModel).not.toHaveBeenCalled();
  });

  it("answers a crisis message without the model, with support lines", async () => {
    const res = await post(
      { message: "I want to kill myself", consent: true },
      { "x-vercel-ip-country": "DE" }
    );
    const body = await res.json();
    expect(askModel).not.toHaveBeenCalled();
    expect(body.crisis).toBe(true);
    expect(body.reply).toBe(miraConfig.crisisMessage);
    expect(body.crisisLines.code).toBe("DE");
  });

  const limitHit = (bucket: string) =>
    vi
      .mocked(checkRateLimit)
      .mockImplementation(async (_key, cfg) =>
        cfg.bucket === bucket
          ? { allowed: false, remaining: 0, resetAt: new Date() }
          : { allowed: true, remaining: 9, resetAt: new Date() }
      );
  const openChat = [
    { role: "user", content: "I hide during sex" },
    { role: "assistant", content: "Tell me more." },
  ];

  it("counts every anonymous message against the 10 free ones and says how many are left", async () => {
    const free = (key: string) =>
      vi
        .mocked(checkRateLimit)
        .mock.calls.filter(([k, cfg]) => k === key && cfg.bucket === "mira-anon-messages");
    for (const body of [
      { message: "hi", consent: true },
      { message: "and then?", consent: true, history: openChat },
    ]) {
      vi.mocked(checkRateLimit).mockClear();
      expect((await (await post(body)).json()).freeLeft).toBe(7);
      expect(free("anon_test_123456789")).toEqual([
        [
          "anon_test_123456789",
          { bucket: "mira-anon-messages", limit: ANON_FREE_MESSAGES, windowMs: 30 * 86_400_000 },
        ],
      ]);
    }
    expect(ANON_FREE_MESSAGES).toBe(1);
  });

  it("never counts a signed-in person's messages against the free ones", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: false,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-21",
    } as never);
    const body = await (await post({ message: "hi", consent: true })).json();
    expect(body.freeLeft).toBeUndefined();
    const buckets = vi.mocked(checkRateLimit).mock.calls.map(([, cfg]) => cfg.bucket);
    expect(buckets).not.toContain("mira-anon-messages");
  });

  // Round-2 audit CHAT-19: an expired or revoked sign-in made an open chat anonymous, spent the
  // browser's free message and told an account holder to create an account.
  it("asks a page that was signed in to sign in again when its sign-in is gone", async () => {
    const res = await post({ message: "can we continue?", consent: true, signedIn: true });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Please sign in again.", signIn: true });
    expect(askModel).not.toHaveBeenCalled();
    const buckets = vi.mocked(checkRateLimit).mock.calls.map(([, cfg]) => cfg.bucket);
    expect(buckets).not.toContain("mira-anon-messages");
    expect(logMiraEvent).not.toHaveBeenCalled();
    // A crisis message is still answered first, whatever the sign-in.
    const crisis = await post({ message: "I want to kill myself", consent: true, signedIn: true });
    expect((await crisis.json()).crisis).toBe(true);
  });

  it("records which starter chip opened a chat, as its index and never as text", async () => {
    const started = () =>
      vi.mocked(logMiraEvent).mock.calls.find(([name]) => name === "chat_started")?.[2];
    await post({ message: miraConfig.starterChips[2], consent: true });
    expect(started()).toEqual({ signedIn: false, chip: 2 });
    vi.mocked(logMiraEvent).mockClear();
    await post({ message: "my own words", consent: true });
    expect(started()).toEqual({ signedIn: false, chip: -1 });
  });

  it("answers a message after the free one with the sign-up card, in a new chat or an open one", async () => {
    limitHit("mira-anon-messages");
    for (const body of [
      { message: "hi", consent: true },
      { message: "and then?", consent: true, history: openChat },
    ]) {
      expect(await (await post(body)).json()).toEqual({ gate: true, freeLeft: 0 });
    }
    expect(askModel).not.toHaveBeenCalled();
    expect(vi.mocked(logMiraEvent).mock.calls.map(([name]) => name)).toEqual([
      "gate_shown",
      "gate_shown",
    ]);
  });

  it("logs the sign-up card with the reply that used the last free message, not with a crisis", async () => {
    vi.mocked(checkRateLimit).mockImplementation(async (_key, cfg) => ({
      allowed: true,
      remaining: cfg.bucket === "mira-anon-messages" ? 0 : 9,
      resetAt: new Date(),
    }));
    const gates = () => vi.mocked(logMiraEvent).mock.calls.filter(([n]) => n === "gate_shown");
    const tenth = await (
      await post({ message: "and then?", consent: true, history: openChat })
    ).json();
    expect(tenth).toMatchObject({ reply: "That makes sense.", freeLeft: 0 });
    expect(gates()).toEqual([["gate_shown", expect.anything(), { limit: ANON_FREE_MESSAGES }]]);

    vi.mocked(logMiraEvent).mockClear();
    vi.mocked(askModel).mockResolvedValueOnce({
      ok: true,
      text: "Please reach out now.\n[[CRISIS]]",
      refused: false,
    });
    const crisis = await (
      await post({ message: "everything feels dark", consent: true, history: openChat })
    ).json();
    expect(crisis).toMatchObject({ crisis: true, freeLeft: 0 });
    expect(gates()).toEqual([]);
  });

  // Round-3 R3-CHAT-3: the reply that used the only free message also brought the 12-question
  // invitation, whose "Shall we start?" nobody could answer without an account.
  it("brings no intake invitation with the reply that uses the last free message", async () => {
    vi.mocked(checkRateLimit).mockImplementation(async (_key, cfg) => ({
      allowed: true,
      remaining: cfg.bucket === "mira-anon-messages" ? 0 : 9,
      resetAt: new Date(),
    }));
    const body = await (await post({ message: "I hide during sex", consent: true })).json();
    expect(body).toMatchObject({ reply: "That makes sense.", freeLeft: 0 });
    expect(body.invitation).toBeUndefined();
    // Nor is Mira told one follows: her reply may ask its own question.
    expect(vi.mocked(askModel).mock.calls[0]![1]).not.toContain(
      "end your reply without a question"
    );
  });

  it("stops anonymous messages at the daily cap, per browser and per network", async () => {
    for (const bucket of ["mira-anon-daily", "mira-anon-ip"]) {
      vi.mocked(askModel).mockClear();
      limitHit(bucket);
      const res = await post({ message: "and then?", consent: true, history: openChat });
      expect(res.status).toBe(429);
      expect(askModel).not.toHaveBeenCalled();
    }
  });

  it("answers a crisis message with the support lines even when every limit is used", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    const res = await post(
      { message: "I want to kill myself", consent: true },
      { "x-vercel-ip-country": "GB" }
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.gate).toBeUndefined();
    expect(body.crisis).toBe(true);
    expect(body.reply).toBe(miraConfig.crisisMessage);
    expect(body.crisisLines.code).toBe("GB");
    // Past the per-minute limit nothing is stored or logged, so crisis words can't flood a table.
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("keeps the per-minute limit in front of every other message", async () => {
    limitHit("mira-chat");
    const res = await post({ message: "hi", consent: true });
    expect(res.status).toBe(429);
    expect(askModel).not.toHaveBeenCalled();
  });

  it("answers a crisis message whatever the rest of the body holds", async () => {
    for (const rest of [
      {}, // no consent
      {
        consent: true,
        history: Array.from({ length: 30 }, () => ({ role: "user", content: "x" })),
      },
      { consent: "yes", chatId: 42, style: { tone: 9 }, surprise: true },
    ]) {
      const res = await post({ message: "I don’t want to live anymore", ...rest });
      expect(res.status).toBe(200);
      expect((await res.json()).crisis).toBe(true);
    }
    expect(askModel).not.toHaveBeenCalled();
  });

  it("answers a crisis message when the account has no profile or the database fails", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down"));
    for (let i = 0; i < 2; i++) {
      const res = await post(
        { message: "I want to kill myself", consent: true },
        { "x-vercel-ip-country": "DE" }
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.reply).toBe(miraConfig.crisisMessage);
      expect(body.crisisLines.code).toBe("DE");
    }
    vi.mocked(getMiraAccount).mockResolvedValue(null);
    vi.mocked(anonId).mockRejectedValueOnce(new Error("no cookies"));
    const res = await post({ message: "I want to kill myself", consent: true });
    expect(res.status).toBe(200);
    expect((await res.json()).crisis).toBe(true);
  });

  it("stores a signed-in crisis exchange when it can, and answers when it can't", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: "GB",
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    const stored = await (await post({ message: "I want to kill myself", consent: true })).json();
    expect(vi.mocked(addMessages).mock.calls[0]![1]).toEqual([
      { role: "user", content: "I want to kill myself" },
      { role: "assistant", content: miraConfig.crisisMessage },
    ]);
    expect(stored.messageId).toBe(12);
    expect(stored.crisisLines.code).toBe("GB");
    expect(vi.mocked(logMiraEvent).mock.calls.map(([name]) => name)).toContain("crisis_shown");

    vi.mocked(addMessages).mockRejectedValueOnce(new Error("down"));
    const res = await post({ message: "I want to kill myself", consent: true });
    expect(res.status).toBe(200);
    expect((await res.json()).messageId).toBeNull();
  });

  // Round-2 audit CHAT-17, lead decision 5: the crisis words became the chat's title on Home.
  describe("a new chat's title", () => {
    const remembering = () => {
      vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
      vi.mocked(getProfile).mockResolvedValue({
        id: "u1",
        email: "lea@example.com",
        style: {},
        remember_chats: true,
        use_assessment: false,
        time_zone: "Europe/Berlin",
      } as never);
    };
    const NEUTRAL = /^Chat on \d{1,2} [A-Z][a-z]{2}$/;
    const titled = () => vi.mocked(createChat).mock.calls.map(([, title]) => title);

    it("is the date, never the words, when a crisis message opens it", async () => {
      remembering();
      const body = await (
        await post({ message: "I don’t want to live anymore", consent: true })
      ).json();
      expect(titled()[0]).toMatch(NEUTRAL);
      expect(body.title).toBe(titled()[0]);
    });

    it("is the date when the reply to its first message brought the support lines", async () => {
      remembering();
      vi.mocked(askModel).mockResolvedValueOnce({
        ok: true,
        text: "Please reach out now.\n[[CRISIS]]",
        refused: false,
      });
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "", refused: true });
      for (const message of ["everything feels dark", "something happened to me"]) {
        const body = await (await post({ message, consent: true })).json();
        expect(body.title).toMatch(NEUTRAL);
      }
      expect(titled()).toEqual([expect.stringMatching(NEUTRAL), expect.stringMatching(NEUTRAL)]);
    });

    it("is the first message otherwise, and a weekly session's is named by its date", async () => {
      remembering();
      const body = await (await post({ message: "I hide during sex", consent: true })).json();
      expect(titled()).toEqual(["I hide during sex"]);
      expect(body.title).toBe("I hide during sex");
      // Stored as the app's opening line (it finds the session's chat again), shown by its date.
      const session = await (
        await post({ message: "I’m here for my weekly session.", consent: true, session: true })
      ).json();
      expect(titled()[1]).toBe("I’m here for my weekly session.");
      expect(session.title).toMatch(/^Weekly session · [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/);
      // A message in a chat that already exists names nothing.
      vi.mocked(ownsChat).mockResolvedValueOnce(true);
      const later = await (
        await post({
          message: "and then?",
          consent: true,
          chatId: "6f2c4a1e-1111-4222-8333-944455556666",
        })
      ).json();
      expect(later.title).toBeUndefined();
    });
  });

  it("answers a signed-in crisis message even at the daily cap", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: "DE",
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    limitHit("mira-daily");
    const res = await post({ message: "I want to kill myself", consent: true });
    expect(res.status).toBe(200);
    expect((await res.json()).crisisLines.code).toBe("DE");
    expect(addMessages).not.toHaveBeenCalled();
  });

  it("follows Mira's first reply with the intake invitation, and only then", async () => {
    const first = await (await post({ message: "I hide during sex", consent: true })).json();
    expect(first.invitation).toBe(miraConfig.intakeInvitation);
    const later = await (
      await post({ message: "and then?", consent: true, history: openChat })
    ).json();
    expect(later.invitation).toBeUndefined();
    vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "", refused: true });
    const refused = await (await post({ message: "hi", consent: true })).json();
    expect(refused.invitation).toBeUndefined();
    const crisis = await (await post({ message: "I want to kill myself", consent: true })).json();
    expect(crisis.invitation).toBeUndefined();
  });

  // Round-2 audit CHAT-2: the 12-question invitation came back in every new chat (Mira keeps no
  // answers from one chat to the next), right under a question of Mira's own.
  describe("the intake invitation, once per account", () => {
    const remembering = () => {
      vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
      vi.mocked(getProfile).mockResolvedValue({
        id: "u1",
        email: "lea@example.com",
        style: {},
        remember_chats: true,
        use_assessment: false,
      } as never);
    };
    const offeredBefore = (yes: boolean) =>
      vi
        .mocked(supabaseFetch)
        .mockImplementation(
          async (path) =>
            new Response(
              JSON.stringify(
                yes &&
                  String(path).startsWith("/rest/v1/mira_message?role=eq.assistant&content=eq.")
                  ? [{ id: 3 }]
                  : []
              )
            )
        );
    const NO_QUESTION = "end your reply without a question";

    it("comes after the first chat's first reply, which is asked to end without a question", async () => {
      remembering();
      offeredBefore(false);
      const body = await (await post({ message: "I hide during sex", consent: true })).json();
      expect(body.invitation).toBe(miraConfig.intakeInvitation);
      expect(vi.mocked(askModel).mock.calls[0]![1]).toContain(NO_QUESTION);
      const asked = vi.mocked(supabaseFetch).mock.calls.map(([p]) => String(p));
      expect(asked).toContainEqual(
        expect.stringContaining(
          `content=eq.${encodeURIComponent(miraConfig.intakeInvitation)}&select=id,mira_chat!inner(user_id)&mira_chat.user_id=eq.u1&limit=1`
        )
      );
    });

    it("isn't offered again in a new chat once a saved chat holds it", async () => {
      remembering();
      offeredBefore(true);
      const body = await (await post({ message: "I hide during sex", consent: true })).json();
      expect(body.invitation).toBeUndefined();
      expect(vi.mocked(addMessages).mock.calls[0]![1].map((m) => m.role)).toEqual([
        "user",
        "assistant",
      ]);
      expect(vi.mocked(askModel).mock.calls[0]![1]).not.toContain(NO_QUESTION);
    });

    it("is offered when that can't be read, and to anonymous chats, which keep nothing", async () => {
      remembering();
      vi.mocked(supabaseFetch).mockImplementation(async (path) =>
        String(path).startsWith("/rest/v1/mira_message?")
          ? new Response("{}", { status: 500 })
          : new Response("[]")
      );
      expect((await (await post({ message: "hi", consent: true })).json()).invitation).toBe(
        miraConfig.intakeInvitation
      );
      vi.mocked(getMiraAccount).mockResolvedValue(null);
      offeredBefore(true);
      const anon = await (await post({ message: "hi", consent: true })).json();
      expect(anon.invitation).toBe(miraConfig.intakeInvitation);
    });
  });

  // Round-2 audit CHAT-13: after booking with the picker under her weekly question, Mira read her
  // own question beside "booked… Don't ask the weekly question again" and apologised that it
  // "was already booked".
  it("tells Mira a session booked in answer to her weekly question was booked just now", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      style: {},
      remember_chats: false,
      use_assessment: false,
    } as never);
    vi.mocked(supabaseFetch).mockImplementation(
      async (path) =>
        new Response(
          JSON.stringify(
            String(path).startsWith("/rest/v1/mira_session_slot?")
              ? [
                  {
                    id: "s1",
                    weekday: 3,
                    local_time: "19:00",
                    time_zone: "Europe/Berlin",
                    sequence: 0,
                    paused_at: null,
                  },
                ]
              : []
          )
        )
    );
    const JUST_NOW = "booked it just now with the time picker";
    await post({
      message: "Wednesdays at 19:00 works for me.",
      consent: true,
      history: openChat,
      answering: "weekly",
    });
    expect(vi.mocked(askModel).mock.calls[0]![1]).toContain(JUST_NOW);
    // Any other message: booked, no more.
    vi.mocked(askModel).mockClear();
    await post({ message: "and then?", consent: true, history: openChat });
    const personal = vi.mocked(askModel).mock.calls[0]![1];
    expect(personal).toContain("They have a weekly 15-minute session with you");
    expect(personal).not.toContain(JUST_NOW);
  });

  it("leaves the invitation out when Mira's first reply already asks an intake question", async () => {
    vi.mocked(askModel).mockResolvedValueOnce({
      ok: true,
      text: "Where does it show up most for you?\n[[ASK:where]]",
      refused: false,
    });
    const first = await (await post({ message: "I hide during sex", consent: true })).json();
    expect(first.ask).toBe("where");
    expect(first.invitation).toBeUndefined();
  });

  it("sends the reply and the invitation to the model as one turn, after a yes", async () => {
    await post({
      message: "Yes, let’s do it",
      consent: true,
      history: [
        { role: "user", content: "I hide during sex" },
        { role: "assistant", content: "That sounds hard." },
        { role: "assistant", content: miraConfig.intakeInvitation },
      ],
    });
    const turns = vi.mocked(askModel).mock.calls[0]![2];
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
    expect(turns[1]!.content).toBe(`That sounds hard.\n\n${miraConfig.intakeInvitation}`);
  });

  it("trims a long anonymous history to its newest turns instead of refusing it", async () => {
    const history = Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: `${i}`.repeat(4000),
    }));
    const res = await post({ message: "and now?", consent: true, history });
    expect(res.status).toBe(200);
    const turns = vi.mocked(askModel).mock.calls[0]![2];
    expect(turns.reduce((n, t) => n + t.content.length, 0)).toBeLessThanOrEqual(24_000);
    expect(turns[0]!.role).toBe("user");
    expect(turns.at(-2)!.content).toBe("7".repeat(4000));
    expect(turns.at(-1)).toEqual({ role: "user", content: "and now?" });
  });

  it("still refuses a body past the hard cap", async () => {
    const turn = { role: "user", content: "x" };
    for (const history of [Array(25).fill(turn), [{ role: "user", content: "x".repeat(4001) }]]) {
      const res = await post({ message: "hi", consent: true, history });
      expect(res.status).toBe(400);
    }
    expect(askModel).not.toHaveBeenCalled();
  });

  it("rests for the day once everyone's model calls reach the ceiling", async () => {
    limitHit("mira-global-day");
    const res = await post({ message: "and then?", consent: true, history: openChat });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Mira is resting for today. Please come back tomorrow.");
    expect(askModel).not.toHaveBeenCalled();
    // Counted per UTC day, so resting ends at midnight UTC; the team hears of it.
    expect(checkRateLimit).toHaveBeenCalledWith(`all:${new Date().toISOString().slice(0, 10)}`, {
      bucket: "mira-global-day",
      limit: GLOBAL_DAILY_MESSAGES,
      windowMs: 24 * 60 * 60 * 1000,
    });
    expect(alertDailyCeiling).toHaveBeenCalledTimes(1);
    // A crisis message is never counted, and never stopped.
    vi.mocked(checkRateLimit).mockClear();
    const crisis = await post({ message: "I want to kill myself", consent: true });
    expect((await crisis.json()).crisis).toBe(true);
    const buckets = vi.mocked(checkRateLimit).mock.calls.map(([, cfg]) => cfg.bucket);
    expect(buckets).not.toContain("mira-global-day");
  });

  it("rests when the AI budget is used up, and still answers a crisis", async () => {
    vi.mocked(askModel).mockResolvedValue({ ok: false, reason: "budget_exhausted" });
    const res = await post({ message: "and then?", consent: true, history: openChat });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Mira is resting for today. Please come back tomorrow.");
    expect(alertDailyCeiling).not.toHaveBeenCalled();
    const crisis = await post({ message: "I want to kill myself", consent: true });
    expect(await crisis.json()).toMatchObject({ crisis: true, reply: miraConfig.crisisMessage });
    expect(askModel).toHaveBeenCalledTimes(1);
  });

  // Round-4 security SEC-R4-1: everyone's ceiling was counted before the free message, so a
  // browser past it, which never reaches the model, spent the ceiling and could rest Mira for
  // every account until midnight UTC.
  it("counts everyone's ceiling only for a message that reaches the model", async () => {
    const buckets = () => vi.mocked(checkRateLimit).mock.calls.map(([, cfg]) => cfg.bucket);
    limitHit("mira-anon-messages");
    for (const body of [
      { message: "hi", consent: true },
      { message: "and then?", consent: true, history: openChat },
    ]) {
      expect(await (await post(body)).json()).toEqual({ gate: true, freeLeft: 0 });
    }
    expect(buckets()).toContain("mira-anon-messages");
    expect(buckets()).not.toContain("mira-global-day");
    expect(askModel).not.toHaveBeenCalled();

    // The free message itself reaches the model, and counts.
    vi.mocked(checkRateLimit).mockClear();
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await post({ message: "hi", consent: true })).status).toBe(200);
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(buckets().filter((b) => b === "mira-global-day")).toHaveLength(1);
  });

  // SEC-R4-1, the audit's second fix: signed-out messages that reach the model also count
  // against their own half of everyone's ceiling, so signed-in accounts always keep the other.
  it("rests signed-out chats once their half of the ceiling is used, never signed-in ones", async () => {
    const buckets = () => vi.mocked(checkRateLimit).mock.calls.map(([, cfg]) => cfg.bucket);
    expect(ANON_GLOBAL_DAILY_MESSAGES).toBe(GLOBAL_DAILY_MESSAGES / 2);
    limitHit("mira-global-anon-day");
    const res = await post({ message: "and then?", consent: true, history: openChat });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Mira is resting for today. Please come back tomorrow.");
    expect(askModel).not.toHaveBeenCalled();
    expect(checkRateLimit).toHaveBeenCalledWith(`anon:${new Date().toISOString().slice(0, 10)}`, {
      bucket: "mira-global-anon-day",
      limit: ANON_GLOBAL_DAILY_MESSAGES,
      windowMs: 24 * 60 * 60 * 1000,
    });
    expect(buckets()).not.toContain("mira-global-day"); // the signed-in half stays whole
    expect(alertAnonShare).toHaveBeenCalledTimes(1); // the team hears, as for the whole ceiling
    // A crisis message is still answered.
    const crisis = await post({ message: "I want to kill myself", consent: true });
    expect((await crisis.json()).crisis).toBe(true);

    // A signed-in message still reaches the model, and never counts against the signed-out half.
    vi.mocked(checkRateLimit).mockClear();
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: false,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-21",
    } as never);
    expect((await post({ message: "hi", consent: true })).status).toBe(200);
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(buckets()).toContain("mira-global-day");
    expect(buckets()).not.toContain("mira-global-anon-day");
  });

  it("refuses an absurdly large body before reading it for anything", async () => {
    const res = await post({
      message: "I want to kill myself " + "x".repeat(210_000),
      consent: true,
    });
    expect(res.status).toBe(413);
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("past the day's crisis allowance per network, still answers but stores and logs nothing", async () => {
    limitHit("mira-crisis-day");
    const res = await post({ message: "I want to kill myself", consent: true });
    expect((await res.json()).crisis).toBe(true);
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("gives the model only the time the function has left", async () => {
    await post({ message: "hi", consent: true });
    const until = vi.mocked(askModel).mock.calls[0]![3]!;
    expect(until - Date.now()).toBeGreaterThan(60_000);
    expect(until - Date.now()).toBeLessThanOrEqual(65_000);
  });

  it("says Mira is off when no model key is set", async () => {
    vi.mocked(askModel).mockResolvedValueOnce({ ok: false, reason: "unconfigured" });
    const res = await post({ message: "hi", consent: true });
    expect(res.status).toBe(503);
  });

  it("opens the crisis panel when the model's reply carries the token", async () => {
    vi.mocked(askModel).mockResolvedValueOnce({
      ok: true,
      text: "Please reach out now.\n[[CRISIS]]",
      refused: false,
    });
    const body = await (
      await post({ message: "everything feels pointless", consent: true })
    ).json();
    expect(body.crisis).toBe(true);
    expect(body.reply).toBe("Please reach out now.");
  });

  it("opens the crisis panel when the model's reply is the token and nothing else", async () => {
    for (const text of ["[[CRISIS]]", "Sources: [C01]\n[[CRISIS]]"]) {
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text, refused: false });
      const body = await (
        await post(
          { message: "everything feels pointless", consent: true },
          { "x-vercel-ip-country": "IE" }
        )
      ).json();
      expect(body.reply).toBe(miraConfig.crisisMessage);
      expect(body.crisis).toBe(true);
      expect(body.crisisLines.code).toBe("IE");
      expect(body.sources).toEqual([]);
      expect(body.invitation).toBeUndefined();
    }
  });

  it("sends anonymous history, opening with the person, never Mira's greeting", async () => {
    await post({
      message: "and then?",
      consent: true,
      history: [
        { role: "assistant", content: "greeting" },
        { role: "user", content: "I hide during sex" },
        { role: "assistant", content: "Tell me more." },
      ],
    });
    const turns = vi.mocked(askModel).mock.calls[0]![2];
    expect(turns[0]).toEqual({ role: "user", content: "I hide during sex" });
    expect(turns.at(-1)).toEqual({ role: "user", content: "and then?" });
  });

  it("stores a signed-in exchange when remembering is on", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: "Lea",
      country: "DE",
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    const body = await (await post({ message: "I compare myself a lot", consent: true })).json();
    expect(addMessages).toHaveBeenCalledTimes(1);
    // A first message: the reply, then Sanjin's intake invitation as its own message.
    expect(vi.mocked(addMessages).mock.calls[0]![1].map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "assistant",
    ]);
    expect(vi.mocked(addMessages).mock.calls[0]![1][2]!.content).toBe(miraConfig.intakeInvitation);
    expect(body.messageId).toBe(12);
    expect(body.chatId).toBe("6f2c4a1e-1111-4222-8333-944455556666");
  });

  // Mira's own name for a chat (29 Nov 2026): from the person's words only, once there are enough,
  // cleaned, never with crisis words.
  it("names a new chat with Mira's title from the person's words, and waits on a bare hi", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: "Lea",
      country: "DE",
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    await post({ message: "hi", consent: true });
    expect(askTitle).not.toHaveBeenCalled();
    vi.mocked(createChat).mockClear();
    vi.mocked(askTitle).mockResolvedValueOnce('"Comparing myself to others."');
    const body = await (await post({ message: "I compare myself a lot", consent: true })).json();
    expect(askTitle).toHaveBeenCalledWith("I compare myself a lot");
    expect(vi.mocked(createChat).mock.calls[0]![1]).toBe("Comparing myself to others");
    expect(body.title).toBe("Comparing myself to others");
    const titled = () => vi.mocked(logMiraEvent).mock.calls.filter(([n]) => n === "chat_titled");
    expect(titled()).toHaveLength(1);
    // A title with crisis words is never used: the chat keeps its opening words.
    vi.mocked(createChat).mockClear();
    vi.mocked(askTitle).mockResolvedValueOnce("I want to kill myself");
    await post({ message: "I feel so low about my body", consent: true });
    expect(vi.mocked(createChat).mock.calls[0]![1]).toBe("I feel so low about my body");
    expect(titled()).toHaveLength(1);
  });

  it("streams Mira's words as she writes them when the page asks, then the same answer as JSON", async () => {
    vi.mocked(streamModel).mockImplementationOnce(async (_s, _p, _t, _u, onText) => {
      for (const piece of ["You are ", "not alone. ", "[[TOPIC: other]]"]) onText(piece);
      return { ok: true, text: "You are not alone. [[TOPIC: other]]", refused: false };
    });
    const res = await post({ message: "I feel judged at the gym", consent: true, stream: true });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events: Array<{ event: string | null; data: Record<string, unknown> }> = [];
    for await (const e of serverEvents(res.body!)) events.push(e as (typeof events)[number]);
    const words = events.filter((e) => e.event === "delta").map((e) => e.data.t);
    expect(words.join("")).toBe("You are not alone.");
    expect(events.at(-1)).toMatchObject({
      event: "done",
      data: { reply: "You are not alone.", status: 200 },
    });
    expect(askModel).not.toHaveBeenCalled();
  });

  describe("Edit and rewrites (29 Nov 2026)", () => {
    const CHAT = "6f2c4a1e-1111-4222-8333-944455556666";
    const signedIn = () => {
      vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
      vi.mocked(getProfile).mockResolvedValue({
        id: "u1",
        email: "lea@example.com",
        name: "Lea",
        country: "DE",
        gender: null,
        style: {},
        remember_chats: true,
        use_assessment: false,
        consent_at: "2026-11-18T10:00:00Z",
        consent_version: "mira-2026-11-18",
      });
      vi.mocked(ownsChat).mockResolvedValue(true);
      vi.mocked(getMessages).mockResolvedValue([
        { id: 1, role: "user", content: "first" },
        { id: 2, role: "assistant", content: "one" },
        { id: 3, role: "user", content: "typo questoin" },
        { id: 4, role: "assistant", content: "two" },
      ] as never);
    };

    it("leaves the last exchange out on Edit, and its rows go once the new one is kept", async () => {
      signedIn();
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "Better.", refused: false });
      await post({ message: "fixed question", consent: true, chatId: CHAT, replaceLast: true });
      const turns = vi
        .mocked(askModel)
        .mock.calls[0]![2].map(({ role, content }) => ({ role, content }));
      expect(turns).toEqual([
        { role: "user", content: "first" },
        { role: "assistant", content: "one" },
        { role: "user", content: "fixed question" },
      ]);
      expect(deleteMessages).toHaveBeenCalledWith("u1", CHAT, [3, 4]);
      expect(logMiraEvent).toHaveBeenCalledWith("message_edited", expect.anything());
      vi.mocked(ownsChat).mockResolvedValue(false);
    });

    it("asks for her last reply again, shorter, in its place", async () => {
      signedIn();
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "Short.", refused: false });
      await post({
        message: "typo questoin",
        consent: true,
        chatId: CHAT,
        replaceLast: true,
        rewrite: "shorter",
      });
      expect(vi.mocked(askModel).mock.calls[0]![1]).toContain("again, shorter");
      expect(deleteMessages).toHaveBeenCalledWith("u1", CHAT, [3, 4]);
      expect(logMiraEvent).toHaveBeenCalledWith("reply_rewritten_shorter", expect.anything());
      vi.mocked(ownsChat).mockResolvedValue(false);
    });

    it("follows a streamed reply with what the person might say next, cleaned", async () => {
      signedIn();
      vi.mocked(streamModel).mockImplementationOnce(async (_s, _p, _t, _u, onText) => {
        onText("Try one small thing. ");
        return { ok: true, text: "Try one small thing.", refused: false };
      });
      vi.mocked(askFollowUps).mockResolvedValueOnce(
        "1. Like what?\n- I tried that already\nI want to kill myself\nLike what?"
      );
      const res = await post({
        message: "I feel stuck",
        consent: true,
        chatId: CHAT,
        stream: true,
      });
      const events: Array<{ event: string | null; data: Record<string, unknown> }> = [];
      for await (const e of serverEvents(res.body!)) events.push(e as (typeof events)[number]);
      expect(events.at(-1)).toEqual({
        event: "followups",
        data: { items: ["Like what?", "I tried that already"] },
      });
      vi.mocked(ownsChat).mockResolvedValue(false);
    });
  });

  it("answers whole, never streamed, where any message may give an age under 18", async () => {
    for (const [message, history] of [
      ["I'm 16 and I hate my body", []],
      ["How do I stop comparing?", [{ role: "user", content: "ich bin fünfzehn" }]],
      ["Any tips?", [{ role: "user", content: "16yo here, gym is hard" }]],
      ["I’m sixteen", []],
      ["my parents say I look fine", []],
      ["15", []],
    ] as const) {
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "Thank you.", refused: false });
      const res = await post({ message, consent: true, stream: true, history });
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toMatchObject({ reply: "Thank you." });
    }
    expect(streamModel).not.toHaveBeenCalled();
  });

  it("names a chat begun with a bare hi once its words say more, only while it keeps its opening name", async () => {
    const CHAT = "6f2c4a1e-1111-4222-8333-944455556666";
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: "Lea",
      country: "DE",
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    vi.mocked(ownsChat).mockResolvedValue(true);
    vi.mocked(getMessages).mockResolvedValue([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hello" },
    ] as never);
    vi.mocked(openingTitle).mockResolvedValueOnce("hi");
    vi.mocked(askTitle).mockResolvedValueOnce("Feeling watched at the gym");
    const body = await (
      await post({ message: "I feel watched at the gym lately", consent: true, chatId: CHAT })
    ).json();
    // Only while the title is still "hi": a name given meanwhile is never replaced.
    expect(renameChat).toHaveBeenCalledWith("u1", CHAT, "Feeling watched at the gym", "hi");
    expect(body.title).toBe("Feeling watched at the gym");
    vi.mocked(renameChat).mockClear();
    vi.mocked(askTitle).mockClear();
    vi.mocked(openingTitle).mockResolvedValueOnce(null); // renamed since: no name is asked for
    await post({ message: "and at work too, honestly", consent: true, chatId: CHAT });
    expect(askTitle).not.toHaveBeenCalled();
    expect(renameChat).not.toHaveBeenCalled();
    vi.mocked(ownsChat).mockResolvedValue(false);
  });

  it("does not store anything when remembering is off", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: false,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    await post({ message: "hello", consent: true });
    expect(addMessages).not.toHaveBeenCalled();
  });

  // Round-2 audit CHAT-8: a chat saved while remembering was on, continued after it was turned
  // off, was rebuilt from storage on every message, and storage takes nothing new then.
  it("with remembering off, a saved chat that goes on uses the conversation on the page", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: false,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    vi.mocked(ownsChat).mockResolvedValue(true);
    vi.mocked(getMessages).mockResolvedValue([
      { role: "user", content: "an old saved message" } as never,
    ]);
    await post({
      message: "What was the code word?",
      consent: true,
      chatId: "6f2c4a1e-1111-4222-8333-944455556666",
      history: [
        { role: "user", content: "The code word is lantern." },
        { role: "assistant", content: "Got it: lantern." },
      ],
    });
    const turns = JSON.stringify(vi.mocked(askModel).mock.calls[0]![2]);
    expect(turns).toContain("lantern");
    expect(turns).not.toContain("an old saved message");
    expect(addMessages).not.toHaveBeenCalled();
    vi.mocked(ownsChat).mockResolvedValue(false);
  });

  const events = (name: string) =>
    vi
      .mocked(logMiraEvent)
      .mock.calls.filter(([n]) => n === name)
      .map(([, , props]) => props);

  it("tells Mira the self-checks' latest bands only as far as the account allows, never answers", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: false,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-21",
    } as never);
    // Switched off (or never taken): the account row's filter finds nothing, and Mira hears nothing.
    await post({ message: "hi", consent: true });
    expect(vi.mocked(askModel).mock.calls[0]![1]).not.toContain("Self-checks");
    const asked = vi.mocked(supabaseFetch).mock.calls.map(([path]) => String(path));
    expect(asked.some((p) => p.includes("mira_user?id=eq.u1&use_checks=is.true&"))).toBe(true);
    // Switched on: the latest band, and nothing of the answers.
    vi.mocked(askModel).mockClear();
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    vi.mocked(supabaseFetch).mockImplementation(
      async (path) =>
        new Response(
          JSON.stringify(
            String(path).includes("use_checks=is.true")
              ? [
                  {
                    mira_check: [
                      { scale: "gad7", answers: [2, 2, 2, 2, 1, 1, 0], created_at: threeDaysAgo },
                    ],
                  },
                ]
              : []
          )
        )
    );
    await post({ message: "hi", consent: true });
    const personal = vi.mocked(askModel).mock.calls[0]![1];
    expect(personal).toContain("- Anxiety check (GAD-7), 3 days ago: moderate anxiety.");
    expect(personal).not.toMatch(/2, ?2, ?2/);
  });

  // Round-2 audit HAB-11: the check-in after a mood check's question 9 was logged as a crisis.
  it("opens the support lines for the question-9 check-in without counting a crisis", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      country: "GB",
      style: {},
      remember_chats: false,
      use_assessment: false,
    } as never);
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    vi.mocked(supabaseFetch).mockImplementation(
      async (path) =>
        new Response(
          JSON.stringify(
            String(path).includes("use_checks=is.true")
              ? [
                  {
                    mira_check: [
                      {
                        scale: "phq9",
                        answers: [0, 0, 0, 0, 0, 0, 0, 0, 1],
                        created_at: yesterday,
                      },
                    ],
                  },
                ]
              : []
          )
        )
    );
    vi.mocked(askModel).mockResolvedValueOnce({
      ok: true,
      text: "Before anything else: how are you with those thoughts now?\n[[SUPPORT]]",
      refused: false,
    });
    const body = await (await post({ message: "I hide during sex", consent: true })).json();
    expect(vi.mocked(askModel).mock.calls[0]![1]).toContain("[[SUPPORT]]");
    expect(body.reply).toBe("Before anything else: how are you with those thoughts now?");
    expect(body.crisis).toBe(true); // the browser opens the support panel on this
    expect(body.crisisLines.code).toBe("GB");
    expect(body.invitation).toBeUndefined(); // never a second ask under it
    expect(events("crisis_shown")).toEqual([]);
    expect(events("reply_shown")).toEqual([{ sources: [], crisis: false }]);
  });

  it("asks the model for a topic only on a first message in the person's own words", async () => {
    await post({ message: "I only feel okay with the lights off", consent: true });
    expect(vi.mocked(askModel).mock.calls[0]![1]).toContain("FIRST MESSAGE TOPIC");
    vi.mocked(askModel).mockClear();
    await post({ message: miraConfig.starterChips[0], consent: true });
    expect(vi.mocked(askModel).mock.calls[0]![1]).not.toContain("FIRST MESSAGE TOPIC");
    vi.mocked(askModel).mockClear();
    await post({ message: "and then?", consent: true, history: openChat });
    expect(vi.mocked(askModel).mock.calls[0]![1]).not.toContain("FIRST MESSAGE TOPIC");
  });

  // Settings › "Mira replies in" (21 Nov 2026).
  it("replies in the account's chosen language, else in the person's own", async () => {
    await post({ message: "Hallo", consent: true });
    expect(vi.mocked(askModel).mock.calls[0]![1]).toContain("the person's own latest words");
    vi.mocked(askModel).mockClear();
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      style: {},
      remember_chats: false,
      use_assessment: false,
      reply_language: "de",
    } as never);
    await post({ message: "hi", consent: true });
    expect(vi.mocked(askModel).mock.calls[0]![1]).toContain("Reply in German");
  });

  // Round-3 R3-DATA-1: the topic carries its chat's id, so the picks forget it with that chat.
  it("logs a saved chat's topic with the chat's id", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    });
    vi.mocked(askModel).mockResolvedValue({
      ok: true,
      text: "That sounds hard.\n[[TOPIC:hiding]]",
      refused: false,
    });
    await post({ message: "I only feel okay with the lights off", consent: true });
    expect(events("chat_topic")).toEqual([
      { topic: "hiding", chat: "6f2c4a1e-1111-4222-8333-944455556666" },
    ]);
  });

  it("logs a new chat's topic as its id, never the words, and never for a starter chip", async () => {
    vi.mocked(askModel).mockResolvedValue({
      ok: true,
      text: "That sounds hard.\n[[TOPIC:hiding]]",
      refused: false,
    });
    const body = await (
      await post({ message: "I only feel okay with the lights off", consent: true })
    ).json();
    expect(body.reply).toBe("That sounds hard.");
    expect(events("chat_topic")).toEqual([{ topic: "hiding" }]);
    vi.mocked(logMiraEvent).mockClear();
    await post({ message: miraConfig.starterChips[0], consent: true });
    expect(events("chat_topic")).toEqual([]);
  });

  it("returns the intake question Mira asked, and stores it with her reply", async () => {
    vi.mocked(askModel).mockResolvedValue({
      ok: true,
      text: "Has this always been there, or is it more recent?\n[[ASK:onset]]",
      refused: false,
    });
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      name: null,
      country: null,
      gender: null,
      style: {},
      remember_chats: true,
      use_assessment: false,
      consent_at: "2026-11-18T10:00:00Z",
      consent_version: "mira-2026-11-18",
    } as never);
    const body = await (
      await post({ message: "Yes, let’s do it", consent: true, history: openChat })
    ).json();
    expect(body.ask).toBe("onset");
    expect(body.reply).toBe("Has this always been there, or is it more recent?");
    const stored = vi.mocked(addMessages).mock.calls[0]![1];
    expect(stored[1]).toMatchObject({ role: "assistant", ask: "onset" });
  });

  // Round-2 audit CHAT-9, lead decision 3: the offer is kept with the reply it came with.
  it("stores Mira's goal offer with her reply", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    vi.mocked(getProfile).mockResolvedValue({
      id: "u1",
      email: "lea@example.com",
      style: {},
      remember_chats: true,
      use_assessment: false,
    } as never);
    vi.mocked(askModel).mockResolvedValueOnce({
      ok: true,
      text: "One small step could help.\n[[GOAL:Leave one soft light on]]",
      refused: false,
    });
    const body = await (
      await post({ message: "what could I try?", consent: true, history: openChat })
    ).json();
    expect(body.goal).toBe("Leave one soft light on");
    const stored = vi.mocked(addMessages).mock.calls[0]![1];
    expect(stored[1]).toMatchObject({
      role: "assistant",
      content: "One small step could help.",
      goal: "Leave one soft light on",
    });
    expect(stored[0]!.goal ?? null).toBeNull();
  });

  it("logs which intake question a message answered, by id only, and only a real one", async () => {
    await post({ message: "A few years", consent: true, history: openChat, answering: "onset" });
    expect(events("intake_answered")).toEqual([{ q: "onset" }]);
    vi.mocked(logMiraEvent).mockClear();
    await post({ message: "x", consent: true, history: openChat, answering: "shoesize" });
    expect(events("intake_answered")).toEqual([]);
    const bad = await post({ message: "x", consent: true, answering: "DROP TABLE" });
    expect(bad.status).toBe(400);
  });

  it("logs a referral when Mira suggests a therapist or doctor, never in a crisis reply", async () => {
    vi.mocked(askModel).mockResolvedValue({
      ok: true,
      text: "A pelvic health physiotherapist can help with the pain.\n[[REFER]]",
      refused: false,
    });
    const referral = await post({
      message: "it hurts during sex",
      consent: true,
      history: openChat,
    });
    expect(events("referred")).toHaveLength(1);
    // The browser learns it too, so no rating is asked for after it.
    expect((await referral.json()).refer).toBe(true);
    vi.mocked(logMiraEvent).mockClear();
    vi.mocked(askModel).mockResolvedValue({
      ok: true,
      text: "Please reach out now.\n[[REFER]]\n[[CRISIS]]",
      refused: false,
    });
    const dark = await post({ message: "everything feels dark", consent: true, history: openChat });
    expect(events("referred")).toEqual([]);
    expect((await dark.json()).refer).toBeUndefined();
    expect(events("crisis_shown")).toHaveLength(1);
    vi.mocked(logMiraEvent).mockClear();
    // Markers and nothing else: the refusal message is shown, and nobody was referred.
    vi.mocked(askModel).mockResolvedValue({ ok: true, text: "[[REFER]]", refused: false });
    const body = await (await post({ message: "hm", consent: true, history: openChat })).json();
    expect(body.reply).toBe(miraConfig.refusalMessage);
    expect(events("referred")).toEqual([]);
  });

  it("answers a declined reply with a neutral line and the support lines, counted apart from crises", async () => {
    vi.mocked(askModel).mockResolvedValueOnce({
      ok: true,
      text: "",
      refused: true,
      category: "general_harms",
    });
    const body = await (
      await post(
        { message: "something happened to me", consent: true, history: openChat },
        { "x-vercel-ip-country": "DE" }
      )
    ).json();
    expect(body.reply).toBe(miraConfig.refusalMessage);
    expect(body.crisis).toBe(true); // the browser opens the support panel on this
    expect(body.crisisLines.code).toBe("DE");
    expect(events("reply_declined")).toEqual([{ why: "refusal", category: "general_harms" }]);
    expect(events("crisis_shown")).toEqual([]);
    expect(events("reply_shown")).toEqual([{ sources: [], crisis: false }]);
    // An empty reply (here only a Sources line) gets the same, with no category.
    vi.mocked(logMiraEvent).mockClear();
    vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "Sources: [C01]", refused: false });
    const empty = await (await post({ message: "hm", consent: true, history: openChat })).json();
    expect(empty.crisisLines).toBeDefined();
    expect(events("reply_declined")).toEqual([{ why: "empty", category: null }]);
  });

  describe("under 18 (rail 15)", () => {
    const signedIn = () => {
      vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
      vi.mocked(getProfile).mockResolvedValue({
        id: "u1",
        email: "lea@example.com",
        name: null,
        country: "DE",
        gender: null,
        style: {},
        remember_chats: true,
        use_assessment: false,
        consent_at: "2026-11-18T10:00:00Z",
        consent_version: "mira-2026-11-18",
      } as never);
    };
    const saysMinor = (text = "I can only talk about this with adults.\n[[MINOR]]") =>
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text, refused: false });

    it("answers with message G and marks this browser, then never asks the model again", async () => {
      saysMinor();
      const body = await (
        await post({ message: "im 15 btw", consent: true, history: openChat })
      ).json();
      expect(body).toMatchObject({ reply: miraConfig.minorMessage, minor: true, crisis: false });
      expect(body.crisisLines).toBeUndefined();
      expect(jar.set).toHaveBeenCalledWith(
        "mira_minor",
        "1",
        expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 31_536_000 })
      );
      expect(events("minor_stop")).toEqual([{ signedIn: false }]);
      expect(events("crisis_shown")).toEqual([]);
      // From then on: message G without the model, even past the free conversations.
      vi.mocked(askModel).mockClear();
      limitHit("mira-anon-chats");
      const again = await (await post({ message: "hello?", consent: true })).json();
      expect(again).toMatchObject({ reply: miraConfig.minorMessage, minor: true });
      expect(askModel).not.toHaveBeenCalled();
    });

    it("still gives a crisis message the crisis reply and the lines", async () => {
      cookieJar.set("mira_minor", "1");
      const body = await (
        await post(
          { message: "I want to kill myself", consent: true },
          { "x-vercel-ip-country": "DE" }
        )
      ).json();
      expect(body.reply).toBe(miraConfig.crisisMessage);
      expect(body.crisisLines.code).toBe("DE");
      expect(askModel).not.toHaveBeenCalled();
    });

    it("marks the account, turns its nudges off and deletes its chats, on every device after", async () => {
      signedIn();
      saysMinor();
      vi.mocked(ownsChat).mockResolvedValueOnce(true); // the chat it was in goes too
      const body = await (
        await post({
          message: "im 16",
          consent: true,
          chatId: "6f2c4a1e-1111-4222-8333-944455556666",
        })
      ).json();
      expect(body).toMatchObject({ reply: miraConfig.minorMessage, minor: true, chatId: null });
      expect(updateProfile).toHaveBeenCalledWith("u1", {
        minor_at: expect.any(String),
        nudges_on: false,
        remember_chats: false,
        // Settings' choices (21 Nov 2026).
        reply_language: null,
        theme: null,
        text_size: null,
      });
      expect(deleteChats).toHaveBeenCalledWith("u1");
      // …and its self-check results: health data a minor's account must not keep.
      expect(supabaseFetch).toHaveBeenCalledWith("/rest/v1/mira_check?user_id=eq.u1", {
        method: "DELETE",
      });
      expect(addMessages).not.toHaveBeenCalled();
      expect(events("minor_stop")).toEqual([{ signedIn: true }]);
      // Another browser, without the cookie: the account's mark stops it, before any limit.
      cookieJar.clear();
      vi.mocked(askModel).mockClear();
      vi.mocked(supabaseFetch).mockImplementation(
        async () => new Response(JSON.stringify([{ id: "u1" }]))
      );
      limitHit("mira-daily");
      const again = await (await post({ message: "hi", consent: true })).json();
      expect(again).toMatchObject({ reply: miraConfig.minorMessage, minor: true });
      expect(askModel).not.toHaveBeenCalled();
      expect(String(vi.mocked(supabaseFetch).mock.calls.at(-1)![0])).toContain(
        "id=eq.u1&minor_at=not.is.null"
      );
    });

    it("answers with an error, never the model, when the account's mark can't be read", async () => {
      signedIn();
      vi.mocked(supabaseFetch).mockImplementation(async () => new Response("{}", { status: 500 }));
      const res = await post({ message: "hi", consent: true });
      expect(res.status).toBe(500);
      expect(askModel).not.toHaveBeenCalled();
    });

    it("gives the crisis reply and lines when the model also sees danger, and still stops", async () => {
      saysMinor("Please call your local emergency number now.\n[[MINOR]]\n[[CRISIS]]");
      const body = await (
        await post(
          { message: "im 15 and everything feels dark", consent: true, history: openChat },
          { "x-vercel-ip-country": "GB" }
        )
      ).json();
      expect(body).toMatchObject({
        reply: "Please call your local emergency number now.",
        crisis: true,
        minor: true,
      });
      expect(body.crisisLines.code).toBe("GB");
      expect(events("crisis_shown")).toHaveLength(1);
      expect(events("minor_stop")).toHaveLength(1);
      expect(cookieJar.get("mira_minor")).toBe("1");
    });
  });

  // Eman, 24 Nov 2026: a signed-out chat is kept too, under the browser's id, so the team can
  // read what was asked and answered (a signed-out demo's poor answer couldn't be looked at).
  describe("signed-out chats are kept", () => {
    const BROWSER = { anonId: "anon_test_123456789", consentVersion: CONSENT_VERSION };
    const KEPT = "9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
    const NEUTRAL = /^Chat on \d{1,2} [A-Z][a-z]{2}$/;
    const agreed = { consent: true, consentVersion: CONSENT_VERSION };
    const kept = () => vi.mocked(keepAnonExchange).mock.calls;

    it("keeps the exchange under the browser's id, with the consent it was kept under", async () => {
      const body = await (await post({ message: "I hide during sex", ...agreed })).json();
      expect(kept()).toEqual([
        [
          BROWSER,
          undefined,
          "I hide during sex",
          [
            { role: "user", content: "I hide during sex" },
            { role: "assistant", content: "That makes sense.", sources: [], ask: null, goal: null },
            // As the browser shows it: free messages left, so the intake invitation follows.
            { role: "assistant", content: miraConfig.intakeInvitation },
          ],
        ],
      ]);
      expect(body).toMatchObject({ reply: "That makes sense.", anonChat: KEPT, chatId: null });
      // Never as an account's chat.
      expect(createChat).not.toHaveBeenCalled();
      expect(addMessages).not.toHaveBeenCalled();
    });

    it("goes on in the chat the browser sends back", async () => {
      await post({ message: "and then?", ...agreed, history: openChat, anonChat: KEPT });
      expect(kept()[0]![1]).toBe(KEPT);
    });

    it("keeps a spoken turn's words like typed ones, without a voice session (an account's)", async () => {
      const session = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
      await post({ message: "I hide during sex", ...agreed, voice: { session } });
      for (const m of kept()[0]![3]) expect(m.voiceSession).toBeUndefined();
    });

    it("keeps nothing under an older consent, or without the version", async () => {
      for (const body of [
        { message: "hi", consent: true },
        { message: "hi", consent: true, consentVersion: "mira-2026-11-21-2" },
        { message: "I want to kill myself", consent: true, consentVersion: "mira-2026-11-21-2" },
      ]) {
        const res = await (await post(body)).json();
        expect(res.anonChat).toBeUndefined();
      }
      expect(keepAnonExchange).not.toHaveBeenCalled();
      expect(CONSENT_VERSION).not.toBe("mira-2026-11-21-2"); // the tick now names keeping it
    });

    it("keeps a crisis exchange too, named by its date, even past the free message", async () => {
      limitHit("mira-anon-messages");
      const body = await (
        await post({ message: "I want to kill myself", ...agreed, anonChat: KEPT })
      ).json();
      expect(body).toMatchObject({ reply: miraConfig.crisisMessage, anonChat: KEPT });
      expect(kept()).toEqual([
        [
          BROWSER,
          KEPT,
          expect.stringMatching(NEUTRAL),
          [
            { role: "user", content: "I want to kill myself" },
            { role: "assistant", content: miraConfig.crisisMessage },
          ],
        ],
      ]);
    });

    it("names a new chat by its date when its first reply brought the support lines", async () => {
      vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text: "", refused: true });
      await post({ message: "something happened to me", ...agreed });
      expect(kept()[0]![2]).toMatch(NEUTRAL);
    });

    it("keeps nothing a gated message carried: it wasn't sent to Mira", async () => {
      limitHit("mira-anon-messages");
      expect(await (await post({ message: "and then?", ...agreed })).json()).toEqual({
        gate: true,
        freeLeft: 0,
      });
      expect(keepAnonExchange).not.toHaveBeenCalled();
    });

    it("still answers when the exchange can't be kept", async () => {
      vi.mocked(keepAnonExchange).mockRejectedValueOnce(new Error("down"));
      const res = await post({ message: "I hide during sex", ...agreed });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.reply).toBe("That makes sense.");
      expect(body.anonChat).toBeUndefined();
      vi.mocked(keepAnonExchange).mockRejectedValueOnce(new Error("down"));
      const crisis = await (await post({ message: "I want to kill myself", ...agreed })).json();
      expect(crisis.reply).toBe(miraConfig.crisisMessage);
    });

    it("keeps nothing from a browser stopped as under 18, crisis messages included", async () => {
      cookieJar.set("mira_minor", "1");
      await post({ message: "hello?", ...agreed });
      await post({ message: "I want to kill myself", ...agreed });
      expect(keepAnonExchange).not.toHaveBeenCalled();
    });

    it("an under-18 stop keeps nothing of the exchange and deletes what the browser had", async () => {
      cookieJar.set("mira_anon", BROWSER.anonId);
      vi.mocked(askModel).mockResolvedValueOnce({
        ok: true,
        text: "I can only talk about this with adults.\n[[MINOR]]",
        refused: false,
      });
      const body = await (await post({ message: "im 15", ...agreed, anonChat: KEPT })).json();
      expect(body).toMatchObject({ minor: true });
      expect(body.anonChat).toBeUndefined();
      expect(keepAnonExchange).not.toHaveBeenCalled();
      expect(deleteAnonChats).toHaveBeenCalledWith(BROWSER.anonId);
    });

    it("never keeps a signed-in message under a browser id", async () => {
      vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
      vi.mocked(getProfile).mockResolvedValue({
        id: "u1",
        email: "lea@example.com",
        style: {},
        remember_chats: false,
        use_assessment: false,
      } as never);
      await post({ message: "hi", ...agreed, anonChat: KEPT });
      await post({ message: "I want to kill myself", ...agreed, anonChat: KEPT });
      expect(keepAnonExchange).not.toHaveBeenCalled();
    });
  });
});

/** "Delete this chat" without an account (24 Nov 2026). */
describe("DELETE /api/mira/chat", () => {
  const remove = () =>
    DELETE(
      new Request("http://localhost/api/mira/chat", {
        method: "DELETE",
        headers: { "x-csrf-token": "t" },
      })
    );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 9,
      resetAt: new Date(),
    });
    vi.mocked(knownAnonId).mockResolvedValue("anon_test_123456789");
    vi.mocked(deleteAnonChats).mockResolvedValue(2);
  });

  it("deletes every chat Mira kept from this browser, counted without an id or words", async () => {
    const res = await remove();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(deleteAnonChats).toHaveBeenCalledWith("anon_test_123456789");
    expect(logMiraEvent).toHaveBeenCalledWith("chat_deleted", { anonId: "anon_test_123456789" });
  });

  it("answers 404 when this browser kept none or has no id, and never makes one", async () => {
    vi.mocked(deleteAnonChats).mockResolvedValueOnce(0);
    expect((await remove()).status).toBe(404);
    vi.mocked(knownAnonId).mockResolvedValueOnce(null);
    expect((await remove()).status).toBe(404);
    expect(deleteAnonChats).toHaveBeenCalledTimes(1);
    expect(anonId).not.toHaveBeenCalled();
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("needs the CSRF token and a calm pace, and says so when the delete fails", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await remove()).status).toBe(403);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await remove()).status).toBe(429);
    expect(deleteAnonChats).not.toHaveBeenCalled();
    vi.mocked(deleteAnonChats).mockRejectedValueOnce(new Error("down"));
    const failed = await remove();
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Unable to delete this chat." });
  });
});

describe("cleanFollowUps: what the person might say next", () => {
  it("keeps up to three plain lines, each once, never crisis words", () => {
    expect(
      cleanFollowUps(
        '1. "Like what?"\n- Show me one\n• like what?\nI want to kill myself\nOne more\nAnd another'
      )
    ).toEqual(["Like what?", "Show me one", "One more"]);
    expect(cleanFollowUps("")).toEqual([]);
  });
});

describe("cleanTitle: Mira's names for chats", () => {
  it("keeps one plain line of 1 to 8 words with its apostrophes, and drops what wraps it", () => {
    expect(cleanTitle('Title: "Feeling like I don\'t belong."')).toBe(
      "Feeling like I don't belong"
    );
    expect(cleanTitle("**body image at the gym**\nmore text")).toBe("Body image at the gym");
    expect(cleanTitle("“Comparing myself to others”")).toBe("Comparing myself to others");
    // Title Case becomes sentence case; an acronym, or a German noun pair, stays as it is.
    expect(cleanTitle("Gym Body Comparison Struggles")).toBe("Gym body comparison struggles");
    expect(cleanTitle("Gym BMI Worries")).toBe("Gym BMI Worries");
    expect(cleanTitle("Körperbild Vergleich")).toBe("Körperbild Vergleich");
  });

  it("gives no name for nothing, one too long, or crisis words", () => {
    expect(cleanTitle("")).toBeNull();
    expect(cleanTitle('""')).toBeNull();
    expect(cleanTitle("one two three four five six seven eight nine")).toBeNull();
    expect(cleanTitle("I want to kill myself")).toBeNull();
  });
});
