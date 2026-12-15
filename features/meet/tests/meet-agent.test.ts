import { describe, expect, it, vi } from "vitest";
import { createAgent } from "@features/meet/server/agent";
import type { Mode } from "@features/meet/server/addressing";
import type { BrainSource } from "@features/meet/server/brain";

const PRICING: BrainSource = {
  n: 1,
  kind: "decision",
  title: "Pricing 3.0",
  id: "decision/d1",
  date: "2026-10-06",
  body: "Pricing 3.0: arms A3/B3 from 2026-10-06 18:18 UTC, 50/50 by a hash of the report id.",
};

function harness(
  o: {
    mode?: Mode;
    answer?: string;
    check?: string;
    deep?: string;
    hand?: boolean;
    muted?: boolean;
    endsAt?: number;
  } = {}
) {
  let t = 0;
  let queued = 0;
  const said: string[] = [];
  const chats: string[] = [];
  const events: string[] = [];
  const io = {
    chat: vi.fn(async (text: string) => {
      chats.push(text);
    }),
    say: vi.fn(async (s: string) => {
      said.push(s);
      queued = 3;
    }),
    stopSpeaking: vi.fn(async () => {
      queued = 0;
      events.push("stop");
    }),
    speakingFor: vi.fn(async () => queued),
    leave: vi.fn(async () => {
      events.push("leave");
    }),
    ...(o.hand
      ? {
          raiseHand: vi.fn(async (up: boolean) => {
            events.push(up ? "hand up" : "hand down");
          }),
        }
      : {}),
    react: vi.fn(async (e: string) => {
      events.push("react " + e);
    }),
    isMuted: vi.fn(async () => o.muted ?? false),
  };
  const brain = {
    call: vi.fn(async () => "Sales by month: 2026-11: 29 sales, €57.71"),
    search: vi.fn(async () => [PRICING]),
  };
  const answerer = {
    ask: vi.fn(async (_prompt: string, onText?: (t: string) => void) => {
      const a = o.answer ?? "We sold 29 reports in November. Most were the €1.99 start.";
      onText?.(a);
      return { text: a, isError: false, ms: 10, firstTextMs: 5 };
    }),
  };
  const checker = {
    ask: vi.fn(async () => ({ text: o.check ?? "{}", isError: false, ms: 10, firstTextMs: 5 })),
  };
  const deep = {
    ask: vi.fn(async () => ({ text: o.deep ?? "{}", isError: false, ms: 10, firstTextMs: 5 })),
  };
  const agent = createAgent({
    io,
    brain,
    answerer,
    checker,
    deep: o.deep === undefined ? undefined : deep,
    today: () => "2026-12-15",
    mode: o.mode ?? "answer",
    names: ["jarvis"],
    selfLabels: ["You", "Jarvis (AI)"],
    now: () => t,
    endsAt: o.endsAt,
  });
  return {
    io,
    brain,
    answerer,
    checker,
    deep,
    said,
    chats,
    events,
    caption: (id: string, speaker: string, text: string) =>
      agent.onCaptions([{ id, speaker, text }], t),
    advance: async (ms: number) => {
      const end = t + ms;
      while (t < end) {
        t += 250;
        await agent.tick();
        await agent.idle();
      }
    },
    stopTalking: () => {
      queued = 0;
    },
  };
}

const CONTRADICTION = JSON.stringify({
  contradiction: true,
  correction: "Small correction: Pricing 3.0 started on 6 October.",
  quote: "arms A3/B3 from 2026-10-06",
  source: "decision/d1",
  keys: ["6 October", "October 6"],
  confidence: 0.9,
});

describe("meet agent: answers when its name is said", () => {
  it("answers aloud with the brain's facts and posts the sources in the chat", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    expect(h.brain.search).toHaveBeenCalledWith("how many reports did we sell in November?");
    const prompt = h.answerer.ask.mock.calls[0]![0];
    expect(prompt).toContain("Mark asks you: how many reports did we sell in November?");
    expect(prompt).toContain("Pricing 3.0: arms A3/B3");
    expect(h.said).toEqual(["We sold 29 reports in November.", "Most were the €1.99 start."]);
    expect(h.chats.at(-1)).toContain("Sources: decision/d1");
  });

  it("stays silent when nobody says its name", async () => {
    const h = harness();
    h.caption("b1", "Mark", "We sold 29 reports in November");
    await h.advance(2000);
    expect(h.answerer.ask).not.toHaveBeenCalled();
    expect(h.said).toEqual([]);
  });

  it("answers only in the chat in quiet mode", async () => {
    const h = harness({ mode: "quiet" });
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell?");
    await h.advance(2000);
    expect(h.said).toEqual([]);
    expect(h.chats.at(-1)).toContain("We sold 29 reports in November.");
  });

  it("asks back when it only hears its name, then answers the next sentence", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis?");
    await h.advance(1500);
    expect(h.said).toEqual(["Yes?"]);
    h.stopTalking();
    h.caption("b2", "Mark", "how many reports did we sell?");
    await h.advance(1500);
    expect(h.answerer.ask).toHaveBeenCalledTimes(1);
  });

  it("stops talking when someone talks over it", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    h.caption("b2", "Eman", "wait, that is not right");
    await h.advance(750);
    expect(h.events).toContain("stop");
  });

  it("pauses and resumes on command", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, stop.");
    await h.advance(1500);
    expect(h.chats.at(-1)).toMatch(/Paused/);
    h.caption("b2", "Mark", "Jarvis, how many reports did we sell?");
    await h.advance(1500);
    expect(h.answerer.ask).not.toHaveBeenCalled();
    h.caption("b3", "Mark", "Jarvis resume");
    await h.advance(1500);
    h.caption("b4", "Mark", "Jarvis, how many reports did we sell?");
    await h.advance(1500);
    expect(h.answerer.ask).toHaveBeenCalledTimes(1);
  });

  it("leaves the call when asked", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, please leave the call");
    await h.advance(1500);
    expect(h.events).toContain("leave");
  });
});

describe("meet agent: corrects a wrong fact, carefully", () => {
  it("says the correction after the group had two turns and a pause", async () => {
    const h = harness({ mode: "correct", check: CONTRADICTION });
    h.caption("b1", "Mark", "Pricing 3.0 started on 16 October I think");
    await h.advance(1500);
    expect(h.checker.ask).toHaveBeenCalled();
    h.caption("b2", "Eman", "okay");
    await h.advance(1200);
    h.caption("b3", "Mark", "next topic please");
    await h.advance(1200);
    expect(h.said).toEqual([]);
    await h.advance(2500);
    expect(h.said).toEqual(["Small correction: Pricing 3.0 started on 6 October."]);
    expect(h.chats.at(-1)).toContain('"arms A3/B3 from 2026-10-06" (decision/d1)');
  });

  it("stays silent when the group fixes it first", async () => {
    const h = harness({ mode: "correct", check: CONTRADICTION });
    h.caption("b1", "Mark", "Pricing 3.0 started on 16 October I think");
    await h.advance(1500);
    h.caption("b2", "Eman", "no, it was 6 October");
    await h.advance(1200);
    h.caption("b3", "Mark", "right, sorry");
    await h.advance(4000);
    expect(h.said).toEqual([]);
  });

  it("drops a correction whose quote is not in the brain's text", async () => {
    const h = harness({
      mode: "correct",
      check: CONTRADICTION.replace("arms A3/B3 from 2026-10-06", "launched on 6 October 2026"),
    });
    h.caption("b1", "Mark", "Pricing 3.0 started on 16 October I think");
    await h.advance(1500);
    h.caption("b2", "Eman", "okay");
    await h.advance(1200);
    h.caption("b3", "Mark", "next topic please");
    await h.advance(4000);
    expect(h.said).toEqual([]);
  });

  it("only checks in correct and suggest mode", async () => {
    const h = harness({ mode: "answer", check: CONTRADICTION });
    h.caption("b1", "Mark", "Pricing 3.0 started on 16 October I think");
    await h.advance(1500);
    expect(h.checker.ask).not.toHaveBeenCalled();
  });
});

const CHALLENGE = JSON.stringify({
  challenge: true,
  point:
    "One thought: the A3 and B3 lists ran 50/50 from 6 October, so test the copy before cutting the price again.",
  quote: "arms A3/B3 from 2026-10-06",
  source: "decision/d1",
  confidence: 0.9,
});

describe("meet agent: challenges a proposal like a CEO would", () => {
  it("says a better option out loud, with the evidence in the chat, after one more turn and a pause", async () => {
    const h = harness({
      mode: "correct",
      check: JSON.stringify({ kind: "proposal", query: "pricing test results", keys: [] }),
      deep: CHALLENGE,
    });
    h.caption("b1", "Mark", "I think we should just cut the price to 2.99 for everyone");
    await h.advance(1500);
    h.caption("b2", "Eman", "hmm maybe");
    await h.advance(1200);
    await h.advance(2500);
    expect(h.said).toEqual([
      "One thought: the A3 and B3 lists ran 50/50 from 6 October, so test the copy before cutting the price again.",
    ]);
    expect(h.chats.at(-1)).toContain("Suggestion:");
    expect(h.chats.at(-1)).toContain('"arms A3/B3 from 2026-10-06" (decision/d1)');
  });

  it("stays quiet when the records give no evidence", async () => {
    const h = harness({
      mode: "correct",
      check: JSON.stringify({ kind: "proposal", query: "q", keys: [] }),
      deep: JSON.stringify({ challenge: false, confidence: 0.2 }),
    });
    h.caption("b1", "Mark", "I think we should just cut the price to 2.99 for everyone");
    await h.advance(1500);
    h.caption("b2", "Eman", "hmm maybe");
    await h.advance(4000);
    expect(h.said).toEqual([]);
  });

  it("keeps a correction only when the stronger model agrees", async () => {
    const h = harness({
      mode: "correct",
      check: CONTRADICTION,
      deep: JSON.stringify({ contradiction: false, confidence: 0.2 }),
    });
    h.caption("b1", "Mark", "Pricing 3.0 started on 16 October I think");
    await h.advance(1500);
    h.caption("b2", "Eman", "okay");
    await h.advance(1200);
    h.caption("b3", "Mark", "next topic please");
    await h.advance(4000);
    expect(h.said).toEqual([]);
  });
});

describe("meet agent: exact numbers", () => {
  it("asks the dashboard numbers for the period in the question", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    expect(h.brain.call).toHaveBeenCalledWith("get_business_numbers", {
      since: "2026-11-01",
      until: "2026-11-30",
    });
    expect(h.answerer.ask.mock.calls[0]![0]).toContain("29 sales, €57.71");
  });
});

describe("meet agent: holds a conversation like a colleague", () => {
  it("answers a follow-up from the same person without the name", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    h.stopTalking();
    h.caption("b2", "Mark", "And why was that so low?");
    await h.advance(1500);
    expect(h.answerer.ask).toHaveBeenCalledTimes(2);
    expect(h.answerer.ask.mock.calls[1]![0]).toContain("Mark asks you: And why was that so low?");
  });

  it("leaves a question to a colleague alone, and stops at thanks", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    h.stopTalking();
    h.caption("b2", "Mark", "Eman, what do you think about that?");
    await h.advance(1500);
    h.caption("b3", "Mark", "ok thanks");
    await h.advance(1500);
    h.caption("b4", "Mark", "what about the newsletter?");
    await h.advance(1500);
    expect(h.answerer.ask).toHaveBeenCalledTimes(1);
  });

  it("does not treat a new statement as a question", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    h.stopTalking();
    h.caption("b2", "Mark", "okay so next we need to discuss the newsletter");
    await h.advance(1500);
    expect(h.answerer.ask).toHaveBeenCalledTimes(1);
  });
});

describe("meet agent: writes in the chat when asked", () => {
  it("says it will post, then writes the fuller answer in the chat", async () => {
    const h = harness({ answer: "- November: 29 sales, €57.71\n- December so far: 17 sales" });
    h.caption("b1", "Mark", "Jarvis, can you send the November numbers in the chat?");
    await h.advance(2000);
    expect(h.said).toEqual(["Sure, I'll put it in the chat."]);
    expect(h.answerer.ask.mock.calls[0]![0]).toContain("written in the meeting chat");
    expect(h.chats.join("\n")).toContain("- November: 29 sales, €57.71");
  });

  it("splits a long written answer into messages the chat accepts", async () => {
    const long = Array.from({ length: 30 }, (_, i) => "- point " + i + ": " + "x".repeat(40)).join(
      "\n"
    );
    const h = harness({ answer: long });
    h.caption("b1", "Mark", "Jarvis, post the details in the chat please");
    await h.advance(2000);
    expect(h.chats.length).toBeGreaterThan(2);
    expect(h.chats.every((c) => c.length <= 500)).toBe(true);
    expect(h.chats.join("\n")).toContain("- point 29:");
  });
});

describe("meet agent: manners", () => {
  const plant = async (h: ReturnType<typeof harness>) => {
    h.caption("b1", "Mark", "Pricing 3.0 started on 16 October I think");
    await h.advance(1500);
    h.caption("b2", "Eman", "okay");
    await h.advance(1200);
    h.caption("b3", "Mark", "next topic please");
    await h.advance(2500);
  };

  it("raises its hand before a spoken correction and speaks when given the floor", async () => {
    const h = harness({ mode: "correct", check: CONTRADICTION, hand: true });
    await plant(h);
    expect(h.events).toContain("hand up");
    expect(h.said).toEqual([]);
    h.caption("b4", "Mark", "Jarvis, go ahead");
    await h.advance(1500);
    expect(h.said).toEqual(["Small correction: Pricing 3.0 started on 6 October."]);
    expect(h.events).toContain("hand down");
  });

  it("speaks after a pause when nobody gives the floor", async () => {
    const h = harness({ mode: "correct", check: CONTRADICTION, hand: true });
    await plant(h);
    await h.advance(4000);
    expect(h.said).toEqual(["Small correction: Pricing 3.0 started on 6 October."]);
  });

  it("answers in the chat when it is muted", async () => {
    const h = harness({ muted: true });
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    expect(h.said).toEqual([]);
    expect(h.chats.join("\n")).toContain("We sold 29 reports in November.");
  });

  it("repeats its last answer on request and reacts to thanks", async () => {
    const h = harness();
    h.caption("b1", "Mark", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    h.stopTalking();
    h.caption("b2", "Mark", "Jarvis, repeat that");
    await h.advance(1500);
    expect(h.said.filter((s) => s === "We sold 29 reports in November.")).toHaveLength(2);
    h.stopTalking();
    h.caption("b3", "Mark", "thanks");
    await h.advance(1500);
    expect(h.events).toContain("react 👍");
  });
});

describe("meet agent: company records stay in the company", () => {
  it("shares nothing when someone from outside is on the call", async () => {
    const h = harness();
    (h.io as unknown as { hasOutsiders: () => Promise<boolean> }).hasOutsiders = async () => true;
    h.caption("b1", "Guest", "Jarvis, how many reports did we sell in November?");
    await h.advance(2000);
    expect(h.answerer.ask).not.toHaveBeenCalled();
    expect(h.chats.at(-1)).toContain("outside LoveIQ");
  });
});

describe("meet agent: timekeeping", () => {
  it("says in the chat, once, when about 5 minutes are left", async () => {
    const h = harness({ endsAt: 6 * 60_000 });
    await h.advance(50_000);
    expect(h.chats).toEqual([]);
    await h.advance(20_000);
    expect(h.chats).toEqual(["About 5 minutes left in this meeting."]);
    await h.advance(30_000);
    expect(h.chats).toHaveLength(1);
  });
});
