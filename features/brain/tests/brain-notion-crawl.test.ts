import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

/** Every Supabase call the ingester makes, so a test can assert on the writes. */
const dbCalls: Array<{ path: string; method: string; body: string }> = [];
let existingChunks: Array<{ source_id: string; meta: { edited: string; v?: number } }> = [];

vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    dbCalls.push({ path, method, body: String(init?.body ?? "") });

    // A source with no sweep-state row has never swept, so it is due. Answered
    // here rather than stubbing shouldSweep, to keep the real gate under test.
    // sweepMissing's paged id listing. `select=source_id&` (with the ampersand)
    // distinguishes it from knownNotionEdits' `select=source_id,meta`.
    if (method === "GET" && /select=source_id&/.test(path)) {
      const off = Number(/offset=(\d+)/.exec(path)?.[1] ?? 0);
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () =>
          off === 0 ? existingChunks.map((e) => ({ source_id: e.source_id })) : [],
      };
    }
    if (method === "DELETE") {
      const n = (path.match(/%22/g)?.length ?? 0) / 2;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => Array.from({ length: n }, () => ({})),
      };
    }
    if (path.includes("brain_sweep_state")) {
      return { ok: true, status: 200, headers: new Headers(), json: async () => [] };
    }
    // knownNotionEdits()
    if (method === "GET" && path.includes("select=source_id,meta")) {
      const offset = Number(/offset=(\d+)/.exec(path)?.[1] ?? 0);
      return new Response(JSON.stringify(offset === 0 ? existingChunks : []), { status: 200 });
    }
    // touchChunks()
    if (method === "PATCH") {
      const n = (path.match(/%22/g)?.length ?? 0) / 2; // quoted ids
      return new Response("", { status: 200, headers: { "content-range": `*/${n}` } });
    }
    // countChunks() inside sweepStale, then the DELETE
    if (method === "GET") {
      return new Response("[]", { status: 200, headers: { "content-range": "0-0/0" } });
    }
    return new Response("", { status: 201 });
  }),
}));

/** Notion HTTP, driven per endpoint. */
const notionCalls: string[] = [];
/** What Notion answers for a page's content. Anything but 200 makes pageText throw. */
let blocksStatus = 200;
/** Answers the DATABASE search gives first, one per call, before it answers normally. */
let databaseSearchAnswers: Array<() => Response> = [];
/** When set, answers the PAGE search, page by page, from the cursor it is given. */
let pageSearch: ((cursor: string | undefined) => Response) | null = null;
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: vi.fn(async (url: string, init?: RequestInit) => {
    notionCalls.push(url);
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      filter?: { value?: string };
      start_cursor?: string;
    };
    if (pageSearch && url.endsWith("/search") && body.filter?.value === "page") {
      return pageSearch(body.start_cursor);
    }
    if (url.endsWith("/search") && body.filter?.value === "database") {
      const next = databaseSearchAnswers.shift();
      if (next) return next();
    }

    if (url.endsWith("/search") && body.filter?.value === "database") {
      return json({
        results: [
          { id: "db-board", object: "database", title: [{ plain_text: "Board" }] },
          { id: "db-lit", object: "database", title: [{ plain_text: "Literature" }] },
        ],
      });
    }
    if (url.endsWith("/search") && body.filter?.value === "page") {
      return json({ results: [PAGE_STANDALONE] });
    }
    if (url.includes("/databases/db-board/query")) return json({ results: [ROW_BOARD] });
    if (url.includes("/databases/db-lit/query")) return json({ results: [ROW_LIT] });
    if (url.includes("/blocks/")) {
      if (blocksStatus !== 200) return new Response("boom", { status: blocksStatus });
      return json({
        results: [
          { type: "paragraph", paragraph: { rich_text: [{ plain_text: "page body text" }] } },
        ],
      });
    }
    return json({ results: [] });
  }),
}));

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const ROW_BOARD = {
  id: "row-board-1",
  url: "https://notion.so/row-board-1",
  last_edited_time: "2026-08-28T09:00:00.000Z",
  parent: { type: "database_id", database_id: "db-board" },
  properties: {
    Name: { type: "title", title: [{ plain_text: "Ship the paywall" }] },
    Status: { type: "select", select: { name: "WIP" } },
  },
};

const ROW_LIT = {
  id: "row-lit-1",
  url: "https://notion.so/row-lit-1",
  last_edited_time: "2026-08-20T09:00:00.000Z",
  parent: { type: "database_id", database_id: "db-lit" },
  properties: {
    Name: { type: "title", title: [{ plain_text: "Attachment theory review" }] },
    Authors: { type: "rich_text", rich_text: [{ plain_text: "Bowlby" }] },
    Year: { type: "number", number: 1969 },
  },
};

const PAGE_STANDALONE = {
  id: "page-1",
  url: "https://notion.so/page-1",
  last_edited_time: "2026-08-27T09:00:00.000Z",
  parent: { type: "workspace" },
  properties: { title: { type: "title", title: [{ plain_text: "Positioning" }] } },
};

import { DROPOFF_DATA_DATABASE_ID } from "@features/admin/server/dropoff-notion";
import {
  NOTION_RETRY_MAX_S,
  ingestNotion,
  isGeneratedDatabase,
  taskToRow,
} from "@features/brain/server/ingest/notion";

const STAMP = "2026-08-28T12:00:00.000Z";

/** Read from a real built row, so bumping BUILDER_VERSION cannot quietly turn the
 *  "unchanged" tests into tests of a stale version. */
const CURRENT_V = (taskToRow(ROW_LIT, STAMP, "Literature", "")!.meta as { v: number }).v;

function written(): Array<{ source_id: string; title: string; body: string }> {
  return dbCalls
    .filter(
      (c) => c.method === "POST" && c.path.includes("brain_chunk") && c.path.includes("on_conflict")
    )
    .flatMap(
      (c) => JSON.parse(c.body) as Array<{ source_id: string; title: string; body: string }>
    );
}

describe("ingestNotion crawls every database", () => {
  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    existingChunks = [];
    process.env.NOTION_TOKEN = "ntn_test";
    delete process.env.NOTION_EXCLUDE_TITLES;
  });

  it("indexes a row from a NON-board database, which the old single-database version dropped", async () => {
    // The regression: NOTION_BOARD_DATABASE_ID named one database, and the page
    // loop skipped anything whose parent was a database — so rows of every other
    // database fell through both loops. Measured: 859 of 1,027 rows invisible.
    await ingestNotion(STAMP);
    const ids = written().map((r) => r.source_id);
    expect(ids).toContain("task:row-lit-1");
    expect(ids).toContain("task:row-board-1");
    expect(ids).toContain("page:page-1");
  });

  it("carries properties the board never had, so a Literature row is more than a title", async () => {
    await ingestNotion(STAMP);
    const lit = written().find((r) => r.source_id === "task:row-lit-1");
    expect(lit?.body).toContain("Authors: Bowlby");
    expect(lit?.body).toContain("Year: 1969");
    // and the page's own block content, not only its properties
    expect(lit?.body).toContain("page body text");
  });

  it("drops a property whose NAME is blank, which Notion allows", async () => {
    // Rendered as ": 38" in the real Research Papers rows. A number with nothing
    // saying what it measures reads as meaningful to a model, so it is worse
    // than omitting it.
    const row = taskToRow(
      { ...ROW_LIT, properties: { ...ROW_LIT.properties, "  ": { type: "number", number: 38 } } },
      STAMP,
      "Literature",
      ""
    );
    expect(row?.body).not.toContain(": 38");
    expect(row?.body).toContain("Year: 1969");
  });

  it("names the database in the title, so a citation says where it came from", async () => {
    await ingestNotion(STAMP);
    expect(written().find((r) => r.source_id === "task:row-lit-1")?.title).toBe(
      "Literature: Attachment theory review"
    );
  });

  it("does not need NOTION_BOARD_DATABASE_ID at all", async () => {
    delete process.env.NOTION_BOARD_DATABASE_ID;
    const res = await ingestNotion(STAMP);
    expect(res.rows).toBeGreaterThan(0);
  });
});

describe("incremental: unchanged pages are touched, not re-downloaded", () => {
  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    process.env.NOTION_TOKEN = "ntn_test";
  });

  it("skips the content fetch when last_edited_time is unchanged", async () => {
    // 1,070 pages x one content request is minutes of HTTP; the cron has 45s.
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z", v: CURRENT_V } },
    ];
    await ingestNotion(STAMP);

    expect(notionCalls.filter((u) => u.includes("/blocks/row-lit-1"))).toHaveLength(0);
    // It used to assert the row was CONFIRMED by PATCHing `updated_at`. Notion sweeps
    // by id set now, so assert the thing that mattered: the unchanged row survives.
    const deleted = dbCalls
      .filter((c) => c.method === "DELETE")
      .flatMap((c) =>
        (decodeURIComponent(c.path).match(/"([^"]+)"/g) ?? []).map((q) => q.slice(1, -1))
      );
    expect(deleted).not.toContain("task:row-lit-1");
  });

  it("re-downloads when the page was edited again, even on the same day", async () => {
    // Compared on the full timestamp, not the date — a page edited twice in one
    // day must not be frozen at the morning's version.
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T08:00:00.000Z" } },
    ];
    await ingestNotion(STAMP);
    expect(notionCalls.filter((u) => u.includes("/blocks/row-lit-1")).length).toBeGreaterThan(0);
  });

  it("rebuilds a row whose BUILDER version is stale, even though the page never changed", async () => {
    // Without this, any change to how a row is built never reaches rows already
    // in the corpus: the page did not change, so it is touched and the old shape
    // survives forever. v2 shipped every database title as "Untitled database".
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z", v: 1 } as never },
    ];
    await ingestNotion(STAMP);
    expect(notionCalls.filter((u) => u.includes("/blocks/row-lit-1")).length).toBeGreaterThan(0);
    expect(written().map((r) => r.source_id)).toContain("task:row-lit-1");
  });

  /**
   * A PAGE WHOSE CONTENT COULD NOT BE READ IS NOT WRITTEN.
   *
   * It used to be written with an empty body, and that row carried the page's current
   * edit time and builder version, so every later run read it as unchanged and never
   * fetched the text again: one transient Notion error erased the page's content from
   * the brain until somebody edited the page.
   */
  it("does not overwrite a page with an empty body when its content fetch fails", async () => {
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z", v: 1 } as never },
    ];
    blocksStatus = 500;
    try {
      await ingestNotion(STAMP);
    } finally {
      blocksStatus = 200;
    }
    expect(notionCalls.filter((u) => u.includes("/blocks/row-lit-1")).length).toBeGreaterThan(0);
    expect(written().map((r) => r.source_id)).not.toContain("task:row-lit-1");
    const deletedIds = dbCalls
      .filter((c) => c.method === "DELETE")
      .flatMap((c) => decodeURIComponent(c.path).match(/"([^"]+)"/g) ?? [])
      .map((q) => q.slice(1, -1));
    expect(deletedIds).not.toContain("task:row-lit-1");
  });

  it("treats a row with no version as stale, so pre-versioning rows self-correct", async () => {
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z" } },
    ];
    await ingestNotion(STAMP);
    expect(notionCalls.filter((u) => u.includes("/blocks/row-lit-1")).length).toBeGreaterThan(0);
  });

  it("counts touched rows toward the sweep, so a mostly-unchanged run is not treated as empty", async () => {
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z", v: CURRENT_V } },
      { source_id: "task:row-board-1", meta: { edited: "2026-08-28T09:00:00.000Z", v: CURRENT_V } },
      { source_id: "page:page-1", meta: { edited: "2026-08-27T09:00:00.000Z", v: CURRENT_V } },
    ];
    const res = await ingestNotion(STAMP);
    // Nothing rewritten, three confirmed — must not report zero rows, or the
    // sweep refuses and the ops alert fires on a perfectly healthy run.
    expect(res.rows).toBe(3);
  });
});

describe("a run cut short must confirm what it could not refresh", () => {
  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    existingChunks = [];
    process.env.NOTION_TOKEN = "ntn_test";
  });

  /** Out of time only AFTER the first page-content fetch, so the crawl completes
   *  and the fetch loop is the thing that gets cut short. */
  const outOfTimeAfterFirstFetch = () =>
    notionCalls.filter((u) => u.includes("/blocks/")).length >= 1;

  /** Every source_id this run DELETED, decoded out of the in.() list. */
  function deletedIds(): string[] {
    return dbCalls
      .filter((c) => c.method === "DELETE")
      .flatMap((c) =>
        (decodeURIComponent(c.path).match(/"([^"]+)"/g) ?? []).map((q) => q.slice(1, -1))
      );
  }

  it("fetches a page it has never indexed before one it only has to rebuild", async () => {
    // A database shared late (the 📊 KPI database, 2026-10-11) used to queue behind every
    // stale and edited page in listing order. With time for ONE fetch, the never-indexed
    // Literature row must win over the Board row whose builder version is merely old.
    existingChunks = [
      { source_id: "task:row-board-1", meta: { edited: ROW_BOARD.last_edited_time, v: 0 } },
      { source_id: "page:page-1", meta: { edited: PAGE_STANDALONE.last_edited_time, v: 0 } },
    ];
    await ingestNotion(STAMP, outOfTimeAfterFirstFetch);

    const fetched = notionCalls.filter((u) => u.includes("/blocks/"));
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toContain("/blocks/row-lit-1/");
  });

  it("alternates new pages with edited ones, so a big new database cannot hold edits back", async () => {
    // Two never-indexed pages (the Literature row, the standalone page) and one indexed
    // Board row due a rebuild. With time for two fetches, the second goes to the Board row:
    // all-new-first would spend both on new pages and leave every edit waiting.
    existingChunks = [
      { source_id: "task:row-board-1", meta: { edited: ROW_BOARD.last_edited_time, v: 0 } },
    ];
    await ingestNotion(STAMP, () => notionCalls.filter((u) => u.includes("/blocks/")).length >= 2);

    const fetched = notionCalls.filter((u) => u.includes("/blocks/"));
    expect(fetched).toHaveLength(2);
    expect(fetched[0]).toContain("/blocks/row-lit-1/");
    expect(fetched[1]).toContain("/blocks/row-board-1/");
  });

  it("touches the pages the clock did not reach, instead of abandoning them", async () => {
    // MEASURED: a page's content costs ~1.9s, so 45s buys ~24 pages. A run that
    // walked the list in order spent its whole budget on the first 30 and touched
    // NOTHING, so it could not sweep — and after a BUILDER_VERSION bump, when
    // every page needs rebuilding, that meant ~36 nights with no sweep at all.
    await ingestNotion(STAMP, outOfTimeAfterFirstFetch);

    const fetched = notionCalls.filter((u) => u.includes("/blocks/")).length;
    expect(fetched).toBe(1);
    // Three candidates, one fetched, so the other two must be CONFIRMED -- which now
    // means "kept out of the delete set" rather than "written to".
    expect(deletedIds()).toEqual([]);
  });

  it("sweeps anyway, because every page is either rewritten or confirmed", async () => {
    // Refusing to sweep on a cut-short run would let pages deleted in Notion
    // linger in the corpus indefinitely.
    await ingestNotion(STAMP, outOfTimeAfterFirstFetch);
    // `updated_at=lt.` was the timestamp sweep's probe and no longer exists. The
    // bookkeeping write happens if and only if this run swept, so it is the marker.
    const sweepProbe = dbCalls.filter(
      (c) => c.method === "POST" && c.path.includes("brain_sweep_state")
    );
    expect(sweepProbe.length).toBeGreaterThan(0);
  });

  it("does NOT sweep when a database could not be queried", async () => {
    // Then its rows are missing from the candidate list entirely, and a sweep
    // would read that absence as deletion.
    const realFetch = vi.mocked((await import("@shared/http/fetch-with-timeout")).fetchWithTimeout);
    const original = realFetch.getMockImplementation()!;
    realFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/databases/db-lit/query")) {
        return new Response("boom", { status: 500 }) as never;
      }
      return original(url, init) as never;
    });

    await ingestNotion(STAMP, () => false);

    /**
     * Same vacuous-probe bug as drive had: `updated_at=lt.` is emitted only by
     * `sweepStale`/`countChunks`, and notion imports `sweepMissing` alone — so this
     * filter was always empty and could never fail. Deleting `crawlComplete &&` from
     * the sweep gate left all 484 tests green, verified by mutation, while the real
     * effect is deleting a database's rows because ONE query 500'd.
     */
    const sweepProbe = dbCalls.filter(
      (c) => c.method === "POST" && c.path.includes("brain_sweep_state")
    );
    expect(sweepProbe.length).toBe(0);
    expect(dbCalls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    realFetch.mockImplementation(original);
  });
});

describe("long pages are split, not truncated", () => {
  it("keeps the tail of a page longer than the write-path ceiling", async () => {
    // The write path slices a body at 2,400 chars silently. 60 of 1,062 Notion
    // chunks arrived at exactly 2,400 with their tails gone and nothing recording
    // it. Every other source chunks before it gets there.
    const { splitBody } = await import("@features/brain/server/ingest/notion");
    const long = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ` + "x".repeat(400)).join(
      "\n\n"
    );
    const parts = splitBody(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(2400);
    // Nothing lost: the last paragraph must survive somewhere.
    expect(parts.join(" ")).toContain("Paragraph 11");
  });

  it("does not split a page that fits", async () => {
    const { splitBody } = await import("@features/brain/server/ingest/notion");
    expect(splitBody("short enough")).toEqual(["short enough"]);
  });

  it("splits a wide table with no paragraph or line break inside the limit", async () => {
    // The hard-cut branch. Without it the loop cannot make progress and hangs.
    const { splitBody } = await import("@features/brain/server/ingest/notion");
    const parts = splitBody("|" + "a".repeat(9000) + "|");
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(2400);
  });

  it("gives part 1 the base id so existing rows update rather than orphan", async () => {
    dbCalls.length = 0;
    existingChunks = [];
    process.env.NOTION_TOKEN = "ntn_test";
    await ingestNotion(STAMP, () => false);
    const ids = dbCalls
      .filter(
        (c) =>
          c.method === "POST" && c.path.includes("brain_chunk") && c.path.includes("on_conflict")
      )
      .flatMap((c) => (JSON.parse(c.body) as Array<{ source_id: string }>).map((r) => r.source_id));
    // Fixtures are short, so no parts — but the base ids must be unsuffixed.
    expect(ids.some((id) => id.includes("#"))).toBe(false);
    expect(ids).toContain("task:row-lit-1");
  });
});

describe("continuation parts must be confirmed, or the sweep eats them", () => {
  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    process.env.NOTION_TOKEN = "ntn_test";
  });

  /** Every source_id this run DELETED. Survival is what these tests are about. */
  function deleted(): string[] {
    return dbCalls
      .filter((c) => c.method === "DELETE")
      .flatMap((c) =>
        (decodeURIComponent(c.path).match(/"([^"]+)"/g) ?? []).map((q) => q.slice(1, -1))
      );
  }

  it("touches #2 and #3 alongside the base when the page is unchanged", async () => {
    // A long page becomes task:x, task:x#2, task:x#3. They share the page's edit
    // state, so if the base is unchanged they are too — but they have their own
    // ids, and touching only the base leaves the sweep to delete the tail of every
    // long page on the first run after a backfill.
    const V = (taskToRow(ROW_LIT, STAMP, "Literature", "")!.meta as { v: number }).v;
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z", v: V } },
      { source_id: "task:row-lit-1#2", meta: { edited: "2026-08-20T09:00:00.000Z", v: V } },
      { source_id: "task:row-lit-1#3", meta: { edited: "2026-08-20T09:00:00.000Z", v: V } },
      /**
       * A PLANTED ORPHAN, and it is load-bearing. Without a row the sweep genuinely
       * deletes, `deleted()` is empty and every `not.toContain` below passes because
       * nothing was ever swept -- not because these rows were protected. It also has
       * to be a MINORITY of the source or the majority guard refuses outright.
       */
      { source_id: "task:deleted-in-notion", meta: { edited: "2026-08-20T09:00:00.000Z", v: V } },
    ];
    await ingestNotion(STAMP, () => false);
    /**
     * These used to assert the three ids were PATCHed, i.e. confirmed by writing to
     * them. Notion sweeps by id set now, so confirmation means being kept OUT of the
     * delete set. A long page becomes task:x, task:x#2, task:x#3, and leaving the
     * tail out of the keep set is what would delete it.
     */
    const ids = deleted();
    expect(ids).not.toContain("task:row-lit-1");
    expect(ids).not.toContain("task:row-lit-1#2");
    expect(ids).not.toContain("task:row-lit-1#3");
    expect(ids).toEqual(["task:deleted-in-notion"]); // the orphan, and only the orphan
  });

  it("confirms parts of a page the clock did not reach", async () => {
    // Same requirement on the deferred path: a page waiting to be rebuilt keeps
    // its existing parts until it is reached.
    const V = (taskToRow(ROW_LIT, STAMP, "Literature", "")!.meta as { v: number }).v;
    existingChunks = [
      // stale version, so it lands in toFetch, not touch
      { source_id: "task:row-lit-1", meta: { edited: "2026-08-20T09:00:00.000Z", v: V - 1 } },
      { source_id: "task:row-lit-1#2", meta: { edited: "2026-08-20T09:00:00.000Z", v: V - 1 } },
      // Two planted orphans, so the one-real-row keep set is not a minority and the
      // guard does not refuse. Same reason as above: without a real deletion the
      // assertion below is vacuous.
      { source_id: "task:deleted-a", meta: { edited: "2026-08-20T09:00:00.000Z", v: V } },
      { source_id: "task:deleted-b", meta: { edited: "2026-08-20T09:00:00.000Z", v: V } },
    ];
    // Out of time once the CRAWL is done — not immediately, or the crawl itself is
    // cut short and there are no candidates to defer.
    const crawlDone = () =>
      notionCalls.filter((u) => u.includes("/search") || u.includes("/query")).length >= 4;
    await ingestNotion(STAMP, crawlDone);
    // Confirmed = not swept. A part the clock never reached must survive, while the
    // planted orphans prove the sweep actually ran.
    expect(deleted()).not.toContain("task:row-lit-1#2");
    expect(deleted().length).toBeGreaterThan(0);
  });
});

describe("one transient Notion answer must not fail the run", () => {
  // 2026-10-01 11:41: a 500 ("Cross-cell memcached access is not allowed") on the crawl's
  // search, uncaught, failed the whole run.
  const dbSearches = () => notionCalls.filter((u) => u.endsWith("/search")).length - 1; // minus the page search
  const answer =
    (status: number, headers: Record<string, string> = {}) =>
    () =>
      new Response(JSON.stringify({ object: "error", status }), { status, headers });

  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    existingChunks = [];
    databaseSearchAnswers = [];
    process.env.NOTION_TOKEN = "ntn_test";
  });

  it("retries a 5xx once, and the crawl carries on", async () => {
    databaseSearchAnswers = [answer(500)];
    const res = await ingestNotion(STAMP);
    expect(res.skipped).toBeUndefined();
    expect(dbSearches()).toBe(2);
    expect(written().map((r) => r.source_id)).toContain("task:row-lit-1");
  });

  it("waits out a 429's Retry-After before the one retry", async () => {
    expect(NOTION_RETRY_MAX_S).toBe(5);
    databaseSearchAnswers = [answer(429, { "retry-after": "2" })];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const run = ingestNotion(STAMP);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(notionCalls.filter((u) => u.endsWith("/search"))).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      const res = await run;
      expect(res.skipped).toBeUndefined();
      expect(dbSearches()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait out a long Retry-After, and never retries twice", async () => {
    databaseSearchAnswers = [answer(429, { "retry-after": "30" })];
    await expect(ingestNotion(STAMP)).rejects.toThrow(/\/search failed \(429\)/);
    expect(notionCalls.filter((u) => u.endsWith("/search"))).toHaveLength(1);

    notionCalls.length = 0;
    databaseSearchAnswers = [answer(502), answer(503)];
    await expect(ingestNotion(STAMP)).rejects.toThrow(/\/search failed \(503\)/);
    expect(notionCalls.filter((u) => u.endsWith("/search"))).toHaveLength(2);
  });

  it("leaves a 4xx alone", async () => {
    databaseSearchAnswers = [answer(400)];
    await expect(ingestNotion(STAMP)).rejects.toThrow(/\/search failed \(400\)/);
    expect(notionCalls.filter((u) => u.endsWith("/search"))).toHaveLength(1);
  });
});

describe("a database a job writes numbers into is never read, and what came from it is swept", () => {
  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    existingChunks = [];
    blocksStatus = 200;
    databaseSearchAnswers = [];
    process.env.NOTION_TOKEN = "ntn_test";
    delete process.env.NOTION_EXCLUDE_TITLES;
  });

  it("knows the drop-off data table by id, however the id is written", () => {
    expect(isGeneratedDatabase(DROPOFF_DATA_DATABASE_ID)).toBe(true);
    expect(isGeneratedDatabase(DROPOFF_DATA_DATABASE_ID.replace(/-/g, "").toUpperCase())).toBe(
      true
    );
    expect(isGeneratedDatabase("db-board")).toBe(false);
  });

  it("skips its rows but keeps it a walked scope, so a row stored from it is deleted", async () => {
    databaseSearchAnswers = [
      () =>
        json({
          results: [
            { id: "db-lit", object: "database", title: [{ plain_text: "Literature" }] },
            {
              id: DROPOFF_DATA_DATABASE_ID,
              object: "database",
              title: [{ plain_text: "Survey drop-off data" }],
            },
          ],
        }),
    ];
    // Two rows the crawl confirms, so deleting the third is not a "majority" sweep.
    existingChunks = [
      { source_id: "task:row-lit-1", meta: { edited: ROW_LIT.last_edited_time, v: CURRENT_V } },
      {
        source_id: "page:page-1",
        meta: { edited: PAGE_STANDALONE.last_edited_time, v: CURRENT_V },
      },
      {
        source_id: "task:dropoff-row-1",
        meta: {
          edited: "2026-10-12T00:00:00.000Z",
          v: CURRENT_V,
          database: "Survey drop-off data",
        } as never,
      },
    ];
    await ingestNotion(STAMP, () => false);
    const bare = DROPOFF_DATA_DATABASE_ID.replace(/-/g, "");
    expect(
      notionCalls.some(
        (u) =>
          u.includes(`/databases/${DROPOFF_DATA_DATABASE_ID}/query`) ||
          u.includes(`/databases/${bare}/query`)
      )
    ).toBe(false);
    expect(notionCalls.some((u) => u.includes("/databases/db-lit/query"))).toBe(true);
    const deletes = dbCalls.filter((c) => c.method === "DELETE");
    expect(deletes.some((c) => c.path.includes("dropoff-row-1"))).toBe(true);
  });
});

/**
 * THE LISTING CAP IS FOR PAGES PEOPLE WRITE. On 13 Oct 2026 "KPI report data" sat under a
 * page this connection sees, so the KPI tables' rows (rewritten daily, so first in a
 * newest-first search) took 1,542 of the 2,500 the crawl lists, every crawl was partial,
 * and the sweep stopped for two days.
 */
describe("rows of a job's table do not use up the listing cap", () => {
  beforeEach(() => {
    dbCalls.length = 0;
    notionCalls.length = 0;
    existingChunks = [];
    blocksStatus = 200;
    databaseSearchAnswers = [];
    process.env.NOTION_TOKEN = "ntn_test";
    delete process.env.NOTION_EXCLUDE_TITLES;
  });
  afterEach(() => {
    pageSearch = null;
  });

  /** `pages` pages of 100 results; page i is a job's rows when `generated(i)`, else untitled pages. */
  const listing = (pages: number, generated: (i: number) => boolean) => (cursor?: string) => {
    const i = cursor ? Number(cursor) : 0;
    const results = Array.from({ length: 100 }, (_, k) =>
      generated(i)
        ? {
            id: `kpi-${i}-${k}`,
            parent: { type: "database_id", database_id: DROPOFF_DATA_DATABASE_ID },
          }
        : { id: `p-${i}-${k}`, parent: { type: "workspace" }, properties: {} }
    );
    const more = i + 1 < pages;
    return json({ results, has_more: more, next_cursor: more ? String(i + 1) : null });
  };

  it("lists past 5,000 when the rest are a job's rows, completes, and says how many", async () => {
    // 16 pages of KPI rows first (newest edits), then 44 of pages people write: 6,000.
    pageSearch = listing(60, (i) => i < 16);
    const r = await ingestNotion(STAMP, () => false);
    expect(r.skipped).toBeUndefined();
    expect(r.detail).toMatch(/kpiRowsVisible=1600/);
    expect(r.detail).toMatch(/move "KPI report data"/);
  });

  /** A part of a hundred still buys a request, or those pages would come off the 5,000. */
  it("keeps all 5,000 for pages people write when a job's rows are fewer than 100", async () => {
    // 50 KPI rows and 5,000 pages people write, over 51 responses.
    pageSearch = (cursor?: string) => {
      const i = cursor ? Number(cursor) : 0;
      const results = Array.from({ length: i === 50 ? 50 : 100 }, (_, k) =>
        i === 0 && k < 50
          ? {
              id: `kpi-${k}`,
              parent: { type: "database_id", database_id: DROPOFF_DATA_DATABASE_ID },
            }
          : { id: `p-${i}-${k}`, parent: { type: "workspace" }, properties: {} }
      );
      const more = i < 50;
      return json({ results, has_more: more, next_cursor: more ? String(i + 1) : null });
    };
    const r = await ingestNotion(STAMP, () => false);
    expect(r.skipped).toBeUndefined();
    expect(r.detail).toMatch(/kpiRowsVisible=50 /);
  });

  it("still stops at 5,000 pages people write, and blames nothing else", async () => {
    pageSearch = listing(80, () => false);
    const r = await ingestNotion(STAMP, () => false);
    expect(r.skipped).toBe("notion-crawl-incomplete");
    expect(r.detail).toBeUndefined();
    const searches = notionCalls.filter((u) => u.endsWith("/search")).length;
    // One database search, 50 page searches.
    expect(searches).toBe(51);
  });

  it("gives a job's rows at most twice the cap of extra room", async () => {
    pageSearch = listing(500, () => true);
    const r = await ingestNotion(STAMP, () => false);
    expect(r.skipped).toBe("notion-crawl-incomplete");
    expect(r.detail).toMatch(/kpiRowsVisible=15000/);
    expect(notionCalls.filter((u) => u.endsWith("/search")).length).toBe(1 + 150);
  });
});
