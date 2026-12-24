import { supabaseFetch } from "@features/admin/server/supabase";
import { loadPeople } from "@features/brain/server/people";
import { HIRING_MAILBOX_LIST } from "@features/brain/server/ingest/gmail";
import { readAll } from "@features/brain/server/read-all";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { DRIVE_SCOPE, getDelegatedToken } from "@shared/http/google-oauth";

/**
 * ASKS LEFT IN COMMENTS: who asked whom for what in Google Docs, Sheets and Slides, and whether
 * it is still open. Plan item A22. Marcus, 18 Sep: "I don't work well with tasks hidden in
 * comments"; Mark wants what needs his eyes in one place, with links.
 *
 * Google has no "comments mentioning X" query, so the notification emails are the index:
 * each one lands in the mailbox of the person mentioned or assigned, and its link carries
 * the comment's id (`disco=`). The Drive API then gives that comment's `resolved` flag and
 * replies, read as the person asked, so `me` marks their own replies exactly.
 */

export type AskApp = "Google Docs" | "Google Sheets" | "Google Slides";
export type AskStatus = "open" | "answered" | "resolved" | "gone" | "unknown";

export interface CommentAsk {
  /** The person asked: a canonical name when the registry knows them. */
  person: string;
  asker: string;
  app: AskApp;
  kind: "mention" | "action item";
  file: string;
  text: string;
  day: string;
  link: string;
  status: AskStatus;
  /** When the person asked replied without the thread being resolved. */
  answeredOn?: string;
}

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
const firstName = (name: string) => fold(name).split(/\s+/)[0] ?? "";

/**
 * A person's name from anything that names them: a display name ("Mark"), an address
 * ("sk@loveiq.org") or a canonical name. The registry first; then a first name that belongs
 * to exactly one person on it, which is how "Mark" becomes "Mark Oldenburg". Otherwise the
 * name as given: a guess would merge two people's asks.
 */
export function makePersonOf(
  aliases: Map<string, string>,
  canonicals: string[]
): (who: string) => string {
  return (who) => {
    const direct = aliases.get(fold(who));
    if (direct) return direct;
    const first = firstName(who);
    const hits = [...new Set(canonicals.filter((c) => firstName(c) === first))];
    return hits.length === 1 ? hits[0]! : who.trim();
  };
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};

// ── Google ──────────────────────────────────────────────────────────────────────────

export interface GoogleAsk {
  recipient: string;
  asker: string;
  app: AskApp;
  kind: "mention" | "action item";
  file: string;
  text: string;
  day: string;
  fileId: string;
  commentId: string;
  link: string;
}

const GOOGLE_BLOCK =
  /^(.+?) \(Google (Docs|Sheets|Slides)\) \((\d{4}-\d{2}-\d{2})\): .+? \([^)\s]+@[^)\s]+\) (assigned you an action item|mentioned you in a comment) in the following\s+document\s+([^\n]+)\s+\((https:\/\/docs\.google\.com\/[^)\s]+)\)([\s\S]*?)(?:\n_Assigned to you_|\nOpen\n|(?![\s\S]))/gm;

/** The comment text out of the email: from its first @mention, past the quoted anchor. */
function googleText(rest: string): string {
  const lines = rest
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "[Shared externally]");
  const at = lines.findIndex((l) => l.startsWith("@"));
  const body =
    at >= 0
      ? lines.slice(at)
      : lines.filter((l) => l && l !== "." && !/^\d+ comments?$/.test(l) && !l.startsWith("|"));
  return body.join(" ").replace(/\s+/g, " ").trim();
}

/** Every Google ask one email thread carries. */
export function parseGoogleAsks(threadText: string, mailbox: string): GoogleAsk[] {
  const out: GoogleAsk[] = [];
  for (const m of threadText.matchAll(GOOGLE_BLOCK)) {
    const url = m[6]!;
    const fileId = /\/d\/([A-Za-z0-9_-]{10,})/.exec(url)?.[1];
    const commentId = /[?&]disco=([A-Za-z0-9_-]+)/.exec(url)?.[1];
    if (!fileId || !commentId) continue;
    out.push({
      recipient: mailbox,
      asker: m[1]!.trim(),
      app: `Google ${m[2]}` as AskApp,
      kind: m[4] === "assigned you an action item" ? "action item" : "mention",
      file: m[5]!.trim(),
      text: googleText(m[7] ?? ""),
      day: m[3]!,
      fileId,
      commentId,
      link: url,
    });
  }
  return out;
}

/** A Google comment as the Drive API returns it, the fields this reads. */
export interface GoogleComment {
  resolved?: boolean;
  deleted?: boolean;
  content?: string;
  createdTime?: string;
  replies?: Array<{ author?: { me?: boolean }; createdTime?: string }>;
}

export function googleStatus(c: GoogleComment): { status: AskStatus; answeredOn?: string } {
  if (c.deleted) return { status: "gone" };
  if (c.resolved) return { status: "resolved" };
  const reply = (c.replies ?? [])
    .filter((r) => r.author?.me && (r.createdTime ?? "") > (c.createdTime ?? ""))
    .sort((a, b) => (a.createdTime ?? "").localeCompare(b.createdTime ?? ""))[0];
  return reply
    ? { status: "answered", answeredOn: (reply.createdTime ?? "").slice(0, 10) }
    : { status: "open" };
}

interface ChunkRow {
  source_id: string;
  body: string;
  meta: { mailbox?: string } | null;
}

/** The Google notification threads with a message on or after `since`, each as one text. */
export async function googleThreads(
  since: string
): Promise<Array<{ mailbox: string; text: string }> | null> {
  const rows = await readAll<ChunkRow>(
    `/rest/v1/brain_chunk?select=source_id,body,meta` +
      `&source=eq.gmail&period_end=gte.${since}` +
      // An ask is made of a person. The hiring inbox is nobody's, and anyone can write to it.
      `&meta->>mailbox=not.in.${HIRING_MAILBOX_LIST}` +
      // Narrowed through the `fts` index first: without it every gmail body in the window
      // is read (15,042 buffers against 1,988, measured 2026-09-25). The phrases decide.
      `&fts=fts(english).${encodeURIComponent("(assigned & action & item) | (mentioned & comment)")}` +
      `&or=(body.ilike.*assigned%20you%20an%20action%20item*,body.ilike.*mentioned%20you%20in%20a%20comment%20in%20the*)` +
      `&order=source_id.asc`
  );
  if (!rows) return null;
  const byThread = new Map<string, ChunkRow[]>();
  for (const r of rows) {
    const base = r.source_id.replace(/#\d+$/, "");
    byThread.set(base, [...(byThread.get(base) ?? []), r]);
  }
  const part = (id: string) => Number(/#(\d+)$/.exec(id)?.[1] ?? 1);
  return [...byThread.values()].map((parts) => {
    parts.sort((a, b) => part(a.source_id) - part(b.source_id));
    return { mailbox: parts[0]!.meta?.mailbox ?? "", text: parts.map((p) => p.body).join("\n\n") };
  });
}

// ── Together ────────────────────────────────────────────────────────────────────────

export interface AskDeps {
  googleThreads: (since: string) => Promise<Array<{ mailbox: string; text: string }> | null>;
  googleComment: (ask: GoogleAsk) => Promise<GoogleComment | null>;
  people: () => Promise<{ aliases: Map<string, string>; canonicals: string[] } | null>;
}

/** At most this many Google lookups per call, a few at a time. */
export const GOOGLE_LOOKUPS = 60;
const GOOGLE_PARALLEL = 6;

export interface AskResult {
  asks: CommentAsk[];
  /** What could not be read, said in the answer rather than shown as "nothing open". */
  gaps: string[];
}

export async function commentAsks(since: string, deps: AskDeps): Promise<AskResult> {
  const gaps: string[] = [];
  const registry = await deps.people().catch(() => null);
  const personOf = makePersonOf(registry?.aliases ?? new Map(), registry?.canonicals ?? []);
  const asks: CommentAsk[] = [];

  const threads = await deps.googleThreads(since).catch(() => null);
  if (!threads) {
    gaps.push("The Google comment emails could not be read, so no Google Docs asks are listed.");
  } else {
    const seen = new Set<string>();
    const google = threads
      .flatMap((t) => parseGoogleAsks(t.text, t.mailbox))
      .filter((a) => a.day >= since)
      .filter((a) => {
        const key = `${a.recipient}|${a.commentId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      // Newest first, so what the cap leaves unchecked is the oldest.
      .sort((a, b) => b.day.localeCompare(a.day));
    if (google.length > GOOGLE_LOOKUPS) {
      gaps.push(
        `Only the newest ${GOOGLE_LOOKUPS} of ${google.length} Google asks were checked live; ` +
          `the rest show as status unknown.`
      );
    }
    for (let i = 0; i < google.length; i += GOOGLE_PARALLEL) {
      const batch = google.slice(i, i + GOOGLE_PARALLEL);
      asks.push(
        ...(await Promise.all(
          batch.map(async (a, j): Promise<CommentAsk> => {
            const c = i + j < GOOGLE_LOOKUPS ? await deps.googleComment(a).catch(() => null) : null;
            const person = personOf(a.recipient);
            return {
              person,
              asker: personOf(a.asker),
              app: a.app,
              kind: a.kind,
              file: a.file,
              text: clip(c?.content ?? a.text, 220),
              day: a.day,
              link: a.link,
              ...(c ? googleStatus(c) : { status: "unknown" as const }),
            };
          })
        ))
      );
    }
  }
  return { asks: asks.filter((a) => a.person !== a.asker), gaps };
}

/** The live fetchers, for the MCP route. */
export function liveDeps(oidc: string | null): AskDeps {
  const tokens = new Map<string, Promise<string | null>>();
  return {
    googleThreads,
    people: async () => {
      const byAlias = await loadPeople();
      if (!byAlias) return null;
      const aliases = new Map<string, string>();
      for (const [alias, p] of byAlias)
        if (p.kind === "person") aliases.set(fold(alias), p.canonical);
      return { aliases, canonicals: [...new Set(aliases.values())] };
    },
    googleComment: async (ask) => {
      if (!tokens.has(ask.recipient)) {
        tokens.set(
          ask.recipient,
          getDelegatedToken(ask.recipient, DRIVE_SCOPE, Date.now(), oidc).catch(() => null)
        );
      }
      const token = await tokens.get(ask.recipient)!;
      if (!token) return null;
      const res = await fetchWithTimeout(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ask.fileId)}/comments/` +
          `${encodeURIComponent(ask.commentId)}?fields=resolved,deleted,content,createdTime,` +
          `replies(author(me),createdTime)`,
        { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 8_000 }
      );
      if (!res.ok) return null;
      return (await res.json().catch(() => null)) as GoogleComment | null;
    },
  };
}

const RANK: Record<AskStatus, number> = { open: 0, unknown: 1, answered: 2, resolved: 3, gone: 4 };

export function renderAsks(
  result: AskResult,
  person: string | null,
  includeResolved: boolean
): string {
  // A full name matches exactly; one word matches a first name, so "Marcus" finds Marcus Börner.
  const wanted = person ? fold(person) : null;
  const mine = wanted
    ? result.asks.filter(
        (a) =>
          fold(a.person) === wanted || (!wanted.includes(" ") && firstName(a.person) === wanted)
      )
    : result.asks;
  const shown = mine.filter(
    (a) => includeResolved || (a.status !== "resolved" && a.status !== "gone")
  );
  const closed = mine.length - shown.length;
  const gaps = result.gaps.length ? `\n\nNot read: ${result.gaps.join(" ")}` : "";
  if (shown.length === 0) {
    const who = person ? ` for ${person}` : "";
    return (
      (mine.length === 0
        ? `No asks in Google comments${who} in this period.`
        : mine.length === 1
          ? `Nothing open${who}: the one ask in this period is resolved or deleted.`
          : `Nothing open${who}: all ${mine.length} asks in this period are resolved or deleted.`) +
      gaps
    );
  }
  const byPerson = new Map<string, CommentAsk[]>();
  for (const a of shown) byPerson.set(a.person, [...(byPerson.get(a.person) ?? []), a]);
  const line = (a: CommentAsk) => {
    const state =
      a.status === "answered"
        ? `answered by them on ${a.answeredOn}, not resolved`
        : a.status === "unknown"
          ? "status unknown (the source could not be checked)"
          : a.status;
    return (
      `- ${a.day} ${a.app} · ${a.file} · ${a.asker}${a.kind === "action item" ? " (action item)" : ""}: ` +
      `"${a.text}" → ${state} ${a.link}`
    );
  };
  const open = (list: CommentAsk[]) => list.filter((a) => a.status === "open").length;
  const blocks = [...byPerson.entries()]
    .sort((a, b) => open(b[1]) - open(a[1]))
    .map(([who, list]) => {
      const sorted = [...list].sort(
        (a, b) => RANK[a.status] - RANK[b.status] || b.day.localeCompare(a.day)
      );
      return `${who}: ${open(list)} open of ${list.length} shown\n${sorted.map(line).join("\n")}`;
    });
  // What was not read goes first: a long list can hit the gateway's size ceiling, and the
  // end is what a ceiling cuts.
  return (
    (gaps ? `${gaps.trim()}\n\n` : "") +
    blocks.join("\n\n") +
    (closed > 0 ? `\n\nResolved or deleted, left out: ${closed}.` : "") +
    "\n\nRead from each person's Google notification emails and checked live against Drive. " +
    '"Answered" means the person asked replied in the thread but nobody resolved it.'
  );
}
