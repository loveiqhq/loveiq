/**
 * POST /api/libido-blueprint/request — a reader's reminder or notify-me request from their report's
 * last pages (Track your change, Your next step), stored so the promise on screen can be kept: the
 * retake reminder with its day, the coming-soon cards, and the therapist, whom the team looks for by
 * hand (one post in #expert-talks). Only on an unlocked report, found by its private link's token.
 * And the answer to "What held you back?" (kind held_back), which readers of a locked report give on
 * /libido-blueprint/report/<token>/why. Off (404) unless LIBIDO_BLUEPRINT_ENABLED is "true".
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { HELD_BACK_COOKIE, heldBackPath } from "@features/libido-blueprint/logic/heldBack";
import { LIBIDO_TOKEN_REGEX } from "@features/libido-blueprint/logic/payment";
import {
  libidoBlueprintEnabled,
  REQUEST_KINDS,
  responseByToken,
  saveHeldBack,
  saveRequest,
} from "@features/libido-blueprint/server/store";
import { postTherapistRequest } from "@features/libido-blueprint/server/therapistRequest";
import { UNLOCK_REASONS } from "@features/unlock-feedback/logic/reasons";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

const DAY_MS = 86_400_000;
/** The furthest retake the card offers is six months; a year leaves room and refuses nonsense. */
const MAX_REMIND_DAYS = 400;

const token = z.string().regex(LIBIDO_TOKEN_REGEX);
const schema = z.discriminatedUnion("kind", [
  z.strictObject({
    token,
    kind: z.enum(REQUEST_KINDS),
    on: z.boolean(),
    remindOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullish(),
  }),
  z.strictObject({ token, kind: z.literal("held_back"), answer: z.enum(UNLOCK_REASONS) }),
]);

/** A day after today and within a year, as the card's 4 weeks, 3 months and 6 months are. */
function laterDay(day: string | null | undefined): day is string {
  const at = day ? Date.parse(`${day}T00:00:00Z`) : NaN;
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  return at > today && at <= today + MAX_REMIND_DAYS * DAY_MS;
}

export async function POST(request: Request) {
  if (!libidoBlueprintEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "libido-blueprint-request",
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const asked = parsed.data;
  if (asked.kind === "retake_reminder" && asked.on && !laterDay(asked.remindOn)) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  try {
    const stored = await responseByToken(asked.token);
    if (!stored) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (asked.kind === "held_back") {
      await saveHeldBack(stored.id, asked.answer);
      const response = NextResponse.json({ ok: true });
      response.cookies.delete({ name: HELD_BACK_COOKIE, path: heldBackPath(asked.token) });
      return response;
    }
    const { kind, on, remindOn } = asked;
    // These cards are on the paid pages: nothing is asked for before payment.
    if (!stored.unlocked_at) return NextResponse.json({ error: "Not found." }, { status: 403 });
    // The team looks for a therapist by hand (Mark, 23 Dec 2026, M15): it hears of each change once.
    const held = stored.libido_blueprint_request?.some((r) => r.kind === kind) ?? false;
    const tellTeam = kind === "therapist" && on !== held;
    // One report can't fill their channel; taking a request back is never refused.
    if (tellTeam && on) {
      const asks = await checkRateLimit(stored.id, {
        bucket: "libido-blueprint-therapist",
        limit: 5,
        windowMs: DAY_MS,
      });
      if (!asks.allowed) {
        return NextResponse.json({ error: "Please try again later." }, { status: 429 });
      }
    }
    await saveRequest(stored.id, kind, on, kind === "retake_reminder" ? (remindOn ?? null) : null);
    if (tellTeam) {
      scheduleAfterResponse("libido-blueprint-therapist-request", () =>
        postTherapistRequest(stored.id, on)
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, kind: asked.kind }, "libido-blueprint: a report request was not saved");
    return NextResponse.json({ error: "Please try again." }, { status: 500 });
  }
}
