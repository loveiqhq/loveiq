/**
 * The Libido Blueprint's follow-ups, sent by the hourly job (app/api/cron/libido-emails). When each is
 * due, its switch and its holdout: logic/journey.ts. Who gets one is here, and read again right before
 * each send: every reader, whatever they answered about our hints and insights (the DPO, 30 Dec 2026),
 * until they unsubscribe. About the newest of their reports (after a payment, about the one they paid
 * for), each email once however often they retake the test, and no more offers once they have bought.
 */
import { fetchAllRows } from "@features/admin/server/supabase";
import {
  HOUR,
  eachCandidate,
  emptyCounts,
  getJson,
  iso,
  isRestricted,
  mayEmail,
  runStages,
  tally,
  type JourneyContext,
  type JourneyRun,
  type StageCounts,
} from "@features/email-journeys/server/journeys";
import { claimAndSend, recordHoldout } from "@features/email-journeys/server/send";
import { isStaffEmail } from "@shared/env/staff-email";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import { previousReportingDay, reportingDay } from "@shared/time/reporting-day";

import { FOLLOW_UP_EMAILS } from "../emails/journey";
import { testOrigin, unsubscribeUrl } from "../emails/kit";
import {
  CATCH_UP_HOURS,
  FOLLOW_UPS,
  FOUNDER_CALLS_A_WEEK,
  isHeldOut,
  rule,
  type FollowUp,
} from "../logic/journey";
import { FOLLOW_UPS_TO, FROM_FOUNDERS, asCompany, mailboxHasRoom } from "./emails";
import { STATE_OF_DESIRE, codesGoByEmail, sendStateOfDesireCodes } from "./stateOfDesire";
import { reportPathAgain, reportTexts, sendTarget } from "./store";

const NAMES = Object.keys(FOLLOW_UPS) as FollowUp[];
const LIST = "Applied Psychometrics emails about your report <report.appliedpsychometrics.org>";

interface Report {
  id: string;
  /** When the reader agreed and the survey began. */
  consent_at: string | null;
  created_at: string;
  report_token_hash: string | null;
  libido_blueprint_contact: { email: string; name: string | null };
}
/** All an address has with us: its reports, newest first, and the follow-ups it got or was kept from. */
interface Reader {
  reports: {
    response_id: string;
    libido_blueprint_response: {
      unlocked_at: string | null;
      libido_blueprint_payment: { status: string }[];
    };
  }[];
  sends: { email_key: FollowUp; status: string; claimed_at: string }[];
}

/** The reports whose moment for this email has come, or came within the catch-up time. */
async function reportsDue(name: FollowUp, nowMs: number): Promise<Report[]> {
  const { after, hours, everyone } = rule(name);
  const until = nowMs - hours * HOUR;
  const between = (column: string) =>
    `&${column}=lte.${iso(until)}&${column}=gt.${iso(until - CATCH_UP_HOURS * HOUR)}`;
  const columns =
    "id,consent_at,created_at,report_token_hash,libido_blueprint_contact!inner(email,name)";
  const rows = await fetchAllRows<Report>(
    "/rest/v1/libido_blueprint_response?select=" +
      (after === "survey"
        ? `${columns}&unlocked_at=is.null${between("created_at")}`
        : `${columns},libido_blueprint_payment!inner(paid_at)&libido_blueprint_payment.is_test=is.false` +
          // Trustpilot forbids choosing whom to ask, so neither a refund nor a dispute stops the review's.
          (everyone
            ? "&libido_blueprint_payment.status=in.(paid,refunded)"
            : "&unlocked_at=not.is.null&libido_blueprint_payment.status=eq.paid") +
          between("libido_blueprint_payment.paid_at")) +
      "&order=created_at.asc,id.asc"
  );
  if (!rows) throw new Error("libido_blueprint_response could not be read");
  return rows;
}

async function readerOf(email: string): Promise<Reader> {
  const reports = await getJson<Reader["reports"]>(
    `/rest/v1/libido_blueprint_contact?email=eq.${encodeURIComponent(email)}` +
      "&select=response_id,libido_blueprint_response(unlocked_at,libido_blueprint_payment(status))" +
      "&order=created_at.desc"
  );
  const targets = reports.map((r) => sendTarget(r.response_id)).join(",");
  const sends = await getJson<Reader["sends"]>(
    `/rest/v1/email_journey_send?email_key=in.(${NAMES.join(",")})&target=in.(${targets})&select=email_key,status,claimed_at`
  );
  return { reports, sends };
}

const priceEmail = ({ sends }: Reader) =>
  sends.find((s) => s.email_key === "libido_choose_price" && s.status === "sent");

function isDue(name: FollowUp, id: string, reader: Reader): boolean {
  const { reports, sends } = reader;
  const newest = reports[0];
  if (!newest || sends.some((s) => s.email_key === name)) return false;
  if (rule(name).after === "payment") return true;
  // A refund ends them too: that reader has had the full report and given it back.
  const bought = reports.some(
    ({ libido_blueprint_response: r }) =>
      r.unlocked_at !== null ||
      r.libido_blueprint_payment.some((p) => p.status === "paid" || p.status === "refunded")
  );
  if (bought || newest.response_id !== id) return false;
  return name !== "libido_price_reminder" || priceEmail(reader) !== undefined;
}

/** How long the survey took, if one sitting explains it: a pause would count the hours in between. */
function minutesOf({ consent_at, created_at }: Report): number | undefined {
  const minutes = Math.round((Date.parse(created_at) - Date.parse(consent_at ?? "")) / 60_000);
  return minutes >= 3 && minutes <= 30 ? minutes : undefined;
}

const CALL: FollowUp = "libido_founder_call";
/** Where a call with Mark and Marcus is booked. Without it nobody is invited to one. */
const bookingUrl = () => /^https:\/\/\S+$/.exec(process.env.LIBIDO_FOUNDER_CALL_URL ?? "")?.[0];

async function callsAreFull(nowMs: number): Promise<boolean> {
  const invited = await getJson<unknown[]>(
    `/rest/v1/email_journey_send?email_key=eq.${CALL}&status=in.(claimed,sent)` +
      `&claimed_at=gt.${iso(nowMs - 7 * 24 * HOUR)}&select=id&limit=${FOUNDER_CALLS_A_WEEK}`
  );
  return invited.length >= FOUNDER_CALLS_A_WEEK;
}

// ponytail: each reader is read again every hour of the catch-up time. Leave out in one read those who
// already have the email once a run comes near its budget (cron_run says "stopped at the budget").
async function sendFollowUp(name: FollowUp, ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const reports = (await reportsDue(name, ctx.nowMs)).filter(
    ({ libido_blueprint_contact: c }) => !isStaffEmail(c.email)
  );
  counts.candidates = reports.length;
  await eachCandidate(ctx, counts, reports, async (report) => {
    const { email, name: called } = report.libido_blueprint_contact;
    const path = reportPathAgain(report);
    const reader = path ? await readerOf(email) : null;
    if (
      !reader ||
      !isDue(name, report.id, reader) ||
      !(await mayEmail(email)) ||
      (await isRestricted(email)) ||
      (name === CALL && (await callsAreFull(ctx.nowMs)))
    ) {
      counts.skipped++;
      return;
    }
    const claim = { emailKey: name, target: sendTarget(report.id) };
    if (isHeldOut(name, report.id)) {
      if (await recordHoldout(claim)) counts.held++;
      else counts.skipped++;
      return;
    }
    if (!(await mailboxHasRoom(email, FOLLOW_UPS_TO))) {
      counts.skipped++;
      return;
    }
    const wayOut = unsubscribeUrl(email, name);
    if (!wayOut) throw new Error("UNSUBSCRIBE_SECRET is not set: no follow-up goes without it");
    const spokenOf =
      name === "libido_price_reminder" ? priceEmail(reader)!.claimed_at : report.created_at;
    const mail = FOLLOW_UP_EMAILS[name]({
      name: called,
      reportUrl: `${testOrigin()}${path}`,
      unsubscribeUrl: wayOut,
      yesterday: reportingDay(new Date(spokenOf)) === previousReportingDay(new Date(ctx.nowMs)),
      minutes: minutesOf(report),
      texts: name === "libido_chapter_teaser" ? await reportTexts() : undefined,
      bookingUrl: name === CALL ? bookingUrl() : undefined,
    });
    const outcome = await claimAndSend(ctx.resend, claim, {
      to: email,
      email: mail,
      stage: name,
      unsubscribeUrl: wayOut,
      listId: LIST,
      ...asCompany(report.id, name === CALL ? FROM_FOUNDERS : undefined),
    });
    tally(counts, outcome);
  });
  return counts;
}

export const runLibidoJourney = (ctx: JourneyContext): Promise<JourneyRun> =>
  runStages(ctx, [
    {
      name: STATE_OF_DESIRE,
      isOn: codesGoByEmail,
      run: () => sendStateOfDesireCodes(ctx),
    },
    ...NAMES.map((name) => ({
      name,
      isOn: async () =>
        (name !== CALL || bookingUrl() !== undefined) &&
        (await isFeatureEnabled(rule(name).flag, false)),
      run: () => sendFollowUp(name, ctx),
    })),
  ]);
