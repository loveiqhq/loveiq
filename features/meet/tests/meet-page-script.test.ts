// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { outsideLabel, PAGE_SCRIPT } from "@features/meet/server/page-script";

// Meet's message list as it stood on 22 Dec 2026: a group opens with its sender's name and the time,
// the bot's own with the time alone. jsdom has no innerText, so every text node counts as a line.
const group = (head: string[], messages: string[]) =>
  `<div>${head.map((h) => `<div>${h}</div>`).join("")}<div>${messages
    .map((t) => `<div data-message-id="${t}"><div>${t}</div></div>`)
    .join("")}</div></div>`;

it("knows who typed each chat message, and which are the bot's own (22 Dec)", async () => {
  Object.defineProperty(HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: HTMLElement) {
      const lines: string[] = [];
      const walk = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) lines.push(walk.currentNode.textContent ?? "");
      return lines.join("\n");
    },
  });
  const seen: string[][] = [];
  vi.stubGlobal("__jmEvent", (raw: string) => {
    const m = JSON.parse(raw) as { type: string; sender: string; text: string };
    if (m.type === "chat") seen.push([m.sender, m.text]);
  });
  new Function(PAGE_SCRIPT)();
  document.body.innerHTML = `<div role="region" aria-label="Chat"><div>Continuous chat is turned off</div><div aria-live="polite">${
    group(["5:51 AM"], ["Hi, I'm Jarvis."]) +
    group(["Hana Test", "5:51 AM"], ["Jarvis, German", "10:30", "And a second line"])
  }</div></div>`;
  await vi.waitFor(() =>
    expect(seen).toEqual([
      ["You", "Hi, I'm Jarvis."],
      ["Hana Test", "Jarvis, German"],
      ["Hana Test", "10:30"],
      ["Hana Test", "And a second line"],
    ])
  );
});

it("tells when someone clicks Leave in its window (22 Dec)", () => {
  const seen: string[] = [];
  vi.stubGlobal("__jmEvent", (raw: string) =>
    seen.push((JSON.parse(raw) as { type: string }).type)
  );
  new Function(PAGE_SCRIPT)();
  document.body.innerHTML = `<button aria-label="Turn off microphone"></button><button aria-label="Leave call"><i>call_end</i></button>`;
  document.querySelector("button")!.click();
  expect(seen).not.toContain("left");
  document.querySelector("i")!.click();
  expect(seen).toContain("left");
});

// what Meet shows, one label a line, and the one that says someone from outside is in the call
it.each([
  ["LoveIQ Sync\n1 guest waiting\nGemini is taking notes", ""],
  ["Admit 1 guest", ""],
  ["2 guests waiting", ""],
  ["1\nguest waiting", ""],
  // a number beside a guest is no waiting room: anything unclear counts as a guest in the call
  ["LoveIQ Sync\n5\nGuest", "Guest"],
  ["Ana 2\nGuest", "Guest"],
  ["1 guest has joined", "1 guest has joined"],
  ["External drive budget", ""],
  ["LoveIQ Sync\n External \n5", "External"],
  ["Someone outside\nyour organization has joined", "outside your organization"],
  ["Ana (External)", "Ana (External)"],
  ["1 guest waiting\nAna, guest", "Ana, guest"],
])("knows who's in the call from who's in the waiting room (22 Dec): %j", (text, label) => {
  expect(outsideLabel(text)).toBe(label);
});
