// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/mira" }));

import MiraChat from "@features/mira/ui/MiraChat";
import {
  MiraMenu,
  MiraNavRoot,
  MiraSidebar,
  useMiraNav,
  type ChatSummary,
} from "@features/mira/ui/MiraSidebar";
import { groupChats } from "@features/mira/ui/MiraSidebar";
import { sidebarClosed, sidebarCookie } from "@features/mira/ui/prefs";

// The whole product (config.ts MVP_ONLY off): these tests cover what the MVP hides.
vi.mock("@features/mira/server/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/mira/server/config")>()),
  MVP_ONLY: false,
  MIRA_HOME: "/mira/home",
}));

/**
 * Mira's sidebar (29 Nov 2026): one sidebar on every signed-in page, the way ChatGPT and Claude
 * taught people to read one. New chat, every place, the person's chats, the account; closed to a
 * rail on wide screens, a menu on phones; its KPI moments for AP › Mira › Menu.
 */

type Reply = { status?: number; body: unknown };
let replies: Record<string, (body: Record<string, unknown>) => Reply>;
const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
  const key = `${init.method ?? "GET"} ${url.split("?")[0]}`;
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const r = replies[key]?.(body) ?? { body: { success: true } };
  const status = r.status ?? 200;
  return { ok: status < 400, status, json: async () => r.body } as Response;
});
/** The sidebar's KPI moments the page sent, in order. */
const navEvents = () =>
  fetchMock.mock.calls
    .filter(([url, init]) => url === "/api/mira/event" && init?.body)
    .map(([, init]) => JSON.parse(String(init!.body)) as Record<string, unknown>)
    .filter((b) => b.type === "nav");

const chat = (n: number): ChatSummary => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  title: `Chat ${n}`,
  updated_at: `2026-11-2${n}T10:00:00Z`,
});
const titles = () =>
  within(screen.getByRole("navigation", { name: "Your chats" }))
    .getAllByRole("link")
    .map((a) => a.textContent);

beforeEach(() => {
  replies = {};
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  window.history.replaceState(null, "", "/mira");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetchMock.mockClear();
  document.cookie = "mira_sidebar=; Max-Age=0; Path=/mira";
});

function sidebar(
  props: Partial<Parameters<typeof MiraSidebar>[0]> = {},
  root: Partial<Parameters<typeof MiraNavRoot>[0]> = {}
) {
  return render(
    <MiraNavRoot chats={[chat(1), chat(2)]} name="Robin" email="robin@example.com" {...root}>
      <MiraSidebar onSupport={() => undefined} {...props} />
    </MiraNavRoot>
  );
}

describe("the sidebar", () => {
  it("leads with New chat, then every place, then the person's chats, the open one marked", () => {
    sidebar({ active: "chats", chatId: chat(2).id, onOpenChat: () => undefined });
    expect(
      within(screen.getByRole("navigation", { name: "Mira" }))
        .getAllByRole("link")
        .map((a) => a.textContent)
    ).toEqual([
      "New chat",
      "Home",
      "Daily journal",
      "Challenges & goals",
      "Assessments",
      "Voice sessions",
      "Coaches",
      "Guide",
    ]);
    expect(titles()).toEqual(["Chat 1", "Chat 2"]);
    const open = screen.getByRole("link", { name: "Chat 2" });
    expect(open).toHaveAttribute("aria-current", "page");
    expect(open).toHaveAttribute("href", `/mira?chat=${chat(2).id}`);
    // The account at the foot, as in ChatGPT and Claude: its name, its address, and Settings.
    const account = screen.getByRole("link", { name: /Settings$/ });
    expect(account).toHaveAttribute("href", "/mira/settings");
    expect(account).toHaveTextContent("Robin");
    expect(account).toHaveTextContent("robin@example.com");
  });

  it("marks the page shown, Settings included", () => {
    sidebar({ active: "settings" });
    expect(screen.getByRole("link", { name: /Settings$/ })).toHaveAttribute("aria-current", "page");
    expect(
      within(screen.getByRole("navigation", { name: "Mira" })).queryAllByRole("link", {
        current: "page",
      })
    ).toEqual([]);
  });

  it("closes to a rail and opens again, kept in this browser, and counts each", () => {
    const { container } = sidebar();
    const box = () => container.querySelector("[data-closed]")!;
    expect(box()).toHaveAttribute("data-closed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Close sidebar" }));
    expect(box()).toHaveAttribute("data-closed", "true");
    expect(document.cookie).toContain("mira_sidebar=closed");
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    expect(box()).toHaveAttribute("data-closed", "false");
    expect(document.cookie).toContain("mira_sidebar=open");
    expect(navEvents().map((e) => e.name)).toEqual(["sidebar_closed", "sidebar_opened"]);
  });

  it("starts closed when this browser closed it, so nothing jumps on the next page", () => {
    sidebar({}, { closed: true });
    expect(screen.getByRole("button", { name: "Open sidebar" })).toBeInTheDocument();
  });

  it("says where chats will show, why none are kept, and when they didn't load, with Try again", async () => {
    sidebar({}, { chats: [] });
    expect(screen.getByText("Your chats will show up here.")).toBeInTheDocument();
    cleanup();
    sidebar({}, { chats: [], remember: false });
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/mira/settings#privacy"
    );
    cleanup();
    replies["GET /api/mira/me"] = () => ({ body: { chats: [chat(3)] } });
    sidebar({}, { chats: null, failed: true });
    expect(screen.getByText(/Your chats didn’t load/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Chat 3" })).toBeInTheDocument();
    expect(screen.queryByText(/didn’t load/)).toBeNull();
  });

  it("counts a place opened from it (never the page already open) and a chat picked there", () => {
    sidebar({ active: "journal" });
    fireEvent.click(screen.getByRole("link", { name: "Home" }));
    fireEvent.click(screen.getByRole("link", { name: "Daily journal" }));
    fireEvent.click(screen.getByRole("link", { name: "Chat 1" }));
    expect(navEvents()).toEqual([
      { type: "nav", name: "place_opened", place: "home", surface: "sidebar" },
      { type: "nav", name: "chat_opened", surface: "sidebar" },
    ]);
  });

  it("leaves the chat on screen as it is when its own row is tapped", () => {
    sidebar({ chatId: chat(1).id, onOpenChat: () => undefined });
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("link", { name: "Chat 1" }).dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(true);
    expect(navEvents()).toEqual([]);
  });

  it("holds the other chats while Mira writes, as New chat does, and keeps a new tab the browser's", () => {
    sidebar({ chatId: chat(1).id, onOpenChat: () => undefined, newChatBusy: true });
    const other = screen.getByRole("link", { name: "Chat 2" });
    expect(other).toHaveAttribute("aria-disabled", "true");
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
    other.dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(true);
    // Cmd-click (or Ctrl, the middle button) opens a new tab, never held.
    const newTab = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
    screen.getByRole("link", { name: "Chat 1" }).dispatchEvent(newTab);
    expect(newTab.defaultPrevented).toBe(false);
    expect(navEvents()).toEqual([]);
  });

  it("opens a chat in place on the chat page, with no page load, and counts it", () => {
    const opened = vi.fn();
    sidebar({ chatId: chat(1).id, onOpenChat: opened });
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("link", { name: "Chat 2" }).dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledWith(chat(2).id);
    expect(navEvents()).toEqual([{ type: "nav", name: "chat_opened", surface: "sidebar" }]);
  });

  it("finds chats by their names as they are typed, opens the first on Enter, says when none match", async () => {
    const opened = vi.fn();
    const named = { ...chat(3), title: "Body image at work" };
    sidebar({ onOpenChat: opened }, { chats: [chat(1), chat(2), named] });
    fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
    const box = screen.getByRole("searchbox", { name: "Search chats" });
    const found = () =>
      within(screen.getByRole("dialog", { name: "Search chats" }))
        .queryAllByRole("link")
        .map((a) => a.textContent);
    expect(found()).toEqual(["Chat 1", "Chat 2", "Body image at work"]);
    fireEvent.change(box, { target: { value: "  BODY " } });
    expect(found()).toEqual(["Body image at work"]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(opened).toHaveBeenCalledWith(named.id);
    expect(screen.queryByRole("dialog", { name: "Search chats" })).toBeNull();
    // ⌘K (or Ctrl+K) opens it too.
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "holiday" },
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "No chat has that in its name or its messages."
    );
    expect(navEvents()).toEqual([
      { type: "nav", name: "search_opened", surface: "sidebar" },
      { type: "nav", name: "chat_opened", surface: "sidebar" },
      { type: "nav", name: "search_opened", surface: "sidebar" },
    ]);
  });

  it("renames a chat in its row from its ⋯: Enter saves, Escape keeps the name", async () => {
    replies[`PATCH /api/mira/chats/${chat(1).id}`] = (b) => ({
      body: { success: true, title: b.title },
    });
    sidebar({ onOpenChat: () => undefined });
    fireEvent.click(screen.getByRole("button", { name: "More for “Chat 1”" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const box = screen.getByRole("textbox", { name: "Rename this chat" });
    expect(box).toHaveValue("Chat 1");
    fireEvent.change(box, { target: { value: "  Body   image at work " } });
    fireEvent.submit(box.closest("form")!);
    await waitFor(() => expect(titles()).toEqual(["Body image at work", "Chat 2"]));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More for “Body image at work”" })).toHaveFocus()
    );
    const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patches()[0]![1]!.body))).toEqual({ title: "Body image at work" });
    fireEvent.click(screen.getByRole("button", { name: "More for “Chat 2”" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const again = screen.getByRole("textbox", { name: "Rename this chat" });
    fireEvent.change(again, { target: { value: "Something else" } });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(titles()).toEqual(["Body image at work", "Chat 2"]);
    expect(patches()).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More for “Chat 2”" })).toHaveFocus()
    );
  });

  it("says so in the row when a new name doesn't save, and keeps the old one", async () => {
    replies[`PATCH /api/mira/chats/${chat(1).id}`] = () => ({
      status: 500,
      body: { error: "Unable to rename this chat." },
    });
    sidebar({ onOpenChat: () => undefined });
    fireEvent.click(screen.getByRole("button", { name: "More for “Chat 1”" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const box = screen.getByRole("textbox", { name: "Rename this chat" });
    fireEvent.change(box, { target: { value: "New name" } });
    fireEvent.submit(box.closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to rename this chat.");
    expect(box).toHaveValue("New name");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(titles()).toEqual(["Chat 1", "Chat 2"]);
  });

  it("deletes a chat from its ⋯ after asking, hands the focus on, and tells the chat page", async () => {
    replies[`DELETE /api/mira/chats/${chat(1).id}`] = () => ({ body: { success: true } });
    const gone = vi.fn();
    sidebar({ chatId: chat(1).id, onOpenChat: () => undefined, onChatDeleted: gone });
    fireEvent.click(screen.getByRole("button", { name: "More for “Chat 1”" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("group", { name: /Delete “Chat 1”\?/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(titles()).toEqual(["Chat 2"]));
    expect(gone).toHaveBeenCalledWith(chat(1).id);
    expect(screen.getByRole("link", { name: "Chat 2" })).toHaveFocus();
  });

  it("groups the list as the person's day sees it, pinned chats first", () => {
    const now = Date.parse("2026-11-29T22:30:00Z"); // 23:30 on the 29th in Berlin
    const at = (iso: string, id: string): ChatSummary => ({ id, title: id, updated_at: iso });
    const chats = [
      at("2026-11-29T21:00:00Z", "today"),
      at("2026-11-28T10:00:00Z", "yesterday"),
      at("2026-11-24T10:00:00Z", "week"),
      at("2026-11-05T10:00:00Z", "month"),
      at("2026-09-10T10:00:00Z", "september"),
    ];
    const groups = groupChats(chats, new Set(["week"]), now, "Europe/Berlin");
    expect(groups.map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
      ["Pinned", ["week"]],
      ["Today", ["today"]],
      ["Yesterday", ["yesterday"]],
      ["Previous 30 days", ["month"]],
      ["September 2026", ["september"]],
    ]);
    // In Tokyo it is already 07:30 on the 30th: the 28th's chat is two days back there.
    expect(groupChats(chats, new Set(), now, "Asia/Tokyo").slice(0, 2)).toEqual([
      { label: "Today", chats: [chats[0]] },
      { label: "Previous 7 days", chats: [chats[1], chats[2]] },
    ]);
  });

  it("pins a chat from its ⋯, first in the list and kept in this browser", () => {
    sidebar({ onOpenChat: () => undefined });
    fireEvent.click(screen.getByRole("button", { name: "More for “Chat 2”" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    expect(
      within(screen.getByRole("region", { name: "Pinned" }))
        .getAllByRole("link")
        .map((a) => a.textContent)
    ).toEqual(["Chat 2"]);
    expect(JSON.parse(localStorage.getItem("mira.pins.v1")!)).toEqual([chat(2).id]);
    expect(navEvents()).toEqual([{ type: "nav", name: "chat_pinned", surface: "sidebar" }]);
    fireEvent.click(screen.getByRole("button", { name: "More for “Chat 2”" }));
    fireEvent.click(screen.getByRole("button", { name: "Unpin" }));
    expect(screen.queryByRole("region", { name: "Pinned" })).toBeNull();
  });

  it("finds words inside messages too, with where they are said", async () => {
    const opened = vi.fn();
    replies["GET /api/mira/chats/search"] = () => ({
      body: {
        results: [{ chatId: chat(1).id, title: "Chat 1", snippet: "…the gym mirrors make me…" }],
      },
    });
    sidebar({ onOpenChat: opened });
    fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), {
      target: { value: "gym" },
    });
    const dialog = screen.getByRole("dialog", { name: "Search chats" });
    expect(await within(dialog).findByText("In messages")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText("…the gym mirrors make me…"));
    expect(opened).toHaveBeenCalledWith(chat(1).id);
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/mira/chats/search?q=gym")).toBe(true);
  });

  it("holds the chats Search finds while Mira writes, as the list does", () => {
    const opened = vi.fn();
    sidebar({ onOpenChat: opened, newChatBusy: true });
    fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
    const hit = within(screen.getByRole("dialog", { name: "Search chats" })).getByRole("link", {
      name: "Chat 2",
    });
    expect(hit).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(hit);
    expect(opened).not.toHaveBeenCalled();
  });

  it("holds a chat's ⋯ while Mira writes, as it holds the chats", () => {
    sidebar({ chatId: chat(1).id, onOpenChat: () => undefined, newChatBusy: true });
    const more = screen.getByRole("button", { name: "More for “Chat 2”" });
    expect(more).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(more);
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });

  it("never turns a list that didn't load into a lone new chat; a signed-out Try again goes quiet", async () => {
    let nav: ReturnType<typeof useMiraNav> = null;
    function Grab() {
      nav = useMiraNav();
      return null;
    }
    render(
      <MiraNavRoot chats={null} failed>
        <MiraSidebar onSupport={() => undefined} />
        <Grab />
      </MiraNavRoot>
    );
    act(() => nav!.setChats((c) => [chat(3), ...c]));
    expect(screen.getByText(/Your chats didn’t load/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Chat 3" })).toBeNull();
    replies["GET /api/mira/me"] = () => ({ status: 401, body: { error: "Please sign in." } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/didn’t load/)).toBeNull());
  });

  it("takes a new server render's list over the one it kept", () => {
    const { rerender } = render(
      <MiraNavRoot chats={[chat(1)]}>
        <MiraSidebar onSupport={() => undefined} />
      </MiraNavRoot>
    );
    rerender(
      <MiraNavRoot chats={[chat(2)]}>
        <MiraSidebar onSupport={() => undefined} />
      </MiraNavRoot>
    );
    expect(titles()).toEqual(["Chat 2"]);
  });
});

describe("the phone menu", () => {
  it("opens with the places and chats, focus inside, and opens the support lines only once it has gone", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const onSupport = vi.fn();
    render(
      <MiraNavRoot chats={[chat(1)]}>
        <MiraMenu active="chats" onClose={onClose} onSupport={onSupport} />
      </MiraNavRoot>
    );
    const menu = screen.getByRole("dialog", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: "Home" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Chat 1" })).toBeInTheDocument();
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(menu).getByRole("button", { name: "Need support right now?" }));
    expect(onSupport).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(250));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSupport).toHaveBeenCalledTimes(1);
  });

  it("goes on Escape, on Close and on a place chosen, once each time", () => {
    vi.useFakeTimers();
    for (const leave of [
      (m: HTMLElement) => fireEvent.keyDown(m, { key: "Escape" }),
      (m: HTMLElement) => fireEvent.click(within(m).getByRole("button", { name: "Close menu" })),
      (m: HTMLElement) => fireEvent.click(within(m).getByRole("link", { name: "Coaches" })),
    ]) {
      const onClose = vi.fn();
      render(
        <MiraNavRoot chats={[]}>
          <MiraMenu onClose={onClose} onSupport={() => undefined} />
        </MiraNavRoot>
      );
      const menu = screen.getByRole("dialog", { name: "Menu" });
      leave(menu);
      leave(menu);
      act(() => vi.advanceTimersByTime(250));
      expect(onClose).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});

describe("the chat keeps the sidebar's list", () => {
  const messages = [
    { id: 1, role: "user", content: "hi", rating: null, ask: null },
    { id: 2, role: "assistant", content: "Hello", rating: null, ask: null },
  ];
  const send = (text: string) => {
    fireEvent.change(screen.getByLabelText("Message Mira"), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  };

  it("lists the account's chats, and puts a new one at the top, marked as open", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies["POST /api/mira/chat"] = (b) => ({
      body: { reply: "Hello", chatId: b.chatId ?? chat(3).id, title: "Chat 3", messageId: 9 },
    });
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(titles()).toEqual(["Chat 1", "Chat 2"]));
    send("hi");
    await waitFor(() => expect(titles()).toEqual(["Chat 3", "Chat 1", "Chat 2"]));
    expect(screen.getByRole("link", { name: "Chat 3" })).toHaveAttribute("aria-current", "page");
  });

  it("moves a chat that goes on to the top, as the next load does", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(2).id}`] = () => ({ body: { messages } });
    replies["POST /api/mira/chat"] = (b) => ({
      body: { reply: "Yes", chatId: b.chatId, messageId: 3 },
    });
    render(<MiraChat signedIn initialChatId={chat(2).id} />);
    await screen.findByText("Hello");
    send("more");
    await waitFor(() => expect(titles()).toEqual(["Chat 2", "Chat 1"]));
  });

  it("drops a deleted chat from the list", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(1).id}`] = () => ({ body: { messages } });
    render(<MiraChat signedIn initialChatId={chat(1).id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete this chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(titles()).toEqual(["Chat 2"]));
  });

  it("opens a chat from the list in place: its address, its words alone, and Back to the last one", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(1).id}`] = () => ({ body: { messages } });
    replies[`GET /api/mira/chats/${chat(2).id}`] = () => ({
      body: {
        messages: [
          { id: 5, role: "user", content: "about work", rating: null, ask: null },
          { id: 6, role: "assistant", content: "Work it is", rating: null, ask: null },
        ],
      },
    });
    window.history.replaceState(null, "", `/mira?chat=${chat(1).id}`);
    render(<MiraChat signedIn initialChatId={chat(1).id} />);
    await screen.findByText("Hello");
    fireEvent.click(screen.getByRole("link", { name: "Chat 2" }));
    await screen.findByText("Work it is");
    expect(screen.queryByText("Hello")).toBeNull();
    expect(window.location.search).toBe(`?chat=${chat(2).id}`);
    expect(screen.getByRole("link", { name: "Chat 2" })).toHaveAttribute("aria-current", "page");
    expect(router.push).not.toHaveBeenCalled();
    // Back: the address names the first chat again, and so does the page.
    window.history.replaceState(null, "", `/mira?chat=${chat(1).id}`);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    await screen.findByText("Hello");
    expect(screen.queryByText("Work it is")).toBeNull();
  });

  it("keeps a draft with its own chat", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(1).id}`] = () => ({ body: { messages } });
    replies[`GET /api/mira/chats/${chat(2).id}`] = () => ({
      body: {
        messages: [{ id: 6, role: "assistant", content: "Work it is", rating: null, ask: null }],
      },
    });
    window.history.replaceState(null, "", `/mira?chat=${chat(1).id}`);
    render(<MiraChat signedIn initialChatId={chat(1).id} />);
    await screen.findByText("Hello");
    const box = () => screen.getByLabelText("Message Mira");
    fireEvent.change(box(), { target: { value: "half a thought" } });
    fireEvent.click(screen.getByRole("link", { name: "Chat 2" }));
    await screen.findByText("Work it is");
    expect(box()).toHaveValue("");
    fireEvent.click(screen.getByRole("link", { name: "Chat 1" }));
    await screen.findByText("Hello");
    expect(box()).toHaveValue("half a thought");
  });

  it("draws the chat this history entry last showed when Back comes from another page", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(2).id}`] = () => ({ body: { messages } });
    // Served with chat 1, then chat 2 was opened in place: Back restores the page as served.
    window.history.replaceState({ miraChat: chat(2).id }, "", `/mira?chat=${chat(2).id}`);
    render(<MiraChat signedIn initialChatId={chat(1).id} />);
    await screen.findByText("Hello");
    expect(screen.getByRole("link", { name: "Chat 2" })).toHaveAttribute("aria-current", "page");
    expect(fetchMock.mock.calls.some(([url]) => url === `/api/mira/chats/${chat(1).id}`)).toBe(
      false
    );
  });

  it("gives a chat that goes on Mira's name for it once she has one", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(2).id}`] = () => ({ body: { messages } });
    replies["POST /api/mira/chat"] = (b) => ({
      body: { reply: "Yes", chatId: b.chatId, messageId: 3, title: "Feeling seen at the gym" },
    });
    window.history.replaceState(null, "", `/mira?chat=${chat(2).id}`);
    render(<MiraChat signedIn initialChatId={chat(2).id} />);
    await screen.findByText("Hello");
    send("more about the gym");
    await waitFor(() => expect(titles()).toEqual(["Feeling seen at the gym", "Chat 1"]));
  });

  it("starts a new chat when the chat on screen is deleted from the list", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1), chat(2)] },
    });
    replies[`GET /api/mira/chats/${chat(1).id}`] = () => ({ body: { messages } });
    replies[`DELETE /api/mira/chats/${chat(1).id}`] = () => ({ body: { success: true } });
    window.history.replaceState(null, "", `/mira?chat=${chat(1).id}`);
    render(<MiraChat signedIn initialChatId={chat(1).id} />);
    await screen.findByText("Hello");
    const list = screen.getByRole("navigation", { name: "Your chats" });
    fireEvent.click(within(list).getByRole("button", { name: "More for “Chat 1”" }));
    fireEvent.click(within(list).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(list).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(titles()).toEqual(["Chat 2"]));
    expect(screen.queryByText("Hello")).toBeNull();
    expect(screen.getByText("Chat deleted.")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("starts a new chat from the sidebar's New chat, as the header's does, and counts it", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [chat(1)] },
    });
    replies[`GET /api/mira/chats/${chat(1).id}`] = () => ({ body: { messages } });
    window.history.replaceState(null, "", `/mira?chat=${chat(1).id}`);
    render(<MiraChat signedIn initialChatId={chat(1).id} />);
    await screen.findByText("Hello");
    const places = screen
      .getAllByRole("navigation", { name: "Mira" })
      .find((n) => within(n).queryByRole("button", { name: "New chat" }))!;
    fireEvent.click(within(places).getByRole("button", { name: "New chat" }));
    expect(screen.queryByText("Hello")).toBeNull();
    expect(window.location.search).toBe("");
    expect(navEvents()).toEqual([{ type: "nav", name: "new_chat", surface: "sidebar" }]);
  });

  it("has no Home pill any more: Home and every place are in the sidebar, and phones open it as the menu", async () => {
    replies["GET /api/mira/me"] = () => ({ body: { profile: { style: {} }, chats: [] } });
    render(<MiraChat signedIn initialChatId={null} />);
    expect(within(screen.getByRole("banner")).queryByRole("link", { name: "Home" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const menu = screen.getByRole("dialog", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/mira/home");
    expect(navEvents()).toEqual([{ type: "nav", name: "menu_opened" }]);
  });

  // Eman, LoveIQ Sync 30 Nov 2026 (agreed): signed out, the same sidebar, and what needs an
  // account asks for one, so people see what is behind it.
  it("shows the sidebar signed out too, with search behind a free account", () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    for (const link of screen.getAllByRole("link", { name: "Sign in" })) {
      expect(link).toHaveAttribute("href", "/mira/start");
    }
    // Hana's "Keep this conversation" card at the sidebar's foot (1 Dec 2026).
    const keep = screen.getAllByRole("region", { name: "Keep this conversation" })[0]!;
    expect(within(keep).getByRole("link", { name: "Sign up free" })).toHaveAttribute(
      "href",
      "/mira/start"
    );
    expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Search chats" })[0]!);
    const ask = screen.getByRole("dialog", { name: "Search your chats" });
    expect(screen.queryByRole("dialog", { name: "Search chats" })).toBeNull();
    expect(navEvents()).toContainEqual(expect.objectContaining({ name: "locked_opened" }));
    const signUp = within(ask).getByRole("link", { name: "Sign up free" });
    expect(signUp).toHaveAttribute("href", "/mira/start");
    fireEvent.click(signUp);
    expect(navEvents()).toContainEqual(expect.objectContaining({ name: "signup_opened" }));
  });

  it("asks for the account when the locked chats are tapped", () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Your chats, with a free account" }));
    const ask = screen.getByRole("dialog", { name: "Keep your chats" });
    expect(within(ask).getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/mira/start"
    );
    fireEvent.click(within(ask).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog", { name: "Keep your chats" })).toBeNull();
  });

  it("shows no sidebar or menu once stopped as under 18: nobody under 18 is pointed at an account", () => {
    render(<MiraChat signedIn={false} initialChatId={null} stopped />);
    expect(screen.queryByRole("navigation", { name: "Your chats" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
  });
});

describe("the sidebar's cookie", () => {
  it("reads only 'closed' as closed, and is kept a year on Mira's pages", () => {
    expect(sidebarClosed("closed")).toBe(true);
    for (const v of ["open", "", undefined, null, "CLOSED", "closed;x"]) {
      expect(sidebarClosed(v)).toBe(false);
    }
    expect(sidebarCookie(true, true)).toBe(
      "mira_sidebar=closed; Path=/mira; Max-Age=31536000; SameSite=Lax; Secure"
    );
    expect(sidebarCookie(false, false)).toBe(
      "mira_sidebar=open; Path=/mira; Max-Age=31536000; SameSite=Lax"
    );
  });
});
