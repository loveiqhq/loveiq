/**
 * The State of Desire tick ("Email me a 5€ off code", the sheet after C7). Mark sends the codes by hand
 * (21 Dec 2026, M3): each tick posts one Slack line with the address. Once the report is sold somewhere
 * (STATE_OF_DESIRE_URL), its €5 coupon exists in Stripe and email_libido_sd is on, the hourly job
 * (server/journey.ts) sends one of the reader's own instead: once per person, whatever they said about
 * our hints, and with the same line to Mark whenever it can't.
 */
import { fetchAllRows } from "@features/admin/server/supabase";
import { getCouponIdForStage, mintStateOfDesireCode } from "@features/checkout/server/promoCodes";
import {
  HOUR,
  eachCandidate,
  emptyCounts,
  getJson,
  iso,
  isRestricted,
  tally,
  type JourneyContext,
  type StageCounts,
} from "@features/email-journeys/server/journeys";
import { claimAndSend, claimSend } from "@features/email-journeys/server/send";
import { STATE_OF_DESIRE_URL } from "@features/newsletter/logic/catalog";
import { isUndeliverable } from "@shared/emails/suppression";
import { isStaffEmail } from "@shared/env/staff-email";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import { notifySlack } from "@shared/observability/slack";
import { codeSpan, section } from "@shared/observability/slack-blocks";
import { postJourneyMessage } from "@shared/observability/slack-bot";

import { unsubscribeUrl } from "../emails/kit";
import { stateOfDesireEmail } from "../emails/state-of-desire";
import { CATCH_UP_HOURS } from "../logic/journey";
import { FOLLOW_UPS_TO, asCompany, libidoEmailsEnabled, mailboxHasRoom } from "./emails";
import { sendTarget } from "./store";

export const STATE_OF_DESIRE = "libido_state_of_desire";
/** Mark: "keep the two at least a few minutes apart", this one and the report's own email. */
const WAIT_MS = 10 * 60_000;
const DAY = 24 * HOUR;
const VALID_DAYS = 14;

/**
 * Whether the job sends the codes. While it doesn't, each tick asks Mark for one.
 * ponytail: asked at the tick, so switching it off strands the ticks since the last run. Look those up
 * by hand (state_of_desire_opt_in_at without a row in email_journey_send).
 */
export const codesGoByEmail = async (): Promise<boolean> =>
  libidoEmailsEnabled() &&
  STATE_OF_DESIRE_URL !== null &&
  getCouponIdForStage("state_of_desire") !== null &&
  (await isFeatureEnabled("email_libido_sd", false));

/** The line where the main survey's ticks show, by the bot that posts those, else by the webhook. */
export async function askMarkForCode(responseId: string, email: string): Promise<void> {
  // His to send from here on: the job leaves out whoever has a row.
  await claimSend({ emailKey: STATE_OF_DESIRE, target: sendTarget(responseId) }).catch(() => null);
  const line = {
    // A lock screen and a failed post's record show this: the survey, never the address.
    text: `Libido Blueprint · State of Desire ticked, survey ${responseId.slice(0, 8)}`,
    blocks: [
      section(
        `:gift: Libido Blueprint · State of Desire ticked: send the 5€ code to ${codeSpan(email)}`
      ),
    ],
  };
  if (!(await postJourneyMessage(line)))
    await notifySlack({ channel: "survey", kind: STATE_OF_DESIRE, ...line });
}

/** On any of their reports: a code sent, tried or left to Mark. */
async function hadOne(email: string): Promise<boolean> {
  const theirs = await getJson<{ response_id: string }[]>(
    `/rest/v1/libido_blueprint_contact?email=eq.${encodeURIComponent(email)}&select=response_id`
  );
  const rows = await getJson<unknown[]>(
    `/rest/v1/email_journey_send?email_key=eq.${STATE_OF_DESIRE}` +
      `&target=in.(${theirs.map((r) => sendTarget(r.response_id)).join(",")})&select=id&limit=1`
  );
  return rows.length > 0;
}

export async function sendStateOfDesireCodes(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const until = ctx.nowMs - WAIT_MS;
  const rows = await fetchAllRows<{ response_id: string; email: string; name: string | null }>(
    "/rest/v1/libido_blueprint_contact?select=response_id,email,name" +
      `&state_of_desire_opt_in_at=lte.${iso(until)}` +
      `&state_of_desire_opt_in_at=gt.${iso(until - CATCH_UP_HOURS * HOUR)}` +
      "&order=created_at.asc,response_id.asc"
  );
  if (!rows) throw new Error("libido_blueprint_contact could not be read");
  const asked = rows.filter((r) => !isStaffEmail(r.email));
  counts.candidates = asked.length;
  await eachCandidate(ctx, counts, asked, async ({ response_id: id, email, name }) => {
    // They asked for this one, so an unsubscribe from our lists doesn't stop it.
    if (
      (await hadOne(email)) ||
      (await isUndeliverable(email)) ||
      (await isRestricted(email)) ||
      !(await mailboxHasRoom(email, FOLLOW_UPS_TO))
    ) {
      counts.skipped++;
      return;
    }
    const wayOut = unsubscribeUrl(email, STATE_OF_DESIRE);
    const validUntil = new Date(ctx.nowMs + VALID_DAYS * DAY);
    // A day longer in Stripe than the email says, so the day it names is over everywhere.
    const code =
      wayOut && (await mintStateOfDesireCode(Math.floor((validUntil.getTime() + DAY) / 1000)));
    const outcome = code
      ? await claimAndSend(
          ctx.resend,
          { emailKey: STATE_OF_DESIRE, target: sendTarget(id) },
          {
            to: email,
            email: stateOfDesireEmail({
              name,
              code,
              validUntil,
              shopUrl: STATE_OF_DESIRE_URL!,
              unsubscribeUrl: wayOut,
            }),
            stage: STATE_OF_DESIRE,
            unsubscribeUrl: wayOut,
            ...asCompany(id),
          }
        )
      : "failed";
    tally(counts, outcome);
    // They were promised it, so a failure is Mark's to make good, not the next run's.
    if (outcome === "failed" || outcome === "retry") await askMarkForCode(id, email);
  });
  return counts;
}
