/**
 * Is someone in the call talking to the bot, and what do they want?
 *
 * Captions mishear names, so a word one letter off that starts the same way ("Jervis")
 * counts; a different name ("Travis") does not. The bot is addressed when its name opens
 * the sentence (after a greeting), closes it, or stands between commas ("Can you check,
 * Jarvis, what we decided"). A mention inside a sentence about it ("I asked Jarvis
 * yesterday") is not a call. A short request that matches a command phrase is a command, in
 * English, German or Bosnian ("Jarvis, German please", "Džarvis, stani").
 */
import { languageWord, type Lang } from "./language";

export type Mode = "quiet" | "answer" | "suggest" | "correct";
export type Command =
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "leave" }
  | { kind: "mode"; mode: Mode }
  | { kind: "repeat" }
  | { kind: "shorter" }
  | { kind: "recap" }
  | { kind: "language"; lang: Lang }
  | { kind: "no-notes" }
  | { kind: "park"; topic?: string }
  | { kind: "standup" }
  | { kind: "next" }
  | { kind: "standup-end" }
  | { kind: "translate" }
  | { kind: "translate-off" }
  | { kind: "review" }
  | { kind: "forecast" };
export type Address =
  { addressed: false } | { addressed: true; request: string; command?: Command };

const GREETINGS = new Set([
  "hey",
  "hi",
  "hello",
  "ok",
  "okay",
  "so",
  "and",
  "um",
  "uh",
  "yeah",
  "yes",
  "right",
  "well",
  "oh",
  // German and Bosnian openers ("Hallo Jarvis", "Zdravo Džarvis"); compared without diacritics
  "hallo",
  "halo",
  "ja",
  "na",
  "zdravo",
  "cao",
  "hej",
  "da",
  "dobro",
  "ajde",
]);
const TRAILERS = new Set([
  "please",
  "thanks",
  "now",
  "bitte",
  "danke",
  "jetzt",
  "molim",
  "te",
  "hvala",
  "sada",
]);
const MAX_COMMAND_WORDS = 6;

const norm = (w: string) =>
  w
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Optimal string alignment distance: insertions, deletions, substitutions, swaps. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/** "Džarvis" as Meet's Serbian captions spell it, a new way almost every call: džervis, đarvić, džerbi, đavić. */
const SERBIAN_JARVIS = /^(?:dz|dj|đ)[ae]r?[vb]i[scz]?$/;

export function isName(word: string, names: readonly string[]): boolean {
  const w = norm(word);
  if (SERBIAN_JARVIS.test(w)) return true;
  return names.some((n) => w === n || (w.length >= 5 && w[0] === n[0] && editDistance(w, n) <= 1));
}

/** The bot's name as Meet's English, German and Serbian captions write it ("Chavez", "Džervis", "Đarvić"). */
export const BOT_NAMES = ["jarvis", "chavez", "dzarvis", "đarvis"];

/** The start of a name, as Meet shows it before the rest arrives ("Jar.", 20 Dec full suite). */
function cutName(word: string, names: readonly string[]): boolean {
  const w = norm(word);
  return w.length >= 3 && names.some((n) => n !== w && n.startsWith(w));
}

/** A line that only calls the bot: greetings and its name, or the start of it ("Hey Jar."). */
export function nameOnly(text: string, names: readonly string[]): boolean {
  const words = [...text.matchAll(/[\p{L}\p{N}'’]+/gu)].map((m) => m[0]);
  const named = (w: string) => isName(w, names) || cutName(w, names);
  return words.some(named) && words.every((w) => named(w) || GREETINGS.has(norm(w)));
}

const MODE_WORDS: [RegExp, Mode][] = [
  [/^(answer|answering|question|questions)$/, "answer"],
  [/^(correct|correction|corrections|fact check|fact checking)$/, "correct"],
  [/^(suggest|suggestion|suggestions|chat)$/, "suggest"],
  [/^(quiet|silent|notes|listen)$/, "quiet"],
];

const COMMANDS: [RegExp, Command][] = [
  [
    /^(stop|stop talking|be quiet|quiet|pause|shut up|mute|stop listening|hold on|wait|stopp|halt|ruhe|warte|stani|stoj|cekaj|tisina|pauza|suti)$/,
    { kind: "pause" },
  ],
  [
    /^(resume|you can talk again|you can speak again|continue|start listening|unpause|come back|weiter|mach weiter|nastavi|nastavljaj)$/,
    { kind: "resume" },
  ],
  [
    /^(leave|leave the call|leave the meeting|goodbye|bye|you can go|you can leave|go away|tschuss|auf wiedersehen|dovidenja|doviđenja|dovidjenja|zbogom)$/,
    { kind: "leave" },
  ],
  [
    /^(repeat|repeat that|say (that|it) again|come again|pardon|what did you say|wiederhole|wiederhol das|nochmal|noch einmal|ponovi|ponovi to)$/,
    { kind: "repeat" },
  ],
  [/^(shorter|say it shorter|short version|in one sentence|too long|tldr)$/, { kind: "shorter" }],
  [
    /^(off the record|don ?t take notes|no notes|stop taking notes|keine notizen|bez biljeski|bez zapisnika)$/,
    { kind: "no-notes" },
  ],
  [
    /^(park (it|that|this)( for later)?|let s park (it|that|this)|put (it|that|this) in the parking lot|park das|parken|parkiraj( to| ovo)?|ostavi (to )?za kasnije)$/,
    { kind: "park" },
  ],
  [
    /^(run the stand ?up|start the stand ?up|do the stand ?up|let s do the stand ?up|let s start the stand ?up|stand ?up|stand ?up time|starte das stand ?up|stand ?up starten|pocni stand ?up|pokreni stand ?up|zapocni stand ?up)$/,
    { kind: "standup" },
  ],
  [
    /^(next|next person|skip|skip me|you re next|naechste|nachste|sljedeci|dalje|preskoci)$/,
    { kind: "next" },
  ],
  [
    /^(end the stand ?up|stop the stand ?up|finish the stand ?up|that s the stand ?up|stand ?up beenden|zavrsi stand ?up|kraj stand ?upa)$/,
    { kind: "standup-end" },
  ],
  [
    /^(forecast|a forecast|the forecast|month forecast|how will (the|this) month end|where will (we|the month) end|projection|prognose|monatsprognose|prognoza)$/,
    { kind: "forecast" },
  ],
  [
    /^(weekly review|the weekly review|run the weekly review|do the weekly review|business review|weekly business review|how was last week|wochenruckblick|wochenbericht|sedmicni pregled|pregled sedmice)$/,
    { kind: "review" },
  ],
  [
    /^(translate|translate (it|this|that )?(in)?to english|start translating|translate for us|ubersetze|ubersetzen|ubersetze ins englische|prevodi|prevedi|prevodi na engleski)$/,
    { kind: "translate" },
  ],
  [
    /^(stop translating|no more translating|no more translation|translation off|hor auf zu ubersetzen|nicht mehr ubersetzen|ne prevodi|prestani prevoditi)$/,
    { kind: "translate-off" },
  ],
  [
    /^(recap|a recap|give us a recap|sum (it |this |that )?up|summari[sz]e( (this|the) (meeting|call))?|what did we decide|zusammenfassung|fass zusammen|fasse zusammen|rezime|sazmi|rezimiraj)$/,
    { kind: "recap" },
  ],
];

function commandOf(request: string): Command | undefined {
  const r = request
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(
      /\b(please|now|just|can you|could you|would you|will you|bitte|jetzt|molim te|molim|sada)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  if (!r || r.split(" ").length > MAX_COMMAND_WORDS) return undefined;
  for (const [re, command] of COMMANDS) if (re.test(r)) return command;
  // "park the Black Friday banner": the topic it names, as said (20 Dec)
  const pk =
    /^\s*(?:let'?s\s+)?park[\s,:;.-]+(?!(?:it|that|this)\b)(.+?)(?:\s+for later)?[\s.!?…]*$/i.exec(
      request
    );
  if (pk) return { kind: "park", topic: pk[1]!.trim() };
  // "German", "switch to Bosnian", "auf Deutsch", "na bosanskom": listen in that language
  const l =
    /^(?:(?:switch|change|go)(?: back)? to |(?:speak|talk|listen|answer)(?: in)? |back to |in |auf |na |sprich |pricaj |govori |slusaj )?(\p{L}+)$/u.exec(
      r
    );
  const lang = l ? languageWord(l[1]!) : null;
  if (lang) return { kind: "language", lang };
  const m =
    /^(?:switch to |go to |use |turn on )?(.+?) (?:mode|only|on)$/.exec(r) ?? /^mode (.+)$/.exec(r);
  if (m) for (const [re, mode] of MODE_WORDS) if (re.test(m[1]!)) return { kind: "mode", mode };
  if (/^correct (us|people|everyone)$/.test(r)) return { kind: "mode", mode: "correct" };
  return undefined;
}

/** "Jarvis, show us a chart", as Meet wrote it: "John this show as a chart" (22 Dec full suite). */
const JOHN_THIS = /^john this\b(?! is\b)/i;

export function parseAddress(said: string, names: readonly string[]): Address {
  const text = said.replace(JOHN_THIS, names[0]!);
  const tokens = [...text.matchAll(/[\p{L}\p{N}'’]+/gu)].map((m) => ({
    w: m[0],
    start: m.index!,
    end: m.index! + m[0].length,
  }));
  // a name Meet cut short counts where it opens the sentence ("Jar. What do you think…", 20 Dec)
  const i = tokens.findIndex(
    (t, k) =>
      isName(t.w, names) ||
      (cutName(t.w, names) &&
        tokens.slice(0, k).every((x) => GREETINGS.has(norm(x.w))) &&
        /^[.,!?…]/.test(text.slice(t.end)))
  );
  if (i < 0) return { addressed: false };
  const tok = tokens[i]!;
  const before = text.slice(0, tok.start);
  const after = text.slice(tok.end);
  let request: string;
  if (tokens.slice(0, i).every((t) => GREETINGS.has(norm(t.w)))) {
    request = after.replace(/^[\s,.:;!?-]+/, "");
  } else if (tokens.slice(i + 1).every((t) => TRAILERS.has(norm(t.w)))) {
    request = before.replace(/[\s,;:-]+$/, "") + after.replace(/^[^.?!]*/, "");
  } else if (/,\s*$/.test(before) && /^\s*,/.test(after)) {
    request = before.replace(/[\s,]+$/, "") + " " + after.replace(/^[\s,]+/, "");
  } else {
    return { addressed: false };
  }
  request = request.trim();
  const command = commandOf(request);
  return command ? { addressed: true, request, command } : { addressed: true, request };
}
