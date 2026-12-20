import { NextResponse } from "next/server";
import { z } from "zod";

import { testReply } from "@features/admin/server/ap/mira-studio";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import { CoachConfigSchema } from "@features/mira/coach-config/schema";
import { MAX_MESSAGE_CHARS } from "@features/mira/server/config";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 75;

/**
 * Coach studio, "Test in chat" (board 09): one reply from the settings on screen, saved or not,
 * for editors. POST { config, turns: [{ role, content }] } → { reply }. Nothing is stored: it is
 * the team trying settings out, never a person's chat. Its tokens still count toward Mira's
 * monthly AI spend, as every reply's do.
 */
const BODY = z.object({
  config: CoachConfigSchema,
  turns: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z
          .string()
          .trim()
          .min(1)
          .max(MAX_MESSAGE_CHARS * 4),
      })
    )
    .min(1)
    .max(16)
    .refine((t) => t[t.length - 1]?.role === "user", "the last turn is the person's"),
});

export async function POST(request: Request) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "admin-ap-mira-studio-test",
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed)
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  const admin = await apGuard(request, { role: "editor", write: true });
  if (admin instanceof NextResponse) return admin;
  const parsed = BODY.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  try {
    const out = await testReply(parsed.data.config, parsed.data.turns);
    if (!out.ok) {
      const unconfigured = out.reason === "unconfigured";
      return NextResponse.json(
        {
          error: unconfigured ? "The model isn't set up here." : "Mira couldn't answer. Try again.",
        },
        { status: unconfigured ? 503 : 502 }
      );
    }
    return NextResponse.json({ reply: out.reply }, { headers: NO_STORE });
  } catch (err) {
    logger.error({ err }, "AP coach studio test failed");
    return NextResponse.json({ error: "Mira couldn't answer. Try again." }, { status: 500 });
  }
}
