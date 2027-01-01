/**
 * F-12: System kill-switch flags.
 *
 * Read by route gates to disable features without redeploying. Cached
 * in-process for 30 s — flips propagate across Vercel instances within
 * that window. Fails OPEN on Supabase error (returns the default value
 * for the flag): a kill switch that requires Supabase to be up isn't
 * useful when Supabase is down.
 *
 * Canonical flags (see migrations 20260525120100, 20260531120000):
 *   survey_submissions
 *   nurture_sequence
 *   report_paywall_enforced
 *   chapter_nudge
 *   pricing_uplift_enabled   — when OFF, all per-visitor price boosts are paused (base prices only)
 *   pay_to_start_checkout    — when OFF, pay to start is retired (27 Nov 2026): its checkout sells
 *                              nothing and proxy.ts sends visitors to its two offer pages to /survey
 *                              (20261018120000; read default ON)
 *   unlock_feedback          — when OFF, the "why didn't you unlock?" email stops (20261019120000)
 *   report_initial_unlock_gate — when ON, surveys submitted from then on meet the EUR 1.99
 *                              gate before their report (20261020090000; read default OFF)
 *   initial_unlock_gift_email  — when ON, E07 gifts the Core Archetype on day 1 to 80% of
 *                              the gate's non-payers (20261020090000; read default OFF)
 *   email_*                    — the email journeys' switches, one per new or redesigned email
 *                              (20261108230000; read default OFF: features/email-journeys)
 *   email_libido_*             — the Libido Blueprint's follow-ups, one per email (20261229230000,
 *                              seeded off; read default OFF: features/libido-blueprint/logic/journey.ts)
 *   survey_sheet_*             — the sheets between survey questions, one per sheet (read
 *                              default OFF, no row needed: features/survey/server/sheetSwitches.ts;
 *                              survey_sheet_upsell's row is seeded off, 20261213010000, for the
 *                              admin switch API)
 *   survey_2                   — Survey 2.0 for fresh runs (read default OFF, no row needed:
 *                              features/survey/server/survey2Switch.ts)
 *   survey_2_details           — the test of Survey 2.0's last questions, versions A and B
 *                              (20261218120000, seeded off; read default OFF:
 *                              features/survey/server/survey2Switch.ts)
 *   survey_2_micro_rewards     — the six micro-rewards in Survey 2.0, half of new runs
 *                              (20261219120000, seeded off; read default OFF:
 *                              features/survey/server/survey2Switch.ts)
 *   landing_skip_test          — the "Skip the landing page" test: of the people who arrive at /, a
 *                              third see the page, a third go straight to the survey and a third
 *                              to its first question (20261230120000, seeded off; read default
 *                              OFF: proxy.ts)
 *   survey_guide_all           — the short guide for every run, each keeping its own consent and
 *                              questions (20261208150000, seeded off; read default OFF:
 *                              features/survey/server/guideSwitch.ts)
 *   crons_on_aws               — pause switch for every scheduled cron (read default ON, no row
 *                              needed: shared/http/cron-platform.ts; crons_on_vercel retired 6 Dec 2026)
 *   guide_paywall              — when ON, production sells the guides (/mira/guide and
 *                              /guides/novelty-and-play/read, €3.99 each): only buyers read
 *                              them, anyone else goes to the guide's landing page
 *                              (20261210200000, seeded ON; read default OFF, which makes them
 *                              free; non-prod builds always sell them:
 *                              features/guide-purchase/server/paywall.ts)
 *   meet_bot                   — the Meet bot (features/meet) joins the calls it is invited to;
 *                              OFF: it joins none. Asked through the brain's meet_bot_switch
 *                              (20261215160000, seeded ON; read default ON)
 *   guide_specialists          — when ON, production shows the guide's specialist lead form
 *                              (read default OFF, no row needed; non-prod builds always show it)
 *
 * Add new flags by INSERT into system_flags + listing here so callers get
 * type-checked names.
 */

import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { getBreaker } from "@shared/http/circuit-breaker";
import logger from "@shared/observability/logger";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

export type SystemFlagKey =
  | "meet_bot"
  | "survey_submissions"
  | "nurture_sequence"
  | "report_paywall_enforced"
  | "chapter_nudge"
  | "pricing_uplift_enabled"
  | "ux_review_alerts"
  | "pay_to_start_checkout"
  | "unlock_feedback"
  | "report_initial_unlock_gate"
  | "initial_unlock_gift_email"
  // The email journeys (20261108230000): one switch per new or redesigned email, all off.
  | "email_i1_v2"
  | "email_r1_v2"
  | "email_u1_v2"
  | "email_c1_v2"
  | "email_s2_v2"
  | "email_i3_v2"
  | "email_c3_c4_v2"
  | "email_i2"
  | "email_i4"
  | "email_r2"
  | "email_c2"
  | "email_s3_s5"
  | "email_pts_reminders"
  // Mark's Choose to Pay journey (16 Dec 2026): one switch per new email, all off.
  // "You choose the price" (email_i3_price) replaces the day-1 gift: on, the gift stops.
  | "email_i3_price"
  | "email_i4_price"
  | "email_u2"
  | "email_u3"
  | "email_u5"
  // The sheets between survey questions (Mark, 11 Nov 2026): one switch per sheet, all off.
  | "survey_sheet_science"
  | "survey_sheet_trustpilot"
  | "survey_sheet_expert"
  | "survey_sheet_halfway"
  | "survey_sheet_desire"
  | "survey_sheet_report_map"
  // The premium survey upsell at question 31 (Mark's card, 9 Dec 2026): nothing is sold. Off.
  | "survey_sheet_upsell"
  // Mark's redesigned EUR 1.99 page (12 Nov 2026): the Core Archetype shown on the gate. Off.
  | "report_gate_archetype_reveal"
  // The EUR 1.99 page's price test (24 Nov 2026): half the readers choose their price. Off.
  | "report_gate_choose_price"
  // Survey 2.0 (Mark's Survey Review, 19 Nov 2026): fresh runs get the new guide and the 2.0
  // screens. Every fresh run since it won its test (17 Dec 2026).
  | "survey_2"
  // The test of Survey 2.0's last questions (Mark, 17 Dec 2026): versions A and B. Off.
  | "survey_2_details"
  // Mark's six micro-rewards in Survey 2.0 (17 Dec 2026): half of new runs see them. Off.
  | "survey_2_micro_rewards"
  // "Skip the landing page" (Mark's card, 18 Dec 2026): two thirds of arrivals go straight to the survey. Off.
  | "landing_skip_test"
  // The guides (2 Dec 2026): their paywall, off until the checkout is built, and
  // its specialist lead form in production, off until leads are cleared.
  | "guide_paywall"
  | "guide_specialists"
  // The short guide for every run, Survey 2.0's or not (Mark, 8 Dec 2026). Off.
  | "survey_guide_all"
  // The newsletter's first six emails (Mark's opt-in series, 4 Dec 2026), each on its own, and
  // the earlier opt-ins' weekly batches. All off until Mark approves the trials.
  | "email_nl_1"
  | "email_nl_2"
  | "email_nl_3"
  | "email_nl_4"
  | "email_nl_5"
  | "email_nl_6"
  // The Novelty and Play guide's one-off email (Mark, 28 Dec 2026). Off until the guide is sold.
  | "email_nl_7"
  | "newsletter_backlog"
  // The Libido Blueprint's follow-ups (Mark, 29 Dec 2026): one switch per email, all off. They also
  // need LIBIDO_BLUEPRINT_EMAILS.
  | "email_libido_i2"
  | "email_libido_i3"
  | "email_libido_i4"
  | "email_libido_u2"
  | "email_libido_u3"
  | "email_libido_u4"
  | "email_libido_u5"
  | "email_libido_u6"
  | "email_libido_c2"
  | "email_libido_c3"
  | "email_libido_c4"
  | "email_libido_c5"
  | "email_libido_sd"
  | "crons_on_aws";

const CACHE_TTL_MS = 30_000;
const FAIL_OPEN_TTL_MS = 5_000;
const FETCH_TIMEOUT_MS = 2000;

interface CacheEntry {
  enabled: boolean;
  expiresAt: number;
}

const cache = new Map<SystemFlagKey, CacheEntry>();

function getSupabaseConfig() {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error("supabase_not_configured");
  return { url, serviceRoleKey };
}

/** The flag's rows, or null when Supabase answered with an error. Throws when unreachable. */
async function fetchFlagRows(key: SystemFlagKey): Promise<Array<{ enabled: boolean }> | null> {
  const { url, serviceRoleKey } = getSupabaseConfig();
  return getBreaker("supabase").fire(async () => {
    const res = await fetchWithTimeout(
      `${url}/rest/v1/system_flags?key=eq.${encodeURIComponent(key)}&select=enabled&limit=1`,
      {
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        timeoutMs: FETCH_TIMEOUT_MS,
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as Array<{ enabled: boolean }>;
  });
}

/** Several flags' rows in one request, or null when Supabase answered with an error. Throws when unreachable. */
async function fetchFlagRowsFor(
  keys: readonly SystemFlagKey[]
): Promise<Array<{ key: string; enabled: boolean }> | null> {
  const { url, serviceRoleKey } = getSupabaseConfig();
  return getBreaker("supabase").fire(async () => {
    const res = await fetchWithTimeout(
      `${url}/rest/v1/system_flags?key=in.(${keys.map(encodeURIComponent).join(",")})&select=key,enabled`,
      {
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        timeoutMs: FETCH_TIMEOUT_MS,
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as Array<{ key: string; enabled: boolean }>;
  });
}

async function fetchFlag(key: SystemFlagKey): Promise<boolean | null> {
  const rows = await fetchFlagRows(key);
  if (rows === null) return null;
  return rows.length > 0 ? rows[0]!.enabled : null;
}

/**
 * Returns true when the feature is enabled. Defaults to `defaultWhenMissing`
 * when the flag row does not exist OR Supabase is unreachable. For survey/
 * nurture/paywall the safe default is "enabled" — same behavior as before
 * this system existed.
 */
export async function isFeatureEnabled(
  key: SystemFlagKey,
  defaultWhenMissing = true
): Promise<boolean> {
  // Env override: a matching SYSTEM_FLAG_ environment variable (its value the
  // string "true" or "false") short-circuits the DB entirely, so we can preview a
  // flag state on localhost/CI without writing to the shared prod system_flags
  // table. Any other value falls through to the normal lookup.
  const envOverride = process.env[`SYSTEM_FLAG_${key}`];
  if (envOverride === "true" || envOverride === "false") {
    return envOverride === "true";
  }

  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached.enabled;

  try {
    const value = await fetchFlag(key);
    const enabled = value === null ? defaultWhenMissing : value;
    cache.set(key, { enabled, expiresAt: now + CACHE_TTL_MS });
    return enabled;
  } catch (err) {
    logger.warn({ err, key }, "system_flags fetch failed - failing to default");
    cache.set(key, {
      enabled: defaultWhenMissing,
      expiresAt: now + FAIL_OPEN_TTL_MS,
    });
    return defaultWhenMissing;
  }
}

/**
 * isFeatureEnabled for several flags with one request, into the same cache. The survey page reads
 * its seven sheet switches on every render, and at our traffic their 30 s cache has usually run
 * out, so seven reads meant seven connections: about 0.2 s more before the page's first byte on
 * staging (17 Nov 2026). Each answer is isFeatureEnabled's: an environment override, the cached
 * value, the row's value, or `defaultWhenMissing` for no row, an error answer or no answer.
 */
export async function areFeaturesEnabled(
  keys: readonly SystemFlagKey[],
  defaultWhenMissing = true
): Promise<boolean[]> {
  const now = Date.now();
  const toRead = keys.filter((key) => {
    const envOverride = process.env[`SYSTEM_FLAG_${key}`];
    if (envOverride === "true" || envOverride === "false") return false;
    const cached = cache.get(key);
    return !(cached && cached.expiresAt > now);
  });
  if (toRead.length > 0) {
    try {
      const rows = await fetchFlagRowsFor(toRead);
      const stored = new Map((rows ?? []).map((row) => [row.key, row.enabled]));
      for (const key of toRead) {
        cache.set(key, {
          enabled: stored.get(key) ?? defaultWhenMissing,
          expiresAt: now + CACHE_TTL_MS,
        });
      }
    } catch (err) {
      logger.warn({ err, keys: toRead }, "system_flags fetch failed - failing to default");
      for (const key of toRead) {
        cache.set(key, { enabled: defaultWhenMissing, expiresAt: now + FAIL_OPEN_TTL_MS });
      }
    }
  }
  // Every key is now cached or overridden, so these read no further.
  return Promise.all(keys.map((key) => isFeatureEnabled(key, defaultWhenMissing)));
}

/** What readFeatureFlag read: the row's value, or null for no row. Failures are not kept. */
const strictCache = new Map<SystemFlagKey, { value: boolean | null; expiresAt: number }>();

/**
 * The flag for a caller that must not guess: the row's value, `whenMissing` when there is no
 * row, and null when it can't be read. isFeatureEnabled answers a failure with its default,
 * which is right for a switch that gates something (an outage gates nobody) and wrong for a
 * reader who acts on "off" (the EUR 1.99 gate's switch, read by the emails that skip its
 * readers: an unreadable switch must not read as off). Answers read are cached as
 * isFeatureEnabled's are; a failure never is, so the next call asks again.
 */
export async function readFeatureFlag(
  key: SystemFlagKey,
  whenMissing: boolean
): Promise<boolean | null> {
  const envOverride = process.env[`SYSTEM_FLAG_${key}`];
  if (envOverride === "true" || envOverride === "false") {
    return envOverride === "true";
  }

  const now = Date.now();
  const cached = strictCache.get(key);
  if (cached && cached.expiresAt > now) return cached.value ?? whenMissing;

  try {
    const rows = await fetchFlagRows(key);
    if (!Array.isArray(rows)) return null;
    const value = rows.length > 0 ? rows[0]!.enabled === true : null;
    strictCache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
    return value ?? whenMissing;
  } catch (err) {
    logger.warn({ err, key }, "system_flags strict read failed");
    return null;
  }
}

// Test-only: clear the in-process caches; `values` seeds both, as rows read from Supabase.
export function __resetSystemFlagsCacheForTests(values?: Partial<Record<SystemFlagKey, boolean>>) {
  cache.clear();
  strictCache.clear();
  if (values) {
    const now = Date.now();
    for (const [key, enabled] of Object.entries(values)) {
      cache.set(key as SystemFlagKey, { enabled: !!enabled, expiresAt: now + CACHE_TTL_MS });
      strictCache.set(key as SystemFlagKey, { value: !!enabled, expiresAt: now + CACHE_TTL_MS });
    }
  }
}
