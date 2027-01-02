/**
 * The daily self-test, run on the Mac Studio by the LaunchAgent org.loveiq.jarvis-meet.selftest
 * at 07:00. The bot starts a meeting of its own (no one else is invited), a second copy of its
 * account joins it as Sam and asks a question out loud, and the test passes when the bot's
 * answer, with a number in it, shows up in Sam's captions. It checks the real Meet
 * page end to end: joining, captions, the voice, the brain and Claude. About 200 ElevenLabs
 * credits a day. Result: ~/.local/share/jarvis-meet/selftest.log and selftest-history.jsonl, which
 * the runner shows in AP (a failed daily test is "stuck" for two hours, which alerts the team
 * once), plus a ping to runner.json's "healthcheckUrl" when one is set (".../fail" on a failure).
 *
 * `--suite full` (nightly at 03:30, LaunchAgent org.loveiq.jarvis-meet.selftest-full, about 700
 * credits) walks the whole conversation end to end: small talk, a joke, an opinion about a page the
 * test speaker shares (its eyes), a draft it makes, asks to share and shares, a question about the
 * draft, a change to it, and stopping; then a chart on its screen, the weather, a question typed in
 * the chat, and talking over Jarvis, which must stop. Each step is checked from the
 * test speaker's side: what it heard in the captions and what it saw on Jarvis's shared screen.
 *
 * `--suite chaos` (Sundays at 05:00, LaunchAgent org.loveiq.jarvis-meet.chaos): his records, his
 * voice, the captions and the call itself fail in turn, and each time he must get over it.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { claimCall, releaseCall } from "@features/meet/server/busy";
import { compareSound } from "@features/meet/server/listen";
import { chaosChecks } from "@features/meet/server/runner";
import { afterTest, copyVersion, versionOf } from "@features/meet/server/versions";

const LOG_DIR = join(homedir(), ".local", "share", "jarvis-meet");
const HISTORY = join(LOG_DIR, "selftest-history.jsonl");
/** The code this run tests, and the one that last passed the full test (24 Dec). */
const VER = versionOf(process.cwd());
const LAST_GOOD = join(LOG_DIR, "last-good");
const QUESTION = "Jarvis, how many reports did we sell last month?";
/** The daily run: its hello by name, a reply to it without the name, a question, a follow-up without the name. */
const QUICK = [
  "[wait:Sam]",
  "[sleep:2]",
  "Thanks, it's good. How's yours?",
  "[sleep:10]",
  QUESTION,
  "[sleep:15]",
  "And the month before?",
].join("|");
const BOT_NAMES = /^(Admin LoveIQ|Jarvis)/i;
const SUITE = process.argv[process.argv.indexOf("--suite") + 1];
const FULL = SUITE === "full";
const CHAOS = SUITE === "chaos";
/** Each failure, then its end and the next question: chaosChecks in runner.ts reads how he took it. */
const SABOTAGE = [
  "[wait:Sam]",
  "[sleep:3]",
  "[break:brain]",
  QUESTION,
  "[sleep:20]",
  "[break:]",
  "Jarvis, how many reports did we sell in October?",
  "[sleep:20]",
  "[break:voice]",
  "Jarvis, how are you today?",
  "[sleep:12]",
  "[break:]",
  "Jarvis, tell us a joke.",
  "[sleep:15]",
  "[break:captions]",
  "[sleep:12]",
  "Jarvis, how many surveys were finished last week?",
  "[sleep:20]",
  "[break:call]",
  "[sleep:40]",
  "Jarvis, did you miss me?",
  "[sleep:12]",
].join("|");
/** A landing page with a carousel, shared by the test speaker for Jarvis to look at. */
const SLIDE = `<!doctype html><html><head><title>Test Slide</title><style>
body{margin:0;font-family:Helvetica,Arial,sans-serif;background:#fff;color:#1a1523}
.hero{padding:48px 64px}h1{font-size:52px;margin:0 0 12px}p{font-size:24px;color:#555}
.carousel{display:flex;gap:24px;margin:32px 64px}.slide{flex:1;height:260px;border-radius:24px;background:#efe9ff;display:flex;align-items:center;justify-content:center;font-size:30px}
.dots{margin:0 64px;font-size:40px;color:#9c7dff}.cta{margin:24px 64px;display:inline-block;background:#f26d4f;color:#fff;font-size:28px;padding:18px 36px;border-radius:999px}
</style></head><body><div class="hero"><h1>Know how you love</h1><p>A 10-minute assessment and a personal report.</p></div>
<div class="carousel"><div class="slide">Slide 1: Your archetype</div><div class="slide">Slide 2: Your energy</div><div class="slide">Slide 3: Your risks</div></div>
<div class="dots">• ◦ ◦</div><div class="cta">Get your report</div></body></html>`;
const fullScript = (slide: string) =>
  [
    "[wait:Sam]",
    "[sleep:2]",
    "Jarvis, how are you?",
    "Jarvis, tell us a joke.",
    // a decision, which it notes in the chat (20 Dec)
    "Okay, we agreed then: the pricing test moves to January.",
    "[sleep:8]",
    "[shot:start]",
    `[present:${slide}]`,
    "[sleep:5]",
    "Jarvis, what do you think about this page?",
    "[sleep:25]",
    "[stop-present]",
    "Jarvis, can you sketch a simpler checkout?",
    // "May I share my" and "screen?" can land on two caption lines with an old one between (1 Jan)
    "[wait:may i share]",
    "Yes, go ahead.",
    "[sleep:12]",
    "[shot:draft]",
    "Why did you put the button there?",
    "[sleep:20]",
    "Make the button bigger.",
    "[sleep:60]",
    "[shot:draft2]",
    "Stop sharing.",
    "[sleep:8]",
    // "a chart" too: Meet heard "show us" as "was" (20 Dec), and the word chart still asks for one
    "Jarvis, show us a chart of visitors this month.",
    "[sleep:20]",
    "[shot:chart]",
    "Stop sharing.",
    "[sleep:6]",
    "Jarvis, what's the weather in Sarajevo tomorrow?",
    "[sleep:15]",
    "[chat:Jarvis, how many surveys were finished last week?]",
    "[sleep:25]",
    // German and Bosnian (20 Dec): switched by a typed command, a question in each, then back
    "[chat:Jarvis, German]",
    "[sleep:12]",
    "Jarvis, wie viele Berichte haben wir letzten Monat verkauft?",
    "[sleep:25]",
    "[chat:Jarvis, Bosnian]",
    "[sleep:12]",
    "Džarvis, koliko smo izvještaja prodali prošlog mjeseca?",
    "[sleep:25]",
    "[chat:Jarvis, English]",
    "[sleep:12]",
    // park it, catch-up and off the record (20 Dec): no brain lookups, so no load on the database
    "Jarvis, park the Black Friday banner.",
    "[sleep:8]",
    "Jarvis, what did I miss?",
    "[sleep:12]",
    "[chat:Jarvis, off the record]",
    "[sleep:8]",
    "Jarvis, walk us through how our pricing tests went this year, in detail.",
    // talk over its answer once it is well under way: nine new words is past any filler
    "[wait-new:(\\S+\\s+){9}]",
    "Sorry, sorry, let me jump in here for a second.",
    "[sleep:10]",
  ].join("|");

/**
 * A copy of the bot's Chrome profile right after a passing test (its sign-in just worked), so a lost
 * sign-in comes back in a minute: AGENT_README, "A lost sign-in" (20 Dec).
 */
function backupProfile() {
  const dir = join(homedir(), ".config", "jarvis-meet");
  const to = join(dir, "chrome-profile.backup");
  try {
    rmSync(to, { recursive: true, force: true });
    cpSync(join(dir, "chrome-profile"), to, {
      recursive: true,
      filter: (src) =>
        !/(Cache|GPUCache|ShaderCache|Crashpad|Singleton|RunningChromeVersion)/.test(src),
    });
    log("profile backed up");
  } catch (err) {
    log("profile backup failed: " + String(err).slice(0, 160));
  }
}

/** What he sent and what the test speaker's device heard of it, kept until the next nightly test. */
const TAPES = {
  said: join(LOG_DIR, "selftest-said.webm"),
  heard: join(LOG_DIR, "selftest-heard.webm"),
};
/** A recording as 8 kHz samples, with the silences Chrome leaves out; none when there is no recording. */
const samples = (file: string) => {
  const { stdout: b } = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-af",
      "aresample=async=1:first_pts=0",
      "-ar",
      "8000",
      "-ac",
      "1",
      "-f",
      "s16le",
      "-",
    ],
    { maxBuffer: 1e9 }
  );
  return b ? new Int16Array(b.buffer, b.byteOffset, b.length >> 1) : new Int16Array();
};

/** The full suite's test speaker: a different accent each night, for Meet's captions of other voices (20 Dec). */
const TESTER_VOICES = [
  ["JBFqnCBsd6RMkjVDRZzb", "George, British"],
  ["IKne3meq5aSn9XLyUdCD", "Charlie, Australian"],
  ["Xb7hH8MSUJpSbSDYk0k2", "Alice, British"],
  ["CwhRBWXzGAHq8TQ4Fs17", "Roger, American"],
  ["pFZP5JQG7iQjIQuC4Bku", "Lily, British"],
] as const;
const TESTER_VOICE = TESTER_VOICES[Math.floor(Date.now() / 86_400_000) % TESTER_VOICES.length]!;
/** `--script "line|[sleep:6]|line"`: a probe, the speaker says these; never a daily result (20 Dec). */
const PROBE = process.argv.includes("--script")
  ? process.argv[process.argv.indexOf("--script") + 1]
  : undefined;
/** `--minutes N`: how long a probe's speaker may take (the night soak: 70). */
const PROBE_MINUTES = process.argv.includes("--minutes")
  ? Number(process.argv[process.argv.indexOf("--minutes") + 1]) || undefined
  : undefined;

/** `--bot "--tour|Ana Test"`: more options for the bot in a probe (24 Dec). */
const BOT_OPTIONS = process.argv.includes("--bot")
  ? (process.argv[process.argv.indexOf("--bot") + 1] ?? "").split("|")
  : [];

const log = (m: string) => {
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(join(LOG_DIR, "selftest.log"), new Date().toISOString() + " " + m + "\n");
  console.log(m);
};
type Child = { proc: ChildProcess; out: string[]; done: Promise<void> };
const start = (args: string[], name: string, env: Record<string, string> = {}): Child => {
  const proc = spawn(
    join(process.cwd(), "node_modules", ".bin", "tsx"),
    ["scripts/jarvis-meet.ts", ...args],
    {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      // its own process group, so stopping it also stops its Chrome
      detached: true,
    }
  );
  const out: string[] = [];
  const raw = createWriteStream(join(LOG_DIR, `selftest-${name}.log`), { flags: "a" });
  const keep = (d: Buffer) => {
    raw.write(d);
    out.push(...d.toString().split("\n").filter(Boolean));
  };
  proc.stdout?.on("data", keep);
  proc.stderr?.on("data", keep);
  // "close" comes after the last output is read; "exit" can come before it
  const done = new Promise<void>((resolve) => proc.once("close", () => resolve()));
  return { proc, out, done };
};
/** Signal a child and everything it started (tsx, node, Chrome). */
const signal = (proc: ChildProcess, sig: NodeJS.Signals) => {
  try {
    if (proc.pid) process.kill(-proc.pid, sig);
  } catch {
    // already gone
  }
};
const ended = (c: Child, ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(() => signal(c.proc, "SIGKILL"), ms);
    void c.done.then(() => {
      clearTimeout(t);
      resolve();
    });
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The bot's own log of this call (its greetings and answers): the newest "new" call since `since`. */
function botEvents(since: number): Record<string, unknown>[] {
  const f = readdirSync(LOG_DIR)
    .filter((n) => n.endsWith("-new.jsonl"))
    .map((n) => join(LOG_DIR, n))
    .filter((p) => statSync(p).mtimeMs >= since)
    .sort()
    .pop();
  if (!f) return [];
  return readFileSync(f, "utf8")
    .split("\n")
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
}

async function ping(ok: boolean, detail: string) {
  let url = "";
  try {
    url =
      (
        JSON.parse(
          readFileSync(join(homedir(), ".config", "jarvis-meet", "runner.json"), "utf8")
        ) as {
          healthcheckUrl?: string;
        }
      ).healthcheckUrl ?? "";
  } catch {
    // no config
  }
  if (url) await fetch(url + (ok ? "" : "/fail"), { method: "POST", body: detail }).catch(() => {});
}

async function main() {
  if (!claimCall("selftest")) return log("skipped: a call is running");
  const t0 = Date.now();
  // Meet refuses an automated guest after its first visit, so the test speaker joins as the same
  // account from a "second device": a fresh copy of the bot's profile (caches left out).
  const profiles = join(homedir(), ".config", "jarvis-meet");
  cpSync(join(profiles, "chrome-profile"), join(profiles, "chrome-profile-speaker"), {
    recursive: true,
    force: true,
    // a Chrome that did not close cleanly leaves a dangling RunningChromeVersion link: copying it
    // crashed the test (20 Dec)
    filter: (src) =>
      !/(Cache|GPUCache|ShaderCache|Crashpad|Singleton|RunningChromeVersion)/.test(src),
  });
  if (CHAOS) rmSync(join(LOG_DIR, "chaos"), { force: true });
  const taped = FULL || !!PROBE;
  if (taped) for (const f of Object.values(TAPES)) rmSync(f, { force: true });
  const bot = start(
    [
      "new",
      "--admit",
      "--mode",
      "correct",
      "--own-account-as",
      "Sam",
      // a scheduled meeting's title: its agenda goes in the chat (test calls are never counted in AP)
      ...(FULL ? ["--topic", "LoveIQ Sync"] : []),
      // a meeting that "ends" 9 minutes in, so the 5-minute check against the agenda runs (20 Dec)
      ...(FULL ? ["--ends-at", new Date(Date.now() + 9 * 60_000).toISOString()] : []),
      ...(taped ? ["--tape", TAPES.said] : []),
      ...BOT_OPTIONS,
    ],
    "bot",
    CHAOS
      ? { NODE_OPTIONS: "--import=" + join(process.cwd(), "scripts/jarvis-meet-chaos.mjs") }
      : {}
  );
  let tester: Child | null = null;
  let result = "fail: the bot did not start a meeting";
  try {
    let url = "";
    for (let i = 0; i < 90 && !url && bot.proc.exitCode === null; i++) {
      await sleep(1_000);
      url = /join: joined (https:\/\/meet\.google\.com\/\S+)/.exec(bot.out.join("\n"))?.[1] ?? "";
    }
    if (url) {
      const slide = join(LOG_DIR, "selftest-slide.html");
      if (FULL) writeFileSync(slide, SLIDE);
      tester = start(
        [
          url,
          "--name",
          "Sam",
          "--say",
          PROBE ?? (FULL ? fullScript(slide) : CHAOS ? SABOTAGE : QUICK),
          "--listen",
          "45",
          ...(taped ? ["--tape", TAPES.heard] : []),
          // the full suite's speaker has another accent each night (the quick one alerts the team)
          ...(FULL ? ["--voice", TESTER_VOICE[0]] : []),
        ],
        "speaker"
      );
      await ended(tester, (PROBE_MINUTES ?? (FULL ? 16 : CHAOS ? 8 : 6)) * 60_000);
      const text = tester.out.join("\n");
      const seen = text.split("CAPTIONS SEEN:")[1]?.split("\n").filter(Boolean) ?? [];
      // what it did, from its own log of the call; that it was heard, from the captions (Meet merges
      // caption blocks, so their order says little)
      const events = botEvents(t0);
      const answered = (re: RegExp, smallTalk?: boolean) =>
        events.some(
          (e) =>
            e.type === "answer" &&
            re.test(String(e.request ?? "")) &&
            (smallTalk === undefined || e.smallTalk === smallTalk)
        );
      // an answer to a question in another language, given in that language
      const answerIn = (re: RegExp, lang: string, words: RegExp) =>
        events.some(
          (e) =>
            e.type === "answer" &&
            re.test(String(e.request ?? "")) &&
            e.lang === lang &&
            words.test(String(e.text ?? ""))
        );
      const sound = compareSound(samples(TAPES.said), samples(TAPES.heard));
      if (taped)
        log(
          `people heard ${(sound.arrived * 100).toFixed(1)}% of his ${sound.seconds.toFixed(0)} s of speech, ` +
            `at ${sound.loudness.toFixed(0)} dB`
        );
      const both: [string, boolean][] = [
        // its own and the test speaker's: a day of tests passed on the backup voice (22 Dec)
        [
          "both spoke with their real voices",
          !/backup voice:/.test([...bot.out, ...tester.out].join("\n")),
        ],
        ["its hello reached the chat", !/intro chat: not sent/.test(bot.out.join("\n"))],
      ];
      if (FULL) {
        const botLines = seen.filter((l) => BOT_NAMES.test(l));
        const checks: [string, boolean][] = [
          ...both,
          ["it spoke", botLines.length >= 4],
          [
            "small talk without 'don't know'",
            botLines.length > 0 && !/don'?t know/i.test(botLines.slice(0, 2).join(" ")),
          ],
          ["the test speaker could share", /speaker presenting: true/.test(text)],
          ["the test speaker stopped presenting", /speaker stopped presenting: true/.test(text)],
          ["it asked to share its draft", /waited for "may i share": seen/.test(text)],
          [
            "its draft was on screen",
            existsSync(join(LOG_DIR, "selftest-shot-draft.jpg")) &&
              /shot saved: .*draft\.jpg/.test(text),
          ],
          ["its changed draft was on screen", /shot saved: .*draft2\.jpg/.test(text)],
          [
            "it showed a chart on its screen",
            // Meet heard "a child of visit us" and it drew the right chart as a draft (24 Dec)
            events.some((e) => e.type === "chart" || (e.type === "draft_ready" && e.shown)) &&
              /shot saved: .*chart\.jpg/.test(text),
          ],
          ["it posted an agenda for the meeting", events.some((e) => e.type === "agenda")],
          // "I don't have tomorrow's forecast" passed too (22 Dec)
          [
            "it answered tomorrow's weather",
            answered(/weather/i) &&
              !events.some(
                (e) =>
                  e.type === "answer" &&
                  /weather/i.test(String(e.request ?? "")) &&
                  /don'?t have|can'?t/i.test(String(e.text ?? ""))
              ),
          ],
          [
            "it answered a question typed in the chat",
            events.some((e) => e.type === "written_answer"),
          ],
          ["it stopped when talked over", events.some((e) => e.type === "yield")],
          ["it noted the decision in the chat", events.some((e) => e.type === "decision_noted")],
          ["it kept time against the agenda", events.some((e) => e.type === "time_check")],
          [
            "it heard German and answered in German",
            // German words of an answer about sales ("waren es 29 Verkäufe" since 20 Dec)
            answerIn(
              /berichte|verkauft/i,
              "de",
              /\b(?:wir|haben|Berichte|im|verkauft|Verkäufe|Monat|letzten|waren|es)\b/i
            ),
          ],
          [
            "it heard Bosnian and answered in Bosnian",
            answerIn(/izvje|izve|prodali/i, "bs", /\b(?:smo|je|izvje\w*|prodali|mjesec\w*)\b/i),
          ],
          [
            "it went back to English",
            events.some((e) => e.type === "language" && e.lang === "en" && e.ok === true),
          ],
          ["it parked a topic", events.some((e) => e.type === "parked")],
          ["it answered what did I miss", events.some((e) => e.type === "catch_up")],
          ["it went off the record", events.some((e) => e.type === "off_record")],
          ["people heard all he said", sound.arrived > 0.95 && sound.loudness > -32],
        ];
        log("full suite bot said: " + botLines.join(" ").slice(0, 1500));
        for (const [name, ok] of checks) log(`  ${ok ? "PASS" : "FAIL"} ${name}`);
        result = checks.every(([, ok]) => ok)
          ? "pass: full suite"
          : "fail: full suite (" +
            checks
              .filter(([, ok]) => !ok)
              .map(([n]) => n)
              .join("; ") +
            ")";
      } else if (CHAOS) {
        const checks = chaosChecks(events);
        for (const [name, ok] of checks) log(`  ${ok ? "PASS" : "FAIL"} ${name}`);
        const failed = checks.flatMap(([name, ok]) => (ok ? [] : [name]));
        result = failed.length ? "fail: " + failed.join("; ") : "pass: he got over every failure";
      } else {
        const heard = seen
          .filter((l) => BOT_NAMES.test(l))
          .map((l) => l.replace(BOT_NAMES, ""))
          .join(" ");
        const checks: [string, boolean][] = [
          ...both,
          [
            "it greeted the newcomer by name",
            // its own log says whom it greeted (the speaker is its own account, called Sam)
            events.some((e) => e.type === "greeting" && /\bsam\b/i.test(String(e.line ?? ""))),
          ],
          [
            "it answered the reply to its hello, no name needed",
            answered(/thanks|good|yours/i, true),
          ],
          [
            "it answered the question with a number",
            answered(/how many reports/i) && /\d/.test(heard),
          ],
          ["it answered the follow-up, no name needed", answered(/month before/i)],
          ["its answers reached the chat", !events.some((e) => e.type === "chat_failed")],
          // Meet's settings, list and close button still where the bot looks for them (20 Dec)
          [
            "it set Meet's caption language",
            /caption language: (?:English|German|Serbian)/.test(bot.out.join(" ")),
          ],
          ["it showed the number's chart on its tile", events.some((e) => e.type === "tile_chart")],
        ];
        for (const [name, ok] of checks) log(`  ${ok ? "PASS" : "FAIL"} ${name}`);
        const failed = checks.filter(([, ok]) => !ok).map(([n]) => n);
        result = !failed.length
          ? "pass: " + checks.length + " checks"
          : /join: (denied|timeout)/.test(text) || !/captions/i.test(text)
            ? "fail: the test speaker could not join or see captions"
            : "fail: " + failed.join("; ") + " (" + seen.length + " caption lines)";
      }
    }
  } finally {
    signal(bot.proc, "SIGTERM");
    await ended(bot, 30_000);
    if (tester) {
      signal(tester.proc, "SIGTERM");
      await ended(tester, 15_000);
    }
    releaseCall("selftest");
  }
  if (FULL) log("test speaker's voice: " + TESTER_VOICE[1]);
  if (PROBE) {
    // what the bot's captions showed, line by line, and nothing recorded as a test result
    // each finished turn is in its end-of-turn line, debug or not
    const logFile = /\(log: (\S+\.jsonl)\)/.exec(bot.out.join("\n"))?.[1];
    const heard = logFile
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter((l) => /"type":"eot"/.test(l))
          .map((l) => String((JSON.parse(l) as { text?: string }).text ?? ""))
      : [];
    log("probe heard: " + heard.join(" | ").slice(0, 3000));
    releaseCall("selftest");
    process.exit(0);
  }
  const run = () =>
    JSON.stringify({
      at: new Date().toISOString(),
      suite: FULL ? "full" : CHAOS ? "chaos" : "daily",
      ver: VER || undefined,
      pass: result.startsWith("pass"),
      result,
    });
  // only tested versions (24 Dec); a run the code changed under says nothing about either version
  const past = existsSync(HISTORY) ? readFileSync(HISTORY, "utf8").split("\n") : [];
  const next =
    FULL && VER && versionOf(process.cwd()) === VER
      ? afterTest([...past, run()], VER, versionOf(LAST_GOOD))
      : "";
  if (next === "keep") copyVersion(process.cwd(), LAST_GOOD);
  // never under a running call: the next night decides again
  if (next === "back" && claimCall("selftest")) {
    copyVersion(LAST_GOOD, process.cwd());
    result = result.replace("full suite", "full suite, back to " + versionOf(LAST_GOOD));
    // the runner has the newer rules in memory and gives calls options the older script doesn't know
    spawnSync("launchctl", ["kickstart", "-k", `gui/${process.getuid!()}/org.loveiq.jarvis-meet`]);
    releaseCall("selftest");
  }
  log(result);
  // the runner shows the last results in AP, and a failed daily test as "stuck" (19 Dec)
  appendFileSync(HISTORY, run() + "\n");
  if (result.startsWith("pass")) backupProfile();
  if (!result.startsWith("pass")) {
    log("bot said: " + bot.out.slice(-12).join(" | ").slice(-1500));
    if (tester) log("test speaker said: " + tester.out.slice(-12).join(" | ").slice(-1500));
  }
  await ping(result.startsWith("pass"), result);
  if (next === "again") {
    log(VER + " is new and failed: once more before it counts");
    const args = [...process.execArgv, ...process.argv.slice(1)];
    spawnSync(process.argv[0]!, args, { stdio: "inherit" });
  }
  process.exit(result.startsWith("pass") ? 0 : 1);
}

void main();
