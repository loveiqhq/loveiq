/**
 * Writing the reason pages' AI paragraphs (server/aiParagraphs.ts): the model and its settings, what it
 * is sent, two more tries then our stand-in, nothing stored when the model gives nothing, everyone's
 * daily ceiling, one writer per report, and nothing before the report is unlocked. The model, the rate
 * limits and the database are stubs; the sheet's rows are their own ids.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/mira/server/model", () => ({
  askOnce: vi.fn(),
  isModelConfigured: vi.fn(() => true),
}));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  checkCooldown: vi.fn(),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@features/libido-blueprint/server/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/libido-blueprint/server/store")>()),
  saveReasonParagraphs: vi.fn(),
}));

import { aiFacts } from "@features/libido-blueprint/logic/aiFacts";
import { pruneHidden } from "@features/libido-blueprint/logic/items";
import {
  buildReport,
  engineProfile,
  forSingles,
  type ReportTexts,
  type TextRow,
} from "@features/libido-blueprint/logic/report";
import { scoreLibidoBlueprint } from "@features/libido-blueprint/logic/score";
import {
  REASON_AI_DAILY_CALLS,
  REASON_AI_MODEL,
  REASON_PROMPT,
  SHAPES,
  reasonParagraphs,
  systemPrompt,
  writeReasonParagraphs,
} from "@features/libido-blueprint/server/aiParagraphs";
import { libidoReportPayload } from "@features/libido-blueprint/server/reportView";
import { saveReasonParagraphs, type StoredResponse } from "@features/libido-blueprint/server/store";
import { askOnce, isModelConfigured } from "@features/mira/server/model";
import logger from "@shared/observability/logger";
import { checkCooldown, checkRateLimit } from "@shared/http/ratelimit";

import { MIA } from "./mia";
import { ID_TEXTS } from "./reportFixture";

class Rows extends Map<string, TextRow> {
  override get(k: string): TextRow | undefined {
    // The closing line is counted in the checks: a fake one, as its id has digits.
    if (k === "ai|D10-CLOSE") return { w: "Fake closing line.", m: null };
    return k.startsWith("ai|") ? { w: k.slice(3), m: null } : ID_TEXTS.blocks.get(k);
  }
}
const TEXTS: ReportTexts = { blocks: new Rows(), rarity: ID_TEXTS.rarity };

/** Made-up paragraphs that pass the checks: shape A, shapes B and C, the safety shape. */
const A =
  "For you, it starts with being seen. Feeling watched makes it harder to relax during sex, and you sometimes notice small worries about looks. On your own, things feel easier than with your partner. In short, desire is still there, it simply holds back when attention lands on you. Closeness can help once that worry softens a little.";
const BC =
  "There are moments when being seen makes it harder to relax during sex, and you sometimes notice small worries about looks. On your own, things feel easier than with your partner. In short, desire is still there, it simply holds back when attention lands on you. Closeness can help once that worry softens a little.";
const S =
  "Over the last weeks you have often felt low and found little pleasure in things. Your desire is lower than usual with your partner, on your own and toward others. When your mood is low, wanting sex usually goes quiet along with it. That said, this changed only recently, so it may be tied to how you have been feeling.";
const reply = ({ system }: { system: string }) =>
  system.includes(SHAPES.A) ? A : system.includes("-SHAPE") ? S : BC;

const PRIVATE_WORDS = "made-up free text qx7";
function stored(over: Partial<StoredResponse> = {}, answers = MIA): StoredResponse {
  return {
    id: "resp-1",
    created_at: "2026-12-18T09:00:00Z",
    // A free-text answer that must never reach the model.
    answers: { ...answers, "AI.1": PRIVATE_WORDS },
    result: scoreLibidoBlueprint(answers),
    unlocked_at: "2026-12-18T10:00:00Z",
    ai: null,
    ...over,
  };
}
const facts = (s: StoredResponse) => {
  const P = engineProfile(s.answers, s.result);
  return aiFacts(P, buildReport(P, TEXTS), TEXTS);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isModelConfigured).mockReturnValue(true);
  vi.mocked(askOnce).mockImplementation(async (o) => reply(o));
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, remaining: 1, resetAt: new Date() });
  vi.mocked(checkCooldown).mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  vi.mocked(saveReasonParagraphs).mockResolvedValue();
});

describe("the reason paragraphs (AI Prompt · Final §2 to §7)", () => {
  it("writes each page's paragraph with Sanjin's model and settings, sends only the card and the example, and stores it", async () => {
    const s = stored();
    const [d1] = facts(s);
    const ai = await writeReasonParagraphs(s, TEXTS);

    expect(Object.keys(ai!)).toEqual(["D1", "D7", "D2"]);
    expect(ai!.D1).toMatchObject({
      text: A,
      source: "ai",
      attempts: 1,
      model: "claude-sonnet-4-6",
    });
    expect(ai!.D7!.text).toBe(BC);
    expect(saveReasonParagraphs).toHaveBeenCalledWith("resp-1", ai);
    expect(askOnce).toHaveBeenCalledTimes(3);

    const call = vi.mocked(askOnce).mock.calls[0]![0];
    expect(REASON_AI_MODEL).toBe("claude-sonnet-4-6");
    expect(call).toMatchObject({ model: REASON_AI_MODEL, temperature: 0.3, maxTokens: 300 });
    expect(call.system).toBe(REASON_PROMPT.replace("{SHAPE}", SHAPES.A));
    expect(call.user).toBe(`${d1!.card}\n\nExample:\nD1-EXAMPLE-A`);
    for (const [c] of vi.mocked(askOnce).mock.calls) {
      expect(`${c.system}${c.user}`).not.toContain(PRIVATE_WORDS);
    }
  });

  it("uses the shared prompt word for word, with the page's shape in place of {SHAPE}", () => {
    expect(
      REASON_PROMPT.startsWith("You write one short paragraph for a person’s desire report.")
    ).toBe(true);
    expect(REASON_PROMPT.endsWith("Return only the paragraph.")).toBe(true);
    expect(REASON_PROMPT.split("{SHAPE}")).toHaveLength(2);
    const shapes = facts(stored()).map((f) => systemPrompt(f)!);
    expect(
      shapes.map((p) => [SHAPES.A, SHAPES.B, SHAPES.C].findIndex((x) => p.includes(x)))
    ).toEqual([0, 1, 2]);
  });

  it("gives a paragraph that fails the checks two more tries, then stores our stand-in", async () => {
    vi.mocked(askOnce).mockImplementation(async (o) =>
      o.system.includes(SHAPES.B) ? "Too short: and a colon." : reply(o)
    );
    const s = stored();
    const ai = await writeReasonParagraphs(s, TEXTS);
    expect(ai!.D7).toMatchObject({ source: "stand-in", attempts: 3, text: facts(s)[1]!.standIn });
    expect(ai!.D1).toMatchObject({ source: "ai", attempts: 1 });
    expect(askOnce).toHaveBeenCalledTimes(5);
    // The log names the rules it broke and the word count, never a character of the paragraph.
    const rules = vi
      .mocked(logger.info)
      .mock.calls.flatMap(([o]) => (o as { rules?: string[] }).rules ?? []);
    expect(rules).toContain("45 to 95 words (5)");
    expect(rules).toContain("only full stops and commas");
    expect(rules.join(" ")).not.toContain("(:)");
  });

  it("keeps a paragraph that passes on its second or third try", async () => {
    let d1 = 0;
    vi.mocked(askOnce).mockImplementation(async (o) =>
      o.system.includes(SHAPES.A) && ++d1 < 3 ? "For you. Too short." : reply(o)
    );
    const ai = await writeReasonParagraphs(stored(), TEXTS);
    expect(ai!.D1).toMatchObject({ source: "ai", attempts: 3, text: A });
  });

  it("shows the model its last version and the rules it broke before each new try", async () => {
    let d1 = 0;
    vi.mocked(askOnce).mockImplementation(async (o) =>
      o.system.includes(SHAPES.A) && ++d1 < 3
        ? `For you. Too short ${d1 === 1 ? "one" : "two"}.`
        : reply(o)
    );
    await writeReasonParagraphs(stored(), TEXTS);
    const [first, second, third] = vi
      .mocked(askOnce)
      .mock.calls.map(([o]) => o)
      .filter((o) => o.system.includes(SHAPES.A))
      .map((o) => o.user);
    expect(second!.startsWith(first!)).toBe(true);
    expect(second).toContain("For you. Too short one.");
    expect(second).toContain("45 to 95 words (5)");
    expect(second).toContain(
      "exactly one of “In short”, “In essence”, “Put simply” and “Interestingly”"
    );
    // Only the newest version, so the message doesn't grow with each try.
    expect(third!.startsWith(first!)).toBe(true);
    expect(third).toContain("For you. Too short two.");
    expect(third).not.toContain("Too short one");
  });

  it("asks for “a partner”, not “your partner”, for a reader without one", async () => {
    class Examples extends Rows {
      override get(k: string): TextRow | undefined {
        return k.includes("-EXAMPLE")
          ? { w: "With your partner it drops.", m: null }
          : super.get(k);
      }
    }
    const texts = { ...TEXTS, blocks: new Examples() };
    vi.mocked(askOnce).mockImplementation(async (o) => forSingles(reply(o)));
    const sent = async (answers: typeof MIA) => {
      vi.mocked(askOnce).mockClear();
      await writeReasonParagraphs(stored({}, answers), texts);
      return vi.mocked(askOnce).mock.calls.map(([o]) => `${o.system}\n${o.user}`);
    };
    const single = await sent(pruneHidden({ ...MIA, "INT.S": "no", "INT.P": "no" }));
    expect(single.length).toBeGreaterThan(0);
    for (const m of single) {
      expect(m).not.toMatch(/your partner/i);
      expect(m).toContain("call a partner “a partner”");
      expect(m).toContain("With a partner it drops.");
    }
    for (const m of await sent(MIA)) expect(m).toContain("With your partner it drops.");
  });

  it("stores nothing when the model gives nothing (down, declining, unset): a later visit tries again", async () => {
    vi.mocked(askOnce).mockResolvedValue("");
    const s = stored();
    expect(await writeReasonParagraphs(s, TEXTS)).toBeNull();
    expect(askOnce).toHaveBeenCalledTimes(9);
    expect(saveReasonParagraphs).not.toHaveBeenCalled();

    vi.mocked(isModelConfigured).mockReturnValue(false);
    vi.mocked(askOnce).mockClear();
    expect(await writeReasonParagraphs(s, TEXTS)).toBeNull();
    expect(askOnce).not.toHaveBeenCalled();
  });

  it("stops at everyone's daily ceiling, counting each call: past it nothing more is written", async () => {
    vi.mocked(checkRateLimit)
      .mockResolvedValueOnce({ allowed: true, remaining: 0, resetAt: new Date() })
      .mockResolvedValue({ allowed: false, remaining: 0, resetAt: new Date() });
    const ai = await writeReasonParagraphs(stored(), TEXTS);
    expect(askOnce).toHaveBeenCalledTimes(1);
    expect(Object.keys(ai!)).toEqual(["D1"]);
    expect(vi.mocked(checkRateLimit).mock.calls[0]).toEqual([
      expect.stringMatching(/^all:\d{4}-\d{2}-\d{2}$/),
      { bucket: "libido-reason-ai-global-day", limit: REASON_AI_DAILY_CALLS, windowMs: 86_400_000 },
    ]);
    expect(REASON_AI_DAILY_CALLS).toBe(1000);
  });

  it("writes nothing before the report is unlocked, and the locked page carries no paragraph", async () => {
    const locked = stored({ unlocked_at: null });
    expect(await writeReasonParagraphs(locked, TEXTS)).toBeNull();
    expect(await reasonParagraphs(locked, TEXTS)).toBeNull();
    expect(askOnce).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(saveReasonParagraphs).not.toHaveBeenCalled();
    expect(libidoReportPayload(locked, TEXTS).report.reason_pages).toEqual([]);
  });

  it("one writer per report, and a stored paragraph is never written again", async () => {
    vi.mocked(checkCooldown).mockResolvedValueOnce({ allowed: false, retryAfterMs: 60_000 });
    expect(await writeReasonParagraphs(stored(), TEXTS)).toBeNull();
    expect(askOnce).not.toHaveBeenCalled();
    expect(vi.mocked(checkCooldown).mock.calls[0]!.slice(0, 2)).toEqual([
      "resp-1",
      "libido-reason-ai",
    ]);

    const before = {
      text: "Stored before.",
      source: "ai" as const,
      attempts: 1,
      model: REASON_AI_MODEL,
      at: "x",
    };
    const ai = await writeReasonParagraphs(stored({ ai: { D1: before } }), TEXTS);
    expect(askOnce).toHaveBeenCalledTimes(2);
    expect(ai!.D1).toBe(before);
    expect(Object.keys(ai!)).toEqual(["D1", "D7", "D2"]);
  });
});

describe("on the report page", () => {
  /** Mia, feeling down lately: How you've been feeling joins her three reasons. */
  const LOW = { ...MIA, "PHQ-2.1": 2, "PHQ-2.2": 2 };

  it("shows the stand-in until a paragraph is written, with a safety page's closing line after it", () => {
    const s = stored({}, LOW);
    const f = facts(s);
    expect(f.map((x) => x.code)).toEqual(["D1", "D7", "D2", "D10"]);
    const pages = libidoReportPayload(s, TEXTS).report.reason_pages;
    expect(pages.map((p) => p.ai)).toEqual([
      f[0]!.standIn,
      f[1]!.standIn,
      f[2]!.standIn,
      `${f[3]!.standIn} Fake closing line.`,
    ]);
  });

  it("the first visit after paying waits for the paragraphs and shows them", async () => {
    const s = stored({}, LOW);
    const ai = await reasonParagraphs(s, TEXTS);
    expect(ai!.D10).toMatchObject({ source: "ai", text: S });
    const pages = libidoReportPayload({ ...s, ai }, TEXTS).report.reason_pages;
    expect(pages[0]!.ai).toBe(A);
    expect(pages[3]!.ai).toBe(`${S} Fake closing line.`);
    // Stored: the next visit asks nothing.
    vi.mocked(askOnce).mockClear();
    expect(await reasonParagraphs({ ...s, ai }, TEXTS)).toBe(ai);
    expect(askOnce).not.toHaveBeenCalled();
  });
});
