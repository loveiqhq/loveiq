/**
 * Who is calling Jarvis (features/brain/server/sign-in.ts): the shared token, a member's
 * own sign-in, or nobody. Every refusal is a status the route turns into a response, and a
 * member's sign-in is trusted only while their registry row says they are active.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...a: unknown[]) => mockSupabaseFetch(...a),
}));
const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...a: unknown[]) => mockFetch(...a),
}));
/** The shared Redis every instance sees; `kvDown` makes it fail. */
const kv = new Map<string, unknown>();
let kvDown = false;
const kvOptions: Array<Record<string, unknown>> = [];
const kvSetOptions: Array<{ px?: number }> = [];
vi.mock("@upstash/redis", () => ({
  Redis: class {
    constructor(options: Record<string, unknown>) {
      kvOptions.push(options);
    }
    async get(k: string) {
      if (kvDown) throw new Error("kv down");
      return kv.get(k) ?? null;
    }
    async set(k: string, v: unknown, options?: { px?: number }) {
      if (kvDown) throw new Error("kv down");
      kv.set(k, v);
      kvSetOptions.push(options ?? {});
      return "OK";
    }
  },
}));
process.env.KV_REST_API_URL = "https://kv.test";
process.env.KV_REST_API_TOKEN = "kv-token";

import {
  forgetSignIns,
  isClaudeRedirect,
  memberByEmail,
  protectedResourceMetadata,
  resolveCaller,
  signInChallenge,
} from "@features/brain/server/sign-in";

const BASE = "https://proj.supabase.co";
const NOW = Date.parse("2026-09-26T18:00:00Z");
const SHARED = "shared-token-0123456789";

/** A token shaped like one Supabase's OAuth server issues. The signature is never read here. */
function jwt(claims: Record<string, unknown>): string {
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part(claims)}.sig`;
}
const oauth = (over: Record<string, unknown> = {}) =>
  jwt({
    iss: `${BASE}/auth/v1`,
    client_id: "client-1",
    email: "mo@loveiq.org",
    exp: NOW / 1000 + 3600,
    ...over,
  });
const bearer = (t: string) => `Bearer ${t}`;

/** Supabase answers /auth/v1/user for the token, and the registry holds `person`. */
function signedIn(email: string, person: string | null) {
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ email }) });
  mockSupabaseFetch.mockResolvedValue({
    ok: true,
    json: async () => (person ? [{ canonical: person }] : []),
  });
}

beforeEach(() => {
  forgetSignIns();
  kv.clear();
  kvDown = false;
  vi.clearAllMocks();
  process.env.SUPABASE_URL = `${BASE}/`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  process.env.LOVEIQ_MCP_TOKEN = SHARED;
});
afterEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.LOVEIQ_MCP_TOKEN;
});

describe("resolveCaller", () => {
  it("asks anyone with no token to sign in", async () => {
    for (const header of [null, "", "Bearer ", "Basic abc"]) {
      expect(await resolveCaller(header, NOW)).toMatchObject({ ok: false, status: 401 });
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("accepts the shared token as the shared caller, and never an empty one", async () => {
    expect(await resolveCaller(bearer(SHARED), NOW)).toEqual({
      ok: true,
      caller: { kind: "shared" },
    });
    // Wrong value and wrong length are refusals, not a thrown timingSafeEqual.
    expect(await resolveCaller(bearer("shared-token-0123456780"), NOW)).toMatchObject({
      status: 401,
    });
    expect(await resolveCaller(bearer("short"), NOW)).toMatchObject({ status: 401 });
    delete process.env.LOVEIQ_MCP_TOKEN;
    expect(await resolveCaller(bearer(SHARED), NOW)).toMatchObject({ status: 401 });
  });

  it("names a member who signed in, from Supabase and the people registry", async () => {
    signedIn("MO@loveiq.org", "Mark Oldenburg");
    expect(await resolveCaller(bearer(oauth()), NOW)).toEqual({
      ok: true,
      caller: { kind: "person", name: "Mark Oldenburg", email: "mo@loveiq.org" },
    });
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe(`${BASE}/auth/v1/user`);
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(
      bearer(oauth())
    );
    // Only an active PERSON counts, matched on the address among their aliases.
    const [path] = mockSupabaseFetch.mock.calls[0]!;
    expect(decodeURIComponent(String(path))).toContain(
      'kind=eq.person&active=is.true&aliases=cs.{"mo@loveiq.org"}'
    );
  });

  it("refuses, without asking Supabase, a token no OAuth client was issued", async () => {
    for (const token of [
      "not-a-jwt",
      oauth({ client_id: undefined }), // an admin-panel session token
      oauth({ iss: "https://other.supabase.co/auth/v1" }),
      oauth({ exp: NOW / 1000 - 1 }),
      oauth({ exp: "never" }),
    ]) {
      expect(await resolveCaller(bearer(token), NOW)).toMatchObject({ ok: false, status: 401 });
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses a token Supabase no longer vouches for, whatever its answer says", async () => {
    // A refusal is a refusal even when its body happens to carry an address.
    mockFetch.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ email: "mo@loveiq.org" }),
    });
    expect(await resolveCaller(bearer(oauth()), NOW)).toMatchObject({ ok: false, status: 401 });
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses a real sign-in by someone not on the member list, and says why", async () => {
    signedIn("teamwork@loveiq.org", null);
    const r = await resolveCaller(bearer(oauth()), NOW);
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(r.ok ? "" : r.message).toMatch(/teamwork@loveiq\.org is not on the Jarvis member list/);
  });

  it("calls an outage an outage, not a refusal", async () => {
    mockFetch.mockRejectedValue(new Error("timeout"));
    expect(await resolveCaller(bearer(oauth()), NOW)).toMatchObject({ status: 503 });
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    mockSupabaseFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect(await resolveCaller(bearer(oauth()), NOW)).toMatchObject({ status: 503 });
  });

  it("trusts a checked sign-in for a minute, and not a moment past the token's expiry", async () => {
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    await resolveCaller(bearer(oauth()), NOW);
    await resolveCaller(bearer(oauth()), NOW + 59_000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await resolveCaller(bearer(oauth()), NOW + 61_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // A token with ten seconds left is re-checked after them, and then refused outright.
    forgetSignIns();
    mockFetch.mockClear();
    const short = oauth({ exp: NOW / 1000 + 10 });
    await resolveCaller(bearer(short), NOW);
    expect(await resolveCaller(bearer(short), NOW + 11_000)).toMatchObject({ status: 401 });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("stops a member within a minute even on a token first seen late in that minute", async () => {
    // The membership answer is cached for a minute. A token trusted a full minute from ITS
    // first sight outlived that answer by up to another minute (a refresh is a new token).
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    expect((await resolveCaller(bearer(oauth({ client_id: "a" })), NOW)).ok).toBe(true);
    const refreshed = oauth({ client_id: "b" });
    expect((await resolveCaller(bearer(refreshed), NOW + 59_000)).ok).toBe(true);
    mockSupabaseFetch.mockResolvedValue({ ok: true, json: async () => [] });
    expect(await resolveCaller(bearer(refreshed), NOW + 61_000)).toMatchObject({ status: 403 });
  });

  it("tells the limiter when a token's account verified recently, so it gets its own bucket", async () => {
    // Forged tokens through Anthropic's shared addresses must not fail a connected member's
    // re-check: a known account is not charged to the address.
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    const seen: Array<string | undefined> = [];
    const check = async (who: { knownSub?: string }) => {
      seen.push(who.knownSub);
      return true;
    };
    await resolveCaller(bearer(oauth({ sub: "user-1", client_id: "a" })), NOW, check);
    await resolveCaller(bearer(oauth({ sub: "user-1", client_id: "b" })), NOW + 1_000, check);
    await resolveCaller(bearer(oauth({ sub: "stranger", client_id: "c" })), NOW + 2_000, check);
    expect(seen).toEqual([undefined, "user-1", undefined]);
  });

  it("still knows a verified account on a new instance or after a deploy", async () => {
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    const seen: Array<string | undefined> = [];
    const check = async (who: { knownSub?: string }) => {
      seen.push(who.knownSub);
      return true;
    };
    await resolveCaller(bearer(oauth({ sub: "user-1", client_id: "a" })), NOW, check);
    forgetSignIns(); // this instance's memory is gone; Redis is not
    await resolveCaller(bearer(oauth({ sub: "user-1", client_id: "b" })), NOW + 1_000, check);
    // A day on, the account has to verify again before it is known.
    forgetSignIns();
    const later = NOW + 86_402_000;
    const fresh = oauth({ sub: "user-1", client_id: "c", exp: later / 1000 + 3600 });
    await resolveCaller(bearer(fresh), later, check);
    expect(seen).toEqual([undefined, "user-1", undefined]);
    // Kept a day and no longer: the key expires with the trust it records.
    expect(kvSetOptions.at(-1)).toEqual({ px: 86_400_000 });
  });

  it("falls back to the address limit when Redis is down, and still signs in", async () => {
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    kvDown = true;
    const seen: Array<string | undefined> = [];
    const check = async (who: { knownSub?: string }) => {
      seen.push(who.knownSub);
      return true;
    };
    expect((await resolveCaller(bearer(oauth({ sub: "user-1" })), NOW, check)).ok).toBe(true);
    expect(seen).toEqual([undefined]);
    // And it fails fast: no retry backoff, and each call bounded at a second, so an outage
    // costs at most a second on the read and a second on the write.
    expect(kvOptions[0]).toMatchObject({ retry: false });
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const signal = (kvOptions[0]!.signal as () => AbortSignal)();
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(1_000);
    timeout.mockRestore();
  });

  it("stops a member within a minute of their registry row going inactive", async () => {
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    expect((await resolveCaller(bearer(oauth()), NOW)).ok).toBe(true);
    mockSupabaseFetch.mockResolvedValue({ ok: true, json: async () => [] });
    expect(await resolveCaller(bearer(oauth()), NOW + 61_000)).toMatchObject({ status: 403 });
  });
});

describe("memberByEmail", () => {
  it("counts only an @loveiq.org address, and never queries for anything else", async () => {
    for (const email of [
      "mark@gmail.com",
      "mo@loveiq.org.evil.com",
      'a"}@loveiq.org',
      "a,b@loveiq.org",
    ]) {
      expect(await memberByEmail(email, NOW)).toBeNull();
    }
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
  });

  it("does not remember a failed read", async () => {
    mockSupabaseFetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(memberByEmail("mo@loveiq.org", NOW)).rejects.toThrow(/could not be read/);
    mockSupabaseFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [{ canonical: "Mark Oldenburg" }],
    });
    expect(await memberByEmail("mo@loveiq.org", NOW)).toEqual({
      name: "Mark Oldenburg",
      email: "mo@loveiq.org",
    });
  });
});

/** Auth on an address of its own (SUPABASE_AUTH_URL): a sign-in is Auth's business alone. */
describe("with SUPABASE_AUTH_URL set", () => {
  const AUTH = "https://auth.example.net";
  beforeEach(() => {
    process.env.SUPABASE_AUTH_URL = `${AUTH}/`;
  });
  afterEach(() => {
    delete process.env.SUPABASE_AUTH_URL;
  });

  it("checks a sign-in against Auth's address, issuer included", async () => {
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    expect(await resolveCaller(bearer(oauth({ iss: `${AUTH}/auth/v1` })), NOW)).toMatchObject({
      ok: true,
    });
    expect(mockFetch.mock.calls[0]![0]).toBe(`${AUTH}/auth/v1/user`);
  });

  it("refuses, without asking, a token issued at SUPABASE_URL", async () => {
    expect(await resolveCaller(bearer(oauth()), NOW)).toMatchObject({ status: 401 });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("points Claude at Auth's address", () => {
    expect(protectedResourceMetadata("https://www.loveiq.org")).toMatchObject({
      authorization_servers: [`${AUTH}/auth/v1`],
    });
  });
});

/**
 * Auth reached on an internal address (AWS: http://gateway:8000) that Claude cannot reach:
 * SUPABASE_AUTH_ISSUER names the public issuer the tokens carry and Claude is sent to.
 */
describe("with SUPABASE_AUTH_ISSUER set", () => {
  const INTERNAL = "http://gateway:8000";
  const ISSUER = "https://api.example.net/auth/v1";
  beforeEach(() => {
    process.env.SUPABASE_AUTH_URL = INTERNAL;
    process.env.SUPABASE_AUTH_ISSUER = `${ISSUER}/`;
  });
  afterEach(() => {
    delete process.env.SUPABASE_AUTH_URL;
    delete process.env.SUPABASE_AUTH_ISSUER;
  });

  it("accepts the public issuer and checks the token on the internal address", async () => {
    signedIn("mo@loveiq.org", "Mark Oldenburg");
    expect(await resolveCaller(bearer(oauth({ iss: ISSUER })), NOW)).toMatchObject({ ok: true });
    expect(mockFetch.mock.calls[0]![0]).toBe(`${INTERNAL}/auth/v1/user`);
  });

  it("refuses, without asking, a token whose issuer is the internal address", async () => {
    expect(await resolveCaller(bearer(oauth({ iss: `${INTERNAL}/auth/v1` })), NOW)).toMatchObject({
      status: 401,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("points Claude at the public issuer", () => {
    expect(protectedResourceMetadata("https://www.loveiq.org")).toMatchObject({
      authorization_servers: [ISSUER],
    });
  });
});

describe("the sign-in documents", () => {
  it("points Claude at Supabase's OAuth server for this origin, asking only for email", () => {
    expect(protectedResourceMetadata("https://www.loveiq.org")).toMatchObject({
      resource: "https://www.loveiq.org/api/mcp",
      authorization_servers: [`${BASE}/auth/v1`],
      scopes_supported: ["email"],
    });
    expect(signInChallenge("https://www.loveiq.org")).toBe(
      'Bearer resource_metadata="https://www.loveiq.org/.well-known/oauth-protected-resource/api/mcp", scope="email"'
    );
  });

  it("serves the same document at the root and at the resource's own path", async () => {
    const { GET: atRoot } = await import("@/app/.well-known/oauth-protected-resource/route");
    const { GET: atPath } =
      await import("@/app/.well-known/oauth-protected-resource/api/mcp/route");
    for (const get of [atRoot, atPath]) {
      const res = get(new Request("https://www.loveiq.org/.well-known/oauth-protected-resource"));
      expect(await res.json()).toMatchObject({
        resource: "https://www.loveiq.org/api/mcp",
        authorization_servers: [`${BASE}/auth/v1`],
      });
    }
  });

  it("lets an approval go back only to Claude", () => {
    for (const ok of [
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
      "http://localhost:54123/callback",
      "http://127.0.0.1:8976/callback",
    ]) {
      expect(isClaudeRedirect(ok), ok).toBe(true);
    }
    for (const bad of [
      "https://claude.ai.evil.com/cb",
      "https://evilclaude.ai/cb",
      "http://claude.ai/api/mcp/auth_callback",
      "https://evil.com/cb",
      "https://localhost/cb",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(isClaudeRedirect(bad), bad).toBe(false);
    }
  });
});
