/**
 * Mira's instructions from a coach's settings (coach studio). With the settings in code
 * (defaults.ts) the result is, word for word, the instructions Mira read before the studio
 * (tests/coach-config.test.ts holds their fingerprint). Identical for everyone, so the provider
 * caches it; the person's own context follows it (server/prompt.ts personalInstructions).
 */
import { GUIDE_PRACTICES, SKIP_IT } from "../content/guide";
import { renderCards } from "../server/cards";
import type { CoachConfig, CoachExample, CoachQuestion } from "./schema";

type IntakeLine = Pick<CoachQuestion, "id" | "question" | "options" | "instruction">;

/** Sanjin's intake questions, as the model needs them: wording, answers and when to ask. */
export function renderIntake(questions: IntakeLine[]): string {
  return questions
    .map((q) => {
      const answers = q.options?.length ? ` Answers: ${q.options.join(" · ")}.` : "";
      const when = q.instruction ? ` When: ${q.instruction}.` : "";
      return `- [${q.id}] ${q.question}${answers}${when}`;
    })
    .join("\n");
}

/**
 * The guide's practices as /mira/guide writes them (steps, why, the touch rule), so Mira can give
 * the steps when asked. The intros stay out: their LoveIQ figures are not on her evidence cards.
 */
export function renderGuide(practices = GUIDE_PRACTICES): string {
  return practices
    .map((p) =>
      [
        `Practice ${p.number}: ${p.name} (${p.time}; best for: ${p.bestFor}; loveiq.org/mira/guide#practice-${p.number})`,
        ...p.steps.map((s, i) => `${i + 1}. ${s}`),
        ...p.after,
        `Why it works: ${p.why} ${SKIP_IT}`,
      ].join("\n")
    )
    .join("\n\n");
}

/**
 * Example conversations as Mira reads them (board 09, "Example conversations"): the active ones,
 * a positive one as what to do and why, a negative one as "Never do this".
 */
export function renderExamples(examples: CoachExample[]): string {
  return examples
    .filter((e) => e.active)
    .map((e) =>
      e.kind === "negative"
        ? `- Never do this: ${e.lead}. ` + [e.rationale, e.instruction].filter(Boolean).join(" ")
        : `- ${e.lead}: ` + [e.instruction, e.rationale].filter(Boolean).join(" ")
    )
    .join("\n");
}

const LONGEST = /never more than \d+/;

/** Board 09's "Longest reply" in the length rule; added as a line when the rule was reworded. */
export function withLongestReply(body: string, words: number): string {
  return LONGEST.test(body)
    ? body.replace(LONGEST, `never more than ${words}`)
    : `${body}\n- Never write more than ${words} words.`;
}

/** The instruction sections in order, under the title. */
export function renderInstructions(cfg: CoachConfig): string {
  const sections = cfg.instructions.sections.map((s) => {
    const body =
      s.generated === "examples"
        ? renderExamples(cfg.examples)
        : s.heading === "Length and format"
          ? withLongestReply(s.body, cfg.model.longestReply)
          : s.body;
    return `## ${s.heading}\n\n${body}`;
  });
  return [cfg.instructions.title, ...sections].join("\n\n");
}

/**
 * The cached part of Mira's instructions: the sections, then the intake questions, the guide's
 * practices, the markers the app reads (goalOffer: the goal marker's line, empty while goals are
 * hidden) and the active evidence cards.
 */
export function composeStable(cfg: CoachConfig, opts: { goalOffer: string }): string {
  return `${renderInstructions(cfg)}

INTAKE QUESTIONS
The app invites the person to these right after your first reply (the invitation and their answer are in the conversation). Ask them one per message, in your own words.

${renderIntake(cfg.questions)}

THE GUIDE'S PRACTICES
The body confidence guide is public, so these are not part of your instructions: when someone asks how to do a practice, give its steps as written here, as a short list.

${renderGuide()}

MARKERS FOR THE APP
The app reads these markers and removes them before the person sees your reply. Put each on its own line at the very end, after the Sources line, and never add one to a crisis reply.
- When your message asks one of the intake questions, add its marker, such as [[ASK:onset]], with the id in square brackets above. The app then shows that question's answers as buttons. One per message, and only for these questions.
- When your reply suggests a therapist, a doctor or another health professional (rails 11 and 12, or a medical review alongside coaching), add [[REFER]].
- When the person says or clearly shows that they are under 18 now (not when they talk about their past), add [[MINOR]] (rail 15), and put it first: on its own line at the very start of your reply, before anything else. It is the one marker that also goes in a crisis reply.${opts.goalOffer}

EVIDENCE CARDS
These are the only research sources you may draw on. Cite a card by its id in your Sources line.

${renderCards(cfg.sources.filter((s) => s.active))}`;
}
