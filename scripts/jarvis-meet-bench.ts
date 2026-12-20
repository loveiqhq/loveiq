/**
 * The bot's test bench: meeting questions through the same pieces as a call (the brain, the four
 * Claude sessions, the pre-call numbers, the number check and the look for why a number moved),
 * without Meet, timed, and checked for what went wrong in calls before: an answer taken back
 * mid-sentence, a reason guessed out loud (20 Dec), a figure the records don't hold, no answer, a
 * slow first word, a long answer, the wrong language. Each run is saved next to the call logs and
 * compared with the last one; answers never go in the repo.
 *
 *   npx tsx scripts/jarvis-meet-bench.ts            the built-in cases
 *   ~/.config/jarvis-meet/bench.json                ["question", ["question", "follow-up"], ...] instead
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { BOT_NAMES } from "@features/meet/server/addressing";
import { createAgent } from "@features/meet/server/agent";
import { parsePeriod } from "@features/meet/server/period";
import { createBrainClient } from "@features/meet/server/brain";
import { buildBrief, parseCommitments } from "@features/meet/server/brief";
import { createClaudeSession } from "@features/meet/server/claude";
import type { Lang } from "@features/meet/server/language";
import {
  answerSystemPrompt,
  FILLERS,
  READ_TOOLS,
  reviewerSystemPrompt,
  THINK_FILLERS,
  thinkerSystemPrompt,
} from "@features/meet/server/prompts";
import { FIGURES as GOLD, type Metric } from "@features/meet/server/dashboard";
import { FILLERS_BY_LANG, THINK_FILLERS_BY_LANG } from "@features/meet/server/language";

const DIR = join(homedir(), ".config", "jarvis-meet");
const OUT = join(homedir(), ".local", "share", "jarvis-meet", "bench");
/** A number question's right answer, read from the dashboard at run time (20 Dec). */
type Gold = { metric: Metric; period: "last month" | "this month" };
type Case = { turns: string[]; lang?: Lang; long?: boolean; gold?: Gold; miss?: boolean };
/**
 * The accuracy set (`--accuracy`, nightly at 02:00): wider questions, each asked whole so the
 * database is asked once, and the number questions checked against the dashboard (20 Dec).
 */
const ACCURACY: Case[] = [
  {
    turns: ["How many sales did we have last month?"],
    gold: { metric: "sales", period: "last month" },
  },
  {
    turns: ["What was our revenue last month?"],
    gold: { metric: "revenue", period: "last month" },
  },
  {
    turns: ["How many visitors did we have last month?"],
    gold: { metric: "visitors", period: "last month" },
  },
  {
    turns: ["How many surveys were finished last month?"],
    gold: { metric: "submissions", period: "last month" },
  },
  {
    turns: ["How much did we spend on Google Ads last month?"],
    gold: { metric: "ad_spend", period: "last month" },
  },
  { turns: ["What was our CAC last month?"], gold: { metric: "cac", period: "last month" } },
  {
    turns: ["How many sales do we have so far this month?"],
    gold: { metric: "sales", period: "this month" },
  },
  { turns: ["Which device brings the most sales this month?"] },
  { turns: ["Compare October and November sales."] },
  { turns: ["What does Fatih work on?"] },
  { turns: ["What's on the Board for this week?"] },
  { turns: ["What did we decide about the newsletter?"] },
  { turns: ["What was said in Slack about the AWS migration?"] },
  { turns: ["How many reports did we sell this month, and how many were full reports?"] },
  {
    turns: ["Wie hoch war der Umsatz letzten Monat?"],
    lang: "de",
    gold: { metric: "revenue", period: "last month" },
  },
  {
    turns: ["Koliko smo imali posjetilaca prošlog mjeseca?"],
    lang: "bs",
    gold: { metric: "visitors", period: "last month" },
  },
];
const ACCURACY_RUN = process.argv.includes("--accuracy");
/**
 * What real calls of the last week couldn't answer ("I don't have…"), asked again each night so a
 * fix shows up as answered (the first step of learning from its misses, 20 Dec): five at most,
 * from calls it joined (never its test calls), the question as it was asked.
 */
function recentMisses(): Case[] {
  const logs = join(homedir(), ".local", "share", "jarvis-meet");
  const since = Date.now() - 7 * 86_400_000;
  const asked = new Set<string>();
  for (const name of readdirSync(logs).filter(
    (n) => /^\d{4}-.+\.jsonl$/.test(n) && !n.endsWith("-new.jsonl")
  )) {
    const at = Date.parse(name.slice(0, 19).replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3"));
    if (!(at >= since)) continue;
    for (const line of readFileSync(join(logs, name), "utf8").split("\n")) {
      if (!line.includes('"type":"answer"')) continue;
      try {
        const e = JSON.parse(line) as { request?: string; text?: string };
        if (e.request && e.text && NO_ANSWER.test(e.text.trim())) asked.add(e.request.trim());
      } catch {
        // a torn line
      }
    }
  }
  return [...asked].slice(0, 5).map((q) => ({ turns: [q], miss: true }));
}
/** The digits of a figure, however it is written ("€1,384.97", "57,71", "9.609"). */
const digits = (s: string) => s.replace(/\D/g, "");
const CASES: Case[] = [
  { turns: ["How many reports did we sell last month?", "And the month before?"] },
  { turns: ["What was our revenue in November?"] },
  { turns: ["How many people finished the survey last week?"] },
  { turns: ["What price test is running right now?"] },
  { turns: ["What did we decide about Pricing 3.0?"] },
  { turns: ["Which landing page are we showing now?"] },
  { turns: ["When did the newsletter go live?"] },
  { turns: ["What did we promise in the last LoveIQ Sync?"] },
  { turns: ["Who is working on the AWS migration?"] },
  { turns: ["What is our paid conversion rate this month?"] },
  { turns: ["Why did sales change after October?"] },
  { turns: ["Which country do most buyers come from?"] },
  { turns: ["Did the price change in December work?"], long: true },
  { turns: ["What do you think about a one-step checkout?"], long: true },
  { turns: ["How's your day going?"] },
  { turns: ["What is our churn rate in Japan?"] },
  { turns: ["Wie viele Berichte haben wir letzten Monat verkauft?"], lang: "de" },
  { turns: ["Koliko smo izvještaja prodali prošlog mjeseca?"], lang: "bs" },
];
/** An answer that says it has nothing. */
const NO_ANSWER = /^(I don't|I do not|I couldn't|I can't|I'm not sure|There's no|No record)/i;
/** Taken back mid-answer ("Paid sales fell from 21… actually, I can't confirm", 20 Dec). */
const RETRACT =
  /\b(?:actually,? I|I should correct|I misspoke|scratch that|let me correct|I shouldn'?t have said|sorry, I meant|disregard (?:my|that|the)|ignore my|I was wrong|take (?:that|it) back)\b/i;
const GUESSED_WHY =
  /\b(?:can'?t|cannot|couldn'?t) (?:confirm|verify|tell)(?: a| the)? (?:reason|why)|no (?:clear )?reason (?:in|from) (?:these|the) records/i;
const SPOKEN_IN: Record<Lang, RegExp> = {
  en: /\b(?:the|we|our|and|is|was|in|for|you|I|it|to|a|of)\b/i,
  de: /\b(?:wir|haben|und|der|die|das|im|Berichte|verkauft|letzten)\b/i,
  bs: /\b(?:smo|je|su|prodali|izvje\w*|mjesec\w*)\b/i,
};
const FILLER = new Set<string>([
  ...FILLERS,
  ...THINK_FILLERS,
  ...Object.values(FILLERS_BY_LANG).flat(),
  ...Object.values(THINK_FILLERS_BY_LANG).flat(),
]);
const secret = (n: string) => readFileSync(join(DIR, n), "utf8").trim();
/** Every other Claude seat on this Mac (claude-token.*): a session moves on when one is used up. */
const claudeSeats = () =>
  readdirSync(DIR)
    .filter((f) => /^claude-token\.\w/.test(f))
    .sort()
    .map((f) => secret(f));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const cases: Case[] = ACCURACY_RUN
    ? [...ACCURACY, ...recentMisses()]
    : existsSync(join(DIR, "bench.json"))
      ? // a question, or a list of turns (a follow-up after its question)
        (JSON.parse(readFileSync(join(DIR, "bench.json"), "utf8")) as (string | string[])[]).map(
          (q) => ({ turns: Array.isArray(q) ? q : [q] })
        )
      : CASES;
  const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: secret("claude-token") };
  const today = new Date().toISOString().slice(0, 10);
  const answerer = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: answerSystemPrompt(today),
    env,
    model: "haiku",
  });
  const checker = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: reviewerSystemPrompt(),
    env,
    model: "haiku",
  });
  const deep = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: reviewerSystemPrompt(),
    env,
    model: "sonnet",
    effort: "medium",
  });
  // the thinker reads the brain through the MCP config the bot keeps (0600); none: no thinker
  const mcpConfig = join(DIR, "mcp-brain.json");
  const thinker = existsSync(mcpConfig)
    ? createClaudeSession({
        seats: claudeSeats(),
        systemPrompt: thinkerSystemPrompt(today),
        env,
        model: "sonnet",
        effort: "medium",
        mcpConfig,
        allowedTools: READ_TOOLS.map((t) => `mcp__brain__${t}`),
        timeoutMs: 120_000,
      })
    : undefined;
  answerer.warm();
  checker.warm();
  deep.warm();
  thinker?.warm();
  const brain = createBrainClient({
    url: "https://www.loveiq.org/api/mcp",
    token: secret("brain-token"),
  });
  const said: string[] = [];
  const chats: string[] = [];
  const events: Record<string, unknown>[] = [];
  const sayAt: number[] = [];
  // its own words come back as Meet's captions of "You", as in a call: it sees what it answered
  let selfId = 0;
  let selfText = "";
  const agent = createAgent({
    io: {
      chat: async (s) => void chats.push(s),
      say: async (s) => {
        said.push(s);
        sayAt.push(Date.now());
        selfText = (selfText + " " + s).trim();
        agent.onCaptions([{ id: `self${selfId}`, speaker: "You", text: selfText }], Date.now());
      },
      stopSpeaking: async () => {},
      speakingFor: async () => 0,
      leave: async () => {},
      hasOutsiders: async () => false,
      captionLanguage: async () => true,
    },
    brain,
    answerer,
    checker,
    deep,
    thinker,
    mode: "answer",
    names: BOT_NAMES,
    selfLabels: ["You"],
    log: (e) => void events.push(e),
  });
  // the pre-call numbers and the open promises, as a call gets them
  const [brief, open] = await Promise.all([
    buildBrief(brain, today).catch(() => ""),
    brain
      .call("meeting_promises", {})
      .then(parseCommitments)
      .catch(() => []),
  ]);
  await agent.prime(brief, open);
  // the right answers, from the dashboard, once per period
  const golden = new Map<string, string>();
  for (const name of [...new Set(cases.flatMap((c) => (c.gold ? [c.gold.period] : [])))]) {
    const p = parsePeriod(name, today);
    if (p) golden.set(name, await brain.call("get_business_numbers", p).catch(() => ""));
  }
  const results: {
    q: string;
    lang: Lang;
    firstSoundMs: number | null;
    ms: number;
    words: number;
    said: string;
    chats: string[];
    flags: string[];
    via: string;
    gatherMs: number;
    claudeFirstMs: number;
  }[] = [];
  let n = 0;
  for (const c of cases) {
    // a pause between cases: each question runs heavy queries on the production database, and
    // a burst of them set off its low-memory alarm (20 Dec)
    if (n) await sleep(20_000);
    const lang = c.lang ?? "en";
    await agent.listenIn(lang);
    const speaker = "Bench " + ++n;
    for (const [i, q] of c.turns.entries()) {
      const s0 = said.length;
      const c0 = chats.length;
      const e0 = events.length;
      selfId++;
      selfText = "";
      // a follow-up comes without the name, as people ask them
      const words = (i === 0 ? (lang === "bs" ? "Džarvis, " : "Jarvis, ") + q : q).split(" ");
      // the accuracy set asks each question whole: one lookup, not one per word
      for (let k = ACCURACY_RUN ? words.length : 1; k <= words.length; k++) {
        agent.onCaptions(
          [{ id: `q${n}-${i}`, speaker, text: words.slice(0, k).join(" ") }],
          Date.now()
        );
        if (k < words.length) {
          await sleep(400);
          await agent.tick();
        }
      }
      // the clock starts at the last word, the wait a person feels
      const t = Date.now();
      const done = () =>
        events
          .slice(e0)
          .some((e) => ["answer", "written_answer", "refused_outsiders"].includes(String(e.type)));
      while (Date.now() - t < 60_000 && !done()) {
        await sleep(100);
        await agent.tick();
      }
      // and everything after it: the number check, the look for why, the deeper look
      await agent.idle();
      const ms = Date.now() - t;
      const mine = said.slice(s0);
      const firstReal = mine.findIndex((s) => !FILLER.has(s));
      const firstSoundMs = firstReal < 0 ? null : sayAt[s0 + firstReal]! - t;
      const text = mine.filter((s) => !FILLER.has(s)).join(" ");
      const answer = events.slice(e0).find((e) => e.type === "answer");
      const words2 = text.split(/\s+/).filter(Boolean).length;
      const flags = [
        ...(!text ? ["no answer"] : NO_ANSWER.test(text) ? ["says it has nothing"] : []),
        ...(RETRACT.test(text) ? ["takes something back"] : []),
        ...(GUESSED_WHY.test(text) ? ["guesses at a reason out loud"] : []),
        ...chats
          .slice(c0)
          .filter((x) => x.startsWith("Checking my numbers"))
          .map((x) => "unconfirmed: " + x.slice(0, 160)),
        ...(firstSoundMs !== null && firstSoundMs > 4_000 ? [`slow: ${firstSoundMs} ms`] : []),
        ...(!c.long && words2 > 45 ? [`long: ${words2} words`] : []),
        ...(text && !SPOKEN_IN[lang].test(text) ? [`not in ${lang}`] : []),
        ...(() => {
          if (!c.gold || i > 0) return [];
          const right = GOLD[c.gold.metric].exec(golden.get(c.gold.period) ?? "")?.[1];
          if (!right) return ["no right answer to check against"];
          const said2 = (text.match(/\d[\d.,]*/g) ?? []).map(digits);
          return said2.includes(digits(right)) ? [] : [`wrong number: the dashboard says ${right}`];
        })(),
      ];
      results.push({
        q,
        lang,
        firstSoundMs,
        ms,
        words: words2,
        // kept on this machine only, to see what to fix
        said: text,
        chats: chats.slice(c0),
        flags,
        via: String(answer?.via ?? ""),
        gatherMs: Number(answer?.gatherMs ?? 0),
        claudeFirstMs: Number(answer?.firstTextMs ?? 0),
      });
      console.log(
        `${flags.length ? "FLAG " + flags.join("; ") : "ok"} | ${firstSoundMs ?? "-"} ms | ${q}`
      );
    }
  }
  await agent.listenIn("en");
  for (const s of [answerer, checker, deep, thinker]) s?.close();
  const summary = {
    at: new Date().toISOString(),
    answered:
      results.filter((r) => r.said && !NO_ANSWER.test(r.said)).length + "/" + results.length,
    flagged: results.filter((r) => r.flags.length).length,
    medianFirstSoundMs: median(results.map((r) => r.firstSoundMs ?? r.ms)),
    medianWords: median(results.map((r) => r.words)),
    unconfirmed: results.reduce(
      (k, r) => k + r.flags.filter((f) => f.startsWith("unconfirmed")).length,
      0
    ),
    medianBrainMs: median(results.map((r) => r.gatherMs)),
    medianClaudeFirstMs: median(results.map((r) => r.claudeFirstMs)),
    set: ACCURACY_RUN ? "accuracy" : "bench",
    // last week's unanswered questions from real calls, asked again: how many it answers now
    misses: (() => {
      const again = results.filter((r) => cases.some((c) => c.miss && c.turns[0] === r.q));
      return {
        asked: again.length,
        answered: again.filter((r) => r.said && !NO_ANSWER.test(r.said)).length,
      };
    })(),
    // the number questions with a right answer, and how many it got right
    gold: (() => {
      const checked = cases
        .map((c, k) => (c.gold ? results.find((r) => r.q === c.turns[0]) : undefined))
        .filter((r, k) => r && cases[k]?.gold);
      return {
        right: checked.filter((r) => !r!.flags.some((f) => f.startsWith("wrong number"))).length,
        of: checked.length,
      };
    })(),
  };
  mkdirSync(OUT, { recursive: true });
  // the last run of the same set, to compare with
  const before = readdirSync(OUT)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .find(
      (f) =>
        ((JSON.parse(readFileSync(join(OUT, f), "utf8")) as { summary: { set?: string } }).summary
          .set ?? "bench") === summary.set
    );
  const last = before
    ? (JSON.parse(readFileSync(join(OUT, before), "utf8")) as { summary: typeof summary }).summary
    : null;
  writeFileSync(
    join(OUT, summary.at.replace(/[:.]/g, "-") + ".json"),
    JSON.stringify({ summary, results }, null, 2)
  );
  console.log(
    "BENCH " + JSON.stringify(summary) + (last ? " | before: " + JSON.stringify(last) : "")
  );
  process.exit(0);
}

void main();
