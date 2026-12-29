/**
 * GET /api/cron/newsletter
 *
 * Every 15 minutes. The LoveIQ newsletter's first six emails (features/newsletter/server/run.ts):
 * enrols new opt-ins (and, a batch a week, the earlier ones), then sends each reader the email
 * that is due: the welcome within the quarter hour, emails 2, 3, 5 and 6 on Tuesdays at 10:00 or
 * 20:00 in the reader's own time zone. Each guide's email 4 goes once, apart from the series, while
 * its switch is on (server/one-off.ts, Mark 8 and 28 Dec 2026). Each email has its own switch in
 * system_flags (email_nl_1 to email_nl_7, newsletter_backlog), off until Mark approves its trial;
 * with every switch off a run enrols nothing and sends nothing. Production only. Protected by
 * `Authorization: Bearer ${CRON_SECRET}`.
 */

import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { getResend } from "@features/email-journeys/server/send";
import { runNewsletter } from "@features/newsletter/server/run";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import logger from "@shared/observability/logger";
import { recordCronRun, startCronTimer } from "@shared/observability/slack-alert-dedup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function safeCompare(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }
  if (!safeCompare(request.headers.get("authorization") || "", `Bearer ${expected}`)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 401 });
  }
  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }
  const resend = getResend();
  if (!resend) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  const startedAtMs = Date.now();
  const trackDuration = startCronTimer("newsletter", maxDuration);
  let status: "success" | "error" = "success";
  let message: string | undefined;
  try {
    const run = await runNewsletter({
      resend,
      nowMs: startedAtMs,
      // The walk budget, 40 s under the 60 s ceiling (features/cron/tests/cron-budgets.test.ts).
      outOfTime: () => Date.now() - startedAtMs > 20_000,
    });
    message =
      `enrolled ${run.enrolled.optin}+${run.enrolled.backlog}, sent ${run.sent}, failed ${run.failed}, ` +
      `held ${run.held}, email 4 once: ` +
      (run.oneOff.error
        ? "stopped by an error"
        : `sent ${run.oneOff.sent}, failed ${run.oneOff.failed}` +
          (run.oneOff.retried ? `, ${run.oneOff.retried} put off to the next run` : "") +
          (run.oneOff.waiting
            ? `, ${run.oneOff.waiting} waiting for 10:00 or 20:00 where they live`
            : "")) +
      `${run.stoppedEarly ? ", stopped at the budget" : ""}`;
    if (run.oneOff.error) {
      // Never a quiet "sent 0", which reads as done (features/newsletter/AGENT_README.md).
      status = "error";
      logger.error({ run }, "newsletter: a guide's one-off send stopped on an error");
    } else if (
      run.failed + run.oneOff.failed + (run.oneOff.retried ?? 0) > 0 &&
      run.sent + run.oneOff.sent === 0
    ) {
      // Sends put off by the mail service count here too: none went, so the run isn't done.
      status = "error";
      logger.error(
        { run },
        `newsletter: ${run.failed + run.oneOff.failed + (run.oneOff.retried ?? 0)} sends failed or were put off, none went`
      );
    } else {
      logger.info({ run }, "newsletter finished");
    }
    return NextResponse.json({ success: true, ...run });
  } catch (err) {
    status = "error";
    message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "newsletter cron failed");
    return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
  } finally {
    await trackDuration();
    await recordCronRun("newsletter", startedAtMs, status, message?.slice(0, 500));
  }
}
