/**
 * POST /api/libido-blueprint/follow-up — Mira's one follow-up after AI.1 or AI.2:
 * { item: "AI.1" | "AI.2", answer, hasPartner } → { followUp: { kind, text } | null }.
 *
 * Off (404) unless LIBIDO_BLUEPRINT_ENABLED is "true". The answer goes to the model without a
 * name or any other answer, and is never logged: people write about their sex lives here.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { TEXT_MAX } from "@features/libido-blueprint/logic/items";
import { crisisSupport, followUp } from "@features/libido-blueprint/server/followUp";
import { libidoBlueprintEnabled } from "@features/libido-blueprint/server/store";
import { requestCountry } from "@features/mira/server/crisis";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";

export const dynamic = "force-dynamic";

const schema = z.object({
  item: z.enum(["AI.1", "AI.2"]),
  answer: z.string().trim().min(1).max(TEXT_MAX),
  hasPartner: z.boolean(),
});

export async function POST(request: Request) {
  if (!libidoBlueprintEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  // Two follow-ups per survey: 12 an hour leaves room for a retake and a shared network.
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "libido-blueprint-follow-up",
    limit: 12,
    windowMs: 60 * 60 * 1000,
  });
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { item, answer, hasPartner } = parsed.data;
  const country = requestCountry(request);
  // Past the limit the survey moves on without Mira. Someone in danger is answered all the same.
  if (!rate.allowed) return NextResponse.json({ followUp: crisisSupport(answer, country) });
  return NextResponse.json({ followUp: await followUp(item, answer, hasPartner, country) });
}
