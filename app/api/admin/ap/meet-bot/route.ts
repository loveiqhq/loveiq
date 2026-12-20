import { NextResponse } from "next/server";

import { loadMeetBot } from "@features/admin/server/ap/meet-bot";
import { apGuard, NO_STORE } from "@features/admin/server/ap/route-guard";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";

/** AP-Analytics, Reports › Meet bot: the calls the bot joined, its numbers and its off switch. */
export async function GET(request: Request) {
  const admin = await apGuard(request, { bucket: "admin-ap-meet-bot" });
  if (admin instanceof NextResponse) return admin;
  try {
    return NextResponse.json(await loadMeetBot(), { headers: NO_STORE });
  } catch (err) {
    logger.error({ err }, "AP Meet bot page failed");
    return NextResponse.json({ error: "Unable to load the Meet bot page." }, { status: 500 });
  }
}
