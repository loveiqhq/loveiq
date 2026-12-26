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
    group(["Hana Test", "5:51 AM"], ["Jarvis, German", "10:30", "And a second line"]) +
    // a message with its pin button, as Meet draws it on 25 Dec
    `<div><div>Ana Test</div><div>1:21 AM</div><div data-message-id="m9"><div jsname="dTKtvb"><div>Jarvis, leave</div></div><button data-message-id="m9"><i>keep</i></button><div role="tooltip">Pin message</div></div></div>`
  }</div></div>`;
  await vi.waitFor(() =>
    expect(seen).toEqual([
      ["You", "Hi, I'm Jarvis."],
      ["Hana Test", "Jarvis, German"],
      ["Hana Test", "10:30"],
      ["Hana Test", "And a second line"],
      ["Ana Test", "Jarvis, leave"],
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

it("hears the others where Meet plays them, since it decodes their sound itself (23 Dec)", () => {
  vi.useFakeTimers();
  let level = 0;
  class Node {
    context = {
      state: "running",
      createAnalyser: () => ({
        fftSize: 0,
        context: this.context,
        getFloatTimeDomainData: (b: Float32Array) => b.fill(level),
      }),
    };
    connect(to: unknown) {
      return to;
    }
  }
  class Speakers extends Node {}
  vi.stubGlobal("AudioNode", Node);
  vi.stubGlobal("AudioDestinationNode", Speakers);
  vi.stubGlobal("AudioBufferSourceNode", class extends Node {});
  const w = window as unknown as { __jm?: { voice: () => unknown } };
  delete w.__jm;
  new Function(PAGE_SCRIPT)();
  expect(w.__jm!.voice()).toBeNull();
  const speakers = new Speakers();
  expect(new Node().connect(speakers)).toBe(speakers);
  const after = (ms: number, sound: number) => {
    level = sound;
    vi.advanceTimersByTime(ms);
    return w.__jm!.voice();
  };
  // nobody has spoken yet, then a sentence, then the room
  expect(after(500, 0.003)).toBeNull();
  expect(after(1_200, 0.3)).toMatchObject({ speakingMs: expect.closeTo(1_100, -3), quietMs: 0 });
  expect(after(700, 0.003)).toMatchObject({ speakingMs: 0, quietMs: 700 });
  vi.useRealTimers();
});

// what Meet shows, one label a line, and the one that says someone from outside is in the call; the
// first five as read off a live test call on 23 Dec
it.each([
  [
    '2\n1 guest waiting\nperson_add\nSomeone wants to join this call. Use "People" to admit or deny.',
    "",
  ],
  [
    "External participants joined\ndomain_disabled\n3\nAna Test (outside LoveIQ) joined",
    "Ana Test (outside LoveIQ) joined",
  ],
  ["External participants joined\ndomain_disabled\n2", "External participants joined"],
  ["2\nVisitor\ndomain_disabled", "Visitor"],
  ["2\nAna Test has left the meeting", ""],
  // the crossed-out building alone: its name is the same in every language
  ["Externe Teilnehmer beigetreten\ndomain_disabled\n2", "External participants"],
  ["Ana Test (outside your organization) joined", "Ana Test (outside your organization) joined"],
  ["LoveIQ Sync\n External \n5", "External"],
  ["Ana (External)", "Ana (External)"],
  // a title is no label
  ["Guest posts and visitors from outside the US\n5", ""],
  ["External drive budget", ""],
])("knows who's in the call from who's in the waiting room (22 Dec): %j", (text, label) => {
  expect(outsideLabel(text)).toBe(label);
});
