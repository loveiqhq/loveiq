/**
 * POST /api/libido-blueprint — a finished Libido Blueprint survey: { answers, consent: true }.
 *
 * Off (404) unless LIBIDO_BLUEPRINT_ENABLED is "true": staging only until launch. Keys that are not
 * questions are dropped, and so are answers to questions the person would not have seen (L11).
 * Under 18 stores nothing (L1). The result is computed here, never taken from the browser.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { ITEM, invalidAnswers, isAdult, pruneHidden } from "@features/libido-blueprint/logic/items";
import { scoreLibidoBlueprint } from "@features/libido-blueprint/logic/score";
import { libidoBlueprintEnabled, saveResponse } from "@features/libido-blueprint/server/store";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";

const value = z.union([
  z.number().int().min(0).max(120),
  z.string().max(20),
  z.array(z.string().max(20)).max(9),
]);
const schema = z.object({
  answers: z.record(z.string().max(12), value).refine((a) => Object.keys(a).length <= 80),
  consent: z.literal(true),
});

export async function POST(request: Request) {
  if (!libidoBlueprintEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "libido-blueprint",
    limit: 5,
    windowMs: 60 * 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const answers = pruneHidden(
    Object.fromEntries(Object.entries(parsed.data.answers).filter(([id]) => ITEM.has(id)))
  );
  if (!isAdult(answers)) {
    return NextResponse.json({ error: "This one is for adults." }, { status: 403 });
  }
  if (invalidAnswers(answers).length) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  try {
    const result = scoreLibidoBlueprint(answers);
    const id = await saveResponse(answers, result);
    return NextResponse.json({ success: true, id, result });
  } catch (err) {
    logger.error({ err }, "libido-blueprint: a response was not saved");
    return NextResponse.json(
      { error: "Your answers didn't save. Please try again." },
      { status: 500 }
    );
  }
}
