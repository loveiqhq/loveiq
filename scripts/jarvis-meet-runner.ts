/**
 * Keeps the Meet bot in its calendar's meetings: every minute it reads teamwork@'s calendar
 * (the secret iCal address in ~/.config/jarvis-meet/calendar-ics-url) and starts
 * scripts/jarvis-meet.ts for a meeting that is starting; features/meet/server/runner.ts holds
 * the rules. Run on the Mac Studio by the LaunchAgent org.loveiq.jarvis-meet.
 *
 *   ~/.config/jarvis-meet/runner.json  {"organizers": ["ec@loveiq.org"]}: who can bring it in
 *   ~/.config/jarvis-meet/paused       while this file exists it joins nothing (the off switch)
 *   ~/.config/jarvis-meet/watches.json the alarms people set in calls, looked at once an hour
 *   ~/.config/jarvis-meet/bark.json    {"<name>": "<key>"}: whose phone an alarm can reach (Bark app)
 *
 * One call at a time (the bot has one Chrome profile). A call that crashes while its meeting
 * still runs is joined again, up to 3 tries; a finished call or a refused join is not.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { createBrainClient } from "@features/meet/server/brain";
import { claimCall, releaseCall } from "@features/meet/server/busy";
import { meetingsBetween } from "@features/meet/server/calendar";
import {
  accuracyLine,
  externalGuests,
  guestQuestion,
  selfTestStatus,
  selfTestWeek,
  toJoin,
  type RunnerConfig,
  type SelfTestRun,
} from "@features/meet/server/runner";
import { bark, createWatches, hourly, watchFile } from "@features/meet/server/watches";

const DIR = join(homedir(), ".config", "jarvis-meet");
const STATE = join(homedir(), ".local", "share", "jarvis-meet", "joined.json");
const SELF = "teamwork@loveiq.org";
const POLL_MS = 60_000;
const MAX_TRIES = 3;
const HOUR = 3_600_000;

const log = (m: string) => console.log(new Date().toISOString() + " " + m);
const config = (): RunnerConfig => {
  const base = { organizers: [], companyDomains: ["loveiq.org", "appliedpsychometrics.org"] };
  try {
    return {
      ...base,
      ...(JSON.parse(readFileSync(join(DIR, "runner.json"), "utf8")) as Partial<RunnerConfig>),
    };
  } catch {
    return base;
  }
};

/** Tries per meeting (key = uid@start); -1 = done, never again. Kept two days. */
let tries: Record<string, number> = {};
try {
  tries = JSON.parse(readFileSync(STATE, "utf8")) as Record<string, number>;
} catch {
  // first run
}
const save = () => {
  const cutoff = Date.now() - 48 * HOUR;
  tries = Object.fromEntries(
    Object.entries(tries).filter(([k]) => Date.parse(k.split("@").pop() ?? "") > cutoff)
  );
  mkdirSync(dirname(STATE), { recursive: true });
  writeFileSync(STATE, JSON.stringify(tries));
};
/** Calls in progress, by meeting, each in its slot (runner.json "slots", default 1, 20 Dec). */
const calls = new Map<string, { proc: ChildProcess; slot: number }>();
/** AP's off switch, asked through the brain before each call; unreadable counts as on. */
const brain = createBrainClient({
  url: "https://www.loveiq.org/api/mcp",
  token: readFileSync(join(DIR, "brain-token"), "utf8").trim(),
});
let saidOff = false;
const switchedOff = async () => {
  const answer = await brain.call("meet_bot_switch", {}).catch(() => "ON");
  const off = /^OFF/.test(String(answer));
  if (off && !saidOff) log("switched off in AP: joining nothing");
  saidOff = off;
  return off;
};

/** AP's live state while no call runs, every 5 minutes: a quiet Mac Studio shows there as "No signal". */
const report = (state: string, detail?: string) =>
  void brain.call("report_meet_status", { state, detail }).catch(() => {});
/** The self-tests' results, newest last (scripts/jarvis-meet-selftest.ts appends them). */
const selfTests = (): SelfTestRun[] => {
  try {
    return readFileSync(
      join(homedir(), ".local", "share", "jarvis-meet", "selftest-history.jsonl"),
      "utf8"
    )
      .trim()
      .split("\n")
      .slice(-50)
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as SelfTestRun];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
};
/** The newest accuracy run's summary (the bench's `--accuracy`, nightly at 02:00), or null. */
const lastAccuracy = (): { at: string; gold?: { right: number; of: number } } | null => {
  try {
    const dir = join(homedir(), ".local", "share", "jarvis-meet", "bench");
    for (const f of readdirSync(dir)
      .filter((x) => x.endsWith(".json"))
      .sort()
      .reverse()
      .slice(0, 40)) {
      const s = (
        JSON.parse(readFileSync(join(dir, f), "utf8")) as {
          summary?: { set?: string; at: string; gold?: { right: number; of: number } };
        }
      ).summary;
      if (s?.set === "accuracy") return s;
    }
  } catch {
    // no runs yet
  }
  return null;
};
const heartbeat = () => {
  if (calls.size) return;
  const paused = existsSync(join(DIR, "paused"));
  if (paused || saidOff)
    return report("paused", paused ? "paused on the Mac Studio" : "switched off in AP");
  // a failed self-test shows in AP, and a failed daily one alerts the team (19 Dec)
  const runs = selfTests();
  const s = selfTestStatus(runs, new Date());
  // and how the week went, which AP shows under the bot's state (20 Dec)
  const detail = [
    s.detail,
    selfTestWeek(runs, new Date()),
    accuracyLine(lastAccuracy(), new Date()),
  ]
    .filter(Boolean)
    .join(" · ");
  report(s.state, detail.slice(0, 300) || undefined);
};

async function readCalendar(from: Date, to: Date) {
  const res = await fetch(readFileSync(join(DIR, "calendar-ics-url"), "utf8").trim(), {
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error("calendar HTTP " + res.status);
  return meetingsBetween(await res.text(), from, to, SELF);
}

async function poll() {
  const slots = Math.min(Math.max(Math.trunc(config().slots ?? 1), 1), 3);
  if (calls.size >= slots || existsSync(join(DIR, "paused"))) return;
  const now = new Date();
  const meetings = await readCalendar(
    new Date(now.getTime() - 12 * HOUR),
    new Date(now.getTime() + 2 * 60_000)
  );
  const skip = new Set([
    ...Object.keys(tries).filter((k) => tries[k]! < 0 || tries[k]! >= MAX_TRIES),
    // a meeting it is in already
    ...calls.keys(),
  ]);
  const [next] = toJoin(meetings, now, skip, config());
  if (!next || (await switchedOff()) || !claimCall("runner")) return;
  const key = next.key;
  // the first call runs on the bot's own profile; another on a fresh copy of its backup, made
  // after each passing self-test (a profile in use can't be copied safely)
  const slot = [1, 2, 3].find((s) => ![...calls.values()].some((c) => c.slot === s))!;
  if (slot > 1) {
    const backup = join(DIR, "chrome-profile.backup");
    if (!existsSync(backup)) return log("no profile backup for a second meeting at once");
    rmSync(join(DIR, `chrome-profile-${slot}`), { recursive: true, force: true });
    cpSync(backup, join(DIR, `chrome-profile-${slot}`), { recursive: true });
  }
  tries[key] = (tries[key] ?? 0) + 1;
  save();
  log(`joining ${next.url} (try ${tries[key]})`);
  const proc = spawn(
    join(process.cwd(), "node_modules", ".bin", "tsx"),
    [
      "scripts/jarvis-meet.ts",
      ...next.args,
      ...(slot > 1 ? ["--profile", `chrome-profile-${slot}`] : []),
    ],
    {
      stdio: "inherit",
    }
  );
  calls.set(key, { proc, slot });
  proc.on("exit", (code) => {
    log(`call ended (exit ${code})`);
    if (code === 0 || code === 2) tries[key] = -1;
    else if ((tries[key] ?? 0) >= MAX_TRIES) report("stuck", `the call crashed ${MAX_TRIES} times`);
    save();
    calls.delete(key);
    if (!calls.size) releaseCall("runner");
  });
}

process.on("SIGTERM", () => {
  log("stopping");
  if (!calls.size) process.exit(0);
  let left = calls.size;
  for (const { proc } of calls.values()) {
    proc.once("exit", () => --left === 0 && process.exit(0));
    proc.kill("SIGTERM");
  }
});

readCalendar(new Date(), new Date(Date.now() + 24 * HOUR))
  .then((m) => log(`runner started; ${m.length} meeting(s) with teamwork@ in the next 24 h`))
  .catch((err: unknown) => log("runner started; calendar not readable: " + String(err)));
setInterval(() => void poll().catch((err: unknown) => log("poll failed: " + String(err))), POLL_MS);
setInterval(heartbeat, 5 * 60_000);

/** The alarms people set in calls ("tell me when…"): a look at the dashboard once an hour. */
const watches = createWatches({ file: watchFile(join(DIR, "watches.json")), now: Date.now });
const phones = (): Record<string, string> => {
  try {
    return JSON.parse(readFileSync(join(DIR, "bark.json"), "utf8")) as Record<string, string>;
  } catch {
    // no keys yet, or not readable: he says it in their next call (the error would quote the file)
    return {};
  }
};
const lookAtAlarms = hourly(
  () =>
    watches.look({
      numbers: (p) => brain.call("get_business_numbers", p),
      keys: phones,
      push: bark,
      log,
    }),
  Date.now
);
setInterval(() => {
  if (existsSync(join(DIR, "paused"))) return;
  void lookAtAlarms().catch((err: unknown) => log("alarms: " + String(err)));
}, POLL_MS);

/**
 * Tomorrow's guests, researched the evening before (20 Dec): from 17:00 Berlin, once a day, each
 * guest from outside the company goes to the brain's Night Shift, at most once a month a person;
 * the answer is in the brain by morning, before the call. Asked by name and organisation only.
 */
const RESEARCHED = join(DIR, "guests-researched.json");
async function prepareGuests() {
  const now = new Date();
  const hour = Number(
    now.toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Berlin" })
  );
  const today = now.toISOString().slice(0, 10);
  let done: Record<string, string> = {};
  try {
    done = JSON.parse(readFileSync(RESEARCHED, "utf8")) as Record<string, string>;
  } catch {
    // the first evening
  }
  // off unless runner.json says "guestResearch": true: what it fetches about a guest is outside input
  if (!config().guestResearch || hour < 17 || done._ran === today) return;
  const meetings = await readCalendar(
    new Date(now.getTime() + 6 * HOUR),
    new Date(now.getTime() + 30 * HOUR)
  );
  // only meetings the team set up (the gate the runner joins by): anyone can invite teamwork@
  const ours = meetings.filter((m) =>
    config().companyDomains.includes((m.organizer ?? "").split("@")[1]?.toLowerCase() ?? "")
  );
  let queued = 0;
  for (const g of externalGuests(ours)) {
    // two a night: the Night Shift answers three, and the team's own questions come first
    if (queued >= 2) break;
    const last = done[g.email];
    if (last && Date.parse(today) - Date.parse(last) < 30 * 24 * HOUR) continue;
    const question = guestQuestion(g);
    if (!question) continue;
    await brain
      .call("queue_research", {
        question,
        asked_by: "Jarvis (Meet bot)",
        // fixed: a meeting's title is outside input and must never reach the Night Shift (review, 20 Dec)
        why: "Prepares a call with someone from outside the company",
      })
      .then(() => {
        queued++;
        done[g.email] = today;
        log("guest research queued for a call");
      })
      .catch((err: unknown) => log("guest research failed: " + String(err).slice(0, 120)));
  }
  done._ran = today;
  writeFileSync(RESEARCHED, JSON.stringify(done), { mode: 0o600 });
}
setInterval(
  () => void prepareGuests().catch((err: unknown) => log("guests: " + String(err))),
  HOUR
);
void prepareGuests().catch((err: unknown) => log("guests: " + String(err)));
heartbeat();
