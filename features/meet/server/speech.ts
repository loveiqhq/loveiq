/**
 * Claude's answer arrives a few characters at a time; the voice should start on the first
 * full sentence instead of waiting for the whole answer. A full stop inside a price
 * (€1.99) or after an abbreviation (e.g.) never ends a sentence; a line break always does.
 */
const ABBREVIATION = /\b(e\.g|i\.e|vs|etc|approx|mr|mrs|ms|dr|nr|ca)\.$/i;

export function createSentenceSplitter() {
  let buf = "";
  return {
    push(delta: string): string[] {
      buf += delta;
      const out: string[] = [];
      let from = 0;
      for (let i = 0; i < buf.length; i++) {
        const c = buf[i]!;
        const endsLine = c === "\n";
        const endsSentence =
          ".!?…".includes(c) &&
          i + 1 < buf.length &&
          /\s/.test(buf[i + 1]!) &&
          !(c === "." && ABBREVIATION.test(buf.slice(from, i + 1)));
        if (!endsLine && !endsSentence) continue;
        const sentence = buf.slice(from, endsLine ? i : i + 1).trim();
        if (sentence) out.push(sentence);
        from = i + 1;
      }
      buf = buf.slice(from);
      return out;
    },
    flush(): string {
      const rest = buf.trim();
      buf = "";
      return rest;
    },
  };
}

/** Plays a sentence as it comes in, and no more of it once he was stopped (review, 25 Dec). */
export async function playUntil<T>(
  stopped: () => boolean,
  parts: AsyncIterable<T> | Iterable<T>,
  play: (part: T) => Promise<unknown>
) {
  for await (const part of parts) {
    if (stopped()) return;
    await play(part);
  }
}
