/**
 * Mira's one follow-up question after AI.1 and AI.2 (Survey Spec v1.4, L16; AI Prompt · Final, §2
 * and §9). Not scored and not used in the report: it shows us what brings people here and what
 * they hope for, in their words.
 *
 * Safety first (§10): an answer that mentions self-harm or suicide never reaches the model; the
 * person is pointed to a support line for their country instead. When the model asks nothing (its
 * prompt tells it to, for abuse or feeling unsafe), the same fixed support text is shown, never
 * the model's own words. Anything else that fails the checks is asked once more, then dropped:
 * the survey moves on without a follow-up.
 */
import { isCrisisMessage } from "@features/mira/content/crisis-words";
import { crisisFor } from "@features/mira/server/crisis";
import { askOnce } from "@features/mira/server/model";
import { checkRateLimit } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export type FollowUpItem = "AI.1" | "AI.2";
export type FollowUp = { kind: "question" | "support"; text: string };

/** The model and settings Sanjin tested the prompts on (AI Prompt · Final §2). */
export const FOLLOW_UP_MODEL = "claude-sonnet-4-6";
const TEMPERATURE = 0.3;
const MAX_TOKENS = 100;
const TIMEOUT_MS = 8_000;
/** "Under 30 words in total" (§9). */
const MAX_WORDS = 30;
/**
 * Everyone's follow-up model calls together, per UTC day, retries included: two calls per survey
 * at most, so this is about 200 surveys a day. Past it the survey moves on without Mira, as when
 * the model is down, so nobody can spend the AI budget by repeating the request.
 */
export const FOLLOW_UP_DAILY_CALLS = 400;
const DAY_MS = 24 * 60 * 60 * 1000;

async function mayCallModel(): Promise<boolean> {
  const { allowed } = await checkRateLimit(`all:${new Date().toISOString().slice(0, 10)}`, {
    bucket: "libido-follow-up-global-day",
    limit: FOLLOW_UP_DAILY_CALLS,
    windowMs: DAY_MS,
  });
  if (!allowed) logger.warn("libido-blueprint: the follow-up's daily model calls are used up");
  return allowed;
}

/** §9, word for word: sent as the system prompt, with the person's answer as the message. */
export const FOLLOW_UP_PROMPTS: Readonly<Record<FollowUpItem, string>> = {
  "AI.1": `You are Mira, LoveIQ's AI. The user has just answered: "What made you take this test now, and how is your desire affecting you?" Ask exactly one follow-up.
Goal: find out what they fear will happen if nothing changes, so we learn what it costs them, in their words.
Write two sentences:
1. One warm, empathetic sentence about how this feels. Do not repeat or summarise their answer.
2. One open question about the consequence if nothing changes, for them or for their relationship.
Rules:
* Under 30 words in total. Plain, everyday words.
* No advice, no diagnosis, no reassurance that it will be fine.
* If they have no partner, ask about them, not "the two of you".
* If they say it isn't a problem: ask what made them want to check anyway.
* If the answer mentions abuse, self-harm or feeling unsafe: ask nothing and tell the user to get in touch with a support line or a professional.
Example: "That sounds heavy to carry, and it makes sense that it's on your mind. If nothing changes, where do you worry this leads?"`,
  "AI.2": `You are Mira, LoveIQ's AI. The user has just answered: "If one thing about your desire could be different, what would it be?" Ask exactly one follow-up.
Goal: find out what would be different for them if that change happened, so we learn what success looks like to them, in their words.
Write two sentences:
1. One warm, empathetic sentence about what they wish for. Do not repeat or summarise their answer.
2. One open question about what would be different for them, or for their relationship, if it changed.
Rules:
* Under 30 words in total. Plain, everyday words.
* No advice, no diagnosis, no promise that it will change.
* If they have no partner, ask about them, not "the two of you".
* If they are unsure what they want: ask what a good week with their desire would look like.
* If they say nothing needs to change: ask what keeps their desire the way they like it.
* If the answer mentions abuse, self-harm or feeling unsafe: ask nothing and tell the user to get in touch with a support line or a professional.
Example: "That makes a lot of sense to wish for, and it's worth taking seriously. If that changed, what would be different for you?"`,
};

/** The fixed words when Mira asks nothing: a support line for the person's country, and a professional. */
export function supportText(country: string | null): string {
  const place = crisisFor(country);
  const line = place.lines.find((l) => l.type === "crisis") ?? place.lines[0];
  const reach = line
    ? [line.name, line.phone ?? line.text ?? line.url].filter(Boolean).join(", ")
    : "";
  return reach
    ? `Thank you for telling us. If you feel unsafe or think you might hurt yourself, please reach out now: ${reach}. A doctor or therapist can help too.`
    : "Thank you for telling us. If you feel unsafe or think you might hurt yourself, please contact your local emergency number or a doctor now.";
}

/**
 * Mira's checks (§2): plain text, under 30 words, and a question at the end. No question at all
 * means she asked nothing, which her prompt does only for abuse, self-harm or feeling unsafe.
 * null asks again.
 */
export function readFollowUp(raw: string): FollowUp | "nothing_asked" | null {
  const text = raw
    .replace(/[*_#`]/g, "")
    .replace(/^["“”']+|["“”']+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  if (!text.includes("?")) return "nothing_asked";
  if (!text.endsWith("?")) return null;
  if (text.split(" ").length > MAX_WORDS) return null;
  return { kind: "question", text };
}

/** The support words for an answer about self-harm or suicide, which never reaches the model; else null. */
export const crisisSupport = (answer: string, country: string | null): FollowUp | null =>
  isCrisisMessage(answer) ? { kind: "support", text: supportText(country) } : null;

/** Mira's follow-up to one answer, or null when the survey should simply move on. */
export async function followUp(
  item: FollowUpItem,
  answer: string,
  hasPartner: boolean,
  country: string | null
): Promise<FollowUp | null> {
  const support = crisisSupport(answer, country);
  if (support) return support;
  const user = `${answer.trim()}\n\n(They ${hasPartner ? "have" : "don't have"} a partner.)`;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await mayCallModel())) return null;
    const read = readFollowUp(
      await askOnce({
        model: FOLLOW_UP_MODEL,
        system: FOLLOW_UP_PROMPTS[item],
        user,
        maxTokens: MAX_TOKENS,
        temperature: TEMPERATURE,
        timeoutMs: TIMEOUT_MS,
      })
    );
    if (read === "nothing_asked") return { kind: "support", text: supportText(country) };
    if (read) return read;
  }
  return null;
}
