import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { DROPOFF_DATA_DATABASE_ID } from "@features/admin/server/dropoff-notion";
import { KPI_NUMBERS_DATABASE_ID } from "@features/admin/server/kpi-notion";
import { supabaseFetch } from "@features/admin/server/supabase";
import {
  chunkPage,
  dayOfMoment,
  momentOf,
  recordSweep,
  redactUrlSecrets,
  shouldSweep,
  sweepMissing,
  upsertChunks,
  type BrainRow,
  type IngestResult,
} from "./upsert";

/**
 * Notion into the company-brain corpus: the task board, and the written pages.
 *
 * WHY NOTION AND NOT JIRA. Decided 2026-08-28: the team runs its board in Notion,
 * so Jira was dropped rather than connected. The `👷🏻‍♂️ Board` database is the
 * direct equivalent — Status, Priority, Impact, assignee, due and completed dates
 * — and it is live: 171 tasks as of that date, oldest 2026-07-09, newest today.
 *
 * WHICH WORKSPACE. This must only ever read LoveIQ's. The Notion account first
 * connected here was `eman.cickusic@aqvc.com`, whose teamspaces were AQVC Labs,
 * Navigate Ventures and 🏛️ Asset Management — another company's finance and
 * ventures material, and no LoveIQ content at all. Indexing that would have put
 * it into a corpus the whole LoveIQ team can search. The token this ingester uses
 * must belong to the LoveIQ workspace, and `NOTION_TEAMSPACE_ID` narrows it
 * further to one teamspace.
 *
 * A CAVEAT WITH NO CODE FIX, AND A SETTLED ANSWER. Notion enforces per-page
 * permissions; the brain does not, so a page only some people can open in Notion
 * becomes readable by anyone who can ask the brain — and this workspace holds
 * "Performance management", onboarding pages and job posts naming real people.
 * Raised 2026-08-28; the answer was to index everything, as company-wide policy.
 * See "Who can see what" in CLAUDE.md. `NOTION_EXCLUDE_TITLES` therefore ships
 * empty and exists only if that policy changes.
 */

const SOURCE = "notion";
const API = "https://api.notion.com/v1";
/** Pinned. Notion breaks response shapes between versions, not within one. */
const NOTION_VERSION = "2022-06-28";
const PAGE_SIZE = 100;
const TIMEOUT_MS = 15_000;

/**
 * Of 100 results each: 5,000 pages. The ceiling stops a bad filter walking forever; the clock
 * is what stops a slow crawl. It was 25 until 24 Dec 2026, when the whole team space was shared
 * with this connection: 2,799 pages, so no crawl was complete and deleted pages stayed indexed.
 */
const MAX_PAGES = 50;

/** Blocks are fetched per page, so this bounds the request count, not the rows. */
const MAX_CONTENT_PAGES = 300;

/**
 * BUMP THIS whenever the SHAPE of a row changes — title format, which properties
 * go in the body, what lands in meta.
 *
 * Incremental ingest skips any page whose `last_edited_time` matches what is
 * already indexed, which is what keeps 1,000+ pages inside a 45-second cron. The
 * consequence is that a code change to row CONSTRUCTION is invisible to it: the
 * pages did not change, so they are touched and never rebuilt, and the old shape
 * survives forever. That is not hypothetical — v2 shipped with every database
 * title reading "Untitled database" (a database's name is a top-level `title`,
 * not a property) and those rows would never have self-corrected.
 *
 * A version stamped in meta makes a mismatch count as "changed", so shipping a
 * builder change is enough to re-write the corpus over the following nights.
 */
// v6: v1-v5 indexed only TOP-LEVEL blocks — every toggle, column, callout body,
// nested bullet and table row was dropped (~19% of the workspace text). Every
// older row must be refetched, not trusted.
export const BUILDER_VERSION = 10;

interface RichText {
  plain_text?: string;
}

interface NotionBlock {
  type?: string;
  has_children?: boolean;
  id?: string;
  [key: string]: unknown;
}

interface NotionPage {
  id?: string;
  url?: string;
  created_time?: string;
  last_edited_time?: string;
  /** Notion returns these on every page; both are user ids, not names. */
  created_by?: { id?: string };
  last_edited_by?: { id?: string };
  archived?: boolean;
  in_trash?: boolean;
  parent?: { type?: string; database_id?: string };
  properties?: Record<string, unknown>;
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Notion-Version": NOTION_VERSION,
    "Content-Type": "application/json",
  };
}

/** Join a rich_text array into plain text. */
function plain(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((r) => (typeof (r as RichText)?.plain_text === "string" ? (r as RichText).plain_text : ""))
    .join("");
}

/**
 * Read one Notion property down to a string.
 *
 * Notion returns a differently-shaped object per property type, so this is a
 * deliberate switch rather than anything clever. Anything unrecognised yields ""
 * so a new property type added in the UI cannot break an ingest.
 */
export function propertyToText(prop: unknown): string {
  if (!prop || typeof prop !== "object") return "";
  const p = prop as Record<string, unknown>;
  switch (p.type) {
    case "title":
    case "rich_text":
      return plain(p[p.type as string]);
    case "select":
      return (p.select as { name?: string } | null)?.name ?? "";
    case "multi_select":
      return Array.isArray(p.multi_select)
        ? (p.multi_select as Array<{ name?: string }>).map((o) => o.name ?? "").join(", ")
        : "";
    case "status":
      return (p.status as { name?: string } | null)?.name ?? "";
    case "people":
      return Array.isArray(p.people)
        ? (p.people as Array<{ name?: string }>)
            .map((u) => u.name ?? "")
            .filter(Boolean)
            .join(", ")
        : "";
    case "date": {
      const d = p.date as { start?: string; end?: string } | null;
      if (!d?.start) return "";
      return d.end ? `${d.start} to ${d.end}` : d.start;
    }
    case "checkbox":
      return p.checkbox ? "yes" : "no";
    case "number":
      return p.number == null ? "" : String(p.number);
    case "url":
    case "email":
    case "phone_number":
      return typeof p[p.type as string] === "string" ? String(p[p.type as string]) : "";
    case "created_time":
    case "last_edited_time":
      return typeof p[p.type as string] === "string" ? String(p[p.type as string]) : "";
    case "formula": {
      const f = p.formula as Record<string, unknown> | null;
      if (!f) return "";
      const v = f[String(f.type)];
      return v == null ? "" : String(v);
    }
    default:
      return "";
  }
}

/** The title property, whatever it happens to be called in this database. */
function titleOf(page: NotionPage): string {
  for (const value of Object.values(page.properties ?? {})) {
    const p = value as Record<string, unknown>;
    if (p?.type === "title") return plain(p.title);
  }
  return "";
}

/** Flatten a block tree to text, one line per block. */
export function blocksToText(blocks: NotionBlock[], depth = 0): string {
  if (depth > 6) return "";
  const lines: string[] = [];
  for (const b of blocks) {
    const type = typeof b.type === "string" ? b.type : "";
    const inner = b[type];
    if (inner && typeof inner === "object") {
      const text = plain((inner as Record<string, unknown>).rich_text);
      if (text.trim()) {
        // Checkboxes carry meaning a bare line would lose: an unticked to-do is
        // outstanding work, and the brain gets asked what is outstanding.
        const done = (inner as { checked?: boolean }).checked;
        const prefix = type === "to_do" ? (done ? "[x] " : "[ ] ") : "";
        lines.push(prefix + text);
      }
    }
    // A table_row carries `cells: RichText[][]`, not `rich_text`, so the generic
    // path above finds nothing and every inline table came out empty.
    if (b.type === "table_row") {
      const cells = (b.table_row as { cells?: Array<Array<{ plain_text?: string }>> })?.cells;
      if (Array.isArray(cells)) {
        const row = cells
          .map((cell) =>
            cell
              .map((t) => t.plain_text ?? "")
              .join("")
              .trim()
          )
          .filter(Boolean)
          .join(" | ");
        if (row) lines.push(row);
      }
    }
    if (Array.isArray((b as { children?: NotionBlock[] }).children)) {
      const child = blocksToText((b as { children: NotionBlock[] }).children, depth + 1);
      if (child) lines.push(child);
    }
  }
  return lines.join("\n");
}

/**
 * ONE RETRY ON A 429 OR A 5xx. On 2026-10-01 at 11:41 Notion answered a crawl request with a
 * 500 ("Cross-cell memcached access is not allowed") that nothing caught, and the whole run
 * failed for one transient answer. A 429 says how long to wait; a 5xx says nothing, so it
 * gets a short pause.
 *
 * The wait is CAPPED rather than checked against the run's clock, because the clock is
 * checked between requests, never during one: a capped wait plus one request is what the
 * cron's tail room after its budget has to absorb. Longer than the cap, the error stands.
 * ponytail: pass isOutOfTime down if a retry ever needs to wait longer than the cap.
 */
export const NOTION_RETRY_MAX_S = 5;

async function notionFetch(
  url: string,
  init: Parameters<typeof fetchWithTimeout>[1]
): Promise<Response> {
  const res = await fetchWithTimeout(url, init);
  if (res.ok || (res.status !== 429 && res.status < 500)) return res;
  const raw = res.headers?.get("retry-after")?.trim() ?? "";
  const wait = /^\d+$/.test(raw) ? Number(raw) : res.status === 429 ? 1 : 0.5;
  if (wait > NOTION_RETRY_MAX_S) return res;
  await res.body?.cancel().catch(() => undefined);
  await new Promise((r) => setTimeout(r, wait * 1000));
  return fetchWithTimeout(url, init);
}

export async function notionPost(
  token: string,
  path: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const res = await notionFetch(`${API}${path}`, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify(body),
    timeoutMs: TIMEOUT_MS,
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Notion ${path} failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

export async function notionGet(token: string, path: string): Promise<Record<string, unknown>> {
  const res = await notionFetch(`${API}${path}`, {
    headers: headers(token),
    timeoutMs: TIMEOUT_MS,
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Notion ${path} failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

/** Every block of one page, flattened. Children are followed one level. */
/**
 * Blocks nested under other blocks are a SEPARATE request in the Notion API: a
 * toggle, a column, a callout body, a nested bullet and every table row come back
 * as `has_children: true` with no children attached.
 *
 * `blocksToText` has always recursed into a `.children` array, but nothing ever
 * populated it, so all of that text was silently dropped — measured at 19.1% of the
 * workspace. The docstring claiming "children are followed one level" was false.
 *
 * `child_page` and `child_database` are deliberately NOT followed: they are indexed
 * as their own chunks, so descending into them would duplicate whole pages inside
 * their parent.
 */
const NOT_DESCENDED = new Set(["child_page", "child_database"]);
/** Top-level block pages fetched per Notion page, at 100 blocks each. */
const MAX_BLOCK_PAGES = 20;
const MAX_CHILD_DEPTH = 4;

export async function attachChildren(
  token: string,
  blocks: NotionBlock[],
  depth: number,
  budget: { left: number },
  isOutOfTime: () => boolean
): Promise<void> {
  if (depth >= MAX_CHILD_DEPTH) return;
  for (const b of blocks) {
    // The budget and the clock are both hard stops: a deeply nested page must not
    // be able to spend the whole cron run by itself.
    if (budget.left <= 0 || isOutOfTime()) return;
    if (!b.has_children || !b.id || (b.type && NOT_DESCENDED.has(b.type))) continue;

    budget.left -= 1;
    const json = await notionGet(token, `/blocks/${b.id}/children?page_size=100`);
    const kids = (json.results as NotionBlock[]) ?? [];
    if (kids.length === 0) continue;
    (b as { children?: NotionBlock[] }).children = kids;
    await attachChildren(token, kids, depth + 1, budget, isOutOfTime);
  }
}

export async function pageText(
  token: string,
  pageId: string,
  isOutOfTime: () => boolean = () => false
): Promise<string> {
  const out: NotionBlock[] = [];
  let cursor: string | undefined;
  let truncated = false;
  /**
   * 20 pages of 100 = 2,000 top-level blocks. It was 5 pages (500) with NO signal
   * when the cap was hit, so a longer page would have lost its tail in silence —
   * the same shape of bug that cost 60 pages their tails once already. The largest
   * page in the workspace today is 382 blocks, so this is headroom, and the notice
   * below is what makes the ceiling visible if it is ever reached.
   */
  for (let i = 0; i < MAX_BLOCK_PAGES; i++) {
    const qs = cursor
      ? `?start_cursor=${encodeURIComponent(cursor)}&page_size=100`
      : "?page_size=100";
    const json = await notionGet(token, `/blocks/${pageId}/children${qs}`);
    out.push(...((json.results as NotionBlock[]) ?? []));
    cursor = json.has_more ? (json.next_cursor as string) : undefined;
    if (!cursor) break;
    if (i === MAX_BLOCK_PAGES - 1) truncated = true;
  }
  await attachChildren(token, out, 0, { left: 60 }, isOutOfTime);
  const text = blocksToText(out);
  if (!truncated) return text;
  logger.warn({ pageId, blocks: out.length }, "brain-ingest notion: page exceeded the block cap");
  return `${text}\n\n[This page is longer than ${MAX_BLOCK_PAGES * 100} blocks; the rest was not indexed.]`;
}

/**
 * One row of the task board as a chunk.
 *
 * Status, priority and assignee go in the BODY, not only in meta, so "what is
 * still open about pricing" is answerable from text retrieval without a
 * structured query — the same reason the Jira ingester did it that way.
 */
export function taskToRow(
  page: NotionPage,
  stampedAt: string,
  dbTitle?: string,
  text?: string
): BrainRow | null {
  const title = titleOf(page).trim();
  if (!page.id || !title) return null;

  const props = page.properties ?? {};
  const get = (name: string) => propertyToText(props[name]).trim();

  const status = get("Status");
  const priority = get("Priority");
  const impact = get("Impact");
  const assignee = get("Assign") || get("Assignee");
  const due = get("Due Date");
  const completed = get("Date Completed");

  const header = [
    status ? `Status: ${status}` : null,
    priority ? `Priority: ${priority}` : null,
    impact ? `Impact: ${impact}` : null,
    assignee ? `Assigned to: ${assignee}` : null,
    due ? `Due: ${due}` : null,
    completed ? `Completed: ${completed}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const edited = page.last_edited_time ?? page.created_time ?? null;
  const at = momentOf(edited);

  // Every property, not just the six the board happens to use. A row in
  // "Literature" or "Competitor Tracker" carries its meaning in fields this
  // function had never heard of, and dropping them left 859 rows worth of
  // company knowledge as bare titles.
  const named = new Set([
    "Status",
    "Priority",
    "Impact",
    "Assign",
    "Assignee",
    "Due Date",
    "Date Completed",
  ]);
  const extras = Object.entries(props)
    .filter(([name]) => !named.has(name))
    .map(([name, prop]) => {
      const value = propertyToText(prop).trim();
      // Skip the title property: it is already the chunk title.
      const isTitle = (prop as { type?: string } | null)?.type === "title";
      // Notion allows a property with a BLANK name, which rendered as ": 38" in
      // the Research Papers rows — a value with nothing saying what it measures
      // is worse than no value, because a model will read it as meaningful.
      if (!value || isTitle || !name.trim()) return null;
      return `${name.trim()}: ${value}`;
    })
    .filter(Boolean)
    .join(" · ");

  const label = dbTitle?.trim() || "Board";

  /**
   * THE DATABASE NAME MOVES OUT OF THE TITLE AND INTO THE BODY. Notion is untouched --
   * this is only what we index.
   *
   * Our task board is called "Board", titles are weighted twice, and there is no board
   * of directors anywhere in the corpus -- so "what did the board say" and "when is our
   * next board meeting" were answered with "Board: Sanity check price elasticity data"
   * and "Board: Meeting summary", confidently, off our own formatting prefix. Four of
   * the thirteen worst answers measured on 2026-09-10 were this one collision.
   *
   * No title can separate the two senses of the word, so the word moves to where it is
   * weighted once instead of twice: "what is on the board" still matches through the
   * body, while a governance question no longer beats a real answer with it. The name is
   * also still in `meta.database`, so a filter on it is unaffected.
   */
  const prefix = /(^|\s)board(\s|$)/i.test(label) ? "Notion task" : label;

  /**
   * FINISHED WORK SAYS SO IN THE TITLE, not only in the body.
   *
   * The status was already in the body and a reader still concluded the work had
   * shipped: measured 2026-09-10, "who owns the report redesign and when is it due"
   * returned a card reading "Status: Done - Completed 2026-07-15" while Report 3.0 was
   * actively in flight, and "when will the report be finished" was answered by another
   * Done card. The title is what a result list shows and what a reader skims, so the one
   * word that changes the meaning of the whole card belongs in it.
   *
   * Information, not suppression: the card ranks exactly where it did, it simply cannot
   * be mistaken for live work. Only terminal states are marked -- an in-progress status
   * adds nothing a reader needs at a glance.
   */
  const DONE = /^(done|complete|completed|shipped|cancell?ed|archived|won't do|wont do)\b/i;
  const closed = status && DONE.test(status.trim()) ? ` (${status.trim()})` : "";

  /**
   * A DERIVED STATE, BECAUSE THE RAW STATUS IS A NAME PEOPLE RENAME.
   *
   * `meta.status` is whatever the Notion column says, and around 2026-09-08 the board
   * moved to per-person statuses -- `Eman - WIP`, `Mark - WIP`, `Marcus - WIP`,
   * `Sanjin - WIP`, `Fatih - WIP`. Exactly ONE card still said plain `WIP`, last edited
   * 25 June. So `meta:{status:"WIP"}` -- promised in four tool descriptions and asserted
   * by the `wip-tasks` battery probe -- matched one dead card while 21 live ones were
   * invisible, and the probe stayed GREEN on that single row. A rename silently disabled
   * a documented filter and a passing test at the same time.
   *
   * ADDED ALONGSIDE, NEVER REPLACING. Collapsing at the write path is how
   * `features/attribution/server/labels.ts` lost the difference between "control" and
   * "not recorded" -- the raw value stays exactly as Notion spells it, and this is a
   * second field derived from it. A filter on `status` still works for anyone who wants
   * the literal column.
   *
   * Terminal is tested FIRST so a future `Eman - Done` lands as done rather than being
   * caught by the person prefix, and anything unrecognised falls to `idea` rather than
   * being guessed into open work -- a backlog item wrongly called open is a false alarm
   * in every plan-health check downstream.
   *
   * MEASURED against every status in the workspace on 2026-09-12, because the regexes
   * were written from the Board alone and the workspace is much wider:
   *   done  Done, Done TBD, Published, In use
   *   open  WIP (and the five `<name> - WIP`), Active, Current, Open, Planning,
   *         To discuss, In Development, Editing, Review, On staging
   *   idea  Backlog, Idea, Not Started, Draft, Missing, Needs check, Needs updates
   *
   * `In Development` and `Editing` were caught by that sweep sitting in `idea`, which
   * was wrong. `Parttime`, `Full` and `Reference` also appear, from the Team Members
   * and Claude Artifacts databases -- those are not work states at all, and they land
   * in `idea` where they are inert. Plan health reads the Board only, so they never
   * reach it; only the search filter sees them, where a harmless bucket is fine.
   */
  const TERMINAL =
    /\b(done|complete|completed|shipped|cancell?ed|archived|published|in use|won'?t do)\b/i;
  const ACTIVE =
    /\b(wip|in progress|in development|review|on staging|editing|current|active|open|planning|to discuss|doing)\b/i;
  const state: "open" | "done" | "idea" | null = !status
    ? null
    : TERMINAL.test(status)
      ? "done"
      : ACTIVE.test(status)
        ? "open"
        : "idea";

  return {
    source: SOURCE,
    source_id: `task:${page.id}`,
    title: `${prefix}${closed}: ${title}`,
    url: page.url ?? null,
    body: [title, `On the ${label} board in Notion`, header, extras, text?.trim() || null]
      .filter(Boolean)
      .join("\n\n"),
    meta: {
      kind: "task",
      v: BUILDER_VERSION,
      database: label,
      status: status || null,
      state,
      priority: priority || null,
      impact: impact || null,
      assignee: assignee || null,
      due: due || null,
      completed: completed || null,
      created: page.created_time ?? null,
      edited,
      ...(at ? { at } : {}),
    },
    updated_at: stampedAt,
    // The date this task last MOVED, so a stale backlog item does not outrank a
    // task touched today on a scoring tie.
    period_end: dayOfMoment(at),
  };
}

/**
 * Notion's user directory, humans only, as id -> display name.
 *
 * A THIRD OF THIS WORKSPACE'S NOTION USERS ARE BOTS — several called "Notion MCP" —
 * and pages they created would otherwise be attributed to them. `peopleIn` already
 * refuses bots at the registry, but only for names it knows; an unknown bot name would
 * sail straight through as an unrecognised person and leave the page unattributed
 * either way. Filtering on Notion's own `type` is the reliable cut.
 *
 * Best-effort: a failure yields an empty map, which is exactly the behaviour that
 * existed before pages carried an author at all.
 */
export async function notionHumans(token: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    let cursor = "";
    for (let page = 0; page < 10; page++) {
      const res = await notionGet(
        token,
        `/users?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ""}`
      );
      for (const u of (res.results ?? []) as Array<{ id?: string; name?: string; type?: string }>) {
        if (u.type === "person" && u.id && u.name) out.set(u.id, u.name);
      }
      if (res.has_more !== true) break;
      cursor = typeof res.next_cursor === "string" ? res.next_cursor : "";
      if (!cursor) break;
    }
  } catch (err) {
    logger.warn({ err }, "brain-notion: could not read the user list, pages will be unattributed");
  }
  return out;
}

/** A written page as a chunk. */
/**
 * WHO WROTE IT, which Notion pages carried nowhere.
 *
 * Measured 2026-09-09: 163 of 1,446 Notion chunks were attributed — 11%. Tasks had an
 * `assignee` and pages had no identity field at all, so 1,283 chunks of the company's
 * written workspace answered "what has X written" with nothing.
 *
 * `created_by` is the author of the page, which is the useful one; `last_edited_by` is
 * frequently the integration itself or whoever fixed a typo. Only the author is written,
 * and only when it resolves to a PERSON — Notion's user list is a third of bots
 * ("Notion MCP"), and attributing a page to one makes "who writes the most" answer with
 * a robot, which is the same failure `peopleIn` already refuses at the registry.
 *
 * `author` is a scalar identity field to `peopleIn`, so the shared upsert path derives
 * `meta.people` from it with no new resolution logic.
 */
export function pageToRow(
  page: NotionPage,
  text: string,
  stampedAt: string,
  /** Notion user id -> display name, for HUMANS only. Bots are absent by construction. */
  people: Map<string, string> = new Map()
): BrainRow | null {
  const title = titleOf(page).trim();
  if (!page.id || !title) return null;
  const edited = page.last_edited_time ?? page.created_time ?? null;
  const at = momentOf(edited);
  const author = page.created_by?.id ? people.get(page.created_by.id) : undefined;

  return {
    source: SOURCE,
    source_id: `page:${page.id}`,
    title: `Notion: ${title}`,
    url: page.url ?? null,
    body: [title, text].filter(Boolean).join("\n\n"),
    meta: {
      kind: "page",
      v: BUILDER_VERSION,
      created: page.created_time ?? null,
      edited,
      ...(at ? { at } : {}),
      // Absent rather than null when unresolved, matching `peopleIn`: a null author
      // asserts "written by nobody", which of a page someone typed is never true.
      ...(author ? { author } : {}),
    },
    updated_at: stampedAt,
    period_end: dayOfMoment(at),
  };
}

/**
 * Titles always kept out, regardless of policy, because their whole content is a
 * secret rather than a document.
 *
 * `upsert.ts` refuses any chunk matching a known credential PREFIX, which covers
 * most cases automatically. It cannot catch a page whose entire body is one bare
 * opaque string — indistinguishable from a hash or an id by shape alone — which is
 * exactly what "Github token:" in this workspace contains (verified 2026-08-28:
 * one block, one 30+ character string, nothing else).
 *
 * This is not an exception to the open-access policy. That policy is about people
 * reading information; a key pasted into every LLM prompt that retrieves it is a
 * different thing.
 */
const ALWAYS_EXCLUDED = [
  "github token",
  // Job applicants (owner's decision, 2026-09-23): the Candidates database holds named
  // people's applications, six of them marked "Rejected - decline pending" — rejections
  // the candidates had not yet been told. The pipeline page names who is still waiting.
  // Excluded by row, not by skipping the database, so the database stays a walked scope
  // and the sweep removes what is already stored.
  "candidates: ",
  "notion: hiring pipeline",
];

/**
 * Databases a job writes numbers into, not pages people write. The kpi-dropoff job keeps
 * one row per week, question and segment in "Survey drop-off data", about 430 more a week;
 * the kpi-weekly job one per KPI, week and slice in "KPI weekly numbers", about 40 a week.
 * Both live on "KPI report data", which this connection is NOT given, and the jobs
 * write with their own (NOTION_KPI_TOKEN): every page this connection can see is listed on
 * each crawl, 5,000 at most, and these rows were a third of the pages on day one. This list is
 * the safety net if it is ever shared here anyway: the rows are never read, so they never
 * reach the index, and the database stays a WALKED scope with none, so anything stored
 * from it is swept. Their listing gets room of its own (see `standalonePages`) but still
 * costs a request per hundred rows on every crawl, so do not share it.
 */
const GENERATED_DATABASES = new Set(
  [DROPOFF_DATA_DATABASE_ID, KPI_NUMBERS_DATABASE_ID].map((id) =>
    id.replace(/-/g, "").toLowerCase()
  )
);

export function isGeneratedDatabase(dbId: string): boolean {
  return GENERATED_DATABASES.has(dbId.replace(/-/g, "").toLowerCase());
}

/** Titles the team has chosen to keep out, lowercased, from NOTION_EXCLUDE_TITLES. */
export function excludedTitles(): string[] {
  return [
    ...ALWAYS_EXCLUDED,
    ...(process.env.NOTION_EXCLUDE_TITLES ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  ];
}

export function isExcluded(title: string, excluded: string[]): boolean {
  const t = title.toLowerCase();
  return excluded.some((e) => t.includes(e));
}

export function isNotionConfigured(): boolean {
  return Boolean(process.env.NOTION_TOKEN);
}

export async function ingestNotion(
  stampedAt: string,
  isOutOfTime: () => boolean = () => false
): Promise<IngestResult> {
  const token = process.env.NOTION_TOKEN;
  if (!token) return { source: SOURCE, rows: 0, swept: 0, skipped: "notion-not-configured" };
  if (isOutOfTime()) return { source: SOURCE, rows: 0, swept: 0, skipped: "notion-time-budget" };

  const excluded = excludedTitles();
  const rows: BrainRow[] = [];
  let complete = true;

  const notionPeople = await notionHumans(token);

  // ---- what exists, so unchanged pages need no content fetch ---------------
  const known = await knownNotionEdits();

  // ---- every database, not one ---------------------------------------------
  //
  // This used to read a single database named by NOTION_BOARD_DATABASE_ID and
  // index everything else as a bare page — except the page loop skips anything
  // whose parent is a database, so rows of every OTHER database fell through
  // both loops and were never indexed at all. Measured 2026-08-28: 1,027 of the
  // 1,093 reachable pages are database rows across 35 databases, and 168 were
  // indexed. Literature (80), Research Papers (41+34), Competitor Tracker (28),
  // the article release plans and Beta Testers were entirely absent — and there
  // are TWO databases both called "Board", so even the board was half covered.
  //
  // The env var is gone rather than fixed: a config value that silently decides
  // which 15% of the workspace is visible is the wrong shape. If a database is
  // shared with the integration, it is in.
  const dbResult = await allDatabases(token, isOutOfTime);
  const databases = dbResult.items;
  let crawlTruncated = !dbResult.complete;
  const candidates: Array<{ raw: NotionPage; dbTitle: string | null }> = [];

  for (const [dbId, dbTitle] of databases) {
    if (isOutOfTime()) {
      crawlTruncated = true;
      break;
    }
    if (isGeneratedDatabase(dbId)) continue;
    const rowResult = await databaseRows(token, dbId, isOutOfTime);
    if (!rowResult.complete) crawlTruncated = true;
    for (const raw of rowResult.items) candidates.push({ raw, dbTitle });
  }

  // ---- standalone pages (not rows of any database) --------------------------
  const pageResult = await standalonePages(token, isOutOfTime);
  if (!pageResult.complete) crawlTruncated = true;
  /**
   * Said on every run that lists them, in `cron_run` and in any alert: the rows cost time
   * on each crawl and will outgrow even the extra room. The fix is in Notion, not here.
   */
  const kpiRowsVisible =
    pageResult.generatedRows > 0
      ? ` kpiRowsVisible=${pageResult.generatedRows} (this connection can see the KPI ` +
        `tables' rows: move "KPI report data" out from under any page shared with it)`
      : "";
  for (const raw of pageResult.items) candidates.push({ raw, dbTitle: null });

  // ---- classify first, then do the cheap work before the expensive work ----
  //
  // MEASURED: a page's content costs ~1.9s (block children are paginated and
  // nested, and Notion rate-limits to ~3 req/s), so 45 seconds buys about 24
  // pages. A run that simply walked the list in order spent its whole budget on
  // the first 30 pages, touched NOTHING, and therefore could not sweep — and
  // after a BUILDER_VERSION bump, when every page needs rebuilding, convergence
  // would have taken ~36 nights with no sweep in between.
  //
  // So: touch everything that does not need re-reading, then spend what is left
  // of the clock on the pages that do, and touch whatever the clock did not
  // reach. Every page ends up either rewritten or confirmed, which is what lets
  // the sweep run safely on every run instead of only on a complete one.
  const toFetch: Array<{ raw: NotionPage; dbTitle: string | null; sourceId: string }> = [];
  const touch: string[] = [];

  for (const { raw, dbTitle } of candidates) {
    const title = titleOf(raw).trim();
    if (!raw.id || !title) continue;
    const scopedTitle = dbTitle ? `${dbTitle}: ${title}` : `Notion: ${title}`;
    if (isExcluded(scopedTitle, excluded)) continue;

    const sourceId = `${dbTitle ? "task" : "page"}:${raw.id}`;
    const edited = raw.last_edited_time ?? raw.created_time ?? null;
    const seen = known.get(sourceId);

    // Unchanged AND built by the current version: keep it alive for the cost of
    // one PATCH per 100 rows. Compared on the FULL timestamp, not the date, so a
    // page edited twice in one day is still re-read the second time.
    if (edited && seen && seen.edited === edited && seen.v === BUILDER_VERSION) {
      // Also confirm any continuation parts. They share the page's edit state, so
      // if the base is unchanged they are too — but they have their own ids, and
      // touching only the base would leave the sweep to delete every "part 2".
      touch.push(sourceId, ...partIdsOf(known, sourceId));
    } else {
      toFetch.push({ raw, dbTitle, sourceId });
    }
  }

  /**
   * NEVER-INDEXED PAGES TAKE EVERY OTHER SLOT. A page shared with the integration late
   * (the 📊 KPI database, 61 rows, connected on 2026-10-11) is exactly what someone is
   * waiting to ask about, and it used to queue behind every edited page and every
   * builder-version rebuild in database-listing order. Alternating rather than first, so
   * a large newly shared teamspace cannot hold every edit to an indexed page back for a
   * day either. Listing order is kept within each half.
   */
  const unseen = toFetch.filter((i) => !known.has(i.sourceId));
  const seenBefore = toFetch.filter((i) => known.has(i.sourceId));
  toFetch.length = 0;
  while (unseen.length || seenBefore.length) {
    const a = unseen.shift();
    const b = seenBefore.shift();
    if (a) toFetch.push(a);
    if (b) toFetch.push(b);
  }

  // ---- fetch what the clock allows -----------------------------------------
  //
  // ponytail: the crawl above costs ~20s of the run because it queries all 35
  // databases every night to learn which pages exist. A cheaper design is
  // available and deliberately not taken yet: `/search` sorted by
  // last_edited_time descending, paginated only until it passes the oldest edit
  // already indexed, gives the CHANGED set in 2-3 requests, and everything else
  // can be confirmed from `known` without being crawled at all. It is not free —
  // a page deleted in Notion would then never be noticed, so the full crawl has
  // to stay as the backfill path. Worth doing if the nightly run starts running
  // out of budget before it fetches anything.
  let fetched = 0;
  for (const item of toFetch) {
    if (isOutOfTime() || fetched >= MAX_CONTENT_PAGES) {
      // Not an error, and not a loss: the rest are CONFIRMED below rather than
      // abandoned, so they keep their existing (older) content until a later run
      // reaches them. Stale content beats deleted content.
      complete = false;
      break;
    }

    let text = "";
    fetched += 1;
    try {
      text = await pageText(token, item.raw.id as string, isOutOfTime);
    } catch (err) {
      logger.warn({ err, page: item.raw.id }, "brain-ingest notion: page content unreadable");
      complete = false;
      // NOT written with an empty body. That row would carry the page's current edit
      // time and builder version, so every later run would read it as unchanged and
      // never fetch the text again: a transient Notion error erased the content until
      // somebody edited the page. Unwritten, it is deferred below like any page the
      // clock did not reach, keeps its stored copy, and is retried next run.
      continue;
    }

    const row = item.dbTitle
      ? taskToRow(item.raw, stampedAt, item.dbTitle, text)
      : pageToRow(item.raw, text, stampedAt, notionPeople);
    if (!row) continue;

    // Split rather than let the write path slice the tail off. Part 1 keeps the
    // base source_id so existing rows update in place instead of orphaning.
    const parts = splitBody(row.body);
    parts.forEach((body, i) => {
      rows.push(
        i === 0
          ? { ...row, body }
          : {
              ...row,
              source_id: `${row.source_id}#${i + 1}`,
              title: `${row.title} (part ${i + 1} of ${parts.length})`,
              body,
              meta: { ...row.meta, part: i + 1, parts: parts.length },
            }
      );
    });
  }

  // Anything the clock did not reach is confirmed, not abandoned.
  const written = await upsertChunks(rows);
  const writtenIds = new Set(rows.map((r) => r.source_id));
  const deferred = toFetch
    .flatMap((i) => [i.sourceId, ...partIdsOf(known, i.sourceId)])
    .filter((id) => !writtenIds.has(id));
  const crawlComplete = databases.size > 0 && !crawlTruncated;
  // Sweeping about once a day instead of every run: the touch it needs rewrites
  // four indexes per row, and a deleted source document can wait a day to be
  // noticed. See shouldSweep.
  /**
   * NO TOUCH, same as drive and gmail. Notion is 1,405 rows -- 14 confirm requests --
   * and brain-notion was already using 80% of its 60s budget (48.6s of 60s) while
   * doing it. Drive and gmail failed on exactly this at 16 and 9 thousand rows; notion
   * is the same shape, just not over the line yet.
   *
   * The list is unchanged: everything crawled and unchanged, plus everything the clock
   * did not reach, which is confirmed rather than abandoned.
   */
  const confirmed = [...touch, ...deferred];
  const touched = confirmed.length;

  const sweeping = crawlComplete && (await shouldSweep(SOURCE));
  // Recorded BEFORE the sweep: a throw after the record defers 20 hours, a throw
  // before it retried hourly forever.
  if (sweeping) await recordSweep(SOURCE);

  // The sweep is safe whenever every page was either rewritten or confirmed —
  // which is now true even for a run cut short, so stale rows are never deleted
  // just because the clock ran out. It still refuses if the crawl itself was
  // incomplete, because then pages may be missing from `candidates` entirely.
  const swept = sweeping
    ? await sweepMissing(SOURCE, new Set([...writtenIds, ...confirmed]), {
        scopeKey: "database",
        /**
         * Only the databases this run actually crawled. Unshare a database from
         * the integration and its pages stop being listed, which is lost access
         * rather than deleted pages — without this they are swept whole, and 30
         * of the 33 databases here sit under the vanishing-scope heuristic's 5%
         * floor, so nothing else would catch it.
         *
         * `label` falls back to "Board" for a standalone page, and "Board" is a
         * real database title, so those stay sweepable as long as it is crawled.
         */
        walkedScopes: new Set(
          [...databases.values()].map((t) => t?.trim() || "Board").filter(Boolean)
        ),
      })
    : 0;

  logger.info(
    {
      databases: databases.size,
      candidates: candidates.length,
      toFetch: toFetch.length,
      written,
      touched,
      fetched,
      deferred: deferred.length,
      crawlComplete,
      complete,
    },
    "brain-ingest notion"
  );

  if (written === 0 && touched === 0) {
    return { source: SOURCE, rows: 0, swept: 0, skipped: "notion-time-budget" };
  }
  /**
   * A PARTIAL CRAWL MUST NOT LOOK HEALTHY. `complete` was computed and logged and
   * then dropped from the result, while the cron alerts only on `skipped` or
   * `rows === 0` — so a source that reached 10% of the workspace every night read
   * as fine forever. `notion-crawl-incomplete` is deliberately NOT in the cron's
   * DELIBERATE_SKIPS, so it alerts by default.
   */
  /**
   * Alert only on a genuinely INCOMPLETE CRAWL, i.e. the walk of databases and
   * pages was truncated so we do not even know what exists. That is the case the
   * audit found reporting SUCCESS forever.
   *
   * `complete === false` is a different and benign thing: the run hit its time
   * budget and deferred pages to the next pass. That is the designed behaviour of
   * a paginated crawl on a clock, it self-heals, and treating it as a fault made
   * the rebuild script stop after one pass with 1,004 pages still queued.
   */
  // Only when there is something to say: an unchanged `detail` keeps `ingestNote`'s line.
  const detail = kpiRowsVisible
    ? `rows=${written + touched} swept=${swept}` +
      (crawlComplete ? "" : " skipped=notion-crawl-incomplete") +
      kpiRowsVisible
    : undefined;
  if (!crawlComplete) {
    return {
      source: SOURCE,
      rows: written + touched,
      swept,
      skipped: "notion-crawl-incomplete",
      ...(detail ? { detail } : {}),
    };
  }
  return { source: SOURCE, rows: written + touched, swept, ...(detail ? { detail } : {}) };
}

/**
 * The shared write path caps a body at 2,400 characters and slices the excess
 * away silently. Every other source chunks BEFORE it gets there — the repo
 * ingester splits markdown at heading and paragraph boundaries, so its longest
 * chunk lands at 2,392 — but Notion pages went in whole, and 60 of 1,062 arrived
 * at exactly 2,400 with their tails gone and nothing recording the loss.
 *
 * So split here instead, preferring a paragraph break, then a line break, then a
 * hard cut — the hard cut being the case that fires on a wide table where neither
 * break exists inside the limit. Same shape as `hardSplit` in
 * scripts/brain-ingest-repo.mjs.
 *
 * The ceiling itself stays: it is there so no single row can dominate a prompt.
 * The bug was losing content to it, not having it.
 */
/** The most text one chunk may hold. Must stay >= the embedding window, or the tail
 *  of every long chunk becomes invisible to semantic search — see EMBED_CHARS. */
export const BODY_LIMIT = 2400;
const MIN_SPLIT = 600;

/** Continuation ids already indexed for a page, e.g. `page:abc#2`, `#3`. */
function partIdsOf(known: Map<string, { edited: string; v: number }>, baseId: string): string[] {
  const prefix = `${baseId}#`;
  return [...known.keys()].filter((id) => id.startsWith(prefix));
}

/** `limit` below BODY_LIMIT leaves room for a header a caller adds to every part. */
export function splitBody(text: string, limit = BODY_LIMIT): string[] {
  const out: string[] = [];
  // Before the cut: a secret split over two parts is a secret neither part shows.
  let rest = redactUrlSecrets(text);
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = window.lastIndexOf("\n\n");
    if (cut < MIN_SPLIT) cut = window.lastIndexOf("\n");
    if (cut < MIN_SPLIT) cut = limit;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/** Every database shared with the integration, id → title. */
async function allDatabases(
  token: string,
  isOutOfTime: () => boolean
): Promise<{ items: Map<string, string>; complete: boolean }> {
  const out = new Map<string, string>();
  let complete = true;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (isOutOfTime()) {
      complete = false;
      break;
    }
    const json = await notionPost(token, "/search", {
      filter: { property: "object", value: "database" },
      page_size: PAGE_SIZE,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    for (const raw of (json.results as NotionPage[]) ?? []) {
      if (raw.archived || raw.in_trash || !raw.id) continue;
      // A DATABASE's name is a top-level `title` array; only a PAGE keeps its
      // title inside `properties`. Running titleOf() here returned "" for every
      // database, which titled all 1,027 rows "Untitled database: …".
      const own = Array.isArray((raw as { title?: RichText[] }).title)
        ? (raw as { title?: RichText[] }).title!.map((t) => t.plain_text ?? "").join("")
        : "";
      out.set(raw.id, own.trim() || titleOf(raw).trim() || "Untitled database");
    }
    cursor = json.has_more ? (json.next_cursor as string) : undefined;
    if (!cursor) break;
    if (page === MAX_PAGES - 1) complete = false;
  }
  return { items: out, complete };
}

/** Every live row of one database. */
async function databaseRows(
  token: string,
  dbId: string,
  isOutOfTime: () => boolean
): Promise<{ items: NotionPage[]; complete: boolean }> {
  const out: NotionPage[] = [];
  let complete = true;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (isOutOfTime()) {
      complete = false;
      break;
    }
    let json;
    try {
      json = await notionPost(token, `/databases/${dbId}/query`, {
        page_size: PAGE_SIZE,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
    } catch (err) {
      // One database the integration cannot query must not lose the other 34 —
      // but it DOES mean the crawl is incomplete, so the sweep must not run: its
      // rows would look absent and be deleted.
      logger.warn({ err, dbId }, "brain-ingest notion: database unreadable");
      return { items: out, complete: false };
    }
    for (const raw of (json.results as NotionPage[]) ?? []) {
      if (raw.archived || raw.in_trash) continue;
      out.push(raw);
    }
    cursor = json.has_more ? (json.next_cursor as string) : undefined;
    if (!cursor) break;
    if (page === MAX_PAGES - 1) complete = false;
  }
  return { items: out, complete };
}

/** Pages that are not rows of a database. Rows are covered by databaseRows(),
 *  and indexing them here too would put the same page in twice under two ids. */
async function standalonePages(
  token: string,
  isOutOfTime: () => boolean
): Promise<{ items: NotionPage[]; complete: boolean; generatedRows: number }> {
  const out: NotionPage[] = [];
  let complete = true;
  let cursor: string | undefined;
  /**
   * THE CAP IS FOR PAGES PEOPLE WRITE. Search lists every page this connection can see,
   * database rows included, newest edit first, before a row can be told from a page. Rows
   * of a job's table (`isGeneratedDatabase`) are rewritten daily, so they head the list
   * and took the cap (then 2,500) from 13 Oct 2026: "KPI report data" had been moved under a page this
   * connection sees, 1,542 of 2,981 listed pages were the KPI tables' rows, every crawl
   * was partial and the sweep stopped. Each hundred such rows, or part of a hundred, buys one more request,
   * up to twice the cap, and the count is reported so the move can be undone.
   */
  let generatedRows = 0;
  // Rounded UP, so the job's rows never take a slot from the 5,000: 150 of them buy two
  // requests, not one, or 50 pages people write would fall off the end.
  const limit = () => MAX_PAGES + Math.min(2 * MAX_PAGES, Math.ceil(generatedRows / PAGE_SIZE));
  for (let page = 0; ; page++) {
    if (isOutOfTime()) {
      complete = false;
      break;
    }
    const json = await notionPost(token, "/search", {
      filter: { property: "object", value: "page" },
      sort: { direction: "descending", timestamp: "last_edited_time" },
      page_size: PAGE_SIZE,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    for (const raw of (json.results as NotionPage[]) ?? []) {
      if (raw.archived || raw.in_trash) continue;
      if (raw.parent?.type === "database_id") {
        if (isGeneratedDatabase(raw.parent.database_id ?? "")) generatedRows += 1;
        continue;
      }
      out.push(raw);
    }
    cursor = json.has_more ? (json.next_cursor as string) : undefined;
    if (!cursor) break;
    // Out of requests before out of pages.
    if (page + 1 >= limit()) {
      complete = false;
      break;
    }
  }
  return { items: out, complete, generatedRows };
}

/**
 * source_id → the `last_edited_time` already indexed for it.
 *
 * Paginated explicitly: PostgREST caps a response at 1,000 rows by default, and
 * this table now holds more Notion rows than that, so a single unpaginated read
 * would silently report the oldest 1,000 as the whole corpus and re-download
 * every page past the cap on every run.
 */
async function knownNotionEdits(): Promise<Map<string, { edited: string; v: number }>> {
  const out = new Map<string, { edited: string; v: number }>();
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const res = await supabaseFetch(
      `/rest/v1/brain_chunk?select=source_id,meta&source=eq.${SOURCE}&order=source_id.asc&limit=1000&offset=${offset}`
    );
    // Fails closed on an unreadable status AND on an unreadable body. See chunkPage.
    const batch = await chunkPage<{
      source_id?: string;
      meta?: { edited?: unknown; v?: unknown } | null;
    }>("notion", res);
    for (const row of batch) {
      const edited = row.meta?.edited;
      // A row with no version predates the stamp, so it reads as v0 and gets
      // rebuilt — which is the correct treatment for the rows already written
      // with the wrong database title.
      const v = typeof row.meta?.v === "number" ? row.meta.v : 0;
      if (row.source_id && typeof edited === "string") out.set(row.source_id, { edited, v });
    }
    if (batch.length < 1000) break;
  }
  return out;
}

/** Teamspace narrowing is advisory only — Notion's search API has no teamspace
 *  filter, so the real boundary is which pages the integration is shared with.
 *  Exported so the cron can log what it believes the scope to be. */
export function notionScope(): string {
  const ts = process.env.NOTION_TEAMSPACE_ID;
  return ts ? `teamspace ${ts}` : "every page shared with the integration";
}
