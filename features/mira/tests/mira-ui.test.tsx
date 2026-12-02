// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const router = { replace: vi.fn(), refresh: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, redirect: vi.fn() }));
/** This browser's cookies, for the chat page itself (the under-18 mark lives here). */
const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name) } : undefined),
  }),
}));
vi.mock("@features/mira/server/session", () => ({ getMiraAccount: async () => null }));

import miraConfig from "@features/mira/content/mira-config.json";
import { CONSENT_VERSION, VOICE_NOTICE_VERSION } from "@features/mira/server/config";
import { StyleScales } from "@features/mira/ui/CoachingStylePanel";
import MiraPage from "@/app/mira/page";
import MiraChat from "@features/mira/ui/MiraChat";
import MiraHome, { greeting } from "@features/mira/ui/MiraHome";
import { changedFields } from "@features/mira/ui/MiraSettings";
import SignUpFlow from "@features/mira/ui/SignUpFlow";
import { Modal, SupportPanel } from "@features/mira/ui/SupportPanel";
import { Wordmark } from "@features/mira/ui/MiraShell";

// The whole product (config.ts MVP_ONLY off): these tests cover what the MVP hides.
vi.mock("@features/mira/server/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/mira/server/config")>()),
  MVP_ONLY: false,
  MIRA_HOME: "/mira/home",
}));

/** The audit fixes of 20 Nov 2026 on Mira's screens (the API routes are tested on their own). */

/** `stream`: a reply Mira writes as she goes (server-sent events); `open`: until the page stops it. */
type Reply = { status?: number; body: unknown; stream?: Array<[string, unknown]>; open?: boolean };
let replies: Record<string, (body: Record<string, unknown>) => Reply>;
const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
  const key = `${init.method ?? "GET"} ${url.split("?")[0]}`;
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const r = replies[key]?.(body) ?? { body: { success: true } };
  const status = r.status ?? 200;
  if (r.stream) return streamed(r.stream, r.open ? init.signal : undefined);
  return { ok: status < 400, status, json: async () => r.body } as Response;
});
function streamed(events: Array<[string, unknown]>, until?: AbortSignal | null): Response {
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "text/event-stream" }),
    body: new ReadableStream<Uint8Array>({
      start(c) {
        for (const [event, data] of events)
          c.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        if (until)
          until.addEventListener("abort", () => c.error(new DOMException("Aborted", "AbortError")));
        else c.close();
      },
    }),
  } as unknown as Response;
}
const calls = (key: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => `${init?.method ?? "GET"} ${url.split("?")[0]}` === key)
    .map(([, init]) => JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);

beforeEach(() => {
  replies = { "GET /api/mira/me": () => ({ body: { profile: { style: {} }, chats: [] } }) };
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
  // The chat marks the history entries it changes (miraChat): none carries over between tests.
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockClear();
  Object.values(router).forEach((f) => f.mockClear());
});

const typeAndSend = (text: string) => {
  fireEvent.change(screen.getByLabelText("Message Mira"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
/** This browser already gave the first-message consent, in the current wording. */
const giveConsent = () =>
  localStorage.setItem("mira.consent.v1", JSON.stringify({ version: CONSENT_VERSION }));
/** The sign-up card's title: it shows only when the server says gate, or New chat is pressed at 0. */
const CARD = "You've used your 6 free conversations";
/** The track events the page sent, by name. */
const tracked = () =>
  calls("POST /api/mira/event")
    .filter((b) => b.type === "track")
    .map((b) => b.name);

describe("Home greeting", () => {
  it("follows the hours: 05-11 morning, 12-17 afternoon, otherwise evening", () => {
    expect([0, 4, 5, 11, 12, 17, 18, 23].map(greeting)).toEqual([
      "Good evening",
      "Good evening",
      "Good morning",
      "Good morning",
      "Good afternoon",
      "Good afternoon",
      "Good evening",
      "Good evening",
    ]);
  });

  it("is neutral in the server render, so the server's clock can't mismatch the browser's", () => {
    const html = renderToString(<MiraHome />);
    expect(html).toContain("Hello");
    expect(html).not.toMatch(/Good (morning|afternoon|evening)/);
  });
});

describe("Settings save", () => {
  const profile = {
    email: "a@b.co",
    name: "Ana",
    country: "DE",
    gender: null,
    style: { tone: 2 },
    remember_chats: true,
    use_assessment: true,
    nudges_on: true,
    nudge_time: "08:00" as const,
    time_zone: "Europe/Berlin",
  };

  it("sends only the fields that changed", () => {
    expect(changedFields({ ...profile, name: " Ana " }, profile)).toEqual({});
    expect(changedFields({ ...profile, nudge_time: "19:00", style: { tone: 4 } }, profile)).toEqual(
      { nudge_time: "19:00", style: { tone: 4 } }
    );
  });
});

describe("Support panel", () => {
  function Opener() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Need support right now?
        </button>
        {open ? <SupportPanel highlight={null} onClose={() => setOpen(false)} /> : null}
      </>
    );
  }

  it("takes focus, locks the page, closes on Escape and gives focus back", () => {
    render(<Opener />);
    const opener = screen.getByRole("button", { name: "Need support right now?" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Support right now" });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Support right now" }));
    expect(document.documentElement.style.overflow).toBe("hidden");

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(document.documentElement.style.overflow).toBe("");
  });

  // In WebKit a tap focuses nothing, so the page itself was the opener and closing the panel left
  // the focus there: the opener is the button the tap landed on.
  it("gives focus back to its button though the tap focused nothing (WebKit)", () => {
    render(<Opener />);
    const opener = screen.getByRole("button", { name: "Need support right now?" });
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Support right now" }), { key: "Escape" });
    expect(document.activeElement).toBe(opener);
  });

  it("stays open on a tap on the dimmed page: it carries the support lines", () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole("button", { name: "Need support right now?" }));
    const dialog = screen.getByRole("dialog", { name: "Support right now" });
    fireEvent.click(dialog, { clientX: 1, clientY: 1 }); // jsdom's box is 0 × 0: outside it
    expect(screen.getByRole("dialog", { name: "Support right now" })).toBeInTheDocument();
  });
});

describe("Mira's dialogs (Modal)", () => {
  /** A card whose dialog, once saved, swaps its opener for another button (as a check-in does). */
  function Card({ backdrop }: { backdrop?: boolean }) {
    const [open, setOpen] = useState(false);
    const [done, setDone] = useState(false);
    return (
      <section aria-label="Card">
        <button type="button">Open journal</button>
        {done ? (
          <span>
            <button type="button">Edit it</button>
          </span>
        ) : (
          <button type="button" onClick={() => setOpen(true)}>
            Do it
          </button>
        )}
        <button type="button">Later</button>
        {open ? (
          <Modal label="Do it" closeOnBackdrop={backdrop} onClose={() => setOpen(false)}>
            <h2 data-autofocus tabIndex={-1}>
              Do it
            </h2>
            <button
              type="button"
              onClick={() => {
                setDone(true);
                setOpen(false);
              }}
            >
              Save
            </button>
          </Modal>
        ) : null}
      </section>
    );
  }
  const open = () => {
    const opener = screen.getByRole("button", { name: "Do it" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Do it" });
    // Its box on the screen, as a phone's sheet: the backdrop is everything outside it.
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 16, y: 300, width: 360, height: 400 })
    );
    return dialog;
  };

  it("closes on a tap on the dimmed page only when asked (the phone's More sheet)", () => {
    render(<Card backdrop />);
    let dialog = open();
    fireEvent.click(dialog, { clientX: 30, clientY: 320 }); // its own padding: inside its box
    fireEvent.click(within(dialog).getByRole("heading"), { clientX: 2, clientY: 2 });
    expect(screen.getByRole("dialog", { name: "Do it" })).toBeInTheDocument();
    fireEvent.click(dialog, { clientX: 200, clientY: 120 }); // above it: the backdrop
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Do it" })).toHaveFocus();
    cleanup();
    // By default (a delete, a consent, answers not saved yet) a stray tap closes nothing.
    render(<Card />);
    dialog = open();
    fireEvent.click(dialog, { clientX: 200, clientY: 120 });
    expect(screen.getByRole("dialog", { name: "Do it" })).toBeInTheDocument();
  });

  // A11Y-2: closing after a save that replaced the opener dropped the focus on the page.
  it("gives the focus to what took its opener's place when closing removed the opener", async () => {
    render(<Card />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit it" })).toHaveFocus());
  });

  // An opener outside any section (the frame's footer) that went with the panel: the focus goes
  // to the control now in its place on the page, never to the page itself.
  it("never leaves the focus on the page when its opener went", async () => {
    function Footer() {
      const [open, setOpen] = useState(false);
      const [asked, setAsked] = useState(false);
      return (
        <footer>
          <a href="#feedback">Share feedback</a>
          {asked ? null : (
            <button type="button" onClick={() => setOpen(true)}>
              Ask once
            </button>
          )}
          <a href="#privacy">Privacy</a>
          {open ? (
            <Modal
              label="Once"
              onClose={() => {
                setOpen(false);
                setAsked(true);
              }}
            >
              <p>Asked.</p>
            </Modal>
          ) : null}
        </footer>
      );
    }
    render(<Footer />);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(screen.getByRole("button", { name: "Ask once" }));
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Once" }), { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("link", { name: "Privacy" })).toHaveFocus());
  });

  it("gives the focus to the main part's first control when nothing focused or tapped opened it", async () => {
    function Shown() {
      const [open, setOpen] = useState(true);
      return (
        <main>
          <a href="#home">Home</a>
          {open ? (
            <Modal label="Shown" onClose={() => setOpen(false)}>
              <p>Shown on its own.</p>
            </Modal>
          ) : null}
        </main>
      );
    }
    (document.activeElement as HTMLElement | null)?.blur();
    render(<Shown />);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Shown" }), { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("link", { name: "Home" })).toHaveFocus());
  });
});

// Round-2 audit SET-9, the chat's side: "Need support right now?" listed the United States first
// whatever the account's "Where you're based", whose hint promises that country's lines first.
describe("Need support right now? in the chat", () => {
  const firstListed = () =>
    within(screen.getByRole("dialog", { name: "Support right now" }))
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent)[0];

  it("lists the country the account is based in first", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {}, country: "DE" }, chats: [] },
    });
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    fireEvent.click(
      within(screen.getByRole("main")).getByRole("button", { name: "Need support right now?" })
    );
    expect(firstListed()).toMatch(/^Germany/);
  });

  it("lists somewhere else first for an account based elsewhere, and the usual order without one", async () => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {}, country: "OTHER" }, chats: [] },
    });
    const first = render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    fireEvent.click(
      within(screen.getByRole("main")).getByRole("button", { name: "Need support right now?" })
    );
    const elsewhere = firstListed();
    first.unmount();
    render(<MiraChat signedIn={false} initialChatId={null} />);
    fireEvent.click(
      within(screen.getByRole("main")).getByRole("button", { name: "Need support right now?" })
    );
    expect(elsewhere).not.toBe(firstListed());
    expect(firstListed()).toMatch(/^United States/);
  });
});

describe("Sign-up", () => {
  it("says a new code is coming only when one went out, and can't send twice at once", async () => {
    render(<SignUpFlow />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    screen.getAllByRole("checkbox").forEach((box) => fireEvent.click(box));
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    await screen.findByRole("heading", { name: "Check your inbox" });

    replies["POST /api/mira/auth"] = () => ({
      status: 429,
      body: { error: "We just sent you a code. Check your inbox and spam." },
    });
    const resend = screen.getByRole("button", { name: "Send a new code" });
    fireEvent.click(resend);
    // Busy: it keeps its focus (aria-disabled, decision 7) and a second tap sends nothing.
    expect(resend).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(resend);
    expect(await screen.findByText(/We just sent you a code/)).toBeInTheDocument();
    expect(screen.queryByText(/A new code is on its way/)).toBeNull();
    expect(calls("POST /api/mira/auth")).toHaveLength(2);
  });

  it("says the newest code is the one that works after a resend", async () => {
    render(<SignUpFlow />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    screen.getAllByRole("checkbox").forEach((box) => fireEvent.click(box));
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    await screen.findByRole("heading", { name: "Check your inbox" });
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "A new code is on its way. Only the newest code works."
    );
  });

  it("keeps the browser's time zone when About you is skipped, and leaves by replace", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: "America/New_York",
    } as Intl.ResolvedDateTimeFormatOptions);
    replies["GET /api/mira/me"] = () => ({ body: { profile: { time_zone: "Europe/Berlin" } } });
    render(<SignUpFlow googleResult="done" needsAbout />);
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/mira/home"));
    expect(calls("PATCH /api/mira/me")).toEqual([{ time_zone: "America/New_York" }]);
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("Chat", () => {
  // A11Y-8 (WCAG 1.4.11): the pill's edge is the field's own token, 3:1 or more on the page in
  // both themes, and so is its focused edge (lavender is 2.98:1 on white): pairs in
  // mira-theme-contrast.test.ts.
  it("draws the message box's edge in the field colour, and its focused edge in purple", () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    const box = screen.getByLabelText("Message Mira").closest("form")!;
    const edges = box.className.split(/\s+/).filter((c) => /^(focus-within:)?border-ap-/.test(c));
    expect(edges).toEqual(["border-ap-field", "focus-within:border-ap-purple"]);
    expect(box).toHaveClass("rounded-[28px]");
  });

  it("offers to sign in again on a 401, and the support panel under any error", async () => {
    replies["POST /api/mira/chat"] = () => ({
      status: 401,
      body: { error: "Please sign in again.", signIn: true },
    });
    // Round-3 R3-CHAT-11: the link was plain /mira/start, so the sign-in ended on Home.
    const SAVED_CHAT = "6f2c4a1e-1111-4222-8333-944455556666";
    window.history.replaceState(null, "", `/mira?chat=${SAVED_CHAT}`);
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hello");
    const link = await screen.findByRole("link", { name: "Sign in again" });
    expect(link).toHaveAttribute(
      "href",
      `/mira/start?next=${encodeURIComponent(`/mira?chat=${SAVED_CHAT}`)}`
    );
    // Round-2 audit CHAT-19: the page says it was signed in, so a sign-in that ended meanwhile
    // gets this 401 rather than an anonymous reply, and the words wait in the composer.
    expect(calls("POST /api/mira/chat")[0]).toMatchObject({ message: "hello", signedIn: true });
    expect(screen.getByLabelText("Message Mira")).toHaveValue("hello");
    fireEvent.click(screen.getByRole("button", { name: "Need support" }));
    expect(screen.getByRole("dialog", { name: "Support right now" })).toBeInTheDocument();
  });

  it("forgets this browser's chat and the 18+ tick once the person says they are under 18", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({
      body: {
        reply: "I can only talk about this with adults.",
        sources: [],
        minor: true,
        freeLeft: 0,
      },
    });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("I'm 15");
    await screen.findByText("I can only talk about this with adults.");
    expect(localStorage.getItem("mira.chat.v1")).toBeNull();
    expect(localStorage.getItem("mira.consent.v1")).toBeNull();
    expect(screen.queryByRole("link", { name: "Keep this chat" })).toBeNull();
    // Round-2 audit CHAT-20 / ID-4: the stop's reply also says freeLeft 0, and nobody under 18
    // is pointed at an account, not even by the line under the composer.
    expect(screen.queryByText(/free message|free account/)).toBeNull();
    // Round-3 R3-CHAT-2: the 18+ tick is gone with it, but nobody who just said they are under 18
    // is asked to tick "I'm 18 or older": the browser stays stopped (its cookie), so the next
    // message goes straight to the fixed reply (or the crisis lines), never to the model.
    typeAndSend("hello");
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(2));
    expect(screen.queryByRole("dialog", { name: "Before you talk to Mira" })).toBeNull();
  });

  // Round-3 R3-ACCT-8 (lead decision): a stopped browser's next visit opened the usual welcome,
  // and its first message the "I'm 18 or older" tick again. The page reads the stop's cookie and
  // the chat starts stopped: the one refusal, no prompts, no tick; the composer stays, as a
  // crisis message is still answered.
  it("starts stopped for a browser stopped as under 18, never asking for the 18+ tick", async () => {
    cookieJar.set("mira_minor", "1");
    onTestFinished(() => cookieJar.clear());
    const page = (await MiraPage({ searchParams: Promise.resolve({}) })) as ReactElement<{
      stopped?: boolean;
    }>;
    expect(page.props.stopped).toBe(true);
    cookieJar.clear();
    const usual = (await MiraPage({ searchParams: Promise.resolve({}) })) as ReactElement<{
      stopped?: boolean;
    }>;
    expect(usual.props.stopped).toBe(false);

    replies["POST /api/mira/chat"] = () => ({
      body: { reply: miraConfig.minorMessage, sources: [], minor: true },
    });
    render(<MiraChat signedIn={false} initialChatId={null} stopped />);
    expect(await screen.findByText("Mira is only for adults.")).toBeInTheDocument();
    // No way to sign up or in from a stopped browser (R4-CORE-1).
    expect(screen.queryByRole("link", { name: /Sign in|free account/ })).toBeNull();
    expect(screen.queryByRole("button", { name: miraConfig.starterChips[0] })).toBeNull();
    typeAndSend("hello");
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(1));
    expect(screen.queryByRole("dialog", { name: "Before you talk to Mira" })).toBeNull();
    expect(screen.queryByText(/free message|free account/)).toBeNull();
  });

  // Round-2 audit CHAT-16: a saved chat that couldn't load opened as an empty new chat, silently.
  const SAVED = "6f2c4a1e-1111-4222-8333-944455556666";
  it("says a deleted chat isn't here any more, and starts a new one", async () => {
    window.history.replaceState(null, "", `/mira?chat=${SAVED}`);
    replies[`GET /api/mira/chats/${SAVED}`] = () => ({
      status: 404,
      body: { error: "Not found." },
    });
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn initialChatId={SAVED} />);
    const said = await screen.findByText(
      "That chat isn't here any more. It may have been deleted."
    );
    expect(said).toHaveAttribute("aria-live", "polite"); // read out when it comes
    expect(window.location.search).toBe(""); // a reload doesn't ask for it again
    typeAndSend("hello");
    await screen.findByText("Try this.");
    expect(calls("POST /api/mira/chat")[0]!.chatId).toBeUndefined();
  });

  it("says a chat that didn't load didn't, keeps it, and loads it on Try again", async () => {
    let up = false;
    replies[`GET /api/mira/chats/${SAVED}`] = () =>
      up
        ? { body: { messages: [{ id: 1, role: "user", content: "an earlier line" }] } }
        : { status: 500, body: { error: "Unable to load this chat." } };
    render(<MiraChat signedIn initialChatId={SAVED} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("This chat didn't load.");
    // Not the welcome and its prompts, which would read as a new chat.
    expect(screen.queryByRole("heading", { level: 1, name: /Talk to/ })).toBeNull();
    expect(screen.queryByRole("button", { name: miraConfig.starterChips[0] })).toBeNull();
    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("an earlier line")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Round-3 R3-CHAT-10: a send that also failed replaced the load's error, and the screen became
  // the welcome with its prompts, Try again gone, as if this were a new chat.
  it("still says the chat didn't load after a send that failed too", async () => {
    replies[`GET /api/mira/chats/${SAVED}`] = () => ({ status: 500, body: {} });
    replies["POST /api/mira/chat"] = () => ({ status: 502, body: { error: "Mira is busy." } });
    render(<MiraChat signedIn initialChatId={SAVED} />);
    await screen.findByRole("button", { name: "Try again" });
    typeAndSend("hello");
    expect(await screen.findByText("Mira is busy.")).toBeInTheDocument();
    expect(screen.getByText(/This chat didn't load/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: /Talk to/ })).toBeNull();
    expect(screen.queryByRole("button", { name: miraConfig.starterChips[0] })).toBeNull();
    expect(screen.getByLabelText("Message Mira")).toHaveValue("hello");
    expect(calls("POST /api/mira/chat")[0]!.chatId).toBe(SAVED); // still this chat
  });

  // R4-CORE-5: the chat's own read answering 401 turned the page into the welcome with its
  // eight prompts and "Please sign in again.", as if it were a new chat.
  it("says a lost sign-in on a saved chat's read with the one notice, not the welcome", async () => {
    window.history.replaceState(null, "", `/mira?chat=${SAVED}`);
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    replies[`GET /api/mira/chats/${SAVED}`] = () => ({ status: 401, body: { error: "x" } });
    render(<MiraChat signedIn initialChatId={SAVED} />);
    expect(await screen.findByText("You were signed out.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      `/mira/start?next=${encodeURIComponent(`/mira?chat=${SAVED}`)}`
    );
    expect(screen.queryByRole("heading", { level: 1, name: /Talk to/ })).toBeNull();
    expect(screen.queryByRole("button", { name: miraConfig.starterChips[0] })).toBeNull();
    expect(screen.queryByText("Please sign in again.")).toBeNull();
    expect(screen.getAllByText("You were signed out.")).toHaveLength(1);
  });

  it("lists a new chat under the title the server gave it, never words it held back", async () => {
    const earlier = { id: SAVED, title: "Lights off", updated_at: "2026-11-21T10:00:00Z" };
    replies["GET /api/mira/me"] = () => ({ body: { profile: { style: {} }, chats: [earlier] } });
    replies["POST /api/mira/chat"] = () => ({
      body: {
        reply: "Please reach out now.",
        crisis: true,
        chatId: "7a3d5b2f-2222-4333-8444-a55566667777",
        title: "Chat on 22 Nov",
      },
    });
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("everything feels dark");
    const list = await screen.findByRole("navigation", { name: "Your chats" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((a) => a.textContent)
    ).toEqual(["Chat on 22 Nov", "Lights off"]);
  });

  // Round-3 R3-CHAT-1 (CHAT-8's regression): a saved chat sent only its id, so with "Remember our
  // conversations" off the server had nothing to go on. The page always sends what it shows; the
  // server still reads its own copy while remembering is on.
  it("sends the conversation on the page along with a saved chat's id", async () => {
    replies[`GET /api/mira/chats/${SAVED}`] = () => ({
      body: {
        messages: [
          { id: 1, role: "user", content: "The code word is lantern." },
          { id: 2, role: "assistant", content: "Got it: lantern." },
        ],
      },
    });
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "It was lantern.", chatId: null } });
    render(<MiraChat signedIn initialChatId={SAVED} />);
    expect(await screen.findByText("Got it: lantern.")).toBeInTheDocument();
    typeAndSend("What was the code word?");
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(1));
    const sent = calls("POST /api/mira/chat")[0]!;
    expect(sent.chatId).toBe(SAVED);
    expect(JSON.stringify(sent.history)).toContain("The code word is lantern.");
  });

  // Round-2 audit CHAT-9, lead decision 3: a goal offer lived in its page view only, so after a
  // reload Mira's words pointed at an "Add as a goal" that was gone.
  it("shows a reopened chat's goal offers again, and Added for one already taken", async () => {
    replies[`GET /api/mira/chats/${SAVED}`] = () => ({
      body: {
        messages: [
          { id: 1, role: "user", content: "what could I try?" },
          { id: 2, role: "assistant", content: "One small step.", goal: "Leave one soft light on" },
          { id: 3, role: "user", content: "and another?" },
          { id: 4, role: "assistant", content: "Or this one.", goal: "Write one kind line" },
        ],
        added: ["Write one kind line"],
      },
    });
    render(<MiraChat signedIn initialChatId={SAVED} />);
    await screen.findByText("Or this one.");
    expect(screen.getAllByRole("button", { name: "Add as a goal" })).toHaveLength(1);
    expect(screen.getByText("Add as a goal").closest("div[class*=rounded]")).toHaveTextContent(
      "Leave one soft light on"
    );
    expect(screen.getByText("Added to your goals")).toBeInTheDocument();
  });

  it("keeps an anonymous chat's goal offer through a reload", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({
      body: { reply: "One small step.", goal: "Leave one soft light on" },
    });
    const first = render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("what could I try?");
    await screen.findByRole("button", { name: "Add as a goal" });
    first.unmount();
    render(<MiraChat signedIn={false} initialChatId={null} />);
    expect(await screen.findByRole("button", { name: "Add as a goal" })).toBeInTheDocument();
  });

  // Round-2 audit CHAT-29, lead decision 4: one chat can be deleted.
  describe("deleting this chat", () => {
    const list = [
      { id: SAVED, title: "Lights off", updated_at: "2026-11-22T10:00:00Z" },
      { id: "7a3d5b2f-2222-4333-8444-a55566667777", title: "Mirror", updated_at: "2026-11-21" },
      { id: "8b4e6c3a-3333-4444-8555-b66677778888", title: "Clothes", updated_at: "2026-11-20" },
    ];
    const open = async () => {
      replies["GET /api/mira/me"] = () => ({ body: { profile: { style: {} }, chats: list } });
      replies[`GET /api/mira/chats/${SAVED}`] = () => ({
        body: { messages: [{ id: 1, role: "user", content: "an earlier line" }] },
      });
      render(<MiraChat signedIn initialChatId={SAVED} />);
      await screen.findByText("an earlier line");
    };
    const deletes = () => fetchMock.mock.calls.filter(([, i]) => i?.method === "DELETE");

    // Round-3 R3-UXA-9 (UX-9): it was a dialog with Cancel · Delete, unlike every other delete;
    // now the kit's question, opening on "Keep it". R3-CHAT-5: after Delete, focus fell to the
    // page (it was moved while the dialog still made the page inert).
    const ask = () => screen.getByRole("group", { name: /^Delete this chat\?/ });
    it("asks first, then deletes it, takes it off the list at once and says so", async () => {
      await open();
      fireEvent.click(screen.getByRole("button", { name: "Delete this chat" }));
      expect(ask()).toHaveTextContent("Your other chats stay. This can't be undone.");
      expect(within(ask()).getByRole("button", { name: "Keep it" })).toHaveFocus();
      fireEvent.click(within(ask()).getByRole("button", { name: "Keep it" }));
      expect(screen.queryByRole("group", { name: /^Delete this chat\?/ })).toBeNull();
      expect(deletes()).toHaveLength(0);
      // Kept: the focus is back on the button that asked.
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Delete this chat" })).toHaveFocus()
      );

      replies[`DELETE /api/mira/chats/${SAVED}`] = () => ({ body: { success: true } });
      fireEvent.click(screen.getByRole("button", { name: "Delete this chat" }));
      fireEvent.click(within(ask()).getByRole("button", { name: "Delete" }));
      expect(await screen.findByText("Chat deleted.")).toBeInTheDocument();
      expect(deletes().map(([url]) => url)).toEqual([`/api/mira/chats/${SAVED}`]);
      expect(screen.queryByRole("group", { name: /^Delete this chat\?/ })).toBeNull();
      expect(screen.queryByText("an earlier line")).toBeNull();
      const nav = screen.getByRole("navigation", { name: "Your chats" });
      expect(
        within(nav)
          .getAllByRole("link")
          .map((a) => a.textContent)
      ).toEqual(["Mirror", "Clothes"]);
      expect(window.location.search).toBe("");
      // Gone with the chat, the button hands the focus to the conversation, never the page.
      await waitFor(() =>
        expect(screen.getByRole("region", { name: "Conversation" })).toHaveFocus()
      );
    });

    it("keeps the chat and says so when the delete doesn't go through", async () => {
      await open();
      replies[`DELETE /api/mira/chats/${SAVED}`] = () => ({
        status: 500,
        body: { error: "Unable to delete this chat." },
      });
      fireEvent.click(screen.getByRole("button", { name: "Delete this chat" }));
      fireEvent.click(within(ask()).getByRole("button", { name: "Delete" }));
      expect(await within(ask()).findByRole("alert")).toHaveTextContent(
        "Unable to delete this chat."
      );
      expect(screen.getByText("an earlier line")).toBeInTheDocument();
    });

    it("isn't offered for a chat that isn't saved", async () => {
      replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", chatId: null } });
      render(<MiraChat signedIn initialChatId={null} />);
      typeAndSend("hi");
      await screen.findByText("Try this.");
      expect(screen.queryByRole("button", { name: "Delete this chat" })).toBeNull();
    });
  });

  // Round-2 audit CHAT-5: Mira cites a guide practice by its address, which couldn't be tapped,
  // and named the production site on staging.
  it("turns the guide's address in Mira's reply into a link to this site's guide, and nothing else", async () => {
    replies["POST /api/mira/chat"] = () => ({
      body: {
        reply:
          "The full steps are at loveiq.org/mira/guide#practice-1. The whole guide: https://www.loveiq.org/mira/guide, not example.com/mira/guide.",
      },
    });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    const practice = await screen.findByRole("link", { name: "loveiq.org/mira/guide#practice-1" });
    expect(practice).toHaveAttribute("href", "/mira/guide#practice-1");
    expect(screen.getByRole("link", { name: "https://www.loveiq.org/mira/guide" })).toHaveAttribute(
      "href",
      "/mira/guide"
    );
    expect(screen.queryByRole("link", { name: /example\.com/ })).toBeNull();
    expect(practice.closest("p")).toHaveTextContent(
      "The full steps are at loveiq.org/mira/guide#practice-1. The whole guide: https://www.loveiq.org/mira/guide, not example.com/mira/guide."
    );
  });

  // Round-2 audit A11Y-11: the whole list was one live region, so readers repeated the person's
  // own words and read the answer buttons as text.
  it("announces only Mira's new reply, never the person's words or the buttons", async () => {
    let answer: (r: Response) => void = () => {};
    const usual = fetchMock.getMockImplementation()!;
    // The chat's reply is held back until the test lets it through; everything else answers.
    fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) =>
      url === "/api/mira/chat" ? new Promise<Response>((done) => (answer = done)) : usual(url, init)
    );
    onTestFinished(() => void fetchMock.mockImplementation(usual));
    render(<MiraChat signedIn initialChatId={null} />);
    const conversation = screen.getByRole("region", { name: "Conversation" });
    expect(conversation).not.toHaveAttribute("aria-live");
    const said = document.querySelector<HTMLElement>(".sr-only[aria-live='polite']")!;
    typeAndSend("I feel tense");
    await waitFor(() => expect(said).toHaveTextContent("Mira is writing…"));
    answer({
      ok: true,
      status: 200,
      json: async () => ({ reply: "That sounds hard.", invitation: miraConfig.intakeInvitation }),
    } as Response);
    await screen.findByRole("button", { name: miraConfig.intakeReplyButtons[0] });
    expect(said).toHaveTextContent(`Mira: That sounds hard. ${miraConfig.intakeInvitation}`);
    expect(said).not.toHaveTextContent("I feel tense");
    expect(said).not.toHaveTextContent(miraConfig.intakeReplyButtons[0]!);
  });

  it("doesn't send on the Enter that ends an input-method composition", async () => {
    render(<MiraChat signedIn initialChatId={null} />);
    const box = screen.getByLabelText("Message Mira");
    fireEvent.change(box, { target: { value: "こんにちは" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    expect(calls("POST /api/mira/chat")).toHaveLength(0);
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(1));
  });

  it("keeps an anonymous reply's sources and rating, and undoes a rating that failed", async () => {
    giveConsent();
    const sources = [{ id: "C1", label: "Smith 2020", link: null }];
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", sources } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");

    replies["POST /api/mira/event"] = (b) =>
      b.type === "rating"
        ? { status: 429, body: { error: "Please try again in a minute." } }
        : { body: {} };
    fireEvent.click(screen.getByRole("button", { name: "Helpful" }));
    expect(await screen.findByText("Please try again in a minute.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Helpful" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );

    replies["POST /api/mira/event"] = () => ({ body: { success: true } });
    fireEvent.click(screen.getByRole("button", { name: "Helpful" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("mira.chat.v1")!).turns[1]).toMatchObject({
        content: "Try this.",
        sources,
        rated: 1,
      })
    );
  });
});

describe("Intake answers", () => {
  const consent = () => giveConsent();

  it("offers the asked question's answers as buttons, and says which question was answered", async () => {
    consent();
    replies["POST /api/mira/chat"] = (b) =>
      b.message === "hi"
        ? { body: { reply: "Has this always been there, or is it more recent?", ask: "onset" } }
        : { body: { reply: "Thank you." } };
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    fireEvent.click(await screen.findByRole("button", { name: "A few years" }));
    await screen.findByText("Thank you.");
    expect(calls("POST /api/mira/chat")[1]).toMatchObject({
      message: "A few years",
      answering: "onset",
    });
    // The buttons belong to the newest reply only.
    expect(screen.queryByRole("button", { name: "A few years" })).toBeNull();
    // The asked question survives a reload with this browser's chat.
    expect(JSON.parse(localStorage.getItem("mira.chat.v1")!).turns[1].ask).toBe("onset");
  });

  it("counts a typed answer too, but not a skip", async () => {
    consent();
    replies["POST /api/mira/chat"] = () => ({
      body: { reply: "When do you feel it most?", ask: "where" },
    });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByRole("group", { name: "Your answer: pick any" });
    typeAndSend("mostly in the mirror");
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(2));
    expect(calls("POST /api/mira/chat")[1]).toMatchObject({ answering: "where" });
    fireEvent.click(await screen.findByRole("button", { name: "Skip this one" }));
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(3));
    expect(calls("POST /api/mira/chat")[2]!.answering).toBeUndefined();
  });

  it("sends several picks at once, and a 1 to 7 rating in words", async () => {
    consent();
    let n = 0;
    replies["POST /api/mira/chat"] = () => {
      n += 1;
      return n === 1
        ? { body: { reply: "When do you feel it most?", ask: "where" } }
        : { body: { reply: "How much does it get in the way?", ask: "severity" } };
    };
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    fireEvent.click(await screen.findByRole("button", { name: "Clothes" }));
    fireEvent.click(screen.getByRole("button", { name: "Mirror" }));
    const group = screen.getByRole("group", { name: "Your answer: pick any" });
    fireEvent.click(within(group).getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(2));
    // In the question's own order, whatever order they were tapped in.
    expect(calls("POST /api/mira/chat")[1]!.message).toBe("Mirror, Clothes");
    fireEvent.click(await screen.findByRole("button", { name: "5 of 7" }));
    await waitFor(() => expect(calls("POST /api/mira/chat")).toHaveLength(3));
    expect(calls("POST /api/mira/chat")[2]).toMatchObject({
      message: "5 of 7",
      answering: "severity",
    });
  });
});

describe("Body check", () => {
  const signedInDue = (due: "baseline" | "week4" | null) => {
    replies["GET /api/mira/me"] = () => ({
      body: { profile: { style: {} }, chats: [], bodyCheck: { due } },
    });
  };
  const reply = (extra: Record<string, unknown> = {}) => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Tell me more.", ...extra } });
  };
  const events = () =>
    calls("POST /api/mira/event")
      .filter((b) => b.type === "track")
      .map((b) => b.name);

  it("is offered after a reply when due, and saves the ten answers in order", async () => {
    signedInDue("baseline");
    reply();
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    // The statements come in a dialog, one at a time.
    expect(await screen.findByRole("dialog", { name: "Body check" })).toBeInTheDocument();
    const picks = [5, 4, 4, 3, 3, 2, 4, 5, 3, 4];
    const labels = ["Never", "Seldom", "Sometimes", "Often", "Always"];
    for (const [i, v] of picks.entries()) {
      await screen.findByText(`Body check · statement ${i + 1} of 10`);
      fireEvent.click(screen.getByRole("button", { name: labels[v - 1] }));
    }
    await screen.findByText("Thank you. I’ll ask again in four weeks.");
    expect(screen.queryByRole("dialog", { name: "Body check" })).toBeNull();
    expect(calls("POST /api/mira/body-check")).toEqual([{ answers: picks }]);
    expect(events()).toEqual(expect.arrayContaining(["body_check_offered", "body_check_started"]));
  });

  // The card closed itself 4 s after its thank-you, and every way out left the focus on the page.
  // Round-3 R3-HAB-10: after the last answer the focus still fell to the page (moved while the
  // dialog made it inert); it goes to the thank-you, then to the composer on Close.
  it("lands on its thank-you, which stays until its own Close, then in the composer", async () => {
    signedInDue("baseline");
    reply();
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    for (let i = 0; i < 9; i++) {
      await screen.findByText(`Body check · statement ${i + 1} of 10`);
      fireEvent.click(screen.getByRole("button", { name: "Often" }));
    }
    await screen.findByText("Body check · statement 10 of 10");
    const thanks = "Thank you. I’ll ask again in four weeks.";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Often" })));
      await act(async () => undefined); // the save's answer
      expect(screen.getByText(thanks)).toBeVisible();
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(screen.getByText(thanks)).toBeVisible(); // no timer takes it away
      expect(screen.getByText(thanks)).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(thanks)).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Message Mira")).toHaveFocus());
  });

  it("puts the focus in the composer after Not now, and after Stop for now", async () => {
    signedInDue("baseline");
    reply();
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    const notNow = await screen.findByRole("button", { name: "Not now" });
    notNow.focus();
    fireEvent.click(notNow);
    await waitFor(() => expect(screen.getByLabelText("Message Mira")).toHaveFocus());
    cleanup();
    localStorage.clear(); // Not now's three days
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(2));
    typeAndSend("hello");
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    const stop = await screen.findByRole("button", { name: "Stop for now" });
    stop.focus();
    fireEvent.click(stop);
    expect(screen.queryByRole("dialog", { name: "Body check" })).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Message Mira")).toHaveFocus());
  });

  it("lets a statement be changed with Back", async () => {
    signedInDue("baseline");
    reply();
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    fireEvent.click(await screen.findByRole("button", { name: "Never" }));
    await screen.findByText("Body check · statement 2 of 10");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByText("Body check · statement 1 of 10");
    expect(screen.getByRole("button", { name: "Never" })).toHaveAttribute("aria-pressed", "true");
  });

  it("waits three days after Not now, and isn't offered beside a question or when not due", async () => {
    signedInDue("baseline");
    reply();
    const { unmount } = render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    unmount();
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(2));
    typeAndSend("hello again");
    await screen.findAllByText("Tell me more.");
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
  });

  // Round-2 audit CHAT-4: it stacked under Mira's goal offer, two asks at once.
  // Round-3 R3-CHAT-9: her plain replies often end with a question of her own, and the card came
  // right under it: two asks at once.
  it("waits while Mira's reply ends with her own question, and comes with a later one", async () => {
    signedInDue("baseline");
    let n = 0;
    const said = [
      "When does the feeling arrive, as you undress?",
      "¿Y cuándo llega?", // a question in another script's mark too
      "メモしておきますね？",
      "That makes sense.",
    ];
    replies["POST /api/mira/chat"] = () => ({ body: { reply: said[n++] } });
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    for (const words of said.slice(0, 3)) {
      typeAndSend("hello");
      await screen.findByText(words);
      expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    }
    typeAndSend("hello");
    expect(await screen.findByRole("button", { name: "Start" })).toBeInTheDocument();
  });

  it("isn't offered with a reply that offers a goal", async () => {
    signedInDue("baseline");
    reply({ goal: "Leave one soft light on" });
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    await screen.findByRole("button", { name: "Add as a goal" });
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(events()).not.toContain("body_check_offered");
  });

  it("isn't offered with a reply that asks an intake question, or when nothing is due", async () => {
    signedInDue("baseline");
    reply({ ask: "onset" });
    const first = render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(1));
    typeAndSend("hello");
    await screen.findByText("Tell me more.");
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    first.unmount();
    signedInDue(null);
    reply();
    render(<MiraChat signedIn initialChatId={null} />);
    await waitFor(() => expect(calls("GET /api/mira/me")).toHaveLength(2));
    typeAndSend("hello");
    await screen.findByText("Tell me more.");
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
  });
});

describe("First-message consent (in the chat, 1 Dec 2026)", () => {
  // Mark (LoveIQ Sync 30 Nov 2026): in the chat, not a pop-up to click away; two ticks (Marcus's board).
  const step = () => screen.getByRole("region", { name: "Before you talk to Mira" });
  const adult = () => within(step()).getByRole("checkbox", { name: /18 or older/ });
  const terms = () => within(step()).getByRole("checkbox", { name: /I accept the/ });
  const consentEvents = () => calls("POST /api/mira/event").filter((b) => b.type === "consent");
  const ratings = () => calls("POST /api/mira/event").filter((b) => b.type === "rating");

  it("holds the first message until both ticks, and sends it on the second, kept with its version", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("region", { name: "Before you talk to Mira" });
    typeAndSend("hi");
    expect(within(step()).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(step()).getByRole("status")).toHaveTextContent(
      "Tick both boxes and your message goes to Mira."
    );
    expect(document.activeElement).toBe(adult());
    fireEvent.click(adult());
    expect(calls("POST /api/mira/chat")).toHaveLength(0);
    expect(consentEvents()).toEqual([]);
    fireEvent.click(terms());
    await screen.findByText("Try this.");
    expect(screen.queryByRole("region", { name: "Before you talk to Mira" })).toBeNull();
    expect(calls("POST /api/mira/chat")).toEqual([
      expect.objectContaining({ message: "hi", consent: true }),
    ]);
    expect(consentEvents()).toEqual([{ type: "consent", version: CONSENT_VERSION }]);
    expect(JSON.parse(localStorage.getItem("mira.consent.v1")!)).toEqual({
      version: CONSENT_VERSION,
    });
  });

  it("lets a tapped prompt wait the same way, and sends it once both are ticked", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    fireEvent.click(await screen.findByRole("button", { name: miraConfig.starterChips[0] }));
    expect(calls("POST /api/mira/chat")).toHaveLength(0);
    fireEvent.click(terms());
    fireEvent.click(adult());
    await screen.findByText("Try this.");
    expect(calls("POST /api/mira/chat")).toEqual([
      expect.objectContaining({ message: miraConfig.starterChips[0] }),
    ]);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("asks again in a browser that ticked an older wording, and not after this one", async () => {
    localStorage.setItem("mira.consent.v1", JSON.stringify({ version: "mira-2026-11-24" }));
    const first = render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("region", { name: "Before you talk to Mira" });
    expect(adult()).not.toBeChecked();
    expect(terms()).not.toBeChecked();
    first.unmount();

    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    expect(screen.queryByRole("region", { name: "Before you talk to Mira" })).toBeNull();
  });

  it("sits in the chat with the page, not as a pop-up, with nothing to click away", async () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    const box = await screen.findByRole("region", { name: "Before you talk to Mira" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      within(box).getByRole("heading", { name: "Before you talk to Mira" })
    ).toBeInTheDocument();
    expect(
      within(box).getByText("No account needed. Mira can be wrong and is not a therapist.")
    ).toBeInTheDocument();
    expect(within(box).queryByRole("button")).toBeNull();
    expect(screen.getByLabelText("Message Mira")).toBeInTheDocument();
    expect(consentEvents()).toEqual([]);
  });

  it("names the terms on their own tick, each linked", async () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("region", { name: "Before you talk to Mira" });
    expect(terms().closest("label")).toHaveTextContent(
      "I accept the Terms & Conditions, Terms of Use and Digital Content & Subscription Terms, and I have read the Privacy Policy and the Medical & Psychological Disclaimer."
    );
    const links = within(terms().closest("label")!).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/terms-and-conditions",
      "/terms-of-use",
      "/digital-content-terms",
      "/privacy-policy",
      "/medical-disclaimer",
    ]);
  });

  it("shows no step for a browser that already agreed, or a signed-in one", async () => {
    giveConsent();
    const first = render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByLabelText("Message Mira");
    expect(screen.queryByRole("region", { name: "Before you talk to Mira" })).toBeNull();
    first.unmount();
    localStorage.clear();
    render(<MiraChat signedIn initialChatId={null} />);
    await screen.findByLabelText("Message Mira");
    expect(screen.queryByRole("region", { name: "Before you talk to Mira" })).toBeNull();
  });

  // Round-2 audit CHAT-6: the first thumb is final, but the other one looked live.
  it("shows the other thumb as unavailable once a reply is rated", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    giveConsent();
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    const up = await screen.findByRole("button", { name: "Helpful" });
    expect(up).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Not helpful" }));
    await waitFor(() => expect(up).toHaveAttribute("aria-disabled", "true"));
    expect(screen.getByRole("button", { name: "Not helpful" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    fireEvent.click(up);
    expect(ratings()).toHaveLength(1);
  });

  it("sends the thumbs only when a reply is rated, never its words", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    giveConsent();
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    fireEvent.click(await screen.findByRole("button", { name: "Not helpful" }));
    await waitFor(() => expect(ratings()).toEqual([{ type: "rating", rating: -1 }]));
    expect(calls("POST /api/mira/chat")[0]!.signedIn).toBeUndefined(); // anonymous
  });
});

describe("Welcome", () => {
  it("the logo goes back to the start: a new chat when signed in", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", chatId: null } });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    expect(screen.queryByRole("heading", { level: 1, name: /Talk to/ })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Applied Psychometrics BETA, talk to Mira" }));
    expect(screen.getByRole("heading", { level: 1, name: /Talk to/ })).toBeInTheDocument();
    expect(screen.queryByText("Try this.")).toBeNull();
  });

  it("the logo goes back to the start without losing the chat the sign-up card keeps", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = (b) =>
      b.message === "hi"
        ? { body: { reply: "Try this.", freeLeft: 0 } }
        : { body: { gate: true, freeLeft: 0 } };
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    typeAndSend("again");
    await screen.findByText(CARD);
    fireEvent.click(screen.getByRole("link", { name: "Applied Psychometrics BETA, talk to Mira" }));
    expect(screen.getByRole("heading", { level: 1, name: /Talk to/ })).toBeInTheDocument();
    expect(screen.getByText(CARD)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("mira.chat.v1")!).turns).toHaveLength(2);
    // The composer stays there too: what is sent from it belongs to that chat, which comes back
    // (and a message the account must send waits in the box, R3-CHAT-4).
    replies["POST /api/mira/chat"] = () => ({ body: { gate: true, freeLeft: 0 } });
    typeAndSend("one more thing");
    expect(await screen.findByText("Try this.")).toBeInTheDocument();
    expect(screen.getByLabelText("Message Mira")).toHaveValue("one more thing");
    expect(screen.queryByRole("heading", { level: 1, name: /Talk to/ })).toBeNull();
  });

  // Round-2 audit A11Y-6 (WCAG 2.2.2, 2.4.7): on phones the prompts glided in an endless loop
  // with no way to stop it, and a focused prompt slid off the screen. A still row instead, which
  // scrolls by hand, as it already did with reduced motion.
  // 2 Dec 2026, Eman: the prompts glide on phones; WCAG 2.2.2 needs a way to stop them (Marquee.tsx).
  it("lists each starter prompt once for screen readers, in a row its Pause button stops", async () => {
    render(<MiraChat signedIn initialChatId={null} />);
    const chip = miraConfig.starterChips[0];
    expect(await screen.findAllByRole("button", { name: chip })).toHaveLength(1);
    // The loop's copy: hidden from screen readers and out of the tab order, a tap still works.
    const copies = screen.getAllByText(chip).filter((el) => el.closest('[aria-hidden="true"]'));
    expect(copies).toHaveLength(1);
    expect(copies[0]).toHaveAttribute("tabindex", "-1");
    fireEvent.click(screen.getByRole("button", { name: "Pause: Things to ask Mira" }));
    expect(screen.getByRole("button", { name: "Play: Things to ask Mira" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  // 2 Dec 2026: the gliding row (Marquee.tsx) drew its rows as divs, so the review cards' <li>s sat
  // outside any list, and a screen reader no longer said how many there are.
  it("reads the reviews as one list of four", async () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    const rows = await screen.findAllByRole("region", { name: "Reviews of the LoveIQ report" });
    for (const row of rows) {
      expect(within(within(row).getByRole("list")).getAllByRole("listitem")).toHaveLength(4);
    }
  });

  // 2 Dec 2026, Eman: the real reviews from the report's old paywall replace the invented examples,
  // with no tags on the cards ("no need for tags") and no Pause button on their row.
  it("shows the real reviews of the LoveIQ report, and a tap on their row pauses it until the next tap", async () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    const [row] = await screen.findAllByRole("region", { name: "Reviews of the LoveIQ report" });
    const list = within(row!).getByRole("list");
    for (const name of ["Dorian", "Philipp", "Richard", "Marija"]) {
      expect(within(list).getByText(name)).toBeInTheDocument();
    }
    expect(screen.queryByText("Example")).toBeNull();
    // No visible button (Eman: "remove pause button from them"): the whole row is the toggle.
    const [toggle] = screen.getAllByRole("button", { name: "Pause: Reviews of the LoveIQ report" });
    expect(toggle).toBeEmptyDOMElement();
    fireEvent.click(toggle!);
    expect(
      screen.getAllByRole("button", { name: "Play: Reviews of the LoveIQ report" })[0]
    ).toHaveAttribute("aria-pressed", "true");
    // Inline, so the animation's own shorthand can't set it running again (2 Dec 2026).
    expect(
      toggle!.parentElement!.querySelector<HTMLElement>("section > div")!.style.animationPlayState
    ).toBe("paused");
  });

  it("hands the logo's link no function outside the chat, so server-rendered pages can use it", () => {
    // /mira/privacy and /mira/guide render it on the server: a function prop there is a 500.
    expect((Wordmark({}) as { props: { onClick?: unknown } }).props.onClick).toBeUndefined();
    expect(
      (Wordmark({ onHome: () => {} }) as { props: { onClick?: unknown } }).props.onClick
    ).toBeTypeOf("function");
  });

  it("says what Mira was trained on", () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    expect(screen.getByText(/of research on/, { selector: "p" })).toHaveTextContent(
      "Trained on 100+ scientific papers & 100M+ words of research on body confidence"
    );
  });
});

describe("“Make Mira yours” tip (coaching style)", () => {
  const tip = () => screen.queryByRole("note", { name: "Tip" });

  it("shows once after a reply, opens the coaching panel, and never comes back in that browser", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", chatId: null } });
    const first = render(<MiraChat signedIn initialChatId={null} />);
    expect(tip()).toBeNull();
    typeAndSend("hi");
    await screen.findByText("Try this.");
    expect(await screen.findByRole("note", { name: "Tip" })).toHaveTextContent("Make Mira yours");
    fireEvent.click(within(tip()!).getByRole("button", { name: "Set it up" }));
    expect(screen.getByRole("dialog", { name: "How Mira coaches you" })).toBeInTheDocument();
    expect(tip()).toBeNull();
    expect(tracked()).toEqual(["chat_opened", "style_tip_shown", "style_tip_opened"]);
    first.unmount();

    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hello");
    await screen.findByText("Try this.");
    expect(tip()).toBeNull();
  });

  // R4-CORE-2: the tip was drawn over the conversation (fixed on phones, absolute from sm), right
  // where the chat scrolls a new reply's first line, hiding it; and it came under Mira's own
  // question, two asks at once.
  it("takes its own room above the conversation, never over the reply, and waits out her question", async () => {
    const answers = ["Which of the two feels more doable for you?", "Try this."];
    replies["POST /api/mira/chat"] = () => ({ body: { reply: answers.shift()!, chatId: null } });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Which of the two feels more doable for you?");
    await new Promise((r) => setTimeout(r, 20));
    expect(tip()).toBeNull();
    typeAndSend("the first");
    await screen.findByText("Try this.");
    const note = await screen.findByRole("note", { name: "Tip" });
    // In the page's flow: nothing on its way up is laid over the conversation.
    for (let el: HTMLElement | null = note; el; el = el.parentElement) {
      expect(el.className).not.toMatch(/(^|\s)(sm:)?(fixed|absolute)(\s|$)/);
    }
    // Between the header and the conversation, so the conversation starts below it.
    const conversation = screen.getByRole("region", { name: "Conversation" });
    expect(note.closest("header")).toBeNull();
    expect(
      note.compareDocumentPosition(conversation) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(conversation.contains(note)).toBe(false);
  });

  it("Not now puts it away for good in that browser", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    const note = await screen.findByRole("note", { name: "Tip" });
    fireEvent.click(within(note).getByRole("button", { name: "Not now" }));
    expect(tip()).toBeNull();
    expect(localStorage.getItem("mira.tip.style.v1")).not.toBeNull();
  });

  // Round-2 audit SET-3, the chat's side: the panel saved the whole style from the copy the page
  // loaded, so a change made meanwhile in Settings or another tab went back without a word.
  it("saves only what the panel changed, onto the newest saved style", async () => {
    let reads = 0;
    replies["GET /api/mira/me"] = () => ({
      body: {
        profile: { style: ++reads === 1 ? { guidance: 2 } : { guidance: 2, depth: 4 } },
        chats: [],
      },
    });
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    fireEvent.click(screen.getByRole("button", { name: "Coaching style" }));
    fireEvent.click(screen.getByRole("radio", { name: "Tone 5 of 5" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("PATCH /api/mira/me")).toHaveLength(1));
    expect(calls("PATCH /api/mira/me")[0]).toEqual({
      style: { guidance: 2, depth: 4, tone: 5 },
    });
  });

  it("keeps a style another tab of this browser saved, when anonymous", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    localStorage.setItem("mira.style.v1", JSON.stringify({ depth: 4 })); // the other tab
    fireEvent.click(screen.getByRole("button", { name: "Coaching style" }));
    fireEvent.click(screen.getByRole("radio", { name: "Tone 5 of 5" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("mira.style.v1")!)).toEqual({ depth: 4, tone: 5 })
    );
  });

  // Decision 9: the account was stopped as under 18 (elsewhere) while this chat was open.
  it("closes on a save refused as under 18, and the chat says Mira is only for adults", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    replies["PATCH /api/mira/me"] = () => ({
      status: 403,
      body: { error: "Mira is only for adults.", minor: true },
    });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    fireEvent.click(screen.getByRole("button", { name: "Coaching style" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "How Mira coaches you" })).toBeNull()
    );
    expect(screen.getByText("Mira is only for adults.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tracked()).not.toContain("style_saved");
  });

  it("counts a saved style", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    replies["PATCH /api/mira/me"] = () => ({ body: { success: true } });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    fireEvent.click(screen.getByRole("button", { name: "Coaching style" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(tracked()).toContain("style_saved"));
  });
});

// Round-2 audit A11Y-9 / CHAT-12: buttons with role="radio" and no arrow keys made 25 Tab
// stops, and the unselected points were 14-px rings at 1.5:1.
describe("How Mira coaches you", () => {
  it("is five native radio groups, so each scale is one Tab stop that arrow keys move", () => {
    const onChange = vi.fn();
    render(<StyleScales value={{ guidance: 2 }} onChange={onChange} />);
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios).toHaveLength(25);
    expect(radios.every((r) => r.tagName === "INPUT" && r.type === "radio")).toBe(true);
    expect(new Set(radios.map((r) => r.name)).size).toBe(5);
    expect(screen.getByRole("group", { name: "Guidance" })).toContainElement(radios[0]!);
    expect(screen.getByRole("radio", { name: "Guidance 2 of 5" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Depth 3 of 5" })).toBeChecked(); // balanced
    fireEvent.click(screen.getByRole("radio", { name: "Guidance 4 of 5" }));
    expect(onChange).toHaveBeenCalledWith({ guidance: 4 });
    // An unselected point is ringed in muted (4.5:1 on the page in both themes), not mist.
    const ring = screen.getByRole("radio", { name: "Tone 1 of 5" }).nextElementSibling!;
    expect(ring.className).toContain("border-ap-muted");
    expect(ring.className).not.toContain("border-ap-mist");
  });

  // Round-3 R3-CHAT-8: a fieldset's legend is drawn in its top border, so each scale's heading
  // broke the divider above it ("Depth ————"). Floated, it is an ordinary first line inside.
  it("keeps each scale's heading off the divider line", () => {
    render(<StyleScales value={{}} onChange={() => {}} />);
    for (const name of ["Guidance", "Depth"]) {
      const legend = within(screen.getByRole("group", { name })).getByText(name);
      expect(legend.tagName).toBe("LEGEND");
      expect(legend).toHaveClass("float-left", "w-full");
      expect(legend.nextElementSibling).toHaveClass("clear-left");
    }
  });
});

// From the voice stream's audit (round 2): when a voice session ended, its panel went with the
// focused End or "Not now", and keyboard focus fell to the page.
describe("after a voice session", () => {
  class Recognizer {
    lang = "";
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult = null;
    onerror = null;
    onend = null;
    start() {}
    stop() {}
    abort() {}
  }
  beforeEach(() => {
    vi.stubGlobal("SpeechRecognition", Recognizer);
    vi.stubGlobal("speechSynthesis", { speak: vi.fn(), cancel: vi.fn(), getVoices: () => [] });
    vi.spyOn(navigator, "vendor", "get").mockReturnValue("Google Inc.");
    giveConsent();
  });
  const talk = () => screen.getByRole("button", { name: "Talk to Mira" });
  const press = (name: string) => {
    const b = screen.getByRole("button", { name });
    b.focus();
    fireEvent.click(b);
  };

  // Round-3 R3-ACCT-8: Talk opened "Before you talk to Mira" for a browser with no tick on
  // file, which is every browser stopped as under 18.
  it("never asks a stopped browser for the 18+ tick before Talk either", async () => {
    localStorage.removeItem("mira.consent.v1"); // the stop forgets it
    render(<MiraChat signedIn={false} initialChatId={null} stopped />);
    press(talk().getAttribute("aria-label")!);
    expect(await screen.findByRole("heading", { name: "Before you talk" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Before you talk to Mira" })).toBeNull();
  });

  it("gives the focus back to Talk when the notice is put off", async () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("button", { name: "Talk to Mira" });
    press("Talk to Mira");
    await screen.findByRole("heading", { name: "Before you talk" });
    press("Not now");
    await waitFor(() => expect(document.activeElement).toBe(talk()));
  });

  it("gives the focus back to Talk when the session is ended", async () => {
    localStorage.setItem("mira.voice.notice.v1", JSON.stringify({ version: VOICE_NOTICE_VERSION }));
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("button", { name: "Talk to Mira" });
    press("Talk to Mira");
    await screen.findByRole("button", { name: "End" });
    press("End");
    await waitFor(() => expect(document.activeElement).toBe(talk()));
  });
});

// Eman, 24 Nov 2026: a chat without an account is kept too, under the consent that names it.
describe("A chat Mira keeps without an account", () => {
  const KEPT = "9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
  const step = () => screen.getByRole("region", { name: "Before you talk to Mira" });
  const sent = () => calls("POST /api/mira/chat");
  const deletes = () => fetchMock.mock.calls.filter(([, i]) => i?.method === "DELETE");
  const ask = () => screen.getByRole("group", { name: /^Delete this chat\?/ });

  it("is named in the tick: kept, to coach and for her team to read to improve her", async () => {
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("region", { name: "Before you talk to Mira" });
    expect(
      within(step())
        .getByRole("checkbox", { name: /18 or older/ })
        .closest("label")
    ).toHaveTextContent(
      "I'm 18 or older, and I agree that Mira may process what I share about my sex life and health to coach me, and to count, without my words, how Mira is used and whether she helps. Mira keeps our conversation, to coach me and so her team can read it to improve her. Our analytics tools also see what I type."
    );
  });

  it("sends that tick's version, from the first message the ticks let go", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByRole("region", { name: "Before you talk to Mira" });
    typeAndSend("hi");
    for (const box of within(step()).getAllByRole("checkbox")) fireEvent.click(box);
    await screen.findByText("Try this.");
    expect(sent()[0]).toMatchObject({ consentVersion: CONSENT_VERSION });
  });

  it("sends no version for a stopped browser or a signed-in page", async () => {
    replies["POST /api/mira/chat"] = () => ({ body: { reply: miraConfig.minorMessage } });
    const stopped = render(<MiraChat signedIn={false} initialChatId={null} stopped />);
    typeAndSend("hello");
    await waitFor(() => expect(sent()).toHaveLength(1));
    stopped.unmount();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hello");
    await screen.findByText("Try this.");
    for (const body of sent()) expect(body).not.toHaveProperty("consentVersion");
  });

  it("goes on in the kept chat, after a reload too, and a new chat starts another", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = (b) => ({
      body: { reply: `Reply to ${String(b.message)}`, anonChat: KEPT },
    });
    const first = render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Reply to hi");
    expect(sent()[0]).not.toHaveProperty("anonChat");
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("mira.chat.v1")!)).toMatchObject({ anonChat: KEPT })
    );
    first.unmount();
    render(<MiraChat signedIn={false} initialChatId={null} />);
    await screen.findByText("Reply to hi");
    typeAndSend("and then?");
    await screen.findByText("Reply to and then?");
    expect(sent()[1]).toMatchObject({ consentVersion: CONSENT_VERSION, anonChat: KEPT });
    fireEvent.click(screen.getAllByRole("button", { name: /New chat/ })[0]!);
    typeAndSend("fresh");
    await screen.findByText("Reply to fresh");
    expect(sent()[2]).not.toHaveProperty("anonChat");
  });

  it("can be deleted from the chat page: here, on the server, and any other kept from here", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", anonChat: KEPT } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    fireEvent.click(screen.getByRole("button", { name: "Delete this chat" }));
    expect(ask()).toHaveTextContent(
      "Delete this chat? It goes for good, here and on our servers, and so does any other chat Mira kept from this browser. This can't be undone."
    );
    replies["DELETE /api/mira/chat"] = () => ({ body: { success: true } });
    fireEvent.click(within(ask()).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Chat deleted.")).toBeInTheDocument();
    expect(deletes().map(([url]) => url)).toEqual(["/api/mira/chat"]);
    expect(screen.queryByText("Try this.")).toBeNull();
    expect(localStorage.getItem("mira.chat.v1")).toBeNull();
  });

  it("keeps the chat and says so when the delete doesn't go through", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", anonChat: KEPT } });
    replies["DELETE /api/mira/chat"] = () => ({
      status: 500,
      body: { error: "Unable to delete this chat." },
    });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    fireEvent.click(screen.getByRole("button", { name: "Delete this chat" }));
    fireEvent.click(within(ask()).getByRole("button", { name: "Delete" }));
    expect(await within(ask()).findByRole("alert")).toHaveTextContent(
      "Unable to delete this chat."
    );
    expect(screen.getByText("Try this.")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("mira.chat.v1")!)).toMatchObject({ anonChat: KEPT });
  });

  it("offers no delete for a chat Mira didn't keep", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this." } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    expect(screen.queryByRole("button", { name: "Delete this chat" })).toBeNull();
  });

  it("the sign-up card leaves the delete as it was, and names what an account gives", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = (b) =>
      b.message === "hi"
        ? { body: { reply: "Try this.", freeLeft: 0, anonChat: KEPT } }
        : { body: { gate: true, freeLeft: 0 } };
    replies["DELETE /api/mira/chat"] = () => ({ body: { success: true } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    typeAndSend("and then?");
    await screen.findByText(CARD);
    expect(
      screen.getByText(/Create a free account to keep talking with Mira\. Your chats are saved/)
    ).toHaveTextContent("she remembers what matters to you.");
    fireEvent.click(screen.getByRole("button", { name: "Delete this chat" }));
    fireEvent.click(within(ask()).getByRole("button", { name: "Delete" }));
    await screen.findByText("Chat deleted.");
    expect(screen.getByText(CARD)).toBeInTheDocument();
  });
});

describe("Free conversations", () => {
  it("shows no card right after a reply with none left, only the line under the composer", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", freeLeft: 0 } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    expect(screen.queryByText(CARD)).toBeNull();
    expect(
      screen.getByText("This is your last free conversation: a new one needs a free account.")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Message Mira")).toBeInTheDocument();
  });

  it("shows the card when New chat is pressed with none left, and keeps the chat", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", freeLeft: 0 } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    fireEvent.click(screen.getAllByRole("button", { name: /New chat/ })[0]!);
    expect(await screen.findByText(CARD)).toBeInTheDocument();
    expect(
      screen.getByText(/Create a free account to keep talking with Mira\. Your chats are saved/)
    ).toHaveTextContent("she remembers what matters to you.");
    expect(screen.getByRole("link", { name: "Have an account? Sign in" })).toHaveAttribute(
      "href",
      "/mira/start"
    );
    // The card's own link (the signed-out sidebar has one too).
    const cardSignUp = screen
      .getAllByRole("link", { name: "Sign up free" })
      .find((a) => !a.closest("nav"));
    expect(cardSignUp).toHaveAttribute("href", "/mira/start");
    expect(screen.queryByText("Keep talking with Mira, for free")).toBeNull();
    // Round-2 audit CHAT-22: the composer stays, so a message about a crisis can still be sent.
    expect(screen.getByLabelText("Message Mira")).toBeInTheDocument();
    // The page goes back to the start, and the chat the card promises to bring along is kept.
    expect(screen.getByRole("heading", { level: 1, name: /Talk to/ })).toBeInTheDocument();
    // Saved by an effect after the card renders: on a busy machine it lands a moment later.
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("mira.chat.v1")!)).toMatchObject({
        gate: true,
        freeLeft: 0,
      })
    );
    expect(tracked()).toContain("gate_shown");
  });

  it("shows the card when the server answers gate, and a crisis message is still answered", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = (b) =>
      b.message === "hi"
        ? { body: { reply: "Try this.", freeLeft: 0 } }
        : b.message === "everything feels dark"
          ? { body: { reply: "Please reach out now.", crisis: true } }
          : { body: { gate: true, freeLeft: 0 } };
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    typeAndSend("everything feels dark");
    await screen.findByText("Please reach out now.");
    // Never beside the reply that brought the support lines.
    expect(screen.queryByText(CARD)).toBeNull();
    typeAndSend("and then?");
    expect(await screen.findByText(CARD)).toBeInTheDocument();
    expect(calls("POST /api/mira/chat").map((b) => b.message)).toEqual([
      "hi",
      "everything feels dark",
      "and then?",
    ]);
  });

  // Round-3 R3-CHAT-4: the gated message stayed as a sent bubble with no reply, the live line
  // went quiet after "Mira is writing…", and nothing said it never reached Mira.
  it("puts a message the free account must send back in the box, and says so", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = (b) =>
      b.message === "hi"
        ? { body: { reply: "Try this.", freeLeft: 0 } }
        : { body: { gate: true, freeLeft: 0 } };
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("Try this.");
    const said = document.querySelector<HTMLElement>(".sr-only[aria-live='polite']")!;
    typeAndSend("and then?");
    const notSent = await screen.findByText(
      "That message wasn't sent: create a free account to send it."
    );
    expect(notSent).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText(CARD)).toBeInTheDocument();
    expect(screen.getByLabelText("Message Mira")).toHaveValue("and then?");
    // No bubble left waiting for a reply, here or in the chat the account brings along.
    expect(document.querySelectorAll("[data-msg]")).toHaveLength(2);
    await waitFor(() => expect(localStorage.getItem("mira.chat.v1")).not.toContain("and then?"));
    // Nor is the reply before it read out a second time.
    expect(said).toHaveTextContent("");
  });

  it("isn't put beside a crisis reply: the person can still write", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({
      body: { reply: "Please reach out now.", crisis: true, freeLeft: 0 },
    });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("everything feels dark");
    await screen.findByText("Please reach out now.");
    expect(screen.queryByText(CARD)).toBeNull();
    expect(screen.getByLabelText("Message Mira")).toBeInTheDocument();
    // Nor its one-line version under the composer.
    expect(screen.queryByText(/free conversation|free account/)).toBeNull();
  });

  it("counts the last three down in conversations", async () => {
    giveConsent();
    replies["POST /api/mira/chat"] = () => ({ body: { reply: "Try this.", freeLeft: 3 } });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    typeAndSend("hi");
    expect(
      await screen.findByText("3 more free conversations before you need a free account.")
    ).toBeInTheDocument();
  });
});

describe("Sign-up ticks, honeypot and where it ends", () => {
  const box = (name: RegExp) => screen.getByRole("checkbox", { name });
  const signIn = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    await screen.findByRole("heading", { name: "Check your inbox" });
    fireEvent.change(screen.getByLabelText("Code from the email"), {
      target: { value: "12345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
  };

  it("needs two ticks; the LoveIQ result one starts unticked and goes with the code check", async () => {
    render(<SignUpFlow />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    const send = screen.getByRole("button", { name: "Send me a code" });
    const assessment = box(/Use my LoveIQ test result to tailor my coaching/);
    expect(assessment).not.toBeChecked();
    expect(
      screen.getAllByRole("checkbox", { name: /./ }).filter((c) => c.hasAttribute("aria-required"))
    ).toHaveLength(2);
    expect(screen.queryByText("Beta version")).toBeNull();
    expect(screen.queryByText(/It takes a minute/)).toBeNull();
    expect(
      screen.getByText("Took a test? Use the same email to link your result.")
    ).toBeInTheDocument();
    // Round-3 R3-ACCT-4: only a new account takes it; a returning sign-in keeps the saved choice.
    expect(screen.getByText("Optional, for a new account")).toBeInTheDocument();
    expect(screen.queryByText(/team may read replies I rate/)).toBeNull(); // the box went (21 Nov)
    const adultAndConsent = box(
      /I confirm that I am 18 or older, and I agree that Mira may process what I share about my sex life and health to coach me/
    );
    expect(adultAndConsent.closest("label")).toHaveTextContent(
      "I confirm that I am 18 or older, and I agree that Mira may process what I share about my sex life and health to coach me, and to count, without my words, how Mira is used and whether she helps."
    );
    fireEvent.click(box(/I accept the terms of use and I have read the privacy notice/));
    // Never a silently dead button (A11Y-14): it says what is missing and goes to it.
    expect(send).not.toHaveAttribute("aria-disabled");
    fireEvent.click(send);
    expect(await screen.findByRole("alert")).toHaveTextContent("Please tick both boxes to go on.");
    expect(document.activeElement).toBe(adultAndConsent);
    expect(calls("POST /api/mira/auth")).toEqual([]);
    fireEvent.click(adultAndConsent);
    expect(screen.getByRole("link", { name: "terms of use" })).toHaveAttribute(
      "href",
      "/terms-of-use"
    );
    expect(screen.getByRole("link", { name: "privacy notice" })).toHaveAttribute(
      "href",
      "/privacy-policy"
    );
    fireEvent.click(assessment);
    await signIn();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/mira/home"));
    expect(calls("POST /api/mira/auth")[0]).toMatchObject({ adult: true, consent: true });
    expect(calls("POST /api/mira/auth")[1]).toMatchObject({
      action: "verify",
      useAssessment: true,
    });
    expect(calls("POST /api/mira/auth")[1]).not.toHaveProperty("shareRated");
  });

  it("has a honeypot people never see or reach, sent with the code request", async () => {
    render(<SignUpFlow />);
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap).toHaveAttribute("aria-hidden", "true");
    expect(trap).toHaveAttribute("tabindex", "-1");
    expect(trap).toHaveAttribute("autocomplete", "off");
    expect(screen.getAllByRole("textbox")).toEqual([screen.getByLabelText("Email")]);
    fireEvent.change(trap, { target: { value: "https://spam.example" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    screen.getAllByRole("checkbox").forEach((b) => fireEvent.click(b));
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    await waitFor(() =>
      expect(calls("POST /api/mira/auth")[0]).toMatchObject({
        action: "start",
        website: "https://spam.example",
      })
    );
  });

  it("goes on to the Mira page it was given once signed in, by code or with Google", async () => {
    const next = "/mira?chat=6f2c4a1e-1111-4222-8333-944455556666";
    render(<SignUpFlow googleEnabled next={next} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    screen.getAllByRole("checkbox").forEach((b) => fireEvent.click(b));
    expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute(
      "href",
      `/api/mira/auth/google?adult=1&terms=1&consent=1&assessment=1&next=${encodeURIComponent(next)}`
    );
    await signIn();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(next));
  });
});

// Round-3 SET-11 residual: a read that failed was said two ways, "…didn't load" and "We couldn't
// load your…". One way on every screen: "<what> didn't load." Round 4 (R4-CORE-4): the pages
// also said "Unable to load your…" (the route's words), "…couldn’t be loaded" and "…didn’t load
// just now"; mira-pages-failed.test.tsx checks the screens themselves.
describe("Mira's wording", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.tsx?$/.test(name) ? [full] : [];
    });

  it("says a failed load one way on every screen", () => {
    const found = [...files("features/mira/ui"), ...files("app/mira")].flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .filter((line) => /couldn(’|'|&apos;)t (be )?load|Unable to load|load just now/.test(line))
        .map((line) => `${f}: ${line.trim()}`)
    );
    expect(found).toEqual([]);
  });
});

describe("Mira's words as she writes them (29 Nov 2026)", () => {
  it("shows her reply growing in place, then the finished one with its buttons", async () => {
    replies["POST /api/mira/chat"] = () => ({
      body: null,
      stream: [
        ["delta", { t: "You are" }],
        ["delta", { t: " not alone." }],
        ["done", { reply: "You are not alone.", messageId: 7, status: 200 }],
      ],
    });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    expect(await screen.findByText("You are not alone.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Helpful" })).toBeInTheDocument();
    expect(calls("POST /api/mira/chat")[0]).toMatchObject({ message: "hi", stream: true });
  });

  it("keeps her words so far on Stop, and gives the message back when she hadn't begun", async () => {
    replies["POST /api/mira/chat"] = () => ({
      body: null,
      stream: [["delta", { t: "You are not" }]],
      open: true,
    });
    render(<MiraChat signedIn initialChatId={null} />);
    typeAndSend("hi");
    await screen.findByText("You are not");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop" })).toBeNull());
    expect(screen.getByText("You are not")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Helpful" })).toBeNull();
    replies["POST /api/mira/chat"] = () => ({ body: null, stream: [], open: true });
    typeAndSend("again");
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByLabelText("Message Mira")).toHaveValue("again"));
    expect(screen.getByLabelText("Message Mira")).toHaveFocus();
  });

  describe("reply tools", () => {
    const CHAT = "00000000-0000-4000-8000-000000000001";
    const saved = () => {
      replies[`GET /api/mira/chats/${CHAT}`] = () => ({
        body: {
          messages: [
            { id: 1, role: "user", content: "How do I stop comparing?", rating: null, ask: null },
            {
              id: 2,
              role: "assistant",
              content: "Notice it, then name one thing you like.",
              rating: null,
              ask: null,
            },
          ],
        },
      });
      window.history.replaceState(null, "", `/mira?chat=${CHAT}`);
      render(<MiraChat signedIn initialChatId={CHAT} />);
    };

    it("edits the last message in place of the last exchange", async () => {
      saved();
      fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
      expect(screen.getByLabelText("Message Mira")).toHaveValue("How do I stop comparing?");
      expect(screen.getByText(/Editing your message/)).toBeInTheDocument();
      replies["POST /api/mira/chat"] = () => ({ body: { reply: "Here is how.", chatId: CHAT } });
      typeAndSend("How do I stop comparing myself at the gym?");
      await screen.findByText("Here is how.");
      expect(calls("POST /api/mira/chat").at(-1)).toMatchObject({
        message: "How do I stop comparing myself at the gym?",
        replaceLast: true,
      });
      expect(screen.queryByText("How do I stop comparing?")).toBeNull();
      expect(screen.queryByText(/Editing your message/)).toBeNull();
    });

    it("sends an edit with Enter as well as with Send", async () => {
      saved();
      fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
      replies["POST /api/mira/chat"] = () => ({ body: { reply: "Here is how.", chatId: CHAT } });
      const box = screen.getByLabelText("Message Mira");
      fireEvent.change(box, { target: { value: "How do I stop comparing myself at the gym?" } });
      fireEvent.keyDown(box, { key: "Enter" });
      await screen.findByText("Here is how.");
      expect(calls("POST /api/mira/chat").at(-1)).toMatchObject({ replaceLast: true });
      expect(screen.queryByText("How do I stop comparing?")).toBeNull();
    });

    it("asks for her last reply shorter, keeping the question", async () => {
      saved();
      replies["POST /api/mira/chat"] = () => ({ body: { reply: "Name one thing.", chatId: CHAT } });
      fireEvent.click(await screen.findByRole("button", { name: "Shorter" }));
      await screen.findByText("Name one thing.");
      expect(calls("POST /api/mira/chat").at(-1)).toMatchObject({
        message: "How do I stop comparing?",
        replaceLast: true,
        rewrite: "shorter",
      });
      expect(screen.queryByText("Notice it, then name one thing you like.")).toBeNull();
    });

    it("copies a reply and says so", async () => {
      const writeText = vi.fn(async () => undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      saved();
      fireEvent.click(await screen.findByRole("button", { name: "Copy" }));
      await screen.findByRole("button", { name: "Copied" });
      expect(writeText).toHaveBeenCalledWith("Notice it, then name one thing you like.");
    });

    it("offers what the person might say next, and sends one when tapped", async () => {
      replies["POST /api/mira/chat"] = () => ({
        body: null,
        stream: [
          ["delta", { t: "Try one small thing." }],
          ["done", { reply: "Try one small thing.", messageId: 9, status: 200 }],
          ["followups", { items: ["Like what?", "I tried that"] }],
        ],
      });
      render(<MiraChat signedIn initialChatId={null} />);
      typeAndSend("I feel stuck");
      const group = await screen.findByRole("group", { name: "Things you might say next" });
      replies["POST /api/mira/chat"] = () => ({ body: { reply: "For example…" } });
      fireEvent.click(within(group).getByRole("button", { name: "Like what?" }));
      await screen.findByText("For example…");
      expect(calls("POST /api/mira/chat").at(-1)).toMatchObject({ message: "Like what?" });
    });
  });
});

describe("2 Dec 2026 audit", () => {
  it("opens on the welcome when the browser's saved chat is broken", async () => {
    for (const broken of [
      '{"turns":[null]}',
      '{"turns":[{"role":"assistant"}]}',
      '{"turns":[{"role":"user","content":5}]}',
    ]) {
      localStorage.setItem("mira.chat.v1", broken);
      const view = render(<MiraChat signedIn={false} initialChatId={null} />);
      expect(await screen.findByRole("heading", { level: 1, name: /Talk to/ })).toBeInTheDocument();
      view.unmount();
    }
  });

  it("moves the keyboard's focus to the message box when the second tick ends the consent step", async () => {
    const real = Element.prototype.matches;
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (
      this: Element,
      selector: string
    ) {
      return selector === ":focus-visible" || real.call(this, selector);
    });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    const [first, second] = await screen.findAllByRole("checkbox");
    fireEvent.click(first!);
    second!.focus();
    fireEvent.click(second!);
    await waitFor(() => expect(screen.getByLabelText("Message Mira")).toHaveFocus());
  });

  it("keeps a reply still being written out of the browser's saved chat", async () => {
    replies["POST /api/mira/chat"] = () => ({
      body: null,
      stream: [["delta", { t: "Half a" }]],
      open: true,
    });
    render(<MiraChat signedIn={false} initialChatId={null} />);
    const [first, second] = await screen.findAllByRole("checkbox");
    fireEvent.click(first!);
    fireEvent.click(second!);
    typeAndSend("hi");
    await screen.findByText("Half a");
    expect(localStorage.getItem("mira.chat.v1") ?? "").not.toContain("Half a");
  });
});
