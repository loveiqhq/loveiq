/**
 * Meet's live captions, turned into finished utterances.
 *
 * The page script reports each caption block (one speaker's turn) as a snapshot of its
 * current text. Meet keeps rewriting that text: it corrects words already on screen, grows
 * the block while the person talks, and lets old lines scroll out of the box. A turn is
 * finished once its text has been still for `settleMs`; only the words not emitted before
 * go out, so a block that continues after a pause, scrolls, or gets one earlier word
 * corrected never repeats what was already said.
 *
 * Meet also gives old text a new block (while one person keeps talking, or when its layout
 * shifts): those words are not said again. And one sentence Meet splits across two blocks is said
 * once, whole. (Both seen in the 15 Dec live test.)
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
  /** Opened with words its speaker had already said: those are not new. */
  redrawn: boolean;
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
  // No anchor: Meet rewrote the last words ("checkout" became "check out", 15 Dec). The words that
  // still spell out what was said, letter for letter, are skipped.
  const was = said.join("");
  let k = 0;
  let spelled = "";
  while (k < now.length && now[k] && was.startsWith(spelled + now[k])) spelled += now[k++];
  if (spelled.length >= Math.min(12, was.length)) return raw.slice(k).join(" ");
  return raw.join(" ");
}

/** A new block that opens with this many words its speaker said in the last three minutes holds
 *  old text: live speech reaches the captions a word or two at a time. */
const HEARD_MIN_WORDS = 5;
const RECENT_MS = 3 * 60_000;
const tokens = (s: string) => wordsOf(s).filter((w) => norm(w));

/** How many leading words of `now` appear, in order and unbroken, somewhere in `said`. */
function heardPrefix(said: string[], now: string[]): number {
  let best = 0;
  for (let i = 0; i < said.length && best < now.length; i++) {
    let k = 0;
    while (k < now.length && i + k < said.length && said[i + k] === now[k]) k++;
    best = Math.max(best, k);
  }
  return best;
}

/** A sentence Meet split in two: the second block starts at most this long after the first stops. */
const SPLIT_GAP_MS = 1_500;
const ENDS_SENTENCE = /[.?!…]["')\]]*\s*$/;
/**
 * Words a sentence almost never ends on: text cut after one is waiting for its other half, which
 * Meet may put in a new block after a short pause ("How's" ... "yours?", 18 Dec self-test).
 */
/** Meet can take a few seconds to show that other half in its new block (18 Dec self-test). */
const DANGLING_GAP_MS = 4_000;
const DANGLING =
  /\b(?:(?:how|what|where|who|that|it)['’]s|how|what|why|where|which|and|but|or|because|the|a|an|to|of|for|with|from|about|into|your|my|our|their|its|is|are|was|were|if|than)\s*$/i;

/**
 * @param settleMs how long a statement's text must be still before it counts as finished
 * @param questionSettleMs a shorter wait for text ending in "?" (Meet adds it to questions), so an answer can start sooner
 */
export function createTranscript(opts: { settleMs: number; questionSettleMs?: number }) {
  const blocks = new Map<string, Block>();
  const done: Utterance[] = [];
  /** `next` carries on the sentence `first` left unfinished. */
  const continues = (first: Block, next: Block) =>
    first !== next &&
    first.speaker === next.speaker &&
    next.startedAt > first.startedAt &&
    !ENDS_SENTENCE.test(first.text) &&
    next.startedAt >= first.changedAt - 300 &&
    next.startedAt - first.changedAt <=
      (DANGLING.test(first.text) ? DANGLING_GAP_MS : SPLIT_GAP_MS);
  const open = (x: Block) => x.text !== x.emitted;
  /** This speaker's words in their other blocks of the last three minutes, in order. */
  const recentWords = (speaker: string, at: number, except?: Block) =>
    [...blocks.values()]
      .filter((x) => x !== except && x.speaker === speaker && at - x.changedAt <= RECENT_MS)
      .sort((a, z) => a.startedAt - z.startedAt)
      .flatMap((x) => tokens(x.text).map(norm));
  /** What a block says that was not said before; one holding old text first unrolls words heard. */
  const fresh = (b: Block) => {
    const next = newWords(b.emitted, b.text);
    if (!b.redrawn || !next) return next;
    const head = tokens(b.emitted).map(norm);
    const tail = tokens(next);
    const k = heardPrefix(recentWords(b.speaker, b.changedAt, b), [...head, ...tail.map(norm)]);
    return tail.slice(Math.max(0, k - head.length)).join(" ");
  };

  return {
    /** Record what a caption block says now. */
    push(s: CaptionSnapshot): void {
      const b = blocks.get(s.blockId);
      if (!b) {
        const words = tokens(s.text);
        const w = words.map(norm);
        let emitted = "";
        let redrawn = false;
        // a turn carried on in a new block that repeats it from the start: the old one goes unsaid
        const carried = [...blocks.values()].find((x) => {
          const xw = tokens(x.text).map(norm);
          return (
            open(x) &&
            x.speaker === s.speaker &&
            xw.length >= 2 &&
            xw.length <= w.length &&
            xw.every((v, i) => w[i] === v)
          );
        });
        if (carried) {
          emitted = carried.emitted;
          carried.emitted = carried.text;
        } else {
          const k = heardPrefix(recentWords(s.speaker, s.at), w);
          if (k >= HEARD_MIN_WORDS) {
            emitted = words.slice(0, k).join(" ");
            redrawn = true;
          }
        }
        blocks.set(s.blockId, {
          speaker: s.speaker,
          text: s.text,
          emitted,
          startedAt: s.at,
          changedAt: s.at,
          redrawn,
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
            : !ENDS_SENTENCE.test(b.text) && DANGLING.test(b.text)
              ? Math.max(opts.settleMs, DANGLING_GAP_MS + 300)
              : opts.settleMs;
        if (now - b.changedAt < settle) continue;
        // a sentence cut off mid-way waits for its other half, and is said with it
        if ([...blocks.values()].some((n) => open(n) && continues(b, n))) continue;
        const parts = [b];
        for (
          let p;
          (p = [...blocks.values()].find(
            (q) => open(q) && !parts.includes(q) && continues(q, parts[0]!)
          ));
        )
          parts.unshift(p);
        const text = parts.map(fresh).filter(Boolean).join(" ");
        for (const p of parts) p.emitted = p.text;
        if (text)
          out.push({
            speaker: b.speaker,
            text,
            startedAt: parts[0]!.startedAt,
            endedAt: b.changedAt,
          });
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
