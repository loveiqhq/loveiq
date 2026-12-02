// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/ui/track", () => ({ trackGuide: vi.fn() }));

import { MIRA_PREVIEW } from "@features/guides/content/body-confidence";
import { CHAT, CHAT_START, CHAT_START_CHIPS } from "@features/guides/content/body-confidence-lists";
import { routeMessage } from "@features/guides/ui/MiraChat";
import { MiraPreview } from "@features/guides/ui/MiraPreview";
import { trackGuide } from "@features/guides/ui/track";

/**
 * "Talk to Mira" (#chat): the scripted preview of Mira (Mark's board "MVP v2"). It answers from a
 * fixed set of replies; its events name the reply shown, and nothing typed leaves the page.
 */

const tracked = () => vi.mocked(trackGuide).mock.calls;
const chat = () =>
  render(
    <MiraPreview copy={MIRA_PREVIEW} start={CHAT_START} startChips={CHAT_START_CHIPS} chat={CHAT} />
  );
const log = () => document.querySelector("#chat [aria-live]") as HTMLElement;
const messages = () => Array.from(log().children, (m) => m.textContent);
const chips = () =>
  screen
    .getAllByRole("button")
    .filter((b) => b.textContent !== MIRA_PREVIEW.send)
    .map((b) => b.textContent);
const says = (keys: string[]) => keys.map((k) => CHAT[k]!.u);
const box = () => screen.getByRole("textbox", { name: MIRA_PREVIEW.inputLabel });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const send = () => fireEvent.click(screen.getByRole("button", { name: MIRA_PREVIEW.send }));

afterEach(() => {
  cleanup();
  vi.mocked(trackGuide).mockClear();
  vi.unstubAllGlobals();
});

describe("the Mira preview", () => {
  it("opens with Mira's first words and six suggestions", () => {
    chat();
    const section = document.querySelector("section#chat") as HTMLElement;
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent(
      MIRA_PREVIEW.title
    );
    expect(log()).toHaveAttribute("aria-live", "polite");
    expect(messages()).toEqual([CHAT_START]);
    expect(chips()).toEqual(says(CHAT_START_CHIPS));
    expect(box()).toHaveAttribute("placeholder", MIRA_PREVIEW.placeholder);
    expect(box()).toHaveValue("");
    expect(tracked()).toEqual([]);
  });

  it("answers a suggestion from the script, offers the next ones, and counts it by its id", () => {
    chat();
    fireEvent.click(screen.getByRole("button", { name: CHAT.watch!.u }));
    expect(messages()).toEqual([CHAT_START, CHAT.watch!.u, CHAT.watch!.b]);
    expect(chips()).toEqual(says(CHAT.watch!.next));
    fireEvent.click(screen.getByRole("button", { name: CHAT.trick!.u }));
    expect(messages().slice(-2)).toEqual([CHAT.trick!.u, CHAT.trick!.b]);
    expect(chips()).toEqual(says(CHAT.trick!.next));
    expect(tracked()).toEqual([
      ["mira_chip", "watch"],
      ["mira_chip", "trick"],
    ]);
  });

  it("answers a typed message by its words, sent with Send or Enter, and clears the box", () => {
    chat();
    type("Can we keep the lights off?");
    send();
    expect(messages().slice(-2)).toEqual(["Can we keep the lights off?", CHAT.lights!.b]);
    expect(chips()).toEqual(says(CHAT.lights!.next));
    expect(box()).toHaveValue("");

    type("What does the research say?");
    fireEvent.keyDown(box(), { key: "a" });
    expect(messages()).toHaveLength(3);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(messages().slice(-2)).toEqual(["What does the research say?", CHAT.science!.b]);
    expect(box()).toHaveValue("");
    expect(tracked()).toEqual([
      ["mira_message", "lights"],
      ["mira_message", "science"],
    ]);
  });

  it("hands focus to the first of the next suggestions once the one pressed is answered", () => {
    chat();
    const pressed = screen.getByRole("button", { name: CHAT.watch!.u });
    pressed.focus();
    fireEvent.click(pressed);
    expect(screen.getByRole("button", { name: CHAT[CHAT.watch!.next[0]!]!.u })).toHaveFocus();
  });

  it("sends nothing for an empty or blank message", () => {
    chat();
    send();
    fireEvent.keyDown(box(), { key: "Enter" });
    type("   ");
    send();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(messages()).toEqual([CHAT_START]);
    expect(tracked()).toEqual([]);
  });

  it("keeps the last eight messages", () => {
    chat();
    for (const key of ["watch", "trick", "line", "dare"]) {
      fireEvent.click(screen.getByRole("button", { name: CHAT[key]!.u }));
    }
    expect(messages()).toEqual(
      ["watch", "trick", "line", "dare"].flatMap((key) => [CHAT[key]!.u, CHAT[key]!.b])
    );
  });

  it("never lets what was typed leave the page", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    chat();
    type("zebra-quantum-42");
    send();
    type("it hurts, zebra-quantum-42");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(messages()).toEqual([
      CHAT_START,
      "zebra-quantum-42",
      CHAT.fallback!.b,
      "it hurts, zebra-quantum-42",
      CHAT.safety!.b,
    ]);
    expect(tracked()).toEqual([
      ["mira_message", "fallback"],
      ["mira_message", "safety"],
    ]);
    expect(JSON.stringify(tracked())).not.toContain("zebra");
    expect(JSON.stringify(fetchSpy.mock.calls)).not.toContain("zebra");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("routeMessage", () => {
  it.each([
    ["It hurts when they look like they're judging", "safety"],
    ["I'm scared they watch me", "safety"],
    ["I feel unsafe", "safety"],
    ["I keep WATCHING myself", "watch"],
    ["like there's a camera on me", "watch"],
    ["only with the lights off", "lights"],
    ["I stay covered", "lights"],
    ["they say I'm beautiful", "compl"],
    ["is there any evidence?", "science"],
    ["give me a challenge", "dare"],
    ["how do I tell my partner?", "line"],
    ["help me calm down", "quick"],
    ["set the mood", "cond"],
    ["zebra-quantum-42", "fallback"],
  ])("sends %j to %s, a reply the script has", (text, key) => {
    expect(routeMessage(text)).toBe(key);
    expect(Object.keys(CHAT)).toContain(key);
  });
});
