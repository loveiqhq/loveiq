import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs helper, no types
import { legalPageToMarkdown } from "../../../scripts/lib/legal-page-text.mjs";
import { CONSENT_MAX_AGE_MS } from "@features/libido-blueprint/logic/draft";
import { HELD_BACK_COOKIE } from "@features/libido-blueprint/logic/heldBack";
import { ITEMS } from "@features/libido-blueprint/logic/items";
import { FOLLOW_UPS } from "@features/libido-blueprint/logic/journey";
import { LINK_COOKIE_MAX_AGE } from "@features/mira/email-link";

/**
 * The consent links to this page (Mark's draft of 17 Dec 2026, "proposed update for the Libido
 * Blueprint"), so what it says about the survey has to be what the code does (DPIA §8).
 */
describe("the privacy policy on the Libido Blueprint", () => {
  const text = (legalPageToMarkdown(readFileSync("app/privacy-policy/page.tsx", "utf8")) as string)
    .replace(/\s+/g, " ")
    .replaceAll("&apos;", "'");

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
    expect(text).toContain(
      "Two kinds of answers aren't used for your result or your report: what you write in your own words, and the closing questions (what you'd like to change, which help you'd want, and how you liked the survey). They help us understand what brings people here and decide what to build next."
    );
  });

  it("rests research on the research law, and says nobody is asked first (Mark, 23 Dec 2026, M13)", () => {
    // The consent screen doesn't mention research, so the policy can't call it consent.
    expect(text).toMatch(
      /anonymous for research and statistics \(section 5a\): Art\. 6\(1\)\(f\) GDPR \(.*?\) and Art\. 9\(2\)\(j\) GDPR with § 27 BDSG/
    );
    expect(text).toMatch(/We don't ask for your consent for this\. German law allows it/);
    expect(text).toMatch(/You can say no at any time by writing to/);
  });

  it("says who looks for a therapist, and what they and a therapist get (therapistRequest.ts)", () => {
    expect(text).toContain("help finding a therapist");
    expect(text).toContain("your name and email address go to that private channel");
    expect(text).toContain("A therapist gets nothing about you unless you agree first");
  });

  it("says what PostHog sees of the test, and that the two others don't (Eman, 27 Dec 2026)", () => {
    // LibidoBlueprintSurvey masks nothing for PostHog but the typed words, and names the visitor at the end.
    expect(text).toContain(
      "PostHog records what you see and tap in the survey and your report: the questions, the answers you tap, Mira's follow-up questions and your report. That includes what they say about your sex life and your mood. The recordings don't show the words you type, but Mira's follow-up question may repeat some of them. If you write about self-harm, abuse or feeling unsafe, Mira shows you support lines instead, and PostHog records that too."
    );
    // The named events: the screens a visitor saw, Mira's support words among them.
    expect(text).toContain("Its list of what you tapped and saw stays until you ask us to delete");
    // identify, and alias for the report's reader (reportReader), whoever that is.
    expect(text).toContain(
      "When you finish the survey, PostHog links the recording to your email address. It can link later visits to your report to that address too, even if someone else opens its link."
    );
    expect(text).toContain("Art. 6(1)(a) and, for your answers, Art. 9(2)(a) GDPR");
    // stopClarity, and the report's mask.
    expect(text).toContain(
      "Google Analytics and Microsoft Clarity don't get your answers. Clarity records the layout of your report, the shapes of its charts included, and where you tap and scroll, but not its words."
    );
    // data-subject.ts reminds whoever deletes a person.
    expect(text).toContain("When you do, we also delete what PostHog holds about you");
  });

  it("says the same as the cookie banner that asks for the yes", () => {
    const banner = readFileSync("shared/ui/consent/ConsentBanner.tsx", "utf8");
    // Before the yes: that it covers the mood too, and whose answers they are (Art. 9 GDPR).
    expect(banner).toContain(
      "PostHog also records the answers you tap, even about your sex life and mood, with your email address."
    );
    expect(banner).toContain("the answers you tap and your report, including what they say");
    expect(banner).toContain(
      "Whatever you choose here, PostHog also keeps a copy of our database for us, your answers included."
    );
    expect(banner).toContain("links them to the email address you give us");
    // Mira's reply says something about them too: her question, or her words on self-harm or abuse.
    expect(banner).toContain(
      "The recordings don't show the words you type, but they do show the reply you get."
    );
  });

  it("says that PostHog records the survey and the report whatever the cookie choice (recordingAllowed), on what ground, and how to object", () => {
    // The consent before the first question doesn't name PostHog (LibidoConsent), so it can't be the
    // ground. Whoever only opens a report's link is asked nothing either.
    expect(text).toContain(
      "The survey, your report, the page after the payment and the one where you tell us what held you back are the exception: PostHog records them whatever you chose in the banner. If someone sends you the link to their report, PostHog records your visit too, with that report. Our legal bases are our legitimate interest in seeing how the survey and the report are used, so we can improve them (Art. 6(1)(f) GDPR) and, for answers about your sex life or your health, Art. 9(2)(j) GDPR with § 27 BDSG. You may object at any time under Art. 21 GDPR, using the contact details in section 1."
    );
    expect(text).not.toMatch(/consent you give before the first question|you agree to that before/);
    // disable_persistence.
    expect(text).toContain("PostHog then keeps nothing on your device");
    // proxy.ts sets it, httpOnly.
    expect(text).toContain(
      `If you tap an answer in one of our emails, a third cookie ( ${HELD_BACK_COOKIE} ) keeps that answer until we have it, for an hour at most. Scripts on the page can't read it.`
    );
    expect(LINK_COOKIE_MAX_AGE).toBe(60 * 60);
    // No switch per person: the next visit to the report is recorded like the first.
    expect(text).toContain(
      "If you object to PostHog's recording, we delete what PostHog holds about you. It would record your next visit to your report again, so we can delete your answers and your report too, if you want that."
    );
    // And whoever stops before the email can't be found.
    expect(text).toContain(
      "If you stopped before giving your email address, that list doesn't show who you are, so we can't find it for you."
    );
    expect(text).toContain(
      "if you enter an age under 18, it ends and your answers don't reach our database. PostHog has what you tapped until then, without your name or email address (section 7.4)."
    );
  });

  it("says who gets the follow-up emails, how many at most, what stops them and what we keep of them", () => {
    const after = (when: "survey" | "payment") =>
      Object.values(FOLLOW_UPS)
        .filter((rule) => rule.after === when)
        .map((rule) => rule.hours);
    expect([after("survey").length, after("payment").length]).toEqual([8, 4]);
    expect(Math.max(...after("survey"), ...after("payment"))).toBe(7 * 24);
    expect(text).toContain(
      "We also send you emails about the report and the survey: up to eight in the week after the survey, and up to four in the week after you buy the full report, the last of them asking for a review. They come whether or not you switch on hints and insights. Once you buy it, the offers stop. Every one of these emails has a link that stops them all. They don't say what you answered or what your report found."
    );
    // Nobody is asked for a yes to them, so the policy names the ground and how to object.
    expect(text).toContain(
      "Emails about your Libido Blueprint report, with offers and a request for a review: Art. 6(1)(f) GDPR (legitimate interest in telling you what the full report holds and in hearing how it was). You can stop them at any time with the link in each, or object under Art. 21 GDPR using the contact details in section 1."
    );
    expect(text).toContain(
      "Marketing communications: Art. 6(1)(a) GDPR (consent), except the emails about your Libido Blueprint report below"
    );
    expect(text).toContain("Which emails we sent you, and whether you opened or clicked them");
    // The last one's question (kind held_back), and why nobody is asked for a consent to it.
    expect(text).toContain(
      "Your answer, if you tell us what held you back from the Libido Blueprint's full report: Art. 6(1)(f) GDPR (legitimate interest in improving the survey and the report)"
    );
    // LoveIQ's own "why didn't you unlock?" gives its report away. This one gives nothing.
    expect(text).toContain("If you do not unlock your full LoveIQ report, we may email you once");
  });

  it("says the tools wait for a yes on the company's site (whenAnalyticsAllowed, confirm.ts)", () => {
    expect(text).toContain(
      "our survey about sexual desire, on our website appliedpsychometrics.org"
    );
    expect(text).toContain(
      "Google Analytics, PostHog and Microsoft Clarity load only after you say yes to analytics in the cookie banner"
    );
    expect(text).toContain(
      "If you buy the full report, our server tells PostHog, and after a yes to cookies Google Analytics too. If you buy a guide there, it tells both only after that yes. PostHog gets your email address with it."
    );
    // ReportStories' last page, and clearDeclinedCookies.
    expect(text).toContain("before the first question, on the last page of your report");
    expect(text).toContain("we remove what they kept in your browser");
    expect(text).toContain("The tag isn't used on the Libido Blueprint");
  });

  it("names PostHog's copies, which get every Libido table but the licensed wording, and no name", () => {
    expect(text).not.toContain("is not shared with any of the recipients above");
    expect(text).toContain(
      "PostHog also keeps two copies for us: of part of our database, and of our payment records at Stripe. They hold your answers and results, your name and email address, what you ask us for, your payments and how you use our pages. The name you give in the Libido Blueprint's survey stays out of them."
    );
    expect(text).toContain(
      "PostHog gets them whatever you choose in the cookie banner. It stores them in the EU (Frankfurt) and may use them only for us."
    );
    expect(text).toContain(
      "Our legal bases are our legitimate interest in improving our services (Art. 6(1)(f) GDPR) and, for answers about your sex life or your health, Art. 9(2)(j) GDPR with § 27 BDSG."
    );
    expect(text).toContain("We count some things ourselves, whatever you choose");
    // proxy.ts sets __Host-liq_vid after a yes, for a year.
    expect(text).toContain("After a yes, a cookie of ours with a random ID links your visits");
    const sql = readdirSync("supabase/migrations")
      .filter((f) => f.includes("libido_blueprint"))
      .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"))
      .join("\n");
    // Production gives PostHog's role every new table. The questionnaires' wording isn't ours to pass on.
    expect(
      [...sql.matchAll(/REVOKE ALL ON ([^;]+) FROM posthog_readonly/g)].map((m) => m[1])
    ).toEqual(["public.libido_blueprint_text", "public.libido_blueprint_contact"]);
    // LibidoDetails says of the name: "Only used in our emails."
    const [, columns] =
      /GRANT SELECT \(([^)]+)\) ON public\.libido_blueprint_contact TO posthog_readonly/.exec(
        sql.replace(/\s+/g, " ")
      )!;
    expect(columns).toContain("email");
    expect(columns).not.toMatch(/\bname\b/);
  });

  it("says how long a paused draft and the answers stay, and that Slack gets one address in full", () => {
    expect(text).toContain(`continue within ${CONSENT_MAX_AGE_MS / 86_400_000} days`);
    expect(text).toContain("until you ask us to delete");
    // askMarkForCode: today for every tick, later only where the code's own email can't go.
    expect(text).toContain(
      "If you ask for a State of Desire code in the Libido Blueprint, we email it to you. If one of us has to send it by hand, your email address goes to the team in Slack in full."
    );
  });
});
