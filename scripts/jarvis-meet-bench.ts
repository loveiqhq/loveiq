/**
 * The bot's test bench: typical meeting questions through the real bot (brain, Claude, the
 * number check) without Meet, timed. It catches a prompt or model change that makes answers
 * slower, wordier or less sure of their numbers. Each run is saved next to the call logs and
 * compared with the last one; answers never go in the repo.
 *
 *   npx tsx scripts/jarvis-meet-bench.ts            the built-in questions
 *   ~/.config/jarvis-meet/bench.json                ["question", ...] to use others instead
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { createAgent } from "@features/meet/server/agent";
import { createBrainClient } from "@features/meet/server/brain";
import { createClaudeSession } from "@features/meet/server/claude";
import { answerSystemPrompt, reviewerSystemPrompt } from "@features/meet/server/prompts";

const DIR = join(homedir(), ".config", "jarvis-meet");
const OUT = join(homedir(), ".local", "share", "jarvis-meet", "bench");
const QUESTIONS = [
  "How many reports did we sell last month?",
  "What was our revenue in November?",
  "How many people finished the survey last week?",
  "What price test is running right now?",
  "What did we decide about Pricing 3.0?",
  "Which landing page are we showing now?",
  "When did the newsletter go live?",
  "What did we promise in the last LoveIQ Sync?",
  "Who is working on the AWS migration?",
  "What is our paid conversion rate this month?",
  "Why did sales change after October?",
  "Which country do most buyers come from?",
];
/** An answer that says it has nothing. */
const NO_ANSWER = /^(I don't|I do not|I couldn't|I can't|I'm not sure|There's no|No record)/i;
const secret = (n: string) => readFileSync(join(DIR, n), "utf8").trim();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

async function main() {
  const questions = existsSync(join(DIR, "bench.json"))
    ? (JSON.parse(readFileSync(join(DIR, "bench.json"), "utf8")) as string[])
    : QUESTIONS;
  const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: secret("claude-token") };
  const today = new Date().toISOString().slice(0, 10);
  const answerer = createClaudeSession({
    systemPrompt: answerSystemPrompt(today),
    env,
    model: "haiku",
  });
  const deep = createClaudeSession({
    systemPrompt: reviewerSystemPrompt(),
    env,
    model: "sonnet",
    effort: "medium",
  });
  answerer.warm();
  const brain = createBrainClient({
    url: "https://www.loveiq.org/api/mcp",
    token: secret("brain-token"),
  });
  const results: {
    q: string;
    firstSoundMs: number | null;
    ms: number;
    words: number;
    unconfirmed: number;
    answered: boolean;
    said: string;
    flags: string[];
    gatherMs: number;
    claudeFirstMs: number;
  }[] = [];
  for (const q of questions) {
    let t = 0;
    let first: number | null = null;
    const said: string[] = [];
    const chats: string[] = [];
    const events: Record<string, unknown>[] = [];
    const agent = createAgent({
      io: {
        chat: async (s) => void chats.push(s),
        say: async (s) => {
          if (first === null && s !== "One sec.") first = Date.now() - t;
          said.push(s);
        },
        stopSpeaking: async () => {},
        speakingFor: async () => 0,
        leave: async () => {},
      },
      brain,
      answerer,
      deep,
      mode: "answer",
      names: ["jarvis"],
      selfLabels: ["You"],
      log: (e) => void events.push(e),
    });
    // Said the way captions arrive: a word every 0.4 s (about 150 a minute); the clock starts at
    // the last word, which is the wait a person feels. The brain search starts mid-question.
    const words = ("Jarvis, " + q).split(" ");
    for (let i = 1; i <= words.length; i++) {
      agent.onCaptions(
        [{ id: "q", speaker: "Bench", text: words.slice(0, i).join(" ") }],
        Date.now()
      );
      if (i < words.length) {
        await new Promise((r) => setTimeout(r, 400));
        await agent.tick();
      }
    }
    t = Date.now();
    while (Date.now() - t < 60_000 && !chats.length) {
      await new Promise((r) => setTimeout(r, 250));
      await agent.tick();
    }
    await agent.idle();
    const ms = Date.now() - t;
    const answer = chats[0] ?? "";
    results.push({
      q,
      firstSoundMs: first,
      ms,
      words: said.join(" ").split(/\s+/).filter(Boolean).length,
      unconfirmed: chats.filter((c) => c.startsWith("Checking my numbers")).length,
      // a filler ("One sec.") or the usage-limit notice is not an answer (16 Dec: it scored 12/12 while Claude was capped)
      answered:
        !!answer &&
        !/can't answer right now|usage limit/i.test(answer) &&
        answer
          .replace(/\b(one sec|let me look into that|give me a minute|on it)\b[.!]?/gi, "")
          .split(/\s+/)
          .filter(Boolean).length >= 3,
      // kept on this machine only, to see what to fix

      said: said.join(" "),

      gatherMs: Number(events.find((e) => e.type === "answer")?.gatherMs ?? 0),

      claudeFirstMs: Number(events.find((e) => e.type === "answer")?.firstTextMs ?? 0),
      flags: chats.filter((c) => c.startsWith("Checking my numbers")),
    });
    console.log(`${first ?? "-"} ms first sound, ${ms} ms total: ${q}`);
  }
  answerer.close();
  deep.close();
  const summary = {
    at: new Date().toISOString(),
    answered: results.filter((r) => r.answered).length + "/" + results.length,
    medianFirstSoundMs: median(results.map((r) => r.firstSoundMs ?? r.ms)),
    medianWords: median(results.map((r) => r.words)),
    unconfirmed: results.reduce((n, r) => n + r.unconfirmed, 0),
    // a real answer, not "I don't have that here"
    useful:
      results.filter((r) => !NO_ANSWER.test(r.said.replace(/^One sec\.\s*/, ""))).length +
      "/" +
      results.length,
    medianBrainMs: median(results.map((r) => r.gatherMs)),
    medianClaudeFirstMs: median(results.map((r) => r.claudeFirstMs)),
  };
  mkdirSync(OUT, { recursive: true });
  const before = readdirSync(OUT)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .pop();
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
}

void main();
