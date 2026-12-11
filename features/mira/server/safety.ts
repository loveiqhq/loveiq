import miraConfig from "../content/mira-config.json";
import { cardById, type EvidenceCard } from "./cards";

/**
 * Two safety nets around the model, both deterministic.
 *
 * 1. CRISIS BEFORE THE MODEL. A message that plainly says the person may harm themselves gets a
 *    fixed, caring answer and the crisis panel, with no model call: a stop rail must never
 *    depend on a model reading it right (Sanjin's rails 13 to 15: stop coaching, give support
 *    lines). The list is deliberately narrow; subtler cases are the model's job (next point).
 * 2. CRISIS AFTER THE MODEL. Mira's instructions make her end a reply with the token [[CRISIS]]
 *    when a stop rail fires. The token never reaches the screen; it opens the crisis panel.
 *
 * Also here: the "Sources: [C17] [C20]" line Mira ends a reply with when she used evidence
 * cards. It becomes the source tags under her answer, linked to each paper's public page. And
 * the markers her instructions ask for (prompt.ts, "MARKERS FOR THE APP"): [[ASK:id]] when she
 * asks an intake question (its answers become buttons), [[REFER]] when she suggests a therapist
 * or doctor, [[TOPIC:id]] on a new chat's first reply, and [[MINOR]] when the person says they
 * are under 18 (rail 15; the chat route then stops for good, server/minor.ts). Any [[…]] marker
 * is removed, known or not, so none can reach the screen.
 */

// The crisis words live in content/crisis-words.ts, free of server code, so the guide's scripted
// Mira preview stops on the same words in the browser.
export { isCrisisMessage } from "../content/crisis-words";

export const CRISIS_TOKEN = "[[CRISIS]]";

export type CitedSource = { id: string; label: string; link: string | null };

export type ParsedReply = {
  text: string;
  crisis: boolean;
  sources: CitedSource[];
  /** The intake question the reply asks (an id from mira-config.json), if marked. */
  ask: string | null;
  /** The reply suggests a therapist, doctor or other professional. */
  refer: boolean;
  /** A new chat's topic (an id from mira-config.json's topics), if marked. */
  topic: string | null;
  /** The person said or clearly showed they are under 18 (rail 15). */
  minor: boolean;
  /**
   * Show the support lines without a crisis ([[SUPPORT]]): the check-in after a mood check's
   * question 9 (prompt.ts). Never beside [[CRISIS]] or [[MINOR]]; not counted as crisis_shown
   * (round-2 audit HAB-11).
   */
  support: boolean;
  /** A small goal Mira offers ([[GOAL:…]]), shown as "Add as a goal"; absent when none. */
  goal?: string;
};

/**
 * Challenges & goals (22 Nov 2026): [[GOAL:the step]] on a reply that offers one, in at most
 * GOAL_MAX_CHARS. Read on its own, as its text is longer than the other markers may be, and
 * removed whatever its length; a longer one is dropped rather than cut.
 */
const GOAL_MARKER = /\[\[\s*goal\s*:([^[\]\n]*)\]\]/gi;
export const GOAL_MAX_CHARS = 80;

const INTAKE_IDS = new Set(miraConfig.intakeQuestions.map((q) => q.id));
const TOPIC_IDS = new Set(miraConfig.topics.map((t) => t.id));
/** Any [[…]] marker; its inside ("CRISIS", "ASK:onset") is read by markerOf. */
const MARKER = /\[\[([^[\]\n]{1,40})\]\]/g;

/** "ASK : Onset " → ["ASK", "onset"]; spaces and case forgiven. */
function markerOf(inside: string): [kind: string, value: string | null] {
  const [kind = "", value] = inside.split(":", 2).map((p) => p.trim());
  return [kind.toUpperCase(), value ? value.toLowerCase() : null];
}

/** "Fredrickson BL, Roberts T-A" → "Fredrickson et al."; "van den Brink F" → "van den Brink". */
export function sourceLabel(card: EvidenceCard): string {
  const first = card.authors.split(",")[0]?.trim() || card.title;
  const words = first.split(/\s+/);
  // The last word is the initials ("BL", "T-A"); a one-word name or an organisation
  // ("Cornell Health") has none.
  const initials = words.length > 1 && /^[A-Z][A-Z-]{0,5}$/.test(words[words.length - 1]!);
  const surname = initials ? words.slice(0, -1).join(" ") : first;
  const etAl = card.authors.includes(",") ? " et al." : "";
  return `${surname}${etAl} (${card.year})`;
}

/** Strip the markers and the sources line; turn the cited ids into source tags. */
export function parseReply(
  raw: string,
  /** The coach studio's published question ids and sources; the ones in code otherwise. */
  known: { intakeIds?: ReadonlySet<string>; card?: (id: string) => EvidenceCard | undefined } = {}
): ParsedReply {
  const [goal] = [...raw.matchAll(GOAL_MARKER)].map((m) => m[1]!.replace(/\s+/g, " ").trim());
  raw = raw.replace(GOAL_MARKER, "");
  let ask: string | null = null;
  let topic: string | null = null;
  let refer = false;
  let crisis = false;
  let minor = false;
  let support = false;
  for (const [, inside] of raw.matchAll(MARKER)) {
    const [kind, id] = markerOf(inside!);
    if (kind === "CRISIS" && !id) crisis = true;
    else if (kind === "SUPPORT" && !id) support = true;
    else if (kind === "MINOR" && !id) minor = true;
    else if (kind === "REFER" && !id) refer = true;
    else if (kind === "ASK" && id && (known.intakeIds ?? INTAKE_IDS).has(id)) ask = id;
    else if (kind === "TOPIC" && id && TOPIC_IDS.has(id)) topic ??= id;
  }
  let text = raw.replace(MARKER, "");

  const sources: CitedSource[] = [];
  // The last line made only of "Sources:" and card ids (no backtracking regex: line by line).
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines.at(i) ?? "").trim();
    if (!/^sources?:/i.test(line)) continue;
    const rest = line
      .replace(/^sources?:/i, "")
      .replace(/\[[A-Z]\d{1,3}\]/g, "")
      .trim();
    if (rest !== "") break;
    const ids = [...line.matchAll(/\[([A-Z]\d{1,3})\]/g)].map((m) => m[1]!);
    for (const id of [...new Set(ids)]) {
      const card = (known.card ?? cardById)(id);
      // An id that is not one of our cards is dropped: a tag must always point at a real source.
      if (card) sources.push({ id, label: sourceLabel(card), link: card.link });
    }
    lines.splice(i, 1);
    text = lines.join("\n");
    break;
  }
  // A crisis reply is never also a coaching step: no answer buttons, no referral count. Nor is a
  // stop for someone under 18, whose chat's topic isn't kept either.
  if (crisis || minor) {
    ask = null;
    refer = false;
    support = false;
  }
  if (minor) topic = null;
  return {
    // The chat shows plain text: markdown bold would show as asterisks (round-2 audit CHAT-10).
    text: text
      .replace(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, "$1")
      .replace(/__(?=\S)([^_\n]+?)(?<=\S)__/g, "$1")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    crisis,
    sources,
    ask,
    refer,
    topic,
    minor,
    support,
    ...(goal && goal.length <= GOAL_MAX_CHARS && !crisis && !minor ? { goal } : {}),
  };
}
