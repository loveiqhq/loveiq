import { NextResponse } from "next/server";
import { getMiraAccount } from "@features/mira/server/session";
import { searchMessages } from "@features/mira/server/store";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

/**
 * GET /api/mira/chats/search?q= — Search chats inside messages (29 Nov 2026): the signed-in
 * account's own chats whose messages hold the words (2 to 80 characters), newest first, one
 * snippet each. A read, so no CSRF token; rate limited; the words are never logged.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "mira-chat-search",
    limit: 60,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Please try again in a minute." }, { status: 429 });
  }
  const account = await getMiraAccount();
  if (!account) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  try {
    return NextResponse.json({ results: await searchMessages(account.id, q) });
  } catch (err) {
    logger.error({ err }, "mira: chat search failed");
    return NextResponse.json({ error: "Search didn't work just now." }, { status: 500 });
  }
}
