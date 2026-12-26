import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs helper, no types
import { legalPageToMarkdown } from "../../../scripts/lib/legal-page-text.mjs";
import { CONSENT_MAX_AGE_MS } from "@features/libido-blueprint/logic/draft";
import { ITEMS } from "@features/libido-blueprint/logic/items";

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

  it("says what the answers outside the report are for (Mark, 25 Dec 2026, S12: not at the questions)", () => {
    // What the policy names in brackets: the change (END.6, and how much it matters, END.7), the help
    // (END.1) and the survey itself (END.3). A new closing question needs its words there too.
    expect(ITEMS.filter((i) => i.part === "closing").map((i) => i.id)).toEqual([
      "END.6",
      "END.7",
      "END.1",
      "END.3",
    ]);
    expect(text.replaceAll("&apos;", "'")).toContain(
      "Two kinds of answers aren't used for your result or your report: what you write in your own words, and the closing questions (what you'd like to change, which help you'd want, and how you liked the survey). They help us understand what brings people here and decide what to build next."
    );
  });

  it("rests research on the research law, and says nobody is asked first (Mark, 23 Dec 2026, M13)", () => {
    // The consent screen doesn't mention research, so the policy can't call it consent.
    expect(text).toMatch(
      /anonymous for research and statistics \(section 5a\): Art\. 6\(1\)\(f\) GDPR \(.*?\) and Art\. 9\(2\)\(j\) GDPR with § 27 BDSG/
    );
    expect(text).toMatch(/We don(&apos;|')t ask for your consent for this\. German law allows it/);
    expect(text).toMatch(/You can say no at any time by writing to/);
  });

  it("says who looks for a therapist, and what they and a therapist get (therapistRequest.ts)", () => {
    expect(text).toContain("help finding a therapist");
    expect(text).toContain("your name and email address go to that private channel");
    expect(text).toContain("A therapist gets nothing about you unless you agree first");
  });

  it("says what the recordings leave out (stopClarity, and the report's mask)", () => {
    expect(text).toContain("The recordings leave out the questions, your answers, your name");
    expect(text).toMatch(
      /Microsoft Clarity records the layout of your report .*?, but not its words/
    );
  });

  it("says the tools wait for a yes on the company's site (whenAnalyticsAllowed, confirm.ts)", () => {
    expect(text).toContain(
      "our survey about sexual desire, on our website appliedpsychometrics.org"
    );
    expect(text).toContain(
      "Google Analytics, PostHog and Microsoft Clarity load only after you say yes to analytics in the cookie banner"
    );
    expect(text).toMatch(/after that yes, our server tells Google Analytics and PostHog/);
    // ReportStories' last page, and clearDeclinedCookies.
    expect(text).toContain("before the first question, on the last page of your report");
    expect(text).toContain("we remove what they kept in your browser");
    expect(text).toMatch(/The tag isn(&apos;|')t used on the Libido Blueprint/);
  });

  it("keeps our own counts from the analytics tools: PostHog's copy of our database gets no Libido table", () => {
    expect(text).toContain("is not shared with any of the recipients above");
    expect(text).toContain("We count some things ourselves, whatever you choose");
    // proxy.ts sets __Host-liq_vid after a yes, for a year.
    expect(text).toContain("After a yes, a cookie of ours with a random ID links your visits");
    const sql = readdirSync("supabase/migrations")
      .filter((f) => f.includes("libido_blueprint"))
      .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"))
      .join("\n");
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]!);
    expect(tables).toContain("libido_blueprint_step");
    // Production gives PostHog's role every new table; each one's migration has to take it back.
    const closed = [...sql.matchAll(/REVOKE ALL ON ([^;]+) FROM posthog_readonly/g)]
      .map((m) => m[1]!)
      .join();
    for (const table of tables) expect(closed).toMatch(new RegExp(`public\\.${table}\\b`));
  });

  it("says how long a paused draft and the answers stay, and that Slack gets one address in full", () => {
    expect(text).toContain(`continue within ${CONSENT_MAX_AGE_MS / 86_400_000} days`);
    expect(text).toContain("until you ask us to delete");
    expect(text).toContain("State of Desire code");
  });
});
