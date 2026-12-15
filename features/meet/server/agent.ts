import { parseAddress, type Command, type Mode } from "./addressing";
import { snippetsForPrompt, type BrainClient, type BrainSource } from "./brain";
import type { Answer } from "./claude";
import type { CaptionBlock } from "./meet-page";
import { parsePeriod } from "./period";
import { createPolicy, type Delivery } from "./policy";
import {
  FILLER,
  MODE_LINES,
  answerPrompt,
  briefMessage,
  challengePrompt,
  checkPrompt,
  parseChallenge,
  parseCheck,
  parseSort,
  sortPrompt,
} from "./prompts";
import { createSentenceSplitter } from "./speech";
import { createTranscript, type Utterance } from "./transcript";

/**
 * Jarvis in a meeting: hears the captions, answers when its name is said, and in correct
 * or suggest mode reviews what people say against the brain.
 *
 * Answers: the brain search (plus the dashboard numbers for a number question) starts while
 * the person is still talking; if the answer is slow, it says "One sec." like a person
 * would; Claude's answer is spoken sentence by sentence as it streams, and a copy with the
 * sources goes to the chat.
 *
 * Review: the fast reviewer sorts a statement (a claim, a proposal, or nothing) and writes
 * the search that would settle it. A claim the records contradict becomes a correction; a
 * proposal the records argue against becomes a challenge (a better option, with evidence).
 * Both are kept only when the quote is in the brain's text word for word, and a correction
 * also needs the strong reviewer to agree. The policy decides when, if ever, either is said.
 */
export interface MeetIO {
  chat(text: string): Promise<void>;
  /** Say one sentence; resolves once its audio is queued. */
  say(sentence: string): Promise<void>;
  stopSpeaking(): Promise<void>;
  /** Seconds of the bot's speech still to play. */
  speakingFor(): Promise<number>;
  leave(): Promise<void>;
  /** Raise or lower its hand in Meet, when the page supports it. */
  raiseHand?(up: boolean): Promise<void>;
  /** Send a Meet reaction, when the page supports it. */
  react?(emoji: string): Promise<void>;
  /** True when someone from outside the company is on the call: no company records are shared then. */
  hasOutsiders?(): Promise<boolean>;
  /** True when the host has muted it. */
  isMuted?(): Promise<boolean>;
  /** What the bot's video tile shows, when it has one. */
  show?(
    state: "listening" | "thinking" | "speaking" | "paused",
    card?: { title: string; lines: string[] }
  ): Promise<void>;
}

export interface Asker {
  ask(text: string, onText?: (t: string) => void): Promise<Answer>;
}

export interface AgentOptions {
  io: MeetIO;
  brain: BrainClient;
  /** Fast model for spoken answers. */
  answerer: Asker;
  /** Fast reviewer: sorts statements and checks facts. */
  checker?: Asker;
  /** Strong reviewer: second opinion on corrections, and challenges to proposals. */
  deep?: Asker;
  mode: Mode;
  /** Names it answers to, lowercase. */
  names: string[];
  /** Caption labels of the bot itself ("You" in Meet's English UI). */
  selfLabels: string[];
  /** False: never speak, answer in the chat. */
  voice?: boolean;
  settleMs?: number;
  /** Say the filler when no answer has started after this long. */
  fillerAfterMs?: number;
  today?: () => string;
  now?: () => number;
  /** When the meeting ends (from the calendar): it says so in the chat 5 minutes before. */
  endsAt?: number;
  log?: (event: Record<string, unknown>) => void;
}

const CHECKABLE =
  /\d|€|\$|%|\b(january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|yesterday|last week|decided|decision|launched|released|price|priced|revenue|sold|sales|users|sign-?ups|conversion|budget|deadline|owns|owner|responsible)\b/i;
const PROPOSAL =
  /\b(we should|we shouldn'?t|let'?s|i think we|i'?d suggest|i suggest|my idea|what if we|the plan is|we could|we need to|i propose|why don'?t we|how about we|i want us to|we'?re going to|my proposal|i'?d rather)\b/i;
const NUMBER_QUESTION =
  /\b(how many|how much|revenue|sales|sold|visitors|visits|conversion|sign-?ups|users|spend|spent|costs?|percent|numbers)\b/i;
const REVIEW_EVERY_MS = 6_000;
const PREFETCH_FRESH_MS = 20_000;
const AWAIT_FOLLOW_UP_MS = 8_000;
const MIN_REVIEW_WORDS = 5;
/** After raising its hand, it speaks at a pause; past this it posts in the chat instead. */
const FLOOR_WAIT_MS = 30_000;
/** "Send it in the chat", "post the numbers", "share the link": write the answer instead of saying it. */
const CHAT_REQUEST =
  /\b(in|into|to|on) the chat\b|\b(send|post|drop|share|write|paste)\b.{0,40}\b(links?|details|summary|numbers|list|steps)\b/i;
const CHAT_LIMIT = 480;
const CHAT_ACK = "Sure, I'll put it in the chat.";

/** Split a written answer into messages Meet's chat accepts, on line breaks where it can. */
function chatChunks(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    for (let rest = line; ;) {
      const piece =
        rest.length > CHAT_LIMIT
          ? rest.slice(
              0,
              rest.lastIndexOf(" ", CHAT_LIMIT) > 0 ? rest.lastIndexOf(" ", CHAT_LIMIT) : CHAT_LIMIT
            )
          : rest;
      rest = rest.slice(piece.length).trimStart();
      if (cur && cur.length + 1 + piece.length > CHAT_LIMIT) {
        out.push(cur);
        cur = piece;
      } else cur = cur ? cur + "\n" + piece : piece;
      if (!rest) break;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}
/** After an answer, follow-ups from the same person (or any question) need no name for this long. */
const CONVERSATION_MS = 25_000;
const FOLLOW_UP =
  /\?\s*$|^(and|but|so why|what|why|how|when|where|who|which|can|could|would|should|is|are|was|were|do|does|did|tell|explain|elaborate|go on|say more|more on)\b/i;
const CLOSING =
  /^(ok(ay)?|thanks|thank you|great|perfect|got it|cool|nice|that'?s (all|it|enough))\b/i;
const NOT_A_NAME =
  /^(ok(ay)?|so|well|yes|yeah|no|right|and|but|hmm|um|oh|also|sure|great|thanks)$/i;
/** "Eman, what do you think?": a question to a colleague, not to the bot. */
const toSomeoneElse = (text: string) => {
  const m = /^([A-ZÀ-Ž][\p{L}]+),/u.exec(text.trim());
  return !!m && !NOT_A_NAME.test(m[1]!);
};

const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const quoted = (quote: string, sources: BrainSource[]) =>
  sources.some((s) => squash(s.title + " " + s.body).includes(squash(quote)));

function sentencesOf(text: string): string[] {
  const s = createSentenceSplitter();
  const out = s.push(text + " ");
  const rest = s.flush();
  return rest ? [...out, rest] : out;
}

export function createAgent(o: AgentOptions) {
  const now = o.now ?? Date.now;
  const today = o.today ?? (() => new Date().toISOString().slice(0, 10));
  const log = o.log ?? (() => {});
  const transcript = createTranscript({ settleMs: o.settleMs ?? 900, questionSettleMs: 450 });
  const policy = createPolicy({ mode: o.mode });
  const lastText = new Map<string, string>();
  const prefetched = new Map<
    string,
    { at: number; request: string; sources: Promise<BrainSource[]> }
  >();
  const talkingOver = new Map<string, number>();
  const toReview: { u: Utterance; kind: "claim" | "proposal" }[] = [];
  let paused = false;
  let gone = false;
  let lastHumanAt = now();
  let awaiting: { speaker: string; until: number } | null = null;
  let engaged: { speaker: string; until: number } | null = null;
  let lastAnswer: string | null = null;
  let floor: { d: Delivery; since: number } | null = null;
  let toldMuted = false;
  let toldTime = false;
  let speechToken = 0;
  let work: Promise<unknown> = Promise.resolve();
  let reviewing: Promise<void> | null = null;
  let lastReviewAt = -Infinity;
  let ticking = false;

  const isSelf = (speaker: string) =>
    o.selfLabels.some((l) => l.toLowerCase() === speaker.trim().toLowerCase());
  const voiced = () => (o.voice ?? true) && policy.mode() !== "quiet";
  const show = (
    state: "listening" | "thinking" | "speaking" | "paused",
    card?: { title: string; lines: string[] }
  ) => {
    void o.io.show?.(state, card)?.catch(() => {});
  };
  const later = (job: () => Promise<unknown>) => {
    work = work.then(job).catch((err: unknown) => log({ type: "error", error: String(err) }));
  };
  const recent = () =>
    transcript
      .history()
      .slice(-12)
      .map((u) => ({ speaker: isSelf(u.speaker) ? "Jarvis" : u.speaker, text: u.text }));

  async function search(q: string): Promise<BrainSource[]> {
    return o.brain.search(q).catch((err: unknown) => {
      log({ type: "brain_error", error: String(err) });
      return [];
    });
  }

  /** The dashboard's own figures for the period a question names (default: last 30 days). */
  async function numbers(text: string): Promise<BrainSource[]> {
    const p = parsePeriod(text, today());
    try {
      const out = await o.brain.call(
        "get_business_numbers",
        p ? { since: p.since, until: p.until } : { days: 30 }
      );
      return [
        {
          n: 0,
          kind: "numbers",
          title: "AP dashboard, " + (p ? p.since + " to " + p.until : "last 30 days"),
          id: "ap/business-numbers",
          body: out.replace(/\s+/g, " ").slice(0, 1500),
        },
      ];
    } catch (err) {
      log({ type: "brain_error", error: String(err) });
      return [];
    }
  }

  /** Brain records for a question or statement: search, plus the dashboard for a number question. */
  async function gather(text: string): Promise<BrainSource[]> {
    const [found, nums] = await Promise.all([
      search(text),
      NUMBER_QUESTION.test(text) ? numbers(text) : Promise.resolve([]),
    ]);
    return [...found, ...nums];
  }

  async function sayAll(text: string, card?: { title: string; lines: string[] }) {
    const token = ++speechToken;
    show("speaking", card);
    for (const s of sentencesOf(text)) {
      if (token !== speechToken) break;
      await o.io.say(s);
    }
    show("listening");
  }

  async function answer(speaker: string, request: string) {
    const started = now();
    if (await o.io.hasOutsiders?.().catch(() => true)) {
      await o.io.chat(
        "Someone from outside LoveIQ is on this call, so I won't share company records here."
      );
      log({ type: "refused_outsiders", speaker });
      return;
    }
    const muted = (await o.io.isMuted?.().catch(() => false)) ?? false;
    if (muted && !toldMuted) {
      toldMuted = true;
      await o.io.chat("I'm muted, so I'll answer here in the chat.");
    }
    show("thinking");
    const token = ++speechToken;
    let started_talking = false;
    let speech: Promise<void> = Promise.resolve();
    const speak = (s: string) => {
      if (!voiced() || muted) return;
      if (!started_talking) {
        started_talking = true;
        show("speaking");
      }
      speech = speech.then(() => (token === speechToken ? o.io.say(s) : undefined));
    };
    const filler =
      voiced() && !muted
        ? setTimeout(() => !started_talking && speak(FILLER), o.fillerAfterMs ?? 900)
        : null;
    try {
      const pre = prefetched.get(speaker);
      prefetched.delete(speaker);
      const sources = await (pre && started - pre.at < PREFETCH_FRESH_MS
        ? pre.sources
        : gather(request));
      const written = CHAT_REQUEST.test(request);
      if (written) {
        if (filler) clearTimeout(filler);
        speak(CHAT_ACK);
      }
      const splitter = createSentenceSplitter();
      const a = await o.answerer.ask(
        answerPrompt({
          recent: recent(),
          snippets: snippetsForPrompt(sources, 300, written),
          speaker,
          request,
          written,
        }),
        (t) => {
          if (filler) clearTimeout(filler);
          if (!written) splitter.push(t).forEach(speak);
        }
      );
      if (filler) clearTimeout(filler);
      if (a.isError) {
        log({ type: "answer_error", detail: a.text });
        await o.io.chat("Sorry, I can't answer right now.");
        return;
      }
      const rest = splitter.flush();
      if (rest && !written) speak(rest);
      await speech;
      if (written) {
        for (const chunk of chatChunks(a.text)) await o.io.chat(chunk);
        engaged = { speaker, until: now() + CONVERSATION_MS };
        lastAnswer = a.text;
        log({
          type: "written_answer",
          speaker,
          request,
          ms: now() - started,
          chars: a.text.length,
        });
        return;
      }
      const ids = sources
        .slice(0, 2)
        .map((s) => s.id)
        .filter(Boolean);
      await o.io.chat(a.text + (ids.length ? "\nSources: " + ids.join(", ") : ""));
      engaged = { speaker, until: now() + CONVERSATION_MS };
      lastAnswer = a.text;
      log({
        type: "answer",
        speaker,
        request,
        ms: now() - started,
        firstTextMs: a.firstTextMs,
        sources: ids,
      });
    } finally {
      if (filler) clearTimeout(filler);
      show(paused ? "paused" : "listening");
    }
  }

  async function command(c: Command) {
    log({ type: "command", command: c });
    if (c.kind === "pause") {
      paused = true;
      speechToken++;
      await o.io.stopSpeaking();
      show("paused");
      await o.io.chat('Paused. Say "Jarvis, resume" when you need me.');
    } else if (c.kind === "resume") {
      paused = false;
      show("listening");
      await o.io.chat("I'm back.");
    } else if (c.kind === "leave") {
      gone = true;
      speechToken++;
      await o.io.stopSpeaking();
      await o.io.chat("Leaving the call. Bye!");
      await o.io.leave();
    } else if (c.kind === "repeat") {
      if (lastAnswer) await sayAll(lastAnswer);
    } else if (c.kind === "shorter") {
      if (!lastAnswer) return;
      const a = await o.answerer.ask("Say your last answer again in one short spoken sentence.");
      if (a.isError) return;
      lastAnswer = a.text;
      if (voiced()) await sayAll(a.text);
      else await o.io.chat(a.text);
    } else {
      policy.setMode(c.mode);
      await o.io.chat(MODE_LINES[c.mode]);
    }
  }

  async function review(item: { u: Utterance; kind: "claim" | "proposal" }) {
    const { u } = item;
    if (!o.checker) return;
    const sorted = await o.checker.ask(
      sortPrompt({ speaker: u.speaker, statement: u.text, recent: recent() })
    );
    const s = sorted.isError ? null : parseSort(sorted.text);
    const kind = s?.kind ?? item.kind;
    if (kind === "none") return;
    const sources = await gather(s?.query || u.text);
    if (!sources.length) return;
    const snippets = snippetsForPrompt(sources, 600);
    const since = transcript
      .history()
      .filter((h) => h.startedAt > u.endedAt && !isSelf(h.speaker))
      .map((h) => ({ speaker: h.speaker, text: h.text }));
    if (kind === "claim") {
      const a = await o.checker.ask(
        checkPrompt({ speaker: u.speaker, statement: u.text, snippets })
      );
      const v = a.isError ? null : parseCheck(a.text);
      log({ type: "check", statement: u.text, verdict: v });
      if (!v || !v.contradiction || v.confidence < 0.75 || !v.correction || !v.quote) return;
      if (!quoted(v.quote, sources))
        return log({
          type: "check_dropped",
          reason: "the quote is not in the brain's text",
          quote: v.quote,
        });
      if (o.deep) {
        const b = await o.deep.ask(
          checkPrompt({ speaker: u.speaker, statement: u.text, snippets })
        );
        const w = b.isError ? null : parseCheck(b.text);
        if (!w || !w.contradiction || w.confidence < 0.6)
          return log({ type: "check_dropped", reason: "the strong reviewer disagrees" });
      }
      policy.flag(
        {
          kind: "correction",
          id: String(u.endedAt),
          claim: u.text,
          correction: v.correction,
          quote: v.quote,
          source: v.source || sources[0]!.id,
          keys: [...v.keys, ...(s?.keys ?? [])],
          at: now(),
        },
        since
      );
    } else {
      if (!o.deep) return;
      const a = await o.deep.ask(
        challengePrompt({ speaker: u.speaker, statement: u.text, recent: recent(), snippets })
      );
      const c = a.isError ? null : parseChallenge(a.text);
      log({ type: "challenge_review", statement: u.text, verdict: c });
      if (!c || !c.challenge || c.confidence < 0.75 || !c.point || !c.quote) return;
      if (!quoted(c.quote, sources))
        return log({
          type: "challenge_dropped",
          reason: "the quote is not in the brain's text",
          quote: c.quote,
        });
      policy.flag(
        {
          kind: "challenge",
          minTurns: 1,
          id: String(u.endedAt),
          claim: u.text,
          correction: c.point,
          quote: c.quote,
          source: c.source || sources[0]!.id,
          keys: [],
          at: now(),
        },
        since
      );
    }
  }

  async function deliver(d: Delivery) {
    const f = d.flag;
    if (await o.io.hasOutsiders?.().catch(() => true))
      return log({ type: "refused_outsiders", kind: f.kind ?? "correction" });
    if (o.io.raiseHand) void o.io.raiseHand(false).catch(() => {});
    const label = f.kind === "challenge" ? "Suggestion" : "Correction";
    if (d.action === "speak" && voiced())
      await sayAll(f.correction, { title: label, lines: [f.quote, f.source] });
    await o.io.chat(`${label}: ${f.correction}\n"${f.quote}" (${f.source})`);
    log({ type: f.kind ?? "correction", action: d.action, claim: f.claim, source: f.source });
  }

  function handle(u: Utterance) {
    if (isSelf(u.speaker)) return;
    policy.heard(u);
    const addr = parseAddress(u.text, o.names);
    const t = now();
    if (
      floor &&
      addr.addressed &&
      (!addr.request ||
        /^(go ahead|yes|yeah|please|sure|go on|what is it|tell us)\b/i.test(addr.request))
    ) {
      const d = floor.d;
      floor = null;
      later(() => deliver(d));
      return;
    }
    let request: string | null = null;
    if (addr.addressed) {
      if (addr.command) {
        const c = addr.command;
        later(() => command(c));
        return;
      }
      if (paused) return;
      if (!addr.request) {
        awaiting = { speaker: u.speaker, until: t + AWAIT_FOLLOW_UP_MS };
        if (voiced()) later(() => sayAll("Yes?"));
        return;
      }
      request = addr.request;
    } else if (!paused && awaiting && awaiting.speaker === u.speaker && t <= awaiting.until) {
      request = u.text;
    } else if (!paused && engaged && t <= engaged.until && !toSomeoneElse(u.text)) {
      const words = u.text.trim().split(/\s+/).length;
      if (CLOSING.test(u.text.trim()) && words <= 5) {
        if (/thank/i.test(u.text)) void o.io.react?.("👍")?.catch(() => {});
        engaged = null;
        return;
      }
      if ((u.speaker === engaged.speaker || /\?\s*$/.test(u.text)) && FOLLOW_UP.test(u.text.trim()))
        request = u.text;
    }
    if (request) {
      awaiting = null;
      const r = request;
      later(() => answer(u.speaker, r));
      return;
    }
    const mode = policy.mode();
    if (
      paused ||
      !o.checker ||
      (mode !== "correct" && mode !== "suggest") ||
      u.text.split(/\s+/).length < MIN_REVIEW_WORDS
    )
      return;
    const kind = PROPOSAL.test(u.text) ? "proposal" : CHECKABLE.test(u.text) ? "claim" : null;
    if (!kind) return;
    toReview.push({ u, kind });
    if (toReview.length > 4) toReview.shift();
  }

  return {
    /** A captions update from the page: every visible speaker turn and its text. */
    onCaptions(blocks: CaptionBlock[], at: number) {
      for (const b of blocks) {
        if (lastText.get(b.id) === b.text) continue;
        lastText.set(b.id, b.text);
        transcript.push({ blockId: b.id, speaker: b.speaker, text: b.text, at });
        if (isSelf(b.speaker)) continue;
        lastHumanAt = at;
        if (paused) continue;
        // Start the brain search while they are still talking.
        const addr = parseAddress(b.text, o.names);
        if (addr.addressed && !addr.command && addr.request.split(/\s+/).length >= 3) {
          const pre = prefetched.get(b.speaker);
          if (!pre || at - pre.at > 10_000 || addr.request.length > pre.request.length + 15) {
            prefetched.set(b.speaker, { at, request: addr.request, sources: gather(addr.request) });
          }
        }
      }
    },

    /** Load the meeting brief into the models before the call, so most answers need no search. */
    async prime(brief: string) {
      const msg = briefMessage(brief);
      await Promise.all([o.answerer.ask(msg), o.deep?.ask(msg)]);
      log({ type: "brief", chars: brief.length });
    },

    /** Run often (every 250 ms): finish turns, yield to talk-over, review, deliver. */
    async tick() {
      if (gone || ticking) return;
      ticking = true;
      try {
        const t = now();
        for (const u of transcript.tick(t)) handle(u);
        if (o.endsAt !== undefined && !toldTime && t >= o.endsAt - 5 * 60_000 && t < o.endsAt) {
          toldTime = true;
          void o.io.chat("About 5 minutes left in this meeting.").catch(() => {});
        }
        if ((await o.io.speakingFor()) > 0) {
          for (const l of transcript.live()) {
            if (isSelf(l.speaker)) continue;
            if (!talkingOver.has(l.speaker)) talkingOver.set(l.speaker, l.changedAt);
            if (policy.shouldYield({ humanSpeechMs: t - talkingOver.get(l.speaker)! })) {
              speechToken++;
              await o.io.stopSpeaking();
              show("listening");
              log({ type: "yield", to: l.speaker });
              talkingOver.clear();
              break;
            }
          }
        } else {
          talkingOver.clear();
        }
        if (!reviewing && toReview.length && t - lastReviewAt >= REVIEW_EVERY_MS) {
          lastReviewAt = t;
          const item = toReview.shift()!;
          reviewing = review(item)
            .catch((err: unknown) => log({ type: "review_error", error: String(err) }))
            .finally(() => {
              reviewing = null;
            });
        }
        if (!paused && floor) {
          if (t - floor.since > FLOOR_WAIT_MS) {
            const d: Delivery = { ...floor.d, action: "chat" };
            floor = null;
            later(() => deliver(d));
          } else if (t - floor.since >= 2_500 && t - lastHumanAt >= 2_500) {
            const d = floor.d;
            floor = null;
            later(() => deliver(d));
          }
        } else if (!paused) {
          const d = policy.due({ now: t, silentForMs: t - lastHumanAt });
          if (d && d.action === "speak" && voiced() && o.io.raiseHand) {
            floor = { d, since: t };
            void o.io.raiseHand(true).catch(() => {});
            log({ type: "hand_raised", kind: d.flag.kind ?? "correction" });
          } else if (d) later(() => deliver(d));
        }
      } finally {
        ticking = false;
      }
    },

    /** Resolves once queued answers, commands and reviews have finished (for tests and shutdown). */
    async idle() {
      for (let i = 0; i < 20; i++) {
        const w = work;
        const r = reviewing;
        await Promise.all([w, r]);
        if (w === work && r === reviewing) return;
      }
    },

    mode: () => policy.mode(),
    history: () => transcript.history(),
  };
}
