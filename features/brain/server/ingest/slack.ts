import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { supabaseFetch } from "@features/admin/server/supabase";
import { splitBody } from "./notion";
import {
  isJobApplication,
  isLegalInstrument,
  chunkPage,
  recordSweep,
  shouldSweep,
  sweepStale,
  touchChunks,
  upsertChunks,
  type BrainRow,
  type IngestResult,
} from "./upsert";

/**
 * Slack conversation history — the company's real decision log.
 *
 * Most of what a team agrees is never written down anywhere else: it happens in a
 * channel, in prose, with the reasoning attached. The repo has the RESULT of those
 * decisions and Notion has the tasks, but the argument only exists here.
 *
 * ONE CHUNK PER CHANNEL PER DAY, not per message. A single Slack message is
 * usually meaningless alone ("yeah agreed", "let's do the second one") — the unit
 * that answers a question is the exchange around it. Grouping by day keeps related
 * turns together, gives `period_end` something real to sort on, and stops 3,000
 * one-line chunks from crowding out every other source.
 *
 * BOT MESSAGES ARE EXCLUDED, which is why joining every public channel is safe.
 * `#commits-prod-staging` and `#prod-alerts` are almost entirely machine output.
 * (This once read "the commits are already indexed from git — 1,537 of them"; they
 * are not, and have not been since 2026-09-09, when they were measured to drown
 * retrieval and removed — see `scripts/brain-ingest-repo.mjs`. The exclusion stands
 * on its own: a commit bot posting into Slack is machine output either way.) Filtering on
 * authorship rather than on a channel allow-list means a human comment in an alerts
 * channel is still kept, and a new bot channel needs no configuration.
 */

/**
 * Channels that are NEVER indexed, whatever the bot has been invited to.
 *
 * Membership is normally the whole boundary, and for a team channel that is right. It is
 * not enough for a channel that receives CUSTOMER mail. `#email-inbox` exists to forward
 * whatever arrives at the company address into Slack — in the words of the person who
 * created it, "only to serve as a faster way to receive an email ... since some messages
 * may be sensitive", restricted to three people on purpose. The brain's corpus is
 * undifferentiated and readable by anyone holding one shared token, so indexing that
 * channel turns every inbound customer email into a searchable document.
 *
 * That crosses the one line this system does not move (CLAUDE.md, "Who can see what"):
 * `brain_chunk` must never index user-level rows — survey answers, individual reports,
 * email addresses. Open access among the team is a choice the company made; publishing
 * what a customer wrote to us privately is not the same choice.
 *
 * Found 2026-09-14: the channel had two days indexed, both benign internal chatter about
 * setting the channel up. Nothing had leaked — but the ingest was live, so the next
 * customer email would have.
 *
 * Names, not ids, because a channel can be recreated and the intent follows the name.
 */
// `hr` is the recruiting channel: it names and assesses candidates (owner's decision,
// 2026-09-23). `expert-talks` carries Survey 2.0 readers' names and whole phone numbers
// (2026-11-26; the bot isn't a member, this keeps it so). `purgeDenylistedChannels` removes
// what is already stored on the next run.
// `brain-breaks` is memes and jokes, "No work talk here" (2026-12-17), and the ingest now joins
// public channels by itself, so it has to say no to this one.
const NEVER_INDEX = new Set(["email-inbox", "hr", "expert-talks", "brain-breaks"]);

/**
 * Remove anything already indexed from a channel that is now on the denylist.
 *
 * FILTERING THE WALK IS ONLY HALF THE FIX, and the other half was missing for three days.
 * When `#email-inbox` was denylisted on 2026-09-14 the two days already in the corpus were
 * noticed, written down in the comment above, and then left there. Slack is one of the
 * sources that never sweeps, so nothing would ever have removed them — and `touchChunks`
 * re-stamps `updated_at` daily, so they read as freshly maintained rather than as orphans.
 * Audited 2026-09-17: both were still present and still searchable.
 *
 * Runs every ingest rather than once, so adding a channel to the list is all anyone has to
 * do — the corpus catches up by itself instead of needing a manual delete nobody
 * remembers. Returns the number removed; failure is logged and never aborts the run,
 * because a purge that cannot reach the database must not also stop the indexing.
 */
export async function purgeDenylistedChannels(
  names: Iterable<string> = NEVER_INDEX
): Promise<number> {
  let removed = 0;
  for (const name of names) {
    try {
      const res = await supabaseFetch(
        `/rest/v1/brain_chunk?source=eq.${SOURCE}&meta->>channel=eq.${encodeURIComponent(name)}`,
        { method: "DELETE", headers: { Prefer: "return=headers-only,count=exact" } }
      );
      if (!res.ok) {
        logger.warn(
          { status: res.status, channel: name },
          "slack: could not purge a denylisted channel"
        );
        continue;
      }
      const range = res.headers.get("content-range");
      const n = range ? Number(range.split("/")[0]?.split("-")[1]) : NaN;
      // `count=exact` puts the total after the slash; the prefix is the range. Either way a
      // non-numeric header must not be reported as rows removed.
      const total = range ? Number(range.split("/")[1]) : NaN;
      removed += Number.isFinite(total) ? total : Number.isFinite(n) ? n : 0;
    } catch (err) {
      logger.warn({ err, channel: name }, "slack: purge of a denylisted channel threw");
    }
  }
  if (removed > 0) logger.warn({ removed }, "slack: removed chunks from denylisted channels");
  return removed;
}

const SOURCE = "slack";
const API = "https://slack.com/api";
const TIMEOUT_MS = 20_000;
const PAGE = 200;
/**
 * Per-channel history ceiling for a FULL walk: MAX_PAGES x PAGE messages. The
 * nightly pass is bounded by `oldest` instead, so this only caps a first-time or
 * rebuild walk. At 15 pages the ceiling was 3,000 and #all-loveiq already held
 * 2,575 (86%) — anything past it would have been permanently unreachable, silently.
 */
const MAX_PAGES = 50;
/** Replies are their own paginated list; 200 x 10 covers any realistic thread. */
const MAX_REPLY_PAGES = 10;
const MAX_RETRIES = 4;

/** Bump when the row SHAPE changes; a mismatch counts as stale. See notion.ts. */
// v5: v1-v4 never fetched replies under a bot parent, and truncated any thread
// past 100 replies.
// v4: v1-v3 stored Slack's HTML entities ("&amp;") rather than the typed text.
// v3: v1-v2 stored every thread reply BEFORE its parent and in reverse order.
// v2: v1 wrote days whose thread replies had been dropped by a 429 without
// recording the gap, so every v1 row must be rebuilt rather than trusted.
// v9: v1-v8 dropped any message with no text, so an upload posted without a caption
// left NO trace — not the file, not even that one was shared. File names are now
// rendered (no extra scope), and content is read when `files:read` is granted.
// v10: uploads that are signed legal instruments are no longer read.
export const SLACK_BUILDER_VERSION = 10;

/**
 * Message subtypes that are membership bookkeeping, not conversation. Slack emits
 * "has joined the channel" as a real message with a `user`, so filtering bots alone
 * leaves a channel looking like nothing but arrivals.
 */
const NOISE_SUBTYPES = new Set([
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "channel_unarchive",
  "bot_message",
  "bot_add",
  "bot_remove",
  "tombstone",
]);

export interface SlackMessage {
  type?: string;
  subtype?: string;
  user?: string;
  /**
   * Set on a message from another workspace, in a channel shared through Slack Connect. Our
   * own messages carried neither field when measured (2026-10-11, 12 of 12).
   */
  team?: string;
  user_team?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  reply_count?: number;
  /** Already on every `conversations.history` message; simply never read until now. */
  reactions?: Array<{ name?: string; count?: number }>;
  /** Uploads. Metadata needs no extra scope; the CONTENT needs `files:read`. */
  files?: Array<{
    id?: string;
    name?: string;
    filetype?: string;
    mimetype?: string;
    size?: number;
    url_private?: string;
  }>;
}

export interface SlackChannel {
  /** Set on private channels. Slack only returns ones the bot was invited to. */
  is_private?: boolean;
  /** Set on group DMs (multi-person IMs). Named `mpdm-a--b--c-1` by Slack. */
  is_mpim?: boolean;
  id?: string;
  name?: string;
  is_member?: boolean;
  is_archived?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The conversations this ingest reads, out of everything `conversations.list` returned.
 * Shared with `slack-media.ts`, so a screenshot is described only where its message is
 * indexed: never in a denylisted channel, never in a DM.
 */
export function isIndexedChannel(c: SlackChannel): boolean {
  return Boolean(c.is_member && !c.is_archived && c.id && c.name && !NEVER_INDEX.has(c.name));
}

/**
 * Public channels the bot is not in, which it should be: every public channel except the
 * denylist. The app holds `channels:join` and was in all nine when it was installed, but a channel
 * made later was never joined and nothing said so (17 Dec 2026: #new-assessments and #recruiting
 * had never been read). A private channel cannot even be listed until someone invites the bot
 * (#assesment-handover, the same day), so only public ones can be found here.
 */
export function unjoinedPublicChannels(listed: readonly SlackChannel[]): SlackChannel[] {
  return listed.filter(
    (c) =>
      !c.is_member &&
      !c.is_private &&
      !c.is_mpim &&
      !c.is_archived &&
      Boolean(c.id && c.name) &&
      !NEVER_INDEX.has(c.name as string)
  );
}

/** Joins one public channel (`channels:join`). False when Slack refuses; the run carries on. */
async function joinChannel(token: string, channel: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API}/conversations.join`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ channel }).toString(),
      timeoutMs: TIMEOUT_MS,
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (json?.ok) return true;
    logger.warn({ channel, error: json?.error }, "brain-ingest slack: could not join a channel");
    return false;
  } catch (err) {
    logger.warn({ err, channel }, "brain-ingest slack: could not join a channel");
    return false;
  }
}

export async function slackGet(
  token: string,
  path: string,
  params: Record<string, string | number>,
  isOutOfTime: () => boolean = () => false
): Promise<Record<string, unknown> | null> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();

  let res: Response | null = null;
  // `conversations.replies` is Slack Tier 3 (~50/min) and a busy channel trips it
  // within seconds. Discarding the page on 429 silently drops a whole thread while
  // the run still reports success, so honour Retry-After instead — it is the one
  // status where the server has told us exactly how to succeed.
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    res = await fetchWithTimeout(`${API}/${path}?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: TIMEOUT_MS,
    });
    if (res.status !== 429) break;
    if (attempt === MAX_RETRIES) {
      logger.warn({ path, attempts: attempt + 1 }, "brain-ingest slack: rate limited, giving up");
      return null;
    }
    const wait = Math.min(Number(res.headers.get("retry-after") ?? "2") || 2, 30);
    // NEVER SLEEP PAST THE DEADLINE. Slack's Retry-After can be 30s, and honouring
    // it blindly turned a 4-second pass into 40 and blew the cron's budget — one
    // rate-limited thread could eat the whole run. Giving up here is cheap: the
    // caller records a thread gap and the next run repairs that day.
    if (isOutOfTime()) {
      logger.warn({ path }, "brain-ingest slack: rate limited with no clock left, deferring");
      return null;
    }
    await sleep(wait * 1000);
  }
  if (!res || !res.ok) {
    logger.warn({ path, status: res?.status }, "brain-ingest slack: http error");
    return null;
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json?.ok) {
    // `missing_scope` is configuration, not an outage, and naming the scope turns a
    // dead end into a one-line fix.
    logger.warn(
      { path, error: json?.error, needed: json?.needed },
      "brain-ingest slack: api refused"
    );
    return null;
  }
  return json;
}

/**
 * Every conversation, not the first page of them.
 *
 * This was a single `limit: 200` call. The workspace shows 11 conversations
 * today so it fits, but the `is_member` filter runs on the RESULT — so past 200
 * the bot's own channels could fall off the end and simply stop being ingested,
 * with no error and nothing in the corpus to notice. `users.list` and
 * `conversations.history` in this same file already loop on `next_cursor`;
 * this was the odd one out, which is exactly how the next reader assumes it is
 * handled everywhere.
 *
 * Returns null on failure so the caller can keep its scope-fallback: an empty
 * page and a refused call must not look the same, or a missing scope would read
 * as "the bot is in no channels" and sweep the corpus.
 */
export async function listConversations(
  token: string,
  types: string
): Promise<SlackChannel[] | null> {
  const out: SlackChannel[] = [];
  let cursor = "";
  for (let page = 0; page < 20; page++) {
    const json = await slackGet(token, "conversations.list", {
      types,
      limit: 200,
      exclude_archived: "true",
      ...(cursor ? { cursor } : {}),
    });
    if (!json) return page === 0 ? null : out;
    out.push(...((json.channels as SlackChannel[]) ?? []));
    cursor = ((json.response_metadata as Record<string, string>) ?? {}).next_cursor ?? "";
    if (!cursor) break;
  }
  return out;
}

/** display name per user id, so a chunk reads "Marcus: …" not "<@U0B…>: …". */
export async function userNames(token: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const json = await slackGet(token, "users.list", { limit: 200, ...(cursor ? { cursor } : {}) });
    // Needs `users:read`. Without it every mention stays a raw id, which is
    // legible but much less useful — so this degrades rather than failing.
    if (!json) return out;
    for (const m of (json.members as Array<Record<string, unknown>>) ?? []) {
      const id = m.id as string | undefined;
      const profile = (m.profile ?? {}) as Record<string, unknown>;
      const name =
        (profile.real_name as string) || (profile.display_name as string) || (m.name as string);
      if (id && name) out.set(id, name);
    }
    cursor = ((json.response_metadata as Record<string, string>) ?? {}).next_cursor ?? "";
    if (!cursor) break;
  }
  return out;
}

/**
 * Reactions, rendered into the line as agreement.
 *
 * THE CHEAPEST AGREEMENT SIGNAL THERE IS, and it was being thrown away. Slack returns
 * `reactions` on every history message and the ingester read none of them. Measured
 * 2026-09-09, only 23 of 747 Slack and WhatsApp day-chunks carry explicit decision
 * language — people do not write "agreed, let us do it", they put a thumb up on the
 * message. Without reactions a proposal that the whole team endorsed is indistinguishable
 * in the corpus from one nobody answered.
 *
 * Written as words rather than emoji characters, because the corpus is searched with
 * `to_tsvector` and a 👍 tokenises to nothing — "reactions: thumbsup x3" is findable,
 * the emoji is not. The raw name is Slack's own (`+1`, `heavy_check_mark`, `tada`), kept
 * verbatim rather than mapped, since any mapping would be a guess about what the team
 * means by a given emoji.
 */
function reactionSuffix(m: SlackMessage): string {
  const rs = (m.reactions ?? []).filter((r) => r.name && (r.count ?? 0) > 0);
  if (rs.length === 0) return "";
  return `  [reactions: ${rs.map((r) => `${r.name} x${r.count}`).join(", ")}]`;
}

/**
 * Uploads worth reading. Images dominate what Slack actually holds — 25 of 36 files
 * shared since June 2026 are screenshots — and there is no OCR here, so this walk only
 * names them (`renderMessage`). Screenshots and screen recordings are described in words
 * by a separate job with a model, into rows of their own (`slack-media.ts`).
 */
const SLACK_FILE_TYPES = new Set(["pdf", "docx", "csv", "text", "markdown", "javascript", "json"]);
export const MAX_SLACK_FILE_BYTES = 4_000_000;
export const MAX_SLACK_FILE_CHARS = 20_000;

/** Pure: which of a message's uploads this ingester would try to read. */
export function readableFiles(m: SlackMessage): NonNullable<SlackMessage["files"]> {
  return (m.files ?? []).filter(
    (f) =>
      f.url_private &&
      SLACK_FILE_TYPES.has((f.filetype ?? "").toLowerCase()) &&
      (f.size ?? 0) > 0 &&
      (f.size ?? 0) <= MAX_SLACK_FILE_BYTES &&
      // The third door the same contract comes through. Drive and mail were closed
      // first; this one was found by asking the brain "what is in the confidentiality
      // agreement people signed" and reading what came back — two days of #all-loveiq
      // carrying the signed agreement in full, one of them with a colleague's home
      // address. `renderMessage` still NAMES the upload, so the channel still records
      // that a document was shared and signed; only its contents stop being read.
      !isLegalInstrument(f.name) &&
      !isJobApplication(f.name)
  );
}

/**
 * Set once per process when Slack refuses a download.
 *
 * Reading file CONTENT needs the `files:read` scope, which this bot did not have on
 * 2026-09-19 — a real download returned 403. Without this latch every upload in every
 * channel would retry and log on every run, which is how a missing scope turns into
 * noise that gets ignored. One warning, then the walk stops asking.
 */
let filesReadDenied = false;

/** Text out of one Slack upload. Returns "" for anything unreadable; never throws. */
async function slackFileText(
  token: string,
  file: NonNullable<SlackMessage["files"]>[number]
): Promise<string> {
  if (filesReadDenied || !file.url_private) return "";
  try {
    const res = await fetchWithTimeout(file.url_private, {
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 20_000,
    });
    if (res.status === 403 || res.status === 401) {
      filesReadDenied = true;
      logger.warn(
        { file: file.name, status: res.status },
        "brain-ingest slack: cannot read file content — the bot is missing the files:read scope"
      );
      return "";
    }
    if (!res.ok) return "";
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0) return "";
    const type = (file.filetype ?? "").toLowerCase();
    let text = "";
    if (type === "pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const doc = await getDocumentProxy(new Uint8Array(buf));
      const out = await extractText(doc, { mergePages: true });
      text = Array.isArray(out.text) ? out.text.join("\n") : out.text;
    } else if (type === "docx") {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: buf })).value;
    } else {
      text = buf.toString("utf8");
    }
    const cleaned = text.replace(/\r\n/g, "\n").trim();
    return cleaned.length > MAX_SLACK_FILE_CHARS
      ? `${cleaned.slice(0, MAX_SLACK_FILE_CHARS)}\n[truncated: this file is longer than the brain indexes]`
      : cleaned;
  } catch (err) {
    logger.warn({ err, file: file.name }, "brain-ingest slack: file unreadable");
    return "";
  }
}

/** Every readable upload on a message, rendered under its own heading. */
export async function messageFileText(token: string, m: SlackMessage): Promise<string> {
  const parts: string[] = [];
  for (const f of readableFiles(m)) {
    const text = await slackFileText(token, f);
    if (text) parts.push(`## File: ${f.name ?? "untitled"}\n${text}`);
  }
  return parts.join("\n\n");
}

/** Test seam: the 403 latch is process-wide, so a test must be able to clear it. */
export function resetFilesReadLatchForTest(): void {
  filesReadDenied = false;
}

export function renderMessage(
  m: SlackMessage,
  names: Map<string, string>,
  indent = false
): string | null {
  if (m.bot_id || !m.user) return null;
  if (m.subtype && NOISE_SUBTYPES.has(m.subtype)) return null;
  const text = (m.text ?? "").trim();
  /**
   * A FILE-ONLY MESSAGE IS STILL A MESSAGE.
   *
   * Dropping anything without text meant someone posting a deck with no caption
   * left no trace at all — not the file, not even the fact that they shared one.
   * Measured 2026-09-19: 36 files were shared in channels since June, and 25 of
   * them are screenshots that will never be readable. Naming them still makes
   * "who sent the refactor deck" answerable, and the name costs no extra scope:
   * `files` is already on every history message.
   */
  const shared = (m.files ?? []).map((f) => (f.name ?? "").trim()).filter(Boolean);
  if (!text && shared.length === 0) return null;

  // Rewrite <@Uxxxx> mentions inline too — a message about a person is only
  // searchable by that person's name if the name is actually in the text.
  const body = text
    .replace(/<@([A-Z0-9]+)>/g, (_, id: string) => `@${names.get(id) ?? id}`)
    // Slack escapes exactly these three in message text, so storing the raw string
    // put "&amp;" in the corpus where the author typed "&".
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  const who = names.get(m.user) ?? m.user;
  const files = shared.length ? ` [shared: ${shared.join(", ")}]` : "";
  return `${indent ? "  ↳ " : ""}${who}: ${body}${files}${reactionSuffix(m)}`;
}

/**
 * Midnight UTC on `day`, in Slack's timestamp format.
 *
 * Slack rejects a bare integer with `invalid_ts_oldest` — it wants the seconds.
 * microseconds form its own `ts` values use. Getting this wrong makes
 * `conversations.history` fail for the whole channel, which is silent apart from
 * the completeness flag.
 */
export function slackTs(day: string): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  // Never hand Slack a NaN: it answers `invalid_ts_oldest` and the caller loses the
  // whole channel with nothing but a warn to show for it.
  if (!Number.isFinite(ms)) return "";
  return `${Math.floor(ms / 1000)}.000000`;
}

/** UTC date of a Slack timestamp ("1787941701.811139"). */
export function tsDate(ts: string): string {
  return new Date(Number(ts.split(".")[0]) * 1000).toISOString().slice(0, 10);
}

/**
 * A clickable Slack link for a day's conversation.
 *
 * EVERY SLACK CITATION WAS UNCLICKABLE until this: 538 of 538 chunks carried `url: null`,
 * alone among the sources that have a URL to give. A reader could see that Slack said
 * something and had no way to go and read the thread around it.
 *
 * Slack's own permalink form, built rather than fetched: `chat.getPermalink` would be one
 * Tier-3 API call per day-chunk — 538 of them on a rebuild — for a string that is
 * entirely derivable. The ts of the day's FIRST message, so the link opens where the
 * conversation started rather than at whatever is newest in the channel now.
 *
 * Returns null rather than a guess when either piece is missing; a wrong link is worse
 * than none, because it looks like evidence.
 */
export function slackPermalink(
  workspaceUrl: string | null,
  channelId: string | undefined,
  ts: string | undefined
): string | null {
  if (!workspaceUrl || !channelId || !ts) return null;
  return `${workspaceUrl.replace(/\/+$/, "")}/archives/${channelId}/p${ts.replace(".", "")}`;
}

export function dayToRows(
  channel: string,
  day: string,
  lines: string[],
  stampedAt: string,
  threadsComplete = true,
  url: string | null = null,
  speakers: string[] = []
): BrainRow[] {
  if (lines.length === 0) return [];
  const title = `Slack #${channel} — ${day}`;
  const base: BrainRow = {
    source: SOURCE,
    source_id: `ch:${channel}:${day}`,
    title,
    url,
    body: [title, ...lines].join("\n"),
    meta: {
      kind: "slack-day",
      v: SLACK_BUILDER_VERSION,
      channel,
      day,
      messages: lines.length,
      /**
       * WHO SPOKE, which is what joins Slack to everyone else.
       *
       * Measured 2026-09-09: 0 of 538 Slack chunks carried `meta.people`, so filtering
       * by a colleague found their commits, their email and their calendar and NONE of
       * their conversation — in a company that works in chat. `speakers` is already an
       * identity field to `peopleIn`, so writing it here is enough: the shared upsert
       * path derives `meta.people` from it with no new resolution logic.
       */
      ...(speakers.length > 0 ? { speakers } : {}),
      // False when a reply fetch was rate-limited away. A past day is otherwise
      // skipped forever on later runs, so without this flag a thread lost to one
      // 429 would never come back.
      threadsComplete,
    },
    updated_at: stampedAt,
    period_end: day,
  };
  const parts = splitBody(base.body);
  return parts.map((body, i) =>
    i === 0
      ? { ...base, body }
      : {
          ...base,
          source_id: `${base.source_id}#${i + 1}`,
          title: `${title} (part ${i + 1} of ${parts.length})`,
          body,
          meta: { ...base.meta, part: i + 1, parts: parts.length },
        }
  );
}

/** source_id -> whether that day's threads were fully fetched last time. */
async function knownSlackDays(): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  for (let offset = 0; offset < 50_000; offset += 1000) {
    const res = await supabaseFetch(
      `/rest/v1/brain_chunk?select=source_id,meta&source=eq.${SOURCE}&order=source_id.asc&limit=1000&offset=${offset}`
    );
    // Fails closed on an unreadable status AND on an unreadable body. See chunkPage.
    const batch = await chunkPage<{
      source_id?: string;
      meta?: { threadsComplete?: boolean; v?: number };
    }>("slack", res);
    for (const r of batch) {
      if (!r.source_id) continue;
      const ok = r.meta?.threadsComplete !== false && r.meta?.v === SLACK_BUILDER_VERSION;
      out.set(r.source_id, ok);
    }
    if (batch.length < 1000) break;
  }
  return out;
}

export async function ingestSlack(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false
): Promise<IngestResult> {
  const token = process.env.SLACK_BRAIN_BOT_TOKEN ?? process.env.SLACK_BOT_TOKEN;
  if (!token) return { source: SOURCE, rows: 0, swept: 0, skipped: "slack-not-configured" };

  // A run that starts with no clock left must SAY so. Without this it made zero
  // history calls, wrote nothing, confirmed all 521 existing rows via touchChunks,
  // and returned {rows: 521} with no `skipped` — so the cron's "wrote 0 rows" alert
  // never fired and a frozen source looked perfectly healthy. Its two sibling
  // ingesters already had this guard.
  if (isOutOfTime()) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "slack-time-budget" };
  }

  /**
   * PRIVATE CHANNELS AND GROUP DMs, WITH A FALLBACK THAT MATTERS.
   *
   * `conversations.list` fails ENTIRELY when the app lacks a scope for any requested
   * type -- it answers `missing_scope` rather than returning what it can. So asking
   * for private channels without `groups:read`, or group DMs without `mpim:read`,
   * would have taken PUBLIC channel ingestion down with it. Widening the request
   * without this fallback turns "we also read private channels" into "we read no
   * Slack at all", which is the worse failure by far.
   *
   * Membership is still the real boundary: Slack only ever returns conversations the
   * bot has been added to, whatever the scopes say. Adding scopes grants nothing on
   * its own -- somebody has to invite the bot.
   */
  let listed = await listConversations(token, "public_channel,private_channel,mpim");
  let privateScopesMissing = false;
  if (!listed) {
    listed = await listConversations(token, "public_channel");
    privateScopesMissing = Boolean(listed);
    if (privateScopesMissing) {
      logger.warn(
        { needed: "groups:read + groups:history, mpim:read + mpim:history" },
        "brain-ingest slack: private channels and group DMs are unreadable, continuing with public channels only"
      );
    }
  }
  if (!listed) return { source: SOURCE, rows: 0, swept: 0, skipped: "slack-list-failed" };

  // Before anything is written: a channel that should never have been indexed must not
  // survive in the corpus just because the denylist arrived after it did.
  await purgeDenylistedChannels();

  // Every public channel outside the denylist is read, including ones made since the app was
  // installed: join them first. Taking the bot out of a channel is undone here on the next run;
  // the denylist is how a channel stays out.
  const unjoined = unjoinedPublicChannels(listed);
  const notJoined: string[] = [];
  for (const c of unjoined) {
    if (isOutOfTime()) break;
    if (await joinChannel(token, c.id as string)) c.is_member = true;
    else notJoined.push(`#${c.name}`);
  }
  if (unjoined.length) {
    logger.info(
      { joined: unjoined.filter((c) => c.is_member).map((c) => `#${c.name}`), notJoined },
      "brain-ingest slack: joined public channels it was not in"
    );
  }

  const channels = listed.filter(isIndexedChannel);
  // Membership is the boundary: the bot reads only channels somebody added it to,
  // and Slack enforces that regardless of scope.
  if (channels.length === 0) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "slack-no-channels-joined" };
  }

  logger.info(
    {
      conversations: channels.length,
      private: channels.filter((c) => c.is_private).length,
      groupDms: channels.filter((c) => c.is_mpim).length,
      privateScopesMissing,
    },
    "brain-ingest slack: conversations discovered"
  );


  const names = await userNames(token);
  /**
   * The workspace's own domain, read once per run rather than per link.
   *
   * Permalinks are `https://<workspace>.slack.com/archives/...`, and the domain is the
   * one part that cannot be derived from a message. Non-fatal: without it every link is
   * null, which is exactly the behaviour that existed before links did.
   */
  const auth = await slackGet(token, "auth.test", {}, isOutOfTime);
  const workspaceUrl = typeof auth?.url === "string" ? auth.url : null;
  if (!workspaceUrl) {
    logger.warn("brain-slack: could not read the workspace URL, so day links will be absent");
  }

  const known = await knownSlackDays();
  const rows: BrainRow[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  let complete = true;
  /**
   * WHY the walk did not finish, first cause winning — the shape gmail already uses.
   *
   * Four different things set `complete = false`: the clock running out, an API call
   * failing, a channel hitting the page cap, and a thread whose replies were
   * rate-limited away. Collapsing them into one word made a version-bump backfill —
   * which is expected to run out of clock for hours — indistinguishable from Slack
   * being down. Measured 2026-09-19: the v9 bump put brain-fast into `status=error`
   * on every run, which is how a real outage gets ignored.
   */
  let incomplete: string | null = null;
  const stopped = (why: string) => {
    complete = false;
    incomplete ??= why;
  };

  for (const ch of channels) {
    if (isOutOfTime()) {
      stopped("time-budget");
      break;
    }
    /**
     * Per day, a list of ENTRIES rather than a flat list of lines: each entry is a
     * top-level message plus its thread replies.
     *
     * A flat list broke ordering. `conversations.history` returns newest-first, so
     * the day is reversed at the end to read chronologically — but replies were
     * appended directly behind their parent, so that same reverse put every reply
     * BEFORE its parent and in backwards order. A thread read bottom-up, answer
     * first, which is close to unreadable and actively misleading about who replied
     * to whom. Reversing entries and flattening afterwards keeps each thread intact.
     */
    const byDay = new Map<string, Array<{ line: string | null; replies: string[] }>>();
    /** The oldest message of each day, which is where its permalink should open. */
    const firstTs = new Map<string, string>();
    /** Everyone who spoke that day, parents and thread replies alike. */
    const speakers = new Map<string, Set<string>>();
    const noteSpeaker = (day: string, userId: string | undefined) => {
      if (!userId) return;
      const set = speakers.get(day) ?? new Set<string>();
      // The display name, not the Slack id: the person registry is keyed on names and
      // addresses, and a raw `U09PLQQ8PM1` resolves to nobody.
      set.add(names.get(userId) ?? userId);
      speakers.set(day, set);
    };
    const threadGaps = new Set<string>();
    let cursor = "";

    /**
     * ONLY ASK FOR WHAT WE DO NOT ALREADY HOLD.
     *
     * This used to walk every channel's full history on every run — 15 pages of 200
     * plus a `conversations.replies` call per thread — and then discard the days it
     * already had at WRITE time. The fetching still happened, so a full pass took
     * 266 seconds against a 38-second budget: in production the nightly reached one
     * channel of nine, wrote nothing, and reported success.
     *
     * `oldest` is the start of the earliest day still needing work: today (always
     * rewritten, since it is still accruing) or any earlier day recorded incomplete.
     * A channel with nothing indexed yet is left unbounded for its first full walk.
     */
    /**
     * BASE ids only. A day too long for one chunk is stored as `…:DAY`, `…:DAY#2`,
     * `…:DAY#3`. When that day is later rewritten shorter it produces fewer parts,
     * and the extras are orphaned on an old builder version.
     *
     * Counting those orphans as "needs work" created a loop that fed itself: the
     * orphan dragged `oldest` back to February, so the channel walked its whole
     * history, ran out of clock, reported `complete: false`, which blocked the very
     * sweep that would have deleted the orphan. Every night, forever. The base
     * chunk's version is the authoritative answer for whether a day needs refetching.
     */
    const needsWork = [...known.entries()]
      .filter(([id, done]) => id.startsWith(`ch:${ch.name}:`) && !id.includes("#") && !done)
      // A long day is split into `ch:name:DAY#2`, `#3`… so the part suffix has to
      // come off — `Date.parse("2026-08-24#2T00:00:00Z")` is NaN, which Slack
      // rejects as `invalid_ts_oldest` and which silently skips the whole channel.
      .map(([id]) => (id.split(":")[2] ?? "").split("#")[0] ?? "")
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const haveAny = [...known.keys()].some((id) => id.startsWith(`ch:${ch.name}:`));
    /**
     * YESTERDAY IS NOT FINAL. The cron runs at 04:47 UTC, so it writes "today" when
     * the day is four hours old, and on the next run that day is past and is
     * skipped — every message posted after 04:47 was therefore lost permanently.
     * Re-reading the previous day as well costs one extra day of messages and
     * closes the hole regardless of what hour the cron runs at.
     */
    const from = [yesterday, ...needsWork].sort()[0] ?? yesterday;
    const oldest = haveAny ? slackTs(from) : "";

    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await slackGet(
        token,
        "conversations.history",
        {
          channel: ch.id as string,
          limit: PAGE,
          ...(oldest ? { oldest } : {}),
          ...(cursor ? { cursor } : {}),
        },
        isOutOfTime
      );
      if (!json) {
        stopped("api-refused");
        break;
      }
      const messages = (json.messages as SlackMessage[]) ?? [];
      for (const m of messages) {
        if (!m.ts) continue;
        const line = renderMessage(m, names);
        /**
         * A THREAD UNDER A BOT PARENT IS STILL A HUMAN CONVERSATION.
         *
         * This used to `continue` whenever the parent did not render — a bot post, a
         * tombstone, an empty message — which skipped the reply fetch entirely. In
         * #incoming-surveys and #bugs-issues the team frequently replies in-thread
         * to an automated post, and every one of those replies was invisible to the
         * brain. The parent is dropped as noise; its replies are not.
         */
        if (!line && !(m.reply_count ?? 0)) continue;
        const day = tsDate(m.ts);
        /**
         * The day's OLDEST message, kept by comparison rather than by arrival order.
         *
         * Today the comparison is redundant and mutation testing says so: history comes
         * back newest-first and pages backwards, so an unconditional `set` would leave
         * the same oldest ts behind. It is kept because that ordering is Slack's choice
         * and not ours — if it ever changed, or a caller added an `oldest`-first fetch,
         * every link would silently point at the end of a conversation instead of its
         * start, and nothing would fail. A string compare is correct here: Slack ts
         * values are fixed-width seconds.microseconds.
         */
        const seen = firstTs.get(day);
        if (!seen || m.ts < seen) firstTs.set(day, m.ts);
        const bucket = byDay.get(day) ?? [];
        /**
         * File CONTENT, appended to the line that shared it so the two stay together.
         * Needs `files:read`; without it `messageFileText` returns "" after one warning
         * and the name rendered by `renderMessage` is all that survives.
         */
        const fileText = await messageFileText(token, m);
        const entry = {
          line: fileText ? `${line ?? ""}\n${fileText}`.trim() : line,
          replies: [] as string[],
        };

        // Thread replies do NOT appear in channel history, and a thread is usually
        // where the actual argument happens — fetching only the parent would index
        // the question and drop the answer.
        if ((m.reply_count ?? 0) > 0) {
          // PAGINATE. A single limit=100 call with no cursor silently truncated any
          // thread past 100 replies AND still stamped the day threadsComplete, so it
          // was cached as immutable with the tail missing.
          let rCursor = "";
          for (let rp = 0; rp < MAX_REPLY_PAGES; rp++) {
            const replies: Record<string, unknown> | null = isOutOfTime()
              ? null
              : await slackGet(
                  token,
                  "conversations.replies",
                  {
                    channel: ch.id as string,
                    ts: m.ts,
                    limit: 200,
                    ...(rCursor ? { cursor: rCursor } : {}),
                  },
                  isOutOfTime
                );
            if (!replies) {
              // Record the gap against the DAY, so this day is rebuilt next run
              // rather than being cached as if the thread had no replies.
              threadGaps.add(day);
              break;
            }
            for (const r of (replies.messages as SlackMessage[]) ?? []) {
              if (r.ts === m.ts) continue;
              const rl = renderMessage(r, names, true);
              if (rl) {
                entry.replies.push(rl);
                // A thread is usually where the argument happens, so someone who only
                // ever replies would otherwise never register as having spoken.
                noteSpeaker(day, r.user);
              }
            }
            rCursor =
              ((replies.response_metadata as Record<string, string>) ?? {}).next_cursor ?? "";
            if (!rCursor) break;
            // Ran out of pages with more still to come: the day is not whole.
            if (rp === MAX_REPLY_PAGES - 1) threadGaps.add(day);
          }
        }
        // Keep the entry only if something human survived: the parent, a reply, or
        // both. A bot parent with no human replies contributes nothing.
        if (entry.line || entry.replies.length > 0) {
          // Only when something of theirs actually survived into the day: a bot parent
          // whose replies were all dropped must not credit anyone with speaking.
          if (entry.line) noteSpeaker(day, m.user);
          bucket.push(entry);
          byDay.set(day, bucket);
        }
      }
      cursor = ((json.response_metadata as Record<string, string>) ?? {}).next_cursor ?? "";
      if (!cursor) break;
      if (page === MAX_PAGES - 1) stopped("page-cap");
    }

    for (const [day, entries] of byDay) {
      // Today's chunk is always rewritten because the day is still accruing. A past
      // day is immutable ONCE FULLY FETCHED, so skip it and save the write — but a
      // day recorded with a thread gap is rebuilt until it is whole.
      if (day < yesterday && known.get(`ch:${ch.name}:${day}`) === true) continue;
      const whole = !threadGaps.has(day);
      if (!whole) stopped("thread-replies-rate-limited");
      // Reverse the top-level sequence only, then flatten each thread back in
      // order, so replies follow their parent and read oldest-first.
      const lines = [...entries]
        .reverse()
        .flatMap((e) => (e.line ? [e.line, ...e.replies] : e.replies));
      rows.push(
        ...dayToRows(
          ch.name as string,
          day,
          lines,
          stampedAt,
          whole,
          slackPermalink(workspaceUrl, ch.id as string | undefined, firstTs.get(day)),
          [...(speakers.get(day) ?? [])].sort()
        )
      );
    }
  }

  const written = await upsertChunks(rows);
  const writtenIds = new Set(rows.map((r) => r.source_id));
  // Days rewritten this run, by their base id. Any OTHER stored part of such a day
  // is an orphan from a longer previous version, and touching it would keep it
  // alive — and searchable — forever. Leaving it untouched lets the sweep take it.
  const rewrittenDays = new Set([...writtenIds].map((id) => id.split("#")[0]));

  /**
   * A stored part is an ORPHAN when its base day is on the current builder version
   * but the part itself is not: the day was rewritten shorter and this part is a
   * leftover of the longer version. Refusing to touch it lets the sweep remove it.
   *
   * Without this the orphans were immortal — they are never rewritten (their day is
   * already current) and they were touched every run, so stale text with the old
   * thread order and raw HTML entities stayed searchable indefinitely.
   */
  const isOrphanPart = (id: string): boolean => {
    const hash = id.indexOf("#");
    if (hash < 0) return false;
    return known.get(id) === false && known.get(id.slice(0, hash)) === true;
  };

  // Sweeping about once a day instead of every run: the touch it needs rewrites
  // four indexes per row, and a deleted source document can wait a day to be
  // noticed. See shouldSweep.
  const sweeping = complete && (await shouldSweep(SOURCE));
  // BEFORE the touch, not after. The touch can throw (it fails closed so a failed
  // confirm never lets the sweep delete those rows), and with the record after it,
  // a throw meant the attempt was never written -- so brain-drive retried its
  // 16,000-row touch EVERY HOUR, timing out at the same place and generating
  // exactly the disk IO this change exists to remove. Recording the attempt first
  // is what the comment on recordSweep already claimed the code did.
  if (sweeping) await recordSweep(SOURCE);
  const touched = await touchChunks(
    SOURCE,
    [...known.keys()].filter(
      (id) => !writtenIds.has(id) && !rewrittenDays.has(id.split("#")[0] ?? id) && !isOrphanPart(id)
    ),
    stampedAt,
    sweeping
  );
  // Only sweep a complete walk; a truncated one makes past days look deleted.
  const swept = sweeping
    ? await sweepStale(SOURCE, stampedAt, written + touched, {
        scopeKey: "channel",
        /**
         * Only the channels this run walked. `sweepStale` deletes everything
         * older than the run stamp, and every slack row is re-touched every
         * run, so a channel the bot is removed from goes stale and is deleted
         * whole — 9 of the 10 channels here sit under the majority guard, which
         * was the only thing standing in the way. Losing access is not the same
         * as the history being deleted; removing a channel deliberately is what
         * `purgeDenylistedChannels()` above is for.
         */
        walkedScopes: new Set(channels.map((c) => c.name).filter((n): n is string => Boolean(n))),
      })
    : 0;

  logger.info(
    { channels: channels.length, namesResolved: names.size, written, touched, complete },
    "brain-ingest slack"
  );
  if (written === 0 && touched === 0) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "slack-nothing-to-index" };
  }
  /**
   * Say so when the walk did not finish, the way notion does. `rows` is
   * `written + touched`, and touching means "this old row still exists" — so a run
   * that fetched NOTHING still reports rows in the hundreds and reads as healthy.
   * `slack-walk-incomplete` is not in the cron's DELIBERATE_SKIPS, so it alerts.
   */
  if (!complete) {
    /**
     * A clock-bound walk is a backfill in progress and must not alert; anything else
     * is a fault and must. `slack-time-budget` is in the cron's DELIBERATE_SKIPS for
     * the same reason `ga4-time-budget` already is.
     */
    const skipped =
      incomplete === "time-budget"
        ? "slack-time-budget"
        : `slack-walk-incomplete:${incomplete ?? "unknown"}`;
    return { source: SOURCE, rows: written + touched, swept, skipped };
  }
  return { source: SOURCE, rows: written + touched, swept };
}
