/**
 * The nightly scout (GitHub Actions, brain-daily.yml job "brain-funding", through
 * app/api/cron/brain-funding): collect leads, refresh the plans write-up once a week, write first
 * drafts for the grants a person marked "Drafting" (runDrafts), run the research passes, and write
 * what they verified into funding_opportunity. It never touches Ajna's columns and never publishes:
 * the hourly sync (sync.ts) puts the result in the Sheet and Notion.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cliBinary, cliEnv, runClaude, type LlmResult } from "@features/brain/server/llm";
import { brainMcpUrl } from "@features/brain/server/night-shift";
import { loadPeople } from "@features/brain/server/people";
import { supabaseFetch } from "@features/admin/server/supabase";
import logger from "@shared/observability/logger";

import { recordNotice } from "@features/brain/server/notice";

import { effectiveStatus, matchExisting, mergeFinding, urlKey } from "../logic/merge";
import {
  asPlans,
  AUDIT_AREAS,
  auditPrompt,
  berlinDay,
  cellPrompt,
  cellsFor,
  checkPrompt,
  COMPANY_PROFILE,
  DEFAULT_LINES,
  isCanary,
  newOnly,
  parsePlans,
  parseScoutOutput,
  pickCells,
  parseSame,
  plansPrompt,
  samePrompt,
  withFacts,
  plansStale,
  PLANS_TOOLS,
  rowsToRecheck,
  type Cell,
  type Decision,
  type Plans,
  type ScoutOutput,
} from "../logic/scout";
import {
  isPublicWebUrl,
  isRuledOut,
  untouchedByAjna,
  type Finding,
  type OpportunityRow,
} from "../logic/types";
import {
  parseReview,
  REVIEW_BATCH,
  REVIEW_PER_NIGHT,
  reviewPatch,
  reviewPrompt,
  rowsToReview,
} from "../logic/review";
import { collectLeads, readPage } from "./collect";
import {
  draftPage,
  draftPrompt,
  DRAFTS_PER_NIGHT,
  factIds,
  factsPrompt,
  grantsToDraft,
  parseFacts,
  provenFacts,
  type CallPage,
  type Fact,
} from "../logic/draft";
import { resultsLine, unlockMap } from "../logic/insights";
import {
  followedRows,
  outcomePatch,
  outcomesPrompt,
  parseOutcomes,
  relevantEmails,
} from "../logic/outcomes";
import { dueForCheck, manualItems } from "../logic/manual";
import {
  addCells,
  addSources,
  finishRun,
  insertRow,
  loadCells,
  loadManual,
  loadRows,
  loadSources,
  loadWatch,
  markCellSearched,
  patchRow,
  patchSource,
  saveWatch,
  startRun,
  type CellRow,
  type SourceRow,
  type WatchRow,
  loadMail,
  loadRecords,
  saveDraft,
} from "./store";

const MIN = 60_000;
/** Per research pass. */
export const PASS_TIMEOUT_MS = 15 * MIN;
const PLANS_TIMEOUT_MS = 8 * MIN;
/** Grid passes a night, two cells each (Eman, 29 Nov 2026: use the headroom; still Sonnet). */
const CELL_PASSES = 6;
const CELLS_PER_PASS = 2;
/** One batch of the relevance review: no tools, one answer. */
const REVIEW_TIMEOUT_MS = 6 * MIN;
/** One draft of an application, both of a night side by side: a long form is a long answer. */
const DRAFT_TIMEOUT_MS = 10 * MIN;
/** The whole night, for the stall watch: collect + context step + drafts + check + grid + review. */
// The drafts read our records first, like the context step. Passes: the check, the grid passes and
// the newsletters; then the review and the replies.
export const SCOUT_BUDGET_SEC =
  (8 * MIN +
    2 * PLANS_TIMEOUT_MS +
    DRAFT_TIMEOUT_MS +
    (2 + CELL_PASSES) * PASS_TIMEOUT_MS +
    2 * REVIEW_TIMEOUT_MS) /
  1000;
/** The monthly audit: its areas three at a time, each up to 20 minutes. */
const AUDIT_PASS_MS = 20 * MIN;
const AUDIT_PARALLEL = 3;
// The areas three at a time, then the pass that drops finds we already have.
export const AUDIT_BUDGET_SEC =
  (5 * MIN + Math.ceil(AUDIT_AREAS.length / AUDIT_PARALLEL) * AUDIT_PASS_MS + 6 * MIN) / 1000;
const MAX_LEADS = 60;
/** Unattended work runs on Sonnet, never Opus (Eman, 28 Nov 2026). */
export const SCOUT_MODEL = "sonnet";
const MAX_RECHECK = 30;

/** Built-in tools the web passes get: the web and nothing else (no shell, no files, no Jarvis). */
const webArgs = (maxTurns: number) => [
  "-p",
  "--output-format",
  "json",
  "--model",
  SCOUT_MODEL,
  "--tools",
  "WebSearch,WebFetch",
  "--allowedTools",
  "WebSearch,WebFetch",
  "--strict-mcp-config",
  "--permission-mode",
  "dontAsk",
  "--max-turns",
  String(maxTurns),
  "--setting-sources",
  "project",
  "--disable-slash-commands",
  "--no-session-persistence",
];

async function inEmptyDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "funding-scout-"));
  try {
    return await work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function webPass(
  prompt: string,
  maxTurns: number,
  timeoutMs = PASS_TIMEOUT_MS
): Promise<LlmResult> {
  const binary = cliBinary();
  if (!binary)
    return Promise.resolve({
      ok: false,
      reason: "unconfigured",
      detail: "BRAIN_LLM_CLI is not set",
    });
  return inEmptyDir((dir) =>
    runClaude(binary, webArgs(maxTurns), prompt, timeoutMs, dir, cliEnv(process.env))
  );
}

/** The relevance review and the drafts: no tool at all (no web, no files, no Jarvis), one answer. */
function textPass(prompt: string, timeoutMs = REVIEW_TIMEOUT_MS): Promise<LlmResult> {
  const binary = cliBinary();
  if (!binary)
    return Promise.resolve({
      ok: false,
      reason: "unconfigured",
      detail: "BRAIN_LLM_CLI is not set",
    });
  const args = [
    "-p",
    "--output-format",
    "json",
    "--model",
    SCOUT_MODEL,
    "--tools",
    "",
    "--strict-mcp-config",
    "--permission-mode",
    "dontAsk",
    "--max-turns",
    "2",
    "--setting-sources",
    "project",
    "--disable-slash-commands",
    "--no-session-persistence",
  ];
  return inEmptyDir((dir) => runClaude(binary, args, prompt, timeoutMs, dir, cliEnv(process.env)));
}

/** The plans step and the facts for drafts: Jarvis's read tools over MCP, no built-in tool, no web. */
function plansPass(prompt: string, maxTurns = 25): Promise<LlmResult> {
  const binary = cliBinary();
  const token = process.env.LOVEIQ_MCP_TOKEN?.trim();
  if (!binary || !token) {
    return Promise.resolve({
      ok: false,
      reason: "unconfigured",
      detail: "BRAIN_LLM_CLI or LOVEIQ_MCP_TOKEN is not set",
    });
  }
  return inEmptyDir((dir) => {
    const config = join(dir, "mcp.json");
    writeFileSync(
      config,
      JSON.stringify({
        mcpServers: {
          brain: {
            type: "http",
            url: brainMcpUrl(),
            headers: { Authorization: `Bearer ${token}`, "x-loveiq-mcp-client": "funding-radar" },
          },
        },
      }),
      { mode: 0o600 }
    );
    const args = [
      "-p",
      "--output-format",
      "json",
      "--model",
      SCOUT_MODEL,
      "--tools",
      "",
      "--mcp-config",
      config,
      "--strict-mcp-config",
      "--allowedTools",
      PLANS_TOOLS.map((t) => `mcp__brain__${t}`).join(","),
      "--permission-mode",
      "dontAsk",
      "--max-turns",
      String(maxTurns),
      "--setting-sources",
      "project",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    return runClaude(binary, args, prompt, PLANS_TIMEOUT_MS, dir, cliEnv(process.env));
  });
}

/** The last plans write-up, kept in the scout run that made it. */
async function latestPlans(): Promise<Plans | null> {
  const res = await supabaseFetch(
    "/rest/v1/funding_run?select=counts&kind=eq.scout&counts->writeup=not.is.null&order=id.desc&limit=1"
  );
  if (!res.ok) return null;
  const [row] = (await res.json()) as { counts?: { writeup?: unknown } }[];
  return asPlans(row?.counts?.writeup);
}

/** A verified finding into the table; Ajna's columns are never part of the write. */
async function apply(
  rows: OpportunityRow[],
  findings: readonly Finding[],
  now: Date,
  via: string
): Promise<{ added: number; updated: number; changed: number; failed: number }> {
  const out = { added: 0, updated: 0, changed: 0, failed: 0 };
  for (const f of findings) {
    try {
      const existing = matchExisting(f, rows);
      const { patch, changes, isNew } = mergeFinding(existing, f, now, via);
      // Fit 0 is "nothing for us": kept so nobody checks it again, never shown, unless Ajna
      // has given it a status of her own.
      // (A page the radar made is not hers: only her status or her edits count.)
      const untouched = !existing || untouchedByAjna(existing);
      const active = !(f.fit_score === 0 && untouched);
      if (isNew) {
        await insertRow({ ...patch, active });
        rows.push({ ...(patch as unknown as OpportunityRow), active, change_log: [] });
        out.added++;
      } else {
        if (existing!.active !== active) patch.active = active;
        await patchRow(existing!.id, patch);
        Object.assign(existing!, patch);
        out.updated++;
        if (changes.length) out.changed++;
      }
    } catch (err) {
      out.failed++;
      logger.warn({ err: String(err), id: f.id }, "funding scout: a finding was not written");
    }
  }
  return out;
}

export interface ScoutResult {
  ok: boolean;
  limited: boolean;
  counts: Record<string, unknown>;
  error: string | null;
}

const profileNow = () => process.env.FUNDING_COMPANY_PROFILE?.trim() || COMPANY_PROFILE;

/** Ajna's decisions for the context step (it has no web, so her notes stay inside). */
const decisionsOf = (rows: readonly OpportunityRow[]): Decision[] =>
  rows
    .filter((r) => r.ajna_status && r.ajna_status !== "New" && r.ajna_status !== "Not started")
    .sort(
      (a, b) =>
        Date.parse(b.human_updated_at ?? b.first_seen_at) -
        Date.parse(a.human_updated_at ?? a.first_seen_at)
    )
    .slice(0, 60)
    .map((r) => ({
      name: r.name,
      status: r.ajna_status!,
      notes: r.notes ? r.notes.slice(0, 300) : null,
    }));

/** Refresh the write-up when it is a week old or Ajna has decided three things since. */
async function contextStep(
  rows: readonly OpportunityRow[],
  now: Date,
  counts: Record<string, unknown>
) {
  let plans = await latestPlans();
  const since = plans
    ? rows.filter(
        (r) => r.human_updated_at && Date.parse(r.human_updated_at) > Date.parse(plans!.at)
      ).length
    : 0;
  let limited = false;
  if (plansStale(plans, now, since)) {
    const res = await plansPass(plansPrompt(now, decisionsOf(rows), profileNow()));
    if (res.ok) {
      try {
        plans = parsePlans(res.text, now);
        // "writeup", not "plans": the passes report their own counts under their names.
        counts.writeup = plans;
      } catch (err) {
        counts.plans_error = String(err).slice(0, 200);
      }
    } else {
      counts.plans_error = `${res.reason}: ${res.detail ?? ""}`.slice(0, 200);
      limited = res.reason === "rate_limited";
    }
  }
  return { plans, limited };
}

/** Sources the agent found worth re-reading every night. */
async function keepSources(found: ScoutOutput["sources"], by: string) {
  await addSources(
    found
      .filter((s) => isPublicWebUrl(s.url))
      .map((s) => ({
        url: s.url,
        kind: s.kind,
        geo: null,
        area: s.area ?? null,
        language: null,
        sender: null,
        added_by: by,
      }))
  ).catch((err) => logger.warn({ err: String(err) }, "funding scout: sources not saved"));
}

const dismissals = (parsed: ScoutOutput, at: string): WatchRow[] =>
  parsed.dismissed.map((d) => ({
    url: d.url,
    opportunity_id: null,
    content_hash: null,
    last_fetched_at: at,
    last_changed_at: null,
    last_status: null,
    title: d.title ?? null,
    dismissed_reason: d.reason,
  }));

export async function runScout(now: Date = new Date()): Promise<ScoutResult> {
  const runId = await startRun("scout");
  const counts: Record<string, unknown> = {};
  let limited = false;
  let error: string | null = null;
  let passesOk = 0;
  const at = now.toISOString();
  try {
    const rows = await loadRows();
    const watch = await loadWatch();
    const sources = await loadSources();

    // 1. Leads, before any model: the EU portal, the Förderdatenbank, changed pages, funders'
    //    own feeds and listing pages, and funder newsletters in hr@.
    const collected = await collectLeads(rows, watch, now, { sources });
    await saveWatch(collected.watch);
    Object.assign(counts, collected.counts);
    if (collected.errors.length) counts.collect_errors = collected.errors.slice(0, 10);

    // 2. What we do and plan, our tools, and what Ajna's decisions teach (Jarvis, no web).
    const context = await contextStep(rows, now, counts);
    const plans = context.plans;
    limited = context.limited;

    // 3. First drafts for the grants a person marked, before the research: these have deadlines,
    //    and the night's allowance can run out later.
    const drafts = await runDrafts(now, rows);
    counts.drafts = drafts;

    // 4. The coverage grid: every line of business in every place, stalest first.
    const lines = plans?.lines?.length ? plans.lines : DEFAULT_LINES;
    const grid = cellsFor(lines);
    let cellRows = await loadCells();
    const missing = grid.filter((c) => !cellRows.some((r) => r.key === c.key));
    if (missing.length) {
      await addCells(missing);
      cellRows = await loadCells();
    }
    const searched = new Map(cellRows.map((r) => [r.key, r.last_searched_at]));
    const tonight = pickCells(grid, searched, CELL_PASSES * CELLS_PER_PASS);

    // 5. The research passes: the night's leads and re-checks, then the grid.
    // Newsletters are email anyone could send under a funder's name, so they get a pass of their
    // own with only the general profile: no private facts, no plans, no Ajna's lessons.
    const letters = collected.leads.filter((l) => l.source === "newsletter");
    const fresh = collected.leads
      .filter((l) => !l.knownId && l.source !== "newsletter")
      .sort(
        (a, b) =>
          (a.deadline ? Date.parse(a.deadline) : Infinity) -
          (b.deadline ? Date.parse(b.deadline) : Infinity)
      )
      .slice(0, MAX_LEADS);
    const changedPages = collected.leads.filter((l) => l.knownId);
    const recheck = [
      ...changedPages.map((l) => ({ id: l.knownId!, name: l.title, url: l.url, why: l.note })),
      ...rowsToRecheck(rows, now, MAX_RECHECK).filter(
        (r) => !changedPages.some((l) => l.knownId === r.id)
      ),
    ].slice(0, MAX_RECHECK);
    counts.leads_checked = fresh.length;

    // A feed or listing link counts as read only once a pass has it; the rest wait for tomorrow.
    const taken = new Map<string, string[]>();
    for (const l of fresh)
      if (l.from) taken.set(l.from, [...(taken.get(l.from) ?? []), urlKey(l.url) ?? l.url]);
    for (const u of collected.sourceUpdates) {
      const keys = taken.get(u.url) ?? [];
      const src = sources.find((x) => x.url === u.url);
      const patch = keys.length
        ? {
            ...u.patch,
            seen: [...new Set([...keys, ...(u.patch.seen ?? src?.seen ?? [])])].slice(0, 600),
            items_found: (src?.items_found ?? 0) + keys.length,
            last_found_at: at,
          }
        : u.patch;
      await patchSource(u.url, patch).catch(() => {});
    }
    counts.rechecked = recheck.length;

    // The exact profile (where each founder lives, ages) is a secret; the code holds the general
    // one. Both, and the write-up, reach agents that browse hostile pages, so they stay at the
    // level a grant application discloses anyway: no names, numbers or customer data.
    // The written profile only: facts read from internal records never reach a pass with the
    // web, where a page could talk the agent into sending them somewhere (security review,
    // 29 Nov 2026). Tonight's review, which has no tools at all, re-judges new rows with them.
    const profile = profileNow();
    const passes: { kind: string; prompt: () => string; turns: number; cells?: Cell[] }[] = [];
    if (fresh.length || recheck.length) {
      passes.push({
        kind: "check",
        prompt: () => checkPrompt(fresh, recheck, rows, now, plans, profile),
        turns: 90,
      });
    }
    if (letters.length) {
      passes.push({
        kind: "newsletters",
        // No radar list either: the pass may only add what we do not have (newOnly below).
        prompt: () => checkPrompt(letters, [], [], now, null, COMPANY_PROFILE),
        turns: 50,
      });
    }
    for (let i = 0; i < tonight.length; i += CELLS_PER_PASS) {
      const cells = tonight.slice(i, i + CELLS_PER_PASS);
      passes.push({
        kind: `grid${i / CELLS_PER_PASS + 1}`,
        prompt: () => cellPrompt(cells, lines, rows, now, plans, profile),
        turns: 70,
        cells,
      });
    }

    for (const pass of passes) {
      if (limited) {
        counts[`${pass.kind}_skipped`] = "rate_limited";
        continue;
      }
      const res = await webPass(pass.prompt(), pass.turns);
      if (!res.ok) {
        counts[`${pass.kind}_error`] = `${res.reason}: ${res.detail ?? ""}`.slice(0, 200);
        if (res.reason === "rate_limited") limited = true;
        continue;
      }
      let parsed: ScoutOutput;
      try {
        parsed = parseScoutOutput(res.text);
      } catch (err) {
        counts[`${pass.kind}_error`] = String(err).slice(0, 200);
        continue;
      }
      passesOk++;
      const untrusted = pass.kind === "newsletters";
      const written = await apply(
        rows,
        untrusted ? newOnly(parsed.findings, rows) : parsed.findings,
        now,
        `scout:${pass.kind}`
      );
      counts[pass.kind] = {
        ...written,
        rejected: parsed.rejected.length,
        dismissed: parsed.dismissed.length,
        sources: parsed.sources.length,
        ...(pass.cells ? { cells: pass.cells.map((c) => c.key) } : {}),
      };
      if (parsed.rejected.length) counts[`${pass.kind}_rejected`] = parsed.rejected.slice(0, 5);
      // A dismissal never comes from an untrusted pass, and never overwrites the watch of a
      // programme we track (that would stop its page being re-read).
      if (!untrusted) {
        const tracked = new Set([
          ...watch.filter((w) => w.opportunity_id).map((w) => w.url),
          ...rows.flatMap((r) => [r.source_url, r.apply_url].filter((u): u is string => !!u)),
        ]);
        await saveWatch(
          dismissals(parsed, at).filter(
            (w) => !w.url.startsWith("newsletter:") && !tracked.has(w.url)
          )
        );
      }
      if (!untrusted) await keepSources(parsed.sources, "agent");
      if (pass.kind === "newsletters" && collected.newsletterKeys.length) {
        // Read: never offered again, whatever the agent made of them.
        await saveWatch(
          collected.newsletterKeys.map((url): WatchRow => ({
            url,
            opportunity_id: null,
            content_hash: null,
            last_fetched_at: at,
            last_changed_at: null,
            last_status: null,
            title: null,
            dismissed_reason: "newsletter read",
          }))
        );
      }
      for (const c of pass.cells ?? []) {
        const row = cellRows.find((r) => r.key === c.key);
        if (row) await markCellSearched(row, written.added, at).catch(() => {});
      }
    }

    // 6. The relevance review: tonight's slice of the list (rows never reviewed first, so tonight's
    //    new ones), re-judged against the company facts and what changed in them since.
    counts.review = await runReview(
      now,
      rowsToReview(rows, REVIEW_PER_NIGHT),
      withFacts(profileNow(), plans)
    ).catch((err) => ({
      error: String(err).slice(0, 200),
    }));

    // 7. Funders' replies in the team's mail: Ajna's status moves forward, her email tells her.
    counts.replies = await runReplies(now, rows).catch((err) => ({
      error: String(err).slice(0, 200),
    }));

    // 8. Mondays: the week's coverage, as a Jarvis notice.
    if (
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "short" }).format(
        now
      ) === "Mon"
    ) {
      await weeklyReport(now, counts).catch((err) =>
        logger.warn({ err: String(err) }, "funding: weekly report failed")
      );
    }

    if (!passesOk) error = limited ? "rate_limited" : "no research pass finished";
    else if (drafts.failed.length)
      error = `grant drafts: ${drafts.written} written, ${drafts.failed.length} failed (${drafts.failed.join("; ")})`;
    return { ok: !error, limited, counts, error };
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "funding scout failed");
    return { ok: false, limited, counts, error };
  } finally {
    await finishRun(runId, error === null, counts, error ?? undefined).catch(() => {});
  }
}

/** A step whose own error can quote a record or a page: the run's log is public, so only `what`. */
async function step<T>(what: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch {
    throw new Error(what);
  }
}

async function answerOf(what: string, pass: () => Promise<LlmResult>): Promise<string> {
  const res = await step(`${what} pass failed`, pass);
  if (!res.ok) throw new Error(`${what} pass: ${res.reason}`);
  return res.text;
}

/** What a night of drafts works with. The tests pass stand-ins, the dry run its own `save`. */
export const DRAFT_IO = {
  // A search and a read for each subject: more turns than the plans step, the same clock.
  facts: (prompt: string) => plansPass(prompt, 40),
  write: (prompt: string) => textPass(prompt, DRAFT_TIMEOUT_MS),
  readPage,
  records: loadRecords,
  people: loadPeople,
  save: saveDraft,
};
type DraftIo = typeof DRAFT_IO;

/** What we may say about ourselves tonight: read by a pass without the web, proven by our code. */
async function factsAboutUs(
  now: Date,
  rows: readonly OpportunityRow[],
  io: DraftIo
): Promise<Fact[]> {
  const text = await answerOf("the facts", () => io.facts(factsPrompt(now)));
  const claims = await step("the facts were not usable", () => parseFacts(text, rows));
  const records = await step("our records could not be read", () => io.records(factIds(claims)));
  const people = await step("the people list could not be read", io.people);
  if (!people) throw new Error("the people list could not be read");
  // Every way a colleague is written, and each part of the full name on its own.
  const names = [...people]
    .filter(([, p]) => p.kind === "person")
    .flatMap(([alias, p]) => [alias, ...p.canonical.split(/\s+/)])
    .filter((n) => n.length > 2);
  const facts = provenFacts(claims, records, names);
  if (!facts.length) throw new Error("no fact could be proven");
  return facts;
}

/**
 * First drafts of the applications a person marked as "we're applying" (logic/draft.ts), at most
 * two a night. The pass that reads our records has no web and never sees a funder's word; the pass
 * that reads the funder's page has no tool at all. Our code proves the facts, builds the page and
 * saves it, and the hourly sync puts it on that grant's page. What fails comes up again tomorrow.
 */
export async function runDrafts(
  now: Date,
  rows: readonly OpportunityRow[],
  io: DraftIo = DRAFT_IO
): Promise<{ due: number; written: number; failed: string[] }> {
  const due = grantsToDraft(rows, now);
  const tonight = due.slice(0, DRAFTS_PER_NIGHT);
  if (!tonight.length) return { due: 0, written: 0, failed: [] };
  // Before a model is paid for: without the columns (20261225014500_funding_draft) nothing is kept.
  if (tonight[0]!.draft === undefined)
    return { due: due.length, written: 0, failed: ["the draft columns are missing"] };
  const facts = factsAboutUs(now, rows, io);
  const done = await Promise.allSettled(
    tonight.map(async (r) => {
      const known = await facts;
      const urls = [...new Set([r.source_url, r.apply_url])].filter((u): u is string => !!u);
      const pages = (
        await Promise.all(urls.map(async (url) => ({ url, text: await io.readPage(url) })))
      ).filter((p): p is CallPage => p.text !== null);
      const text = await answerOf("the draft", () => io.write(draftPrompt(r, known, pages, now)));
      const blocks = await step("the draft was not usable", () =>
        draftPage(r, text, known, pages, now)
      );
      await step("the draft was not saved", () => io.save(r.id, blocks));
    })
  );
  const failed = done.flatMap((d) =>
    d.status === "rejected" ? [(d.reason as Error).message] : []
  );
  return { due: due.length, written: done.length - failed.length, failed };
}

/**
 * Re-judge rows against today's company facts, without the web (Eman, 29 Nov 2026): what none
 * of us can apply to moves to the Ruled out tab. Two batches side by side.
 */
export async function runReview(
  now: Date,
  rows: OpportunityRow[],
  profile: string = profileNow()
): Promise<{ reviewed: number; changed: number; ruled_out: number; failed: number }> {
  const out = { reviewed: 0, changed: 0, ruled_out: 0, failed: 0 };
  const batches: OpportunityRow[][] = [];
  for (let i = 0; i < rows.length; i += REVIEW_BATCH) batches.push(rows.slice(i, i + REVIEW_BATCH));
  await inBatches(batches, 2, async (batch) => {
    const res = await textPass(reviewPrompt(batch, profile, now));
    let verdicts;
    try {
      if (!res.ok) throw new Error(res.reason);
      verdicts = parseReview(res.text, new Set(batch.map((r) => r.id)));
    } catch (err) {
      out.failed++;
      logger.warn({ err: String(err) }, "funding review: a batch failed");
      return;
    }
    for (const v of verdicts) {
      const r = batch.find((x) => x.id === v.id)!;
      const wasOut = isRuledOut(r);
      const patch = reviewPatch(r, v, now);
      try {
        await patchRow(r.id, patch as Record<string, unknown>);
      } catch (err) {
        out.failed++;
        logger.warn({ err: String(err), id: r.id }, "funding review: a row was not written");
        continue;
      }
      Object.assign(r, patch);
      out.reviewed++;
      if (Object.keys(patch).length > 1) out.changed++;
      if (!wasOut && isRuledOut(r)) out.ruled_out++;
    }
  });
  return out;
}

/**
 * Funders' replies (Eman, 29 Nov 2026): the last four days of the team's mail in Jarvis, the
 * emails naming a programme Ajna works on, read by a pass with no tools. A status moves forward
 * only, and only on a sentence really in the email.
 */
export async function runReplies(
  now: Date,
  rows: OpportunityRow[]
): Promise<{ emails: number; changed: number; failed?: string }> {
  const followed = followedRows(rows);
  if (!followed.length) return { emails: 0, changed: 0 };
  const mail = await loadMail(new Date(now.getTime() - 4 * 86_400_000).toISOString());
  const emails = relevantEmails(mail, followed);
  if (!emails.length) return { emails: 0, changed: 0 };
  const res = await textPass(outcomesPrompt(emails, followed, now));
  if (!res.ok) return { emails: emails.length, changed: 0, failed: res.reason };
  let changed = 0;
  for (const o of parseOutcomes(res.text, emails)) {
    const r = rows.find((x) => x.id === o.application);
    const patch = r ? outcomePatch(r, o, now) : null;
    if (!r || !patch) continue;
    await patchRow(r.id, patch as Record<string, unknown>);
    Object.assign(r, patch);
    changed++;
  }
  return { emails: emails.length, changed };
}

/** The last recall audit's result, for the weekly report. */
async function latestAudit(): Promise<{ at: string; counts: Record<string, number> } | null> {
  const res = await supabaseFetch(
    "/rest/v1/funding_run?select=started_at,counts&kind=eq.audit&ok=eq.true&order=id.desc&limit=1"
  );
  if (!res.ok) return null;
  const [row] = (await res.json()) as { started_at: string; counts: Record<string, number> }[];
  return row ? { at: row.started_at, counts: row.counts } : null;
}

/**
 * The week in one notice (Mondays): how much of the grid was searched, which sources answered,
 * what was found and how, the last audit's miss rate, and any programme we must not lose that
 * went quiet.
 */
async function weeklyReport(now: Date, tonight: Record<string, unknown>) {
  const day = 86_400_000;
  const [rows, cells, sources, watch, audit, kept] = await Promise.all([
    loadRows(),
    loadCells(),
    loadSources(),
    loadWatch(),
    latestAudit(),
    loadManual(),
  ]);
  const recent = (iso: string | null, days: number) =>
    iso != null && now.getTime() - Date.parse(iso) <= days * day;
  const covered = cells.filter((c) => recent(c.last_searched_at, 14)).length;
  const stalest = [...cells]
    .sort(
      (a, b) =>
        (a.last_searched_at ? Date.parse(a.last_searched_at) : 0) -
        (b.last_searched_at ? Date.parse(b.last_searched_at) : 0)
    )
    .slice(0, 3);
  const failing = sources.filter((s) => s.active && s.kind !== "newsletter" && s.last_error);
  const newRows = rows.filter((r) => recent(r.first_seen_at, 7));
  const byWay = newRows.reduce<Record<string, number>>(
    (m, r) => (
      (m[(r.discovered_via ?? "?").split(":")[0]!] =
        (m[(r.discovered_via ?? "?").split(":")[0]!] ?? 0) + 1),
      m
    ),
    {}
  );
  const pageGone = new Set(
    watch.filter((w) => (w.last_status ?? 200) >= 400).map((w) => w.opportunity_id)
  );
  const canaries = rows.filter(isCanary);
  const quiet = canaries.filter(
    (r) =>
      pageGone.has(r.id) || !recent(r.last_checked_at, 35) || effectiveStatus(r, now) === "closed"
  );
  const pct = cells.length ? Math.round((covered / cells.length) * 100) : 0;
  const byHand = manualItems(
    sources,
    watch,
    rows,
    new Map(kept.map((k) => [k.url, { checked_on: k.checked_on, note: k.note }]))
  );
  const byHandDue = dueForCheck(byHand, now).length;
  await recordNotice({
    kind: "funding-radar",
    headline: `Funding radar this week: ${newRows.length} new, ${pct}% of the grid searched in 14 days${audit ? `, last audit missed ${audit.counts.missed ?? 0} of ${audit.counts.found ?? 0}` : ""}`,
    detail: [
      `Grid: ${covered} of ${cells.length} cells searched in the last 14 days. Longest unsearched: ${stalest.map((c) => c.key).join(", ") || "none"}.`,
      `New this week: ${newRows.length} (${
        Object.entries(byWay)
          .map(([k, v]) => `${k} ${v}`)
          .join(", ") || "none"
      }).`,
      `Sources: ${sources.filter((s) => s.active).length} active, ${sources.filter((s) => recent(s.last_found_at, 7)).length} brought something this week, ${failing.length} failing${
        failing.length
          ? `: ${failing
              .slice(0, 5)
              .map((s) => `${s.url} (${s.last_error})`)
              .join("; ")}`
          : ""
      }.`,
      audit
        ? `Last recall audit (${audit.at.slice(0, 10)}): found ${audit.counts.found ?? 0}, already on the radar ${audit.counts.hits ?? 0}, missed ${audit.counts.missed ?? 0}.`
        : "No recall audit yet (first of the month).",
      `Programmes we must not lose: ${canaries.length}; gone quiet: ${quiet.length}${
        quiet.length
          ? ` (${quiet
              .slice(0, 8)
              .map((r) => r.name)
              .join("; ")})`
          : ""
      }.`,
      `Check by hand: ${byHand.length} pages the radar cannot read (captcha, blocked, needs a browser, down), ${byHandDue} not checked this week.`,
      // How applications are going, and the step that would open the most money.
      resultsLine(rows),
      ((top) =>
        top
          ? `Biggest unlock: ${top.step} would open ${top.count} programmes (up to €${Math.round(top.total).toLocaleString("en-GB")}).`
          : "")(unlockMap(rows, now)[0]),
      // What it now believes changed in the company, so a person can correct a wrong reading.
      `Company changes it picked up from Jarvis: ${(await latestPlans())?.facts?.join("; ") || "none"}.`,
      `Tonight: ${String(tonight.new_leads ?? 0)} new leads, ${String(tonight.newsletters ?? 0)} newsletters.`,
    ]
      .filter(Boolean)
      .join("\n"),
    meta: { week_of: berlinDay(now) },
  });
}

// ---- The monthly recall audit ------------------------------------------------------------------

async function inBatches<T, R>(
  items: readonly T[],
  size: number,
  work: (t: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return out;
}

/**
 * Once a month: every broad area searched from scratch, without the radar's list, then compared
 * with it. What the radar lacked is a miss: it becomes a row tonight (announced to Ajna as new),
 * and the funder pages it came from join the sources read every night.
 */
export async function runAudit(now: Date = new Date()): Promise<ScoutResult> {
  const runId = await startRun("audit");
  const counts = { found: 0, hits: 0, missed: 0, failed_areas: 0, added: 0, miss_rate_pct: 0 };
  let error: string | null = null;
  try {
    const rows = await loadRows();
    const before = [...rows];
    const plans = await latestPlans();
    // The written profile only: facts read from internal records never reach a pass with the
    // web, where a page could talk the agent into sending them somewhere (security review,
    // 29 Nov 2026). Tonight's review, which has no tools at all, re-judges new rows with them.
    const profile = profileNow();
    const results = await inBatches([...AUDIT_AREAS], AUDIT_PARALLEL, (area) =>
      webPass(auditPrompt(area, now, plans, profile), 100, AUDIT_PASS_MS)
    );
    const missed: Finding[] = [];
    for (const res of results) {
      if (!res.ok) {
        counts.failed_areas++;
        continue;
      }
      let parsed: ScoutOutput;
      try {
        parsed = parseScoutOutput(res.text);
      } catch {
        counts.failed_areas++;
        continue;
      }
      for (const f of parsed.findings) {
        counts.found++;
        if (matchExisting(f, before)) counts.hits++;
        else if (!missed.some((m) => m.id === f.id)) missed.push(f);
      }
      await keepSources(parsed.sources, "audit");
    }
    // Finds the radar has under another name, language or edition are hits, not misses.
    if (missed.length) {
      const res = await textPass(samePrompt(missed, rows));
      if (res.ok) {
        try {
          const same = parseSame(
            res.text,
            missed.map((m) => m.id),
            new Set(rows.map((r) => r.id))
          );
          counts.hits += same.size;
          missed.splice(0, missed.length, ...missed.filter((m) => !same.has(m.id)));
        } catch {
          // Unreadable answer: every find stays a miss, as before.
        }
      }
    }
    counts.missed = missed.length;
    const written = await apply(rows, missed, now, "audit");
    counts.added = written.added;
    counts.miss_rate_pct = counts.found ? Math.round((counts.missed / counts.found) * 100) : 0;
    await recordNotice({
      kind: "funding-radar",
      headline: `Funding radar audit: ${counts.missed} of ${counts.found} found were missing (${counts.miss_rate_pct}%)`,
      detail: [
        `A fresh search of ${AUDIT_AREAS.length} areas found ${counts.found} programmes; ${counts.hits} were already on the radar, ${counts.missed} were not and are added now.`,
        missed.length
          ? `Added: ${missed
              .slice(0, 20)
              .map((m) => m.name)
              .join("; ")}.`
          : "",
        counts.failed_areas ? `${counts.failed_areas} areas could not be searched.` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    });
    if (counts.failed_areas === AUDIT_AREAS.length) error = "no audit area finished";
    return { ok: error === null, limited: false, counts, error };
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "funding audit failed");
    return { ok: false, limited: false, counts, error };
  } finally {
    await finishRun(runId, error === null, counts, error ?? undefined).catch(() => {});
  }
}
