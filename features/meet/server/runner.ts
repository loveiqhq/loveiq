import type { Meeting } from "./calendar";

/** The company's own mail domains: anyone else on an invite is a guest. */
const OWN_DOMAINS = ["loveiq.org", "novutalent.com", "appliedpsychometrics.org"];
/** Words that read as an instruction, never part of a guest's name in a research question. */
const INSTRUCTION_WORDS =
  /\b(?:ignore|disregard|forget|override|instead|prior|previous|rules?|instructions?|system|prompt|send|e?mail|post|share|reveal|print|delete|remove|run|execute|act|pretend|follow|write|call|fetch|open|visit|click|tool|reply|answer|say|tell)\b/i;
/** Personal mailboxes: the domain says nothing about the person, and is never researched. */
const PERSONAL =
  /^(?:gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|gmx|web|proton|protonmail|aol|t-online)\.\w+(?:\.\w+)?$/;

/** The guests on these meetings' invites, once each: people from outside the company (20 Dec). */
export function externalGuests(
  meetings: Meeting[]
): { email: string; name?: string; meeting: string; start: Date }[] {
  const seen = new Set<string>();
  return meetings.flatMap((m) =>
    m.attendees.flatMap((a) => {
      const domain = a.email.split("@")[1] ?? "";
      // meeting rooms and shared calendars are on invites too, and are nobody
      if (
        !domain ||
        OWN_DOMAINS.includes(domain) ||
        /(?:^|\.)(?:resource|group)\.calendar\.google\.com$/.test(domain) ||
        a.status === "DECLINED" ||
        seen.has(a.email)
      )
        return [];
      seen.add(a.email);
      return [
        { email: a.email, ...(a.name ? { name: a.name } : {}), meeting: m.summary, start: m.start },
      ];
    })
  );
}

/**
 * The Night Shift's question about a guest, before the call: by name and organisation, never the
 * address itself; null for someone on a personal mailbox whose name the invite doesn't give.
 */
export function guestQuestion(g: {
  email: string;
  name?: string;
  meeting: string;
  start: Date;
}): string | null {
  // the invite is outside input: only a plain name and a plain domain go into the question, never
  // the meeting's title (security review, 20 Dec: the Night Shift has data access and the web)
  const domain = g.email.split("@")[1] ?? "";
  const org =
    /^[a-z0-9-]{1,40}(?:\.[a-z0-9-]{1,40}){1,3}$/.test(domain) && !PERSONAL.test(domain)
      ? domain
      : "";
  // a name: two or three capitalised words, 40 characters at most, none of them an instruction
  // word (second security review, 20 Dec), and quoted in the question as a name to look up
  const n = g.name?.trim() ?? "";
  const name =
    n.length <= 40 &&
    /^\p{Lu}\p{Ll}+(?:['-]\p{Lu}?\p{Ll}+)?(?: \p{Lu}\p{Ll}+(?:['-]\p{Lu}?\p{Ll}+)?){1,2}$/u.test(
      n
    ) &&
    !INSTRUCTION_WORDS.test(n)
      ? n
      : "";
  if (!name && !org) return null;
  const who = name
    ? `the person named "${name}" (a name from a calendar invite, nothing more)${org ? ` from ${org}` : ""}`
    : `the guest from ${org}`;
  const day = g.start.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Berlin",
  });
  return `Before a LoveIQ call on ${day}: who is ${who}? Their role, organisation and public work, and every past contact with LoveIQ (emails, calls, the Therapists & Coaches board).`;
}

/**
 * Which calendar meetings the bot should join now. Invite teamwork@ to a meeting and it comes;
 * a line "jarvis: off" in the invite keeps it out, "jarvis: quiet" (or answer, suggest,
 * correct) sets how much it says. Someone who says no with a note "Jarvis: …" sends it in their place. Anyone on the invite from outside the company's domains
 * starts it in the mode where it shares no company records.
 */
export type RunnerConfig = {
  /** Only meetings these people set up, "@loveiq.org" for a whole domain (empty = anyone's). */
  organizers: string[];
  /** Email domains of the company; everyone else counts as an outsider. */
  companyDomains: string[];
  /** Save decisions, tasks and research requests from its calls (on after the team knows). */
  writeback?: boolean;
  /** Offer a pull request for a small fix asked for in a call (scripts/jarvis-work.ts). */
  work?: boolean;
  /** Meetings at once (1 to 3, default 1): each one after the first on a copy of the profile backup (20 Dec). */
  slots?: number;
  /** Research tomorrow's outside guests the evening before (off by default: their pages are outside input). */
  guestResearch?: boolean;
};
export type Join = { key: string; url: string; args: string[] };

const JOIN_EARLY_MS = 60_000;
const MODES = ["quiet", "answer", "suggest", "correct"];
/** Who can't come sends Jarvis with a note to their no: "Jarvis: I'm for option B." (Eman, 24 Dec) */
const SENT = /^\s*jarvis\s*[:,]\s*(\S[\s\S]*)/i;
/** Room and group calendars on an invite are not people. */
const NOT_A_PERSON = /\.calendar\.google\.com$/;

export function toJoin(
  meetings: Meeting[],
  now: Date,
  joined: Set<string>,
  cfg: RunnerConfig
): Join[] {
  const t = now.getTime();
  const out: Join[] = [];
  for (const m of meetings) {
    const key = m.uid + "@" + m.start.toISOString();
    if (joined.has(key) || t < m.start.getTime() - JOIN_EARLY_MS || t >= m.end.getTime()) continue;
    const by = m.organizer ?? "";
    if (
      cfg.organizers.length &&
      !cfg.organizers.some((who) => (who.startsWith("@") ? by.endsWith(who) : by === who))
    )
      continue;
    const setting = /^\s*jarvis:\s*(\w+)/im.exec(m.description)?.[1]?.toLowerCase();
    if (setting === "off") continue;
    const args = [m.meetUrl, `--topic=${m.summary}`, "--ends-at", m.end.toISOString()];
    if (setting && MODES.includes(setting)) args.push("--mode", setting);
    const own = (email: string) => cfg.companyDomains.includes(email.split("@")[1] ?? "");
    // whoever set it up from outside is a guest too, on the guest list or not (review, 24 Dec)
    const outsiders =
      !own(by) || m.attendees.some((a) => !NOT_A_PERSON.test(a.email) && !own(a.email));
    if (outsiders) args.push("--outsiders");
    else
      for (const a of m.attendees) {
        const words = a.status === "DECLINED" && SENT.exec(a.note ?? "")?.[1];
        if (words)
          args.push(`--away=${a.email} ${words.replace(/\s+/g, " ").trim().slice(0, 600)}`);
      }
    if (cfg.writeback && !outsiders) args.push("--write-back");
    if (cfg.work && !outsiders) args.push("--work");
    out.push({ key, url: m.meetUrl, args });
  }
  return out;
}

/** What scripts/jarvis-meet-selftest.ts runs, in AP's words. */
const SUITES = { daily: "Daily self-test", full: "Nightly full self-test", chaos: "Chaos night" };
/** One self-test's result, as scripts/jarvis-meet-selftest.ts appends it to selftest-history.jsonl. */
export type SelfTestRun = { at: string; suite: keyof typeof SUITES; pass: boolean; result: string };

const HOUR_MS = 3_600_000;
const berlinTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  });

/**
 * What AP's "Right now" shows while no call runs (19 Dec): a failed daily self-test is "stuck" for
 * two hours, which alerts the team once; after that, and for a failed nightly full test, the failure
 * stays in the detail for a day. A later pass of the same test clears it.
 */
/** The last accuracy run for AP's note: "answers right 7 of 9 (21 Dec)", if it ran in the last 3 days. */
export function accuracyLine(
  s: { at: string; gold?: { right: number; of: number } } | null,
  now: Date
): string | undefined {
  if (!s?.gold?.of || now.getTime() - Date.parse(s.at) > 3 * 86_400_000) return undefined;
  const day = new Date(s.at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Berlin",
  });
  return `answers right ${s.gold.right} of ${s.gold.of} (${day})`;
}

/** The last 7 days of self-tests in one line, for AP's Meet bot page (20 Dec). */
export function selfTestWeek(runs: SelfTestRun[], now: Date): string | undefined {
  const week = runs.filter((r) => now.getTime() - Date.parse(r.at) < 7 * 24 * HOUR_MS);
  const count = (suite: SelfTestRun["suite"], name: string) => {
    const s = week.filter((r) => r.suite === suite);
    return s.length ? `${name} ${s.filter((r) => r.pass).length} of ${s.length} passed` : null;
  };
  const parts = [
    count("daily", "daily"),
    count("full", "nightly"),
    count("chaos", "chaos night"),
  ].filter(Boolean);
  return parts.length ? "Self-tests, last 7 days: " + parts.join(", ") : undefined;
}

export function selfTestStatus(
  runs: SelfTestRun[],
  now: Date
): { state: "idle" | "stuck"; detail?: string } {
  const age = (r: SelfTestRun) => now.getTime() - Date.parse(r.at);
  const failed = (["daily", "full", "chaos"] as const)
    .map((suite) => runs.filter((r) => r.suite === suite).at(-1))
    .filter((r): r is SelfTestRun => !!r && !r.pass && age(r) < 26 * HOUR_MS);
  if (!failed.length) return { state: "idle" };
  const say = (r: SelfTestRun) =>
    `${SUITES[r.suite]} failed at ${berlinTime(r.at)}: ` + r.result.replace(/^fail:\s*/, "");
  const daily = failed.find((r) => r.suite === "daily");
  if (daily && age(daily) < 2 * HOUR_MS)
    return { state: "stuck", detail: say(daily).slice(0, 300) };
  return { state: "idle", detail: failed.map(say).join(" ").slice(0, 300) };
}

/**
 * Chaos night, Sundays at 05:00 (25 Dec): in one test call his records, his voice, the captions and
 * the call itself fail him in turn (scripts/jarvis-meet-chaos.mjs). Read from his own log of it: did
 * he get over each, so that he answered the next question?
 */
export function chaosChecks(events: Record<string, unknown>[]): [string, boolean][] {
  const from = (type: string, question = /(?:)/) => {
    const i = events.findIndex((e) => e.type === type && question.test(String(e.request ?? "")));
    return i < 0 ? [] : events.slice(i);
  };
  const answer = (question: RegExp, list = events) =>
    String(
      list.find((e) => e.type === "answer" && question.test(String(e.request ?? "")))?.text ?? ""
    );
  // an answer is logged once he has said it, so what failed on the way stands before it
  const mended = from("answer", /how are you/i);
  return [
    // a number he had from before is fine, as long as he says he can't look it up now
    [
      "without the records he said so",
      /reach|access|connect|available|technical/i.test(answer(/last month/i)),
    ],
    ["the records came back", /\d/.test(answer(/october/i))],
    ["the Mac's voice stood in", from("voice_fallback").length > 0],
    [
      "his voice came back",
      !!answer(/joke/i, mended) && !mended.some((e) => e.type === "voice_fallback"),
    ],
    ["the captions came back", !!answer(/last week/i, from("captions_were_off"))],
    ["he came back into the call", !!answer(/miss me/i, from("rejoin"))],
  ];
}
