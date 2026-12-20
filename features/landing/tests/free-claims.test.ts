import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { faqs } from "@/data/faqs";
import { GET as llmsTxt } from "@/app/llms.txt/route";
import { SURVEY_FREE_LINE } from "@features/landing/logic/freeClaims";

/**
 * GEO/SEO phase 1, card 2 (promised at the 29 Oct sync): the site told Google and AI
 * assistants the result costs nothing, while nothing personal opened before EUR 1.99. Marcus,
 * 13 Nov: "we shouldn't make claims we can't deliver on". Since 9 Dec 2026 (#967) every free
 * finisher chooses the price instead: EUR 1.99 or 3.99 when money is tight (by the picker
 * test's half), 6.99, 19.99, an amount of their own, or EUR 0 after "Are you sure?". "Reports
 * start at €1.99" named a floor that isn't there, so the line names no amount (the follow-up
 * card, "say what Choose your price charges", 15 Dec sync).
 */
const page = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/^\s*\/\/.*$/gm, " ");
const answer = (question: string) => faqs.find((f) => f.question === question)?.answer;

describe("what the site says is free", () => {
  it("says the survey is free and the reader chooses what the first result costs", () => {
    expect(SURVEY_FREE_LINE).toBe(
      "The survey is free. You choose what you pay for your first result."
    );
  });

  it("names no amount: Choose your price has no floor to name", () => {
    expect(SURVEY_FREE_LINE).not.toMatch(/[€$\d]/);
  });

  it("tells search engines no fixed price, and never that the result is free", () => {
    expect(page).not.toMatch(/\bprice:/);
    expect(page).not.toContain("ENTRY_PRICE");
    expect(page).not.toMatch(/Free introductory assessment/i);
    expect(page).not.toMatch(/A free psychological self-assessment/i);
    expect(page).toContain("SURVEY_FREE_LINE");
  });

  // Both answers passed Jarvis's copy gate (check_copy, 14 Nov): reading grade 5.8.
  it("answers 'Is it free?' with the same line", () => {
    expect(answer("Is it free?")).toBe(`${SURVEY_FREE_LINE} One-time payments, no subscription.`);
  });

  it("promises no coach or paid session that does not exist", () => {
    for (const f of faqs) expect(`${f.question} ${f.answer}`).not.toMatch(/coach|sessions/i);
  });

  it("claims no machine learning: scoring follows fixed rules", () => {
    for (const f of faqs) expect(f.answer).not.toMatch(/machine.learning/i);
    expect(answer("Is it based on science?")).toMatch(/fixed rules across 21 measured dimensions/);
  });

  it("tells AI assistants the same (llms.txt)", async () => {
    const text = await (await llmsTxt()).text();
    expect(text).toContain(SURVEY_FREE_LINE);
  });
});
