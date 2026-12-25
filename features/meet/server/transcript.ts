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
  /** Not new speech: the last word of the turn just taken, whole now. Meet first shows the start of a
   *  word ("payw."), and the rest a third of a second later: the last one in 7% of turns (25 Dec). */
  grown?: true;
}

interface Block {
  speaker: string;
  text: string;
  emitted: string;
  /** When it was last said, to tell Meet's late endings from new speech. */
  emittedAt: number;
  startedAt: number;
  changedAt: number;
  /** Opened with words its speaker had already said: those are not new. */
  redrawn: boolean;
  /** The turn last taken from it, mended when its last word grows. */
  last?: Utterance;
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
  // nothing said yet, or all of it still stands at the start: the rest is new, a word said again too
  if (said.every((w, i) => now[i] === w)) return raw.slice(said.length).join(" ");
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
  // the word Meet rewrote ("your?" became "yours?", 19 Dec) is the same word said again, not a new one
  const rest = was.slice(spelled.length);
  if (rest && k < now.length && close(rest, now[k]!)) k++;
  if (spelled.length >= Math.min(12, was.length)) return raw.slice(k).join(" ");
  return raw.join(" ");
}

/** One word written two ways: one is the start of the other, or they differ by a letter or two. */
function close(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(
        prev[j]! + 1,
        row[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    prev = row;
  }
  return prev[b.length]! <= 2;
}

/** A last word that has grown whole is handed over this long after its turn; later, he is answering. */
const GROWN_MS = 500;

/** `text` up to the whole of the last word said, when that was only its start ("payw." in "paywall."). */
function grownTo(emitted: string, text: string): string | null {
  const said = wordsOf(emitted).map(norm);
  const now = wordsOf(text).map(norm);
  const at = said.length - 1;
  const half = said[at];
  if (!half || now[at] === half || !now[at]?.startsWith(half)) return null;
  if (said.some((w, i) => i < at && w !== now[i])) return null;
  return new RegExp(`^\\s*(?:\\S+\\s+){${at}}\\S+`).exec(text)![0];
}

/** Meet often finishes a sentence it already showed only when its speaker talks again. */
const LATE_MS = 6_000;

/**
 * The late end of a sentence already said ("How's" ... "yours?", 20 s later, 19 Dec debug call) is
 * not new speech: lowercase words up to the end of that sentence, at most two, are dropped.
 */
function lateEnd(emitted: string, next: string, text: string): string {
  const words = wordsOf(next);
  // a sentence end that still stands means a new sentence; Meet also moves its own question
  // marks ("last?" became "last month", 19 Dec), and then the sentence was not over
  const ended = ENDS_SENTENCE.test(emitted) && text.startsWith(emitted);
  if (ended || !words[0] || !/^\p{Ll}/u.test(words[0])) return next;
  const end = words.slice(0, 2).findIndex((w) => ENDS_SENTENCE.test(w));
  return end < 0 ? next : words.slice(end + 1).join(" ");
}

/** A new block that opens with this many words its speaker said in the last three minutes holds
 *  old text: live speech opens with one or two words (346 of 362 blocks in 37 logged calls). */
const HEARD_MIN_WORDS = 4;
const RECENT_MS = 3 * 60_000;
const tokens = (s: string) => wordsOf(s).filter((w) => norm(w));

/**
 * How many leading words of `now` were said before, unbroken: all of them, or up to where a sentence
 * or a block ended. Old text always ran to such an end (7 of 7 in 386 logged blocks); words that part
 * from it mid-sentence are a new question that opens like the last one ("... sell in October?",
 * "... sell in November?", 24 Dec).
 */
function heardPrefix(said: { word: string; ends: boolean }[], now: string[]): number {
  let best = 0;
  for (let i = 0; i < said.length && best < now.length; i++) {
    let whole = 0;
    let k = 0;
    while (k < now.length && i + k < said.length && said[i + k]!.word === now[k])
      if (said[i + k++]!.ends) whole = k;
    best = Math.max(best, k === now.length ? k : whole);
  }
  return best;
}

/** A sentence Meet split in two: the second block starts at most this long after the first stops. */
const SPLIT_GAP_MS = 1_500;
/** A voice quiet this long has finished its turn; words still this long will do, noise or not. */
const VOICE_QUIET_MS = 400;
const NOISY_ROOM_MS = 2_500;
/**
 * A turn that stops on a word nobody ends on ("How's", "the", "to", "Jarvis,"), or on a question mark
 * after "many", "last" or an article (Meet's guess while the sentence goes on), waits longer for the
 * rest: Meet showed "How's" and "how many?" for a second mid-sentence (19 Dec self-tests), "what's
 * the?" before "weather in Sarajevo tomorrow?" (20 Dec), and "what was?" for five (23 Dec).
 */
const OPEN_END =
  /(?:,|\b(?:to|of|for|with|from|in|on|at|by|about|into|than|and|or|but|because|if)|\w['’](?:s|re|ve|ll|d|m))\s*$|\b(?:the|a|an|every|each|my|your|our|their|many|last|(?:what|how|who|where|when|why|which)\W+(?:is|are|was|were|do|does|did|can|could|will|would|should|has|have))\W*\s*$/i;
/** The same in German and Bosnian: an article, a joining word or a preposition left at the end (20 Dec). */
const OPEN_END_DE_BS =
  /(?:^|[\s,])(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer|und|oder|aber|weil|dass|wenn|ob|zu|von|mit|für|auf|bei|über|nach|vom|zum|zur|unser|unsere|i|ili|ali|jer|da|u|na|za|sa|od|o|po|kod|prema|koji|koja|koje|kao|što|šta|naš|naša)\s*$/iu;
const OPEN_SETTLE_MS = 1_600;
/** A voice that ran on this long past such a word: Meet is behind with the rest, which gets longer. */
const RAN_ON_MS = 600;
const RAN_ON_SETTLE_MS = 6_000;
const ENDS_SENTENCE = /[.?!…]["')\]]*\s*$/;

/**
 * @param settleMs how long a statement's text must be still before it counts as finished
 * @param questionSettleMs a shorter wait for text ending in "?" (Meet adds it to questions), so an answer can start sooner */
/**
 * The end-of-turn model's say (eot.ts), when it has scored a turn's words: sure it is finished, the
 * turn ends after a short moment; sure it is not, it waits as for a dangling word (20 Dec). A word
 * nobody ends on still wins: the model scored Meet's mid-sentence "how many?" 0.99.
 */
const EOT_DONE = 0.9;
const EOT_OPEN = 0.15;
const EOT_FAST_MS = 200;

export function createTranscript(opts: {
  settleMs: number;
  questionSettleMs?: number;
  /** The end-of-turn model's score for exactly these words, once it has one. */
  endOfTurn?: (text: string) => number | undefined;
  /** Words that only open a turn, however finished they look (the bot's name alone, "Jar."): they
   *  wait as a dangling word does, for the question after them (20 Dec full suite). */
  opensTurn?: (words: string) => boolean;
}) {
  const blocks = new Map<string, Block>();
  const done: Utterance[] = [];
  const grown: Utterance[] = [];
  /** `next` carries on the sentence `first` left unfinished. */
  const continues = (first: Block, next: Block) =>
    first !== next &&
    first.speaker === next.speaker &&
    next.startedAt > first.startedAt &&
    !ENDS_SENTENCE.test(first.text) &&
    next.startedAt >= first.changedAt - 300 &&
    next.startedAt - first.changedAt <= SPLIT_GAP_MS;
  const open = (x: Block) => x.text !== x.emitted;
  /** This speaker's words in their other blocks of the last three minutes, in order. */
  const recentWords = (speaker: string, at: number, except?: Block) =>
    [...blocks.values()]
      .filter((x) => x !== except && x.speaker === speaker && at - x.changedAt <= RECENT_MS)
      .sort((a, z) => a.startedAt - z.startedAt)
      .flatMap((x) =>
        tokens(x.text).map((w, i, all) => ({
          word: norm(w),
          ends: i === all.length - 1 || ENDS_SENTENCE.test(w),
        }))
      );
  /** What a block says that was not said before; one holding old text first unrolls words heard. */
  const fresh = (b: Block) => {
    const next = newWords(b.emitted, b.text);
    if (!b.redrawn)
      return b.emitted && b.changedAt - b.emittedAt >= LATE_MS
        ? lateEnd(b.emitted, next, b.text)
        : next;
    if (!next) return next;
    if (!b.emittedAt) {
      // nothing said from it yet: judged again on all its words, now that there are more
      const all = tokens(b.text);
      const k = heardPrefix(recentWords(b.speaker, b.changedAt, b), all.map(norm));
      return all.slice(k >= HEARD_MIN_WORDS ? k : 0).join(" ");
    }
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
          emittedAt: carried?.emittedAt ?? 0,
          startedAt: s.at,
          changedAt: s.at,
          redrawn,
        });
        return;
      }
      if (b.text === s.text) return;
      if (b.text === b.emitted) {
        b.startedAt = s.at;
        const whole = b.last && grownTo(b.emitted, s.text);
        if (b.last && whole) {
          const text = wordsOf(whole).at(-1)!;
          b.emitted = whole;
          b.last.text = b.last.text.replace(/\S+$/, () => text);
          if (s.at - b.emittedAt <= GROWN_MS)
            grown.push({ ...b.last, text, endedAt: s.at, grown: true });
        }
      }
      b.text = s.text;
      b.changedAt = s.at;
    },

    /**
     * Turns whose text has been still for the settle time, oldest first, and last words that have
     * grown whole since theirs was taken. Given `othersQuietMs` (how
     * long since anyone else on the call made a sound), a turn also waits for a quiet moment.
     */
    tick(now: number, othersQuietMs?: number | null): Utterance[] {
      const out = grown.splice(0);
      for (const [id, b] of blocks) {
        if (b.text === b.emitted) {
          if (now - b.changedAt > FORGET_AFTER_MS) blocks.delete(id);
          continue;
        }
        const words = newWords(b.emitted, b.text);
        const openEnd =
          OPEN_END.test(b.text) || OPEN_END_DE_BS.test(b.text) || !!opts.opensTurn?.(words);
        const eot = openEnd ? undefined : opts.endOfTurn?.(words);
        const ranOn = othersQuietMs != null && now - othersQuietMs - b.changedAt > RAN_ON_MS;
        const settle = openEnd
          ? ranOn
            ? RAN_ON_SETTLE_MS
            : Math.max(OPEN_SETTLE_MS, opts.settleMs)
          : eot !== undefined && eot >= EOT_DONE
            ? EOT_FAST_MS
            : eot !== undefined && eot <= EOT_OPEN
              ? Math.max(OPEN_SETTLE_MS, opts.settleMs)
              : opts.questionSettleMs !== undefined && /\?\s*$/.test(b.text)
                ? opts.questionSettleMs
                : opts.settleMs;
        if (now - b.changedAt < settle) continue;
        // still making a sound: not finished, however still the words on screen (Meet's captions
        // stalled on "How many?" mid-question, 19 Dec self-test); in a noisy room, words that have
        // stood still long enough will do
        if (
          othersQuietMs != null &&
          othersQuietMs < VOICE_QUIET_MS &&
          now - b.changedAt < NOISY_ROOM_MS
        )
          continue;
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
        for (const p of parts) {
          p.emitted = p.text;
          p.emittedAt = now;
        }
        b.last = text
          ? { speaker: b.speaker, text, startedAt: parts[0]!.startedAt, endedAt: b.changedAt }
          : undefined;
        if (b.last) out.push(b.last);
      }
      out.sort((a, z) => a.endedAt - z.endedAt);
      done.push(...out.filter((u) => !u.grown));
      return out;
    },

    /** Everything finished so far, oldest first. */
    history(): Utterance[] {
      return [...done];
    },

    /** Words being spoken right now that have not settled yet, for talk-over detection. */
    live(): { id: string; speaker: string; text: string; changedAt: number }[] {
      return [...blocks]
        .filter(([, b]) => b.text !== b.emitted)
        .map(([id, b]) => ({
          id,
          speaker: b.speaker,
          text: newWords(b.emitted, b.text),
          changedAt: b.changedAt,
        }));
    },
  };
}
