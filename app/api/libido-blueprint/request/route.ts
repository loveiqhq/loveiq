/**
 * POST /api/libido-blueprint/request — a reader's reminder or notify-me request from their report's
 * last pages (Track your change, Your next step), stored so the promise on screen can be kept: the
 * retake reminder with its day, the coming-soon cards, and the guide that isn't written yet with the
 * price they chose. Only on an unlocked report, found by its private link's token. Off (404) unless
 * LIBIDO_BLUEPRINT_ENABLED is "true".
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { LIBIDO_TOKEN_REGEX } from "@features/libido-blueprint/logic/payment";
import {
  libidoBlueprintEnabled,
  REQUEST_KINDS,
  responseByToken,
  saveRequest,
} from "@features/libido-blueprint/server/store";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

const DAY_MS = 86_400_000;
/** The furthest retake the card offers is six months; a year leaves room and refuses nonsense. */
const MAX_REMIND_DAYS = 400;

const schema = z
  .object({
    token: z.string().regex(LIBIDO_TOKEN_REGEX),
    kind: z.enum(REQUEST_KINDS),
    on: z.boolean(),
    remindOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullish(),
    price: z
      .string()
      .max(12)
      .regex(/^€\s?\d{1,4}(?:[.,]\d{1,2})?$/)
      .nullish(),
  })
  .strict();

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
  const { token, kind, on, remindOn, price } = parsed.data;
  if (kind === "retake_reminder" && on && !laterDay(remindOn)) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  try {
    const stored = await responseByToken(token);
    if (!stored) return NextResponse.json({ error: "Not found." }, { status: 404 });
    // These cards are on the paid pages: nothing is asked for before payment.
    if (!stored.unlocked_at) return NextResponse.json({ error: "Not found." }, { status: 403 });
    await saveRequest(stored.id, kind, on, {
      remindOn: kind === "retake_reminder" ? (remindOn ?? null) : null,
      price: kind === "novelty_guide" ? (price ?? null) : null,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, kind }, "libido-blueprint: a report request was not saved");
    return NextResponse.json({ error: "Please try again." }, { status: 500 });
  }
}
