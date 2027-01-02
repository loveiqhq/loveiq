import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  dayToRows,
  renderMessage,
  SLACK_BUILDER_VERSION,
  slackPermalink,
  tsDate,
  messageFileText,
  readableFiles,
  MAX_SLACK_FILE_BYTES,
} from "@features/brain/server/ingest/slack";

/**
 * Shapes taken from what the real LoveIQ workspace returns. The join message is
 * not invented: `conversations.history` on #all-loveiq opens with two of them, and
 * they carry a real `user` — so filtering only on `bot_id` leaves a channel looking
 * like nothing ever happened in it but arrivals.
 */
const NAMES = new Map([
  ["U0BSNKAC5AR", "Marcus Börner"],
  ["U0BSZ4VRX26", "Eman"],
  ["U0BQ1MARK99", "Mark"],
]);

describe("renderMessage — what gets into the corpus", () => {
  it("keeps a human message and attributes it by name", () => {
    expect(
      renderMessage({ user: "U0BSNKAC5AR", text: "there seems to be a bug", ts: "1" }, NAMES)
    ).toBe("Marcus Börner: there seems to be a bug");
  });

  it("drops bot messages, which is what makes joining every channel safe", () => {
    // #commits-prod-staging and #prod-alerts are almost entirely machine output, and
    // the commits are already indexed from git. Filtering on AUTHORSHIP rather than a
    // channel allow-list means a new bot channel needs no configuration.
    expect(renderMessage({ bot_id: "B123", text: "deploy ok", ts: "1" }, NAMES)).toBeNull();
    expect(renderMessage({ text: "no author at all", ts: "1" }, NAMES)).toBeNull();
  });

  it("drops join/leave bookkeeping even though it has a real user", () => {
    expect(
      renderMessage(
        {
          user: "U0BSNKAC5AR",
          subtype: "channel_join",
          text: "<@U0BSNKAC5AR> has joined the channel",
          ts: "1",
        },
        NAMES
      )
    ).toBeNull();
  });

  it("rewrites @mentions inside the text to names", () => {
    // A message ABOUT someone is only findable by that person's name if the name is
    // actually in the indexed text — the raw id is unsearchable.
    expect(
      renderMessage({ user: "U0BSZ4VRX26", text: "<@U0BQ1MARK99> can you look?", ts: "1" }, NAMES)
    ).toBe("Eman: @Mark can you look?");
  });

  it("falls back to the raw id when users:read is unavailable, rather than dropping the message", () => {
    expect(renderMessage({ user: "UNKNOWN1", text: "hi", ts: "1" }, new Map())).toBe(
      "UNKNOWN1: hi"
    );
  });

  it("decodes the three entities Slack escapes, so the corpus holds what was typed", () => {
    // Slack escapes &, < and > in message text. Storing the raw string put
    // "Let discuss also have a couple of thoughts &amp; ideas" in the corpus.
    expect(
      renderMessage(
        { user: "U0BSZ4VRX26", text: "thoughts &amp; ideas &lt;3 &gt;", ts: "1" },
        NAMES
      )
    ).toBe("Eman: thoughts & ideas <3 >");
  });

  it("drops an empty message and marks a thread reply", () => {
    expect(renderMessage({ user: "U0BSZ4VRX26", text: "   ", ts: "1" }, NAMES)).toBeNull();
    expect(renderMessage({ user: "U0BSZ4VRX26", text: "agreed", ts: "1" }, NAMES, true)).toBe(
      "  ↳ Eman: agreed"
    );
  });
});

describe("tsDate", () => {
  it("reads the UTC day out of a Slack timestamp", () => {
    expect(tsDate("1787941701.811139")).toBe("2026-08-28");
  });
});

describe("dayToRows — one chunk per channel per day", () => {
  const lines = ["Marcus Börner: maybe broken?", "Eman: fixed : )"];

  it("groups a day's exchange into a single chunk, not one per message", () => {
    // A single Slack message is usually meaningless alone ("yeah agreed") — the unit
    // that answers a question is the exchange around it.
    const rows = dayToRows("bugs-issues", "2026-08-27", lines, "stamp");
    expect(rows).toHaveLength(1);
    expect(rows[0].source_id).toBe("ch:bugs-issues:2026-08-27");
    expect(rows[0].body).toContain("Marcus Börner: maybe broken?");
    expect(rows[0].body).toContain("Eman: fixed : )");
  });

  it("dates period_end to the day itself, so recency ranking works", () => {
    expect(dayToRows("bugs-issues", "2026-08-27", lines, "s")[0].period_end).toBe("2026-08-27");
  });

  it("returns nothing for a day whose messages were all filtered out", () => {
    // A bot-only day must not produce an empty titled chunk that competes in search.
    expect(dayToRows("prod-alerts", "2026-08-27", [], "s")).toEqual([]);
  });

  it("splits a very long day across parts and keeps every part findable", () => {
    // The Notion ingest already lost 60 page tails to a silent 2400-char truncation;
    // a busy channel day is exactly the same failure waiting to happen.
    const many = Array.from({ length: 200 }, (_, i) => `Eman: message number ${i} about pricing`);
    const rows = dayToRows("all-loveiq", "2026-08-27", many, "s");
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0].source_id).toBe("ch:all-loveiq:2026-08-27");
    expect(rows[1].source_id).toBe("ch:all-loveiq:2026-08-27#2");
    expect(rows[1].title).toContain("part 2");
    // The tail must survive — that is the whole point of splitting.
    expect(rows.map((r) => r.body).join("\n")).toContain("message number 199");
  });

  it("stamps a builder version so a row-shape change can be detected as stale", () => {
    expect(dayToRows("hr", "2026-08-27", lines, "s")[0].meta).toMatchObject({
      kind: "slack-day",
      channel: "hr",
    });
    expect((dayToRows("hr", "2026-08-27", lines, "s")[0].meta as { v: number }).v).toBeGreaterThan(
      0
    );
  });
});

describe("a day with a dropped thread must be rebuilt, not cached", () => {
  /**
   * The bug this exists for was real and shipped: `conversations.replies` is Slack
   * Tier 3 (~50/min), the first live run tripped it a dozen times, and the ingester
   * discarded each rate-limited page while still reporting `complete: true`. Because
   * a past day is skipped once indexed, every thread lost to one 429 would have
   * stayed missing forever — a silently truncated chunk, which is the same class of
   * failure that cost 60 Notion pages their tails.
   */
  it("marks the day incomplete so the next run repairs it", () => {
    const gap = dayToRows("payments", "2026-08-27", ["Eman: see thread"], "s", false);
    expect((gap[0].meta as { threadsComplete: boolean }).threadsComplete).toBe(false);
  });

  it("marks a fully-fetched day complete, so it is skipped and costs nothing", () => {
    const whole = dayToRows("payments", "2026-08-27", ["Eman: see thread"], "s");
    expect((whole[0].meta as { threadsComplete: boolean }).threadsComplete).toBe(true);
  });

  it("carries the flag onto every part of a split day", () => {
    // A day long enough to split must not have its tail parts silently marked whole.
    const many = Array.from({ length: 200 }, (_, i) => `Eman: line ${i} about pricing and refunds`);
    const rows = dayToRows("all-loveiq", "2026-08-27", many, "s", false);
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect((r.meta as { threadsComplete: boolean }).threadsComplete).toBe(false);
    }
  });

  it("is past v1, so the rows written before the 429 fix are rebuilt not trusted", () => {
    expect(SLACK_BUILDER_VERSION).toBeGreaterThan(1);
  });
});

describe("slackTs — the format Slack actually accepts", () => {
  /**
   * A bare integer is rejected with `invalid_ts_oldest`, and the failure is quiet:
   * `conversations.history` returns ok:false for the WHOLE channel, so the
   * incremental fetch silently retrieves nothing. Only the completeness flag
   * catches it, which is why that flag exists.
   */
  it("emits seconds.microseconds, not a bare integer", async () => {
    const { slackTs } = await import("@features/brain/server/ingest/slack");
    expect(slackTs("2026-08-29")).toMatch(/^\d+\.\d{6}$/);
  });

  it("is midnight UTC of the given day", async () => {
    const { slackTs, tsDate } = await import("@features/brain/server/ingest/slack");
    expect(tsDate(slackTs("2026-08-29"))).toBe("2026-08-29");
  });
});

describe("slackTs must never emit NaN", () => {
  it("returns empty for a malformed day rather than 'NaN.000000'", async () => {
    // `ch:all-loveiq:2026-08-24#2` is a real source_id shape (a split day). Feeding
    // its raw third segment to Date.parse yields NaN, and Slack answers
    // `invalid_ts_oldest` for the entire channel.
    const { slackTs } = await import("@features/brain/server/ingest/slack");
    expect(slackTs("2026-08-24#2")).toBe("");
    expect(slackTs("not-a-date")).toBe("");
  });
});

describe("the nightly pass must be incremental, not a full re-walk", () => {
  /**
   * Measured before the fix: one full pass took 266 SECONDS against the cron's
   * 38-second budget, because every channel's whole history was fetched and only
   * discarded at write time. In production that meant the nightly reached one
   * channel of nine, wrote nothing, and still reported success. After: 6.5s,
   * complete.
   *
   * These assert the two rules that make it correct, on the real source, because
   * the failure mode is silence rather than an error.
   */
  it("bounds the fetch by day, and ignores part-chunks when choosing that bound", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("features/brain/server/ingest/slack.ts", "utf8")
    );
    // `oldest` must be sent, or the walk is unbounded.
    expect(src).toMatch(/\.\.\.\(oldest \? \{ oldest \} : \{\}\)/);
    // and the bound must be computed from BASE ids only.
    expect(src).toMatch(/!id\.includes\("#"\) && !done/);
  });

  it("treats a stale part of a current day as an orphan, so the sweep takes it", async () => {
    // A day rewritten shorter leaves `…#3`, `…#4` behind on an old builder version.
    // Touching them kept them alive AND dragged the fetch bound back months, which
    // blocked the very sweep that would have removed them — a loop that fed itself.
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("features/brain/server/ingest/slack.ts", "utf8")
    );
    expect(src).toMatch(
      /known\.get\(id\) === false && known\.get\(id\.slice\(0, hash\)\) === true/
    );
    expect(src).toMatch(/!isOrphanPart\(id\)/);
  });

  it("refuses to start when the shared clock is already spent", async () => {
    // Without this it made zero history calls, confirmed all existing rows, and
    // returned rows>0 with no `skipped` — so the cron's zero-rows alert never fired.
    process.env.SLACK_BRAIN_BOT_TOKEN = "xoxb-test";
    const { ingestSlack } = await import("@features/brain/server/ingest/slack");
    await expect(ingestSlack("2026-08-29T00:00:00Z", () => true)).resolves.toMatchObject({
      rows: 0,
      skipped: "slack-time-budget",
    });
  });

  it("never sleeps past the deadline when Slack rate-limits it", async () => {
    // Retry-After can be 30s. Honouring it blindly turned a 4s pass into 40s and
    // blew the budget on a single thread.
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("features/brain/server/ingest/slack.ts", "utf8")
    );
    expect(src).toMatch(/rate limited with no clock left, deferring/);
  });
});

describe("a day is not final until it is over", () => {
  /**
   * The cron runs at 04:47 UTC, so it wrote "today" when the day was four hours
   * old — and on the next run that day was past, already indexed, and skipped
   * forever. Every Slack message posted after 04:47 was therefore never indexed.
   * Re-reading yesterday as well costs one extra day of messages.
   */
  it("re-reads yesterday, not just today", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("features/brain/server/ingest/slack.ts", "utf8")
    );
    expect(src).toMatch(/const from = \[yesterday, \.\.\.needsWork\]/);
    // and the write-skip must agree, or the fetch would be wasted
    expect(src).toMatch(/if \(day < yesterday && known\.get/);
    expect(src).not.toMatch(/if \(day !== today && known\.get/);
  });
});

describe("slackPermalink — the link every Slack citation used to lack", () => {
  /**
   * MEASURED 2026-09-09: 538 of 538 Slack chunks carried `url: null`, alone among the
   * sources that have a URL to give — Drive, Gmail, commits, Notion and the calendar
   * were all at 100%. A reader could see that Slack said something and had no way to go
   * and read the thread around it.
   */
  it("builds Slack's own permalink form", () => {
    expect(slackPermalink("https://loveiq.slack.com", "C09P0Q266R1", "1788946114.878279")).toBe(
      "https://loveiq.slack.com/archives/C09P0Q266R1/p1788946114878279"
    );
  });

  /** `auth.test` returns the workspace URL with a trailing slash. */
  it("does not double the slash", () => {
    expect(slackPermalink("https://loveiq.slack.com/", "C1", "1.2")).toBe(
      "https://loveiq.slack.com/archives/C1/p12"
    );
  });

  /**
   * A WRONG LINK IS WORSE THAN NONE, because it looks like evidence. Any missing piece
   * yields null rather than a URL assembled around a gap.
   */
  it.each([
    [null, "C1", "1.2"],
    ["https://x.slack.com", undefined, "1.2"],
    ["https://x.slack.com", "C1", undefined],
  ])("returns null when a piece is missing (%j, %j, %j)", (ws, ch, ts) => {
    expect(slackPermalink(ws, ch, ts)).toBeNull();
  });
});

describe("dayToRows carries the link", () => {
  it("puts the link on every part of a long day, not just the first", () => {
    // A day long enough to split, so the citation for part 4 is clickable too.
    const lines = Array.from(
      { length: 400 },
      (_, i) => `Eman: message number ${i} ${"x".repeat(40)}`
    );
    const rows = dayToRows(
      "all-loveiq",
      "2026-09-08",
      lines,
      "stamp",
      true,
      "https://loveiq.slack.com/archives/C1/p1788946114878279"
    );
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) {
      expect(r.url, r.source_id).toBe("https://loveiq.slack.com/archives/C1/p1788946114878279");
    }
  });

  /** Unchanged from before links existed: a day with no link is still indexed. */
  it("still builds a day when there is no link to give", () => {
    const rows = dayToRows("bugs-issues", "2026-08-27", ["Eman: hi"], "stamp");
    expect(rows[0]!.url).toBeNull();
  });

  /**
   * The version stamped on a row is what `knownSlackDays` compares against, and a
   * mismatch is what marks a stored day stale and rebuilds it.
   *
   * NO ASSERTION ON THE NUMBER ITSELF. Nothing in a unit test can tell version 6 from 7
   * — the effect is entirely on rows already stored in production — so a floor like
   * `>= 6` only looks like a check, and goes stale at the next bump. What is worth
   * pinning is that the row carries the same constant the staleness gate reads.
   */
  it("stamps the builder version the staleness gate compares against", () => {
    const rows = dayToRows("bugs-issues", "2026-08-27", ["Eman: hi"], "stamp");
    expect(rows[0]!.meta.v).toBe(SLACK_BUILDER_VERSION);
  });
});

describe("dayToRows records who spoke", () => {
  /**
   * MEASURED 2026-09-09: 0 of 538 Slack chunks carried `meta.people`, so filtering the
   * corpus by a colleague returned their commits, their email and their calendar and
   * NONE of their conversation — in a company that works in chat.
   *
   * `speakers` is already an identity field to `peopleIn`, so the shared upsert path
   * turns it into `meta.people` with no new resolution logic. This asserts the field the
   * spine reads, which is the contract that matters.
   */
  it("puts the speakers where the person spine will find them", () => {
    const rows = dayToRows("all-loveiq", "2026-09-08", ["Eman: hi"], "stamp", true, null, [
      "Eman Cickusic",
      "Marcus Börner",
    ]);
    expect(rows[0]!.meta.speakers).toEqual(["Eman Cickusic", "Marcus Börner"]);
  });

  /**
   * ABSENT, NOT EMPTY, when nobody was resolved — the same distinction `peopleIn` makes.
   * An empty array asserts "nobody spoke here", which of a Slack day is never true.
   */
  it("leaves the field off entirely rather than claiming nobody spoke", () => {
    const rows = dayToRows("all-loveiq", "2026-09-08", ["Eman: hi"], "stamp");
    expect(rows[0]!.meta).not.toHaveProperty("speakers");
  });

  it("carries the speakers onto every part of a split day", () => {
    const lines = Array.from({ length: 400 }, (_, i) => `Eman: message ${i} ${"x".repeat(40)}`);
    const rows = dayToRows("all-loveiq", "2026-09-08", lines, "stamp", true, null, [
      "Eman Cickusic",
    ]);
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) expect(r.meta.speakers, r.source_id).toEqual(["Eman Cickusic"]);
  });
});

describe("reactions, the cheapest agreement signal there is", () => {
  /**
   * MEASURED 2026-09-09: only 23 of 747 Slack and WhatsApp day-chunks carry explicit
   * decision language. People do not write "agreed, let us do it" — they put a thumb up
   * on the message. Slack returns `reactions` on every history message and the ingester
   * read none of them, so a proposal the whole team endorsed was indistinguishable in the
   * corpus from one nobody answered.
   */
  it("records who agreed, and how many", () => {
    const line = renderMessage(
      {
        user: "U1",
        text: "shall we ship the flat pricing on monday",
        ts: "1",
        reactions: [
          { name: "+1", count: 3 },
          { name: "tada", count: 1 },
        ],
      },
      NAMES
    );
    expect(line).toContain("[reactions: +1 x3, tada x1]");
  });

  /**
   * WORDS, NOT EMOJI. The corpus is searched with `to_tsvector`, and 👍 tokenises to
   * nothing at all — so the emoji character would be stored and permanently unfindable.
   * Slack's own name is kept verbatim rather than mapped to a meaning, because any
   * mapping would be a guess about what this team means by a given emoji.
   */
  it("stores a searchable name rather than the emoji character", () => {
    const line = renderMessage(
      { user: "U1", text: "ok", ts: "1", reactions: [{ name: "heavy_check_mark", count: 2 }] },
      NAMES
    );
    expect(line).toContain("heavy_check_mark");
    expect(line).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("adds nothing when nobody reacted", () => {
    expect(renderMessage({ user: "U0BSZ4VRX26", text: "hello", ts: "1" }, NAMES)).toBe(
      "Eman: hello"
    );
    expect(
      renderMessage({ user: "U0BSZ4VRX26", text: "hello", ts: "1", reactions: [] }, NAMES)
    ).toBe("Eman: hello");
  });

  /** A reaction that was added and then removed comes back with count 0; recording it
   *  would report agreement that no longer exists. */
  it("ignores a reaction nobody holds any more", () => {
    const line = renderMessage(
      { user: "U0BSZ4VRX26", text: "hello", ts: "1", reactions: [{ name: "+1", count: 0 }] },
      NAMES
    );
    expect(line).toBe("Eman: hello");
  });

  it("keeps reactions on a thread reply too", () => {
    const line = renderMessage(
      { user: "U1", text: "agreed", ts: "1", reactions: [{ name: "+1", count: 1 }] },
      NAMES,
      true
    );
    expect(line).toContain("↳");
    expect(line).toContain("[reactions: +1 x1]");
  });
});

describe("uploads — a file-only message used to vanish entirely", () => {
  /**
   * `renderMessage` returned null for anything without text, so a deck posted with
   * no caption left NO trace: not the file, not even the fact that one was shared.
   * The name costs no extra scope — `files` is already on every history message —
   * and 25 of the 36 files shared since June 2026 are screenshots that will never
   * be readable, so the name is all there will ever be for most of them.
   */
  const names = new Map([["U1", "Marcus"]]);
  const file = (over: Record<string, unknown> = {}) => ({
    id: "F1",
    name: "Refactor_Deck.pdf",
    filetype: "pdf",
    size: 1000,
    url_private: "https://files.slack.com/x.pdf",
    ...over,
  });

  it("keeps a message that is nothing but an upload", () => {
    const line = renderMessage({ user: "U1", ts: "1", files: [file()] }, names);
    expect(line).toContain("Marcus:");
    expect(line).toContain("Refactor_Deck.pdf");
  });

  it("names the file alongside the words when there are both", () => {
    const line = renderMessage({ user: "U1", ts: "1", text: "see this", files: [file()] }, names);
    expect(line).toContain("see this");
    expect(line).toContain("[shared: Refactor_Deck.pdf]");
  });

  it("still drops a message that is genuinely empty", () => {
    // The control: without it the fix would keep every tombstone and join notice.
    expect(renderMessage({ user: "U1", ts: "1" }, names)).toBeNull();
    expect(renderMessage({ user: "U1", ts: "1", text: "  ", files: [] }, names)).toBeNull();
  });

  it("never reads a CV someone uploaded, the third door for applicants' data", () => {
    expect(readableFiles({ files: [file({ name: "CV_Jane_Doe.pdf" })] })).toHaveLength(0);
    expect(readableFiles({ files: [file({ name: "Growth Lead Applicants.pdf" })] })).toHaveLength(
      0
    );
  });

  it("would read a pdf but not a screenshot", () => {
    expect(readableFiles({ files: [file()] })).toHaveLength(1);
    expect(readableFiles({ files: [file({ filetype: "png", name: "image.png" })] })).toHaveLength(
      0
    );
  });

  /**
   * THE THIRD DOOR. Drive and mail were closed first; this one was found by asking the
   * brain "what is in the confidentiality agreement people signed" and reading what came
   * back — two days of #all-loveiq carrying the signed agreement in full, one of them
   * with a colleague's home address.
   *
   * The message still NAMES the upload, so the channel goes on recording that a document
   * was shared and signed. Only its contents stop being read.
   */
  it("would not read a signed agreement shared in a channel", () => {
    const nda = file({
      filetype: "pdf",
      name: "Confidentiality, Data Protection & Responsible Data Handling Agreement.pdf",
    });
    const contract = file({ filetype: "docx", name: "Freelancer Agreement Marc.docx" });
    // With the positive control beside them, or "reads nothing at all" would pass too.
    expect(readableFiles({ files: [nda, contract, file()] })).toHaveLength(1);
  });

  it("would not read a file too big to be prose", () => {
    const huge = file({ size: MAX_SLACK_FILE_BYTES + 1 });
    expect(readableFiles({ files: [huge] })).toHaveLength(0);
  });

  it("leaves out a csv with one row per person, and reads the file beside it", async () => {
    const csv = [
      "person_id,status,01002",
      ...Array.from({ length: 30 }, (_, i) => `p-${i},done,5`),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: unknown) =>
          new Response(String(url).includes("export") ? csv.join("\n") : "Ready on Friday")
      )
    );
    const text = await messageFileText("tok", {
      ts: "1",
      files: [
        file({
          name: "export.csv",
          filetype: "csv",
          url_private: "https://files.slack.com/export",
        }),
        file({
          id: "F2",
          name: "n.txt",
          filetype: "text",
          url_private: "https://files.slack.com/n",
        }),
      ],
    });
    vi.unstubAllGlobals();
    expect(text).toContain("Ready on Friday");
    expect(text).not.toContain("p-1");
  });

  it("would not try to read a file Slack gave no url for", () => {
    expect(readableFiles({ files: [file({ url_private: undefined })] })).toHaveLength(0);
  });
});

describe("an unfinished walk must say WHY", () => {
  /**
   * Four different things stop the walk: the clock, a refused API call, a channel
   * hitting the page cap, and thread replies lost to a rate limit. They all used to
   * return the single word `slack-walk-incomplete`, which alerts.
   *
   * Measured 2026-09-19: bumping SLACK_BUILDER_VERSION to 9 made every indexed day
   * stale at once, so the walk legitimately ran out of clock every run — and put
   * brain-fast into `status=error` on each one. Hours of that is exactly how a real
   * outage stops being noticed.
   */
  const fs = require("fs") as typeof import("fs");
  const src = fs.readFileSync("features/brain/server/ingest/slack.ts", "utf8");
  const cron = fs.readFileSync("app/api/cron/brain-fast/route.ts", "utf8");

  it("names each of the four causes separately", () => {
    for (const why of ["time-budget", "api-refused", "page-cap", "thread-replies-rate-limited"])
      expect(src, why).toContain(`stopped("${why}")`);
  });

  it("reports the clock as a DIFFERENT skip from a fault", () => {
    // The clock is a backfill in progress; a refused API call is a fault.
    expect(src).toMatch(/=== "time-budget"\s*\?\s*"slack-time-budget"/);
    expect(src).toContain('`slack-walk-incomplete:${incomplete ?? "unknown"}`');
  });

  it("whitelists ONLY the clock in the cron, so a fault still alerts", () => {
    expect(cron).toContain('"slack-time-budget"');
    // The control: if this ever appears, every slack fault goes silent.
    expect(cron).not.toContain('"slack-walk-incomplete"');
  });

  it("keeps the first cause, not the last", () => {
    // An API refusal followed by the clock running out must still read as the fault.
    expect(src).toContain("incomplete ??= why");
  });
});
