import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { composeStable } from "@features/mira/coach-config/compose";
import { bundledCoachConfig } from "@features/mira/coach-config/defaults";
import { CoachConfigSchema } from "@features/mira/coach-config/schema";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
// MVP_ONLY is on (server/config.ts): Mira offers no goals, so the markers carry no goal line.
const compose = (cfg = bundledCoachConfig()) => composeStable(cfg, { goalOffer: "" });

describe("Mira's instructions from the coach settings (coach studio, 1 Dec 2026)", () => {
  it("are today's instructions word for word with the settings in code", () => {
    // Captured on 1 Dec 2026 from server/prompt.ts STABLE_INSTRUCTIONS, before the coach studio.
    // Recaptured 2 Dec 2026 when the guide's practices took Mark's MVP v2 copy: main's
    // STABLE_INSTRUCTIONS with that change is this same text.
    // Recaptured 13 Dec 2026: the guide is sold (€3.99), no longer free.
    const text = compose();
    expect(text.length).toBe(94519);
    expect(sha(text)).toBe("d79b8c9eafc74b0cd4b8fa656995af1fa692230547a96b5f3634c12ca7c9919b");
  });

  it("are settings the studio accepts as they are", () => {
    expect(CoachConfigSchema.safeParse(bundledCoachConfig()).success).toBe(true);
  });

  it("carry an edited section and nothing of its old words", () => {
    const cfg = bundledCoachConfig();
    const who = cfg.instructions.sections.find((s) => s.heading === "Who you are")!;
    who.body = "You are Mira, a calm coach for body confidence in sex.";
    const text = compose(cfg);
    expect(text).toContain(
      "## Who you are\n\nYou are Mira, a calm coach for body confidence in sex."
    );
    expect(text).not.toContain("You are Mira, an AI coach by LoveIQ for body confidence in sex.");
  });

  it("leave out a source that is switched off", () => {
    const cfg = bundledCoachConfig();
    expect(compose(cfg)).toContain("[C01] ");
    cfg.sources.find((s) => s.id === "C01")!.active = false;
    expect(compose(cfg)).not.toContain("[C01] ");
  });

  it("hold the longest reply that is set", () => {
    const cfg = bundledCoachConfig();
    cfg.model.longestReply = 150;
    const text = compose(cfg);
    expect(text).toContain("about 60 to 130 words, and never more than 150.");
    expect(text).not.toContain("never more than 250");
  });

  it("learn from the active examples only, a negative one as a never", () => {
    const cfg = bundledCoachConfig();
    const first = cfg.examples[0]!;
    expect(compose(cfg)).toContain(`- ${first.lead}: `);
    first.active = false;
    expect(compose(cfg)).not.toContain(`- ${first.lead}: `);
    const negative = cfg.examples.find((e) => e.kind === "negative")!;
    expect(compose(cfg)).toContain(`- Never do this: ${negative.lead}. `);
  });

  it("ask a new question with its id, answers and instruction", () => {
    const cfg = bundledCoachConfig();
    cfg.questions.push({
      id: "partner_talk",
      question: "Have you talked with a partner about it?",
      answerType: "single",
      options: ["Yes", "Not yet"],
      instruction: "Only if they have a partner",
      required: false,
    });
    expect(compose(cfg)).toContain(
      "- [partner_talk] Have you talked with a partner about it? Answers: Yes · Not yet. When: Only if they have a partner."
    );
  });
});
