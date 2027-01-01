#!/usr/bin/env node

/**
 * Ingest the repo's own knowledge into the company-brain corpus: every tracked
 * markdown doc, chunked on headings.
 *
 * WHY THIS RUNS IN A GITHUB ACTION AND NOT A VERCEL CRON. The docs live in git and are
 * simply present on disk in an Action. From a Vercel function they are not: Next.js only
 * bundles what is imported, so reading arbitrary `.md` at runtime means fighting
 * `outputFileTracingIncludes`. Docs also only change on push, so ingest-on-push is both
 * simpler and fresher than a nightly crawl.
 *
 * COMMIT MESSAGES ARE NO LONGER INDEXED, AND THE REASONING IS WORTH KEEPING.
 *
 * They used to be, for a good reason: this repo's convention puts a plain-English
 * `For Marcus:` line at the end of every commit, written for a non-technical reader.
 * The trouble was volume against value. 1,795 chunks of dense, well-written prose match
 * almost any question lexically, and only 513 of them carried that summary at all -- the
 * other 71% were pure engineering detail.
 *
 * MEASURED 2026-09-09 on the questions a founder actually asks: six of eight had a commit
 * as their top hit and none of those commits contained the answer. "How much are we
 * spending on ads" returned a commit about deleting a coverage threshold; excluding
 * commits returned September's actual spend. "What happened in the last team meeting"
 * returned a commit about calendar code; excluding them returned the meeting. Against
 * that, excluding commits changed only ONE of five engineering questions -- "what did we
 * change in the code recently" is answered by the repo docs, not by the log.
 *
 * Demoting rather than removing was tried first and measured worse: a 0.25 penalty pushed
 * commits out of the top five for the questions where they ARE the answer, and penalties
 * of 0.05 to 0.10 changed nothing at all.
 *
 * The history is not lost -- it is in GitHub, where the people who want it already look.
 * This corpus is for the company, not for the codebase.
 *
 * IDEMPOTENT. Upserts on the natural key (source, source_id), then sweeps any row
 * of that source it did not touch this run -- that is how a deleted file or a
 * renamed heading stops being retrievable.
 *
 * THE SWEEP IS GUARDED BY THE WRITE COUNT OF ITS OWN SOURCE, never the total, so a run
 * that failed to read the docs can never be mistaken for a run that found none.
 *
 * Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/brain-ingest-repo.mjs [--dry-run]
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { legalPageToMarkdown } from "./lib/legal-page-text.mjs";

const REPO = "loveiqhq/loveiq";
const DRY_RUN = process.argv.includes("--dry-run");

// Vendored third-party agent skills (~700 KB of prose that is not LoveIQ
// knowledge) and per-tool assistant config. Same exclusion list the docs-truth
// checker uses, for the same reason.
const EXCLUDED_PREFIXES = [
  ".agents/",
  ".claude/",
  ".codeium/",
  // CLAUDE.md's own Agent Operating Rule 11 says planning docs must be DELETED
  // once the task is done, so indexing them means the brain cites, with the same
  // weight as CLAUDE.md, exactly the files the project treats as disposable. A
  // plan is a statement of intent on a date, not a fact — and measured,
  // `docs/plans/2026-04-10-report-archetype-svg-design.md#scope` placed rank 3 on
  // four unrelated questions.
  "docs/plans/",
  ".source-artifacts/",
];

// Chunk sizing. TARGET is what the packer aims for; HARD_MAX is the ceiling no
// row may exceed. Both matter for different reasons:
//   * Too large destroys retrieval precision (the whole 78 KB CLAUDE.md would
//     match every query) and eats the LLM context budget.
//   * Too small fragments an argument across rows, so the chunk that ranks first
//     no longer contains the answer.
// Measured on this repo, heading-splitting ALONE produced a median of 326 chars
// with a 44,405-char outlier -- a markdown table with no blank lines inside it,
// which is why splitting on paragraph breaks alone is not sufficient and
// HARD_MAX has to be enforced by slicing.
const TARGET_CHARS = 1500;
const HARD_MAX_CHARS = 2400;
// Below this a chunk is noise (a stray `---`, a one-word stub), so it is merged
// into its neighbour rather than stored as its own row.
const MIN_CHARS = 60;

// Upsert batch size. Keeps any single PostgREST request well inside limits and
// makes a partial failure cheap to repeat.
const BATCH = 200;

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

/** GitHub's heading anchor: lowercased, punctuation dropped, spaces to dashes. */
/**
 * AUTHENTICATION MATERIAL, MASKED -- a duplicate of `redactUrlSecrets` in
 * `features/brain/server/ingest/upsert.ts`.
 *
 * This script deliberately does NOT go through `upsertChunks`: it runs in a GitHub
 * Action with no Next.js module graph and POSTs to PostgREST directly. That is also why
 * it was the one write path with no redaction at all -- an audit on 2026-09-10 found the
 * gap by reading the code rather than by finding a leak, which is the good order.
 *
 * Kept in sync BY TEST, not by hope: `features/brain/tests/brain-upsert.test.ts` asserts
 * the two implementations agree on the same fixtures, so a pattern added to one and not
 * the other fails the suite.
 */
const SECRET_PARAMS =
  "token|token_hash|access_token|refresh_token|id_token|auth|code|otp|secret|password|" +
  "passwd|pwd|api_key|apikey|key|sig|signature|session|uart";
const SECRET_PARAM_RE = new RegExp(
  `([?&#][a-z0-9_.-]*(?:${SECRET_PARAMS})=)[^\\s&"'<>)\\]]+`,
  "gi"
);
const BARE_SECRET_RE =
  /rpts?_[A-Za-z0-9_-]{12,}|rpp_[A-Za-z0-9_-]{12,}|(?<=libido-blueprint(?:\/|%2[Ff])report(?:\/|%2[Ff]))[A-Za-z0-9_-]{20,}/g;

export function redactUrlSecrets(text) {
  return String(text)
    .replace(SECRET_PARAM_RE, "$1[redacted]")
    .replace(BARE_SECRET_RE, "[redacted]");
}

function anchor(heading) {
  return heading
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function slug(text) {
  return anchor(text).slice(0, 80) || "section";
}

/**
 * Slice text that exceeds HARD_MAX_CHARS, preferring a paragraph break, then a
 * line break, then a hard cut. The hard cut is the case that actually fires on
 * wide markdown tables, where neither break exists inside the limit.
 */
function hardSplit(text) {
  const out = [];
  let rest = text;
  while (rest.length > HARD_MAX_CHARS) {
    const window = rest.slice(0, HARD_MAX_CHARS);
    let cut = window.lastIndexOf("\n\n");
    if (cut < MIN_CHARS) cut = window.lastIndexOf("\n");
    if (cut < MIN_CHARS) cut = HARD_MAX_CHARS;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/**
 * Split a markdown document into retrievable chunks.
 *
 * Two passes, because one is not enough. First split on headings, keeping a
 * breadcrumb of the enclosing ones so a chunk still says where it came from.
 * Then GREEDILY PACK consecutive sections up to TARGET_CHARS -- without packing,
 * this repo's AGENT_README files yield dozens of 300-char fragments and the
 * chunk that ranks first rarely holds the whole answer.
 */
/**
 * A MARKDOWN TABLE ROW WITHOUT ITS PADDING.
 *
 * Prettier pads every row of a table to the width of its widest cell, so one long cell
 * turns every row into kilobytes of spaces. Measured 2026-09-23: the doc source was 37%
 * whitespace against ~15% for prose, and `docs/api.md`'s route table — one cell of about
 * a thousand characters — was stored as 55+ chunks, each ~98% spaces holding a single
 * row. The padding is presentation for a human reading the raw file; to a search index it
 * is noise that also splits the table apart. Only lines that are table rows are touched.
 */
export function tidyTableRow(line) {
  if (!/^\s*\|.*\|\s*$/.test(line)) return line;
  return line.replace(/ {2,}/g, " ").replace(/-{4,}/g, "---").trim();
}

export function chunkMarkdown(path, text) {
  const lines = text.split(/\r?\n/);
  const segments = [];
  const stack = [];
  let buf = [];
  let heading = null;

  const flushSegment = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (!body) return;
    segments.push({
      heading,
      crumb: stack.map((s) => s.text).join(" > "),
      anchorId: heading ? anchor(heading) : "",
      body,
    });
  };

  for (const line of lines) {
    const m = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
    if (m) {
      flushSegment();
      const depth = m[1].length;
      const text_ = m[2].replace(/\s*#+\s*$/, "");
      while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
      stack.push({ depth, text: text_ });
      heading = text_;
      continue;
    }
    buf.push(tidyTableRow(line));
  }
  flushSegment();

  // Oversized segments are sliced before packing, so HARD_MAX_CHARS holds for
  // every row regardless of how the source was written.
  const sized = [];
  for (const seg of segments) {
    for (const piece of hardSplit(seg.body)) sized.push({ ...seg, body: piece });
  }

  // Greedy pack. A chunk keeps the breadcrumb of its first segment, which is the
  // most specific heading a reader would look under.
  const packed = [];
  for (const seg of sized) {
    const last = packed[packed.length - 1];
    if (
      last &&
      last.body.length + seg.body.length + 2 <= TARGET_CHARS &&
      last.body.length < TARGET_CHARS
    ) {
      last.body += seg.heading ? `\n\n${seg.heading}\n${seg.body}` : `\n\n${seg.body}`;
      if (seg.heading && !last.covered.includes(seg.heading)) last.covered.push(seg.heading);
      continue;
    }
    packed.push({ ...seg, covered: seg.heading ? [seg.heading] : [] });
  }

  // A trailing scrap shorter than MIN_CHARS is folded back rather than stored.
  for (let i = packed.length - 1; i > 0; i--) {
    if (packed[i].body.length < MIN_CHARS) {
      packed[i - 1].body += `\n\n${packed[i].body}`;
      packed.splice(i, 1);
    }
  }

  /**
   * ...and a short FIRST chunk folds FORWARD, because the loop above stops before
   * index 0 and the filter further down then deletes it outright.
   *
   * A doc opening with a one-line lede above a long first section therefore lost
   * that line entirely — no warning, no `part` marker, exit 0. It is a very common
   * markdown shape, and the opening sentence is usually the highest-value line in
   * the file and exactly what a non-technical reader would search for. Reproduced
   * end to end; it happens to fire on none of the docs indexed today.
   */
  if (packed.length > 1 && packed[0].body.length < MIN_CHARS) {
    packed[1].body = `${packed[0].body}\n\n${packed[1].body}`;
    packed.shift();
  }

  /**
   * The FOLDER for a Next.js route, because every one of them is called `page.tsx`.
   *
   * All six legal pages produced titles starting "page.tsx > …" — a token shared by
   * all of them, carrying no meaning, in the field the ranker weights twice. The
   * directory is the name a person would use: "privacy-policy > 7. Data Retention".
   * Markdown files are unaffected; their own filename is already the name.
   */
  const pathParts = path.split("/");
  const fileName = pathParts.pop();
  const docName = /^(page|route|layout)\.tsx?$/.test(fileName ?? "")
    ? (pathParts.pop() ?? fileName)
    : fileName;

  /**
   * Title fed to retrieval. Built as filename + heading breadcrumb, with
   * consecutive repeats collapsed -- a doc whose H1 matches its filename
   * otherwise yields "CLAUDE.md > CLAUDE.md > Environment Variables", and that
   * redundancy dilutes the `word_similarity` term the ranker weights 2x.
   */
  const buildTitle = (crumb) => {
    const parts = [docName, ...(crumb ? crumb.split(" > ") : [])];
    const norm = (t) =>
      t
        .toLowerCase()
        .replace(/\.mdx?$/, "")
        .trim();
    return parts.filter((part, i) => i === 0 || norm(part) !== norm(parts[i - 1])).join(" > ");
  };

  const seen = new Map();
  return packed
    .filter((c) => c.body.length >= MIN_CHARS || packed.length === 1)
    .map((c) => {
      const base = `${path}#${slug(c.heading ?? "intro")}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return {
        source: "doc",
        source_id: n === 1 ? base : `${base}-${n}`,
        title: redactUrlSecrets(buildTitle(c.crumb)),
        url: `https://github.com/${REPO}/blob/main/${path}${c.anchorId ? `#${c.anchorId}` : ""}`,
        body: redactUrlSecrets(c.body),
        // A doc describes no period; null sorts last on the recency tie-break.
        period_end: null,
        meta: { path, heading: c.heading, part: n, covers: c.covered.slice(0, 12) },
      };
    });
}

/**
 * THE LEGAL PAGES, which are React components and therefore invisible to `*.md`.
 *
 * Six customer-facing pages — privacy policy, both sets of terms, the cookie policy,
 * the imprint and the digital-content terms — about 22 KB of the text we are legally
 * answerable for. Measured 2026-09-21: a sentence taken straight out of the privacy
 * policy ("Art. 6(1)(f) GDPR (legitimate interest)") appeared in ZERO chunks, so
 * "what is our legal basis for processing" and "what do our refund terms say" had no
 * source at all. For a company holding sexual-health data that is the document you
 * most need quoted rather than paraphrased.
 *
 * Converted to markdown and pushed through `chunkMarkdown` rather than given their own
 * chunker: the heading structure, the `path#slug` ids and the sweep all come for free,
 * and `## 7. Data Retention` becomes a section the way a markdown heading would.
 *
 * Read from the worktree, which is why this lives in the Action and not in a Vercel
 * function — a bundled function cannot read `app/**` off disk.
 */
const LEGAL_PAGES = [
  "app/privacy-policy/page.tsx",
  "app/terms-and-conditions/page.tsx",
  "app/terms-of-use/page.tsx",
  "app/cookies/page.tsx",
  "app/imprint/page.tsx",
  "app/digital-content-terms/page.tsx",
];

function collectDocs() {
  const files = git(["ls-files", "*.md"])
    .split("\n")
    .filter(Boolean)
    .filter((f) => !EXCLUDED_PREFIXES.some((p) => f.startsWith(p)));

  const rows = [];
  let readCount = 0;
  let skipped = 0;
  for (const f of files) {
    let text;
    try {
      text = fs.readFileSync(f, "utf8");
    } catch {
      // Listed in the index but absent from the worktree: a sparse checkout, or a
      // partial clone. Counted separately BECAUSE the log line is the only
      // diagnostic an operator sees, and printing `files.length` there reported
      // the full index count while a partial collection was under way — hiding
      // the very condition that trips the sweep guard.
      skipped += 1;
      continue;
    }
    readCount += 1;
    rows.push(...chunkMarkdown(f, text));
  }

  // The legal pages, converted to markdown and chunked by the same function.
  for (const f of LEGAL_PAGES) {
    let tsx;
    try {
      tsx = fs.readFileSync(f, "utf8");
    } catch {
      skipped += 1;
      continue;
    }
    const md = legalPageToMarkdown(tsx);
    // A page that yields almost nothing means the extraction broke, not that the page
    // is empty — say so rather than silently indexing a stub.
    if (md.length < 200) {
      console.warn(`${f}: extracted only ${md.length} characters — the JSX shape may have changed`);
      continue;
    }
    readCount += 1;
    rows.push(...chunkMarkdown(f, md));
  }
  if (skipped > 0) {
    console.warn(`${skipped} markdown file(s) are in the git index but missing from the worktree`);
  }
  // The legal pages are listed too, or the diagnostic below reports a NEGATIVE
  // count of unreadable files — which is how this line first announced the change.
  return { rows, fileCount: readCount, listedCount: files.length + LEGAL_PAGES.length };
}

/**
 * WHY THIS SCRIPT NO LONGER REWRITES THE WHOLE CORPUS ON EVERY PUSH.
 *
 * It used to upsert all doc and commit rows every run, stamping a fresh
 * `updated_at` so the sweep could delete whatever it had not touched. On
 * 2026-08-31 that was measured at 472 doc + 1,630 commit = 2,102 rows per push.
 *
 * `updated_at` is indexed (`idx_brain_chunk_source` is `btree (source, updated_at
 * DESC)`), so none of those could be a HOT update: each rewrote the heap row plus
 * its entries in a 42 MB GIN index, a 30 MB HNSW vector index and a 13 MB trigram
 * index. On a 400 MB-RAM Nano instance whose Disk IO budget Supabase had just warned
 * about, an active hour of pushing was the single largest write event on the database
 * that also serves the survey, the reports and checkout.
 *
 * Almost all of it was pointless: commit chunks are immutable once written, and docs
 * change a file or two at a time.
 *
 * The stamp cannot simply be dropped, because BOTH sweeps delete on
 * `updated_at < stampedAt` -- the note at the top of this file claiming commits are
 * never swept is wrong, `sweepStaleSource("commit", ...)` is called below. Skipping
 * unchanged rows under that predicate would mark every one of them an orphan. So the
 * sweep moves to the basis it should always have had: the set of ids this run
 * actually collected. That is strictly more precise than a timestamp, and it is
 * already fully known in memory.
 */
/**
 * Same majority rule the timestamp sweep uses: a mass id change (a docs
 * reorganisation renames most `path#slug` ids) and a broken collection are
 * indistinguishable from here, and stale rows are recoverable while deleted ones are
 * not. Extracted so --self-check can assert it without touching the database.
 */
function wouldRefuseSweep(orphanCount, storedCount) {
  return orphanCount > storedCount - orphanCount;
}

function contentHash(row) {
  return createHash("sha256")
    .update(`${row.title ?? ""}\u0000${row.body}`)
    .digest("hex")
    .slice(0, 16);
}

/** Stored `source_id -> meta.h` for one source, paged. Null on ANY failure. */
async function storedHashes(source) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const map = new Map();
  for (let offset = 0; offset < 200_000; offset += 1000) {
    const res = await fetch(
      `${url}/rest/v1/brain_chunk?select=source_id,meta&source=eq.${encodeURIComponent(source)}` +
        `&order=source_id.asc&limit=1000&offset=${offset}`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } }
    );
    // FAIL CLOSED. A null answer makes the caller upsert everything and sweep by
    // timestamp, i.e. exactly the old behaviour -- slow, but never destructive.
    if (!res.ok) return null;
    const batch = await res.json().catch(() => null);
    if (!Array.isArray(batch)) return null;
    for (const r of batch) if (r?.source_id) map.set(r.source_id, r.meta?.h ?? null);
    if (batch.length < 1000) break;
  }
  return map;
}

/**
 * Delete rows of `source` whose id this run did not collect. Replaces the
 * timestamp sweep. Orphans are normally zero, so the DELETE usually never runs.
 */
async function sweepMissingIds(source, keepIds, storedIds) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const orphans = [...storedIds].filter((id) => !keepIds.has(id));
  if (orphans.length === 0) return 0;
  // Same majority refusal as the timestamp sweep: a mass id change and a broken
  // collection look identical from here, and stale rows are recoverable while
  // deleted ones are not.
  if (wouldRefuseSweep(orphans.length, storedIds.size)) {
    console.warn(
      `refusing to sweep ${source}: would delete ${orphans.length} of ${storedIds.size}`
    );
    return 0;
  }
  let deleted = 0;
  for (let i = 0; i < orphans.length; i += 100) {
    const list = orphans
      .slice(i, i + 100)
      .map((id) => `"${id.replace(/"/g, '""')}"`)
      .join(",");
    const res = await fetch(
      `${url}/rest/v1/brain_chunk?source=eq.${encodeURIComponent(source)}` +
        `&source_id=in.(${encodeURIComponent(list)})`,
      {
        method: "DELETE",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Prefer: "return=representation",
        },
      }
    );
    if (!res.ok) {
      console.error(`sweep failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      process.exit(1);
    }
    const gone = await res.json().catch(() => []);
    deleted += Array.isArray(gone) ? gone.length : 0;
  }
  return deleted;
}

async function upsert(rows, stampedAt) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
    process.exit(1);
  }
  let written = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH).map((r) => ({ ...r, updated_at: stampedAt }));
    const res = await fetch(`${url}/rest/v1/brain_chunk?on_conflict=source,source_id`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(batch),
    });
    if (!res.ok) {
      console.error(`upsert failed (${res.status}): ${(await res.text()).slice(0, 500)}`);
      process.exit(1);
    }
    written += batch.length;
    process.stdout.write(`\r  upserted ${written}/${rows.length}`);
  }
  process.stdout.write("\n");
  return written;
}

/** Remove `doc` rows this run did not touch: deleted files, renamed headings. */
async function sweepStaleSource(source, stampedAt) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(
    `${url}/rest/v1/brain_chunk?source=eq.${encodeURIComponent(source)}&updated_at=lt.${encodeURIComponent(stampedAt)}`,
    {
      method: "DELETE",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "return=representation",
      },
    }
  );
  if (!res.ok) {
    console.error(`sweep failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  const deleted = await res.json().catch(() => []);
  return Array.isArray(deleted) ? deleted.length : 0;
}

// RUN FROM THE REPO ROOT, ALWAYS. `git ls-files "*.md"` is CWD-SCOPED and
// `readFileSync` resolves cwd-relative, so invoking this from a subdirectory
// collects a SUBSET of the docs — 39 files from `docs/` against 218 from the root —
// which then satisfies the `docRows.length > 0` sweep guard and deletes every doc
// chunk outside that subdirectory, CLAUDE.md and FILE_INDEX.md included. One line
// removes the entire class rather than guarding against it.
process.chdir(git(["rev-parse", "--show-toplevel"]).trim());

// COMMITS ARE NEVER SWEPT (see the note at the top of this file), and every commit
// chunk carries a `github.com/.../commit/<sha>` permalink. Ingesting from a
// feature branch therefore injects PERMANENT rows whose links die the moment the
// branch is squash-merged or deleted. The GitHub Action only runs on `main`; this
// guard is for a manual run, where the mistake is easy and irreversible.
/**
 * `--self-check` exercises the chunker on the shape that used to lose text, and
 * exits. It runs BEFORE any git or network work so it is safe from any branch.
 *
 * The bug: a doc opening with a short lede above a long first section had that
 * lede DELETED — the backward fold loop stops before index 0, and the filter then
 * dropped it. Silent, exit 0, no part marker.
 */
if (process.argv.includes("--self-check")) {
  // Authentication material must not survive into a chunk. This write path bypasses
  // `upsertChunks`, so it is the one place the shared guard cannot reach.
  for (const [input, mustChange] of [
    ["see https://www.loveiq.org/report/rpt_AbCd1234EfGh5678IjKl", true],
    ["join?invitation_token=abcdef1234567890", true],
    ["callback?token_hash=63bfcdb4aaaa1111&type=magiclink", true],
    ["the plan is full_report and the metric_key is signups", false],
    ["https://github.com/loveiqhq/loveiq/blob/main/docs/runbooks/SECURITY.md", false],
  ]) {
    const out = redactUrlSecrets(input);
    if ((out !== input) !== mustChange) {
      console.error(
        `self-check FAILED: redactUrlSecrets ${mustChange ? "missed" : "mangled"}: ${input}`
      );
      process.exit(1);
    }
  }
  const lede = "LoveIQ pays Stripe 2.9% plus 30 cents per sale.";
  const long = Array.from({ length: 45 }, () => "Filler about the checkout funnel.").join(" ");
  const chunks = chunkMarkdown("docs/PROBE.md", `${lede}\n\n## Details\n\n${long}\n`);
  const all = chunks.map((c) => c.body).join("\n");
  if (!all.includes(lede)) {
    console.error(`self-check FAILED: the opening line was dropped (${chunks.length} chunk(s))`);
    process.exit(1);
  }
  // A padded table must shed its padding, and a line that is not a table must not.
  const padded = `| Route${" ".repeat(900)}| Methods${" ".repeat(20)}|`;
  if (tidyTableRow(padded) !== "| Route | Methods |") {
    console.error(
      `self-check FAILED: table padding survived: ${tidyTableRow(padded).length} chars`
    );
    process.exit(1);
  }
  if (tidyTableRow("    indented   code") !== "    indented   code") {
    console.error("self-check FAILED: a non-table line was rewritten");
    process.exit(1);
  }
  // ...and the chunker must actually apply it, not merely have it.
  const tableDoc = chunkMarkdown(
    "docs/PROBE3.md",
    `## Routes\n\n| Route${" ".repeat(900)}| Methods |\n| ${"-".repeat(900)} | --- |\n| /api/x${" ".repeat(900)}| GET |\n`
  );
  if (tableDoc.some((c) => / {10,}|-{10,}/.test(c.body))) {
    console.error("self-check FAILED: chunkMarkdown kept a table's padding");
    process.exit(1);
  }
  // And a normal doc must still split rather than collapsing into one chunk.
  const many = chunkMarkdown(
    "docs/PROBE2.md",
    ["# A", long, "## B", long, "## C", long].join("\n\n")
  );
  if (many.length < 2) {
    console.error(`self-check FAILED: expected a multi-section doc to split, got ${many.length}`);
    process.exit(1);
  }
  // The content hash decides what gets rewritten, and rewriting is what exhausted
  // the disk IO budget. It must be stable for identical input and move for any change.
  const base = { title: "t", body: "b" };
  if (contentHash(base) !== contentHash({ title: "t", body: "b" })) {
    console.error("self-check FAILED: contentHash is not stable for identical input");
    process.exit(1);
  }
  for (const [label, row] of [
    ["body", { title: "t", body: "b2" }],
    ["title", { title: "t2", body: "b" }],
  ]) {
    if (contentHash(base) === contentHash(row)) {
      console.error(`self-check FAILED: contentHash ignored a changed ${label}`);
      process.exit(1);
    }
  }
  // A title/body boundary, so "ab"+"" and "a"+"b" cannot collide.
  if (contentHash({ title: "ab", body: "" }) === contentHash({ title: "a", body: "b" })) {
    console.error("self-check FAILED: contentHash has no field boundary");
    process.exit(1);
  }
  // And the sweep must refuse a majority deletion while allowing a normal one.
  if (wouldRefuseSweep(1, 473) || !wouldRefuseSweep(300, 473)) {
    console.error("self-check FAILED: the majority sweep guard is wrong");
    process.exit(1);
  }
  console.log(
    `self-check OK: opening line kept, doc split into ${many.length}, ` +
      `content hash stable and field-separated, majority sweep guard refuses`
  );
  process.exit(0);
}

const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
const onMain = branch === "main" || process.argv.includes("--allow-branch");
if (!onMain && !process.argv.includes("--dump-json") && !process.argv.includes("--dry-run")) {
  console.error(
    `refusing to ingest commits from branch "${branch}": their permalinks would die on merge.\n` +
      `Run from main, or pass --allow-branch if you accept that.`
  );
  process.exit(1);
}

const { rows: docRows, fileCount, listedCount } = collectDocs();

if (process.argv.includes("--dump-json")) {
  // Machine-readable dump for the audit harness, and for diffing what a future
  // change to the chunker actually alters.
  process.stdout.write(JSON.stringify([...docRows]));
  process.exit(0);
}

console.log(
  `docs:    ${fileCount} files -> ${docRows.length} chunks` +
    (fileCount === listedCount
      ? ""
      : ` (${listedCount - fileCount} of ${listedCount} listed files unreadable)`)
);

if (DRY_RUN) {
  const sample = docRows.slice(0, 4);
  console.log("\n--dry-run, sample rows:");
  for (const r of sample) {
    console.log(`\n[${r.source}] ${r.source_id}`);
    console.log(`  title: ${r.title}`);
    console.log(`  url:   ${r.url}`);
    console.log(`  meta:  ${JSON.stringify(r.meta)}`);
    console.log(`  body:  ${r.body.slice(0, 160).replace(/\n/g, " ")}...`);
  }
  const sizes = docRows.map((r) => r.body.length).sort((a, b) => a - b);
  if (sizes.length) {
    console.log(
      `\ndoc chunk chars: min ${sizes[0]} / median ${sizes[Math.floor(sizes.length / 2)]} / max ${sizes[sizes.length - 1]}`
    );
  }
  process.exit(0);
}

// Stamped once, before any write, so the sweep below can only ever delete rows
// that predate this run -- never a row a later batch of this same run wrote.
const stampedAt = new Date().toISOString();
// Content hash on every row, so the next run can tell what genuinely changed.
for (const r of [...docRows]) r.meta = { ...r.meta, h: contentHash(r) };

const storedDoc = await storedHashes("doc");
// Either both maps read cleanly or we fall back entirely to the old behaviour:
// upsert everything, sweep by timestamp. Slow, but never destructive.
const bySkipping = storedDoc !== null;

const allRows = [...docRows];
const toWrite = bySkipping
  ? allRows.filter((r) => {
      const stored = storedDoc.get(r.source_id);
      // undefined = row is new. null = stored before hashing existed, so rewrite
      // once to give it a hash. Otherwise only a real content change qualifies.
      return stored === undefined || stored !== r.meta.h;
    })
  : allRows;

if (bySkipping) {
  console.log(
    `unchanged: ${allRows.length - toWrite.length} of ${allRows.length} chunk(s) skipped ` +
      `(every write here rewrites four indexes, so this is the disk-IO win)`
  );
}
await upsert(toWrite, stampedAt);

// GUARDED BY THE DOC COUNT, NOT THE TOTAL. This sweep deletes `source=eq.doc`,
// but the write it follows is dominated by ~1500 commit rows — so a total-row
// guard is always satisfied and proves nothing about docs. Run from a directory
// where the glob finds no markdown (or after a bad `collectDocs`), this deleted
// every doc chunk in the corpus — 471 rows, a quarter of it — and exited 0.
// A SHALLOW CLONE IS NOT A SMALLER HISTORY, IT IS A LIE ABOUT HISTORY.
// `git clone --depth 1` yields ONE commit, which produces ~3 chunks — enough to
// satisfy a `> 0` guard — and the sweep would then delete the other ~1,448,
// 99.8% of the largest source, and exit 0. The CI workflow sets `fetch-depth: 0`,
// but nothing stopped a manual run.
const shallowAnswer = git(["rev-parse", "--is-shallow-repository"]).trim();

/**
 * Refuse to sweep when this run wrote far less than the source already holds.
 *
 * `wroteRows > 0` closes only the empty case, and the PARTIAL case is both more
 * likely and nearly as damaging: a truncated upstream, a sparse checkout, a failed
 * glob. Comparing against what is already stored turns "did we write anything"
 * into "did we write plausibly all of it".
 */
/**
 * The two guards that do NOT depend on how the sweep identifies orphans: did this run
 * collect anything at all, and is this a full clone. `safeToSweep` adds a
 * timestamp-based majority check on top; the id-set sweep does its own, because with
 * unchanged rows skipped, "rows older than this run's stamp" is no longer the same
 * question as "rows this run did not see".
 */
function sweepPreconditions(source, collected) {
  if (collected <= 0) {
    console.warn(`no ${source} chunks collected — refusing to sweep ${source}`);
    return false;
  }
  if (shallowAnswer !== "false") {
    console.warn(
      `cannot confirm a full clone (git said ${JSON.stringify(shallowAnswer)}) — refusing to sweep ${source}`
    );
    return false;
  }
  return true;
}

async function safeToSweep(source, wroteRows) {
  if (!sweepPreconditions(source, wroteRows)) return false;
  // `=== "false"` IS THE ONLY PERMISSIVE ANSWER for the shallow test, which is why it
  // lives in sweepPreconditions above: `git rev-parse` echoes an unrecognised flag and
  // exits 0, so the old `=== "true"` test read as "not shallow" on git < 2.15 and
  // failed open on exactly the machines least likely to have new git.

  // HOW MANY ROWS WOULD THIS SWEEP ACTUALLY DELETE? Asked with the same predicate
  // as the DELETE, so after the upsert it counts precisely the orphans.
  const wouldDelete = await countChunks(source, stampedAt);
  const total = await countChunks(source, null);

  // FAIL CLOSED. The previous version read the count without checking `res.ok`,
  // so a 503, a missing Content-Range, or PostgREST answering `0-0/*` all became
  // `existing = 0`, which the code then read as "first ever run, nothing to
  // protect" and swept everything. Measured: 1,448 rows deleted, exit 0, not one
  // warning — output indistinguishable from a healthy run. A failed DELETE here
  // is fatal; a failed SAFETY CHECK was "proceed". That asymmetry was the bug.
  if (wouldDelete === null || total === null) {
    console.warn(`could not count existing ${source} chunks — refusing to sweep ${source}`);
    return false;
  }
  if (wouldDelete === 0) return true;

  const keeps = total - wouldDelete;
  if (wouldDelete > keeps) {
    // Counts alone cannot tell a legitimate mass rename (every `source_id` is
    // `path#slug`, so a docs reorganisation genuinely changes most ids) from a
    // broken collection. Both look like "most rows are now orphans". So this
    // refuses and says so loudly rather than guessing: stale rows are recoverable,
    // deleted ones are not. `--allow-large-sweep` is the deliberate override.
    if (!process.argv.includes("--allow-large-sweep")) {
      console.warn(
        `refusing to sweep ${source}: it would delete ${wouldDelete} rows and keep only ${keeps}. ` +
          `That is either a mass id change or a broken collection, and counts cannot tell them apart. ` +
          `Re-run with --allow-large-sweep if the deletion is intended.`
      );
      return false;
    }
    console.warn(`--allow-large-sweep: proceeding to delete ${wouldDelete} ${source} rows`);
  }
  return true;
}

/** Rows for a source, optionally only those older than `before`. Null on any
 *  failure, so the caller can refuse rather than assume zero. */
async function countChunks(source, before) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const filter = before ? `&updated_at=lt.${encodeURIComponent(before)}` : "";
  try {
    const res = await fetch(
      `${url}/rest/v1/brain_chunk?select=id&source=eq.${encodeURIComponent(source)}${filter}`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Prefer: "count=exact",
          Range: "0-0",
        },
      }
    );
    if (!res.ok) return null;
    const raw = res.headers.get("content-range")?.split("/")[1];
    if (!raw || raw === "*") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

async function sweepSource(source, rows, stored) {
  // With rows skipped, "older than this run's stamp" no longer means "not seen this
  // run", so the timestamp sweep would call almost everything an orphan. The id set
  // is what the sweep always actually meant.
  if (bySkipping) {
    if (!sweepPreconditions(source, rows.length)) return 0;
    return await sweepMissingIds(
      source,
      new Set(rows.map((r) => r.source_id)),
      new Set(stored.keys())
    );
  }
  return (await safeToSweep(source, rows.length)) ? await sweepStaleSource(source, stampedAt) : 0;
}

const sweptDocs = await sweepSource("doc", docRows, storedDoc);
console.log(`swept ${sweptDocs} stale doc chunk(s)`);
