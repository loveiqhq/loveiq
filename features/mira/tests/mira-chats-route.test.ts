import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/mira/server/session", () => ({ getMiraAccount: vi.fn() }));
vi.mock("@features/mira/server/store", () => ({
  deleteChat: vi.fn(),
  getMessages: vi.fn().mockResolvedValue([]),
  goalTexts: vi.fn().mockResolvedValue([]),
  logMiraEvent: vi.fn(),
  ownsChat: vi.fn(),
  renameChat: vi.fn(),
  searchMessages: vi.fn(),
}));

import { DELETE, GET, PATCH } from "@/app/api/mira/chats/[id]/route";
import { GET as SEARCH } from "@/app/api/mira/chats/search/route";
import { getMiraAccount } from "@features/mira/server/session";
import {
  deleteChat,
  getMessages,
  goalTexts,
  logMiraEvent,
  ownsChat,
  renameChat,
  searchMessages,
} from "@features/mira/server/store";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

const CHAT = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b";
const LEA = { id: "6f2c4a1e-1111-4222-8333-944455556666", email: "lea@example.com" };
const remove = () =>
  DELETE(new Request(`http://localhost/api/mira/chats/${CHAT}`, { method: "DELETE" }), {
    params: Promise.resolve({ id: CHAT }),
  });

/** Round-2 audit CHAT-29, lead decision 4: DELETE /api/mira/chats/[id]. */
describe("DELETE /api/mira/chats/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(getMiraAccount).mockResolvedValue(LEA as never);
    vi.mocked(deleteChat).mockResolvedValue(true);
  });

  it("deletes the account's own chat, and counts it without any words", async () => {
    const res = await remove();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(deleteChat).toHaveBeenCalledWith(LEA.id, CHAT);
    expect(logMiraEvent).toHaveBeenCalledWith("chat_deleted", { userId: LEA.id });
  });

  it("answers 404 for a chat that isn't theirs (or is gone), and deletes nothing else", async () => {
    vi.mocked(deleteChat).mockResolvedValue(false);
    expect((await remove()).status).toBe(404);
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("needs the CSRF token, a sign-in and a calm pace", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await remove()).status).toBe(403);
    vi.mocked(getMiraAccount).mockResolvedValueOnce(null);
    expect((await remove()).status).toBe(401);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await remove()).status).toBe(429);
    expect(deleteChat).not.toHaveBeenCalled();
  });

  it("says so when the delete fails", async () => {
    vi.mocked(deleteChat).mockRejectedValueOnce(new Error("down"));
    const res = await remove();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to delete this chat." });
  });
});

// Round-2 audit CHAT-9, lead decision 3: a reopened chat shows Mira's goal offers again.
describe("GET /api/mira/chats/[id]", () => {
  const open = () =>
    GET(new Request(`http://localhost/api/mira/chats/${CHAT}`), {
      params: Promise.resolve({ id: CHAT }),
    });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMiraAccount).mockResolvedValue(LEA as never);
    vi.mocked(ownsChat).mockResolvedValue(true);
  });

  it("returns the goal offers with the messages, and which of them are among the goals", async () => {
    const messages = [
      { id: 1, role: "assistant", content: "Try this.", goal: "Leave one soft light on" },
      { id: 2, role: "assistant", content: "Or this.", goal: "Write one kind line" },
      { id: 3, role: "user", content: "ok", goal: null },
    ];
    vi.mocked(getMessages).mockResolvedValue(messages as never);
    vi.mocked(goalTexts).mockResolvedValue(["Write one kind line", "Something older"]);
    const body = await (await open()).json();
    expect(body.messages).toEqual(messages);
    expect(body.added).toEqual(["Write one kind line"]);
    expect(goalTexts).toHaveBeenCalledWith(LEA.id);
  });

  it("reads no goals for a chat without an offer, and still opens when they can't be read", async () => {
    vi.mocked(getMessages).mockResolvedValue([{ id: 1, role: "user", content: "hi" }] as never);
    expect((await (await open()).json()).added).toEqual([]);
    expect(goalTexts).not.toHaveBeenCalled();
    vi.mocked(getMessages).mockResolvedValue([
      { id: 1, role: "assistant", content: "Try this.", goal: "Leave one soft light on" },
    ] as never);
    vi.mocked(goalTexts).mockRejectedValueOnce(new Error("down"));
    const res = await open();
    expect(res.status).toBe(200);
    expect((await res.json()).added).toEqual([]);
  });
});

const rename = (body: unknown) =>
  PATCH(
    new Request(`http://localhost/api/mira/chats/${CHAT}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: CHAT }) }
  );

/** Rename, from a chat's ⋯ in the sidebar (29 Nov 2026): PATCH /api/mira/chats/[id]. */
describe("PATCH /api/mira/chats/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyCsrfToken).mockResolvedValue(true);
    vi.mocked(getMiraAccount).mockResolvedValue(LEA as never);
    vi.mocked(renameChat).mockResolvedValue(true);
  });

  it("renames the account's own chat to one line of words, and counts it without them", async () => {
    const res = await rename({ title: "  Body\nimage\tat   work " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, title: "Body image at work" });
    expect(renameChat).toHaveBeenCalledWith(LEA.id, CHAT, "Body image at work");
    expect(logMiraEvent).toHaveBeenCalledWith("chat_renamed", { userId: LEA.id });
  });

  it("answers 404 for a chat that isn't theirs (or is gone)", async () => {
    vi.mocked(renameChat).mockResolvedValue(false);
    expect((await rename({ title: "Mine now" })).status).toBe(404);
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("refuses an empty name, a long one, control characters alone and anything else sent", async () => {
    const bodies = [
      { title: "   " },
      { title: "x".repeat(81) },
      { title: "\u0007" },
      { title: "ok", id: "x" },
      {},
      "nope",
    ];
    for (const body of bodies) expect((await rename(body)).status).toBe(400);
    expect(renameChat).not.toHaveBeenCalled();
  });

  it("needs the CSRF token, a sign-in and a calm pace, and says so when the save fails", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await rename({ title: "A" })).status).toBe(403);
    vi.mocked(getMiraAccount).mockResolvedValueOnce(null);
    expect((await rename({ title: "A" })).status).toBe(401);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    } as never);
    expect((await rename({ title: "A" })).status).toBe(429);
    vi.mocked(renameChat).mockRejectedValueOnce(new Error("down"));
    expect((await rename({ title: "A" })).status).toBe(500);
  });
});

/** Search chats inside messages (29 Nov 2026): GET /api/mira/chats/search?q=. */
describe("GET /api/mira/chats/search", () => {
  const search = (q: string) =>
    SEARCH(new Request(`http://localhost/api/mira/chats/search?q=${encodeURIComponent(q)}`));
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMiraAccount).mockResolvedValue(LEA as never);
  });

  it("finds the account's own messages, one snippet per chat", async () => {
    vi.mocked(searchMessages).mockResolvedValue([{ chatId: CHAT, title: "Gym", snippet: "…gym…" }]);
    const res = await search("gym");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [{ chatId: CHAT, title: "Gym", snippet: "…gym…" }],
    });
    expect(searchMessages).toHaveBeenCalledWith(LEA.id, "gym");
  });

  it("needs a sign-in, two to 80 characters and a calm pace", async () => {
    vi.mocked(getMiraAccount).mockResolvedValueOnce(null);
    expect((await search("gym")).status).toBe(401);
    expect((await search("g")).status).toBe(400);
    expect((await search("x".repeat(81))).status).toBe(400);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    } as never);
    expect((await search("gym")).status).toBe(429);
    expect(searchMessages).not.toHaveBeenCalled();
  });
});
