/**
 * POST /api/email-preferences: the email preferences page's three actions (Mark's opt-out flow):
 * save a choice ("One email a week", "Pause for 30 days", "Change my topics"), unsubscribe from
 * everything (with an optional reason and note), and resubscribe. The signed link's token names
 * the reader; the page sends it with the CSRF header like every form on the site.
 */

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import {
  PREFS_COOKIE,
  REASONS,
  TOPICS,
  readState,
  readToken,
  resubscribe,
  saveChoice,
  subscriberFor,
  unsubscribe,
} from "@features/newsletter/server/preferences";

const topicKeys = TOPICS.map((t) => t.key) as [string, ...string[]];
const reasonKeys = REASONS.map((r) => r.key) as [string, ...string[]];

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    choice: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("weekly") }),
      z.object({ kind: z.literal("pause") }),
      z.object({
        kind: z.literal("topics"),
        topics: z.array(z.enum(topicKeys)).min(1).max(TOPICS.length),
      }),
    ]),
  }),
  z.object({
    action: z.literal("unsubscribe"),
    reason: z.enum(reasonKeys).nullable().optional(),
    note: z.string().max(1000).nullable().optional(),
  }),
  z.object({ action: z.literal("resubscribe") }),
]);

export async function POST(request: NextRequest) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "email-preferences",
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }
  // The signed link's token, kept by GET /api/email-preferences/open out of the page's address.
  const token = request.cookies.get(PREFS_COOKIE)?.value;
  const link = token ? readToken(token) : null;
  if (!link) {
    return NextResponse.json(
      { error: "This link has expired. Use the one in your latest email." },
      { status: 400 }
    );
  }

  try {
    const sub = await subscriberFor(link.email);
    const input = parsed.data;
    if (input.action === "save") {
      if (!sub) {
        return NextResponse.json(
          { error: "We couldn't find your newsletter. Use the link in your latest email." },
          { status: 404 }
        );
      }
      const row = await saveChoice(
        sub,
        input.choice as Parameters<typeof saveChoice>[1],
        link.campaign
      );
      return NextResponse.json({ success: true, state: await readState(link.email, row) });
    }
    if (input.action === "unsubscribe") {
      const note = input.note?.trim() ? input.note.trim() : null;
      const ok = await unsubscribe(
        link.email,
        sub,
        link.campaign,
        (input.reason ?? null) as never,
        note
      );
      if (!ok)
        return NextResponse.json(
          { error: "We couldn't unsubscribe you just now. Please try again." },
          { status: 503 }
        );
      return NextResponse.json({ success: true });
    }
    const done = await resubscribe(link.email, sub, link.campaign);
    if (done === "not_allowed") {
      return NextResponse.json(
        {
          error:
            "This link can only undo an unsubscribe from the last day. To get our emails again, write to hello@loveiq.org.",
        },
        { status: 403 }
      );
    }
    if (done === "failed") {
      return NextResponse.json(
        { error: "We couldn't resubscribe you just now. Please try again." },
        { status: 503 }
      );
    }
    const fresh = sub ? await subscriberFor(link.email) : null;
    return NextResponse.json({
      success: true,
      state: fresh ? await readState(link.email, fresh) : null,
    });
  } catch (err) {
    logger.error({ err }, "email-preferences failed");
    return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
  }
}
