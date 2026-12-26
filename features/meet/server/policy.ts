import type { Mode } from "./addressing";

/**
 * When the bot may speak up on its own.
 *
 * Rules from the one published system that does this well (Jarvis, University of
 * Washington, arXiv 2610.07506): give the group two more turns to fix a misstated fact
 * themselves and drop the correction the moment someone says the right fact; wait for two
 * seconds of silence before speaking; leave three minutes between interruptions and stop
 * after five per meeting; forget a correction once the conversation has moved on; and stop
 * talking after half a second of someone else's speech. Silence is the safe default.
 */
export interface Flag {
  id: string;
  /** What was said. */
  claim: string;
  /** What the bot would say, one short sentence. */
  correction: string;
  /** The brain's words that prove it, verbatim. */
  quote: string;
  /** The brain record the quote comes from. */
  source: string;
  /** Phrases that, once anyone says them, mean the group already fixed it. */
  keys: string[];
  at: number;
  /** A correction of a fact, or a challenge to a proposal (a better option, with evidence). */
  kind?: "correction" | "challenge" | "reminder" | "question";
  /** Turns to wait after the statement; default selfCorrectTurns (a challenge needs one). */
  minTurns?: number;
  /** Runs once it was said. */
  said?: () => void;
}

export type Delivery = { action: "speak" | "chat"; flag: Flag };

export interface PolicyOptions {
  mode: Mode;
  selfCorrectTurns?: number;
  silenceMs?: number;
  cooldownMs?: number;
  maxProactive?: number;
  staleMs?: number;
  yieldAfterMs?: number;
}

const keyNorm = (s: string) =>
  " " +
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.,€$%\s]/gu, " ")
    .replace(/[.,](?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim() +
  " ";

export function createPolicy(options: PolicyOptions) {
  const cfg = {
    selfCorrectTurns: 2,
    silenceMs: 2_000,
    cooldownMs: 180_000,
    maxProactive: 5,
    staleMs: 180_000,
    yieldAfterMs: 1_000,
    ...options,
  };
  let mode: Mode = options.mode;
  const pending: { flag: Flag; turns: number }[] = [];
  let lastSpokeUpAt = -Infinity;
  let spokeUp = 0;

  return {
    mode: () => mode,
    setMode(m: Mode) {
      mode = m;
    },
    /**
     * A correction to consider. `earlier` are the turns said between the claim and now (a
     * check takes seconds): they count toward the self-correction window, and one that
     * already says the right fact drops the correction.
     */
    flag(f: Flag, earlier: { speaker: string; text: string }[] = []) {
      let turns = 0;
      for (const u of earlier) {
        const said = keyNorm(u.text);
        if (f.keys.some((k) => said.includes(keyNorm(k)))) return;
        turns++;
      }
      pending.push({ flag: f, turns });
    },
    /** Nothing waits to be said any more ("Jarvis, strike that"). */
    clear() {
      pending.length = 0;
    },
    /** A finished turn by someone in the call. */
    heard(u: { speaker: string; text: string }) {
      const said = keyNorm(u.text);
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i]!;
        if (p.flag.keys.some((k) => said.includes(keyNorm(k)))) pending.splice(i, 1);
        else p.turns++;
      }
    },
    /** The correction to deliver now, if any; delivering it starts the cooldown. */
    due(s: { now: number; silentForMs: number }): Delivery | null {
      for (let i = pending.length - 1; i >= 0; i--)
        if (s.now - pending[i]!.flag.at > cfg.staleMs) pending.splice(i, 1);
      if (mode !== "correct" && mode !== "suggest") return null;
      if (spokeUp >= cfg.maxProactive || s.now - lastSpokeUpAt < cfg.cooldownMs) return null;
      const idx = pending.findIndex((p) => p.turns >= (p.flag.minTurns ?? cfg.selfCorrectTurns));
      if (idx < 0) return null;
      if (mode === "correct" && s.silentForMs < cfg.silenceMs) return null;
      const [p] = pending.splice(idx, 1);
      lastSpokeUpAt = s.now;
      spokeUp++;
      return { action: mode === "correct" ? "speak" : "chat", flag: p!.flag };
    },
    shouldYield(s: { humanSpeechMs: number }): boolean {
      return s.humanSpeechMs >= cfg.yieldAfterMs;
    },
  };
}
