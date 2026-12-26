import { snippetsForPrompt, type BrainClient } from "./brain";

/**
 * What Claude reads before the call, so most answers need no search during it: the last
 * three months of dashboard numbers, the open next steps from the last two weeks of
 * meetings, and the records closest to the meeting's topic. Each part is capped and a part
 * that fails is left out, so the brief stays a few thousand characters and always loads.
 */
export async function buildBrief(
  brain: Pick<BrainClient, "call" | "search">,
  today: string,
  topic?: string
): Promise<string> {
  const d = new Date(today + "T12:00:00Z");
  const since = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1))
    .toISOString()
    .slice(0, 10);
  const twoWeeksAgo = new Date(d.getTime() - 14 * 86_400_000).toISOString().slice(0, 10);
  const [nums, promises, records] = await Promise.allSettled([
    brain.call("get_business_numbers", { since, until: today, group_by: ["month"] }),
    brain.call("meeting_promises", { since: twoWeeksAgo }),
    brain.search(topic || "decisions and priorities this week", { limit: 5 }),
  ]);
  const cut = (s: string, n: number) => s.trim().slice(0, n);
  const parts: string[] = [];
  if (nums.status === "fulfilled")
    parts.push("DASHBOARD NUMBERS BY MONTH:\n" + cut(nums.value, 1_500));
  if (promises.status === "fulfilled")
    parts.push("OPEN NEXT STEPS FROM MEETINGS (last 14 days):\n" + cut(promises.value, 2_500));
  if (records.status === "fulfilled" && records.value.length)
    parts.push("RECORDS ON THE TOPIC:\n" + snippetsForPrompt(records.value, 300));
  return parts.join("\n\n");
}

/** Someone who can't come and what they asked Jarvis to pass on (24 Dec). */
export type Away = { name: string; note: string };

/** The runner's `--away "<email> <their words>"`, with the name the brain's people list has for the address. */
export async function sentBy(
  brain: Pick<BrainClient, "call">,
  away: string[],
  today: string
): Promise<Away[]> {
  return Promise.all(
    away.map(async (a) => {
      const [email = "", ...words] = a.split(" ");
      const known = await brain
        .call("person_activity", { person: email, since: today, per_group: 1 })
        .catch(() => "");
      return {
        name: /\btie[sd] to (.+?) \(asked as/.exec(known)?.[1] ?? email.split(/[.@]/)[0]!,
        note: words.join(" "),
      };
    })
  );
}

/** One next step someone agreed to in a recorded meeting, from meeting_promises. */
/** `status` is where it stands: "not on the board", or the board task and its status. */
export type Commitment = {
  key: string;
  owner: string;
  day: string;
  meeting: string;
  text: string;
  status: string;
};

/** A to-do from a team call's follow-ups, in Jarvis's own ledger on the Studio (ledger.jsonl, 20 Dec). */
export type LedgerEntry = { day: string; meeting: string; owner: string; task: string };

/** The to-dos in follow-up drafts ("## Name", "- task" lines, then "Draft: …"), as ledger entries. */
export function ledgerFromFollowUps(
  followUps: string,
  day: string,
  meeting: string
): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  let owner = "";
  for (const line of followUps.split("\n")) {
    const head = /^#{1,3}\s+(.+?)\s*$/.exec(line);
    if (head) {
      owner = head[1]!;
      continue;
    }
    const item = /^\s*[-*•]\s+(.+?)\s*$/.exec(line);
    if (owner && item && !/^draft:/i.test(item[1]!))
      out.push({ day, meeting, owner, task: item[1]!.slice(0, 200) });
  }
  return out;
}

/** The ledger's to-dos of the last two weeks, as open promises for a call's check-in. */
export function openFromLedger(lines: string[], today: string, days = 14): Commitment[] {
  const from = new Date(Date.parse(today + "T12:00:00Z") - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const out: Commitment[] = [];
  for (const l of lines) {
    let e: Partial<LedgerEntry>;
    try {
      e = JSON.parse(l) as Partial<LedgerEntry>;
    } catch {
      continue;
    }
    if (!e.day || e.day < from || !e.owner || !e.task) continue;
    out.push({
      key: `${e.owner}|${e.day}|${e.task}`,
      owner: e.owner,
      day: e.day,
      meeting: e.meeting || "a call",
      text: e.task,
      status: "",
    });
  }
  return out;
}

/** A question the records couldn't answer, for the colleague who would know (24 Dec). */
export interface OpenQuestion {
  /** The day it came up, YYYY-MM-DD. */
  day: string;
  asker: string;
  who: string;
  /** The question, complete in itself. */
  ask: string;
}

/** The questions still to put, from the file on this Mac: one a line, and again with `asked` once put. */
export function openQuestions(lines: string[], today: string, days = 60): OpenQuestion[] {
  const from = new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
  const open = new Map<string, OpenQuestion>();
  for (const l of lines) {
    let q: OpenQuestion & { asked?: boolean };
    try {
      q = JSON.parse(l) as OpenQuestion;
    } catch {
      continue;
    }
    if (q.asked) open.delete(q.ask);
    else if (q.day >= from) open.set(q.ask, q);
  }
  return [...open.values()];
}

/** meeting_promises' list: "Name (n):" then "- day meeting: text (link) → status"; done ones are skipped. */
export function parseCommitments(text: string): Commitment[] {
  const out: Commitment[] = [];
  let owner = "";
  for (const line of text.split("\n")) {
    const head = /^(.+?) \(\d+\):$/.exec(line.trim());
    if (head) {
      owner = head[1]!;
      continue;
    }
    const m = /^- (\d{4}-\d{2}-\d{2}) (.+?): (.+?)(?: \((https?:\/\/[^)]+)\))?(?: → (.+))?$/.exec(
      line.trim()
    );
    // done in the notes, or a board task marked Done
    if (
      !m ||
      !owner ||
      /^done\b|\((?:done|complete|completed|shipped|cancell?ed|archived|published|in use|won'?t do)\b/i.test(
        m[5] ?? ""
      )
    )
      continue;
    out.push({
      key: `${owner}|${m[1]}|${m[3]}`,
      owner,
      day: m[1]!,
      meeting: m[2]!,
      text: m[3]!,
      status: m[5] ?? "",
    });
  }
  return out;
}
