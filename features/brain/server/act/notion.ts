import { AsyncLocalStorage } from "node:async_hooks";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";

/**
 * Writing into Notion.
 *
 * WHY THIS IS NOT A THIN WRAPPER. This workspace holds 35 databases whose schemas have
 * nothing in common — 5 properties in one, 42 in another — and two of them are called
 * "Board" and "Board ", differing by a trailing space, both with 100+ rows in them. So a
 * tool that takes a database name and a bag of values has to read the live schema before
 * it can write anything, or it will either fail with Notion's own unhelpful errors or,
 * worse, write a valid-looking row into the wrong place with the wrong fields filled in.
 *
 * Every refusal here lists what WOULD have worked — the databases that exist, the
 * properties this one has, the values a select accepts — because the caller cannot see
 * the schema and guessing twice is worse than guessing once.
 *
 * Reversible, unlike the Slack tool: a page created here can be archived, and the tool
 * result says how.
 */

const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";

/** Notion's own limits. Exceeding either is a 400 with a message about "body.children". */
const MAX_BLOCKS_PER_REQUEST = 100;
const MAX_TEXT_PER_BLOCK = 2000;

export class NotionTargetError extends Error {}

export interface NotionProperty {
  type: string;
  options?: string[];
}
export interface NotionDatabase {
  id: string;
  title: string;
  /** Property name -> its type and, for select-like types, the values it accepts. */
  schema: Map<string, NotionProperty>;
  titleProperty: string;
}

/**
 * `token` is for a job with its own Notion connection: the KPI reports write with
 * NOTION_KPI_TOKEN, a connection the brain's crawl cannot see. Everything else uses
 * NOTION_TOKEN.
 */
function headers(token?: string): Record<string, string> {
  const t = token?.trim() || process.env.NOTION_TOKEN?.trim();
  if (!t) throw new Error("NOTION_TOKEN is unset");
  return {
    authorization: `Bearer ${t}`,
    "Notion-Version": NOTION_VERSION,
    "content-type": "application/json",
  };
}

/**
 * Notion allows an average of three requests a second and answers 429 past it, before
 * doing anything. A 409 ("Conflict occurred while saving") is a write that collided with
 * another and was rolled back: seen 2026-10-12 when parallel rows added the same new
 * select option. Both are safe to retry. A 5xx may come after the write happened, so only
 * a caller whose request is idempotent asks for those to be retried.
 */
const RATE_LIMIT_RETRIES = 4;
const SERVER_ERROR_RETRIES = 2;
/** At most this long asleep between tries of one request, so a timed job can count on it. */
const MAX_RETRY_SLEEP_MS = 30_000;

const REQUEST_TIMEOUT_MS = 15_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A timed job's deadline (epoch ms) for the Notion calls made inside `work`: a call that
 * could not end before it, its own timeout included, is refused, and so is a retry whose
 * wait would reach it. Kept per run, not in a module variable: a reused instance can serve
 * two requests at once, and one would hand its deadline to the other.
 */
const deadlines = new AsyncLocalStorage<number>();

export function withNotionDeadline<T>(deadline: number, work: () => Promise<T>): Promise<T> {
  return deadlines.run(deadline, work);
}

/** Whether `ms` more would pass the deadline of the run this call is part of, if any. */
function pastDeadline(ms: number): boolean {
  const deadline = deadlines.getStore();
  return deadline !== undefined && Date.now() + ms > deadline;
}

async function notion(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean; token?: string } = {}
): Promise<Record<string, unknown>> {
  let slept = 0;
  for (let attempt = 0; ; attempt++) {
    if (pastDeadline(REQUEST_TIMEOUT_MS)) throw new Error(`notion_out_of_time:${path}`);
    const res = await fetchWithTimeout(`${NOTION_API}${path}`, {
      method: init.method ?? "GET",
      headers: headers(init.token),
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    let json: Record<string, unknown> | null = null;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      // A gateway's HTML error page; the status still says what happened.
    }
    if (res.ok) {
      if (!json) throw new Error(`notion_unreadable_${res.status}`);
      return json;
    }
    const retry =
      res.status === 429 || res.status === 409
        ? attempt < RATE_LIMIT_RETRIES
        : init.idempotent === true && res.status >= 500 && attempt < SERVER_ERROR_RETRIES;
    const after = Number(res.headers?.get?.("retry-after"));
    const wait =
      Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : 1000 * (attempt + 1);
    if (!retry || slept + wait > MAX_RETRY_SLEEP_MS || pastDeadline(wait + REQUEST_TIMEOUT_MS)) {
      throw new Error(String(json?.message ?? `notion_${res.status}`));
    }
    slept += wait;
    await sleep(wait);
  }
}

type RawProp = { type: string } & Record<string, { options?: Array<{ name: string }> }>;

function readSchema(properties: Record<string, RawProp>): {
  schema: Map<string, NotionProperty>;
  titleProperty: string;
} {
  const schema = new Map<string, NotionProperty>();
  let titleProperty = "";
  for (const [name, raw] of Object.entries(properties)) {
    const type = raw.type;
    if (type === "title") titleProperty = name;
    const options = raw[type]?.options?.map((o) => o.name);
    schema.set(name, options ? { type, options } : { type });
  }
  return { schema, titleProperty };
}

let cache: { at: number; dbs: NotionDatabase[] } | null = null;
const TTL_MS = 5 * 60_000;

export function clearNotionCache(): void {
  cache = null;
}

async function databases(): Promise<NotionDatabase[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.dbs;
  const dbs: NotionDatabase[] = [];
  let cursor: string | undefined;
  // Paged rather than capped: a workspace that grows past one page would otherwise
  // silently lose the databases at the end of it.
  for (let page = 0; page < 10; page++) {
    const res = await notion("/search", {
      method: "POST",
      body: {
        filter: { property: "object", value: "database" },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      },
    });
    for (const d of (res.results ?? []) as Array<{
      id: string;
      title?: Array<{ plain_text: string }>;
      properties: Record<string, RawProp>;
    }>) {
      const { schema, titleProperty } = readSchema(d.properties ?? {});
      dbs.push({
        id: d.id,
        title: (d.title ?? []).map((t) => t.plain_text).join("") || "(untitled)",
        schema,
        titleProperty,
      });
    }
    if (res.has_more !== true) break;
    cursor = typeof res.next_cursor === "string" ? res.next_cursor : undefined;
  }
  cache = { at: Date.now(), dbs };
  return dbs;
}

/** Notion ids are UUIDs, with or without dashes. */
const NOTION_ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

export async function resolveDatabase(nameOrId: string): Promise<NotionDatabase> {
  const given = nameOrId.trim();
  if (!given) throw new NotionTargetError("Name the database to add to.");
  const all = await databases();

  if (NOTION_ID.test(given)) {
    const bare = given.replace(/-/g, "").toLowerCase();
    const byId = all.find((d) => d.id.replace(/-/g, "").toLowerCase() === bare);
    if (byId) return byId;
    throw new NotionTargetError(`No database with id ${given} is shared with this integration.`);
  }

  /**
   * THE STORED TITLE IS TRIMMED TOO, and that is not cosmetic.
   *
   * This workspace contains a database called "Board" and another called "Board " — with
   * a trailing space. Different strings, identical to a human. The input was already
   * trimmed and the STORED TITLE was not, so "Board" never matched "Board ": the second
   * database was unreachable by name entirely, and the ambiguity check below was dead
   * code that could not fire on any real data.
   */
  const key = given.toLowerCase();
  const matches = all.filter((d) => d.title.trim().toLowerCase() === key);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    /**
     * "Board" AND "Board " ARE BOTH LIVE — 100+ rows each, checked. So this is not a
     * tidy-up case where one is obviously the real one and the other is abandoned:
     * picking either silently puts a task where a different set of people are looking,
     * and nothing downstream would show it. The write succeeds, the row exists, and it
     * is in the wrong place.
     */
    throw new NotionTargetError(
      `More than one database is called "${given}". They differ only in punctuation or ` +
        `spacing, and both are in use — pass the id of the one you mean:\n` +
        matches.map((d) => `  ${d.id}  "${d.title}"  (${d.schema.size} properties)`).join("\n")
    );
  }
  throw new NotionTargetError(
    `No database called "${given}". These exist:\n` +
      // Quoted, so a name whose only oddity is a trailing space is visible rather than
      // looking like a duplicate line.
      all
        .map((d) => `  "${d.title}"`)
        .sort()
        .join("\n")
  );
}

/** Types Notion computes itself; writing to one is always a caller mistake. */
const READ_ONLY_TYPES = new Set([
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "formula",
  "rollup",
  "unique_id",
]);

/**
 * A plain `{name: value}` object, checked against the live schema and converted into
 * Notion's typed shape. Every rejection names the thing that would have worked.
 */
export function buildProperties(
  db: NotionDatabase,
  title: string,
  given: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (db.titleProperty) {
    out[db.titleProperty] = { title: [{ text: { content: title.slice(0, MAX_TEXT_PER_BLOCK) } }] };
  }

  for (const [name, value] of Object.entries(given)) {
    if (name === db.titleProperty) continue; // already set from `title`
    const prop = db.schema.get(name);
    if (!prop) {
      throw new NotionTargetError(
        `"${db.title}" has no property called "${name}". It has: ` +
          `${[...db.schema.keys()].join(", ")}.`
      );
    }
    if (READ_ONLY_TYPES.has(prop.type)) {
      throw new NotionTargetError(
        `"${name}" is a ${prop.type} — Notion fills it in itself and it cannot be written.`
      );
    }
    const text = String(value);

    switch (prop.type) {
      case "select":
      case "status": {
        // Notion silently accepts an unknown `select` by CREATING the option, which
        // quietly pollutes a board's vocabulary one typo at a time. `status` rejects it
        // outright. Refusing both, with the list, is the only behaviour that is right
        // for either.
        if (prop.options && !prop.options.includes(text)) {
          throw new NotionTargetError(
            `"${name}" does not accept "${text}". It accepts: ${prop.options.join(" | ")}.`
          );
        }
        out[name] = { [prop.type]: { name: text } };
        break;
      }
      case "multi_select": {
        const values = Array.isArray(value) ? value.map(String) : [text];
        const unknown = prop.options ? values.filter((v) => !prop.options!.includes(v)) : [];
        if (unknown.length > 0) {
          throw new NotionTargetError(
            `"${name}" does not accept ${unknown.map((u) => `"${u}"`).join(", ")}. ` +
              `It accepts: ${prop.options!.join(" | ")}.`
          );
        }
        out[name] = { multi_select: values.map((v) => ({ name: v })) };
        break;
      }
      case "date": {
        if (!/^\d{4}-\d{2}-\d{2}/.test(text)) {
          throw new NotionTargetError(`"${name}" is a date — write it as 2026-09-09.`);
        }
        out[name] = { date: { start: text } };
        break;
      }
      case "checkbox":
        out[name] = { checkbox: value === true || text === "true" };
        break;
      case "number": {
        const n = Number(value);
        if (!Number.isFinite(n)) {
          throw new NotionTargetError(`"${name}" is a number and "${text}" is not one.`);
        }
        out[name] = { number: n };
        break;
      }
      case "url":
      case "email":
      case "phone_number":
        out[name] = { [prop.type]: text };
        break;
      case "rich_text":
        out[name] = { rich_text: [{ text: { content: text.slice(0, MAX_TEXT_PER_BLOCK) } }] };
        break;
      default:
        // `people` and `relation` take Notion ids that a caller has no way to know, and
        // a wrong id assigns work to the wrong person. Refused rather than guessed.
        throw new NotionTargetError(
          `"${name}" is a ${prop.type}, which this tool cannot set — it needs Notion's ` +
            `internal ids. Set it in Notion.`
        );
    }
  }
  return out;
}

/**
 * Plain text to Notion blocks: blank lines separate paragraphs, long ones are split.
 *
 * Returns what was DROPPED as well as what was kept. Notion takes at most 100 blocks in
 * one create, and silently sending the first 100 would write a page that looks complete
 * and is not — the failure mode this whole server is written against.
 */
export function toBlocks(content: string): {
  blocks: Array<Record<string, unknown>>;
  dropped: number;
} {
  const all: Array<Record<string, unknown>> = [];
  for (const p of content
    .split(/\n\s*\n/)
    .map((x) => x.trim())
    .filter(Boolean)) {
    for (let i = 0; i < p.length; i += MAX_TEXT_PER_BLOCK) {
      all.push({
        object: "block",
        type: "paragraph",
        paragraph: { rich_text: [{ text: { content: p.slice(i, i + MAX_TEXT_PER_BLOCK) } }] },
      });
    }
  }
  return {
    blocks: all.slice(0, MAX_BLOCKS_PER_REQUEST),
    dropped: Math.max(0, all.length - MAX_BLOCKS_PER_REQUEST),
  };
}

export interface CreatedPage {
  id: string;
  url: string | null;
  parentLabel: string;
  /** Paragraphs Notion's 100-block-per-create limit left out. Said, never swallowed. */
  droppedBlocks: number;
}

export async function createNotionPage(input: {
  /** A database name or id, or a page id to nest under. */
  parent: string;
  title: string;
  content?: string;
  properties?: Record<string, unknown>;
  /**
   * Properties already in Notion's own shape, for code that knows the ids a caller cannot:
   * a relation to a page it just looked up. Never filled from what a person typed.
   */
  rawProperties?: Record<string, unknown>;
}): Promise<CreatedPage> {
  const given = input.parent.trim();
  const { blocks, dropped } = input.content ? toBlocks(input.content) : { blocks: [], dropped: 0 };

  // A bare id could be either a database or a page. Databases are tried first because
  // that is what "add a task to X" means, and a page id simply will not be among them.
  let db: NotionDatabase | null = null;
  try {
    db = await resolveDatabase(given);
  } catch (err) {
    if (!NOTION_ID.test(given)) throw err;
  }

  const body = db
    ? {
        parent: { database_id: db.id },
        properties: {
          ...buildProperties(db, input.title, input.properties ?? {}),
          ...input.rawProperties,
        },
        ...(blocks.length ? { children: blocks } : {}),
      }
    : {
        parent: { page_id: given },
        properties: { title: [{ text: { content: input.title.slice(0, MAX_TEXT_PER_BLOCK) } }] },
        ...(blocks.length ? { children: blocks } : {}),
      };

  if (!db && [input.properties, input.rawProperties].some((p) => p && Object.keys(p).length > 0)) {
    // A page has no properties but a title, so silently dropping them would lose the
    // status or due date the caller believed they had set.
    throw new NotionTargetError(
      `Properties only apply to a database row. "${given}" is a page, which has a title ` +
        `and nothing else — put the detail in \`content\`.`
    );
  }

  const page = await notion("/pages", { method: "POST", body });
  return {
    id: String(page.id ?? ""),
    url: typeof page.url === "string" ? page.url : null,
    parentLabel: db ? `${db.title} (database)` : "page",
    droppedBlocks: dropped,
  };
}

/**
 * Every row of one database (or those a Notion `filter` keeps), a page of 100 at a time,
 * as Notion returns them. More than `maxRows` is refused, never returned in part.
 */
export async function queryNotionDatabase(
  databaseId: string,
  opts: {
    filter?: Record<string, unknown>;
    maxRows?: number;
    token?: string;
    /** A timed caller's clock: a read it cuts short is refused, never returned in part. */
    isOutOfTime?: () => boolean;
  } = {}
): Promise<Array<{ id: string; url?: string; properties: Record<string, unknown> }>> {
  const rows: Array<{ id: string; url?: string; properties: Record<string, unknown> }> = [];
  let cursor: string | undefined;
  const pages = Math.ceil((opts.maxRows ?? 5000) / 100);
  for (let page = 0; page < pages; page++) {
    if (opts.isOutOfTime?.()) throw new Error(`notion_query_out_of_time:${databaseId}`);
    const res = await notion(`/databases/${databaseId}/query`, {
      method: "POST",
      body: {
        page_size: 100,
        ...(opts.filter ? { filter: opts.filter } : {}),
        ...(cursor ? { start_cursor: cursor } : {}),
      },
      idempotent: true,
      token: opts.token,
    });
    rows.push(...((res.results as typeof rows | undefined) ?? []));
    if (!res.has_more) return rows;
    cursor = String(res.next_cursor);
  }
  throw new Error(`notion_query_too_large:${databaseId}`);
}

/** Set properties on an existing page, in Notion's own shape. */
export async function updateNotionPage(
  pageId: string,
  properties: Record<string, unknown>,
  token?: string
): Promise<void> {
  await notion(`/pages/${pageId}`, {
    method: "PATCH",
    body: { properties },
    idempotent: true,
    token,
  });
}

/** A new row in a database, its properties in Notion's own shape. Returns its id. */
export async function createDatabaseRow(
  databaseId: string,
  properties: Record<string, unknown>,
  token?: string
): Promise<string> {
  const page = await notion("/pages", {
    method: "POST",
    body: { parent: { database_id: databaseId }, properties },
    token,
  });
  return String(page.id ?? "");
}

/** The integration's own user id: what only it created and last edited, no person touched. */
export async function notionSelfId(token?: string): Promise<string> {
  const me = await notion("/users/me", { idempotent: true, token });
  return String(me.id ?? "");
}

/** One page as Notion returns it now: its properties, who made it, who edited it last. */
export async function getNotionPage(
  pageId: string,
  token?: string
): Promise<Record<string, unknown>> {
  return notion(`/pages/${encodeURIComponent(pageId)}`, { idempotent: true, token });
}

/** Whether a page has anything in its body (a block of any kind). */
export async function notionPageHasBlocks(pageId: string, token?: string): Promise<boolean> {
  const res = await notion(`/blocks/${encodeURIComponent(pageId)}/children?page_size=1`, {
    idempotent: true,
    token,
  });
  return ((res.results as unknown[] | undefined) ?? []).length > 0;
}

/** Whether anyone has commented on a page. Throws when comments cannot be read. */
export async function notionPageHasComments(pageId: string, token?: string): Promise<boolean> {
  const res = await notion(`/comments?block_id=${encodeURIComponent(pageId)}&page_size=1`, {
    idempotent: true,
    token,
  });
  return ((res.results as unknown[] | undefined) ?? []).length > 0;
}

/** Move a page to the trash; Notion keeps it there for 30 days. */
export async function archiveNotionPage(pageId: string, token?: string): Promise<void> {
  await notion(`/pages/${pageId}`, {
    method: "PATCH",
    body: { archived: true },
    idempotent: true,
    token,
  });
}

/**
 * Upload a PNG to Notion's own storage and return the upload id to attach.
 *
 * An uploaded file rather than an external image URL: Notion caches external
 * images by URL, refuses URLs over 2,000 characters (a 62-row chart payload is
 * several times that), and an external link would make the numbers public to
 * anyone holding it. An upload nobody attaches expires on its own after an hour.
 */
export async function uploadNotionPng(
  bytes: Uint8Array,
  filename: string,
  token?: string
): Promise<string> {
  const created = await notion("/file_uploads", {
    method: "POST",
    body: { filename, content_type: "image/png" },
    token,
  });
  const id = String(created.id ?? "");
  if (!id) throw new Error("notion: file upload created without an id");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), filename);
  const { "content-type": _json, ...auth } = headers(token);
  if (pastDeadline(30_000)) throw new Error(`notion_out_of_time:/file_uploads/${id}/send`);
  const res = await fetchWithTimeout(`${NOTION_API}/file_uploads/${id}/send`, {
    method: "POST",
    headers: auth, // fetch sets the multipart boundary itself
    body: form,
    timeoutMs: 30_000,
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok || json.status !== "uploaded") {
    throw new Error(String(json.message ?? `notion upload ${res.status}`));
  }
  return id;
}

function plainCaption(block: Record<string, unknown>): string {
  const image = block.image as { caption?: Array<{ plain_text?: string }> } | undefined;
  return (image?.caption ?? []).map((t) => t.plain_text ?? "").join("");
}

/** The words of a callout, a heading or any other block that holds text. */
function plainBlockText(block: Record<string, unknown>): string {
  const own = block[String(block.type)] as
    { rich_text?: Array<{ plain_text?: string }> } | undefined;
  return (own?.rich_text ?? []).map((t) => t.plain_text ?? "").join("");
}

/** The first top-level block of a page that `isMine` recognises. */
async function findPageBlock(
  pageId: string,
  isMine: (block: Record<string, unknown>) => boolean,
  token?: string
): Promise<Record<string, unknown> | undefined> {
  let cursor: string | undefined;
  do {
    const page = await notion(
      `/blocks/${pageId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`,
      { idempotent: true, token }
    );
    const mine = ((page.results ?? []) as Array<Record<string, unknown>>).find(isMine);
    if (mine) return mine;
    cursor = page.has_more ? String(page.next_cursor) : undefined;
  } while (cursor);
  return undefined;
}

/**
 * Add blocks at the end of a page, once. A page that already has the heading (a heading_2 among the
 * blocks) is left alone: people edit what is below it, and a run cut off after Notion took the
 * blocks must not add them again. One request, so all of them land or none.
 */
export async function appendBlocksOnce(
  pageId: string,
  heading: string,
  children: readonly unknown[]
): Promise<void> {
  const there = await findPageBlock(
    pageId,
    (b) => b.type === "heading_2" && plainBlockText(b) === heading
  );
  if (!there) await notion(`/blocks/${pageId}/children`, { method: "PATCH", body: { children } });
}

/** A run of text in a callout, styled the way Notion styles it. */
export interface CalloutSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

/**
 * Put a callout on a page, REPLACING the text of the one this job put there before,
 * found by a marker in its text, so the callout stays where people placed it. Lines
 * are joined with line breaks inside the one callout. Every other block is left
 * alone. The first run appends it at the end.
 */
export async function upsertMarkedCallout(
  pageId: string,
  opts: { marker: string; lines: CalloutSpan[][]; emoji: string; token?: string }
): Promise<"updated" | "created"> {
  const richText = opts.lines.flatMap((line, i) => [
    ...(i > 0 ? [{ type: "text", text: { content: "\n" } }] : []),
    ...line.map((span) => ({
      type: "text",
      text: { content: span.text.slice(0, MAX_TEXT_PER_BLOCK) },
      annotations: { bold: span.bold === true, italic: span.italic === true },
    })),
  ]);
  if (!richText.some((t) => t.text.content.includes(opts.marker))) {
    // Without the marker tomorrow's run cannot find this callout and adds another.
    throw new Error("upsertMarkedCallout: the text must carry the marker");
  }
  const callout = { rich_text: richText, icon: { type: "emoji", emoji: opts.emoji } };
  const mine = await findPageBlock(
    pageId,
    (b) => b.type === "callout" && plainBlockText(b).includes(opts.marker),
    opts.token
  );
  if (mine) {
    await notion(`/blocks/${String(mine.id)}`, {
      method: "PATCH",
      body: { callout },
      idempotent: true,
      token: opts.token,
    });
    return "updated";
  }
  await notion(`/blocks/${pageId}/children`, {
    method: "PATCH",
    body: { children: [{ object: "block", type: "callout", callout }] },
    token: opts.token,
  });
  return "created";
}

/**
 * Put an uploaded image on a page, REPLACING the one this job put there before,
 * found by a marker in its caption. Every other block is left alone: people
 * write on these pages. The first run appends a heading and the image at the end.
 */
export async function upsertMarkedImage(
  pageId: string,
  opts: { marker: string; caption: string; heading: string; fileUploadId: string; token?: string }
): Promise<"updated" | "created"> {
  const mine = await findPageBlock(
    pageId,
    (b) => b.type === "image" && plainCaption(b).includes(opts.marker),
    opts.token
  );

  const image = {
    file_upload: { id: opts.fileUploadId },
    caption: [{ type: "text", text: { content: opts.caption } }],
  };
  if (mine) {
    // Updating refuses `type` ("body.image.type should be not present"); creating needs it.
    await notion(`/blocks/${String(mine.id)}`, {
      method: "PATCH",
      body: { image },
      idempotent: true,
      token: opts.token,
    });
    return "updated";
  }
  await notion(`/blocks/${pageId}/children`, {
    method: "PATCH",
    body: {
      children: [
        {
          object: "block",
          type: "heading_3",
          heading_3: { rich_text: [{ type: "text", text: { content: opts.heading } }] },
        },
        { object: "block", type: "image", image: { type: "file_upload", ...image } },
      ],
    },
    token: opts.token,
  });
  return "created";
}
