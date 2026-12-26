/**
 * The AI paragraph on each reason page, "How it shows up for you" (AI Prompt · Final, §2 to §7), with
 * claude-sonnet-4-6 at the settings Sanjin tested: temperature 0.3, at most 300 tokens.
 *
 * Written once the report is unlocked, never before (Fatih's build notes: "the paragraphs are written
 * after paying"), and stored on libido_blueprint_response.ai, so each is written once. The model gets
 * the shared prompt with the reason's shape, then the card aiFacts builds and the sheet's example: no
 * name, no email, no free-text answer, only rows of our own text picked by her results. A paragraph
 * that fails the checks (aiChecks) gets two more tries, each sent the last version and the rules it
 * broke; then our stand-in sentences are stored in its place, "as Sanjin planned". When the model gives
 * nothing three times (down, declining, unset), nothing is stored and a later visit tries again. Until a
 * paragraph exists, the page shows the stand-in.
 *
 * Cost: one call per reason page (at most four a report), retries included under everyone's daily
 * ceiling (REASON_AI_DAILY_CALLS); past it the stand-ins show and a later day writes the paragraphs.
 */
import { aiFacts, type ReasonFacts } from "@features/libido-blueprint/logic/aiFacts";
import { cleanParagraph, paragraphFailures } from "@features/libido-blueprint/logic/aiChecks";
import {
  buildReport,
  engineProfile,
  forSingles,
  type ReportTexts,
} from "@features/libido-blueprint/logic/report";
import { askOnce, isModelConfigured } from "@features/mira/server/model";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { checkCooldown, checkRateLimit } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

import {
  saveReasonParagraphs,
  type StoredAi,
  type StoredParagraph,
  type StoredResponse,
} from "./store";

/** The model and settings Sanjin tested the prompts on (AI Prompt · Final §2). */
export const REASON_AI_MODEL = "claude-sonnet-4-6";
const TEMPERATURE = 0.3;
const MAX_TOKENS = 300;
const TIMEOUT_MS = 20_000;
/** The first try and "two more tries" (Fatih's build notes). */
const TRIES = 3;
/**
 * Everyone's reason-paragraph calls together, per UTC day, retries included. A call costs about
 * $0.005 to $0.008 (some 1,000 tokens in at $3 a million, up to 300 out at $15), so this caps the
 * day near $8: about 250 reports at four pages, more when paragraphs pass on the first try.
 */
export const REASON_AI_DAILY_CALLS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** One writer per report at a time; a report whose paragraphs could not be written waits this long. */
const LOCK_MS = 10 * 60 * 1000;
/** How long the first visit after paying waits for the paragraphs before showing the stand-ins. */
const WAIT_MS = 8_000;

/** AI Prompt · Final §6, word for word: the system prompt for every reason paragraph. */
export const REASON_PROMPT = `You write one short paragraph for a person’s desire report. It takes the answers that matter for this reason and explains in plain words how they all play a part, so the person recognises themselves and finds it true.
{SHAPE}
Proof, link and context come with their connection or meaning; use them as given. Each extra comes with a tone and its connectors. The sentence that brings in an extra must begin with one of its connectors, so the paragraph keeps its rhythm. Heavier: “On top of that”, “What makes it harder is that”, “And”. Explains: “That’s partly because”, “Part of the reason is that”. Lighter: “That said”, “It helps to know that”. Extras always come last, so they never interrupt the steps before them. With two extras, put the heavier one first and the lighter one last, so the paragraph ends on the lighter note and never goes from problem to relief and back to problem.
Write it as one line of thought, where each sentence follows from the one before, never as a list. Mark the main point, usually the conclusion, with one short signpost such as “In short”, “In essence”, “Put simply” or “Interestingly”, at most once in the paragraph. Don’t use the same word more than twice, apart from small words like you, your, and, the; vary the wording. Only link things that come with a connection, a conclusion or a meaning. Never add a cause, a pressure, a feeling or an event of your own. Name things plainly, such as intimacy, sex or desire, never vague words like “it”, “the moment” or “feel like it”.
Compare with most women or most men at most once in the paragraph, where it carries the point, usually in the pattern. Everywhere else, say it in plain words. You may say what the person reported, for example “you mentioned” or “for you, this makes it harder to”, but never “your answers”, “you scored” or the name of a test. Never start more than one sentence with “You mentioned”. Speak to them as “you” and call a partner “your partner”. For a man, say sex drive instead of desire when it means how much he wants sex. Everyday words, short sentences, only full stops and commas, about 50 to 85 words. Return only the paragraph.`;

/** §7, word for word: the three build orders, by page. D10, D11 and D0 bring their own from the sheet. */
export const SHAPES = {
  A: "A · from the answer. Start with what this reason is mostly about for them, beginning with “For you”. Then the trigger and how strongly. Then the proof. Then the pattern, followed by the conclusion given, with the same meaning. Then the extras.",
  B: "B · from the moment. Start with the proof, told as a moment of intimacy the person will recognise. Then the trigger and how strongly. Then the pattern, followed by the conclusion given. Then the extras. Do not start with “For you, it’s mostly about”.",
  C: "C · from what they notice. Start with the pattern, what the person may have noticed about their desire. Then explain why, with the trigger and the proof. Then the conclusion given. Then the extras. Do not start with “For you, it’s mostly about”.",
} as const;

/** The system prompt for one reason page, or null when its shape isn't loaded. */
export function systemPrompt(f: ReasonFacts): string | null {
  const shape = f.shape === "S" || f.shape === "D0" ? f.shapeText : SHAPES[f.shape];
  if (!shape) return null;
  // The prompt asks for “your partner”, which the checks refuse for a reader who has none.
  const prompt = REASON_PROMPT.replace("{SHAPE}", shape);
  return f.partner ? prompt : forSingles(prompt);
}

/** §2 "Message": the card, then the example for this reason and shape. */
const userMessage = (f: ReasonFacts): string => `${f.card}\n\nExample:\n${f.example ?? ""}`;

/** What a new try adds: the last version and the rules it broke. The same request again fails the same way. */
const mend = (text: string, failed: string[]): string =>
  `\n\nYour last version:\n${text}\n\nIt broke these rules:\n${failed.map((r) => `- ${r}`).join("\n")}\nWrite it again so that it keeps every rule, in about 70 words.`;

async function mayCallModel(): Promise<boolean> {
  const { allowed } = await checkRateLimit(`all:${new Date().toISOString().slice(0, 10)}`, {
    bucket: "libido-reason-ai-global-day",
    limit: REASON_AI_DAILY_CALLS,
    windowMs: DAY_MS,
  });
  if (!allowed)
    logger.warn("libido-blueprint: the reason paragraphs' daily model calls are used up");
  return allowed;
}

/** One reason page's paragraph: the model's, our stand-in after three failed checks, or null to try again later. */
async function writeParagraph(f: ReasonFacts): Promise<StoredParagraph | null> {
  const system = systemPrompt(f);
  if (!f.complete || !system) return null;
  const message = userMessage(f);
  let user = message;
  let attempts = 0;
  let wrote = false;
  while (attempts < TRIES) {
    if (!(await mayCallModel())) return null;
    attempts++;
    const text = cleanParagraph(
      await askOnce({
        model: REASON_AI_MODEL,
        system,
        user,
        maxTokens: MAX_TOKENS,
        temperature: TEMPERATURE,
        timeoutMs: TIMEOUT_MS,
      }),
      f.closing
    );
    if (!text) continue;
    wrote = true;
    const failed = paragraphFailures(text, f);
    const at = new Date().toISOString();
    if (!failed.length) return { text, source: "ai", attempts, model: REASON_AI_MODEL, at };
    // The rules it broke, never a character of the paragraph: it is about her sex life. Only the
    // word count stays ("45 to 95 words (99)"), which says which way the length missed.
    const rules = failed.map((r) => (/^45 to \d+ words/.test(r) ? r : r.split(/[:(]/)[0]!.trim()));
    logger.info(
      { reason: f.code, shape: f.shape, attempt: attempts, rules },
      "libido-blueprint: an AI paragraph failed the checks"
    );
    user = message + mend(text, failed);
  }
  return wrote
    ? {
        text: f.standIn,
        source: "stand-in",
        attempts,
        model: REASON_AI_MODEL,
        at: new Date().toISOString(),
      }
    : null;
}

const factsFor = (stored: Pick<StoredResponse, "answers" | "result">, texts: ReportTexts) => {
  const profile = engineProfile(stored.answers, stored.result);
  return aiFacts(profile, buildReport(profile, texts), texts);
};
const missing = (facts: ReasonFacts[], ai: StoredAi | null) =>
  facts.filter((f) => f.complete && !ai?.[f.code]);

/**
 * Writes the paragraphs an unlocked report is missing and stores them; returns what is stored now.
 * Nothing before payment, nothing while another writer holds the report, and it never throws.
 */
export async function writeReasonParagraphs(
  stored: StoredResponse,
  texts: ReportTexts
): Promise<StoredAi | null> {
  if (!stored.unlocked_at || !isModelConfigured()) return stored.ai;
  try {
    const todo = missing(factsFor(stored, texts), stored.ai);
    if (!todo.length) return stored.ai;
    if (!(await checkCooldown(stored.id, "libido-reason-ai", LOCK_MS)).allowed) return stored.ai;
    const written = await Promise.all(todo.map(writeParagraph));
    const fresh = Object.fromEntries(
      todo.flatMap((f, i) => (written[i] ? [[f.code, written[i]]] : []))
    ) as StoredAi;
    if (!Object.keys(fresh).length) return stored.ai;
    const ai: StoredAi = { ...stored.ai, ...fresh };
    await saveReasonParagraphs(stored.id, ai);
    return ai;
  } catch (err) {
    logger.error({ err }, "libido-blueprint: the reason paragraphs were not written");
    return stored.ai;
  }
}

/**
 * For the report page: the stored paragraphs, and on an unlocked report still missing some, those
 * written within a short wait. The writing goes on after the page is sent; a later visit shows it.
 */
export async function reasonParagraphs(
  stored: StoredResponse,
  texts: ReportTexts
): Promise<StoredAi | null> {
  if (!stored.unlocked_at || !isModelConfigured()) return stored.ai;
  if (!missing(factsFor(stored, texts), stored.ai).length) return stored.ai;
  const job = writeReasonParagraphs(stored, texts);
  scheduleAfterResponse("libido-blueprint-reason-paragraphs", async () => {
    await job;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<StoredAi | null>((resolve) => {
    timer = setTimeout(() => resolve(stored.ai), WAIT_MS);
  });
  try {
    return await Promise.race([job, wait]);
  } finally {
    clearTimeout(timer);
  }
}
