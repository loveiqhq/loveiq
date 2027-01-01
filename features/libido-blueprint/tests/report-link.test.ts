/**
 * A report has one private link. It's made from the report's id with a key only the server holds, so
 * a later email can carry it again although we keep only its hash (reportLink, server/store.ts).
 */
import { createHash, createHmac } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { supabaseFetch } from "@features/admin/server/supabase";
import { LIBIDO_REPORT_PATH_REGEX } from "@features/libido-blueprint/logic/payment";
import {
  reportCounter,
  reportLink,
  reportPathAgain,
  reportPathOf,
  reportStepsId,
} from "@features/libido-blueprint/server/store";
import { makeToken } from "@features/mira/server/nudges";
import { signingKey } from "@shared/auth/signing-key";
import { generateUnsubscribeToken } from "@shared/emails/unsubscribe-token";

vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));

const ID = "5f0e2b1c-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const OTHER = "0b7c3f8e-2d4a-4c1e-9f3b-5a6d7e8f9a0b";
const SECRET = "a-secret-for-the-report-links";
const tokenOf = (path: string) => path.split("/").at(-1)!;

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("UNSUBSCRIBE_SECRET", SECRET);
  vi.stubEnv("SHARE_VERIFY_SECRET", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key-for-the-tests");
});

describe("a report's private link", () => {
  it("is the same each time for one report and another for every other, with its hash to keep", () => {
    const { path, hash } = reportLink(ID);
    expect(path).toMatch(LIBIDO_REPORT_PATH_REGEX);
    // 24 bytes of the signature, as many as the random tokens had.
    expect(tokenOf(path)).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(hash).toBe(createHash("sha256").update(tokenOf(path)).digest("hex"));
    expect(reportLink(ID)).toEqual({ path, hash });
    expect(reportLink(OTHER).path).not.toBe(path);
  });

  it("can't be made without the server's secret, nor from anything else we sign with it", () => {
    const token = tokenOf(reportLink(ID).path);
    const plain = (key: string | Buffer, data: string) =>
      createHmac("sha256", key).update(data).digest("base64url");
    expect(plain(SECRET, ID)).not.toContain(token);
    expect(plain(ID, SECRET)).not.toContain(token);
    expect(makeToken("prefs", ID)).not.toContain(token);
    expect(generateUnsubscribeToken(ID, SECRET)).not.toContain(token);
    expect(signingKey("mira-nudge-links/v1")).not.toEqual(signingKey("libido-report-link/v1"));
    vi.stubEnv("UNSUBSCRIBE_SECRET", "another-secret-altogether");
    expect(reportLink(ID).path).not.toContain(token);
  });

  it("is a random one while there's no secret worth signing with", () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "short");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const { path, hash } = reportLink(ID);
    expect(path).toMatch(LIBIDO_REPORT_PATH_REGEX);
    expect(reportLink(ID).path).not.toBe(path);
    expect(reportPathAgain({ id: ID, report_token_hash: hash })).toBeNull();
  });
});

describe("the same link in a later email", () => {
  it("is given only while it still opens the report", () => {
    const { path, hash } = reportLink(ID);
    expect(reportPathAgain({ id: ID, report_token_hash: hash })).toBe(path);
    // Erased: the row stays, without its hash.
    expect(reportPathAgain({ id: ID, report_token_hash: null })).toBeNull();
    // Another report's row, and a link from before these were made from the id.
    expect(reportPathAgain({ id: OTHER, report_token_hash: hash })).toBeNull();
    // The secret changed since: the link sent then still opens it, but we can't make it again.
    vi.stubEnv("UNSUBSCRIBE_SECRET", "another-secret-altogether");
    expect(reportPathAgain({ id: ID, report_token_hash: hash })).toBeNull();
  });
});

describe("the link of one report by its id", () => {
  it("is null when there's no such report or it can't be looked up", async () => {
    const { path, hash } = reportLink(ID);
    vi.mocked(supabaseFetch)
      .mockResolvedValueOnce(Response.json([{ id: ID, report_token_hash: hash }]))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await reportPathOf(ID)).toBe(path);
    expect(vi.mocked(supabaseFetch).mock.calls[0]![0]).toContain(`&id=eq.${ID}&`);
    expect(await reportPathOf(ID)).toBeNull();
    expect(await reportPathOf(ID)).toBeNull();
  });
});

describe("a report's steps in our own count", () => {
  it("are found from the report's id, so an export or erasure reaches them", () => {
    const report = { created_at: "2026-12-01T23:30:00+00:00", unlocked_at: null };
    expect(reportStepsId(ID)).toBe(reportCounter(tokenOf(reportLink(ID).path), report)!.visitor_id);
    expect(reportStepsId(OTHER)).not.toBe(reportStepsId(ID));
  });
});
