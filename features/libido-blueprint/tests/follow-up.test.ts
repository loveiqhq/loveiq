import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/mira/server/model", () => ({ askOnce: vi.fn() }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 1, resetAt: new Date() }),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  FOLLOW_UP_MODEL,
  followUp,
  readFollowUp,
  supportText,
} from "@features/libido-blueprint/server/followUp";
import { askOnce } from "@features/mira/server/model";
import { checkRateLimit } from "@shared/http/ratelimit";

beforeEach(() => vi.clearAllMocks());

describe("Mira's follow-up after AI.1 and AI.2 (L16, AI Prompt · Final §2, §9, §10)", () => {
  it("asks the model with Sanjin's prompt, settings and the partner fact, and keeps a good question", async () => {
    vi.mocked(askOnce).mockResolvedValueOnce(
      "That sounds heavy to carry. If nothing changes, where do you worry this leads?"
    );
    expect(await followUp("AI.1", "We barely touch any more.", true, "DE")).toEqual({
      kind: "question",
      text: "That sounds heavy to carry. If nothing changes, where do you worry this leads?",
    });
    const call = vi.mocked(askOnce).mock.calls[0]![0];
    expect(call).toMatchObject({ model: FOLLOW_UP_MODEL, temperature: 0.3, maxTokens: 100 });
    expect(FOLLOW_UP_MODEL).toBe("claude-sonnet-4-6");
    expect(call.system).toContain("Ask exactly one follow-up.");
    expect(call.user).toBe("We barely touch any more.\n\n(They have a partner.)");
  });

  it("never sends words about self-harm to the model: a support line for the person's country instead", async () => {
    const got = await followUp("AI.2", "Honestly I want to kill myself", false, "DE");
    expect(askOnce).not.toHaveBeenCalled();
    expect(got).toEqual({ kind: "support", text: supportText("DE") });
    expect(got!.text).toMatch(/reach out now/);
  });

  it("when Mira asks nothing, shows our fixed support words, never hers", async () => {
    vi.mocked(askOnce).mockResolvedValueOnce("Please talk to a support line or a professional.");
    expect(await followUp("AI.1", "My partner scares me.", true, null)).toEqual({
      kind: "support",
      text: supportText(null),
    });
  });

  it("asks once more when a reply fails the checks, then moves on without a follow-up", async () => {
    vi.mocked(askOnce).mockResolvedValueOnce("").mockResolvedValueOnce("");
    expect(await followUp("AI.1", "It's fine.", false, null)).toBeNull();
    expect(askOnce).toHaveBeenCalledTimes(2);
  });

  it("stops at everyone's daily ceiling, counting each model call, and moves on", async () => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect(await followUp("AI.1", "It worries me.", true, null)).toBeNull();
    expect(askOnce).not.toHaveBeenCalled();
    expect(vi.mocked(checkRateLimit).mock.calls[0]![1]).toMatchObject({
      bucket: "libido-follow-up-global-day",
      limit: 400,
    });
  });

  it("checks: under 30 words, ending on the question, plain text", () => {
    expect(readFollowUp('"That makes sense. What would change for you?"')).toEqual({
      kind: "question",
      text: "That makes sense. What would change for you?",
    });
    expect(readFollowUp(`${"word ".repeat(31)}really?`)).toBeNull();
    expect(readFollowUp("What would change? Tell me.")).toBeNull();
    expect(readFollowUp("**Sure.** What would change for you?")).toEqual({
      kind: "question",
      text: "Sure. What would change for you?",
    });
    expect(readFollowUp("Please reach a support line.")).toBe("nothing_asked");
  });
});
