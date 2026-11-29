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
import { sidebarClosed, sidebarCookie } from "@features/mira/ui/prefs";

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
    sidebar({ active: "chats", chatId: chat(2).id, reloadChats: true });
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
    sidebar({ chatId: chat(1).id, reloadChats: true });
    const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("link", { name: "Chat 1" }).dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(true);
    expect(navEvents()).toEqual([]);
  });

  it("holds the other chats while Mira writes, as New chat does, and keeps a new tab the browser's", () => {
    sidebar({ chatId: chat(1).id, reloadChats: true, newChatBusy: true });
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

  it("stays as it was signed out: the logo and Sign in, no sidebar, no menu", () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/mira/start");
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
