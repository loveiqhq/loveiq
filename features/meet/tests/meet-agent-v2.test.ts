import { describe, expect, it, vi } from "vitest";
import { chartFor, createAgent } from "@features/meet/server/agent";
import type { Mode } from "@features/meet/server/addressing";
import type { BrainSource } from "@features/meet/server/brain";
import { parseDraft } from "@features/meet/server/prompts";

const NOTE: BrainSource = {
  n: 1,
  kind: "decision",
  title: "Checkout",
  id: "decision/c1",
  date: "2026-12-01",
  body: "Checkout: one step tested in November.",
};

const DRAFT_REPLY = [
  "<<<SPOKEN",
  "Here's a one-step checkout with the price up top.",
  ">>>",
  "<<<WHY",
  "- Price first, because people asked about it",
  "- One button, because step two lost people",
  ">>>",
  "<<<HTML",
  "<!doctype html><html><head><title>x</title></head><body><main>Checkout</main></body></html>",
  ">>>",
].join("\n");
const CHANGED_REPLY = DRAFT_REPLY.replace(
  "Here's a one-step checkout with the price up top.",
  "Made the button bigger."
);

function harness(
  o: {
    mode?: Mode;
    screen?: string;
    guests?: boolean;
    present?: boolean;
    drafts?: boolean;
    tile?: string;
    /** The pictures of a page of ours; null when it doesn't open. */
    photos?: string[] | null;
  } = {}
) {
  const state = { guests: o.guests ?? false };
  let t = 0;
  const said: string[] = [];
  const feels: string[] = [];
  const chats: string[] = [];
  const boards: string[] = [];
  const events: string[] = [];
  const io = {
    chat: vi.fn(async (text: string) => {
      chats.push(text);
    }),
    say: vi.fn(async (s: string) => {
      said.push(s);
    }),
    stopSpeaking: vi.fn(async () => {}),
    speakingFor: vi.fn(async () => 0),
    leave: vi.fn(async () => {}),
    isMuted: vi.fn(async () => false),
    hasOutsiders: vi.fn(async () => state.guests),
    screen: vi.fn(async () => o.screen ?? null),
    tile: vi.fn(async (_name: string) => o.tile ?? null),
    board: vi.fn(async (html: string) => {
      boards.push(html);
    }),
    photo: vi.fn(async () => {
      if (o.photos === null) throw new Error("net::ERR_TIMED_OUT");
      return o.photos ?? ["AAA", "BBB", "CCC"];
    }),
    feel: vi.fn(async (name: string, hold: number) => {
      feels.push(`${name} ${hold}`);
    }),
    present: vi.fn(async () => {
      events.push("present");
      return o.present ?? true;
    }),
    stopPresenting: vi.fn(async () => {
      events.push("stop presenting");
    }),
  };
  const brain = {
    call: vi.fn(async () => "Sales by month: 2026-11: 29 sales, €57.71"),
    search: vi.fn(async () => [NOTE]),
  };
  const reply = (text: string) =>
    vi.fn(async (_p: string, onText?: (t: string) => void, _images?: string[]) => {
      onText?.(text);
      return { text, isError: false, ms: 10, firstTextMs: 5 };
    });
  const answerer = { ask: reply("Doing well, thanks. Ready when you are.") };
  const thinker = { ask: reply("I'd drop the carousel. It gets 2% of taps.") };
  const drafter = {
    ask: vi.fn(async (p: string) => ({
      text: p.includes("CHANGE YOUR DRAFT") ? CHANGED_REPLY : DRAFT_REPLY,
      isError: false,
      ms: 10,
      firstTextMs: 5,
    })),
  };
  const agent = createAgent({
    io,
    brain,
    answerer,
    thinker,
    drafter,
    today: () => "2026-12-15",
    mode: o.mode ?? "answer",
    names: ["jarvis"],
    selfLabels: ["You", "Jarvis (AI)"],
    now: () => t,
    drafts: o.drafts,
  });
  let n = 0;
  return {
    io,
    brain,
    answerer,
    thinker,
    drafter,
    said,
    feels,
    chats,
    boards,
    events,
    say: async (speaker: string, text: string) => {
      agent.onCaptions([{ id: String(++n), speaker, text }], t);
      const end = t + 3_000;
      while (t < end) {
        t += 250;
        await agent.tick();
        await agent.idle();
      }
    },
    /** What a caption block says now; the clock moves without waiting for work in flight. */
    caption: async (id: string, speaker: string, text: string, ms: number) => {
      agent.onCaptions([{ id, speaker, text }], t);
      for (const end = t + ms; t < end;) {
        t += 250;
        await agent.tick();
      }
    },
    chatIn: (sender: string, text: string) => agent.onChat(sender, text),
    joins: (name: string) => agent.onJoined(name, t),
    guestJoins: () => {
      state.guests = true;
    },
    wait: async (ms: number) => {
      const end = t + ms;
      while (t < end) {
        t += 250;
        await agent.tick();
        await agent.idle();
      }
    },
  };
}

describe("Jarvis has a personality", () => {
  it("answers small talk without the brain, and keeps it out of the chat", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, how are you?");
    expect(h.brain.search).not.toHaveBeenCalled();
    expect(h.answerer.ask.mock.calls[0]![0]).toContain("small talk");
    expect(h.said.join(" ")).toContain("Doing well");
    expect(h.chats).toEqual([]);
  });

  it("tells a joke the same way", async () => {
    const h = harness();
    await h.say("Mark", "Jarvis, tell us a joke");
    expect(h.brain.search).not.toHaveBeenCalled();
    expect(h.thinker.ask).not.toHaveBeenCalled();
    expect(h.answerer.ask).toHaveBeenCalledTimes(1);
  });

  it("greets back on hello", async () => {
    const h = harness();
    await h.say("Eman", "Hello Jarvis");
    expect(h.said.join(" ")).toContain("Hi! What can I do for you?");
  });

  it("keeps facts with the fast answerer; the thinker only looks for why, afterwards (20 Dec)", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, how many reports did we sell in November?");
    expect(h.answerer.ask).toHaveBeenCalled();
    // the thinker never gives the spoken answer here: only the look for why, or a deeper look
    const asked = h.thinker.ask.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(asked.every((p: string) => !p.startsWith("THE MEETING SO FAR"))).toBe(true);
  });
});

describe("Jarvis thinks things through", () => {
  it("sends an opinion to the thinker", async () => {
    const h = harness();
    await h.say("Marcus", "Jarvis, what do you think about the one-step checkout?");
    expect(h.thinker.ask).toHaveBeenCalledTimes(1);
    expect(h.answerer.ask).not.toHaveBeenCalled();
    expect(h.thinker.ask.mock.calls[0]![0]).toContain("They want your opinion");
  });

  it("looks up what a colleague is working on (22 Dec live: 'I can't say what he's on right now')", async () => {
    for (const q of [
      "what does fati work on?",
      "what has Hana been working on this week?",
      "woran arbeitet Fatih gerade?",
      "na čemu radi Hana?",
    ]) {
      const h = harness();
      await h.say("Sam", "Jarvis, " + q);
      expect(h.answerer.ask, q).not.toHaveBeenCalled();
      expect(h.thinker.ask, q).toHaveBeenCalledTimes(1);
    }
    const h = harness();
    await h.say("Sam", "Jarvis, what are you working on?");
    expect(h.answerer.ask).toHaveBeenCalledTimes(1);
  });

  it("explains at length when asked", async () => {
    const h = harness();
    await h.say("Marcus", "Jarvis, can you explain how the pre-unlock works?");
    expect(h.thinker.ask.mock.calls[0]![0]).toContain("fuller explanation");
  });

  it("looks at the shared screen for 'what do you think about this?'", async () => {
    const h = harness({ screen: "SCREEN-JPEG" });
    await h.say("Marcus", "Jarvis, what do you think about this?");
    const [prompt, , images] = h.thinker.ask.mock.calls[0]!;
    expect(images).toEqual(["SCREEN-JPEG"]);
    expect(prompt).toContain("THE SHARED SCREEN");
    expect(prompt).toContain("mouse pointer");
  });

  it("reads what people typed in the chat", async () => {
    const h = harness();
    h.chatIn("Mark", "the carousel gets 2% of taps");
    await h.say("Marcus", "Jarvis, what do you think we should do?");
    expect(h.thinker.ask.mock.calls[0]![0]).toContain(
      "Mark (in the chat): the carousel gets 2% of taps"
    );
  });
});

describe("Jarvis drafts and shares its screen", () => {
  it("drafts in the background, asks first, and shares on a yes from anyone", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, can you draft a simpler checkout?");
    expect(h.said.join(" ")).toContain("On it. Give me a minute.");
    expect(h.drafter.ask.mock.calls[0]![0]).toMatch(/^DRAFT/);
    expect(h.boards).toHaveLength(1);
    expect(h.said.join(" ")).toContain("Done. May I share my screen?");
    // at work on its face while it drafts, then a short celebration
    expect(h.feels).toEqual(["busy 90", "busy 0", "delighted 4"]);
    expect(h.events).not.toContain("present");
    await h.say("Marcus", "Yes, go ahead");
    expect(h.events).toContain("present");
    expect(h.said.join(" ")).toContain("one-step checkout");
    expect(h.chats.join("\n")).toContain("Why it looks this way");
  });

  it("shares straight away when the request asks to see it", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, sketch a pricing page and show us");
    expect(h.events).toContain("present");
    expect(h.said.join(" ")).not.toContain("May I share my screen?");
  });

  it("keeps the screen to itself on a no", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, draft a new landing hero");
    await h.say("Marcus", "No, not now");
    expect(h.events).not.toContain("present");
    expect(h.chats.join("\n")).toContain("No problem. The gist:");
  });

  it("answers a question about the draft on screen without the name", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, mock up a simpler checkout and show us");
    await h.say("Marcus", "Why did you put the price at the top?");
    const prompt = h.thinker.ask.mock.calls.at(-1)![0];
    expect(prompt).toContain("YOU ARE SHOWING YOUR DRAFT");
    expect(prompt).toContain("Price first");
  });

  it("changes the draft on request", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, mock up a simpler checkout and show us");
    await h.say("Marcus", "Make the button bigger");
    expect(h.drafter.ask.mock.calls.at(-1)![0]).toContain("CHANGE YOUR DRAFT");
    expect(h.boards).toHaveLength(2);
    expect(h.said.join(" ")).toContain("Made the button bigger.");
  });

  it("stops sharing when asked", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, mock up a simpler checkout and show us");
    await h.say("Eman", "Thanks, you can stop sharing now");
    expect(h.events).toContain("stop presenting");
  });

  it("offers a draft unasked when the team talks through a design idea", async () => {
    const h = harness({ mode: "correct", drafts: true });
    await h.say("Mark", "What if the checkout page had the price at the top instead");
    await h.say("Marcus", "Maybe we could also show a single orange button on the page");
    expect(h.drafter.ask).toHaveBeenCalledTimes(1);
    expect(h.said.join(" ")).toContain(
      "Team, I sketched what you just described. May I share my screen?"
    );
  });

  it("never drafts or shares with guests on the call", async () => {
    const h = harness({ guests: true });
    await h.say("Eman", "Jarvis, draft a simpler checkout and show us");
    expect(h.boards).toEqual([]);
    expect(h.events).not.toContain("present");
  });

  it("takes the draft off screen when a guest joins", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, mock up a simpler checkout and show us");
    expect(h.events).toContain("present");
    h.guestJoins();
    await h.wait(6_000);
    expect(h.events).toContain("stop presenting");
  });

  it("drops a pending offer when a guest joins", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, draft a simpler checkout");
    h.guestJoins();
    await h.wait(6_000);
    await h.say("Marcus", "Yes, go ahead");
    expect(h.events).not.toContain("present");
  });

  it("describes the draft in the chat when sharing fails", async () => {
    const h = harness({ present: false });
    await h.say("Eman", "Jarvis, mock up a simpler checkout and show us");
    expect(h.chats.join("\n")).toContain("I couldn't share my screen. The gist:");
  });
});

describe("parseDraft", () => {
  it("reads what to say, why, and the page", () => {
    const d = parseDraft(DRAFT_REPLY)!;
    expect(d.spoken).toBe("Here's a one-step checkout with the price up top.");
    expect(d.why).toEqual([
      "Price first, because people asked about it",
      "One button, because step two lost people",
    ]);
    expect(d.html).toContain("<main>Checkout</main>");
  });

  it("rejects a reply with no page", () => {
    expect(parseDraft("<<<SPOKEN\nhi\n>>>")).toBeNull();
  });
});

describe("Jarvis welcomes the team like a colleague (16 Dec)", () => {
  it("greets a teammate who joins, by first name, once", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Marcus Börner");
    await h.wait(5_000);
    expect(h.said.join(" ")).toContain("Marcus");
    expect(h.said.join(" ")).not.toContain("Börner");
    const n = h.said.length;
    h.joins("Marcus Börner");
    await h.wait(5_000);
    expect(h.said.length).toBe(n);
  });

  it("greets people who join together in one line", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Marcus Börner");
    h.joins("Mark Oldenburg");
    await h.wait(6_000);
    expect(h.said.join(" ")).toContain("Marcus and Mark");
    expect(h.said.join(" ").match(/Marcus/g)).toHaveLength(1);
  });

  it("never greets itself, and greets nobody while guests are in the call", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Jarvis (AI)");
    await h.wait(5_000);
    expect(h.said).toEqual([]);
    h.guestJoins();
    h.joins("Marcus Börner");
    await h.wait(5_000);
    expect(h.said).toEqual([]);
  });

  it("stays quiet about arrivals in answer mode", async () => {
    const h = harness();
    h.joins("Marcus Börner");
    await h.wait(5_000);
    expect(h.said).toEqual([]);
  });
});

describe("Jarvis has eyes for who just joined (16 Dec)", () => {
  it("greets with a look at their camera, kindly and within limits", async () => {
    const h = harness({ mode: "correct", tile: "IMG" });
    h.joins("Marcus Börner");
    await h.wait(6_000);
    expect(h.io.tile).toHaveBeenCalledWith("Marcus Börner");
    const call = h.answerer.ask.mock.calls.find((c) => String(c[0]).includes("just joined"))!;
    expect(call[2]).toEqual(["IMG"]);
    expect(String(call[0])).toContain("Marcus");
    expect(String(call[0])).toMatch(/never comment on their body/i);
    expect(h.said.join(" ")).toContain("Doing well");
  });

  it("says the plain hello when their camera is off", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Marcus Börner");
    await h.wait(6_000);
    expect(h.answerer.ask).not.toHaveBeenCalled();
    expect(h.said.join(" ")).toContain("Marcus");
  });

  it("does not look at anyone when several join at once", async () => {
    const h = harness({ mode: "correct", tile: "IMG" });
    h.joins("Marcus Börner");
    h.joins("Mark Oldenburg");
    await h.wait(6_000);
    expect(h.io.tile).not.toHaveBeenCalled();
    expect(h.said.join(" ")).toContain("Marcus and Mark");
  });
});

describe("small talk that holds up in a real call (17 Dec)", () => {
  const gathering = (h: ReturnType<typeof harness>) =>
    h.answerer.ask.mock.calls.filter(([p]) => String(p).startsWith("GATHERING")).length;

  it('hears a reply that comes in two pieces: "Thanks." then "It\'s good, how\'s yours"', async () => {
    const h = harness({ mode: "correct" });
    h.joins("Eman Cickusic");
    await h.wait(6_000);
    const before = h.answerer.ask.mock.calls.length;
    await h.say("Eman Cickusic", "Thanks.");
    await h.say("Eman Cickusic", "It's good, how's yours");
    expect(h.answerer.ask.mock.calls.length).toBeGreaterThan(before);
  });

  it("says one light line while people gather in a quiet room, and only once", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Marcus Börner");
    h.joins("Mark Oldenburg");
    await h.wait(30_000);
    expect(gathering(h)).toBe(1);
    await h.wait(60_000);
    expect(gathering(h)).toBe(1);
  });

  it("says nothing to gather when a guest is on the call", async () => {
    const h = harness({ mode: "correct", guests: true });
    h.joins("Marcus Börner");
    h.joins("Mark Oldenburg");
    await h.wait(40_000);
    expect(gathering(h)).toBe(0);
  });

  it("says nothing to gather once the meeting is under way", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Marcus Börner");
    h.joins("Mark Oldenburg");
    await h.say("Marcus Börner", "Okay, let's start with the numbers from last week.");
    await h.say("Mark Oldenburg", "Sure, sales were up on Tuesday and Wednesday.");
    await h.say("Marcus Börner", "Good, and the ads?");
    await h.say("Mark Oldenburg", "Spend was flat, clicks were up a bit.");
    await h.wait(40_000);
    expect(gathering(h)).toBe(0);
  });

  it("drops its gathering line when a guest joins while it is being written", async () => {
    const h = harness({ mode: "correct" });
    const reply = h.answerer.ask.getMockImplementation()!;
    h.answerer.ask.mockImplementation(async (p, onText, images) => {
      if (String(p).startsWith("GATHERING")) h.guestJoins();
      return reply(p, onText, images);
    });
    h.joins("Marcus Börner");
    h.joins("Mark Oldenburg");
    await h.wait(30_000);
    expect(gathering(h)).toBe(1);
    expect(h.said.join(" ")).not.toContain("Ready when you are");
  });
});

describe("the follow-up window opens when Jarvis stops talking (17 Dec)", () => {
  it("still takes a follow-up 15 s after a long spoken answer ends", async () => {
    const h = harness({ mode: "correct" });
    // a long answer: 20 s of its speech still to play when the answer is written
    h.io.speakingFor.mockResolvedValue(20);
    await h.say("Eman Cickusic", "Jarvis, how many reports did we sell last month?");
    h.io.speakingFor.mockResolvedValue(0);
    await h.wait(32_000);
    const before = h.answerer.ask.mock.calls.length;
    await h.say("Eman Cickusic", "And the month before?");
    expect(h.answerer.ask.mock.calls.length).toBeGreaterThan(before);
  });
});

describe("a meeting with its chat turned off (17 Dec)", () => {
  it("still takes a follow-up without its name when the chat copy of an answer fails", async () => {
    const h = harness({ mode: "correct" });
    h.io.chat.mockRejectedValue(new Error("chat box not found"));
    await h.say("Eman Cickusic", "Jarvis, how many reports did we sell last month?");
    const before = h.answerer.ask.mock.calls.length;
    await h.say("Eman Cickusic", "And the month before?");
    expect(h.answerer.ask.mock.calls.length).toBeGreaterThan(before);
  });
});

describe("a reply to Jarvis's hello needs no name (16 Dec)", () => {
  it("answers the greeted person's reply as a follow-up", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Eman Cickusic");
    await h.wait(6_000);
    const before = h.answerer.ask.mock.calls.length;
    await h.say("Eman Cickusic", "Thanks! How was your day?");
    expect(h.answerer.ask.mock.calls.length).toBeGreaterThan(before);
    expect(h.said.join(" ")).toContain("Doing well");
  });

  it("hears \"thanks, it's good, how's yours\" (no question mark) as a reply, not a goodbye", async () => {
    const h = harness({ mode: "correct" });
    h.joins("Eman Cickusic");
    await h.wait(6_000);
    const before = h.answerer.ask.mock.calls.length;
    await h.say("Eman Cickusic", "Thanks, it's good, how's yours");
    expect(h.answerer.ask.mock.calls.length).toBeGreaterThan(before);
  });
});

describe("meet agent: a chart on its screen", () => {
  it("maps a request to show a number over time onto the chart's metrics", () => {
    expect(chartFor("show us visitors this month", "2026-12-15")).toEqual({
      metrics: ["visitors"],
      days: 14,
    });
    expect(chartFor("chart revenue against Google Ads spend", "2026-12-15")).toEqual({
      metrics: ["revenue", "ad_spend"],
      days: 30,
    });
    expect(chartFor("show me sales this week", "2026-12-15")).toEqual({
      metrics: ["reports_paid"],
      days: 7,
    });
    // the period it was asked about (22 Dec live: "sales by month this year" was drawn for 30 days);
    // the chart goes back 180 days at most
    expect(chartFor("show us a chart of our sales by month this year", "2026-12-15")).toEqual({
      metrics: ["reports_paid"],
      days: 180,
    });
    expect(chartFor("show us sales in November", "2026-12-15")).toEqual({
      metrics: ["reports_paid"],
      days: 30,
      until: "2026-11-30",
    });
    expect(chartFor("chart visitors last week", "2026-12-15")).toEqual({
      metrics: ["visitors"],
      days: 7,
      until: "2026-12-13",
    });
    // a count and an amount in euros don't share an axis: the first one only
    expect(chartFor("graph visitors and revenue", "2026-12-15")).toEqual({
      metrics: ["visitors"],
      days: 30,
    });
    expect(chartFor("how many visitors did we have?", "2026-12-15")).toBeNull();
    // a draft or a written answer is asked for, not a chart (review, 19 Dec)
    expect(chartFor("show us a landing page that would get more traffic", "2026-12-15")).toBeNull();
    expect(chartFor("show me the revenue for this month in the chat", "2026-12-15")).toBeNull();
    // the kind said first wins
    expect(chartFor("chart ad spend against sales", "2026-12-15")).toEqual({
      metrics: ["ad_spend"],
      days: 30,
    });
    expect(chartFor("show us the new checkout", "2026-12-15")).toBeNull();
  });

  it("puts the chart on its screen and says its headline", async () => {
    const png = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71])));
    vi.stubGlobal("fetch", png);
    try {
      const h = harness();
      h.brain.call.mockImplementation((async (name: string) =>
        name === "show_chart"
          ? "Visitors (our own count), 14 days to 14 Dec 2026.\nOver the 14 days: 5,532, 395 a day.\nPicture: https://www.loveiq.org/api/admin/digest-image/metric-trend?d=abc&s=def\nThe link opens in any browser."
          : "") as never);
      await h.say("Mark", "Jarvis, show us visitors this month");
      expect(h.brain.call).toHaveBeenCalledWith("show_chart", { metrics: ["visitors"], days: 14 });
      // the board's browser reaches nothing outside: the picture goes in as data
      expect(png).toHaveBeenCalledWith(
        "https://www.loveiq.org/api/admin/digest-image/metric-trend?d=abc&s=def",
        expect.anything()
      );
      expect(h.boards.at(-1)).toContain('src="data:image/png;base64,iVBORw=="');
      expect(h.events).toContain("present");
      expect(h.said.join(" ")).toContain("Over the 14 days");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("keeps the chart off screen, and its numbers unsaid, when a guest joins while it is made", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71])))
    );
    try {
      const h = harness();
      h.brain.call.mockImplementation((async (name: string) => {
        if (name !== "show_chart") return "";
        h.guestJoins();
        return "Visitors (our own count), 14 days to 14 Dec 2026.\nOver the 14 days: 5,532, 395 a day.\nPicture: https://www.loveiq.org/api/admin/digest-image/metric-trend?d=abc&s=def";
      }) as never);
      await h.say("Mark", "Jarvis, show us visitors this month");
      expect(h.boards).toEqual([]);
      expect(h.said.join(" ")).not.toContain("5,532");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("three versions and a vote (20 Dec)", () => {
  it("asks for three versions side by side, then counts the votes", async () => {
    const h = harness();
    h.joins("Marcus");
    h.joins("Mark");
    await h.say("Eman", "Jarvis, sketch three versions of the pricing page and show us");
    expect(h.drafter.ask.mock.calls.at(-1)![0]).toContain(
      "labelled Version 1, Version 2 and Version 3"
    );
    expect(h.events).toContain("present");
    expect(h.said.join(" ")).toContain("version one, two or three");
    await h.say("Marcus", "Version two.");
    await h.say("Eman", "I'd go with two");
    await h.say("Mark", "Option three.");
    // ordinary talk in the window is not a vote
    await h.say("Marcus", "Our number one problem is the checkout.");
    await h.wait(46_000);
    expect(h.chats.join("\n")).toContain("Votes: version 1: 0, version 2: 2, version 3: 1.");
    expect(h.said.join(" ")).toContain("Version 2 has it, with 2 of 3 votes.");
  });

  it("asks no vote for a single draft", async () => {
    const h = harness();
    await h.say("Eman", "Jarvis, sketch a pricing page and show us");
    expect(h.said.join(" ")).not.toContain("version one, two or three");
  });
});

describe("the month's forecast, when asked (20 Dec)", () => {
  it("projects the month from the dashboard", async () => {
    const h = harness();
    h.brain.call.mockImplementation(async (...args: unknown[]) =>
      args[0] === "get_business_numbers" && (args[1] as { since: string }).since === "2026-12-01"
        ? "Revenue: €40.00 · Avg. payment: €1.99 · 20 sales · Visitors: 1,900 · 60 submissions"
        : "Revenue: €57.71 · Avg. payment: €1.99 · 29 sales · Visitors: 4,000 · 81 submissions"
    );
    await h.say("Eman", "Jarvis, how will the month end?");
    expect(h.chats.join("\n")).toContain("At this month's pace so far (14 of 31 days)");
  });
});

/** "Show me": a page of ours as a visitor meets it, on his own screen (Eman, 24 Dec 2026). */
describe("meet agent: show me the page", () => {
  it("puts three phone screens of the paywall side by side and says where they're from", async () => {
    const h = harness();
    await h.say("Mark", "Jarvis, show me the paywall on a phone.");
    expect(h.io.photo).toHaveBeenCalledWith(expect.objectContaining({ phone: true }));
    expect(h.boards).toHaveLength(1);
    expect(h.boards[0]!.match(/data:image\/jpeg;base64,(?:AAA|BBB|CCC)"/g)).toHaveLength(3);
    expect(h.events).toEqual(["present"]);
    expect(h.said.join(" ")).toContain("Here's the paywall on a phone, from staging.");
    expect(h.drafter.ask).not.toHaveBeenCalled();
  });

  /** Drafts that end only when told to, in the order they were asked for. */
  const slowDrafts = (h: ReturnType<typeof harness>) => {
    const ends: (() => void)[] = [];
    h.drafter.ask.mockImplementation(
      () =>
        new Promise((r) =>
          ends.push(() => r({ text: DRAFT_REPLY, isError: false, ms: 10, firstTextMs: 5 }))
        )
    );
    return ends;
  };

  // 25 Dec live: "payw." stood in the captions for a third of a second, and he drafted a paywall
  it("starts over when the last word was only half there", async () => {
    const h = harness();
    const ends = slowDrafts(h);
    await h.caption("a", "Mark", "Jarvis, show me the payw.", 1_000);
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    await h.caption("a", "Mark", "Jarvis, show me the paywall.", 250);
    ends[0]!();
    await h.wait(3_000);
    expect(h.said.join(" ")).toContain("Here's the paywall on a phone");
    expect(h.boards).toHaveLength(1);
    expect(h.boards[0]).toContain("data:image/jpeg;base64,AAA");
  });

  it("makes the whole draft when the request had only begun", async () => {
    const h = harness();
    const ends = slowDrafts(h);
    await h.caption("a", "Mark", "Jarvis, draft a simpler check.", 1_000);
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    await h.caption("a", "Mark", "Jarvis, draft a simpler checkout.", 250);
    await vi.waitFor(() => expect(ends).toHaveLength(2));
    expect(h.drafter.ask.mock.calls[1]![0]).toContain("draft a simpler checkout.");
    // the dropped one ends first, and the other is still being made
    ends[0]!();
    await h.caption("b", "Mark", "Jarvis, draft a new banner.", 1_000);
    await vi.waitFor(() => expect(h.said.at(-1)).toBe("Still working on the last draft."));
    ends[1]!();
    await h.wait(3_000);
    expect(h.boards).toHaveLength(1);
  });

  it("draws no page of its own when someone wants the live one changed", async () => {
    const h = harness({ mode: "correct" });
    await h.say("Mark", "Jarvis, show me the paywall on a phone.");
    await h.say("Mark", "Make the button bigger.");
    await h.wait(6_000);
    expect(h.boards).toHaveLength(1);
    expect(h.drafter.ask).not.toHaveBeenCalled();
  });

  it("still drafts what doesn't exist yet", async () => {
    const h = harness();
    await h.say("Mark", "Jarvis, show me a draft of a simpler paywall.");
    expect(h.io.photo).not.toHaveBeenCalled();
    expect(h.drafter.ask).toHaveBeenCalled();
  });

  it("says so when the page doesn't open, and shares nothing", async () => {
    for (const photos of [null, []]) {
      const h = harness({ photos });
      await h.say("Mark", "Jarvis, show us the landing page.");
      expect(h.said.join(" ")).toContain("I couldn't open the landing page just now.");
      expect(h.events).toEqual([]);
    }
  });

  it("opens nothing with a guest on the call", async () => {
    const h = harness({ guests: true });
    await h.say("Mark", "Jarvis, show me the paywall.");
    expect(h.io.photo).not.toHaveBeenCalled();
    expect(h.boards).toEqual([]);
  });

  it("keeps it off screen when a guest comes while the page opens", async () => {
    const h = harness();
    h.io.photo.mockImplementation(async () => {
      h.guestJoins();
      return ["AAA"];
    });
    await h.say("Mark", "Jarvis, show me the paywall.");
    expect(h.events).toEqual([]);
  });
});
