import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs helper, no types
import { legalPageToMarkdown } from "../../../scripts/lib/legal-page-text.mjs";
import { CONSENT_MAX_AGE_MS } from "@features/libido-blueprint/logic/draft";

/**
 * The consent links to this page (Mark's draft of 17 Dec 2026, "proposed update for the Libido
 * Blueprint"), so what it says about the survey has to be what the code does (DPIA §8).
 */
describe("the privacy policy on the Libido Blueprint", () => {
  const text = (
    legalPageToMarkdown(readFileSync("app/privacy-policy/page.tsx", "utf8")) as string
  ).replace(/\s+/g, " ");

  it("covers the company name the consent uses, and health data", () => {
    expect(text).toContain('("LoveIQ", "Applied Psychometrics", "we", "us")');
    expect(text).toContain("including data about your sex life and your health");
  });

  it("says what the AI model gets, scores and answers included (followUp.ts, aiParagraphs.ts)", () => {
    // The draft said "Your multiple-choice answers, scores and report are never sent to an AI model."
    expect(text).not.toContain("are never sent to an AI model");
    expect(text).toContain("It gets that answer and whether you have a partner");
    expect(text).toContain(
      "sentences our system picks from your answers and scores, and your gender"
    );
  });

  it("rests research on consent, which anonymising sex-life answers needs too", () => {
    expect(text).toMatch(
      /anonymous for research and statistics \(section 5a\): Art\. 6\(1\)\(a\) and Art\. 9\(2\)\(a\) GDPR/
    );
  });

  it("says how long a paused draft and the answers stay, and that Slack gets one address in full", () => {
    expect(text).toContain(`continue within ${CONSENT_MAX_AGE_MS / 86_400_000} days`);
    expect(text).toContain("until you ask us to delete");
    expect(text).toContain("State of Desire code");
  });
});
