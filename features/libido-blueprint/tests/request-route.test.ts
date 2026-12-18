/**
 * POST /api/libido-blueprint/request: the report's reminder and notify-me requests. Off unless the
 * feature is on, the usual CSRF / rate / input gates, only on an unlocked report found by its token,
 * one row per report and kind (on_conflict), and turning it off keeps the row with cancelled_at.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));

import { POST } from "@/app/api/libido-blueprint/request/route";
import { supabaseFetch } from "@features/admin/server/supabase";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

const TOKEN = "A".repeat(32);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/libido-blueprint/request", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
      body: JSON.stringify({ token: TOKEN, ...body }),
    })
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let report: { id: string; unlocked_at: string | null }[] = [];
let write: Response;
const upsert = () =>
  vi
    .mocked(supabaseFetch)
    .mock.calls.find(([url]) => String(url).includes("/libido_blueprint_request"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  report = [{ id: "r1", unlocked_at: "2026-12-18T19:00:00Z" }];
  write = new Response(null, { status: 201 });
  vi.mocked(supabaseFetch).mockImplementation(async (url) =>
    String(url).includes("/libido_blueprint_request") ? write : json(report)
  );
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/libido-blueprint/request", () => {
  it("is off unless LIBIDO_BLUEPRINT_ENABLED is true", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "");
    expect((await post({ kind: "therapist", on: true })).status).toBe(404);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses a request without the CSRF token, and past the rate limit", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await post({ kind: "therapist", on: true })).status).toBe(403);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await post({ kind: "therapist", on: true })).status).toBe(429);
    expect(upsert()).toBeUndefined();
  });

  it.each([
    ["an unknown kind", { kind: "newsletter", on: true }],
    ["a reminder without its day", { kind: "retake_reminder", on: true }],
    ["a reminder in the past", { kind: "retake_reminder", on: true, remindOn: inDays(-1) }],
    ["a reminder years away", { kind: "retake_reminder", on: true, remindOn: inDays(500) }],
    ["a price that isn't one", { kind: "novelty_guide", on: true, price: "<b>9</b>" }],
    ["an extra field", { kind: "therapist", on: true, email: "a@b.c" }],
    ["a malformed token", { kind: "therapist", on: true, token: "../x" }],
  ])("refuses %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(upsert()).toBeUndefined();
  });

  it("answers 404 for a token it doesn't know and 403 before payment", async () => {
    report = [];
    expect((await post({ kind: "therapist", on: true })).status).toBe(404);
    report = [{ id: "r1", unlocked_at: null }];
    expect((await post({ kind: "therapist", on: true })).status).toBe(403);
    expect(upsert()).toBeUndefined();
  });

  it("stores a reminder once per report, with its day", async () => {
    const day = inDays(28);
    expect((await post({ kind: "retake_reminder", on: true, remindOn: day })).status).toBe(200);
    const [url, init] = upsert()!;
    expect(String(url)).toContain("on_conflict=response_id,kind");
    expect(new Headers(init!.headers).get("Prefer")).toContain("resolution=merge-duplicates");
    expect(JSON.parse(String(init!.body))).toMatchObject({
      response_id: "r1",
      kind: "retake_reminder",
      remind_on: day,
      price: null,
      cancelled_at: null,
    });
  });

  it("keeps the chosen price only for the guide that isn't written yet", async () => {
    await post({ kind: "novelty_guide", on: true, price: "€3,99" });
    expect(JSON.parse(String(upsert()![1]!.body))).toMatchObject({ price: "€3,99" });
    vi.mocked(supabaseFetch).mockClear();
    await post({ kind: "stress_guide", on: true, price: "€3,99" });
    expect(JSON.parse(String(upsert()![1]!.body))).toMatchObject({ price: null });
  });

  it("turning it off stamps cancelled_at and leaves the day and price as they were", async () => {
    expect((await post({ kind: "retake_reminder", on: false })).status).toBe(200);
    const body = JSON.parse(String(upsert()![1]!.body));
    expect(body.cancelled_at).toEqual(expect.any(String));
    expect(body).not.toHaveProperty("remind_on");
    expect(body).not.toHaveProperty("price");
  });

  it("answers 500 when the row can't be written", async () => {
    write = new Response("nope", { status: 500 });
    expect((await post({ kind: "therapist", on: true })).status).toBe(500);
  });
});
