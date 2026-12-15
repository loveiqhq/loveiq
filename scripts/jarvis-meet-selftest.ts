/**
 * The daily self-test, run on the Mac Studio by the LaunchAgent org.loveiq.jarvis-meet.selftest
 * at 07:00. The bot starts a meeting of its own (no one else is invited), a second bot joins it
 * as a guest named "Test Speaker" and asks a question out loud, and the test passes when the
 * bot's answer, with a number in it, shows up in the guest's captions. It checks the real Meet
 * page end to end: joining, captions, the voice, the brain and Claude. About 200 ElevenLabs
 * credits a day. Result: ~/.local/share/jarvis-meet/selftest.log, plus a ping to
 * runner.json's "healthcheckUrl" when one is set (".../fail" on a failure).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, cpSync, createWriteStream, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { claimCall, releaseCall } from "@features/meet/server/busy";

const LOG_DIR = join(homedir(), ".local", "share", "jarvis-meet");
const QUESTION = "Jarvis, how many reports did we sell last month?";
const BOT_NAMES = /^(Admin LoveIQ|Jarvis)/i;

const log = (m: string) => {
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(join(LOG_DIR, "selftest.log"), new Date().toISOString() + " " + m + "\n");
  console.log(m);
};
type Child = { proc: ChildProcess; out: string[]; done: Promise<void> };
const start = (args: string[], name: string): Child => {
  const proc = spawn(
    join(process.cwd(), "node_modules", ".bin", "tsx"),
    ["scripts/jarvis-meet.ts", ...args],
    {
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
  // Meet refuses an automated guest after its first visit, so the test speaker joins as the same
  // account from a "second device": a fresh copy of the bot's profile (caches left out).
  const profiles = join(homedir(), ".config", "jarvis-meet");
  cpSync(join(profiles, "chrome-profile"), join(profiles, "chrome-profile-speaker"), {
    recursive: true,
    force: true,
    filter: (src) => !/(Cache|GPUCache|ShaderCache|Crashpad|Singleton)/.test(src),
  });
  const bot = start(["new", "--admit", "--mode", "answer"], "bot");
  let tester: Child | null = null;
  let result = "fail: the bot did not start a meeting";
  try {
    let url = "";
    for (let i = 0; i < 90 && !url && bot.proc.exitCode === null; i++) {
      await sleep(1_000);
      url = /join: joined (https:\/\/meet\.google\.com\/\S+)/.exec(bot.out.join("\n"))?.[1] ?? "";
    }
    if (url) {
      tester = start(
        [url, "--name", "Test Speaker", "--say", QUESTION, "--listen", "45"],
        "speaker"
      );
      await ended(tester, 4 * 60_000);
      const text = tester.out.join("\n");
      const seen = text.split("CAPTIONS SEEN:")[1]?.split("\n").filter(Boolean) ?? [];
      const answer = seen.find((l) => BOT_NAMES.test(l) && /\d/.test(l.replace(BOT_NAMES, "")));
      result = answer
        ? "pass: " + answer.slice(0, 160)
        : /join: (denied|timeout)/.test(text) || !/captions/i.test(text)
          ? "fail: the test speaker could not join or see captions"
          : "fail: no answer from the bot in the captions (" + seen.length + " caption lines)";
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
  log(result);
  if (!result.startsWith("pass")) {
    log("bot said: " + bot.out.slice(-12).join(" | ").slice(-1500));
    if (tester) log("test speaker said: " + tester.out.slice(-12).join(" | ").slice(-1500));
  }
  await ping(result.startsWith("pass"), result);
  process.exit(result.startsWith("pass") ? 0 : 1);
}

void main();
