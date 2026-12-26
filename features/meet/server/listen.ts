/**
 * The listening test (25 Dec): what a second device in a test call heard, held against what he sent. Both
 * are recordings of the whole call (`--tape` in scripts/jarvis-meet.ts) that began at different moments,
 * so they are first laid over each other where sound and silence match best.
 */
const FRAME_S = 0.02;
/** His voice, and what is still to be heard of it after Meet's own processing, in dB of full scale. */
const SAID_DB = -40;
const HEARD_DB = -52;
/** How far apart the two recordings may begin, and how far the delay may move within a call. */
const APART = 120 / FRAME_S;
const LATE = 1 / FRAME_S;

/** The loudness of each 20 ms. */
const loudness = (sound: Int16Array, rate: number) => {
  const n = Math.round(rate * FRAME_S);
  return Array.from({ length: Math.floor(sound.length / n) }, (_, i) => {
    let sum = 0;
    for (let j = i * n; j < (i + 1) * n; j++) sum += (sound[j]! / 32_768) ** 2;
    return 10 * Math.log10(sum / n + 1e-10);
  });
};

const bestLag = (from: number, to: number, score: (lag: number) => number) => {
  let best = from;
  let top = -Infinity;
  for (let lag = from; lag <= to; lag++) {
    const s = score(lag);
    if (s > top) [best, top] = [lag, s];
  }
  return best;
};

/** Seconds he spoke while the other device was there, the share of them that arrived (0 to 1), and how
 *  loud that was in dB. */
export function compareSound(said: Int16Array, heard: Int16Array, rate = 8_000) {
  const mine = Int8Array.from(loudness(said, rate), (db) => (db > SAID_DB ? 1 : -1));
  const theirs = loudness(heard, rate);
  const sound = Int8Array.from(theirs, (db) => (db > HEARD_DB ? 1 : -1));
  const lag = bestLag(-APART, APART, (l) => {
    let same = 0;
    for (let i = Math.max(0, -l); i < Math.min(mine.length, sound.length - l); i++)
      same += mine[i]! * sound[i + l]!;
    return same;
  });
  // a call is heard from the moment the other device is in it, often the middle of a sentence
  const from = Math.max(0, sound.indexOf(1)) - lag;
  const spoken = [...mine.keys()].filter(
    (i) => mine[i]! > 0 && i >= from && i + lag < sound.length
  );

  // The delay changes during a call (0.7 s in its first minute, 25 Dec), so each frame may come a little
  // earlier or later than the one before. Every step of that costs as much as a lost frame: a word that
  // never arrived can't be covered by the sound beside it.
  const width = 2 * LATE + 1;
  let best = Array.from({ length: width }, () => 0);
  const came = spoken.map((i) => {
    const before = [...best.keys()];
    const step = (d: number, next: number) => {
      if (best[next]! - 1 > best[d]!) [best[d], before[d]] = [best[next]! - 1, before[next]!];
    };
    for (let d = 1; d < width; d++) step(d, d - 1);
    for (let d = width - 2; d >= 0; d--) step(d, d + 1);
    best = best.map((s, d) => s + (sound[i + lag + d - LATE]! > 0 ? 1 : 0));
    return before;
  });
  let d = best.indexOf(Math.max(...best));
  const arrived: number[] = [];
  for (let k = spoken.length - 1; k >= 0; k--) {
    const at = spoken[k]! + lag + d - LATE;
    if (sound[at]! > 0) arrived.push(theirs[at]!);
    d = came[k]![d]!;
  }
  return {
    seconds: spoken.length * FRAME_S,
    arrived: spoken.length ? arrived.length / spoken.length : 0,
    loudness: arrived.length ? arrived.reduce((a, b) => a + b, 0) / arrived.length : -100,
  };
}
