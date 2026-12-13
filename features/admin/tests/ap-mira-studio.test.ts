import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * AP › AI coach › Coach studio (board 09): editors save a coach's settings as a draft, publish it
 * as the version Mira reads, and bring older versions back. Against a stand-in for the
 * mira_coach_config table and its two functions (migration 20261201090000), which refuse a save
 * or publish from a screen that is out of date (40001) or a publish with no draft (P0002).
 */
type Row = {
  coach: string;
  version: number;
  status: "draft" | "published" | "archived";
  config: unknown;
  note: string | null;
  saved_by: string;
  saved_at: string;
  published_by: string | null;
  published_at: string | null;
};
const db = vi.hoisted(() => ({ rows: [] as Row[], tick: 0 }));
const stamp = () => new Date(Date.UTC(2026, 11, 1, 10, 0, db.tick++)).toISOString();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function saveDraft(b: Record<string, unknown>) {
  const draft = db.rows.find((r) => r.coach === b.p_coach && r.status === "draft");
  if (b.p_expected_saved_at && draft?.saved_at !== b.p_expected_saved_at) {
    return reply({ code: "40001" }, 400);
  }
  if (draft) {
    Object.assign(draft, { config: b.p_config, saved_by: b.p_by, saved_at: stamp() });
    return reply({ version: draft.version, saved_at: draft.saved_at });
  }
  const versions = db.rows.filter((r) => r.coach === b.p_coach).map((r) => r.version);
  const row: Row = {
    coach: String(b.p_coach),
    version: Math.max(0, ...versions) + 1,
    status: "draft",
    config: b.p_config,
    note: null,
    saved_by: String(b.p_by),
    saved_at: stamp(),
    published_by: null,
    published_at: null,
  };
  db.rows.push(row);
  return reply({ version: row.version, saved_at: row.saved_at });
}

function publish(b: Record<string, unknown>) {
  const draft = db.rows.find((r) => r.coach === b.p_coach && r.status === "draft");
  if (!draft) return reply({ code: "P0002" }, 400);
  if (b.p_expected_saved_at && draft.saved_at !== b.p_expected_saved_at) {
    return reply({ code: "40001" }, 400);
  }
  for (const r of db.rows)
    if (r.coach === b.p_coach && r.status === "published") r.status = "archived";
  Object.assign(draft, {
    status: "published",
    published_by: b.p_by,
    published_at: stamp(),
    note: (b.p_note as string | null) || null,
  });
  return reply({ version: draft.version, published_at: draft.published_at });
}

function table(path: string) {
  const q = new URLSearchParams(path.split("?")[1] ?? "");
  let rows = db.rows.filter((r) => {
    for (const [key, value] of q) {
      if (["select", "order", "limit"].includes(key)) continue;
      const v = String((r as Record<string, unknown>)[key]);
      if (value.startsWith("eq.") && v !== value.slice(3)) return false;
      if (value.startsWith("neq.") && v === value.slice(4)) return false;
      if (value.startsWith("in.(") && !value.slice(4, -1).split(",").includes(v)) return false;
    }
    return true;
  });
  if (q.get("order") === "version.desc") rows = [...rows].sort((a, b) => b.version - a.version);
  return reply(
    rows.map((r) => ({
      ...r,
      identity: (r.config as { identity?: unknown } | null)?.identity ?? null,
    }))
  );
}

const mockVerifyAdminSession = vi.fn();
const askModel = vi.hoisted(() => vi.fn());
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...(args as [])),
}));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(async (path: string, init: { method?: string; body?: string } = {}) => {
    if (path === "/rest/v1/rpc/mira_save_coach_draft") return saveDraft(JSON.parse(init.body!));
    if (path === "/rest/v1/rpc/mira_publish_coach_config") return publish(JSON.parse(init.body!));
    return table(path);
  }),
}));
vi.mock("@features/mira/server/model", () => ({ askModel }));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET, POST } from "@/app/api/admin/ap/mira/studio/route";
import { POST as TEST } from "@/app/api/admin/ap/mira/studio/test/route";
import { bundledCoachConfig } from "@features/mira/coach-config/defaults";
import type { StudioState } from "@features/admin/server/ap/mira-studio";
import type { CoachConfig } from "@features/mira/coach-config/schema";
import { resetCoachConfigCache } from "@features/mira/server/coach-config";

const URL_BASE = "http://localhost/api/admin/ap/mira/studio";
const get = async (coach = "mira") => {
  const res = await GET(new Request(`${URL_BASE}?coach=${coach}`));
  return { status: res.status, body: (await res.json()) as StudioState };
};
const post = async (body: unknown, url = URL_BASE, handler = POST) => {
  const res = await handler(
    new Request(url, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    })
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(() => {
  db.rows = [];
  db.tick = 0;
  resetCoachConfigCache();
  askModel.mockReset();
  mockVerifyAdminSession.mockResolvedValue({ email: "staff@loveiq.org", role: "editor" });
});

describe("Coach studio (board 09, 1 Dec 2026)", () => {
  it("is staff only, and a viewer may look but not save", async () => {
    mockVerifyAdminSession.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
    mockVerifyAdminSession.mockResolvedValueOnce({ email: "v@loveiq.org", role: "viewer" });
    expect((await get()).status).toBe(200);
    mockVerifyAdminSession.mockResolvedValueOnce({ email: "v@loveiq.org", role: "viewer" });
    const saved = await post({
      action: "save",
      coach: "mira",
      config: bundledCoachConfig(),
      expectedSavedAt: null,
    });
    expect(saved.status).toBe(403);
    expect(db.rows).toEqual([]);
  });

  it("starts from the settings in code, saves a draft and publishes it as version 1", async () => {
    const start = await get();
    expect(start.body.source).toBe("code");
    expect(start.body.config).toEqual(bundledCoachConfig());
    expect(start.body.coaches.find((c) => c.coach === "mira")).toMatchObject({
      inApp: true,
      live: false,
    });
    expect(start.body.coaches.find((c) => c.coach === "jonas")).toMatchObject({ inApp: false });

    const config = bundledCoachConfig();
    config.identity.openingMessage = "Hi, I’m Mira. Where would you like to start?";
    const saved = await post({ action: "save", coach: "mira", config, expectedSavedAt: null });
    expect(saved).toMatchObject({ status: 200, body: { ok: true, version: 1 } });
    const drafted = await get();
    expect(drafted.body.source).toBe("draft");
    expect(drafted.body.config.identity.openingMessage).toBe(config.identity.openingMessage);

    const published = await post({
      action: "publish",
      coach: "mira",
      note: "Shorter opening",
      expectedSavedAt: drafted.body.draft!.savedAt,
    });
    expect(published).toMatchObject({ status: 200, body: { ok: true, version: 1 } });
    const live = await get();
    expect(live.body.draft).toBeNull();
    expect(live.body.published).toMatchObject({
      version: 1,
      publishedBy: "staff@loveiq.org",
      note: "Shorter opening",
    });
    expect(live.body.source).toBe("published");
  });

  it("refuses to overwrite what someone else saved since the screen was opened", async () => {
    await post({
      action: "save",
      coach: "mira",
      config: bundledCoachConfig(),
      expectedSavedAt: null,
    });
    const opened = (await get()).body.draft!.savedAt;
    await post({
      action: "save",
      coach: "mira",
      config: bundledCoachConfig(),
      expectedSavedAt: opened,
    });
    const late = await post({
      action: "save",
      coach: "mira",
      config: bundledCoachConfig(),
      expectedSavedAt: opened,
    });
    expect(late.status).toBe(409);
    const nothing = await post({ action: "publish", coach: "jonas", expectedSavedAt: null });
    expect(nothing.status).toBe(409);
  });

  it("publishes each version as the next number and brings an older one back as the draft", async () => {
    const first = bundledCoachConfig();
    first.model.longestReply = 150;
    await post({ action: "save", coach: "mira", config: first, expectedSavedAt: null });
    await post({ action: "publish", coach: "mira", expectedSavedAt: null });
    await post({
      action: "save",
      coach: "mira",
      config: bundledCoachConfig(),
      expectedSavedAt: null,
    });
    const second = await post({ action: "publish", coach: "mira", expectedSavedAt: null });
    expect(second.body).toMatchObject({ version: 2 });
    expect((await get()).body.versions.map((v) => [v.version, v.status])).toEqual([
      [2, "published"],
      [1, "archived"],
    ]);
    const restored = await post({
      action: "restore",
      coach: "mira",
      version: 1,
      expectedSavedAt: null,
    });
    expect(restored.body).toMatchObject({ ok: true, version: 3 });
    const state = (await get()).body;
    expect(state.source).toBe("draft");
    expect(state.config.model.longestReply).toBe(150);
    expect(state.published?.version).toBe(2);
  });

  it("refuses settings that don't pass, and says which", async () => {
    const config = bundledCoachConfig() as unknown as { identity: { name: string } };
    config.identity.name = "";
    const res = await post({ action: "save", coach: "mira", config, expectedSavedAt: null });
    expect(res.status).toBe(400);
    expect(res.body.fields).toContain("config.identity.name");
    expect(db.rows).toEqual([]);
  });

  it("starts a new coach from Mira's settings, under its own name, outside the app", async () => {
    const res = await post({
      action: "new-coach",
      coach: "nora",
      name: "Nora",
      challenge: "Shame after sex",
    });
    expect(res.status).toBe(200);
    const nora = (await get("nora")).body;
    expect(nora.config.identity).toMatchObject({
      name: "Nora",
      challenge: "Shame after sex",
      character: "",
    });
    expect(nora.coaches.find((c) => c.coach === "nora")).toMatchObject({
      inApp: false,
      draft: true,
    });
    const again = await post({
      action: "new-coach",
      coach: "nora",
      name: "Nora",
      challenge: "x",
    });
    expect(again.status).toBe(409);
  });

  it("opens a roster coach with nothing saved under its own name, never as Mira (12 Dec 2026)", async () => {
    const jonas = (await get("jonas")).body;
    expect(jonas.source).toBe("code");
    expect(jonas.config.identity).toMatchObject({
      name: "Jonas",
      challenge: "Libido challenges",
      promise: "",
      character: "",
    });
    // Nothing else of the roster's card rides along into the settings.
    expect(Object.keys(jonas.config.identity).sort()).toEqual(
      Object.keys(bundledCoachConfig().identity).sort()
    );
    expect(jonas.coaches.find((c) => c.coach === "jonas")).toMatchObject({
      name: "Jonas",
      challenge: "Libido challenges",
    });
    const saved = await post({
      action: "save",
      coach: "jonas",
      config: jonas.config,
      expectedSavedAt: null,
    });
    expect(saved.status).toBe(200);
    const row = db.rows.find((r) => r.coach === "jonas")!;
    expect((row.config as CoachConfig).identity.name).toBe("Jonas");
    expect((await get("jonas")).body.coaches.find((c) => c.coach === "jonas")?.name).toBe("Jonas");
  });

  it("names each coach in the list as the studio opens it", async () => {
    // Nothing saved: Mira's settings in code, in the list as in the heading.
    const start = (await get()).body;
    expect(start.coaches.find((c) => c.coach === "mira")).toMatchObject({
      name: start.config.identity.name,
      challenge: start.config.identity.challenge,
    });
    // A draft beside a published version: the list follows the draft, as the studio opens it.
    await post({
      action: "save",
      coach: "mira",
      config: bundledCoachConfig(),
      expectedSavedAt: null,
    });
    await post({ action: "publish", coach: "mira", expectedSavedAt: null });
    const renamed = bundledCoachConfig();
    renamed.identity.challenge = "Feeling at home in your body";
    await post({ action: "save", coach: "mira", config: renamed, expectedSavedAt: null });
    const state = (await get()).body;
    expect(state.config.identity.challenge).toBe("Feeling at home in your body");
    expect(state.coaches.find((c) => c.coach === "mira")?.challenge).toBe(
      "Feeling at home in your body"
    );
  });

  it("tests a reply from the settings on screen, and stores nothing", async () => {
    askModel.mockResolvedValue({ ok: true, text: "Hi, I’m Mira. What brings you here today?" });
    const config = bundledCoachConfig();
    config.instructions.sections.find((s) => s.heading === "Who you are")!.body =
      "You are Mira, a test coach.";
    const res = await post(
      { config, turns: [{ role: "user", content: "Hi" }] },
      `${URL_BASE}/test`,
      TEST
    );
    expect(res).toMatchObject({
      status: 200,
      body: { reply: "Hi, I’m Mira. What brings you here today?" },
    });
    const [stable, , turns, , models] = askModel.mock.calls[0]!;
    expect(stable).toContain("You are Mira, a test coach.");
    expect(turns).toEqual([{ role: "user", content: "Hi" }]);
    expect(models).toEqual({ main: "claude-sonnet-5-5", fallback: "claude-haiku-5-5" });
    expect(db.rows).toEqual([]);
  });

  it("opens the test chat's conversation with the person, as the chat does", async () => {
    askModel.mockResolvedValue({ ok: true, text: "Reply" });
    // Eight exchanges and a ninth message: the screen sends the last 16 turns, which open with Mira.
    const turns = Array.from({ length: 16 }, (_, i) => ({
      role: i % 2 ? "user" : "assistant",
      content: `turn ${i}`,
    }));
    const res = await post({ config: bundledCoachConfig(), turns }, `${URL_BASE}/test`, TEST);
    expect(res.status).toBe(200);
    const sent = askModel.mock.calls[0]![2] as Array<{ role: string; content: string }>;
    expect(sent[0]).toEqual({ role: "user", content: "turn 1" });
    expect(sent).toHaveLength(15);
  });
});
