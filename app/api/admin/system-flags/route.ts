/**
 * F-12: Admin API for toggling system kill-switch flags.
 *
 * GET  /api/admin/system-flags
 *   → { flags: [{ key, enabled, description, updated_at, updated_by }] }
 *
 * PATCH /api/admin/system-flags
 *   Body: { key: string, enabled: boolean } ({ key: "meet_bot" } alone: leave its calls)
 *   → { ok: true, flag: {...} }
 *
 * Admin role required. CSRF + rate-limited. Every flip is recorded via
 * logAdminAction and pinged to ops Slack. The system_flags helper reads
 * are cached 30 s in-process so a PATCH propagates within that window.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdminSession } from "@features/admin/server/auth";
import { hasRole } from "@features/admin/server/roles";
import { logAdminAction } from "@features/admin/server/audit";
import { supabaseFetch } from "@features/admin/server/supabase";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { notifySlack, escapeSlack, maskEmail } from "@shared/observability/slack";
import logger from "@shared/observability/logger";

const patchSchema = z
  .object({
    key: z.string().min(1).max(64),
    // left out for the Meet bot only: the switch stays, and it leaves the calls it is in
    enabled: z.boolean().optional(),
  })
  .refine((b) => b.enabled !== undefined || b.key === "meet_bot");

// Toggleable from the admin panel. GET lists every row in the table, so a flag
// missing from this set shows up in the UI and then refuses to move. That is how
// the +2 EUR urgency surcharge shipped in August 2026: live pricing with no kill
// switch anyone could reach short of a hand-written database write. Any flag with
// a money consequence belongs in this set on the day it ships.
const ALLOWED_KEYS = new Set([
  "meet_bot",
  "survey_submissions",
  "nurture_sequence",
  "report_paywall_enforced",
  "pay_to_start_checkout",
  // Every answer to the unlock-feedback email unlocks a full report for free.
  "unlock_feedback",
  "report_initial_unlock_gate",
  "initial_unlock_gift_email",
  // The email journeys' switches: each sends email to customers when on.
  "email_i1_v2",
  "email_r1_v2",
  "email_u1_v2",
  "email_c1_v2",
  "email_s2_v2",
  "email_i3_v2",
  "email_c3_c4_v2",
  "email_i2",
  "email_i4",
  "email_r2",
  "email_c2",
  "email_s3_s5",
  "email_pts_reminders",
  // Mark's Choose to Pay journey: each sends email to customers when on, and "You choose the
  // price" also stops the day-1 gift.
  "email_i3_price",
  "email_i4_price",
  "email_u2",
  "email_u3",
  "email_u5",
  // The sheets between survey questions: each changes what every survey taker sees.
  "survey_sheet_science",
  "survey_sheet_trustpilot",
  "survey_sheet_expert",
  "survey_sheet_halfway",
  "survey_sheet_desire",
  "survey_sheet_report_map",
  "survey_sheet_upsell",
  // The EUR 1.99 page that shows the Core Archetype before payment.
  "report_gate_archetype_reveal",
  // The EUR 1.99 page's price test: half the readers choose their price, EUR 0 included.
  "report_gate_choose_price",
  // Survey 2.0 for every fresh run: changes what every survey taker sees.
  "survey_2",
  // The test of Survey 2.0's last questions: changes what every new survey taker is asked last.
  "survey_2_details",
  // The six micro-rewards: change what half of every new survey taker sees, and when.
  "survey_2_micro_rewards",
  // The body confidence guide's paywall: when on, the guide closes to readers who haven't bought it.
  "guide_paywall",
  // The guide's specialist lead form in production: it asks readers for their email.
  "guide_specialists",
  // The short guide for every survey run: changes what every survey taker sees first.
  "survey_guide_all",
  // The newsletter's six emails and the earlier opt-ins' batches: each sends email when on.
  "email_nl_1",
  "email_nl_2",
  "email_nl_3",
  "email_nl_4",
  "email_nl_5",
  "email_nl_6",
  "newsletter_backlog",
  // The Libido Blueprint's follow-ups: each sends email to readers when on.
  "email_libido_i2",
  "email_libido_i3",
  "email_libido_i4",
  "email_libido_u2",
  "email_libido_u3",
  "email_libido_u4",
  "email_libido_u5",
  "email_libido_u6",
  "email_libido_c2",
  "email_libido_c3",
  "email_libido_c4",
  "email_libido_c5",
  "email_libido_sd",
]);

export async function GET() {
  const admin = await verifyAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!hasRole(admin.role, "viewer")) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  try {
    const res = await supabaseFetch(
      "/rest/v1/system_flags?select=key,enabled,description,updated_at,updated_by&order=key.asc"
    );
    if (!res.ok) {
      logger.error({ status: res.status }, "system-flags GET failed");
      return NextResponse.json({ error: "Unable to load flags." }, { status: 500 });
    }
    const flags = await res.json();
    return NextResponse.json({ flags });
  } catch (err) {
    logger.error({ err }, "system-flags GET error");
    return NextResponse.json({ error: "Unable to load flags." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const admin = await verifyAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!hasRole(admin.role, "admin")) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, {
    bucket: "admin-system-flags",
    limit: 30,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }

  const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }
  if (!ALLOWED_KEYS.has(parsed.data.key)) {
    return NextResponse.json({ error: "Unknown flag." }, { status: 400 });
  }

  try {
    // R-20: capture the prior value so the audit log records {prior, next}.
    // Without this, reconstructing the history of a flag requires joining
    // sequential rows and inferring order. Best-effort: a fetch failure
    // doesn't block the toggle.
    let priorEnabled: boolean | null = null;
    try {
      const priorRes = await supabaseFetch(
        `/rest/v1/system_flags?key=eq.${encodeURIComponent(parsed.data.key)}&select=enabled&limit=1`
      );
      if (priorRes.ok) {
        const priorRows = (await priorRes.json()) as Array<{ enabled: boolean }>;
        if (priorRows.length > 0) priorEnabled = priorRows[0]!.enabled;
      }
    } catch {
      // Ignore — the audit entry will just record `prior: null`.
    }

    const res = await supabaseFetch(
      `/rest/v1/system_flags?key=eq.${encodeURIComponent(parsed.data.key)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          enabled: parsed.data.enabled,
          updated_at: new Date().toISOString(),
          updated_by: admin.email,
        }),
      }
    );
    if (!res.ok) {
      logger.error({ status: res.status, key: parsed.data.key }, "system-flags PATCH failed");
      return NextResponse.json({ error: "Unable to update flag." }, { status: 500 });
    }
    const rows = (await res.json()) as unknown[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Flag not found." }, { status: 404 });
    }

    await logAdminAction({
      admin_email: admin.email,
      action: parsed.data.enabled === undefined ? "meet_bot_leave" : "toggle_system_flag",
      resource_type: "system_flag",
      resource_id: parsed.data.key,
      metadata: { prior: priorEnabled, next: parsed.data.enabled },
      ip,
    });

    await notifySlack({
      channel: "ops",
      kind: "system_flag_toggle",
      text: `:control_knobs: *${escapeSlack(parsed.data.key)}* ${parsed.data.enabled === undefined ? "asked to leave its calls" : `set to *${parsed.data.enabled ? "ENABLED" : "DISABLED"}*`} by ${escapeSlack(maskEmail(admin.email))}`,
      username: "ops_alerts",
    });

    return NextResponse.json({ ok: true, flag: rows[0] });
  } catch (err) {
    logger.error({ err, key: parsed.data.key }, "system-flags PATCH error");
    return NextResponse.json({ error: "Unable to update flag." }, { status: 500 });
  }
}
