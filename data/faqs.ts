import { SURVEY_FREE_LINE } from "@features/landing/logic/freeClaims";

export interface Faq {
  question: string;
  answer: string;
}

/**
 * Single source of truth for the homepage FAQ.
 *
 * Rendered by features/landing/ui/white/WFAQ.tsx AND emitted as FAQPage JSON-LD
 * on the homepage (app/page.tsx). Sharing one array keeps the structured data
 * byte-for-byte identical to the visible content, which Google's structured-data
 * policy requires (FAQ rich results are rejected/penalized when the markup does
 * not match what users see). Edit here only.
 */
export const faqs: Faq[] = [
  {
    question: "What exactly does LoveIQ do?",
    answer:
      "LoveIQ analyzes how you think, feel, communicate, and relate. It translates your responses into a personalized archetype profile and relationship intelligence report that highlights patterns, strengths, challenges, and compatibility dynamics.",
  },
  {
    question: "How is my data used and protected?",
    // Not "in aggregated and anonymized form": PostHog keeps answers per person under their
    // email (useSubmitSurvey's identify; ROPA's PostHog row), and single recordings are
    // reviewed to fix the survey (app/api/cron/ux-review).
    // Not "You can delete or export": that is a request to us (privacy policy §10, the admin's
    // data-subject route), there is no button for it. "We never use" as the privacy policy's
    // §6 words it. 16 Dec 2026.
    answer:
      "Your data is encrypted, private, and never sold. Responses are used to generate your results and to improve the quality of our service. We never use them to train public or third-party AI models. You can ask us to delete or export your data at any time.",
  },
  {
    question: "What kind of results will I receive?",
    answer:
      "Your results will include core archetype, other archetype match scores, attachment style, communication style, risk orientation, strengths and challenges, practical insights and much more. The report is designed to feel both emotionally resonant and scientifically grounded.",
  },
  {
    question: "Who is this for?",
    answer:
      "LoveIQ is for anyone seeking deeper clarity about their sexuality and relationship patterns. It is especially relevant for people who value self-awareness, emotional intelligence, and personal growth.",
  },
  {
    question: "Is it based on science?",
    // No machine learning: scoring follows fixed rules (data/scoring-config.ts). Free claims,
    // 14 Nov (Marcus: no claims we can't deliver on); the dimension count is held to the
    // config by home-schema-counts.test.ts's rule.
    answer:
      "Yes. LoveIQ builds on research in relationship psychology, attachment, personality and behavior. Your answers are scored by fixed rules across 21 measured dimensions.",
  },
  {
    question: "How accurate are the insights?",
    // No "many users report …": a claim about what readers say names its source (FAQ check,
    // 15 Dec 2026), so the answer ends on how to read a result instead. Plain words for the
    // house reading level (grade 7; it read at grade 10), 16 Dec 2026.
    answer:
      "It depends on how clearly and honestly you answer. Your answers are scored across many dimensions, which goes further than a casual personality quiz. Your results can't show all of who you are, so treat them as a starting point, not the final word.",
  },
  {
    question: "Is it anonymous?",
    // Not "only an email address": the survey also asks for a name, though any name will do
    // (data/survey-data.ts 00001; Survey 2.0's details screen says the same). 15 Dec 2026.
    // "Partly", not "It can be": a nickname and an anonymous email still leave the IP address,
    // which survey drafts, survey steps and report views keep (survey_partial_save.client_ip,
    // survey_behavior_event.client_ip, report_session.ip_address). 16 Dec 2026.
    answer:
      "Partly. We ask for a name to use in your report and an email address to send it to. A nickname and an anonymous email are fine. We also keep the IP address you visit from.",
  },
  // "Can I talk to a professional or coach through the app?" is gone (14 Nov): it promised
  // paid sessions that do not exist. Bring it back with the offer, not before.
  {
    question: "Is it free?",
    answer: `${SURVEY_FREE_LINE} One-time payments, no subscription.`,
  },
  {
    question: "How long does the first assessment take?",
    answer:
      "Most users complete the initial assessment in 15 minutes. It is mobile-friendly, intuitive, and can be paused and resumed at any time.",
  },
  {
    question: "Can I save progress, revisit results, or share with a partner?",
    // No "magic link" for progress: the survey keeps it in the browser (localStorage), and the
    // reminder email's link is the bare /survey (app/api/cron/survey-paused). The emailed link
    // is the report's. Sharing is the report's Share button (two people). 16 Dec 2026.
    answer:
      "Yes. Your progress is saved in your browser, so you can pick up where you left off. We email you a link to your results, so you can come back to them or share them with a partner. You don't need an account.",
  },
];
