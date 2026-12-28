/**
 * The brain's jobs run in GitHub Actions of a public repository, so what they print is public:
 * numbers, never our plans, a brief or a record (.github/workflows/brain-daily.yml).
 */
import { spawnSync } from "node:child_process";

import { afterEach, expect, it, vi } from "vitest";

import { GET } from "@/app/api/cron/brain-funding/route";
import { insertRow } from "@features/funding/server/store";

const PLANS = vi.hoisted(() => ({
  summary: "Over the next twelve months we plan to open a tea shop on the moon.",
  themes: ["moon tea"],
  lines: [{ key: "moon-tea", name: "Moon tea", what: "Tea served on the moon, in low gravity" }],
}));
const saved = vi.hoisted(() => [] as { counts: Record<string, unknown> }[]);
const db = vi.hoisted(() => ({ refuses: false }));
const logged = vi.hoisted(() => [] as unknown[]);

vi.mock("@shared/observability/logger", () => {
  const log = (...line: unknown[]) => void logged.push(line);
  return { default: { debug: log, info: log, warn: log, error: log } };
});
vi.mock("@shared/http/is-prod-cron-host", () => ({ isProdCronHost: () => true }));
vi.mock("@shared/observability/slack-alert-dedup", () => ({
  verifyCronAuth: () => true,
  startCronTimer: () => async () => {},
  recordCronRun: async () => {},
}));

vi.mock("@features/brain/server/llm", () => ({
  cliBinary: () => "claude",
  cliEnv: () => ({}),
  runClaude: async () => ({ ok: true, text: JSON.stringify(PLANS) }),
}));
vi.mock("@features/admin/server/supabase", () => ({
  fetchAllRows: async () => [],
  supabaseFetch: async (_path: string, init?: { method?: string; body?: string }) => {
    if (db.refuses)
      return Response.json(
        { code: "23514", details: "Failing row contains (moon tea).", message: "breaks a check" },
        { status: 400 }
      );
    if (init?.method === "PATCH") saved.push(JSON.parse(init.body!));
    return Response.json(init?.method === "POST" ? [{ id: 1 }] : []);
  },
}));
vi.mock("@features/funding/server/collect", () => ({
  collectLeads: async () => ({
    leads: [],
    watch: [],
    counts: {},
    errors: [],
    newsletterKeys: [],
    sourceUpdates: [],
  }),
  readPage: async () => null,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("the funding scout prints numbers only and keeps the rest in its run's row", async () => {
  vi.stubEnv("LOVEIQ_MCP_TOKEN", "a token for the brain");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T03:41:00Z") });
  const res = await GET(new Request("http://localhost/api/cron/brain-funding"));
  const result = await res.json();
  const { counts } = saved.at(-1)!;
  expect(counts.writeup).toMatchObject(PLANS);
  expect(counts.grid1).toMatchObject({ cells: ["moon-tea|austria", "moon-tea|berlin"] });
  expect(result.counts).toMatchObject({ leads_checked: 0, grid1: { added: 0 } });
  expect(JSON.stringify([result, logged])).not.toContain("moon");
});

it("an error from the database never quotes the row it refused", async () => {
  db.refuses = true;
  await expect(insertRow({ name: "Moon tea" })).rejects.toThrow(
    /^funding_insert_400: 23514 breaks a check$/
  );
});

it("brain-cron.ts never prints a brief in GitHub Actions", () => {
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/brain-cron.ts", "brain-brief", "--dry-run"],
    {
      encoding: "utf8",
      env: { ...process.env, GITHUB_ACTIONS: "true" },
    }
  );
  expect(run.status).toBe(2);
  expect(run.stdout).toBe("");
});
