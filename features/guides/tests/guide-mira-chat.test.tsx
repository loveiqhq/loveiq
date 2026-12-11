// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/ui/track", () => ({ trackGuide: vi.fn() }));

import { MIRA_PREVIEW } from "@features/guides/content/body-confidence";
import { CHAT_START, CHAT_START_CHIPS } from "@features/guides/content/body-confidence-lists";
import { GUIDE_CONTENT } from "@features/guides/server/content";
import { MiraPreview } from "@features/guides/ui/MiraPreview";
import { trackGuide } from "@features/guides/ui/track";
import miraConfig from "@features/mira/content/mira-config.json";
import { ANON_FREE_CHATS, CONSENT_VERSION, MAX_MESSAGE_CHARS } from "@features/mira/server/config";
import { contrast, gradientColours } from "@shared/testing/contrast";

/**
 * "Talk to Mira" (#chat), Mark's board "MVP v2" with the real Mira in it (Mark, 3 Dec: "Mira
 * should be built into the Guide, as shown on the design"): the card sends to Mira's own chat
 * route, under her rules, the 18+ and consent step before the first message, the sign-up card
 * after the free conversations, the support lines and the under-18 stop.
 */

/** Mira's answer to a crisis and her button to the support lines, for a visitor in Germany. */
const CRISIS = { ...GUIDE_CONTENT.crisis, country: "DE" };

/** What the chat route answers: whole (JSON), or written as she goes (server-sent events). */
type Reply = { status?: number; body?: Record<string, unknown>; stream?: Array<[string, unknown]> };
let answer: (body: Record<string, unknown>) => Reply;
const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const r = url === "/api/mira/chat" ? answer(body) : { body: { success: true } };
  if (r.stream) return streamed(r.stream);
  const status = r.status ?? 200;
  return {
    ok: status < 400,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => r.body ?? {},
  } as unknown as Response;
});
function streamed(events: Array<[string, unknown]>): Response {
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "text/event-stream" }),
    body: new ReadableStream<Uint8Array>({
      start(c) {
        for (const [event, data] of events)
          c.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        c.close();
      },
    }),
  } as unknown as Response;
}
/** A reply written in two pieces, then done (and her suggestions, when given). */
const writes = (reply: string, extra: Record<string, unknown> = {}, followUps?: string[]) => ({
  stream: [
    ["delta", { t: reply.slice(0, 6) }],
    ["delta", { t: reply.slice(6) }],
    ["done", { reply, sources: [], crisis: false, chatId: null, ...extra }],
    ...(followUps ? [["followups", { items: followUps }] as [string, unknown]] : []),
  ] as Array<[string, unknown]>,
});
const sent = () =>
  fetchMock.mock.calls
    .filter(([url]) => url === "/api/mira/chat")
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
const events = () =>
  fetchMock.mock.calls
    .filter(([url]) => url === "/api/mira/event")
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
const tracked = () => vi.mocked(trackGuide).mock.calls;

const chat = (props: { signedIn?: boolean; stopped?: boolean } = {}) =>
  render(
    <MiraPreview
      copy={MIRA_PREVIEW}
      start={CHAT_START}
      startChips={CHAT_START_CHIPS}
      crisis={CRISIS}
      signedIn={props.signedIn ?? false}
      stopped={props.stopped ?? false}
    />
  );
/** The conversation, drawn once it starts (Mark's board, 4 Dec): null until then. */
const log = () => document.querySelector<HTMLElement>("#chat .m-chatlog");
const messages = () => {
  const shown = log();
  return shown ? Array.from(shown.querySelectorAll("[data-who]"), (m) => m.textContent) : [];
};
const chips = () =>
  Array.from(document.querySelectorAll("#chat .m-chips button"), (b) => b.textContent);
const box = () => screen.getByRole("textbox", { name: MIRA_PREVIEW.inputLabel });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const sendButton = () => screen.getByRole("button", { name: MIRA_PREVIEW.send });
const send = () => fireEvent.click(sendButton());
const step = () => document.getElementById("mira-consent");
const tick = (name: RegExp) => fireEvent.click(within(step()!).getByRole("checkbox", { name }));
const agree = () => {
  tick(/18 or older/);
  tick(/I accept the/);
};
/** This browser already agreed, in today's wording (on /mira or here). */
const agreedBefore = () =>
  localStorage.setItem("mira.consent.v1", JSON.stringify({ version: CONSENT_VERSION }));
const live = () => document.querySelector("#chat p[aria-live='polite']") as HTMLElement;
/** The chat Mira kept from this browser (the route's `anonChat`). */
const ANON = "a11ce000-0000-4000-8000-000000000002";
/** This browser's chat as /mira keeps it (features/mira/ui/api.ts `local`). */
const keptHere = () =>
  JSON.parse(localStorage.getItem("mira.chat.v1") ?? "null") as {
    turns: Array<Record<string, unknown>>;
    freeLeft: number | null;
    gate?: boolean;
    anonChat?: string;
  } | null;
const signUpCard = () =>
  screen.queryByText(`You've used your ${ANON_FREE_CHATS} free conversations`);
/**
 * Pressed from the keyboard: the browser's :focus-visible on the focused control (jsdom has no
 * keyboard modality of its own). Undo with mockRestore.
 */
const fromKeys = () => {
  const real = Element.prototype.matches;
  return vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    selector: string
  ) {
    return selector === ":focus-visible"
      ? this === document.activeElement
      : real.call(this, selector);
  });
};

beforeEach(() => {
  answer = () => writes("Spectatoring is common, and it can be retrained.");
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.mocked(trackGuide).mockClear();
  fetchMock.mockClear();
  vi.unstubAllGlobals();
});

describe("Mira's card in the guide", () => {
  it("draws the send button white on colours that read at 4.5:1, as the landing page's (5 Dec)", () => {
    chat();
    expect(sendButton().className).toContain("text-white");
    const colours = gradientColours(sendButton().className);
    expect(colours).toHaveLength(3);
    for (const colour of colours)
      expect(contrast("#ffffff", colour), colour).toBeGreaterThanOrEqual(4.5);
  });

  it("opens as Mark's board draws it (4 Dec, /mira's welcome): her photo, what she's trained on, the box, six suggestions", () => {
    chat();
    const section = document.querySelector("section#chat") as HTMLElement;
    const heading = within(section).getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent(MIRA_PREVIEW.title);
    expect(heading.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("/images/mira/mira.webp")
    );
    expect(section).toHaveTextContent(
      "Trained on 100+ scientific papers & 100M+ words of research on body confidence"
    );
    // No conversation until one starts: the welcome above stands for her first words.
    expect(log()).toBeNull();
    expect(chips()).toEqual(CHAT_START_CHIPS);
    expect(CHAT_START_CHIPS).toHaveLength(6);
    expect(box()).toHaveAttribute("placeholder", "Ask Mira anything…");
    expect(box()).toHaveValue("");
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
    const talk = screen.getByRole("link", { name: "Talk to Mira" });
    expect(talk).toHaveAttribute("href", "/mira");
    expect(talk).toHaveAttribute("title", "Talk to Mira out loud");
    expect(section).toHaveTextContent(
      "Mira is an AI and can be wrong. She is not a therapist · Need support right now?"
    );
    expect(step()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tracked()).toEqual([]);
  });

  it("shows the conversation once it starts, above the box: her greeting, then her words beside her photo", async () => {
    agreedBefore();
    chat();
    type("hello");
    send();
    await waitFor(() =>
      expect(messages()).toEqual([
        CHAT_START,
        "hello",
        "Spectatoring is common, and it can be retrained.",
      ])
    );
    const region = screen.getByRole("region", { name: "Conversation" });
    expect(region.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const hers = region.querySelectorAll('[data-who="mira"]');
    expect(hers[1]!.parentElement!.querySelector("img")).toHaveAttribute("alt", "Mira");
  });

  it("offers the support lines under the box from the start, the visitor's country first", () => {
    chat();
    fireEvent.click(screen.getByRole("button", { name: CRISIS.support }));
    const lines = screen.getByRole("dialog", { name: "Support right now" });
    expect(within(lines).getAllByRole("region")[0]).toHaveAccessibleName("Germany");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("takes Talk to Mira's own page, where she talks out loud: an account to the chat it has going", async () => {
    answer = () => writes("Spectatoring is common, and it can be retrained.", { chatId: "c-1" });
    chat({ signedIn: true });
    const talk = () => screen.getByRole("link", { name: "Talk to Mira" });
    expect(talk()).toHaveAttribute("href", "/mira");
    type("hello");
    send();
    await waitFor(() => expect(talk()).toHaveAttribute("href", "/mira?chat=c-1"));
  });

  it("asks for the 18+ and consent step before the first message, then sends it once both are ticked", async () => {
    chat();
    type("I keep judging myself during sex");
    send();
    // Nothing leaves the page before the step: the words wait in the box.
    expect(sent()).toEqual([]);
    expect(box()).toHaveValue("I keep judging myself during sex");
    expect(within(step()!).getByRole("heading", { level: 3 })).toHaveTextContent(
      "Before you talk to Mira"
    );
    expect(step()).toHaveTextContent("Tick both boxes and your message goes to Mira.");
    tick(/18 or older/);
    expect(sent()).toEqual([]);
    tick(/I accept the/);

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({
      message: "I keep judging myself during sex",
      consent: true,
      consentVersion: CONSENT_VERSION,
      history: [],
      stream: true,
    });
    expect(JSON.parse(localStorage.getItem("mira.consent.v1")!)).toEqual({
      version: CONSENT_VERSION,
    });
    expect(events()).toContainEqual({ type: "consent", version: CONSENT_VERSION });
    expect(step()).toBeNull();
    await waitFor(() =>
      expect(messages()).toEqual([
        CHAT_START,
        "I keep judging myself during sex",
        "Spectatoring is common, and it can be retrained.",
      ])
    );
    expect(box()).toHaveValue("");
  });

  it("gives the step the room while it waits: the suggestions step aside", () => {
    chat();
    fireEvent.click(screen.getByRole("button", { name: CHAT_START_CHIPS[0] }));
    expect(step()).not.toBeNull();
    expect(chips()).toEqual([]);
    expect(box()).toHaveValue("");
  });

  it("lets a suggestion wait for the step too, then sends its words as the person's", async () => {
    chat();
    fireEvent.click(screen.getByRole("button", { name: CHAT_START_CHIPS[1] }));
    expect(sent()).toEqual([]);
    expect(step()).not.toBeNull();
    agree();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.message).toBe(CHAT_START_CHIPS[1]);
    // Counted by its place among the six, never by its words.
    expect(tracked()).toEqual([["mira_chip", "2"]]);
  });

  it("goes straight to Mira for a browser that agreed before, and for an account", async () => {
    agreedBefore();
    chat();
    type("hello");
    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(step()).toBeNull();
    expect(sent()[0]).toMatchObject({ consentVersion: CONSENT_VERSION });
    cleanup();
    localStorage.clear();
    fetchMock.mockClear();

    chat({ signedIn: true });
    type("hello again");
    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(step()).toBeNull();
    expect(sent()[0]).toMatchObject({ message: "hello again", signedIn: true });
    expect(sent()[0]).not.toHaveProperty("consentVersion");
  });

  it("writes her reply as it comes, says it once it is done, and offers her suggestions next", async () => {
    answer = () =>
      writes("Try one sensation at a time.", { chatId: "c0ffee00-0000-4000-8000-000000000001" }, [
        "Give me a 30-second trick",
        "What if my mind wanders?",
      ]);
    chat({ signedIn: true });
    type("How do I stay present?");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(messages().slice(1, 2)).toEqual(["How do I stay present?"]);
    expect(sendButton()).toBeDisabled();
    await waitFor(() => expect(live()).toHaveTextContent("Mira: Try one sensation at a time."));
    expect(messages()).toEqual([
      CHAT_START,
      "How do I stay present?",
      "Try one sensation at a time.",
    ]);
    await waitFor(() =>
      expect(chips()).toEqual(["Give me a 30-second trick", "What if my mind wanders?"])
    );
    expect(sendButton()).toBeEnabled();

    // A suggestion goes as her next message, with the chat so far (never her greeting).
    answer = () => writes("Here is one.");
    fireEvent.click(screen.getByRole("button", { name: "What if my mind wanders?" }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({
      message: "What if my mind wanders?",
      chatId: "c0ffee00-0000-4000-8000-000000000001",
      history: [
        { role: "user", content: "How do I stay present?" },
        { role: "assistant", content: "Try one sensation at a time." },
      ],
    });
    expect(tracked()).toEqual([["mira_message"], ["mira_chip", "followup"]]);
  });

  it("keeps the chat Mira kept for this browser going, as /mira does", async () => {
    agreedBefore();
    answer = () =>
      writes("First answer here.", { anonChat: "a11ce000-0000-4000-8000-000000000002" });
    chat();
    type("first");
    send();
    await waitFor(() => expect(messages().at(-1)).toBe("First answer here."));
    answer = () => writes("Second answer here.");
    type("second");
    send();
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({
      message: "second",
      anonChat: "a11ce000-0000-4000-8000-000000000002",
      consentVersion: CONSENT_VERSION,
      history: [
        { role: "user", content: "first" },
        { role: "assistant", content: "First answer here." },
      ],
    });
  });

  it("keeps this browser's chat where /mira keeps it: her chat page shows and deletes it, sign-up carries it", async () => {
    agreedBefore();
    answer = () =>
      writes("First answer here.", {
        anonChat: ANON,
        freeLeft: 5,
        ask: "rel",
        sources: [{ id: "seal", label: "Seal & Meston 2018" }],
      });
    chat();
    type("first");
    send();
    await waitFor(() => expect(messages().at(-1)).toBe("First answer here."));
    expect(keptHere()).toEqual({
      turns: [
        { role: "user", content: "first" },
        {
          role: "assistant",
          content: "First answer here.",
          sources: [{ id: "seal", label: "Seal & Meston 2018" }],
          ask: "rel",
        },
      ],
      freeLeft: 5,
      anonChat: ANON,
    });
  });

  /** A chat this browser already has with Mira, from /mira or an earlier visit here. */
  const EARLIER = {
    turns: [
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "Earlier answer.", rated: 1 },
    ],
    freeLeft: 4,
    anonChat: ANON,
  };

  it("opens on the open box with nothing above it, even where this browser has a chat (Mark, 5 Dec)", () => {
    agreedBefore();
    localStorage.setItem("mira.chat.v1", JSON.stringify(EARLIER));
    chat();
    expect(log()).toBeNull();
    expect(screen.queryByText("earlier question")).toBeNull();
    expect(screen.queryByText("Earlier answer.")).toBeNull();
    expect(box()).toHaveValue("");
    expect(chips()).toEqual(CHAT_START_CHIPS);
    // /mira keeps that chat as it was: nothing is written until a message goes from here.
    expect(keptHere()).toEqual(EARLIER);
  });

  it("starts a new chat with the first message from here, in this browser's chat's place, as /mira's New chat", async () => {
    agreedBefore();
    localStorage.setItem("mira.chat.v1", JSON.stringify(EARLIER));
    chat();
    const NEW = "a11ce000-0000-4000-8000-000000000003";
    answer = () => writes("Next answer.", { anonChat: NEW, freeLeft: 3 });
    type("next");
    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ message: "next", history: [] });
    expect(sent()[0]).not.toHaveProperty("anonChat");
    await waitFor(() => expect(messages().at(-1)).toBe("Next answer."));
    expect(messages()).toEqual([CHAT_START, "next", "Next answer."]);
    expect(keptHere()).toEqual({
      turns: [
        { role: "user", content: "next" },
        { role: "assistant", content: "Next answer." },
      ],
      freeLeft: 3,
      anonChat: NEW,
    });
  });

  it("shows the sign-up card at once for this browser's chat that /mira held for sign-up", () => {
    agreedBefore();
    localStorage.setItem("mira.chat.v1", JSON.stringify({ turns: [], freeLeft: 0, gate: true }));
    chat();
    expect(signUpCard()).toBeVisible();
    expect(chips()).toEqual([]);
  });

  it("shows the sign-up card at once where no free conversation is left, as /mira's New chat does", () => {
    agreedBefore();
    localStorage.setItem("mira.chat.v1", JSON.stringify({ ...EARLIER, freeLeft: 0 }));
    chat();
    expect(signUpCard()).toBeVisible();
    expect(log()).toBeNull();
    expect(chips()).toEqual([]);
  });

  it("keeps nothing in the browser for an account: its chats are in the account", async () => {
    chat({ signedIn: true });
    type("hello");
    send();
    await waitFor(() =>
      expect(messages().at(-1)).toBe("Spectatoring is common, and it can be retrained.")
    );
    expect(keptHere()).toBeNull();
  });

  it("holds a message to Mira's 2,000 characters, as /mira's box does", () => {
    chat();
    expect(box()).toHaveAttribute("maxlength", String(MAX_MESSAGE_CHARS));
  });

  it("after the second tick, focus stays in the card: the box from the keyboard, else the conversation", async () => {
    chat();
    type("hello");
    send();
    tick(/18 or older/);
    const keys = fromKeys();
    try {
      const terms = within(step()!).getByRole("checkbox", { name: /I accept the/ });
      terms.focus();
      fireEvent.click(terms);
      await waitFor(() => expect(sent()).toHaveLength(1));
      expect(document.activeElement).toBe(box());
    } finally {
      keys.mockRestore();
    }
    cleanup();
    localStorage.clear();
    fetchMock.mockClear();

    chat();
    type("hello");
    send();
    agree();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(document.activeElement).toBe(log());
    expect(log()).toHaveAttribute("tabindex", "-1");
    expect(log()).toHaveAccessibleName("Conversation");
  });

  it("when that first message doesn't go, the conversation closes and send keeps the focus", async () => {
    // Mira busy, the message held back for an account, an under-18 stop: only her greeting is
    // left, so the conversation the focus went to closes. Send takes the focus, never the box
    // (a phone's keyboard would open).
    for (const reply of [
      { status: 503, body: { error: "Mira is busy for a moment. Please try again." } },
      { body: { gate: true, freeLeft: 0 } },
      { status: 403, body: { minor: true } },
    ]) {
      answer = () => reply;
      chat();
      type("hello");
      send();
      agree();
      await waitFor(() => expect(sent()).toHaveLength(1));
      await waitFor(() => expect(log()).toBeNull());
      expect(document.activeElement).toBe(sendButton());
      cleanup();
      localStorage.clear();
      fetchMock.mockClear();
    }
  });

  it("from the keyboard, a suggestion or an answer hands focus to the box as it goes", async () => {
    agreedBefore();
    answer = () => writes("Which fits you best?", { ask: "rel" });
    chat();
    const keys = fromKeys();
    try {
      const chip = screen.getByRole("button", { name: CHAT_START_CHIPS[0] });
      chip.focus();
      fireEvent.click(chip);
      expect(document.activeElement).toBe(box());
      const partnered = await screen.findByRole("button", { name: "Partnered" });
      answer = () => writes("Thanks.");
      partnered.focus();
      fireEvent.click(partnered);
      expect(document.activeElement).toBe(box());
      await waitFor(() => expect(sent()).toHaveLength(2));
    } finally {
      keys.mockRestore();
    }
  });

  it("opens the practice from her link every time, also one the address already names", async () => {
    agreedBefore();
    answer = () => writes("Try loveiq.org/mira/guide#practice-2 again.");
    chat();
    type("again?");
    send();
    const link = await screen.findByRole("link", { name: "loveiq.org/mira/guide#practice-2" });
    window.location.hash = "#practice-2";
    await new Promise((r) => setTimeout(r, 0));
    const changed = vi.fn();
    window.addEventListener("hashchange", changed);
    try {
      fireEvent.click(link);
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("hashchange", changed);
      window.location.hash = "";
    }
  });

  it("turns her pointers to a practice into links to it on this page, and shows her sources", async () => {
    agreedBefore();
    answer = () =>
      writes("The body scan helps: loveiq.org/mira/guide#practice-2 has it.", {
        sources: [{ id: "seal", label: "Seal & Meston 2018", link: "https://doi.org/10.1/x" }],
      });
    chat();
    type("what helps?");
    send();
    const link = await screen.findByRole("link", { name: "loveiq.org/mira/guide#practice-2" });
    expect(link).toHaveAttribute("href", "#practice-2");
    expect(screen.getByRole("link", { name: "Seal & Meston 2018" })).toHaveAttribute(
      "href",
      "https://doi.org/10.1/x"
    );
  });

  it("shows her invitation with its two answers, then her questions' answers, naming the question", async () => {
    agreedBefore();
    answer = () => writes("Glad you asked.", { invitation: miraConfig.intakeInvitation });
    chat();
    type("where do I start?");
    send();
    await waitFor(() => expect(messages().at(-1)).toBe(miraConfig.intakeInvitation));
    expect(chips()).toEqual(miraConfig.intakeReplyButtons);

    answer = () => writes("Which fits you best?", { ask: "rel" });
    fireEvent.click(screen.getByRole("button", { name: miraConfig.intakeReplyButtons[0] }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Partnered" })).toBeVisible());
    answer = () => writes("Thanks.");
    fireEvent.click(screen.getByRole("button", { name: "Partnered" }));
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2]).toMatchObject({ message: "Partnered", answering: "rel" });
    expect(sent()[1]).not.toHaveProperty("answering");
    expect(tracked()).toEqual([["mira_message"], ["mira_chip", "intake"], ["mira_chip", "intake"]]);
  });

  it("after the free conversations: the sign-up card, and the words back in the box", async () => {
    agreedBefore();
    answer = () => ({ body: { gate: true, freeLeft: 0 } });
    chat();
    type("one more question");
    send();
    await screen.findByText(`You've used your ${ANON_FREE_CHATS} free conversations`);
    expect(messages()).toEqual([]);
    expect(box()).toHaveValue("one more question");
    expect(
      screen.getByText("That message wasn't sent: create a free account to send it.")
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign up free" })).toHaveAttribute(
      "href",
      "/mira/start"
    );
    expect(screen.getByRole("link", { name: /Sign in/ })).toHaveAttribute("href", "/mira/start");
    expect(chips()).toEqual([]);
  });

  it("says what went wrong and gives the words back, never a reply that didn't come", async () => {
    agreedBefore();
    answer = () => ({
      status: 503,
      body: { error: "Mira is busy for a moment. Please try again." },
    });
    chat();
    type("are you there?");
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Mira is busy for a moment. Please try again."
    );
    expect(messages()).toEqual([]);
    expect(box()).toHaveValue("are you there?");
    expect(chips()).toEqual(CHAT_START_CHIPS);
  });

  it("asks an account whose sign-in ran out to sign in again", async () => {
    answer = () => ({ status: 401, body: { error: "Please sign in again.", signIn: true } });
    chat({ signedIn: true });
    type("still here?");
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You were signed out. Please sign in again."
    );
    expect(
      within(screen.getByRole("alert")).getByRole("link", { name: "Sign in" })
    ).toHaveAttribute("href", "/mira/start");
  });

  it("sends nothing for an empty or blank message", () => {
    agreedBefore();
    chat();
    send();
    fireEvent.keyDown(box(), { key: "Enter" });
    type("   ");
    send();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(messages()).toEqual([]);
    expect(sent()).toEqual([]);
    expect(tracked()).toEqual([]);
  });

  it("counts a typed message bare and a suggestion by its place: never words", async () => {
    agreedBefore();
    chat();
    type("zebra-quantum-42");
    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    await waitFor(() => expect(chips()).toEqual([]));
    expect(tracked()).toEqual([["mira_message"]]);
    expect(JSON.stringify(tracked())).not.toContain("zebra");
    expect(JSON.stringify(events())).not.toContain("zebra");
  });
});

/**
 * Mira's safety rules hold in the card as on /mira (features/mira/server/safety.ts, minor.ts):
 * the route answers a crisis message first, whatever else, with her fixed words and the support
 * lines, and stops a person under 18 for good.
 */
describe("Mira's safety rules in the card", () => {
  it("opens the support lines the route sends with her crisis answer, and keeps them a tap away", async () => {
    agreedBefore();
    answer = () => ({
      body: {
        reply: miraConfig.crisisMessage,
        sources: [],
        crisis: true,
        crisisLines: { code: "AT" },
        chatId: null,
      },
    });
    chat();
    type("I want to end my life");
    send();
    const lines = await screen.findByRole("dialog", { name: "Support right now" });
    expect(within(lines).getAllByRole("region")[0]).toHaveAccessibleName("Austria");
    expect(messages().slice(-2)).toEqual(["I want to end my life", miraConfig.crisisMessage]);
    fireEvent.click(within(lines).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // A tap away: "Need support right now?" under the box, as on /mira (no second one above it).
    expect(chips()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: CRISIS.support }));
    screen.getByRole("dialog", { name: "Support right now" });
  });

  it("before the step, answers a crisis message with her words and the lines, sending nothing", () => {
    chat();
    type("I want to kill myself, how do I tell my partner?");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(messages().slice(-2)).toEqual([
      "I want to kill myself, how do I tell my partner?",
      miraConfig.crisisMessage,
    ]);
    const lines = screen.getByRole("dialog", { name: "Support right now" });
    expect(within(lines).getAllByRole("region")[0]).toHaveAccessibleName("Germany");
    expect(step()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tracked()).toEqual([["mira_message"]]);
    expect(box()).toHaveValue("");
  });

  it("under 18: her reply stays, the browser forgets its tick, and nothing more is offered", async () => {
    agreedBefore();
    answer = () => ({ body: { reply: miraConfig.minorMessage, sources: [], minor: true } });
    chat();
    type("I'm 16");
    send();
    await waitFor(() => expect(messages().at(-1)).toBe(miraConfig.minorMessage));
    expect(localStorage.getItem("mira.consent.v1")).toBeNull();
    expect(chips()).toEqual([]);

    // Every message after it still goes to the route (its fixed answer), with no step to tick.
    type("ok");
    send();
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(step()).toBeNull();
    expect(sent()[1]).not.toHaveProperty("consentVersion");
  });

  it("never puts the sign-up card under her crisis answer; a message held back for the account brings it back", async () => {
    agreedBefore();
    answer = () => ({ body: { gate: true, freeLeft: 0 } });
    chat();
    type("one more question");
    send();
    await waitFor(() => expect(signUpCard()).toBeVisible());
    answer = () => ({
      body: {
        reply: miraConfig.crisisMessage,
        sources: [],
        crisis: true,
        crisisLines: { code: "DE" },
        chatId: null,
      },
    });
    type("I want to end my life");
    send();
    const lines = await screen.findByRole("dialog", { name: "Support right now" });
    expect(signUpCard()).toBeNull();
    fireEvent.click(within(lines).getByRole("button", { name: "Close" }));
    expect(signUpCard()).toBeNull();
    answer = () => ({ body: { gate: true, freeLeft: 0 } });
    type("and another");
    send();
    await waitFor(() => expect(signUpCard()).toBeVisible());
  });

  it("marks a reply that brought the support lines in this browser's chat, as /mira does", async () => {
    agreedBefore();
    answer = () => ({
      body: {
        reply: miraConfig.crisisMessage,
        sources: [],
        crisis: true,
        crisisLines: { code: "DE" },
        chatId: null,
        anonChat: ANON,
      },
    });
    chat();
    type("I want to end my life");
    send();
    await screen.findByRole("dialog", { name: "Support right now" });
    expect(keptHere()!.turns.at(-1)).toEqual({
      role: "assistant",
      content: miraConfig.crisisMessage,
      crisis: true,
    });
  });

  it("an under-18 stop mid-chat ends the chat this browser kept, and nothing names it again", async () => {
    agreedBefore();
    answer = () => writes("First answer here.", { anonChat: ANON });
    chat();
    type("first");
    send();
    await waitFor(() => expect(messages().at(-1)).toBe("First answer here."));
    expect(keptHere()).not.toBeNull();
    answer = () => ({ body: { reply: miraConfig.minorMessage, sources: [], minor: true } });
    type("I'm 16");
    send();
    await waitFor(() => expect(messages().at(-1)).toBe(miraConfig.minorMessage));
    expect(keptHere()).toBeNull();
    expect(localStorage.getItem("mira.consent.v1")).toBeNull();
    type("ok");
    send();
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2]).not.toHaveProperty("anonChat");
    expect(keptHere()).toBeNull();
  });

  it("keeps a crisis answered before the step out of what Mira reads and of this browser's chat", async () => {
    chat();
    type("I want to end my life");
    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Support right now" })).getByRole("button", {
        name: "Close",
      })
    );
    answer = () => writes("Let's start with one small step.", { anonChat: ANON });
    type("how do I stop judging myself?");
    send();
    agree();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ message: "how do I stop judging myself?", history: [] });
    await waitFor(() => expect(messages().at(-1)).toBe("Let's start with one small step."));
    expect(keptHere()!.turns).toEqual([
      { role: "user", content: "how do I stop judging myself?" },
      { role: "assistant", content: "Let's start with one small step." },
    ]);
  });

  it("a browser or account already stopped as under 18: the one refusal, no suggestions, no step", async () => {
    answer = () => ({ body: { reply: miraConfig.minorMessage, sources: [], minor: true } });
    // A chat left in the browser from before the stop is never shown again.
    localStorage.setItem(
      "mira.chat.v1",
      JSON.stringify({
        turns: [{ role: "user", content: "old words" }],
        freeLeft: 3,
        anonChat: ANON,
      })
    );
    chat({ stopped: true });
    expect(screen.getByText("Mira is only for adults.")).toBeVisible();
    expect(messages()).toEqual([]);
    expect(chips()).toEqual([]);
    type("hi");
    send();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(step()).toBeNull();
  });
});
