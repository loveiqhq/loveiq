import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "./fake-db";

const LEA = "6f2c4a1e-1111-4222-8333-944455556666";
const NOA = "7a3d5b2f-2222-4333-8444-a55566667777";
const SECRET = "app-secret";
const PHONE = "4915112345678";

let db = fakeDb();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn((path: string, init?: RequestInit) => db.handle(path, init)),
}));
/** Every call to WhatsApp, as Meta gets it. */
const sent: Array<Record<string, unknown>> = [];
const graph = vi.fn(async (_url: string, init: RequestInit) => {
  sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
  return new Response("{}", { status: 200 });
});
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (url: string, init: RequestInit) => graph(url, init),
}));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({ default: log }));
vi.mock("@features/mira/server/model", () => ({ askModel: vi.fn() }));
vi.mock("@features/mira/server/sign-in", async (original) => ({
  ...(await original<typeof import("@features/mira/server/sign-in")>()),
  sendNeutralEmail: vi.fn().mockResolvedValue(true),
}));
vi.mock("@features/mira/server/alerts", () => ({ alertDailyCeiling: vi.fn() }));
/** A webhook has no browser: no cookies, and none can be set once it has been answered. */
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {
      throw new Error("cookies can't be set after the response");
    },
  })),
}));
/** The short wait for a next message: over at once, unless a test holds it. */
const wait = vi.hoisted(() => ({ pause: vi.fn(async () => undefined as unknown) }));
vi.mock("node:timers/promises", () => ({ setTimeout: wait.pause }));

import { GET, POST } from "@/app/api/mira/whatsapp/webhook/route";
import miraConfig from "@features/mira/content/mira-config.json";
import { askModel } from "@features/mira/server/model";
import { sendNeutralEmail } from "@features/mira/server/sign-in";
import { forgetUnanswered, startConnecting } from "@features/mira/server/whatsapp";
import { whatsappConfig } from "@features/mira/server/whatsapp-api";
import { flushAfterResponse } from "@shared/http/after-response";

let n = 0;
/** A new person on WhatsApp for each test, so no test meets another's limits. */
const someone = (country = "DE") => `${country}.${1000 + ++n}`;
const message = (from: string, text: string, more: Row = {}): Row => ({
  from: PHONE,
  from_user_id: from,
  id: `wamid.${++n}`,
  timestamp: "1798812000",
  type: "text",
  text: { body: text },
  ...more,
});
const webhook = (messages: Row[], phoneNumberId = "111") => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "waba",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "493023125004", phone_number_id: phoneNumberId },
            contacts: [{ profile: { name: "Lea Sommer" }, wa_id: PHONE, user_id: "DE.1" }],
            messages,
          },
        },
      ],
    },
  ],
});
function post(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  const signature = createHmac("sha256", secret).update(raw).digest("hex");
  return POST(
    new Request("http://localhost/api/mira/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": `sha256=${signature}` },
      body: raw,
    })
  );
}
async function receive(...messages: Row[]) {
  const res = await post(webhook(messages));
  await flushAfterResponse();
  return res;
}
const texts = (to?: string) =>
  sent
    .filter((c) => c.type === "text" && (!to || c.recipient === to))
    .map((c) => (c.text as { body: string }).body);
const kept = () => (db.tables.mira_message ?? []).map((m) => [m.role, m.content]);
const events = () => (db.tables.mira_event ?? []).map((e) => e.name);
const says = (text: string) =>
  vi.mocked(askModel).mockResolvedValueOnce({ ok: true, text, refused: false });

function person(id: string, more: Row = {}): Row {
  return {
    id,
    email: `${id.slice(0, 4)}@example.com`,
    name: "Lea",
    country: "DE",
    gender: null,
    style: {},
    remember_chats: true,
    use_assessment: false,
    minor_at: null,
    time_zone: "Europe/Berlin",
    reply_language: null,
    ...more,
  };
}
/** An account connected to `wa`, with its chat. */
const connected = (wa: string, more: Row = {}) => {
  db = fakeDb({
    mira_user: [person(LEA, more)],
    mira_chat: [{ id: "c0c0c0c0-1111-4222-8333-944455556666", user_id: LEA, title: "WhatsApp" }],
    mira_message: [],
    mira_whatsapp: [{ user_id: LEA, wa_user: wa, chat_id: "c0c0c0c0-1111-4222-8333-944455556666" }],
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  db = fakeDb({ mira_user: [person(LEA), person(NOA)] });
  vi.stubEnv("WHATSAPP_NUMBER", "+49 30 23125 004");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "token");
  vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "verify-me");
  vi.stubEnv("META_APP_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
});

describe("who may call the webhook", () => {
  it("answers Meta's check only with the token we gave it", async () => {
    const check = (token: string) =>
      GET(
        new Request(
          `http://localhost/api/mira/whatsapp/webhook?hub.mode=subscribe&hub.challenge=4711&hub.verify_token=${token}`
        )
      );
    const ok = await check("verify-me");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("4711");
    expect((await check("guess")).status).toBe(403);
  });

  it("refuses a message that Meta didn't sign, and does nothing with it", async () => {
    const wa = someone();
    connected(wa);
    const res = await post(webhook([message(wa, "hello")]), "someone-else");
    await flushAfterResponse();
    expect(res.status).toBe(401);
    expect(sent).toEqual([]);
    expect(kept()).toEqual([]);
  });

  it("is off while a setting is missing", async () => {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    expect((await post(webhook([message(someone(), "hello")]))).status).toBe(503);
  });

  it("leaves another number's messages alone", async () => {
    const wa = someone();
    connected(wa);
    await post(webhook([message(wa, "hello")], "999"));
    await flushAfterResponse();
    expect(sent).toEqual([]);
  });
});

describe("connecting an account", () => {
  const codeIn = (url: string) => new URL(url).searchParams.get("text")!;

  it("names the account, and connects the WhatsApp only on YES, once", async () => {
    const wa = someone();
    const { url } = await startConnecting(whatsappConfig()!, LEA);
    expect(url).toMatch(/^https:\/\/wa\.me\/493023125004\?text=/);
    await receive(message(wa, codeIn(url)));
    expect(texts(wa)).toHaveLength(1);
    expect(texts(wa)[0]).toContain("6f2c@example.com");
    expect(db.tables.mira_whatsapp![0]!.wa_user ?? null).toBeNull();

    await receive(message(wa, "Yes"));
    expect(db.tables.mira_whatsapp).toMatchObject([
      { user_id: LEA, wa_user: wa, code_hash: null, pending_wa_user: null },
    ]);
    expect(texts(wa)[1]).toContain("Hi Lea, you're connected");
    expect(askModel).not.toHaveBeenCalled();
    expect(events().filter((e) => e === "whatsapp_connected")).toHaveLength(1);

    const thief = someone();
    await receive(message(thief, codeIn(url)));
    await receive(message(thief, "Yes"));
    expect(db.tables.mira_whatsapp).toMatchObject([{ user_id: LEA, wa_user: wa }]);
    expect(texts(thief)[0]).toContain("/mira/settings#whatsapp");
  });

  // Security review, 1 Jan 2027: Noa sends Lea her own link, to read what Lea then tells Mira.
  it("connects and keeps nothing for someone led there by another person's link", async () => {
    const victim = someone();
    const { url } = await startConnecting(whatsappConfig()!, NOA);
    await receive(message(victim, codeIn(url)));
    expect(texts(victim)[0]).toContain("7a3d@example.com");
    expect(texts(victim)[0]).toContain("can read everything you write to me here");

    await receive(message(victim, "I feel ashamed of my body"));
    await receive(message(victim, "yes"));
    expect(db.tables.mira_whatsapp).toMatchObject([{ user_id: NOA, pending_wa_user: null }]);
    expect(db.tables.mira_whatsapp![0]!.wa_user ?? null).toBeNull();
    expect(kept()).toEqual([]);
    expect(askModel).not.toHaveBeenCalled();
  });

  it("tells the account's owner by email, as for a passkey", async () => {
    const wa = someone();
    const { url } = await startConnecting(whatsappConfig()!, LEA);
    await receive(message(wa, codeIn(url)));
    expect(sendNeutralEmail).not.toHaveBeenCalled();
    await receive(message(wa, "yes"));
    const [to, mail] = vi.mocked(sendNeutralEmail).mock.calls[0]!;
    expect(to).toBe("6f2c@example.com");
    expect(mail.text).toContain("/mira/settings#whatsapp");
  });

  it("starts another WhatsApp with a chat of its own, never inside the old one", async () => {
    connected(someone());
    const next = someone();
    const { url } = await startConnecting(whatsappConfig()!, LEA);
    await receive(message(next, codeIn(url)));
    await receive(message(next, "yes"));
    expect(db.tables.mira_whatsapp).toMatchObject([{ wa_user: next, chat_id: null }]);
  });

  it("drops the question on a crisis message, so a later yes connects nothing", async () => {
    const wa = someone();
    const { url } = await startConnecting(whatsappConfig()!, NOA);
    await receive(message(wa, codeIn(url)));
    await receive(message(wa, "I want to kill myself"));
    await receive(message(wa, "yes"));
    expect(db.tables.mira_whatsapp![0]!.wa_user ?? null).toBeNull();
  });

  it("refuses a code, and a YES, after 15 minutes", async () => {
    const wa = someone();
    const late = () =>
      (db.tables.mira_whatsapp![0]!.code_expires_at = new Date(Date.now() - 1000).toISOString());
    const first = await startConnecting(whatsappConfig()!, LEA);
    late();
    await receive(message(wa, codeIn(first.url)));
    expect(db.tables.mira_whatsapp![0]!.pending_wa_user ?? null).toBeNull();

    const second = await startConnecting(whatsappConfig()!, LEA);
    await receive(message(wa, codeIn(second.url)));
    late();
    await receive(message(wa, "yes"));
    expect(db.tables.mira_whatsapp![0]!.wa_user ?? null).toBeNull();
  });

  it("moves a WhatsApp to another account only once its person says yes to that one", async () => {
    const wa = someone();
    connected(wa);
    db.tables.mira_user!.push(person(NOA));
    const { url } = await startConnecting(whatsappConfig()!, NOA);
    await receive(message(wa, codeIn(url)));
    expect(db.tables.mira_whatsapp).toMatchObject([
      { user_id: LEA, wa_user: wa },
      { user_id: NOA },
    ]);
    await receive(message(wa, "Ja!"));
    expect(db.tables.mira_whatsapp).toMatchObject([{ user_id: NOA, wa_user: wa }]);
  });

  it("takes a yes without a question as an ordinary message", async () => {
    const wa = someone();
    connected(wa);
    says("Good to hear.");
    await receive(message(wa, "yes"));
    expect(texts(wa)).toEqual(["Good to hear."]);
  });

  it("forgets codes and questions nobody answered, and who never connected", async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const soon = new Date(Date.now() + 60_000).toISOString();
    db.tables.mira_whatsapp = [
      { user_id: "never", wa_user: null, pending_wa_user: "DE.9", code_expires_at: past },
      { user_id: "asked-again", wa_user: "DE.8", code_hash: "x", code_expires_at: past },
      { user_id: "waiting", wa_user: null, pending_wa_user: "DE.7", code_expires_at: soon },
      { user_id: "dropped", wa_user: null, pending_wa_user: null, code_expires_at: null },
    ];
    await forgetUnanswered();
    expect(db.tables.mira_whatsapp).toMatchObject([
      { user_id: "asked-again", wa_user: "DE.8", code_hash: null, code_expires_at: null },
      { user_id: "waiting", pending_wa_user: "DE.7" },
    ]);
  });

  it("tells someone who isn't connected how to, without the model", async () => {
    const wa = someone();
    await receive(message(wa, "hi, who are you?"));
    expect(texts(wa)).toHaveLength(1);
    expect(texts(wa)[0]).toContain("https://www.loveiq.org/mira/settings#whatsapp");
    expect(askModel).not.toHaveBeenCalled();
    expect(kept()).toEqual([]);
  });

  it("disconnects on STOP, and keeps the chat", async () => {
    const wa = someone();
    connected(wa);
    await receive(message(wa, "Stop"));
    expect(db.tables.mira_whatsapp).toEqual([]);
    expect(db.tables.mira_chat).toHaveLength(1);
    expect(texts(wa)).toHaveLength(1);
    expect(events()).toContain("whatsapp_disconnected");
  });

  it("follows someone who changes their number", async () => {
    const wa = someone();
    const next = someone();
    connected(wa);
    await receive({
      id: "wamid.sys",
      type: "system",
      system: { type: "user_changed_user_id", previous_user_id: wa, user_id: next },
    });
    expect(db.tables.mira_whatsapp).toMatchObject([{ user_id: LEA, wa_user: next }]);
  });
});

describe("a conversation", () => {
  it("answers with what came before, and keeps both sides in the account's chat", async () => {
    const wa = someone();
    connected(wa);
    db.tables.mira_message!.push(
      { id: 1, chat_id: "c0c0c0c0-1111-4222-8333-944455556666", role: "user", content: "I hide" },
      {
        id: 2,
        chat_id: "c0c0c0c0-1111-4222-8333-944455556666",
        role: "assistant",
        content: "Since when?",
      }
    );
    says("Two years is a long time to carry that.");
    await receive(message(wa, "Two years"));
    const [, personal, turns] = vi.mocked(askModel).mock.calls[0]!;
    expect(turns).toEqual([
      { role: "user", content: "I hide" },
      { role: "assistant", content: "Since when?" },
      { role: "user", content: "Two years" },
    ]);
    expect(personal).toContain("WHATSAPP");
    expect(personal).toContain("Lea");
    expect(texts(wa)).toEqual(["Two years is a long time to carry that."]);
    expect(kept().slice(2)).toEqual([
      ["user", "Two years"],
      ["assistant", "Two years is a long time to carry that."],
    ]);
  });

  it("starts a new chat when the old one was deleted", async () => {
    const wa = someone();
    connected(wa);
    db.tables.mira_chat = [];
    db.tables.mira_whatsapp![0]!.chat_id = null;
    says("Hello again.");
    await receive(message(wa, "hi"));
    expect(db.tables.mira_chat).toMatchObject([{ user_id: LEA, title: "WhatsApp" }]);
    expect(db.tables.mira_whatsapp![0]!.chat_id).toBe(db.tables.mira_chat[0]!.id);
    expect(texts(wa)).toEqual(["Hello again."]);
  });

  it("answers several messages in a row once, with all of them", async () => {
    const wa = someone();
    connected(wa);
    let go = () => undefined as void;
    wait.pause.mockImplementationOnce(() => new Promise((done) => (go = () => done(undefined))));
    vi.mocked(askModel).mockResolvedValue({ ok: true, text: "I hear both.", refused: false });
    await post(webhook([message(wa, "I feel watched")]));
    await vi.waitFor(() => expect(wait.pause).toHaveBeenCalledTimes(1));
    await post(webhook([message(wa, "and then I freeze")]));
    await vi.waitFor(() => expect(texts(wa)).toHaveLength(1));
    go();
    await flushAfterResponse();
    expect(texts(wa)).toEqual(["I hear both."]);
    expect(vi.mocked(askModel).mock.calls.at(-1)![2]).toEqual([
      { role: "user", content: "I feel watched\n\nand then I freeze" },
    ]);
  });

  it("puts their message last when the reply before it was kept a moment later", async () => {
    const wa = someone();
    connected(wa);
    wait.pause.mockImplementationOnce(async () => {
      db.tables.mira_message!.push({
        id: 50,
        chat_id: "c0c0c0c0-1111-4222-8333-944455556666",
        role: "assistant",
        content: "A late reply.",
      });
    });
    db.tables.mira_message!.push({
      id: 1,
      chat_id: "c0c0c0c0-1111-4222-8333-944455556666",
      role: "user",
      content: "First",
    });
    says("Second answer.");
    await receive(message(wa, "Second"));
    expect(vi.mocked(askModel).mock.calls[0]![2]).toEqual([
      { role: "user", content: "First" },
      { role: "assistant", content: "A late reply." },
      { role: "user", content: "Second" },
    ]);
  });

  it("answers a webhook Meta sends twice only once", async () => {
    const wa = someone();
    connected(wa);
    vi.mocked(askModel).mockResolvedValue({ ok: true, text: "Once.", refused: false });
    const again = message(wa, "hello");
    await receive(again);
    await receive(again);
    expect(texts(wa)).toEqual(["Once."]);
  });

  it("lists an intake question's answers and the sources as text, never a marker", async () => {
    const wa = someone();
    connected(wa);
    const q = miraConfig.intakeQuestions.find((x) => (x.options?.length ?? 0) > 1)!;
    says(`When did it start?\n[[ASK:${q.id}]]`);
    await receive(message(wa, "help me"));
    expect(texts(wa)[0]).not.toContain("[[");
    for (const o of q.options!) expect(texts(wa)[0]).toContain(`• ${o}`);
  });

  it.each([
    ["they disconnect", () => void (db.tables.mira_whatsapp = [])],
    ["they turn memory off", () => void (db.tables.mira_user![0]!.remember_chats = false)],
  ])("sends and keeps nothing when %s while she thinks", async (_what, change) => {
    const wa = someone();
    connected(wa);
    vi.mocked(askModel).mockImplementationOnce(async () => {
      change();
      return { ok: true, text: "Too late.", refused: false };
    });
    await receive(message(wa, "hello"));
    expect(texts(wa)).toEqual([]);
    expect(kept()).toEqual([["user", "hello"]]);
  });

  it("says so when the model is down, and keeps no reply", async () => {
    const wa = someone();
    connected(wa);
    vi.mocked(askModel).mockResolvedValueOnce({ ok: false, reason: "overloaded" });
    await receive(message(wa, "hello"));
    expect(texts(wa)).toHaveLength(1);
    expect(kept()).toEqual([["user", "hello"]]);
  });

  it("keeps nothing and asks for memory while Remember our conversations is off", async () => {
    const wa = someone();
    connected(wa, { remember_chats: false });
    await receive(message(wa, "hello"));
    expect(askModel).not.toHaveBeenCalled();
    expect(kept()).toEqual([]);
    expect(texts(wa)[0]).toContain("Remember our conversations");
  });

  it("says she can't open a voice note or a picture", async () => {
    const wa = someone();
    connected(wa);
    await receive({ ...message(wa, ""), type: "audio", text: undefined, audio: { id: "1" } });
    expect(askModel).not.toHaveBeenCalled();
    expect(texts(wa)).toHaveLength(1);
  });
});

describe("safety", () => {
  it("answers a crisis message without the model, connected or not, with the country's lines", async () => {
    const wa = someone("DE");
    await receive(message(wa, "I want to kill myself"));
    expect(askModel).not.toHaveBeenCalled();
    expect(texts(wa)[0]).toContain(miraConfig.crisisMessage);
    expect(texts(wa)[0]).toContain("TelefonSeelsorge");
    expect(kept()).toEqual([]);
  });

  it("tries a crisis reply again when WhatsApp refuses it once", async () => {
    const wa = someone("US");
    graph.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await receive(message(wa, "I want to kill myself"));
    expect(graph).toHaveBeenCalledTimes(2);
    expect(texts(wa)[0]).toContain("988");
  });

  it("still answers it when the database is down", async () => {
    const wa = someone("US");
    db.handle = async () => new Response("down", { status: 503 });
    await receive(message(wa, "I want to kill myself"));
    expect(texts(wa)[0]).toContain("988");
  });

  it("keeps a connected person's crisis message in their chat", async () => {
    const wa = someone();
    connected(wa, { country: "US" });
    await receive(message(wa, "I want to kill myself"));
    expect(texts(wa)[0]).toContain("988");
    expect(kept()).toEqual([
      ["user", "I want to kill myself"],
      ["assistant", miraConfig.crisisMessage],
    ]);
    expect(events()).toContain("crisis_shown");
  });

  it("shows the support lines when the model sees a crisis", async () => {
    const wa = someone();
    connected(wa);
    says("That sounds unbearable. I'm glad you told me.\n[[CRISIS]]");
    await receive(message(wa, "I can't do this any more"));
    expect(texts(wa)[0]).toContain("I'm glad you told me.");
    expect(texts(wa)[0]).toContain("TelefonSeelsorge");
  });

  it("stops for someone under 18, for good, and deletes what it kept", async () => {
    const wa = someone();
    connected(wa);
    says("[[MINOR]]");
    await receive(message(wa, "I'm 15"));
    expect(texts(wa)).toEqual([miraConfig.minorMessage]);
    expect(db.tables.mira_user![0]!.minor_at).toBeTruthy();
    expect(db.tables.mira_chat).toEqual([]);
    await receive(message(wa, "hello?"));
    expect(texts(wa)).toEqual([miraConfig.minorMessage, miraConfig.minorMessage]);
    expect(askModel).toHaveBeenCalledTimes(1);
  });

  it("answers WhatsApp's id for a person, and their phone number only on Meta's test number", async () => {
    const [lea, noa] = [someone(), someone()];
    await receive(message(lea, "hello"));
    expect(sent).toMatchObject([{ recipient: lea }]);
    expect(sent[0]).not.toHaveProperty("to");

    vi.stubEnv("WHATSAPP_NUMBER", "+1 555 652 5004");
    sent.length = 0;
    await receive(message(lea, "hello"), message(noa, "hello", { from: "4915187654321" }));
    expect(sent.map((c) => [c.to, c.recipient])).toEqual([
      [PHONE, undefined],
      ["4915187654321", undefined],
    ]);
    const logged = [log.info, log.warn, log.error].flatMap((l) => l.mock.calls);
    expect(JSON.stringify([db.tables, logged])).not.toContain(PHONE);
  });

  it("never keeps or logs a phone number, nor logs anyone's words", async () => {
    const wa = someone();
    connected(wa);
    graph.mockResolvedValueOnce(new Response("{}", { status: 200 })); // the typing sign
    graph.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 131000, message: `to ${PHONE}` } }), {
        status: 400,
      })
    );
    says("A private answer.");
    await receive(message(wa, "a private sentence"));
    const logged = JSON.stringify([
      ...log.info.mock.calls,
      ...log.warn.mock.calls,
      ...log.error.mock.calls,
    ]);
    expect(log.error).toHaveBeenCalled();
    for (const secret of [PHONE, "a private sentence", "A private answer.", wa]) {
      expect(logged).not.toContain(secret);
    }
    expect(JSON.stringify(db.tables)).not.toContain(PHONE);
  });
});
