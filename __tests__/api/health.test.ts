import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { delay, http, HttpResponse } from "msw";
import { server } from "../__fixtures__/msw-server";

import logger from "@shared/observability/logger";
import { GET } from "../../app/api/health/route";

// `/api/health` is publicly reachable (uptime monitors, load balancers).
// The response body must NOT reveal which env vars are missing or which
// services are configured — that's a deployment-fingerprinting leak. The
// tests below pin the minimal `{ ok: boolean }` contract; diagnostic detail
// must stay in server logs only.
//
// This file is the MSW-migration reference. Pattern: register URL-scoped
// handlers via `server.use(...)` inside each test, instead of a
// global `vi.mock("@shared/http/fetch-with-timeout")`. MSW intercepts the native
// `fetch` call inside `fetchWithTimeout`, so the wrapper is exercised end-to-
// end.

// The database check reads one id: the API's root (its whole OpenAPI description, 855 KB with the
// service key) cost PostgREST a catalog query and ~1 MB of memory on every health check.
const ONE_ROW = "https://test.supabase.co/rest/v1/survey_submission";
const okSupabase = http.get(ONE_ROW, ({ request }) => {
  const q = new URL(request.url).searchParams;
  return q.get("select") === "id" && q.get("limit") === "1"
    ? HttpResponse.json([{ id: 1 }], { status: 200 })
    : HttpResponse.json({ message: "unexpected query" }, { status: 400 });
});

describe("GET /api/health", () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    process.env.SES_ACCESS_KEY_ID = "AKIATEST";
    process.env.SES_SECRET_ACCESS_KEY = "test-secret";
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("returns 200 with only { ok: true } when all checks pass", async () => {
    server.use(okSupabase);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");

    const json = await res.json();
    expect(json).toEqual({ ok: true });
  });

  it("returns 503 when Supabase returns non-ok status", async () => {
    server.use(http.get(ONE_ROW, () => HttpResponse.json({ error: "boom" }, { status: 503 })));

    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });

  it("returns 503 when Supabase ping throws", async () => {
    server.use(http.get(ONE_ROW, () => HttpResponse.error()));

    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });

  // Stripe/KV are NOT liveness-critical — a transient blip in either leaves the
  // site fully usable (checkout is togglable, the rate limiter falls back to
  // in-memory). They must NOT flip the probe to 503 (an email provider's blip
  // caused a false "site down" page on 2026-07-01).
  it("returns 200 (degraded, not down) when KV is configured but unreachable", async () => {
    process.env.KV_REST_API_URL = "https://kv.test.upstash.io";
    process.env.KV_REST_API_TOKEN = "kv_test";
    server.use(
      okSupabase,
      http.post("https://kv.test.upstash.io/", () => HttpResponse.error())
    );

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  // KV is our own Redis behind serverless-redis-http (6 Dec 2026), which answers Upstash's
  // body-style API only: a command as a JSON array POSTed to the root, never `GET /ping`.
  it("pings KV with a body-style PING that the host's Redis bridge answers", async () => {
    process.env.KV_REST_API_URL = "http://srh:8079";
    process.env.KV_REST_API_TOKEN = "kv_test";
    let pinged = false;
    server.use(
      okSupabase,
      http.post("http://srh:8079/", async ({ request }) => {
        pinged =
          request.headers.get("authorization") === "Bearer kv_test" &&
          JSON.stringify(await request.json()) === '["PING"]';
        return HttpResponse.json({ result: "PONG" });
      })
    );
    const warn = vi.spyOn(logger, "warn");

    const res = await GET();
    expect(res.status).toBe(200);
    expect(pinged).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("returns 200 (degraded, not down) when Stripe is configured but unreachable", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    server.use(
      okSupabase,
      http.get("https://api.stripe.com/v1/balance", () => HttpResponse.error())
    );

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  // Route 53 takes an answer slower than 2 seconds for "site down", which rings the on-call phone.
  it("still answers in time, 200, when KV and Stripe both hang", async () => {
    process.env.KV_REST_API_URL = "https://kv.test.upstash.io";
    process.env.KV_REST_API_TOKEN = "kv_test";
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    server.use(
      okSupabase,
      http.post("https://kv.test.upstash.io/", () => delay("infinite")),
      http.get("https://api.stripe.com/v1/balance", () => delay("infinite"))
    );

    const started = performance.now();
    expect((await GET()).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  // The checkout alarm finds this line in the logs by its words, and infra's tests don't run when
  // only app/ changes: a reworded message would switch that half of the alarm off unnoticed.
  it("logs an unreachable Stripe in the words the checkout alarm listens for", async () => {
    const [, words] = /\$\.log\.msg = "([^"*]+)\*"/.exec(
      readFileSync("infra/lib/host-stack.ts", "utf8")
    )!;
    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    server.use(
      okSupabase,
      http.get("https://api.stripe.com/v1/balance", () => HttpResponse.error())
    );
    const warn = vi.spyOn(logger, "warn");

    await GET();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ stripeOk: false }),
      expect.stringMatching(`^${words}`)
    );
    warn.mockRestore();
  });

  it("returns 200 when KV is unconfigured (in-memory fallback active)", async () => {
    server.use(okSupabase);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("does NOT leak which env var is missing in the public response", async () => {
    delete process.env.SES_SECRET_ACCESS_KEY;
    server.use(okSupabase);

    const res = await GET();
    expect(res.status).toBe(503);

    const json = await res.json();
    expect(json).toEqual({ ok: false });
    // Response must contain no env var names, no service-status fields.
    expect(JSON.stringify(json)).not.toMatch(/SES_|SUPABASE|env|supabase|kv/i);
  });

  // Amazon SES sends every email: both its keys are as required as the database's.
  it("returns 503 without both SES keys, 200 once they are set", async () => {
    server.use(okSupabase);
    delete process.env.SES_ACCESS_KEY_ID;
    expect((await GET()).status).toBe(503);

    process.env.SES_ACCESS_KEY_ID = "AKIATEST";
    delete process.env.SES_SECRET_ACCESS_KEY;
    expect((await GET()).status).toBe(503);

    process.env.SES_SECRET_ACCESS_KEY = "test-secret";
    expect((await GET()).status).toBe(200);
  });

  it("returns 503 when SUPABASE_URL is absent", async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });
});
