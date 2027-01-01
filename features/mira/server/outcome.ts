import miraConfig from "@features/mira/content/mira-config.json";
import { MVP_ONLY } from "./config";
import { parseReply, type CitedSource } from "./safety";

/**
 * What a person sees of the model's answer, decided once for the web chat and WhatsApp: her words,
 * or one of Sanjin's fixed messages when a stop rail fired, they are under 18, or she declined.
 */
export type Outcome = {
  reply: string;
  /** Her own words, not a fixed message. */
  hers: boolean;
  sources: CitedSource[];
  crisis: boolean;
  refused: boolean;
  /** The question-9 check-in's support lines, not a crisis (HAB-11). */
  support: boolean;
  minor: boolean;
  ask: string | null;
  goal: string | null;
  refer: boolean;
  topic: string | null;
};

export function outcomeOf(
  result: { text: string; refused: boolean },
  known: Parameters<typeof parseReply>[1]
): Outcome {
  const out = result.refused ? null : parseReply(result.text, known);
  const fixed = {
    hers: false,
    sources: [],
    crisis: false,
    refused: false,
    support: false,
    minor: Boolean(out?.minor),
    ask: null,
    goal: null,
    refer: Boolean(out?.refer),
    topic: out?.topic ?? null,
  };
  // A stop rail fired and the reply held nothing else (the token, perhaps a Sources line): the
  // fixed message, so the support lines still show.
  if (out?.crisis && !out.text) return { ...fixed, reply: miraConfig.crisisMessage, crisis: true };
  // Sanjin's message G, whatever the model wrote.
  if (out?.minor && !out.crisis) return { ...fixed, reply: miraConfig.minorMessage };
  // Declined or empty: a neutral line, with the support lines in case something happened.
  if (!out?.text) return { ...fixed, reply: miraConfig.refusalMessage, refused: true };
  return {
    ...fixed,
    hers: true,
    reply: out.text,
    sources: out.sources,
    crisis: out.crisis,
    support: out.support,
    ask: out.ask,
    // parseReply never offers one beside a crisis or an under-18 stop; the MVP hides goals.
    goal: MVP_ONLY ? null : (out.goal ?? null),
  };
}
