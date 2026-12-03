import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = { get: vi.fn(), set: vi.fn(), delete: vi.fn() };
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => jar) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/http/fetch-with-timeout", () => ({ fetchWithTimeout: vi.fn() }));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/mira/server/anon", () => ({ anonId: vi.fn().mockResolvedValue("anon_1") }));
const verifyOtp = vi.fn();
const signOut = vi.fn().mockResolvedValue({ error: null });
vi.mock("@features/mira/server/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/mira/server/session")>()),
  createMiraSupabase: vi.fn(async () => ({ auth: { verifyOtp, signOut } })),
  getMiraAccount: vi.fn().mockResolvedValue(null),
}));
vi.mock("@features/mira/server/sign-in", () => ({
  mintSignInCode: vi.fn().mockResolvedValue("12345678"),
}));
vi.mock("@features/mira/server/store", () => ({
  getProfile: vi.fn().mockResolvedValue({ name: "Lea" }),
  logMiraEvent: vi.fn(),
  updateProfile: vi.fn().mockResolvedValue(undefined),
  upsertProfileAtSignIn: vi.fn().mockResolvedValue({ name: null, remember_chats: true }),
}));
// Sign-in & security (22 Nov 2026): the device a sign-in records (mira-account-sign-in.test.ts).
vi.mock("@features/mira/server/devices", () => ({
  recordSession: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

import { GET as callback } from "@/app/api/mira/auth/google/callback/route";
import { GET as start } from "@/app/api/mira/auth/google/route";
import MiraPage from "@/app/mira/page";
import MiraStartPage from "@/app/mira/start/page";
import {
  authorizeUrl,
  checkIdToken,
  packStart,
  returnOrigin,
  unpackStart,
} from "@features/mira/server/google";
import { getMiraAccount, safeNext } from "@features/mira/server/session";
import { mintSignInCode } from "@features/mira/server/sign-in";
import { supabaseFetch } from "@features/admin/server/supabase";
import { logMiraEvent, upsertProfileAtSignIn } from "@features/mira/server/store";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";

// The whole product (config.ts MVP_ONLY off): these tests cover what the MVP hides.
vi.mock("@features/mira/server/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/mira/server/config")>()),
  MVP_ONLY: false,
  MIRA_HOME: "/mira/home",
}));

const CLIENT = "123-abc.apps.googleusercontent.com";
const S = {
  state: "state_aaaaaaaaaaaaaaaa",
  verifier: "verifier_bbbbbbbbbbbbbbbbbbbbbbbb",
  nonce: "nonce_cccccccccccccccc",
};
/** The form's choices when nothing optional was ticked and nothing asked to come back to. */
const NONE = { useAssessment: false, next: null };
const CHAT = "6f2c4a1e-1111-4222-8333-944455556666";
const NOW = Date.parse("2026-11-19T23:00:00Z");

function idToken(claims: Record<string, unknown>): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "RS256" })}.${b(claims)}.sig`;
}
const good = {
  iss: "https://accounts.google.com",
  aud: CLIENT,
  exp: NOW / 1000 + 3600,
  nonce: S.nonce,
  email: "Lea.K@Gmail.com",
  email_verified: true,
};

/** A start request clicked on our own sign-up page (the browser says same-origin). */
const own = (url: string) => new Request(url, { headers: { "sec-fetch-site": "same-origin" } });

describe("Google's ID token", () => {
  it("gives the confirmed email only when every claim checks out", () => {
    expect(checkIdToken(idToken(good), CLIENT, S.nonce, NOW)).toEqual({
      email: "lea.k@gmail.com",
      googleRuns: true,
    });
    for (const bad of [
      { aud: "someone-else.apps.googleusercontent.com" },
      { iss: "https://evil.example" },
      { exp: NOW / 1000 - 1 },
      { nonce: "nonce_dddddddddddddddd" },
      { email_verified: false },
      { email: "not-an-email" },
    ]) {
      expect(checkIdToken(idToken({ ...good, ...bad }), CLIENT, S.nonce, NOW)).toBeNull();
    }
    expect(checkIdToken("garbage", CLIENT, S.nonce, NOW)).toBeNull();
    expect(checkIdToken(undefined, CLIENT, S.nonce, NOW)).toBeNull();
  });
});

describe("which addresses Google may vouch for", () => {
  it("Gmail and Workspace on its own domain only, never an address Google merely checked once", () => {
    const runs = (email: string, hd?: string) =>
      checkIdToken(idToken({ ...good, email, ...(hd ? { hd } : {}) }), CLIENT, S.nonce, NOW)
        ?.googleRuns;
    expect(runs("lea@googlemail.com")).toBe(true);
    expect(runs("lea@acme.de", "acme.de")).toBe(true);
    expect(runs("lea@acme.de")).toBe(false);
    expect(runs("lea@acme.de", "other.de")).toBe(false);
    expect(runs("lea@yahoo.com")).toBe(false);
  });
});

describe("the hand-over to Google", () => {
  it("returns only to our own sites, with PKCE and the narrowest scope", () => {
    expect(returnOrigin("https://www.loveiq.org/api/x")).toBe("https://www.loveiq.org");
    expect(returnOrigin("https://staging.loveiq.org/api/x")).toBe("https://staging.loveiq.org");
    expect(returnOrigin("https://loveiq-abc.vercel.app/api/x")).toBeNull();
    const u = new URL(authorizeUrl(CLIENT, "https://www.loveiq.org", S));
    expect(u.searchParams.get("redirect_uri")).toBe(
      "https://www.loveiq.org/api/mira/auth/google/callback"
    );
    expect(u.searchParams.get("scope")).toBe("openid email");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(S.verifier).digest("base64url")
    );
    expect(unpackStart(packStart(S, NONE))).toEqual({ ...S, ...NONE });
    const chosen = { useAssessment: true, next: `/mira?chat=${CHAT}` };
    expect(unpackStart(packStart(S, chosen))).toEqual({ ...S, ...chosen });
    expect(unpackStart(`${packStart(S, NONE)}.extra_eeeeeeeeeeeeeee`)).toBeNull();
    expect(unpackStart([S.state, S.verifier, S.nonce].join("."))).toBeNull();
    expect(unpackStart(`${S.state}.${S.verifier}.${S.nonce}.bnVsbA`)).toBeNull(); // "null"
    expect(unpackStart(undefined)).toBeNull();
  });
});

describe("where a sign-in returns to (next)", () => {
  it("is one of Mira's own pages, spelt exactly, or nothing", () => {
    for (const ok of [
      "/mira",
      `/mira?chat=${CHAT}`,
      "/mira/home",
      "/mira/settings",
      // A Settings section (the session emails' #weekly), and one voice session by its id.
      "/mira/settings#weekly",
      "/mira/settings#security",
      `/mira/recordings/${CHAT}`,
      // A nudge's preferences: beyond a stop they need the sign-in, then back (SEC-R4-2).
      "/mira/nudges",
    ]) {
      expect(safeNext(ok)).toBe(ok);
    }
    for (const bad of [
      "/mira/settings#",
      "/mira/settings#x",
      "/mira/settings#Weekly",
      "/mira/settings#weekly#x",
      "/mira/settings#weekly?x=//evil.example",
      "/mira/settings#../../admin",
      "/mira/home#weekly",
      "/mira/nudges?t=x",
      "/mira/recordings/x",
      `/mira/recordings/${CHAT}/x`,
      `/mira/recordings/${CHAT}#x`,
      "//evil.example",
      "/\\evil.example",
      "https://evil.example/mira",
      "/mira/../admin",
      "/mira/home/../../admin",
      "/miracle",
      "/mira?chat=x",
      `/mira?chat=${CHAT}&then=//evil.example`,
      `/mira?chat=${CHAT}#x`,
      "/mira%2F%2Fevil.example",
      " /mira",
      "/mira\n",
      "/admin",
      "",
      null,
      ["/mira"],
    ]) {
      expect(safeNext(bad)).toBeNull();
    }
  });

  it("a stored chat opened while signed out sends the person to sign in, then back to it", async () => {
    const page = (q: Record<string, string>) => MiraPage({ searchParams: Promise.resolve(q) });
    await expect(page({ chat: CHAT })).rejects.toThrow(
      `redirect:/mira/start?next=${encodeURIComponent(`/mira?chat=${CHAT}`)}`
    );
    // No chat asked for, or not a chat id: the anonymous chat, as before.
    await expect(page({})).resolves.toBeTruthy();
    await expect(page({ chat: "../../admin" })).resolves.toBeTruthy();
    // Signed in: the chat opens.
    vi.mocked(getMiraAccount).mockResolvedValueOnce({ id: "u1", email: "lea@example.com" });
    const el = (await page({ chat: CHAT })) as { props: { initialChatId: string | null } };
    expect(el.props.initialChatId).toBe(CHAT);
  });

  it("an account already signed in on the sign-up page goes straight on to next", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    const startPage = (q: Record<string, string>) =>
      MiraStartPage({ searchParams: Promise.resolve(q) });
    await expect(startPage({ next: `/mira?chat=${CHAT}` })).rejects.toThrow(
      `redirect:/mira?chat=${CHAT}`
    );
    await expect(startPage({ next: "//evil.example" })).rejects.toThrow("redirect:/mira/home");
    vi.mocked(getMiraAccount).mockResolvedValue(null);
  });

  it("back from Google on a browser Mira stopped as under 18: the page refuses at once", async () => {
    vi.mocked(getMiraAccount).mockResolvedValue({ id: "u1", email: "lea@example.com" });
    const startPage = async (q: Record<string, string>) =>
      (await MiraStartPage({ searchParams: Promise.resolve(q) })) as { props: { minor: boolean } };
    jar.get.mockImplementation((name: string) =>
      name === "mira_minor" ? { name, value: "1" } : undefined
    );
    expect((await startPage({ google: "done", about: "1" })).props.minor).toBe(true);
    jar.get.mockReset();
    vi.mocked(supabaseFetch).mockResolvedValue(new Response("[]", { status: 200 }));
    expect((await startPage({ google: "done", about: "1" })).props.minor).toBe(false);
    vi.mocked(getMiraAccount).mockResolvedValue(null);
  });

  // R4-CORE-1: signed out, a stopped browser got the sign-up form, the 18+ tick and a code.
  it("signed out on a browser Mira stopped as under 18: the page refuses at once, too", async () => {
    const startPage = async (q: Record<string, string>) =>
      (await MiraStartPage({ searchParams: Promise.resolve(q) })) as { props: { minor: boolean } };
    jar.get.mockImplementation((name: string) =>
      name === "mira_minor" ? { name, value: "1" } : undefined
    );
    expect((await startPage({})).props.minor).toBe(true);
    expect((await startPage({ next: "/mira/goals" })).props.minor).toBe(true);
    jar.get.mockReset();
    expect((await startPage({})).props.minor).toBe(false);
    // Google's callback refused a stopped browser.
    expect((await startPage({ google: "minor" })).props.minor).toBe(true);
  });
});

describe("GET /api/mira/auth/google", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MIRA_GOOGLE_CLIENT_ID = CLIENT;
    process.env.MIRA_GOOGLE_CLIENT_SECRET = "secret";
  });

  it("ignores ticks another site's link sets: back to the form, nothing kept", async () => {
    const q = "adult=1&terms=1&consent=1&assessment=1&share=1";
    for (const headers of [
      { "sec-fetch-site": "cross-site" },
      { referer: "https://evil.example/page" },
      {} as Record<string, string>,
    ]) {
      const res = await start(
        new Request(`https://www.loveiq.org/api/mira/auth/google?${q}`, { headers })
      );
      expect(res.headers.get("location")).toBe("https://www.loveiq.org/mira/start?google=ticks");
    }
    expect(jar.set).not.toHaveBeenCalled();
    // A browser without Sec-Fetch-Site that came from our own page still goes on.
    const ours = await start(
      new Request(`https://www.loveiq.org/api/mira/auth/google?${q}`, {
        headers: { referer: "https://www.loveiq.org/mira/start" },
      })
    );
    expect(ours.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2/);
  });

  it("needs the three ticks, then sends the person to Google with a one-use cookie", async () => {
    const noTicks = await start(new Request("https://www.loveiq.org/api/mira/auth/google"));
    expect(noTicks.headers.get("location")).toBe("https://www.loveiq.org/mira/start?google=ticks");

    const res = await start(
      own("https://www.loveiq.org/api/mira/auth/google?adult=1&terms=1&consent=1")
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2/);
    expect(jar.set).toHaveBeenCalledWith(
      "mira-google",
      expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+\.[\w-]+$/),
      expect.objectContaining({ httpOnly: true, path: "/api/mira/auth/google", maxAge: 600 })
    );
    // Nothing optional ticked, nowhere to return to.
    expect(unpackStart(vi.mocked(jar.set).mock.calls[0]![1])).toMatchObject(NONE);
  });

  it("keeps the optional ticks and a Mira page to return to, and nothing else, for the callback", async () => {
    const next = encodeURIComponent(`/mira?chat=${CHAT}`);
    await start(
      own(
        `https://www.loveiq.org/api/mira/auth/google?adult=1&terms=1&consent=1&assessment=1&share=1&next=${next}`
      )
    );
    // The rating box is gone: an older page's `share=1` changes nothing.
    expect(unpackStart(vi.mocked(jar.set).mock.calls[0]![1])).toEqual({
      ...S,
      ...{ state: expect.any(String), verifier: expect.any(String), nonce: expect.any(String) },
      useAssessment: true,
      next: `/mira?chat=${CHAT}`,
    });
    vi.mocked(jar.set).mockClear();
    await start(
      own(
        "https://www.loveiq.org/api/mira/auth/google?adult=1&terms=1&consent=1&assessment=yes&next=%2F%2Fevil.example"
      )
    );
    expect(unpackStart(vi.mocked(jar.set).mock.calls[0]![1])).toMatchObject(NONE);
    // A refusal keeps where the person was going, for the emailed code.
    const ticks = await start(own(`https://www.loveiq.org/api/mira/auth/google?next=${next}`));
    expect(ticks.headers.get("location")).toBe(
      `https://www.loveiq.org/mira/start?google=ticks&next=${next}`
    );
  });

  it("behind AWS, where Next sees its own listen address, still hands over for the visitor's site", async () => {
    // CloudFront → Caddy → Next standalone: request.url is https://0.0.0.0:3000/…, and Caddy passes
    // the visitor's allow-listed host as Host (shared/http/public-url.ts).
    const res = await start(
      new Request("https://0.0.0.0:3000/api/mira/auth/google?adult=1&terms=1&consent=1", {
        headers: { "sec-fetch-site": "same-origin", host: "staging.loveiq.org" },
      })
    );
    const to = res.headers.get("location") ?? "";
    expect(to).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2/);
    expect(new URL(to).searchParams.get("redirect_uri")).toBe(
      "https://staging.loveiq.org/api/mira/auth/google/callback"
    );
  });

  it("stays hidden without the Google client", async () => {
    delete process.env.MIRA_GOOGLE_CLIENT_SECRET;
    const res = await start(
      own("https://www.loveiq.org/api/mira/auth/google?adult=1&terms=1&consent=1")
    );
    expect(res.headers.get("location")).toBe("https://www.loveiq.org/mira/start?google=off");
  });
});

describe("GET /api/mira/auth/google/callback", () => {
  const back = (q: string) =>
    callback(new Request(`https://www.loveiq.org/api/mira/auth/google/callback?${q}`));

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MIRA_GOOGLE_CLIENT_ID = CLIENT;
    process.env.MIRA_GOOGLE_CLIENT_SECRET = "secret";
    jar.get.mockReturnValue({ value: packStart(S, NONE) });
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.mocked(fetchWithTimeout).mockImplementation(
      async () => new Response(JSON.stringify({ id_token: idToken(good) }), { status: 200 })
    );
    verifyOtp.mockResolvedValue({
      data: { user: { id: "u1", email: "lea.k@gmail.com" } },
      error: null,
    });
    vi.mocked(supabaseFetch).mockImplementation(async () => new Response("[]", { status: 200 }));
  });

  it("signs in with the confirmed email and asks 'About you' when there's no name yet", async () => {
    const res = await back(`code=abc&state=${S.state}`);
    expect(res.headers.get("location")).toBe(
      "https://www.loveiq.org/mira/start?google=done&about=1"
    );
    expect(mintSignInCode).toHaveBeenCalledWith("lea.k@gmail.com");
    expect(verifyOtp).toHaveBeenCalledWith({
      email: "lea.k@gmail.com",
      token: "12345678",
      type: "email",
    });
    expect(upsertProfileAtSignIn).toHaveBeenCalledWith(
      "u1",
      "lea.k@gmail.com",
      expect.any(String),
      { useAssessment: false }
    );
    expect(logMiraEvent).toHaveBeenCalledWith(
      "signup_completed",
      expect.objectContaining({ userId: "u1" }),
      { method: "google" }
    );
    // The PKCE verifier went to Google, and the start cookie is gone.
    const sent = String(vi.mocked(fetchWithTimeout).mock.calls[0]![1]!.body);
    expect(new URLSearchParams(sent).get("code_verifier")).toBe(S.verifier);
    expect(jar.delete).toHaveBeenCalledWith({ name: "mira-google", path: "/api/mira/auth/google" });
  });

  it("records the optional ticks with the consent and goes on to next, checked again", async () => {
    const chosen = { useAssessment: true, next: `/mira?chat=${CHAT}` };
    jar.get.mockReturnValue({ value: packStart(S, chosen) });
    const res = await back(`code=abc&state=${S.state}`);
    expect(upsertProfileAtSignIn).toHaveBeenCalledWith(
      "u1",
      "lea.k@gmail.com",
      expect.any(String),
      { useAssessment: true }
    );
    expect(res.headers.get("location")).toBe(
      `https://www.loveiq.org/mira/start?google=done&about=1&next=${encodeURIComponent(chosen.next)}`
    );
    // A Settings section comes back from Google too (a session email's "#weekly").
    jar.get.mockReturnValue({ value: packStart(S, { ...chosen, next: "/mira/settings#weekly" }) });
    expect((await back(`code=abc&state=${S.state}`)).headers.get("location")).toBe(
      "https://www.loveiq.org/mira/start?google=done&about=1&next=%2Fmira%2Fsettings%23weekly"
    );
    // A cookie whose next isn't a Mira page (it was edited) goes Home, the usual way.
    jar.get.mockReturnValue({ value: packStart(S, { ...chosen, next: "https://evil.example" }) });
    const edited = await back(`code=abc&state=${S.state}`);
    expect(edited.headers.get("location")).toBe(
      "https://www.loveiq.org/mira/start?google=done&about=1"
    );
  });

  it("refuses a foreign state, a missing cookie, a cancel and a bad token", async () => {
    const at = async (q: string) => (await back(q)).headers.get("location");
    expect(await at("code=abc&state=state_zzzzzzzzzzzzzzzz")).toMatch(/google=failed$/);
    expect(await at("error=access_denied")).toMatch(/google=cancelled$/);
    jar.get.mockReturnValueOnce(undefined);
    expect(await at(`code=abc&state=${S.state}`)).toMatch(/google=failed$/);
    vi.mocked(fetchWithTimeout).mockResolvedValueOnce(
      new Response(JSON.stringify({ id_token: idToken({ ...good, nonce: "x" }) }), { status: 200 })
    );
    expect(await at(`code=abc&state=${S.state}`)).toMatch(/google=failed$/);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  // 23 Nov 2026 (Eman): team addresses may use Google too. Mira's session sits in its own cookie,
  // which the admin panel never reads, and staff could already sign in with the emailed code; for a
  // Gmail or Workspace address Google is as sure of the inbox as that code is.
  it("sends addresses Google doesn't run to the emailed code, and signs staff in like anyone", async () => {
    const at = async () => (await back(`code=abc&state=${S.state}`)).headers.get("location");
    vi.mocked(fetchWithTimeout).mockResolvedValueOnce(
      new Response(JSON.stringify({ id_token: idToken({ ...good, email: "lea@yahoo.com" }) }), {
        status: 200,
      })
    );
    expect(await at()).toMatch(/google=other$/);
    expect(mintSignInCode).not.toHaveBeenCalled();
    vi.mocked(supabaseFetch).mockImplementation(async (path: string) =>
      String(path).includes("admin_users")
        ? new Response(JSON.stringify([{ email: "lea.k@gmail.com" }]), { status: 200 })
        : new Response("[]", { status: 200 })
    );
    expect(await at()).toBe("https://www.loveiq.org/mira/start?google=done&about=1");
    expect(mintSignInCode).toHaveBeenCalledWith("lea.k@gmail.com");
  });

  it("signs out again when the profile can't be saved, so the next try starts clean", async () => {
    vi.mocked(upsertProfileAtSignIn).mockRejectedValueOnce(new Error("db down"));
    const res = await back(`code=abc&state=${S.state}`);
    expect(res.headers.get("location")).toMatch(/google=failed$/);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(logMiraEvent).not.toHaveBeenCalled();
  });
});
