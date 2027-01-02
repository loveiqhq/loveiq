/**
 * Jarvis in a Google Meet call.
 *
 *   npx tsx scripts/jarvis-meet.ts <meet link | new> [--mode correct|suggest|answer|quiet] [--topic "..."]
 *        [--voice <ElevenLabs voice id>] [--no-voice] [--headless] [--admit]
 *
 * "new" starts a meeting from the bot's own (signed-in) profile and prints its link; --admit
 * lets in whoever knocks, for test calls. Default mode "correct": answers when its name is
 * said and speaks up on a misstated fact or a better option.
 *
 * Test speaker (a second bot that says lines into the call, to test Jarvis without people):
 *   npx tsx scripts/jarvis-meet.ts <meet link> --name "Test Speaker" --say "Jarvis, how many reports did we sell in November?|Thanks"
 *
 * Secrets stay out of the repo, in 0600 files under ~/.config/jarvis-meet/:
 *   claude-token  from `claude setup-token` (the teamwork@ seat): Claude runs on the Team plan, not the API
 *   brain-token   the brain's shared LOVEIQ_MCP_TOKEN, from Parameter Store /loveiq/prod/app/LOVEIQ_MCP_TOKEN
 * The ElevenLabs key comes from ELEVENLABS_API_KEY, ~/.config/jarvis-meet/elevenlabs-key (the Studio) or the
 * macOS keychain item "elevenlabs-mcp".
 *
 * --check tests every service (voice, brain, Claude, the bot's Google sign-in) without joining a call.
 * The bot's Chrome profile is ~/.config/jarvis-meet/chrome-profile (teamwork@ signed in by hand once).
 * Each call writes a JSON-lines log to ~/.local/share/jarvis-meet/.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import type { Mode } from "@features/meet/server/addressing";
import { BOT_NAMES } from "@features/meet/server/addressing";
import { NOTES_PAGE, createAgent } from "@features/meet/server/agent";
import { brainHeaders, createBrainClient } from "@features/meet/server/brain";
import {
  buildBrief,
  ledgerFromFollowUps,
  openFromLedger,
  openQuestions,
  parseCommitments,
  sentBy,
} from "@features/meet/server/brief";
import { weatherLine } from "@features/meet/server/weather";
import { occasionFor, type Occasion } from "@features/meet/server/occasions";
import { callSummary, emptyCall, nobodyCame, trimLog, wordless } from "@features/meet/server/calls";
import { createEot } from "@features/meet/server/eot";
import { createClaudeSession } from "@features/meet/server/claude";
import { openMeet, signedInAs, type CaptionBlock } from "@features/meet/server/meet-page";
import {
  FILLERS,
  THINK_FILLERS,
  INTRO_CHAT,
  INTRO_SPOKEN,
  answerSystemPrompt,
  reviewerSystemPrompt,
  thinkerSystemPrompt,
  READ_TOOLS,
} from "@features/meet/server/prompts";
import { localVoice } from "@features/meet/server/local-voice";
import { speakable } from "@features/meet/server/speakable";
import { playUntil } from "@features/meet/server/speech";
import { SAMPLE_RATE, speechStream } from "@features/meet/server/tts";
import { createEars, earsInstalled, type Heard } from "@features/meet/server/ears";
import { createWatches, watchFile } from "@features/meet/server/watches";
import { buildFace } from "@features/meet/server/face";
import {
  CAPTION_LANGUAGE,
  TTS_LANGUAGE,
  meetingLanguage,
  type Lang,
} from "@features/meet/server/language";

const DIR = join(homedir(), ".config", "jarvis-meet");
/** Birthdays and work anniversaries: a private file on this Mac, never in the repository. */
const occasions = ((): Occasion[] => {
  try {
    return (
      (JSON.parse(readFileSync(join(DIR, "people.json"), "utf8")) as { people?: Occasion[] })
        .people ?? []
    );
  } catch {
    return [];
  }
})();
/** Records never to use, one id a line: wrong ones that are still in the brain (22 Dec). */
const IGNORED = join(DIR, "ignored-records");
const ignored = existsSync(IGNORED)
  ? readFileSync(IGNORED, "utf8").split("\n").filter(Boolean)
  : [];
const LOG_DIR = join(homedir(), ".local", "share", "jarvis-meet");
/** The to-dos of its team calls, for the next calls' check-ins (20 Dec). */
const LEDGER = join(LOG_DIR, "ledger.jsonl");
/** What the records couldn't answer, for a call with the one who'd know (24 Dec). */
const QUESTIONS = join(LOG_DIR, "questions.jsonl");
const linesOf = (path: string) =>
  existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
const BRAIN_URL = "https://www.loveiq.org/api/mcp";
/** ElevenLabs "Sarah": American, reassuring and confident; a female voice (Eman, 15 Dec). */
const VOICE = "EXAVITQu4vr4xnSDxMaL";
const MODES: Mode[] = ["quiet", "answer", "suggest", "correct"];
/** Said often: made once at start, played from memory with no wait. */
const CACHED = [
  ...FILLERS,
  ...THINK_FILLERS,
  "Yes?",
  "Sure, I'll put it in the chat.",
  "Hi!",
  "What can I do for you?",
  "On it.",
  "Give me a minute.",
  "Done.",
  "May I share my screen?",
];

const secret = (name: string) => readFileSync(join(DIR, name), "utf8").trim();
/** Every other Claude seat on this Mac (claude-token.*): a session moves on when one is used up (20 Dec). */
const claudeSeats = () => {
  try {
    return readdirSync(DIR)
      .filter((f) => /^claude-token\.\w/.test(f))
      .sort()
      .map((f) => secret(f));
  } catch {
    return [];
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Names the team wants said a certain way: {"Dželila": "Jeh-lee-la"}. */
const pronunciations = (): Record<string, string> => {
  try {
    return JSON.parse(readFileSync(join(DIR, "pronunciations.json"), "utf8")) as Record<
      string,
      string
    >;
  } catch {
    return {};
  }
};
/** How each person likes answers, by first name: {"Mark": "One sentence, numbers first."}. */
const people = (): Record<string, string> => {
  try {
    return JSON.parse(readFileSync(join(DIR, "people.json"), "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
};
/** How the team took its unasked remarks, by kind, across calls. */
const FEEDBACK = join(LOG_DIR, "feedback.json");
type Tally = Record<string, { liked: number; disliked: number }>;
const tally = (): Tally => {
  try {
    return JSON.parse(readFileSync(FEEDBACK, "utf8")) as Tally;
  } catch {
    return {};
  }
};
/** A kind waved off 3+ times, and more than twice as often as welcomed, is not made any more. */
const mutedKinds = () =>
  Object.entries(tally())
    .filter(([, f]) => f.disliked >= 3 && f.disliked > 2 * f.liked)
    .map(([kind]) => kind);
const noteFeedback = (kind: string, score: number) => {
  const all = tally();
  const f = (all[kind] ??= { liked: 0, disliked: 0 });
  if (score > 0) f.liked++;
  else f.disliked++;
  writeFileSync(FEEDBACK, JSON.stringify(all));
};
/** Meetings it introduced itself in, so a rejoin skips the intro. */
const INTROS = join(LOG_DIR, "intros.json");
const introducedRecently = (code: string) => {
  try {
    const t = (JSON.parse(readFileSync(INTROS, "utf8")) as Record<string, string>)[code];
    return !!t && Date.now() - Date.parse(t) < 6 * 3_600_000;
  } catch {
    return false;
  }
};
const rememberIntro = (code: string) => {
  let all: Record<string, string> = {};
  try {
    all = JSON.parse(readFileSync(INTROS, "utf8")) as Record<string, string>;
  } catch {
    // first meeting
  }
  all[code] = new Date().toISOString();
  writeFileSync(INTROS, JSON.stringify(all));
};

/** Every service the bot needs answers, without joining a call: the deploy smoke test and the daily self-test. */
async function selfCheck(apiKey: string, profileDir: string): Promise<boolean> {
  const steps: [string, () => Promise<string>][] = [
    [
      "voice (ElevenLabs)",
      async () => {
        const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
          headers: { "xi-api-key": apiKey },
        });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const s = (await r.json()) as { character_count?: number; character_limit?: number };
        return `${s.character_count} of ${s.character_limit} credits used`;
      },
    ],
    [
      "brain",
      async () => {
        const brain = createBrainClient({
          url: BRAIN_URL,
          token: secret("brain-token"),
          test: true,
        });
        return `${(await brain.search("pricing", { limit: 1 })).length} result(s)`;
      },
    ],
    [
      "Claude (teamwork@ seat)",
      async () => {
        const c = createClaudeSession({
          seats: claudeSeats(),
          systemPrompt: "Reply with the single word OK.",
          env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: secret("claude-token") },
          model: "haiku",
        });
        const a = await c.ask("ping");
        c.close();
        if (a.isError) throw new Error(a.text.slice(0, 160));
        return `"${a.text.trim().slice(0, 20)}" in ${a.ms} ms`;
      },
    ],
    [
      "Google sign-in (bot's Chrome)",
      async () => {
        const who = await signedInAs(profileDir);
        if (!who) throw new Error("not signed in: sign teamwork@ into the bot's Chrome once");
        return who;
      },
    ],
  ];
  let ok = true;
  for (const [name, run] of steps) {
    try {
      console.log(`ok    ${name}: ${await run()}`);
    } catch (err) {
      ok = false;
      console.log(`FAIL  ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return ok;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      mode: { type: "string", default: "correct" },
      name: { type: "string", default: "Jarvis (AI)" },
      topic: { type: "string" },
      voice: { type: "string", default: VOICE },
      // his own ears: "silent" compares them with Meet's captions, "on" lets them answer, "off"
      ears: { type: "string", default: "silent" },
      "no-voice": { type: "boolean", default: false },
      headless: { type: "boolean", default: false },
      admit: { type: "boolean", default: false },
      model: { type: "string", default: "haiku" },
      "deep-model": { type: "string", default: "sonnet" },
      say: { type: "string" },
      listen: { type: "string", default: "40" },
      // a test call's recording: what he says, or what the test speaker hears of him
      tape: { type: "string" },
      check: { type: "boolean", default: false },
      outsiders: { type: "boolean", default: false },
      // "<email> <their words>", once per person who can't come and sent Jarvis (24 Dec)
      away: { type: "string", multiple: true, default: [] },
      "ends-at": { type: "string" },
      "write-back": { type: "boolean", default: false },
      work: { type: "boolean", default: false },
      "no-share": { type: "boolean", default: false },
      "no-drafts": { type: "boolean", default: false },
      // a tour for this person: three uses for their own job, picked while it joins (24 Dec)
      tour: { type: "string" },
      // a second or third meeting at once: the runner's copy of the profile (chrome-profile-2 or -3)
      profile: { type: "string" },
      // the self-test only: greet the bot's own account, which its test speaker joins as
      "own-account-as": { type: "string" },
    },
  });
  const url = positionals[0] ?? "";
  if (
    !values.check &&
    url !== "new" &&
    !/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(url)
  )
    throw new Error('Give a Google Meet link (https://meet.google.com/abc-defg-hij) or "new"');
  const mode = values.mode as Mode;
  if (!MODES.includes(mode)) throw new Error("--mode is one of " + MODES.join(", "));
  const tester = values.say !== undefined;
  if (values.tape && !tester && url !== "new") throw new Error("--tape records test calls only");
  const endsAt = values["ends-at"] ? Date.parse(values["ends-at"]) : undefined;
  let leftOnPurpose = false;
  if (values.admit && url !== "new")
    throw new Error('--admit lets anyone in: only for test calls the bot starts itself ("new")');

  mkdirSync(LOG_DIR, { recursive: true });
  const logFile = join(
    LOG_DIR,
    new Date().toISOString().replace(/[:.]/g, "-") +
      "-" +
      (url.split("/").pop() ?? "new").slice(0, 12) +
      ".jsonl"
  );
  /** Every event of this call, for the summary AP shows when it ends. */
  const events: Record<string, unknown>[] = [];
  /** True from the moment someone from outside came: no words are kept from then on (24 Dec). */
  let guestCame = !!values.outsiders;
  const log = (e: Record<string, unknown>) => {
    events.push(e);
    appendFileSync(
      logFile,
      JSON.stringify({ t: new Date().toISOString(), ...(guestCame ? wordless(e) : e) }) + "\n"
    );
  };
  const say = (m: string) => {
    const e = { type: "meet", message: m };
    console.log((guestCame ? wordless(e) : e).message);
    log(e);
  };

  // ElevenLabs: warn at 80% of the month's credits; above 98% answer in the chat only.
  const apiKey =
    process.env.ELEVENLABS_API_KEY ??
    (existsSync(join(DIR, "elevenlabs-key"))
      ? secret("elevenlabs-key")
      : execFileSync("security", ["find-generic-password", "-s", "elevenlabs-mcp", "-w"])
          .toString()
          .trim());
  if (values.check) {
    process.exitCode = (await selfCheck(apiKey, join(DIR, "chrome-profile"))) ? 0 : 1;
    return;
  }
  let voice = !values["no-voice"];
  try {
    const s = (await (
      await fetch("https://api.elevenlabs.io/v1/user/subscription", {
        headers: { "xi-api-key": apiKey },
      })
    ).json()) as { character_count?: number; character_limit?: number };
    const used = (s.character_count ?? 0) / (s.character_limit || 1);
    log({ type: "voice_credits", used: s.character_count, limit: s.character_limit });
    if (used >= 0.8) say(`ElevenLabs credits ${Math.round(used * 100)}% used this month`);
    if (used >= 0.98) voice = false;
  } catch {
    say("could not read the ElevenLabs credits; going on");
  }

  const pron = pronunciations();
  const cache = new Map<string, Uint8Array[]>();
  // the language its voice speaks: the one Meet's captions were last switched to
  let speechLang: Lang = "en";
  const synth = async (sentence: string) => {
    const chunks: Uint8Array[] = [];
    for await (const pcm of speechStream(speakable(sentence, pron, speechLang), {
      apiKey,
      voiceId: values.voice,
      languageCode: TTS_LANGUAGE[speechLang],
    }))
      chunks.push(pcm);
    return chunks;
  };
  let onCaptions: (blocks: CaptionBlock[], at: number) => void = () => {};
  let onChat: (sender: string, text: string) => void = () => {};
  let onJoined: (name: string) => void = () => {};
  // his own ears beside Meet's captions (ears.ts), when they are installed here
  let onHeard: (h: Heard) => void = () => {};
  const ears =
    !tester && values.ears !== "off" && earsInstalled(process.cwd())
      ? createEars({
          dir: process.cwd(),
          onHeard: (h) => onHeard(h),
          log: ({ type, ...rest }) => say(`${type}: ${JSON.stringify(rest)}`),
        })
      : null;
  // its face on the tile (face.ts); the test speaker keeps the plain tile
  const face = tester ? null : await buildFace(process.cwd());
  if (face) say("face: " + ("code" in face ? "heart" : face.error));
  const meet = await openMeet({
    url,
    botName: values.name,
    // the test speaker: a copy of the bot's signed-in profile (a guest bot gets refused by Meet)
    profileDir: join(
      DIR,
      tester
        ? "chrome-profile-speaker"
        : /^chrome-profile-[23]$/.test(values.profile ?? "")
          ? values.profile!
          : "chrome-profile"
    ),
    headless: values.headless,
    roomNoise: tester,
    tape: values.tape
      ? {
          of: tester ? "ears" : "voice",
          write: (piece, reel) => appendFileSync(values.tape + (reel ? "." + reel : ""), piece),
        }
      : undefined,
    face: face && "code" in face ? face.code : undefined,
    onSound: ears ? (pcm) => ears.push(pcm) : undefined,
    onCaptions: (b, at) => onCaptions(b, at),
    onChat: (s, t) => onChat(s, t),
    onJoined: (n) => onJoined(n),
    log: say,
  });
  // Live tests: while ~/.config/jarvis-meet/debug-shots exists, keep a picture of the bot's own Meet
  // page in LOG_DIR/live.png, every 10 s. Off unless that file is there.
  setInterval(() => {
    if (existsSync(join(homedir(), ".config/jarvis-meet/debug-shots"))) {
      void meet.page.screenshot({ path: join(LOG_DIR, "live.png") }).catch(() => {});
      if (!tester)
        void meet.tileImage().then((u) => {
          if (u)
            writeFileSync(join(LOG_DIR, "tile.jpg"), Buffer.from(u.split(",")[1] ?? "", "base64"));
        });
    }
  }, 10_000).unref();
  let voiceDown = false;
  /** Counts the times he was told to stop: a sentence still coming in then isn't finished (25 Dec). */
  let stops = 0;
  const speak = async (sentence: string, onSound?: () => void) => {
    const at = stops;
    const stopped = () => at !== stops;
    // onSound: once, as its first sound is queued (the agent times the gap people hear by it)
    let first = onSound;
    let moved = false;
    const play = async (pcm: Parameters<typeof meet.play>[0]) => {
      await meet.play(pcm, SAMPLE_RATE);
      first?.();
      first = undefined;
      // each sentence starts with a small movement of its face (a nod)
      if (!moved) {
        moved = true;
        void meet.accent();
      }
    };
    const hit = cache.get(sentence);
    if (hit) return playUntil(stopped, hit, play);
    try {
      const voice = speechStream(speakable(sentence, pron, speechLang), {
        apiKey,
        voiceId: values.voice,
        languageCode: TTS_LANGUAGE[speechLang],
      });
      await playUntil(stopped, voice, play);
    } catch (err) {
      // ElevenLabs failed: the Mac's own voice says it instead.
      log({ type: "voice_fallback", error: String(err) });
      // once a call, where the self-test and AP see it: a day of tests passed on it (22 Dec)
      if (!voiceDown) say("backup voice: " + String(err));
      voiceDown = true;
      await playUntil(stopped, [await localVoice(speakable(sentence, pron))], play);
    }
  };

  if (tester) {
    const j = await meet.join(2 * 60_000);
    say("join: " + j);
    if (j !== "joined") return void (await meet.close(), (process.exitCode = 1));
    await meet.captionsOn();
    // English captions, whatever the last call on this account left (20 Dec)
    await meet.captionLanguage(CAPTION_LANGUAGE.en);
    const seen = new Map<string, string>();
    onCaptions = (blocks) => blocks.forEach((b) => seen.set(b.id, b.speaker + ": " + b.text));
    await sleep(3_000);
    // Lines to say, plus test steps in brackets: [present:file.html] [stop-present]
    // [wait:words] (until someone else's caption has them, up to 3 min), [wait-new:words] (only
    // words said after it starts) [shot:name] [sleep:seconds] [chat:text] [break:what] (chaos night)
    for (const line of values
      .say!.split("|")
      .map((s) => s.trim())
      .filter(Boolean)) {
      const step = /^\[(\w[\w-]*)(?::(.*))?\]$/.exec(line);
      if (step) {
        const [, kind, arg = ""] = step;
        if (kind === "present") {
          await meet.board(readFileSync(arg, "utf8"));
          const ok = await meet.present();
          if (!ok)
            await meet.page
              .screenshot({ path: join(LOG_DIR, "selftest-page-present-failed.png") })
              .catch(() => {});
          say("speaker presenting: " + ok);
        } else if (kind === "stop-present") {
          say("speaker stopped presenting: " + (await meet.stopPresenting()));
        } else if (kind === "chat") {
          await meet.chat(arg).then(
            () => say("speaker chat sent"),
            (err: unknown) => say("speaker chat failed: " + String(err).slice(0, 120))
          );
        } else if (kind === "wait" || kind === "wait-new") {
          const want = new RegExp(arg, "i");
          const until = Date.now() + 180_000;
          let hit = false;
          // across caption lines: Meet can split one sentence over two
          const others = () =>
            [...seen.values()]
              .filter((l) => !/^(You|Test Speaker)\b/.test(l))
              .map((l) => l.replace(/^[^:]*:\s*/, ""))
              .join(" ");
          const from = kind === "wait-new" ? others().length : 0;
          while (Date.now() < until && !(hit = want.test(others().slice(from)))) await sleep(500);
          say(`waited for "${arg}": ${hit ? "seen" : "NOT SEEN"}`);
        } else if (kind === "shot") {
          // what this participant sees: the whole page, and the shared screen alone when someone presents
          await meet.page
            .screenshot({ path: join(LOG_DIR, `selftest-page-${arg}.png`) })
            .catch(() => {});
          const self = await meet.presenting();
          const jpg = self ? null : await meet.screen();
          if (jpg) {
            const file = join(LOG_DIR, `selftest-shot-${arg}.jpg`);
            writeFileSync(file, Buffer.from(jpg, "base64"));
            // A broken share sends Chrome's own test screen, a green pie on green (15 Dec): it never
            // counts as the board.
            const green = await meet.page.evaluate(() => {
              const v = [...document.querySelectorAll("video")]
                .filter((x) => x.videoWidth > 0 && !x.paused)
                .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
              if (!v) return 0;
              const c = document.createElement("canvas");
              c.width = 64;
              c.height = 36;
              const g = c.getContext("2d")!;
              g.drawImage(v, 0, 0, 64, 36);
              const d = g.getImageData(0, 0, 64, 36).data;
              let n = 0;
              for (let i = 0; i < d.length; i += 4)
                if (d[i + 1]! > 120 && d[i]! < 110 && d[i + 2]! < 110) n++;
              return n / (d.length / 4);
            });
            say(
              green > 0.3
                ? `shot: Chrome's test screen, not the board (${file})`
                : "shot saved: " + file
            );
          } else
            say(
              self ? "shot: the test speaker is presenting itself" : "shot: nobody is presenting"
            );
        } else if (kind === "break") writeFileSync(join(LOG_DIR, "chaos"), arg);
        else if (kind === "sleep") await sleep(Number(arg) * 1_000);
        continue;
      }
      say("saying: " + line);
      await speak(line);
      while ((await meet.queuedSeconds()) > 0) await sleep(200);
      await sleep(10_000);
    }
    await sleep(Number(values.listen) * 1_000);
    say("CAPTIONS SEEN:\n" + [...seen.values()].join("\n"));
    await meet.leave();
    await meet.close();
    return;
  }

  const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: secret("claude-token") };
  const today = new Date().toISOString().slice(0, 10);
  const answerer = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: answerSystemPrompt(today),
    env,
    model: values.model,
  });
  // a guest's questions: a session no company record ever reaches (it starts with the first one)
  const guestAnswerer = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: answerSystemPrompt(today),
    env,
    model: values.model,
  });
  const checker = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: reviewerSystemPrompt(),
    env,
    model: values.model,
  });
  // "Jarvis, translate": a session of its own that sees nothing but the meeting's lines
  const translator = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: "You translate lines said in a meeting into plain English, and nothing else.",
    env,
    model: values.model,
  });
  const deep = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: reviewerSystemPrompt(),
    env,
    model: values["deep-model"],
    effort: "medium",
  });
  // The thinker (opinions, explanations, a shared screen) and the drafter (pages to show) read
  // the brain through its MCP server, read-only tools only; the token stays in 0600 files. A test
  // call has a file of its own, marked as a test, which the bench reads too.
  const mcpConfig = join(DIR, url === "new" ? "mcp-brain-test.json" : "mcp-brain.json");
  writeFileSync(
    mcpConfig,
    JSON.stringify({
      mcpServers: {
        brain: {
          type: "http",
          url: BRAIN_URL,
          headers: brainHeaders(secret("brain-token"), url === "new"),
        },
      },
    }),
    { mode: 0o600 }
  );
  chmodSync(mcpConfig, 0o600);
  const allowedTools = READ_TOOLS.map((t) => `mcp__brain__${t}`);
  // these two search on their own, past the brain client's ignore list
  const thinkerPrompt =
    thinkerSystemPrompt(today) +
    (ignored.length
      ? `\n\nNever use or mention these records, they are wrong: ${ignored.join(", ")}`
      : "");
  const thinker = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: thinkerPrompt,
    env,
    model: values["deep-model"],
    effort: "medium",
    mcpConfig,
    allowedTools,
    timeoutMs: 120_000,
  });
  const drafter = createClaudeSession({
    seats: claudeSeats(),
    systemPrompt: thinkerPrompt,
    env,
    model: values["deep-model"],
    effort: "medium",
    mcpConfig,
    allowedTools,
    timeoutMs: 240_000,
  });
  answerer.warm();
  checker.warm();
  deep.warm();
  thinker.warm();
  drafter.warm();
  const brain = createBrainClient({
    url: BRAIN_URL,
    token: secret("brain-token"),
    test: url === "new",
    ignore: ignored,
  });
  // the notes, plus today's weather in Sarajevo and Berlin for small talk (Eman, 17 Dec)
  const brief = Promise.all([
    buildBrief(brain, today, values.topic).catch(() => ""),
    weatherLine(),
  ]).then(([b, w]) => [b, w].filter(Boolean).join("\n\n"));
  if (voice)
    for (const s of CACHED)
      void synth(s)
        .then((c) => cache.set(s, c))
        .catch(() => {});

  // The end-of-turn model, in shadow (19 Dec): only where its files are, on the Studio.
  const EOT_DIR = join(homedir(), ".cache", "jarvis-meet", "eot", "anyreach");
  const eotModel = existsSync(join(EOT_DIR, "model_q8.onnx"))
    ? createEot(EOT_DIR).catch((err: unknown) => {
        log({ type: "eot_failed", error: String(err).slice(0, 200) });
        return null;
      })
    : null;

  // A fix asked for in the call, after a yes: scripts/jarvis-work.ts makes it in its own clone, and
  // its result comes back here for the chat (19 Dec).
  const queueWork = async (r: {
    request: string;
    speaker: string;
    context: { speaker: string; text: string }[];
  }) => {
    const id = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
    const dir = join(LOG_DIR, "work");
    mkdirSync(dir, { recursive: true });
    const job = join(dir, id + ".json");
    writeFileSync(job, JSON.stringify({ id, ...r, meeting: values.topic ?? "ad hoc" }, null, 2));
    const worker = join(process.cwd(), "scripts", "jarvis-work.ts");
    if (!existsSync(worker)) throw new Error("the pull-request worker is not on this Mac");
    // its result goes in the chat while the call is on; a worker that never answers is said too
    const deadline = Date.now() + 20 * 60_000;
    const poll = setInterval(() => {
      let result: string | undefined;
      try {
        result = (JSON.parse(readFileSync(job, "utf8")) as { result?: string }).result;
      } catch {
        return;
      }
      if (!result && Date.now() < deadline) return;
      clearInterval(poll);
      const said = result ?? "That change didn't finish.";
      log({ type: "work_done", result: said.slice(0, 300) });
      // up to 20 minutes on: never with a guest there by now (review, 25 Dec)
      void meet
        .hasOutsiders()
        .then((guests) => (guests ? undefined : meet.chat(said)))
        .catch(() => {});
    }, 10_000);
    poll.unref();
    const child = spawn(join(process.cwd(), "node_modules", ".bin", "tsx"), [worker, job], {
      detached: true,
      stdio: "ignore",
    });
    // a worker that cannot start must never take the bot down mid-call
    child.on("error", (err) => {
      clearInterval(poll);
      log({ type: "work_failed", error: String(err).slice(0, 200) });
      void meet.chat("I couldn't start that change.").catch(() => {});
    });
    child.unref();
  };

  const agent = createAgent({
    io: {
      chat: (t) => meet.chat(t),
      say: speak,
      stopSpeaking: () => {
        stops++;
        return meet.stopAudio();
      },
      speakingFor: () => meet.queuedSeconds(),
      othersVoice: () => meet.othersVoice(),
      leave: () => leave(),
      show: (s, c) => meet.show(s, c),
      feel: (n, h) => meet.feel(n, h),
      clearCard: () => meet.clearCard(),
      accent: (n) => meet.accent(n),
      offRecord: (on) => meet.offRecord(on),
      tag: (t, s) => meet.tag(t, s),
      dismissLanguageNudge: () => meet.dismissLanguageNudge(),
      captionLanguage: async (l) => {
        ears?.setLanguage(l);
        const ok = await meet.captionLanguage(CAPTION_LANGUAGE[l]);
        if (ok) speechLang = l;
        return ok;
      },
      board: (html) => meet.board(html),
      photo: (p) =>
        meet.photo(
          p,
          existsSync(join(DIR, "staging-session")) ? secret("staging-session") : undefined
        ),
      present: () => meet.present(),
      stopPresenting: () => meet.stopPresenting(),
      raiseHand: (up) => meet.raiseHand(up),
      react: (e) => meet.react(e),
      isMuted: () => meet.isMuted(),
      hasOutsiders: values.outsiders ? async () => true : () => meet.hasOutsiders(),
      outsideLabel: () => meet.outsideLabel(),
      screen: () => meet.screen(),
      tile: (n) => meet.tile(n),
    },
    brain,
    answerer,
    guestAnswerer,
    checker,
    translator,
    deep,
    thinker,
    drafter,
    share: !values["no-share"],
    drafts: !values["no-drafts"],
    mode,
    // "Džarvis": how Bosnian captions write it (and its "Džarvise" when called)
    names: BOT_NAMES,
    debug: existsSync(join(homedir(), ".config/jarvis-meet/debug-shots")),
    occasion: (n: string) => occasionFor(n, new Date(), occasions),
    // Meet labels the bot's own captions and chat "You". Its account name is not a self label: someone on
    // that account's other device (the self-test's speaker) must be heard.
    selfLabels: ["You"],
    voice,
    log,
    endsAt,
    preferences: people(),
    writeback: values["write-back"],
    work: values.work ? queueWork : undefined,
    ears: ears ? (values.ears === "on" ? "on" : "silent") : undefined,
    eot: eotModel
      ? (text, before) =>
          eotModel.then((f) => (f ? f(text, before) : Promise.reject(new Error("no model"))))
      : undefined,
    mutedKinds: mutedKinds(),
    onFeedback: noteFeedback,
    // by its exact title: "Sync with Ana" is someone's one-to-one (review, 24 Dec)
    carries: /^loveiq sync$/i.test((values.topic ?? "").trim()),
    watches: createWatches({ file: watchFile(join(DIR, "watches.json")), now: Date.now }),
    onStrike: (from) => writeFileSync(logFile, trimLog(readFileSync(logFile, "utf8"), from)),
  });
  if (values.tour) agent.tour(values.tour);
  // Meet shows the bot's own Google account (teamwork@) as "Jarvis (AI)" ("Admin LoveIQ" before 19 Dec):
  // it never greets itself. The self-test's speaker is that account on a second device: --own-account-as names
  // it, so Jarvis hears and greets a person, not its own name (17 and 19 Dec).
  const own = (n: string) => /^(admin loveiq|jarvis \(ai\))$/i.test(n.trim());
  const who = (n: string) => (values["own-account-as"] && own(n) ? values["own-account-as"] : n);
  onHeard = (h) => agent.onHeard(h.text, h.startedAt);
  onCaptions = (blocks, at) =>
    agent.onCaptions(
      values["own-account-as"] ? blocks.map((b) => ({ ...b, speaker: who(b.speaker) })) : blocks,
      at
    );
  onChat = (s, t) => agent.onChat(who(s), t);

  // Meet's "(outside LoveIQ)" stays on until here: a guest called what he is called isn't him (25 Dec)
  onJoined = (n) => {
    if (values["own-account-as"] || !own(n))
      agent.onJoined(who(n).replace(/ \(outside [^)]+\)$/, ""), Date.now());
  };

  // AP's live state (Reports › Meet bot); not for the test calls it starts itself (17 Dec)
  const status = (state: string, detail?: string) =>
    url === "new"
      ? Promise.resolve()
      : brain.call("report_meet_status", { state, meeting: values.topic ?? "ad hoc", detail }).then(
          () => {},
          () => {}
        );
  const since = new Date().toISOString();
  await status("joining");
  const joined = await meet.join();
  say("join: " + joined + (url === "new" ? " " + meet.url() : ""));
  if (joined !== "joined") {
    await status(
      "stuck",
      joined === "denied"
        ? "not let in"
        : joined === "signed_out"
          ? "its Google sign-in is gone: sign teamwork@ in again on the Studio"
          : "could not join: " + joined
    );
    answerer.close();
    guestAnswerer.close();
    checker.close();
    ears?.close();
    translator.close();
    deep.close();
    thinker.close();
    drafter.close();
    await meet.close();
    // 2 = not let in: the runner does not knock again
    process.exitCode = 2;
    return;
  }
  if (values.admit) await meet.autoAdmit(true);
  // The host may have to let it in, or accept that it takes notes, before the call page shows
  // (16 Dec): keep trying captions every 10 s for up to 5 minutes.
  let captions = await meet.captionsOn();
  for (let i = 0; !captions && i < 30; i++) {
    await sleep(10_000);
    captions = await meet.captionsOn();
  }
  say("captions: " + (captions ? "on" : "NOT ON"));
  await status(captions ? "in_call" : "stuck", captions ? undefined : "captions would not turn on");
  // in a call, every 2 minutes: AP shows "No signal" when these stop
  const beat = captions
    ? setInterval(
        () =>
          void status("in_call", voiceDown ? "on its backup voice: ElevenLabs refused" : undefined),
        120_000
      )
    : undefined;
  // Meet's dialogs a call shows (recording notices, host prompts…), once each, to see which need handling
  const dialogsSeen = new Set<string>();
  const dialogWatch = setInterval(() => {
    void meet.dialogs().then((titles) => {
      // an hour alone: Meet's countdown is the title, and only a click keeps the call open (24 Dec)
      if (titles.some((x) => /^\d:\d\d$/.test(x)))
        return void meet.stay().then((buttons) => log({ type: "still_there", buttons }));
      for (const title of titles)
        if (!dialogsSeen.has(title)) {
          dialogsSeen.add(title);
          log({ type: "dialog_seen", title });
        }
    });
  }, 15_000);
  let clearAt = Date.now();
  /** What was logged since the last look without a guest keeps no words: they may be theirs. */
  const cutLog = () =>
    writeFileSync(logFile, trimLog(readFileSync(logFile, "utf8"), clearAt, wordless));
  /** Looks for guests; false once he is out of the call, where the page shows nobody (review, 24 Dec). */
  const look = async () => {
    const at = Date.now();
    const guests = await meet.hasOutsiders();
    if (!(await meet.inCall())) return false;
    if (!guests) clearAt = at;
    else if (!guestCame) {
      guestCame = true;
      cutLog();
    }
    return true;
  };
  /** Out on purpose, so he doesn't rejoin, after a last look. */
  const leave = async () => {
    leftOnPurpose = true;
    await look();
    await meet.leave();
  };
  // the chat is a Google Chat frame that loads, and can be read, only while its panel is open
  await meet.openChat().catch(() => {});
  // Meet keeps the caption language for the account from call to call, so every call sets its own:
  // English, or the one its title names ("[DE]", "(BS)", "auf Deutsch") (20 Dec)
  const startLang = (values.topic ? meetingLanguage(values.topic) : null) ?? "en";
  if (captions && startLang !== "en") await agent.listenIn(startLang);
  else if (captions)
    say(
      "caption language: " +
        ((await meet.captionLanguage(CAPTION_LANGUAGE.en)) ? "English" : "NOT SET")
    );
  const code = meet.url().split("/").pop()?.split("?")[0] ?? "";
  if (!introducedRecently(code)) {
    // a meeting can turn chat off for participants (16 Dec): the intro chat must never stop the bot
    await meet
      .chat(INTRO_CHAT)
      .catch((err) => say("intro chat: not sent: " + String(err).slice(0, 200)));
    if (voice) await speak(INTRO_SPOKEN);
    rememberIntro(code);
    // a scheduled meeting gets a suggested agenda in the chat as it starts (19 Dec)
    if (values.topic) void brief.then((b) => agent.agenda(values.topic!, b)).catch(() => {});
  }
  const open = brain
    .call("meeting_promises", {})
    .then(parseCommitments)
    .catch(() => [])
    // and the to-dos Jarvis noted in its own team calls: its ledger on this Mac (20 Dec)
    .then((c) => [...c, ...openFromLedger(linesOf(LEDGER), new Date().toISOString().slice(0, 10))]);
  void Promise.all([brief, open, sentBy(brain, values.away, today)])
    .then(([b, c, a]) => {
      const kept = values["write-back"] ? openQuestions(linesOf(QUESTIONS), today) : [];
      return agent.prime(b, c, a, kept);
    })
    .catch(() => {});
  const startedAt = new Date().toISOString();
  log({
    type: "start",
    mode,
    model: values.model,
    deep: values["deep-model"],
    url: meet.url(),
    topic: values.topic ?? null,
    test: url === "new",
  });

  // AP's "Leave now" and its off switch reach a call that is on, too: out first, then the notes (24 Dec:
  // only "Jarvis, leave the call" did, so whoever wasn't in it couldn't take it out)
  const apWatch =
    url === "new"
      ? undefined
      : setInterval(
          () =>
            void brain
              .call("meet_bot_switch", { since })
              .then(async (answer) => {
                agent.sales(Number(/sales since then: (\d+)/.exec(answer)?.[1] ?? 0));
                if (!/^(LEAVE|OFF)/.test(answer)) return;
                await leave();
                await stop("asked to leave in AP");
              })
              .catch((err: unknown) => {
                // a brain too old to know `since` is asked once
                if (/no argument named/.test(String(err))) clearInterval(apWatch);
              }),
          10_000
        );
  let stopping = false;
  const stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    clearInterval(apWatch);
    clearInterval(ticker);
    clearInterval(watcher);
    clearInterval(beat);
    clearInterval(languageWatch);
    clearInterval(dialogWatch);
    // still in the call (its time is up, everyone has gone): he finishes, looks a last time and goes.
    // Out of it, a way back in still under way ends (review, 25 Dec)
    if (await meet.inCall()) await agent.idle();
    await leave();
    // what came after his last look for guests may be theirs: work on it ends, nothing of it is kept
    agent.forgetSince(clearAt);
    await status("idle", "left: " + why);
    await agent.idle();
    cutLog();
    // its own notes of the call first, below "Jarvis call notes" in Notion (20 Dec): team calls only
    // (write-back on), never a test call, never with a guest seen at any point, never off the record. A
    // fresh session writes them: the call's own sessions have heard what was said in a pause (review).
    const team = url !== "new" && values["write-back"] && !guestCame;
    if (team)
      for (const q of agent.toAsk())
        appendFileSync(QUESTIONS, JSON.stringify(q) + "\n", { mode: 0o600 });
    const noter = createClaudeSession({
      seats: claudeSeats(),
      systemPrompt: reviewerSystemPrompt(),
      env,
      model: values["deep-model"],
      effort: "medium",
    });
    const notes = team
      ? await agent.notes(values.topic ?? "Team call", noter).catch(() => null)
      : null;
    // follow-up drafts (who agreed to what, a short message each), never sent: with the notes in
    // Notion, else for Eman on this Mac (a test call); none from a call with a guest
    const followUps = guestCame ? null : await agent.followUps(noter).catch(() => null);
    noter.close();
    if (notes) {
      const day = new Date(startedAt).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Europe/Berlin",
      });
      const title = `${values.topic ?? "Team call"}, ${day}`;
      if (followUps)
        appendFileSync(
          LEDGER,
          ledgerFromFollowUps(followUps, startedAt.slice(0, 10), values.topic ?? "Team call")
            .map((e) => JSON.stringify(e) + "\n")
            .join("")
        );
      const content = followUps
        ? `${notes}\n\nFollow-up drafts (not sent):\n${followUps.replace(/^#+\s*/gm, "").replace(/^[-*]\s+/gm, "• ")}`
        : notes;
      await brain
        .call("write_to_notion", { parent: NOTES_PAGE, title, content })
        .then((r) => log({ type: "notes_filed", reply: String(r).slice(0, 160) }))
        .catch((err: unknown) => log({ type: "notes_failed", error: String(err).slice(0, 200) }));
    } else if (followUps) {
      const dir = join(LOG_DIR, "followups");
      mkdirSync(dir, { recursive: true });
      const draft = join(dir, logFile.split("/").pop()!.replace(".jsonl", ".md"));
      writeFileSync(draft, followUps + "\n");
      say("follow-up drafts: " + draft);
    }
    // The call's counts for AP's Meet bot page (nothing anyone said); never the test calls it starts
    // itself, which had filled that page (all 21 "ad hoc" calls of 19 Dec were tests), nor one
    // nobody came to.
    const version = (() => {
      try {
        return readFileSync(join(process.cwd(), "VERSION"), "utf8").trim();
      } catch {
        return undefined;
      }
    })();
    if (url !== "new" && !nobodyCame(events))
      await brain
        .call("record_meet_call", callSummary(events, values.topic ?? "ad hoc", startedAt, version))
        .catch((err: unknown) => log({ type: "record_call_failed", error: String(err) }));
    answerer.close();
    guestAnswerer.close();
    checker.close();
    ears?.close();
    translator.close();
    deep.close();
    thinker.close();
    drafter.close();
    await meet.close();
    // counts for the Monday meeting-health report (scripts/jarvis-meet-health.ts), nothing said
    log({ type: "talk", ...agent.talk() });
    log({ type: "end", why, utterances: agent.history().length });
    say("ended: " + why + " (log: " + logFile + ")");
  };
  const ticker = setInterval(
    () =>
      void agent.tick().catch((err: unknown) => log({ type: "tick_error", error: String(err) })),
    // ten times a second: a finished turn is noticed within 100 ms (19 Dec)
    100
  );
  // Meet's own language check (its prompt after ~30 s of another language, once a call)
  const languageWatch = setInterval(() => {
    void meet
      .languageNudge()
      .then((name) => (name ? agent.meetHears(name) : undefined))
      .catch(() => {});
  }, 5_000);
  // Out of the call without being asked to leave: rejoin up to 3 times while it is still on.
  let checkingCall = false;
  let rejoins = 0;
  const empty = emptyCall(endsAt);
  let othersThere: number | null | undefined;
  const watcher = setInterval(() => {
    if (checkingCall || stopping) return;
    checkingCall = true;
    void (async () => {
      if (endsAt !== undefined && Date.now() > endsAt + 15 * 60_000)
        return void stop("15 minutes past the scheduled end");
      if (await look()) {
        const others = await meet.others();
        if (others !== othersThere) log({ type: "others", count: (othersThere = others) });
        if (empty(others, Date.now())) return void stop("everyone has gone");
        // he hears through them, and nothing turned them on again once they were off (25 Dec)
        if (!(await meet.captionsShown()))
          log({ type: "captions_were_off", on: await meet.captionsOn() });
        return;
      }
      const why = await meet.whyOut();
      const timeLeft = endsAt === undefined || Date.now() < endsAt - 60_000;
      if (!leftOnPurpose && why === "dropped" && timeLeft && rejoins < 3) {
        rejoins++;
        log({ type: "rejoin", try: rejoins });
        // still out: the next look, 5 s on, takes the next try (one failed try gave up, 23 Dec review)
        await meet.rejoin();
        return;
      }
      // left or closed at its own window: someone wants it out, so it stays out (22 Dec)
      if (why === "left") return void stop("its window was closed by hand");
      void stop(why === "dropped" ? "the bot left or dropped out" : "the call: " + why);
    })()
      .catch(() => {})
      .finally(() => (checkingCall = false));
  }, 5_000);
  process.on("SIGINT", () => void stop("stopped by hand").then(() => process.exit(0)));
  process.on("SIGTERM", () => void stop("stopped by the service").then(() => process.exit(0)));
}

main().catch((err: unknown) => {
  const why = err instanceof Error ? err.message : String(err);
  console.error(why);
  // exit, not exitCode: its timers kept it alive, and the runner's one slot taken (23 Dec review).
  // A window closed by hand is no crash, so it stays out (0); a Chrome that never started is one.
  process.exit(/has been closed/.test(why) && !/launch/.test(why) ? 0 : 1);
});
