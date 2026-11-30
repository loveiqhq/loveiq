import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Host-sidecar token source (Azure): a sidecar writes the OIDC JWT to GOOGLE_OIDC_TOKEN_FILE.
 * Precedence: explicit param / request header, then VERCEL_OIDC_TOKEN, then the file.
 */

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({ default: log }));

const stsSubjects: string[] = [];
let iamCalls = 0;
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("sts.googleapis.com")) {
      stsSubjects.push(JSON.parse(String(init?.body)).subjectToken);
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: "fed" }),
        text: async () => "",
      };
    }
    iamCalls++;
    return {
      ok: true,
      status: 200,
      json: async () => ({ accessToken: "sa-token", expireTime: "2099-01-01T00:00:00Z" }),
      text: async () => "",
    };
  }),
}));

import {
  clearGoogleTokenCache,
  getGoogleAccessToken,
  googleCredentialShape,
} from "@shared/http/google-oauth";

const ENV = [
  "GOOGLE_OAUTH_ACCESS_TOKEN",
  "GOOGLE_SERVICE_ACCOUNT_KEY",
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GOOGLE_OAUTH_REFRESH_TOKEN",
  "VERCEL_OIDC_TOKEN",
  "GOOGLE_OIDC_TOKEN_FILE",
  "GOOGLE_WORKLOAD_IDENTITY_AUDIENCE",
  "GOOGLE_IMPERSONATE_SERVICE_ACCOUNT",
] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const dir = mkdtempSync(join(tmpdir(), "oidc-file-"));
const file = join(dir, "google-oidc.jwt");
const FILE_TOKEN = "file.secret.jwt";

beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  process.env.GOOGLE_WORKLOAD_IDENTITY_AUDIENCE = "//iam.example/aud";
  process.env.GOOGLE_IMPERSONATE_SERVICE_ACCOUNT = "sa@example.iam.gserviceaccount.com";
  process.env.GOOGLE_OIDC_TOKEN_FILE = file;
  writeFileSync(file, `${FILE_TOKEN}\n`);
  stsSubjects.length = 0;
  iamCalls = 0;
  Object.values(log).forEach((f) => f.mockClear());
  clearGoogleTokenCache();
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const logged = () => JSON.stringify(Object.values(log).flatMap((f) => f.mock.calls));

describe("GOOGLE_OIDC_TOKEN_FILE", () => {
  it("is used when nothing else supplies a token", async () => {
    expect(await getGoogleAccessToken()).toBe("sa-token");
    expect(stsSubjects).toEqual([FILE_TOKEN]);
    expect(googleCredentialShape()).toContain("oidcsrc=file");
  });

  it("loses to an explicit token (request header)", async () => {
    await getGoogleAccessToken(Date.now(), "header.jwt");
    expect(stsSubjects).toEqual(["header.jwt"]);
    expect(googleCredentialShape("header.jwt")).toContain("oidcsrc=request");
  });

  it("loses to VERCEL_OIDC_TOKEN", async () => {
    process.env.VERCEL_OIDC_TOKEN = "vercel.jwt";
    await getGoogleAccessToken();
    expect(stsSubjects).toEqual(["vercel.jwt"]);
    expect(googleCredentialShape()).toContain("oidcsrc=env");
  });

  it("picks up a rotated file, while a still-valid access token is reused", async () => {
    await getGoogleAccessToken();
    writeFileSync(file, "rotated.jwt");
    await getGoogleAccessToken();
    expect(stsSubjects).toEqual([FILE_TOKEN]); // cached access token, no new exchange
    expect(iamCalls).toBe(1);
    clearGoogleTokenCache();
    await getGoogleAccessToken();
    expect(stsSubjects).toEqual([FILE_TOKEN, "rotated.jwt"]);
  });

  it.each([
    ["missing", () => (process.env.GOOGLE_OIDC_TOKEN_FILE = join(dir, "nope.jwt"))],
    ["empty", () => writeFileSync(file, "  \n")],
    ["relative", () => (process.env.GOOGLE_OIDC_TOKEN_FILE = "google-oidc.jwt")],
  ])("behaves like no token when the file is %s", async (_n, arrange) => {
    arrange();
    expect(await getGoogleAccessToken()).toBeNull();
    expect(stsSubjects).toEqual([]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(googleCredentialShape()).toContain("oidc=0");
    expect(googleCredentialShape()).toContain("oidcsrc=none");
  });

  it("never puts the token in a log line", async () => {
    await getGoogleAccessToken();
    writeFileSync(file, "");
    clearGoogleTokenCache();
    await getGoogleAccessToken();
    expect(logged()).not.toContain(FILE_TOKEN);
    expect(googleCredentialShape()).not.toContain(FILE_TOKEN);
  });
});
