import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { http, passthrough } from "msw";
import { NodeNextRequest, NodeNextResponse } from "next/dist/server/base-http/node";
import { sendResponse } from "next/dist/server/send-response";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GET /api/report/audio: who gets a chapter's recording, and how the file is cut into the pieces
 * a phone asks for. Only the network is made up here: the token, share, purchase and gate checks
 * that run are the report's own.
 */

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const mockCheckRateLimit = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: () => "127.0.0.1",
}));
const switches = vi.hoisted(() => new Map<string, boolean>());
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: async (key: string, whenMissing = true) => switches.get(key) ?? whenMissing,
}));
vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
  CircuitOpenError: class CircuitOpenError extends Error {},
}));
const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));
/** The recordings that speak today's words, by archetype and chapter (chapterAudio.test.ts). */
const recordings = vi.hoisted(() => new Map<string, string>());
vi.mock("@features/report/server/chapterAudio", () => ({
  currentRecording: (archetype: string, sectionId: string) => {
    const file = recordings.get(`${archetype}/${sectionId}`);
    return file ? { file, seconds: 1 } : null;
  },
}));

process.env.SUPABASE_URL = "https://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

import { server as network } from "@/__tests__/__fixtures__/msw-server";
import { GET } from "@/app/api/report/audio/route";
import { buildVerifyCookieHeader } from "@features/report/server/shareVerify";
import logger from "@shared/observability/logger";

const OWNER = `rpt_${"a".repeat(20)}`;
const SHARE = `rpts_${"b".repeat(20)}`;
const OWN = "Spark Seeker";
const OTHER = "Tender Devotee";
/** A chapter anyone may read, once past the EUR 1.99 gate. */
const FREE_CHAPTER = "core_archetype";
/** Every byte differs from its neighbours, so a piece cut one off shows. */
const BYTES = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

const nothingBought = {
  revoked_at: null as string | null,
  expires_at: null as string | null,
  share_revoked_at: null as string | null,
  tiers: {} as Record<string, string>,
  payments: [] as { plan: string; archetype?: string }[],
  initial_gate_cohort_at: null as string | null,
};
let reader = nothingBought;
/** Tables that answer with an error. */
let broken: string[] = [];

/** One reader's rows, filtered the way PostgREST filters them. */
function rowsOf(table: string, ask: URLSearchParams): unknown[] {
  if (table === "report_access_token") {
    const now = /expires_at\.gt\.([^,)]+)/.exec(ask.get("or") ?? "")?.[1];
    const revoked = ask.get("revoked_at") === "is.null" && reader.revoked_at;
    const expired = now && reader.expires_at && reader.expires_at <= now;
    return ask.get("token") === `eq.${OWNER}` && !revoked && !expired
      ? [{ survey_submission_id: 42 }]
      : [];
  }
  if (table === "report_share") {
    const share = { id: 7, personal_report_id: 99, recipient_email: "ana@example.com" };
    return ask.get("share_token") === `eq.${SHARE}`
      ? [{ ...share, revoked_at: reader.share_revoked_at }]
      : [];
  }
  if (table === "personal_report") {
    const { tiers, initial_gate_cohort_at } = reader;
    return [{ id: 99, survey_submission_id: 42, archetype_tiers: tiers, initial_gate_cohort_at }];
  }
  if (table === "payment") return reader.payments.map((metadata, id) => ({ id, metadata }));
  if (table === "survey_submission") return [{ id: 42, user_id: 5, app_user: null }];
  if (table === "scoring_result") {
    return [{ primary_archetype: "Quiet Withdrawer", v5_primary_archetype: OWN }];
  }
  if (table === "prepaid_report_access") return [];
  throw new Error(`the route asked for ${table}`);
}

const listen = (
  ask: Record<string, string> = {},
  headers: Record<string, string> = {}
): Promise<Response> =>
  GET(
    new Request(
      `http://localhost/api/report/audio?${new URLSearchParams({
        token: OWNER,
        archetype: "spark-seeker",
        sectionId: "summary",
        ...ask,
      })}`,
      { headers }
    )
  );
const bodyOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

let root: string;
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "report-audio-"));
  mkdirSync(path.join(root, "data/report3-audio"), { recursive: true });
  writeFileSync(path.join(root, "data/report3-audio/made-up.mp3"), BYTES);
  vi.spyOn(process, "cwd").mockReturnValue(root);
});
afterAll(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true });
});

beforeEach(() => {
  vi.clearAllMocks();
  reader = { ...nothingBought, payments: [{ plan: "full_report" }] };
  broken = [];
  switches.clear();
  switches.set("report_listen", true);
  recordings.clear();
  for (const chapter of [`${OWN}/summary`, `${OTHER}/summary`, `${OWN}/${FREE_CHAPTER}`]) {
    recordings.set(chapter, "made-up.mp3");
  }
  mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() });
  mockFetch.mockImplementation(async (address: string) => {
    const url = new URL(address);
    const table = url.pathname.split("/").pop()!;
    return broken.includes(table)
      ? new Response("{}", { status: 500 })
      : Response.json(rowsOf(table, url.searchParams));
  });
});

describe("the recording, whole or in pieces", () => {
  it("goes to its reader whole, and only their own browser may keep it", async () => {
    const response = await listen();
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual(BYTES);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "accept-ranges": "bytes",
      "content-length": "1000",
      "content-type": "audio/mpeg",
      "cache-control": "private, max-age=3600",
    });
  });

  // An iPhone asks for the first two bytes, and plays nothing without this exact answer.
  it.each([
    ["the first bytes", "bytes=0-1", 0, 1],
    ["everything from the start", "bytes=0-", 0, 999],
    ["a middle piece", "bytes=300-549", 300, 549],
    ["the last byte", "bytes=999-999", 999, 999],
    ["the end, asked for by its length", "bytes=-100", 900, 999],
    ["more than is left", "bytes=900-5000", 900, 999],
    ["a longer end than the file", "bytes=-5000", 0, 999],
  ])("sends %s as a 206", async (_, range, first, last) => {
    const response = await listen({}, { range });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes ${first}-${last}/1000`);
    expect(response.headers.get("content-length")).toBe(String(last - first + 1));
    expect(await bodyOf(response)).toEqual(BYTES.slice(first, last + 1));
  });

  // CloudFront sends the whole file for a range when our answer names no length, and Next.js drops
  // the length a route sets. So this reads what really leaves the server, through Next's own sender.
  it.each([
    ["a piece", { range: "bytes=300-549" }, 206, "250"],
    ["the whole", {}, 200, "1000"],
  ])("still names the length of %s once it is sent", async (_, headers, status, length) => {
    network.use(http.get(/^http:\/\/127\.0\.0\.1:/, () => passthrough()));
    const response = await listen({}, headers);
    const server = createServer((req, res) => {
      void sendResponse(new NodeNextRequest(req), new NodeNextResponse(res), response);
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const sent = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    expect(sent.status).toBe(status);
    expect(sent.headers.get("content-length")).toBe(length);
    expect(sent.headers.get("transfer-encoding")).toBeNull();
    expect(await bodyOf(sent)).toHaveLength(Number(length));
    server.close();
  });

  it.each([
    ["past the end", "bytes=1000-"],
    ["well past the end", "bytes=5000-6000"],
    ["nothing", "bytes=-0"],
  ])("answers 416 with the file's length for %s", async (_, range) => {
    const response = await listen({}, { range });
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */1000");
    expect(await bodyOf(response)).toHaveLength(0);
  });

  it.each(["bytes=5-2", "bytes=0-1,5-6", "bytes=-", "seconds=0-1", "bytes=a-b"])(
    "sends the whole file for a range it can't read (%s)",
    async (range) => {
      const response = await listen({}, { range });
      expect(response.status).toBe(200);
      expect(await bodyOf(response)).toEqual(BYTES);
    }
  );
});

describe("who may listen", () => {
  const status = async (...ask: Parameters<typeof listen>) => (await listen(...ask)).status;

  it("nobody, while the switch is off or was never made", async () => {
    switches.set("report_listen", false);
    expect(await status()).toBe(404);
    switches.delete("report_listen");
    expect(await status()).toBe(404);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("not a caller who asks too often, who hears when to come back", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 30_000),
    });
    const response = await listen();
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["no link", { token: "" }],
    ["a link that isn't one", { token: "rpt_short" }],
    ["an archetype nobody has", { archetype: "../../secrets" }],
    ["a chapter that is a path", { sectionId: "../../package" }],
    ["no chapter", { sectionId: "" }],
  ])("not a request with %s", async (_, ask) => {
    expect(await status(ask)).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("not an unknown, a revoked or an expired link", async () => {
    expect(await status({ token: `rpt_${"z".repeat(20)}` })).toBe(404);
    reader = { ...reader, revoked_at: "2026-12-01T00:00:00Z" };
    expect(await status()).toBe(404);
    reader = { ...reader, revoked_at: null, expires_at: "2026-12-01T00:00:00Z" };
    expect(await status()).toBe(404);
    reader = { ...reader, expires_at: "2999-01-01T00:00:00Z" };
    expect(await status()).toBe(200);
  });

  it("not a reader whose chapter is locked, who can't tell whether it was recorded", async () => {
    reader = nothingBought;
    const locked = await listen();
    recordings.clear();
    const unrecorded = await listen();
    expect([locked.status, unrecorded.status]).toEqual([403, 403]);
    expect(await locked.text()).toBe(await unrecorded.text());
  });

  it("the initial unlock's holder, for the chapter it opens on their own archetype", async () => {
    reader = { ...nothingBought, payments: [{ plan: "initial" }] };
    expect(await status()).toBe(200);
    expect(await status({ archetype: "tender-devotee" })).toBe(403);
  });

  it("another archetype's chapter only for a reader who holds that archetype", async () => {
    expect(await status({ archetype: "tender-devotee" })).toBe(403);
    reader = { ...reader, tiers: { [OTHER]: "essentials" } };
    expect(await status({ archetype: "tender-devotee" })).toBe(200);
    reader = { ...nothingBought, payments: [{ plan: "all_reports" }] };
    expect(await status({ archetype: "tender-devotee" })).toBe(200);
  });

  it("not even a free chapter for a reader who still stands at the EUR 1.99 gate", async () => {
    reader = { ...nothingBought, initial_gate_cohort_at: "2026-12-01T00:00:00Z" };
    expect(await status({ sectionId: FREE_CHAPTER })).toBe(200);
    switches.set("report_initial_unlock_gate", true);
    expect(await status({ sectionId: FREE_CHAPTER })).toBe(403);
    reader = { ...reader, payments: [{ plan: "initial" }] };
    expect(await status({ sectionId: FREE_CHAPTER })).toBe(200);
  });

  it("every owner while the paywall's kill switch is off, and no friend by it", async () => {
    reader = nothingBought;
    switches.set("report_paywall_enforced", false);
    expect(await status({ archetype: "tender-devotee" })).toBe(200);
    const cookie = buildVerifyCookieHeader(7, "ana@example.com").split(";")[0]!;
    expect(await status({ token: SHARE }, { cookie })).toBe(403);
  });

  it("a friend the report was shared with, once they've confirmed their email", async () => {
    const cookie = buildVerifyCookieHeader(7, "ana@example.com").split(";")[0]!;
    expect(await status({ token: SHARE })).toBe(401);
    expect(await status({ token: SHARE }, { cookie })).toBe(200);
    // The gate stands before the report's owner alone.
    switches.set("report_initial_unlock_gate", true);
    reader = { ...nothingBought, initial_gate_cohort_at: "2026-12-01T00:00:00Z" };
    expect(await status({ token: SHARE, sectionId: FREE_CHAPTER }, { cookie })).toBe(200);
    reader = { ...reader, share_revoked_at: "2026-12-01T00:00:00Z" };
    expect(await status({ token: SHARE }, { cookie })).toBe(404);
  });
});

describe("the report's preview, which has no reader behind it", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("plays without a link, anywhere but production", async () => {
    const preview = { preview: "1", token: "" };
    expect((await listen(preview)).status).toBe(200);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    expect((await listen(preview)).status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("when there is nothing to send", () => {
  it("says 404 for a chapter with no recording of today's words", async () => {
    recordings.clear();
    expect((await listen()).status).toBe(404);
  });

  it.each(["payment", "personal_report", "scoring_result", "report_access_token"])(
    "never sends a file when it could not read %s",
    async (table) => {
      broken = [table];
      const response = await listen();
      expect(response.status).toBeGreaterThanOrEqual(404);
      expect(response.headers.get("content-type")).toContain("json");
    }
  );

  it("says so, in the log too, when a listed file is missing", async () => {
    recordings.set(`${OWN}/summary`, "gone.mp3");
    expect((await listen()).status).toBe(500);
    expect(logger.error).toHaveBeenCalled();
  });
});
