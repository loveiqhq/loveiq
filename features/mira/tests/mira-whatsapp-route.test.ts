import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "./fake-db";

const LEA = "6f2c4a1e-1111-4222-8333-944455556666";
const SESSION = "0a1b2c3d-1111-4222-8333-944455556666";
let db = fakeDb();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn((path: string, init?: RequestInit) => db.handle(path, init)),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ get: () => undefined, set: () => undefined })),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/mira/server/session", () => ({ getMiraAccount: vi.fn() }));

import { DELETE, GET, POST } from "@/app/api/mira/whatsapp/route";
import { WHATSAPP_CONSENT_VERSION } from "@features/mira/server/config";
import { getMiraAccount } from "@features/mira/server/session";
import { verifyCsrfToken } from "@shared/http/csrf";

const request = (method: string, body?: unknown) =>
  new Request("http://localhost/api/mira/whatsapp", {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const ask = (consentVersion = WHATSAPP_CONSENT_VERSION) =>
  POST(request("POST", { consentVersion }));

const signedIn = (minutesAgo: number) => ({
  id: LEA,
  email: "lea@example.com",
  session: { id: SESSION, signedInAt: Date.now() - minutesAgo * 60_000 },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verifyCsrfToken).mockResolvedValue(true);
  vi.mocked(getMiraAccount).mockResolvedValue(signedIn(1));
  db = fakeDb({
    mira_user: [{ id: LEA, remember_chats: true, minor_at: null }],
    mira_session: [{ id: SESSION, user_id: LEA }],
  });
  vi.stubEnv("WHATSAPP_NUMBER", "15556525004");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "token");
  vi.stubEnv("WHATSAPP_VERIFY_TOKEN", "verify-me");
  vi.stubEnv("META_APP_SECRET", "secret");
});

describe("/api/mira/whatsapp", () => {
  it("keeps the yes with its wording, and only a hash of the code it hands out", async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const code = /[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(decodeURIComponent(url))![0];
    const [row] = db.tables.mira_whatsapp!;
    expect(row).toMatchObject({ user_id: LEA, consent_version: WHATSAPP_CONSENT_VERSION });
    expect(row!.consent_at).toBeTruthy();
    expect(JSON.stringify(db.tables)).not.toContain(code);
    const minutes = (Date.parse(String(row!.code_expires_at)) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
  });

  it("gives a different code each time, and the newest is the only one that works", async () => {
    const urls = [await ask(), await ask()].map(
      async (r) => ((await r.json()) as { url: string }).url
    );
    expect(await urls[0]).not.toBe(await urls[1]);
    expect(db.tables.mira_whatsapp).toHaveLength(1);
  });

  it("refuses a yes to an older wording, and keeps nothing", async () => {
    expect((await ask("mira-whatsapp-2026-01-01")).status).toBe(409);
    expect((await POST(request("POST", {}))).status).toBe(400);
    expect(db.tables.mira_whatsapp ?? []).toEqual([]);
  });

  it("asks a device that signed in long ago to sign in again", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue(signedIn(16));
    const res = await ask();
    expect([res.status, await res.json()]).toEqual([
      403,
      { error: expect.any(String), reauth: true },
    ]);
    expect(db.tables.mira_whatsapp ?? []).toEqual([]);
    expect((await DELETE(request("DELETE"))).status).toBe(200);
  });

  it("hands out nothing when the sign-in can't be checked again, and keeps what was connected", async () => {
    db.tables.mira_whatsapp = [{ user_id: LEA, wa_user: "DE.1", code_hash: null }];
    const { handle } = db;
    db.handle = async (p, i) =>
      p.startsWith("/rest/v1/mira_session") ? new Response("{}", { status: 503 }) : handle(p, i);
    expect((await ask()).status).toBe(503);
    expect(db.tables.mira_whatsapp).toMatchObject([{ wa_user: "DE.1", code_hash: null }]);
    db.tables.mira_whatsapp = [];
    expect((await ask()).status).toBe(503);
    expect(db.tables.mira_whatsapp).toEqual([]);
  });

  it("hands out nothing to a device signed out while it was asking", async () => {
    db.tables.mira_session = [];
    expect((await ask()).status).toBe(401);
    expect(db.tables.mira_whatsapp).toEqual([]);
  });

  it("needs Remember our conversations", async () => {
    db.tables.mira_user![0]!.remember_chats = false;
    const res = await ask();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("Remember our conversations");
  });

  it("refuses someone stopped as under 18, a stranger, and a request without the CSRF token", async () => {
    db.tables.mira_user![0]!.minor_at = "2026-12-01T00:00:00Z";
    const minor = await ask();
    expect([minor.status, await minor.json()]).toEqual([
      403,
      { error: expect.any(String), minor: true },
    ]);
    vi.mocked(getMiraAccount).mockResolvedValue(null);
    expect((await ask()).status).toBe(401);
    vi.mocked(verifyCsrfToken).mockResolvedValue(false);
    expect((await ask()).status).toBe(403);
    expect((await DELETE(request("DELETE"))).status).toBe(403);
    expect(db.tables.mira_whatsapp ?? []).toEqual([]);
  });

  it("isn't there while WhatsApp isn't set up", async () => {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    expect((await GET(request("GET"))).status).toBe(404);
    expect((await ask()).status).toBe(404);
  });

  it("says since when it is connected, and disconnects only this account's", async () => {
    const other = { user_id: "someone-else", wa_user: "DE.2", linked_at: "2027-01-01T10:00:00Z" };
    db.tables.mira_whatsapp = [
      { user_id: LEA, wa_user: "DE.1", linked_at: "2027-01-01T09:00:00Z" },
      other,
    ];
    expect(await (await GET(request("GET"))).json()).toEqual({
      connectedSince: "2027-01-01T09:00:00Z",
      chatUrl: "https://wa.me/15556525004",
    });
    expect((await DELETE(request("DELETE"))).status).toBe(200);
    expect(db.tables.mira_whatsapp).toEqual([other]);
    expect((await (await GET(request("GET"))).json()).connectedSince).toBeNull();
  });
});
