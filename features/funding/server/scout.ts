/**
 * The nightly scout (GitHub Actions, brain-daily.yml job "brain-funding", through
 * app/api/cron/brain-funding): collect leads, refresh the plans write-up once a week, run the
 * research passes, and write what they verified into funding_opportunity. It never touches Ajna's
 * columns and never publishes: the hourly sync (sync.ts) puts the result in the Sheet and Notion.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cliBinary, cliEnv, runClaude, type LlmResult } from "@features/brain/server/llm";
import { brainMcpUrl } from "@features/brain/server/night-shift";
import { supabaseFetch } from "@features/admin/server/supabase";
import logger from "@shared/observability/logger";

import { matchExisting, mergeFinding } from "../logic/merge";
import {
  checkPrompt,
  COMPANY_PROFILE,
  discoverPrompt,
  parsePlans,
  parseScoutOutput,
  plansDiscoverPrompt,
  plansPrompt,
  plansStale,
  asPlans,
  PLANS_TOOLS,
  rowsToRecheck,
  topicFor,
  type Plans,
  type ScoutOutput,
} from "../logic/scout";
import type { Finding, OpportunityRow } from "../logic/types";
import { collectLeads } from "./collect";
import {
  finishRun,
  insertRow,
  loadRows,
  loadWatch,
  patchRow,
  saveWatch,
  startRun,
  type WatchRow,
} from "./store";

const MIN = 60_000;
/** Per research pass; three a night, after a few minutes of collecting. */
export const PASS_TIMEOUT_MS = 20 * MIN;
const PLANS_TIMEOUT_MS = 8 * MIN;
/** The whole night, for the stall watch: collect + plans + three passes. */
export const SCOUT_BUDGET_SEC = (6 * MIN + PLANS_TIMEOUT_MS + 3 * PASS_TIMEOUT_MS) / 1000;
const MAX_LEADS = 40;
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

function webPass(prompt: string, maxTurns: number): Promise<LlmResult> {
  const binary = cliBinary();
  if (!binary)
    return Promise.resolve({
      ok: false,
      reason: "unconfigured",
      detail: "BRAIN_LLM_CLI is not set",
    });
  return inEmptyDir((dir) =>
    runClaude(binary, webArgs(maxTurns), prompt, PASS_TIMEOUT_MS, dir, cliEnv(process.env))
  );
}

/** The plans step: Jarvis's read tools over MCP, and no built-in tool at all (so no web). */
function plansPass(prompt: string): Promise<LlmResult> {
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
      "25",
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
      const untouched =
        (!existing?.ajna_status || existing.ajna_status === "New") && !existing?.notion_page_id;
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

export async function runScout(now: Date = new Date()): Promise<ScoutResult> {
  const runId = await startRun("scout");
  const counts: Record<string, unknown> = {};
  let limited = false;
  let error: string | null = null;
  let passesOk = 0;
  try {
    const rows = await loadRows();
    const watch = await loadWatch();

    // 1. Leads, before any model.
    const collected = await collectLeads(rows, watch, now);
    await saveWatch(collected.watch);
    Object.assign(counts, collected.counts);
    if (collected.errors.length) counts.collect_errors = collected.errors.slice(0, 10);

    // 2. What we are building, refreshed once a week.
    let plans = await latestPlans();
    if (plansStale(plans, now)) {
      const res = await plansPass(plansPrompt(now));
      if (res.ok) {
        try {
          plans = parsePlans(res.text, now);
          // "writeup", not "plans": the plans research pass reports its own counts under "plans".
          counts.writeup = plans;
        } catch (err) {
          counts.plans_error = String(err).slice(0, 200);
        }
      } else {
        counts.plans_error = `${res.reason}: ${res.detail ?? ""}`.slice(0, 200);
        if (res.reason === "rate_limited") limited = true;
      }
    }

    // 3. The research passes.
    const fresh = collected.leads
      .filter((l) => !l.knownId)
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
    counts.rechecked = recheck.length;

    // The exact profile (where each founder lives) is a secret; the code holds the general one.
    // Both, and the plans write-up, reach agents that browse hostile pages, so they stay at the
    // level a grant application discloses anyway: no names, numbers or customer data.
    const profile = process.env.FUNDING_COMPANY_PROFILE?.trim() || COMPANY_PROFILE;
    const passes: { kind: string; prompt: () => string; turns: number }[] = [];
    if (fresh.length || recheck.length) {
      passes.push({
        kind: "check",
        prompt: () => checkPrompt(fresh, recheck, rows, now, plans, profile),
        turns: 90,
      });
    }
    passes.push({
      kind: "discover",
      prompt: () => discoverPrompt(topicFor(now), rows, now, plans, profile),
      turns: 80,
    });
    if (plans)
      passes.push({
        kind: "plans",
        prompt: () => plansDiscoverPrompt(plans!, rows, now, profile),
        turns: 60,
      });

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
      const written = await apply(rows, parsed.findings, now, `scout:${pass.kind}`);
      counts[pass.kind] = {
        ...written,
        rejected: parsed.rejected.length,
        dismissed: parsed.dismissed.length,
      };
      if (parsed.rejected.length) counts[`${pass.kind}_rejected`] = parsed.rejected.slice(0, 5);
      const at = now.toISOString();
      await saveWatch(
        parsed.dismissed.map((d): WatchRow => ({
          url: d.url,
          opportunity_id: null,
          content_hash: null,
          last_fetched_at: at,
          last_changed_at: null,
          last_status: null,
          title: d.title ?? null,
          dismissed_reason: d.reason,
        }))
      );
    }
    const ok = passesOk > 0;
    if (!ok) error = limited ? "rate_limited" : "no research pass finished";
    return { ok, limited, counts, error };
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "funding scout failed");
    return { ok: false, limited, counts, error };
  } finally {
    await finishRun(runId, error === null, counts, error ?? undefined).catch(() => {});
  }
}
