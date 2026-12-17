import { NextResponse } from "next/server";
import { z } from "zod";

import { logAdminAction } from "@features/admin/server/audit";
import {
  backToCode,
  COACH_ID,
  newCoach,
  publishDraft,
  restoreVersion,
  saveDraft,
  studioState,
} from "@features/admin/server/ap/mira-studio";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { CoachConfigSchema } from "@features/mira/coach-config/schema";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";

/**
 * AP › AI coach › Coach studio (board 09): one coach's settings, their versions and the coach
 * list (GET ?coach=mira); and the writes (POST, editors and admins, CSRF and a rate limit):
 *
 *   { action: "save", coach, config, expectedSavedAt }    the draft (409: someone saved since)
 *   { action: "publish", coach, note?, expectedSavedAt }   the draft becomes the version Mira uses
 *   { action: "restore", coach, version, expectedSavedAt } an older version back into the draft
 *   { action: "new-coach", coach, name, challenge }        a new coach's first draft
 *   { action: "back-to-code", coach, version }             the published version off: Mira reads
 *                                                          the settings in code (409: version is
 *                                                          no longer the published one)
 *
 * expectedSavedAt: the draft's saved_at the editor opened, or null when there was no draft.
 */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-mira-studio" });
  if (admin instanceof NextResponse) return admin;
  const coach = new URL(request.url).searchParams.get("coach") ?? "mira";
  if (!COACH_ID.test(coach)) return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  try {
    return NextResponse.json(await studioState(coach), { headers: NO_STORE });
  } catch (err) {
    logger.error({ err }, "AP coach studio failed");
    return NextResponse.json({ error: "Unable to load the coach studio." }, { status: 500 });
  }
}

const coach = z.string().regex(COACH_ID);
const expectedSavedAt = z.string().datetime({ offset: true }).nullable();
const BODY = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), coach, config: CoachConfigSchema, expectedSavedAt }),
  z.object({
    action: z.literal("publish"),
    coach,
    note: z.string().trim().max(500).optional(),
    expectedSavedAt,
  }),
  z.object({
    action: z.literal("restore"),
    coach,
    version: z.number().int().positive(),
    expectedSavedAt,
  }),
  z.object({
    action: z.literal("new-coach"),
    coach,
    name: z.string().trim().min(1).max(40),
    challenge: z.string().trim().min(1).max(80),
  }),
  // The published version the screen saw.
  z.object({ action: z.literal("back-to-code"), coach, version: z.number().int().positive() }),
]);

/** A saved version stays far below this; a bigger body is not a studio's. */
const MAX_BODY_BYTES = 2_000_000;
const STALE =
  "Someone saved or published this coach since you opened it. Reload to see their changes first.";
/** Any other failure, in the words of what the editor did. */
const FAILED = {
  save: "Unable to save. Try again.",
  publish: "Unable to publish. Try again.",
  restore: "Unable to restore. Try again.",
  "new-coach": "Unable to set up the coach. Try again.",
  "back-to-code": "Unable to go back to the settings in code. Try again.",
} as const;
const BACK_STALE =
  "Someone changed which version Mira uses since you opened the studio. Reload to see it first.";

export async function POST(request: Request) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "admin-ap-mira-studio-write",
    limit: 30,
    windowMs: 60_000,
  });
  if (!rate.allowed)
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  const admin = await apGuard(request, { role: "editor", write: true });
  if (admin instanceof NextResponse) return admin;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Too large." }, { status: 413 });
  }
  const parsed = BODY.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    // Where, never what: the paths let the studio point at the field.
    const fields = parsed.error.issues.slice(0, 8).map((i) => i.path.join("."));
    return NextResponse.json({ error: "Some settings aren't valid.", fields }, { status: 400 });
  }
  const body = parsed.data;
  try {
    if (body.action === "save") {
      const out = await saveDraft(body.coach, body.config, admin.email, body.expectedSavedAt);
      if (!out.ok) return NextResponse.json({ error: STALE }, { status: 409 });
      return NextResponse.json(out, { headers: NO_STORE });
    }
    if (body.action === "publish") {
      const out = await publishDraft(
        body.coach,
        admin.email,
        body.note ?? null,
        body.expectedSavedAt
      );
      if (!out.ok) {
        const error = out.reason === "no-draft" ? "There are no changes to publish." : STALE;
        return NextResponse.json({ error }, { status: 409 });
      }
      logger.info(
        { coach: body.coach, version: out.version, by: admin.email },
        "coach studio: published"
      );
      return NextResponse.json(out, { headers: NO_STORE });
    }
    if (body.action === "restore") {
      const out = await restoreVersion(body.coach, body.version, admin.email, body.expectedSavedAt);
      if (!out.ok) {
        const missing = out.reason === "missing";
        return NextResponse.json(
          { error: missing ? "That version can't be restored." : STALE },
          { status: missing ? 404 : 409 }
        );
      }
      return NextResponse.json(out, { headers: NO_STORE });
    }
    if (body.action === "back-to-code") {
      const out = await backToCode(body.coach, body.version);
      if (!out.ok) return NextResponse.json({ error: BACK_STALE }, { status: 409 });
      // Who did it, as a publish's row records who published.
      logger.info(
        { coach: body.coach, version: out.version, by: admin.email },
        "coach studio: back to settings in code"
      );
      await logAdminAction({
        admin_email: admin.email,
        action: "coach_studio_back_to_code",
        resource_type: "mira_coach_config",
        resource_id: body.coach,
        metadata: { version: out.version },
      });
      return NextResponse.json(out, { headers: NO_STORE });
    }
    const out = await newCoach(
      body.coach,
      { name: body.name, challenge: body.challenge },
      admin.email
    );
    if (!out.ok) {
      const exists = out.reason === "exists";
      return NextResponse.json(
        { error: exists ? "A coach with this id exists already." : STALE },
        { status: 409 }
      );
    }
    return NextResponse.json(out, { headers: NO_STORE });
  } catch (err) {
    logger.error({ err, action: body.action }, "AP coach studio write failed");
    return NextResponse.json({ error: FAILED[body.action] }, { status: 500 });
  }
}
