import { NextResponse } from "next/server";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

// Amazon SES sends every email: its keys are the email check, as required as the database's.
const REQUIRED_ENV_VARS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SES_ACCESS_KEY_ID",
  "SES_SECRET_ACCESS_KEY",
];

// Liveness probe. Externally reachable (uptime monitors, load balancers) so the
// response body MUST NOT reveal which env vars are missing, which third-party
// services are configured, or anything else that helps an attacker fingerprint
// the deployment. Diagnostics live in the server logs only.
//
// CRITICALITY — what makes this probe return 503 ("the site is down"):
//   • a required env var is missing (real misconfiguration), or
//   • Supabase is unreachable (the datastore the whole app depends on).
// Email, Stripe and the KV store are NOT liveness-critical: email is sent
// after-response (non-blocking), checkout is togglable, and the rate limiter
// falls back to an in-memory store. A blip in any of them leaves the site fully
// usable, so none of them flips the probe to 503 (Stripe and KV are PINGED FOR
// OBSERVABILITY and logged; SES is not called). This prevents a non-critical provider hiccup from paging
// on-call with a bogus "service is down" alert (see the 2026-07-01 Resend blip
// that fired a false UptimeRobot outage while every real dependency was up).

// Route 53 waits 2 seconds for this whole answer (the `SiteDown` alarm). KV and Stripe are asked at
// the same time, so a hanging one costs a second of it, and so do both.
const OPTIONAL_PING_TIMEOUT_MS = 1000;

async function pingSupabase(): Promise<boolean> {
  if (!supabaseRestUrl() || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
  // Retry once: a single dropped/slow response shouldn't read as "DB down" when
  // Supabase is actually healthy — this is the one liveness-critical dependency,
  // so a transient blip must not surface as a hard 503.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      // One id from a table that always has rows: proves PostgREST and the database answer. Not the
      // API root: with the service key that is the whole OpenAPI description (855 KB), a catalog
      // query and ~1 MB of PostgREST memory on every health check (PostgREST was killed at its
      // memory cap nine times on 4-5 Dec 2026).
      const res = await fetchWithTimeout(
        `${supabaseRestUrl()}/rest/v1/survey_submission?select=id&limit=1`,
        {
          headers: {
            apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
          },
          cache: "no-store",
          timeoutMs: 4000,
        }
      );
      if (res.ok) return true;
    } catch {
      // fall through and retry
    }
  }
  return false;
}

// KV is OPTIONAL — when unset we fall back to an in-memory rate-limit store.
// Returns null when not configured (don't penalize healthy), boolean otherwise.
async function pingKv(): Promise<boolean | null> {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  try {
    // The body form of Upstash's REST API (a command as a JSON array, POSTed to the root): the
    // host's Redis bridge (serverless-redis-http) answers only this form, not `GET /ping`.
    const res = await fetchWithTimeout(`${url.replace(/\/+$/, "")}/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["PING"]),
      cache: "no-store",
      timeoutMs: OPTIONAL_PING_TIMEOUT_MS,
    });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { result?: unknown } | null;
    return body?.result === "PONG";
  } catch {
    return false;
  }
}

// R-23: Stripe is OPTIONAL on this site — paywall can be toggled off via env.
// When STRIPE_SECRET_KEY is unset, return null (not unhealthy). Probe is a
// GET against a Stripe API endpoint that requires auth but does NO billing
// operation. GET /v1/balance is the canonical "is Stripe reachable" check
// used by other apps; it's read-only and cheap.
async function pingStripe(): Promise<boolean | null> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  try {
    const res = await fetchWithTimeout("https://api.stripe.com/v1/balance", {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      timeoutMs: OPTIONAL_PING_TIMEOUT_MS,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function GET() {
  const missingEnv = REQUIRED_ENV_VARS.filter((envName) => !process.env[envName]);

  const [supabaseOk, kvOk, stripeOk] = await Promise.all([pingSupabase(), pingKv(), pingStripe()]);

  // Liveness = required env present + the core datastore reachable. Nothing
  // else can flip the site to "down".
  const healthy = missingEnv.length === 0 && supabaseOk;

  // Non-critical dependencies that are configured but currently unreachable.
  // The site still serves users; we surface this at `warn` for observability
  // (Vercel logs) without failing the probe or paging on-call.
  const degraded = kvOk === false || stripeOk === false;

  if (!healthy) {
    // Real outage: missing config or the core datastore is down. Diagnostic
    // detail goes to the server log so operators can debug without leaking
    // config to anonymous callers.
    logger.warn(
      { missingEnvCount: missingEnv.length, missingEnv, supabaseOk, kvOk, stripeOk },
      "Health check failed (core dependency down)"
    );
  } else if (degraded) {
    logger.warn(
      { kvOk, stripeOk },
      "Health check degraded — a non-critical dependency is unreachable (site still up)"
    );
  }

  return NextResponse.json(
    { ok: healthy },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    }
  );
}
