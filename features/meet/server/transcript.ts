/**
 * Meet's live captions, turned into finished utterances.
 *
 * The page script reports each caption block (one speaker's turn) as a snapshot of its
 * current text. Meet keeps rewriting that text: it corrects words already on screen, grows
 * the block while the person talks, and lets old lines scroll out of the box. A turn is
 * finished once its text has been still for `settleMs`; only the words not emitted before
 * go out, so a block that continues after a pause, scrolls, or gets one earlier word
 * corrected never repeats what was already said.
 */
export interface CaptionSnapshot {
  blockId: string;
  speaker: string;
  text: string;
  at: number;
}

export interface Utterance {
  speaker: string;
  text: string;
  startedAt: number;
  endedAt: number;
}

interface Block {
  speaker: string;
  text: string;
  emitted: string;
  startedAt: number;
  changedAt: number;
}

/** Blocks finished this long ago are forgotten, so a long meeting does not grow the map. */
const FORGET_AFTER_MS = 10 * 60_000;

const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * The words of `text` that come after what `emitted` already said: the longest tail of
 * `emitted` (four words down to one) found in `text` marks where the new words start.
 * A one-word anchor must be at least four letters, so "the" or "a" never cuts a sentence.
 */
export function newWords(emitted: string, text: string): string {
  const said = wordsOf(emitted).map(norm).filter(Boolean);
  const raw = wordsOf(text);
  const now = raw.map(norm);
  if (said.length === 0) return raw.join(" ");
  for (let n = Math.min(4, said.length); n >= 1; n--) {
    const tail = said.slice(said.length - n);
    if (n === 1 && tail[0]!.length < 4) continue;
    for (let i = now.length - n; i >= 0; i--) {
      if (tail.every((w, j) => now[i + j] === w)) return raw.slice(i + n).join(" ");
    }
  }
  return raw.join(" ");
}

/**
 * @param settleMs how long a statement's text must be still before it counts as finished
 * @param questionSettleMs a shorter wait for text ending in "?" (Meet adds it to questions), so an answer can start sooner
 */
export function createTranscript(opts: { settleMs: number; questionSettleMs?: number }) {
  const blocks = new Map<string, Block>();
  const done: Utterance[] = [];

  return {
    /** Record what a caption block says now. */
    push(s: CaptionSnapshot): void {
      const b = blocks.get(s.blockId);
      if (!b) {
        blocks.set(s.blockId, {
          speaker: s.speaker,
          text: s.text,
          emitted: "",
          startedAt: s.at,
          changedAt: s.at,
        });
        return;
      }
      if (b.text === s.text) return;
      if (b.text === b.emitted) b.startedAt = s.at;
      b.text = s.text;
      b.changedAt = s.at;
    },

    /** Turns whose text has been still for the settle time, oldest first. */
    tick(now: number): Utterance[] {
      const out: Utterance[] = [];
      for (const [id, b] of blocks) {
        if (b.text === b.emitted) {
          if (now - b.changedAt > FORGET_AFTER_MS) blocks.delete(id);
          continue;
        }
        const settle =
          opts.questionSettleMs !== undefined && /\?\s*$/.test(b.text)
            ? opts.questionSettleMs
            : opts.settleMs;
        if (now - b.changedAt < settle) continue;
        const text = newWords(b.emitted, b.text);
        b.emitted = b.text;
        if (text)
          out.push({ speaker: b.speaker, text, startedAt: b.startedAt, endedAt: b.changedAt });
      }
      out.sort((a, z) => a.endedAt - z.endedAt);
      done.push(...out);
      return out;
    },

    /** Everything finished so far, oldest first. */
    history(): Utterance[] {
      return [...done];
    },

    /** Words being spoken right now that have not settled yet, for talk-over detection. */
    live(): { speaker: string; text: string; changedAt: number }[] {
      return [...blocks.values()]
        .filter((b) => b.text !== b.emitted)
        .map((b) => ({
          speaker: b.speaker,
          text: newWords(b.emitted, b.text),
          changedAt: b.changedAt,
        }));
    },
  };
}
