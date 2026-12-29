/**
 * GET /api/cron/libido-emails: the Libido Blueprint's follow-up emails, hourly at :29
 * (features/libido-blueprint/server/journey.ts says who gets which). Each has its own switch in
 * system_flags, all off until it is approved: with every switch off a run reads no reader.
 *
 * Sends only with LIBIDO_BLUEPRINT_ENABLED and LIBIDO_BLUEPRINT_EMAILS on, and only from the
 * production host, like every cron here. Protected by `Authorization: Bearer ${CRON_SECRET}`.
 */
import { NextResponse } from "next/server";
import { describeRun } from "@features/email-journeys/server/journeys";
import { libidoEmailsEnabled } from "@features/libido-blueprint/server/emails";
import { runLibidoJourney } from "@features/libido-blueprint/server/journey";
import { libidoBlueprintEnabled } from "@features/libido-blueprint/server/store";
import { getMailer } from "@shared/emails/mailer";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import logger from "@shared/observability/logger";
import {
  recordCronRun,
  startCronTimer,
  verifyCronAuth,
} from "@shared/observability/slack-alert-dedup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NAME = "libido-emails";

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }

  const startedAtMs = Date.now();
  const trackDuration = startCronTimer(NAME, maxDuration);
  let status: "success" | "error" = "success";
  let message: string | undefined;
  try {
    if (!libidoBlueprintEnabled() || !libidoEmailsEnabled()) {
      return NextResponse.json({ skipped: true, reason: "switched-off" });
    }
    const run = await runLibidoJourney({
      resend: getMailer(),
      nowMs: startedAtMs,
      // Nobody new after 20 s: an email in flight still ends well inside the 60 s ceiling.
      outOfTime: () => Date.now() - startedAtMs > 20_000,
    });
    message = describeRun(run);
    // Whoever a run doesn't reach waits an hour, and CATCH_UP_HOURS at most: then their email is lost.
    if (run.stoppedEarly || (run.failed > 0 && run.sent === 0)) {
      status = "error";
      logger.error({ cron: NAME, reason: message }, "libido-emails: a run left emails unsent");
    }
    return NextResponse.json({ success: true, ...run });
  } catch (err) {
    status = "error";
    message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "libido-emails cron failed");
    return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
  } finally {
    await trackDuration();
    await recordCronRun(NAME, startedAtMs, status, message?.slice(0, 500));
  }
}
