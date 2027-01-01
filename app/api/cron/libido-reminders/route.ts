/**
 * GET /api/cron/libido-reminders: the Libido Blueprint report's "Remind me" (Track your change),
 * kept. Daily at 08:24 UTC, one email to each reader whose chosen day has come, claimed before it
 * goes; a send that fails is given back for the next day's run, for up to a week.
 *
 * Sends only with LIBIDO_BLUEPRINT_ENABLED and LIBIDO_BLUEPRINT_EMAILS on, and only from the
 * production host, like every cron here. Protected by `Authorization: Bearer ${CRON_SECRET}`.
 */
import { NextResponse } from "next/server";
import {
  libidoEmailsEnabled,
  sendRetakeReminderEmail,
} from "@features/libido-blueprint/server/emails";
import {
  claimReminder,
  dueReminders,
  libidoBlueprintEnabled,
  releaseReminder,
} from "@features/libido-blueprint/server/store";
import { isUndeliverable } from "@shared/emails/suppression";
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

const NAME = "libido-reminders";

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }

  const startedAtMs = Date.now();
  const trackDuration = startCronTimer(NAME, maxDuration);
  let problem: string | undefined;
  try {
    if (!libidoBlueprintEnabled() || !libidoEmailsEnabled()) {
      return NextResponse.json({ skipped: true, reason: "switched-off" });
    }
    const due = await dueReminders(new Date(startedAtMs));
    let sent = 0;
    let failed = 0;
    let stoppedEarly = false;
    for (const reminder of due) {
      // Nobody new after 20 s: an email in flight still ends well inside the 60 s ceiling.
      // ponytail: one run a day; schedule it hourly if more come due than fit in one.
      if (Date.now() - startedAtMs > 20_000) {
        stoppedEarly = true;
        break;
      }
      const { email, name } = reminder.libido_blueprint_response.libido_blueprint_contact;
      const responseId = reminder.response_id;
      try {
        // A bounced address stays unclaimed: nothing went out, and nothing failed.
        if (await isUndeliverable(email)) continue;
        if (!(await claimReminder(reminder))) continue;
        if (await sendRetakeReminderEmail({ to: email, name, responseId })) {
          sent++;
          continue;
        }
        await releaseReminder(reminder);
        failed++;
      } catch (err) {
        failed++;
        logger.error({ err, responseId }, "libido-reminders: a reminder was not sent");
      }
    }
    if (failed || stoppedEarly) {
      problem =
        `sent ${sent} of ${due.length} due, ${failed} failed` +
        (stoppedEarly ? ", stopped at the time budget (tomorrow's run sends the rest)" : "");
      logger.error({ cron: NAME, reason: problem }, "libido-reminders: reminders were left out");
    }
    return NextResponse.json({ ok: true, due: due.length, sent, failed, stoppedEarly });
  } catch (err) {
    problem = (err as Error)?.message ?? "failed";
    logger.error({ err }, "libido-reminders cron failed");
    return NextResponse.json({ error: "Unable to send reminders." }, { status: 500 });
  } finally {
    await trackDuration();
    await recordCronRun(NAME, startedAtMs, problem ? "error" : "success", problem);
  }
}
