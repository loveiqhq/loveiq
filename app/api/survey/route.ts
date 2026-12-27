import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { fromAddress, getMailer, sesKeysSet } from "@shared/emails/mailer";
import { z } from "zod";
import {
  isSurvey2Run,
  QUESTION_ORDER_ARM_KEY,
  questionOrderArmOfSubmission,
} from "@shared/experiments/questionOrderArm";
import {
  EMAIL_QUESTION_ARM_KEY,
  EMAIL_QUESTION_WINNER,
} from "@shared/experiments/emailQuestionArm";
import {
  checkRateLimit,
  checkCooldown,
  getClientIp,
  releaseCooldown,
} from "@shared/http/ratelimit";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { verifyCsrfToken } from "@shared/http/csrf";
import { mergeTrackerArm, stampLandingArm } from "@shared/experiments/stampArm";
import {
  detailsQuestionsArmOfSubmission,
  type DetailsQuestionsArm,
} from "@shared/experiments/detailsQuestionsArm";
import { redactReportToken } from "@shared/format/redact-report-token";
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";
import { isProbeRequest } from "@shared/http/probe-cookie";
import { BOT_UA_REGEX } from "@shared/http/bot-user-agent";
import { LANDING_PATH_TRACKER_KEY } from "@features/attribution/server/traffic";
import logger from "@shared/observability/logger";
import { requestCountry } from "@shared/http/request-country";
import { countryNameForCode } from "@/data/countries";
import { isTimeZone } from "@features/newsletter/logic/schedule";
import { buildSubmissionJourney } from "@features/attribution/server/journey";
import { buildJourneyMessage } from "@features/attribution/server/slack-journey";
import { tryPostJourneyViaBot } from "@features/attribution/server/journey-message";
import { noteReaderReturn } from "@features/attribution/server/return-ping";
import { codeSpan } from "@shared/observability/slack-blocks";
import { notifySlack, maskEmail, escapeSlack } from "@shared/observability/slack";
import { surveyCompleteEmail } from "@features/survey/server/emails/survey-complete";
import { surveyCompleteBEmail } from "@features/survey/server/emails/survey-complete-b";
import { reportReadyEmail } from "@features/email-journeys/emails/free-funnel";
import {
  coreUnlockedEmail,
  fullUnlockedEmail,
  withShareOpen,
} from "@features/email-journeys/emails/purchase";
import { EMAIL_STAGES, isEmailSwitchOn } from "@features/email-journeys/logic/catalog";
import { buildUnsubscribeUrl, UNSUBSCRIBE_CAMPAIGNS } from "@shared/emails/unsubscribe-token";
import { isEmailSuppressed } from "@shared/emails/suppression";
import { emailExperimentTags, pickEmailVariant } from "@shared/emails/ab-variant";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { ensurePersonalReportForSubmission } from "@features/report/server/personalReport";
import { INITIAL_UNLOCK_PRICE_CENTS } from "@features/report/logic/initialUnlockGate";
import {
  isInInitialGateCohort,
  joinInitialGateCohort,
} from "@features/report/server/initialGateState";
import {
  gatePickerArmFor,
  gateRevealArmFor,
  isGatePriceEnabled,
} from "@features/report/server/gateRevealSwitch";
import { GATE_REVEAL_ARM_KEY, type GateRevealArm } from "@shared/experiments/gateRevealArm";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";
import type { SurveyAnswers } from "@features/survey/server/types";
import { surveyAnswersSchema } from "@features/survey/server/answersSchema";
import { expertTalkRequestOf, postExpertTalkRequest } from "@features/survey/server/expertTalkPost";
import {
  computeSurveyScoring,
  ensureSubmissionScored,
  fetchSubmissionBySessionId,
  isSurveyClosed,
  SUBMIT_OUTCOME_UNKNOWN,
  submitSurveyOnce,
} from "@features/survey/server/server";
import {
  countAnsweredQuestions,
  describeQuestionCount,
  dropBlankOptionalAnswers,
} from "@features/survey/server/utils";
import { SURVEY_EMAIL_RE, tidySurveyEmail } from "@features/survey/email";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import {
  JOURNEY_TRACKER_KEY,
  PAY_TO_START_JOURNEY,
  readPrepaidToken,
} from "@features/pay-to-start/logic/journey";
import {
  claimPayToStartForSubmission,
  claimResponseFields,
  claimSettlesCookie,
  claimedEntitlementFor,
  reportClaimProblem,
  type ClaimOutcome,
} from "@features/pay-to-start/server/claim";
import {
  PREPAID_COOKIE,
  clearedPrepaidCookieOptions,
} from "@features/pay-to-start/server/entitlement";
import { initialUnlockEmail } from "@features/report/server/emails/initial-unlock";
import { reportFullEmail } from "@features/report/server/emails/report-full";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

/**
 * The half the pre-report wizard's map names the EUR 1.99 page's offer by (the reply's
 * `initialGateArm`): Mark's 50/50's own half. While Choose your price replaces that page (the
 * picker test, either half), nothing: every reader chooses their price, so the map names none
 * (offerForGateArm's "today").
 */
function wizardGateArm(
  revealArm: GateRevealArm | null,
  pickerArm: GatePickerArm | null
): GateRevealArm | null {
  return pickerArm ? null : revealArm;
}

// eslint-disable-next-line no-secrets/no-secrets
const BASE62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function generateReportToken(): string {
  const bytes = randomBytes(20);
  let token = "rpt_";
  for (const b of bytes) token += BASE62[b % BASE62.length];
  return token;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A new report link for a submission, or null. Tried twice: the link is created only
 * here, and without one the reader's report works in this browser only (bare /report)
 * and the report-ready email links there too.
 */
async function createReportToken(submissionId: number): Promise<string | null> {
  const supabaseUrl = supabaseRestUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const token = generateReportToken();
    try {
      const res = await fetchWithTimeout(`${supabaseUrl}/rest/v1/report_access_token`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({ token, survey_submission_id: submissionId }),
        timeoutMs: 5000,
      });
      if (res.ok) return token;
      // warn-not-error: the reader still gets their submission saved.
      logger.warn({ status: res.status, attempt }, "Failed to create report access token");
    } catch (err) {
      logger.warn({ err, attempt }, "Error creating report access token");
    }
  }
  return null;
}

/** The submission's existing report link, or a new one if it never got one. */
async function reportTokenFor(submissionId: number): Promise<string | null> {
  const supabaseUrl = supabaseRestUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return null;
  try {
    const res = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/report_access_token?survey_submission_id=eq.${submissionId}&select=token&limit=1`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, timeoutMs: 5000 }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ token?: string }>;
      if (rows[0]?.token) return rows[0].token;
    }
  } catch (err) {
    logger.warn({ err, submissionId }, "Report token lookup failed on a replayed submit");
  }
  return createReportToken(submissionId);
}

/**
 * Once the submission is persisted, the partial-save row is dead weight and contains PII
 * (raw answers). Delete it so we don't retain drafts past the point of need. A pg_cron job
 * sweeps any stragglers (e.g. session_id mismatch or pre-cleanup-deploy rows).
 */
function scheduleDraftCleanup(sessionId: string, submissionId: number): void {
  const supabaseUrl = supabaseRestUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return;
  scheduleAfterResponse("survey-partial-cleanup", async () => {
    try {
      await fetchWithTimeout(
        `${supabaseUrl}/rest/v1/survey_partial_save?session_id=eq.${encodeURIComponent(sessionId)}`,
        {
          method: "DELETE",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: "return=minimal",
          },
          timeoutMs: 5000,
        }
      );
    } catch (err) {
      logger.warn({ err, sessionId, submissionId }, "Failed to delete partial save");
    }
  });
}

/**
 * The reply for a submit whose session already has a submission (see POST). Sends
 * nothing: the email and the Slack post went out with the first one.
 *
 * Pay to start: it claims what the browser's cookie holds (the first reply may have
 * died before its claim), or reports the claim that submission already made, so a lost
 * reply never leaves a paid report locked or the wizard asking for nothing.
 */
async function replyWithExistingSubmission(
  body: unknown,
  prepaidToken: string | null
): Promise<NextResponse | null> {
  const sessionId = (body as { sessionId?: unknown } | null)?.sessionId;
  if (typeof sessionId !== "string" || !UUID_RE.test(sessionId)) return null;
  const existing = await fetchSubmissionBySessionId(sessionId).catch(() => null);
  if (!existing) return null;
  // Its first request may have died after the insert, before scoring (an admin recovery
  // scores, a submit that landed after we stopped waiting does not), and a report without
  // scoring is "Can't find your report". A no-op when it is scored.
  const answers = surveyAnswersSchema.safeParse((body as { answers?: unknown }).answers);
  if (answers.success) await ensureSubmissionScored(existing.id, answers.data as SurveyAnswers);
  const reportToken = await reportTokenFor(existing.id);
  if (reportToken) {
    scheduleAfterResponse("personal-report-bootstrap", async () => {
      await ensurePersonalReportForSubmission({ reportToken, submissionId: existing.id });
    });
  }
  // A repeat re-saves the draft on its way here (the client's recovery snapshot): Retry, a
  // page that loaded mid-submit and resent, an admin recovery. The first submit's delete
  // has run already, so without this one the answers and IP sat in it for 30 days.
  scheduleDraftCleanup(sessionId, existing.id);
  const claim = prepaidToken
    ? await claimPayToStartForSubmission({
        reportToken,
        submissionId: existing.id,
        token: prepaidToken,
      })
    : await claimedEntitlementFor(existing.id);
  if (claim) {
    scheduleAfterResponse("pts-claim-report", () => reportClaimProblem(claim, existing.id));
  }
  const gated = await isInInitialGateCohort(existing.id);
  const [revealArm, pickerArm] =
    gated && !prepaidToken
      ? await Promise.all([gateRevealArmFor(sessionId), gatePickerArmFor(sessionId)])
      : [null, null];
  const wizardArm = wizardGateArm(revealArm, pickerArm);
  const response = NextResponse.json(
    {
      success: true,
      submissionId: existing.id,
      ...(reportToken ? { reportToken } : {}),
      ...(claim ? claimResponseFields(claim) : {}),
      // No price while Choose your price runs: every reader chooses their own.
      ...(gated && !pickerArm ? { initialGatePriceCents: INITIAL_UNLOCK_PRICE_CENTS } : {}),
      ...(wizardArm ? { initialGateArm: wizardArm } : {}),
    },
    { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
  );
  if (prepaidToken && claim && claimSettlesCookie(claim)) {
    response.cookies.set(PREPAID_COOKIE, "", clearedPrepaidCookieOptions());
  }
  return response;
}

/**
 * A zone the newsletter can store: newsletter_subscriber.time_zone's own check (letters, then up
 * to two parts after a slash) and one this server's Intl knows. "EST5EDT" passes Intl but not the
 * check, so it is dropped here rather than refused at enrolment.
 */
function isStorableTimeZone(zone: string): boolean {
  const [area, ...rest] = zone.split("/");
  return (
    rest.length <= 2 &&
    /^[A-Za-z_]+$/.test(area ?? "") &&
    rest.every((part) => /^[A-Za-z0-9_+-]+$/.test(part)) &&
    isTimeZone(zone)
  );
}

const surveySchema = z.object({
  // The same rule the email question applies (features/survey/email.ts), after the same
  // tidying of pasted extras, so nothing the question let through is refused here.
  email: z
    .string()
    .max(400)
    .transform(tidySurveyEmail)
    .pipe(z.string().max(320).regex(SURVEY_EMAIL_RE)),
  // Below, every field a real browser can have stored gets a fallback instead of a
  // refusal (`.catch`). At this point a 400 is a dead end: Retry resends the same stored
  // payload, and only Start Over, which discards every answer, gets the reader out.
  // The name box had no limit: a long name is cut rather than refused.
  firstName: z
    .string()
    .max(2_000)
    .transform((s) => s.trim().slice(0, 80))
    .catch(""),
  // Key/value bounds and the per-question selection cap live in the schema module so
  // they can be tested directly — Next.js rejects arbitrary exports from a route file.
  answers: surveyAnswersSchema,
  startedAt: z
    .string()
    .datetime()
    .catch(() => new Date().toISOString()),
  // Clamped to between zero and a day, never rejected. Answers persist on the device, so
  // a reader can start one day and finish the next: the old .max() returned 400 to every
  // such reader, and three who answered every question never got a report
  // (2026-09-21/22/28). A device clock set back makes it negative, which the .min(0)
  // that stayed refused the same way. The clamp only keeps the averages honest.
  durationMs: z
    .number()
    .int()
    .transform((ms) => Math.min(Math.max(ms, 0), 86_400_000))
    .catch(0),
  // 1000 (not 500) so a Google Ads click id (gclid, ~100 chars) captured
  // alongside utm params + the A/B stamps below fits without rejecting the
  // submission. Column is `text`, so the cap is only an anti-abuse bound.
  // Over the bound, the tracker is dropped (one reader's attribution) rather than the
  // submission refused.
  utmTracker: z.string().max(1000).optional().nullable().catch(null),
  // Not a UUID (the client's fallback id, from a browser without crypto.randomUUID):
  // submitted without the session, rather than refused. The column is uuid.
  sessionId: z.string().regex(UUID_RE).optional().nullable().catch(null),
  /**
   * PostHog `$session_id` for the browsing session that finished the survey, used
   * to deep-link the Slack notification to the session replay.
   *
   * Validated as an opaque id, not a UUID: PostHog's format is its own business and
   * has changed before, so the guard is "short, and safe to paste into a URL path"
   * rather than a shape that would silently start rejecting every id after a
   * posthog-js upgrade. It is interpolated into a Slack link, so the character class
   * is what stops it carrying anything else in there.
   */
  posthogSessionId: z
    .string()
    .max(100)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional()
    .nullable()
    .catch(null),
  /**
   * The order answer options were SHOWN in, per question — `{ "<qId>": ["<label>", …] }`.
   *
   * Needed to separate primacy bias from real preference when ranking multi-select
   * answers: randomising the order without recording it just replaces one unusable
   * dataset with another.
   *
   * Bounded on every axis for the same reason `answers` is — this lands in JSONB, and
   * the client is untrusted. Never used to resolve an answer (submit_survey matches on
   * exact option text), so a wrong or absent value costs analysis, never correctness.
   */
  optionOrder: z
    .record(z.string().min(1).max(16), z.array(z.string().max(500)).max(60))
    .refine((obj) => Object.keys(obj).length <= 200, { message: "Too many option orders" })
    .optional()
    .nullable()
    .catch(null),
  /**
   * The browser's time zone (Intl), e.g. "Europe/Berlin", stored on survey_submission.time_zone:
   * it times the newsletter since the postal code question went (19 Dec 2026). The shape is the
   * newsletter's own check (newsletter_subscriber.time_zone); a zone this server doesn't know, or
   * anything else, is dropped, never refused.
   */
  timeZone: z.string().max(64).refine(isStorableTimeZone).optional().nullable().catch(null),
  /**
   * The first page this browser opened (shared/url/utm.ts), for the Slack journey's "First
   * page" (a glossary term, say). A bare path; anything else is dropped, never refused.
   */
  landingPath: z
    .string()
    .max(200)
    .regex(/^\/[^\s?#]*$/)
    .optional()
    .nullable()
    .catch(null),
  /**
   * "sheet" when the Q16015 Yes came once the opt-in's "Sure you want to miss out?" sheet
   * had been shown (features/survey/optInSheet.ts). Picks the consent version the Yes is
   * filed under; ignored for a No. Anything else is dropped, never refused.
   */
  marketingOptInVia: z.enum(["sheet"]).optional().nullable().catch(null),
  /**
   * The State of Desire sheet's box was ticked (Mark, 13 Nov: "just record the tick for now").
   * Kept on the submission with its consent record (submitSurveyOnce) and named on its
   * #incoming-surveys message; Mark sends the code by hand. Anything but `true` is dropped,
   * never refused.
   */
  stateOfDesireTicked: z.literal(true).optional().nullable().catch(null),
  /**
   * The run's version of the test of Survey 2.0's last questions, as its draft recorded it
   * (resolveDetailsQuestionsArm). Kept for a Survey 2.0 run only (detailsQuestionsArmOfSubmission);
   * anything but a or b is dropped, never refused.
   */
  detailsArm: z.enum(["a", "b"]).optional().nullable().catch(null),
  website: z.string().max(0).optional().nullable(),
});

const RATE_LIMIT_CONFIG = {
  bucket: "survey",
  limit: 3,
  windowMs: 60_000,
};

const EMAIL_COOLDOWN_MS = 300_000;

const notifySlackSurvey = async ({
  submissionId,
  sessionId,
  email,
  firstName,
  questionCount,
  survey2,
  details,
  durationMs,
  stateOfDesireTicked = false,
}: {
  submissionId: number;
  sessionId: string | null;
  email: string;
  firstName: string;
  questionCount: number;
  survey2: boolean;
  /** The run's version of the test of Survey 2.0's last questions: its screens are its count's. */
  details: DetailsQuestionsArm | null;
  durationMs: number;
  stateOfDesireTicked?: boolean;
}) => {
  // Routed through notifySlack rather than a bespoke fetch, which is what buys the
  // 60s dedup, the dead-letter row on failure, and Block Kit support. The old
  // hand-rolled sender had none of those and re-implemented email masking inline.
  const journey = await buildSubmissionJourney(submissionId);

  if (!journey) {
    // The submission row was unreadable (a slow replica, say). Still tell the team
    // something rather than going silent.
    await notifySlack({
      channel: "survey",
      kind: "survey_completed",
      text: `:memo: Survey completed #${submissionId} — ${escapeSlack(firstName)} (${codeSpan(maskEmail(email))}) — ${describeQuestionCount(questionCount, survey2, details)} in ~${Math.round(durationMs / 60_000)} min${stateOfDesireTicked ? " — State of Desire: *ticked* (send the study)" : ""}`,
      username: "survey_response",
      context: { submissionId, sessionId },
    });
    return;
  }

  const message = buildJourneyMessage(journey, {
    kind: "survey_completed",
    questionCount,
    stateOfDesireTicked,
  });

  logger.info(
    {
      submissionId,
      sessionId,
      blocks: message.blocks.length,
      payloadChars: message.size,
      trimmed: message.trimmed,
      arms: journey.arms,
    },
    "Sending Slack survey notification"
  );

  // Post via the Slack bot when it is configured, so later milestones can EDIT
  // this message instead of it being frozen at the one instant of submission (the
  // rail here can only ever show step 1 of 5 — nothing downstream exists yet).
  // Falls through to the webhook when unconfigured or on failure, so behaviour is
  // unchanged without a token.
  const viaBot = await tryPostJourneyViaBot({
    submissionId,
    questionCount,
    message,
    milestones: journey.milestones,
  });
  if (!viaBot) {
    await notifySlack({
      channel: "survey",
      kind: "survey_completed",
      text: message.text,
      blocks: message.blocks,
      username: "survey_response",
      context: { submissionId, sessionId },
    });
  }

  // A survey begun on an earlier day was a draft they came back to finish: the one return a
  // thread can only hear of now, the moment it exists (return-ping.ts). Kept for AP-Analytics
  // whichever way the message went; only the bot's has a thread to reply in.
  await noteReaderReturn({
    submissionId,
    source: "draft",
    at: new Date(journey.timings.completedAt ?? Date.now()),
    reader: {
      finishedAt: journey.timings.completedAt,
      startedAt: journey.timings.startedAt,
      internal: journey.internal,
      emailMasked: journey.emailMasked,
    },
  });
};

export async function POST(request: Request) {
  // Server-Timing stage timestamps. Markers ship in the success response so
  // engineers can read per-stage durations from DevTools Network → Timing.
  const tStart = performance.now();

  const csrfValid = await verifyCsrfToken(request);
  if (!csrfValid) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, RATE_LIMIT_CONFIG);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Please try again later." },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil((rateLimit.resetAt.getTime() - Date.now()) / 1000)),
        },
      }
    );
  }

  // F-04: reject new submissions while the survey is paused/closed. Admins
  // set `survey.status` in the database (the admin's switch was removed with the old admin
  // on 16 Oct 2026); isSurveyClosed() reads it
  // (30s in-process cache, fails OPEN on Supabase trouble so infra blips never
  // block real users).
  if (await isSurveyClosed()) {
    return NextResponse.json(
      { error: "The survey is currently paused. Please check back soon." },
      { status: 409 }
    );
  }

  // F-12: incident kill switch. The `survey_submissions` system flag gates BOTH
  // /api/survey and /api/survey-partial (per its description + the DR runbook).
  // Without this check the kill switch only stopped draft saves while real
  // submissions kept landing — a broken halt. 503 mirrors /api/survey-partial.
  if (!(await isFeatureEnabled("survey_submissions"))) {
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }

  const body: unknown = await request.json().catch(() => ({}));

  // Pay to start: the entitlement this browser paid for before the survey, if any. Its
  // httpOnly cookie is the only link between the payment and these answers.
  const prepaidToken = readPrepaidToken(request.headers.get("cookie"));

  // A replay of a submission that already landed gets that submission back instead of a
  // refusal: a reply lost to the network, a reload mid-submit, or a draft an admin
  // recovered. Re-checking its payload or its email cooldown could only strand the
  // reader (a Retry inside the cooldown was refused for five minutes, shown as "we lost
  // connection").
  const replay = await replyWithExistingSubmission(body, prepaidToken);
  if (replay) return replay;

  const parsed = surveySchema.safeParse(body);
  if (!parsed.success) {
    // The email is the one field a reader can still get wrong. Saying so lets the screen
    // send them back to fix it, instead of offering only Start Over.
    const emailOnly = parsed.error.issues.every((issue) => issue.path[0] === "email");
    return NextResponse.json(
      { error: "Invalid input", ...(emailOnly ? { field: "email" } : {}) },
      { status: 400 }
    );
  }

  const {
    email,
    firstName,
    answers: submittedAnswers,
    startedAt,
    durationMs,
    utmTracker,
    sessionId,
    posthogSessionId,
    optionOrder,
    landingPath,
    timeZone,
    marketingOptInVia,
    stateOfDesireTicked,
    detailsArm: claimedDetailsArm,
    website,
  } = parsed.data;
  // A blank optional answer (16019, 16020 typed into and cleared) is no answer. Dropped
  // before anything counts, scores or stores it, so submit_survey never writes an empty row.
  const answers = dropBlankOptionalAnswers(submittedAnswers);
  // No country question since 19 Dec 2026 (Mark, 16 Dec): the country the reader's network gives
  // stands in for it under 15001, so the price tier, the profile's location, the newsletter's zone
  // and AP read it as they read the answer. An answer the reader still gave (a classic run, or a
  // draft begun before) wins.
  const networkCountry = countryNameForCode(requestCountry(request));
  if (networkCountry && answers["15001"] === undefined) answers["15001"] = networkCountry;
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedFirstName = firstName.trim();

  /**
   * Stamp the sticky landing arm onto the submission's utm_tracker JSON so
   * submissions stay sliceable by arm in the DB.
   *
   * The body of this moved to `stampLandingArm` so the partial-save route can
   * apply the SAME stamp — it had none, which meant the arm was recorded for
   * everyone who finished and nobody who dropped out. Behaviour here is
   * unchanged: cookie-only, 1000-char budget, non-JSON left alone.
   *
   * `survey_variant` is no longer stamped. The survey theme test concluded on
   * 2026-08-25, the arm cookie is expired rather than written, so this read could
   * only ever have produced nothing — a dead branch reading a cookie with no
   * writer. Past submissions keep theirs; new ones legitimately have no survey
   * arm, which also makes the final 453/411 split permanently reproducible.
   */
  /**
   * The C13 opening-order arm is DERIVED here rather than sent by the client.
   * `questionOrderArmAt` is pure and deterministic over the session id and the run's
   * start, both already in this payload — so recomputing it server-side agrees with
   * what the respondent actually saw, and a client cannot misreport its arm. A run
   * begun during the test gets the arm its session id drew; one begun from the test's
   * end (QUESTION_ORDER_TEST_END, 21 Nov 2026) gets the new order, as every run is asked.
   *
   * ONE EXCEPTION, and it is not production. `?order=control|variant` previews
   * either arm on dev and staging; a previewer whose session hashes the other way
   * sees one arm and is stamped with the other. `resolveQuestionOrderOverride`
   * returns null on production, so no real respondent can land in that state — but
   * staging shares this database, so such a row does exist in the same table. It is
   * internal traffic and `is_likely_test` already marks the @loveiq.org ones; noted
   * here rather than fixed, because the alternative is letting the client tell the
   * server its arm, which is the property this derivation exists to remove.
   *
   * AND ONE ON PRODUCTION, outside every readout. A draft begun before C13 launched
   * keeps the control order when it is resumed (`resolveDraftQuestionOrderArm`), so
   * its stamp can say "variant" for a control run. Such a run started before the
   * launch, and every C13 readout must filter on sessions started after it (see
   * questionOrderArm.ts), so these rows never reach one.
   *
   * Only stamped when a session id is present, which preserves the
   * "no session, no stamp" rule the landing arm follows: a crawler or a direct
   * hit still produces no utm_tracker at all rather than a bare {} .
   *
   * SURVEY 2.0 (Mark's Survey Review, 19 Nov 2026) is a third order, given by a switch rather
   * than the session id, so it can't be recomputed from the start. Its answers say it instead:
   * every 2.0 run answers its three closing questions (17001-17003), which no other order asks
   * (questionOrderArmOfSubmission).
   */
  const questionOrderArm = sessionId
    ? questionOrderArmOfSubmission(sessionId, Date.parse(startedAt), Object.keys(answers))
    : null;
  /**
   * The test of Survey 2.0's last questions: the version the run's draft recorded, for a Survey 2.0
   * run (detailsQuestionsArmOfSubmission). Its answers can't say: today's page writes the same ids.
   */
  const detailsArm = detailsQuestionsArmOfSubmission(Object.keys(answers), claimedDetailsArm);
  /**
   * Mark's 50/50 of his new EUR 1.99 page (gateRevealArm.ts), while its switch is on: from the
   * same session id, so it is the half the browser's sheets followed and the report's gate will
   * follow. A buyer who paid before the survey meets no EUR 1.99 page, so is in neither half.
   * Choose your price's picker test that replaced it (gatePriceArm.ts) by the same rules, from
   * the same session: while it runs the 50/50 gives no half, and its own (`choose_199`,
   * `choose_399`) is stamped instead.
   */
  const [gateRevealArm, gatePickerArm] =
    sessionId && !prepaidToken
      ? await Promise.all([gateRevealArmFor(sessionId), gatePickerArmFor(sessionId)])
      : [null, null];

  let mergedUtmTracker = await stampLandingArm(utmTracker, { arm: !prepaidToken });
  /**
   * The first page this browser opened. Unlike the stamps below it is attribution, which
   * the session id cannot give back, so it may start a tracker of its own: a visitor who
   * came straight to a glossary term from an AI chat carries no campaign, no referrer and
   * no landing cookie, and their first page is the whole answer to "where from". AP reads
   * the tracker's keys, so a tracker holding only this classifies as a null one does.
   * A report's address holds its token, which must not reach the database. A crawler or
   * our own probes start none: proxy.ts's filter for a visit, the same regex and cookie.
   *
   * It goes FIRST (23 Nov 2026). Stamped after the arms, it started a tracker they had
   * already been refused for, so a reader who came straight to /survey kept no arm at all:
   * 6 of the 7 such finishers from 17 to 23 Nov had no EUR 1.99 page half on record, and
   * the Slack posts and payments that read the stamp showed none. Near the 1000-char
   * budget the first page now wins over the arms, which the session id gives back.
   */
  const notVisitor =
    BOT_UA_REGEX.test(request.headers.get("user-agent") || "") ||
    isProbeRequest(request.headers.get("cookie"));
  if (landingPath && !notVisitor) {
    mergedUtmTracker = mergeTrackerArm(
      mergedUtmTracker ?? "{}",
      LANDING_PATH_TRACKER_KEY,
      redactReportToken(landingPath).slice(0, 100)
    );
  }
  // A visitor who paid before the survey is in no landing arm (stampLandingArm), and is
  // labelled by the server, never the browser: `journey` is stripped from everyone
  // else's tracker. Like every stamp below it never creates a tracker; the entitlement's
  // consumed_submission_id is the record, the label a convenience for grouping.
  mergedUtmTracker = mergeTrackerArm(
    mergedUtmTracker,
    JOURNEY_TRACKER_KEY,
    prepaidToken ? PAY_TO_START_JOURNEY : null
  );
  /**
   * NEVER CREATE A TRACKER JUST FOR THE ARM.
   *
   * `utm_tracker IS NOT NULL` is used as "this respondent has attribution data"
   * by get_dropout_funnel and three other analytics queries, which then classify
   * the source and fall back to 'direct'. 36.3% of submissions (748 of 2,058)
   * have no tracker and all of them have a session id — so stamping the arm
   * unconditionally would pull every one of them into those charts as 'direct',
   * inflating that bucket by more than half. So the C13 arm only joins a tracker
   * that exists already: the client's, the one the landing stamp made, or the one the
   * first page started above.
   *
   * The arm is a pure function of the session id and the run's start, both stored on
   * the submission, so nothing is lost: an unstamped respondent's arm is recomputed
   * rather than read. The stamp is a convenience for grouping, never the record.
   *
   * It commits only if it still fits the 1000-char budget, AFTER the landing arm and
   * the first page, so a tracker near the limit loses this stamp and keeps the older ones. A client's
   * own `question_order_arm` is dropped either way, as the landing stamp drops its
   * `landing_variant`: the arm is derived, never claimed. The rules live in
   * `mergeTrackerArm`, shared with the email question test's arm below.
   */
  mergedUtmTracker = mergeTrackerArm(mergedUtmTracker, QUESTION_ORDER_ARM_KEY, questionOrderArm);
  /**
   * The email question's version (`emailQuestionArm.ts`), by the same rules, so the stamp
   * is the version this respondent was shown (a staging preview with `?email=` excepted).
   * During its test (8 Oct to 4 Nov 2026) that was the arm drawn from the session id; since
   * then every free run is shown the anonymous one. It joins after C13's, so a tracker near
   * the limit gives this one up first.
   */
  mergedUtmTracker = mergeTrackerArm(
    mergedUtmTracker,
    EMAIL_QUESTION_ARM_KEY,
    // A buyer who paid before the survey is in no survey test: the browser showed them
    // today's question (SurveyEngine's payToStart), so nothing is stamped. Nor without a
    // session id: our survey always sends one, so we can't say what such a caller saw.
    sessionId && !prepaidToken ? EMAIL_QUESTION_WINNER : null
  );
  // Mark's 50/50, by the same rules: derived, never claimed, never starting a tracker. The
  // picker test's half under the same key, so the tracker gains no key the sparklines don't know.
  mergedUtmTracker = mergeTrackerArm(
    mergedUtmTracker,
    GATE_REVEAL_ARM_KEY,
    gatePickerArm ?? gateRevealArm
  );

  if (website) {
    // Honeypot field was filled — almost certainly a bot. Fire-and-forget
    // ops ping so abuse patterns become visible. The 60s dedup in
    // notifySlack collapses bursts from the same script.
    const ip = getClientIp(request);
    scheduleAfterResponse("survey-honeypot-slack", () =>
      notifySlack({
        channel: "ops",
        kind: "honeypot_triggered",
        text: `:robot_face: Honeypot triggered on /api/survey — IP ${escapeSlack(ip)} — email ${escapeSlack(maskEmail(normalizedEmail))}`,
        username: "ops_alerts",
      })
    );
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const cooldown = await checkCooldown(normalizedEmail, "survey-email", EMAIL_COOLDOWN_MS);
  if (!cooldown.allowed) {
    return NextResponse.json(
      { error: "Please wait before retrying." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(cooldown.retryAfterMs / 1000)) },
      }
    );
  }

  // End of gate (CSRF + rate limit + parse + cooldown). Scoring is sync.
  const tGate = performance.now();

  // A Survey 2.0 run, known by its own questions: its consent and its count are its own (its
  // screens, out of its 61, or its version's of the A/B test: 63 in A, 62 in B).
  const survey2 = isSurvey2Run(Object.keys(answers));
  const questionCount = survey2
    ? countAnsweredQuestions(answers, detailsArm)
    : Object.keys(answers).filter((key) => !key.endsWith("_other")).length;
  const scoringResult = computeSurveyScoring(answers as SurveyAnswers);

  // Q16015 ("Would you like to receive free LoveIQ hints and insights?") —
  // marketing opt-in. "Yes, I want to keep learning about myself." → true,
  // "No, I am not interested in this growth opportunity." → false, anything
  // else (older clients, skipped question) → null.
  const q16015Answer = answers["16015"];
  const marketingOptIn: boolean | null =
    typeof q16015Answer === "string" ? q16015Answer.trim().toLowerCase().startsWith("yes") : null;

  try {
    const { submissionId, isExisting } = await submitSurveyOnce({
      email: normalizedEmail,
      firstName: normalizedFirstName,
      answers: answers as SurveyAnswers,
      startedAt,
      durationMs,
      utmTracker: mergedUtmTracker,
      sessionId,
      posthogSessionId,
      optionOrder,
      timeZone,
      marketingOptIn,
      marketingOptInVia,
      survey2,
      stateOfDesireTicked: stateOfDesireTicked === true,
      ...(detailsArm ? { detailsArm } : {}),
    });
    const tSubmit = performance.now();

    // Bot signal: a real human cannot complete the assessment in under
    // 15 seconds. Fire a quiet ops ping for visibility — we don't block
    // the submission (false positives possible with the survey's resume
    // flow), just surface it so abuse patterns become traceable.
    const BOT_DURATION_MS = 15_000;
    if (
      !isExisting &&
      typeof durationMs === "number" &&
      durationMs > 0 &&
      durationMs < BOT_DURATION_MS
    ) {
      const ip = getClientIp(request);
      scheduleAfterResponse("survey-fast-completion-slack", () =>
        notifySlack({
          channel: "ops",
          // eslint-disable-next-line no-secrets/no-secrets -- alert kind label, not a secret
          kind: "survey_fast_completion",
          text: `:turtle: Survey completed in ${Math.round(durationMs / 1000)}s (likely bot) — submission #${submissionId} — IP ${escapeSlack(ip)} — ${escapeSlack(maskEmail(normalizedEmail))}`,
          username: "ops_alerts",
        })
      );
    }

    // Two independent post-submit writes run concurrently. Each only needs
    // submissionId (already in scope), writes a different table/column, and
    // has no data-flow dependency on the other. Failure semantics are
    // preserved per branch via try/catch or `.catch()`:
    //   - scoring: returns the summary or null on internal error (existing)
    //   - report-token POST: failure clears reportToken so the response omits it
    let reportToken: string | undefined;
    const reportTokenPromise: Promise<void> = createReportToken(submissionId).then((token) => {
      reportToken = token ?? undefined;
    });

    // Pre-unlock: a survey submitted while the EUR 1.99 gate is on joins its cohort, before
    // the reply (initialGateState.ts says why). A replay was stamped, or not, the first time.
    // A reader who came with a pay-to-start token joins only after their claim, below.
    const [, , joinedGate] = await Promise.all([
      ensureSubmissionScored(submissionId, answers as SurveyAnswers, scoringResult),
      reportTokenPromise,
      isExisting || prepaidToken ? Promise.resolve(false) : joinInitialGateCohort(submissionId),
    ]);
    // Whether the gate will stop this reader: the reply tells the pre-report map, which then
    // names the price (Eman, 27.10). A replay reads what its first submit did, below.
    let gated = joinedGate;

    // Pay to start: claim what this browser paid for, before the reply, so the report
    // opens unlocked. After scoring, which the full-report tier needs (the primary
    // archetype). Never throws; a problem is reported after the reply.
    const claim: ClaimOutcome | null = prepaidToken
      ? await claimPayToStartForSubmission({
          reportToken: reportToken ?? null,
          submissionId,
          token: prepaidToken,
        })
      : null;
    if (claim) {
      scheduleAfterResponse("pts-claim-report", () => reportClaimProblem(claim, submissionId));
    }
    // A token that bought nothing for this survey joins the cohort like anyone: unknown,
    // used, refunded, expired, or a checkout left open (Stripe expires it in a day, and the
    // gate then applies). Out: a paid claim; a failed one, whose reader may have paid
    // without the entitlement being bound yet (the free report until the sweep binds it,
    // claim.ts); and money still settling. The gate stands aside for a pending entitlement,
    // and pay to start never moves a delayed payment that fails off pending, so in the
    // cohort that reader would meet no gate and lose the emails that skip it.
    if (
      !isExisting &&
      claim &&
      claim.outcome !== "unlocked" &&
      claim.outcome !== "error" &&
      claim.outcome !== "pending"
    ) {
      gated = await joinInitialGateCohort(submissionId);
    }
    if (isExisting) gated = await isInInitialGateCohort(submissionId);

    // End of user-blocking work. Everything below is fire-and-forget via
    // scheduleAfterResponse and does not affect response latency.
    const tPost = performance.now();

    scheduleAfterResponse("survey-slack-notification", async () => {
      if (isExisting) {
        logger.info(
          { submissionId, sessionId: sessionId ?? null, isExisting },
          "Skipping survey Slack notification for existing submission"
        );
        return;
      }

      await notifySlackSurvey({
        submissionId,
        sessionId: sessionId ?? null,
        email: normalizedEmail,
        firstName: normalizedFirstName,
        questionCount,
        survey2,
        details: detailsArm,
        durationMs,
        stateOfDesireTicked: stateOfDesireTicked === true,
      });
    });

    // Survey 2.0's free expert talk (LoveIQ Sync, 26 Nov 2026): a Yes with a number goes to
    // #expert-talks for Mark and Marcus, once. A job of its own, so the journey post's reads
    // never hold it up and its failure never takes the request with it.
    const expertTalk = isExisting
      ? null
      : expertTalkRequestOf({
          submissionId,
          firstName: normalizedFirstName,
          email: normalizedEmail,
          answers,
        });
    if (expertTalk) {
      scheduleAfterResponse("survey-expert-talk-slack", async () => {
        await postExpertTalkRequest(expertTalk);
      });
    }

    scheduleAfterResponse("personal-report-bootstrap", async () => {
      await ensurePersonalReportForSubmission({
        reportToken: reportToken ?? null,
        submissionId,
      });
    });

    if (sessionId) scheduleDraftCleanup(sessionId, submissionId);

    scheduleAfterResponse("survey-complete-email", async () => {
      if (isExisting) return;

      if (!sesKeysSet()) {
        logger.warn({ submissionId }, "SES keys missing — skipping survey completion email");
        return;
      }

      // A buyer's report email confirms a purchase: like a report purchase's email
      // (sendPurchaseEmail), it goes whatever the suppression list says.
      if (claim?.outcome !== "unlocked" && (await isEmailSuppressed(normalizedEmail))) {
        logger.info({ submissionId }, "survey-complete: skip suppressed recipient");
        return;
      }

      const siteUrl = getEmailSiteUrl();
      // Arriving at the report from an email is always the soft freemium
      // experience, never the forced paywall — including this first report-ready
      // email. resolveReportPaywallCohort() softens on `from=email`; the nurture
      // + chapter-nudge links already carry it. `from=email` is the paywall-only
      // signal (no utm_source), so first-view channel attribution is unchanged.
      const reportUrl = tagEmailLink(
        reportToken
          ? `${siteUrl}/report/${encodeURIComponent(reportToken)}?from=email`
          : `${siteUrl}/report?from=email`,
        EMAIL_LINKS.reportReady
      );

      // An unlocked pay-to-start report's email is a purchase email: its unsubscribes are
      // counted with the purchase emails', as fulfillment's are.
      const unsubSecret = process.env.UNSUBSCRIBE_SECRET;
      const unsubscribeUrl = unsubSecret
        ? buildUnsubscribeUrl(
            normalizedEmail,
            siteUrl,
            unsubSecret,
            claim?.outcome === "unlocked"
              ? UNSUBSCRIBE_CAMPAIGNS.reportUnlocked
              : UNSUBSCRIBE_CAMPAIGNS.surveyComplete
          )
        : undefined;

      /**
       * Pay to start: a reader whose report is unlocked gets the email for what opened, the
       * full-report email (its A copy, as a purchase does) or, for the EUR 1.99 initial
       * report, E06 "You've unlocked your Core Archetype" (Figma 1669:2703); any other reader
       * who came that way the survey email's A copy. None carries the A/B tags: these readers
       * are in neither test.
       */
      const unlockedInitial = claim?.outcome === "unlocked" && claim.offer === "pre";
      const unlockedFull = claim?.outcome === "unlocked" && !unlockedInitial;
      /**
       * The reworked emails (features/email-journeys), each behind its switch: I1 for a reader
       * the EUR 1.99 gate will stop (it names the price, or none while Choose your price is on, by
       * the switch the gate reads), U1 and C1 for a pay-to-start buyer
       * whose report opened. With the switch on there is one email, not the A/B pair, and it
       * carries the `stage` and `sub` tags, so its delivery, opens and clicks are kept per reader.
       */
      const redesign = unlockedInitial
        ? (await isEmailSwitchOn("u1"))
          ? EMAIL_STAGES.u1
          : null
        : unlockedFull
          ? (await isEmailSwitchOn("c1"))
            ? EMAIL_STAGES.c1
            : null
          : !claim && gated && (await isEmailSwitchOn("i1"))
            ? EMAIL_STAGES.i1
            : null;
      const experiment = claim || redesign ? null : "survey-complete";
      const variant = experiment ? pickEmailVariant(normalizedEmail, experiment) : "a";
      // A pay-to-start reader's email, by what opened: its `email` tag and its `stage`.
      const ptsEmail = unlockedInitial
        ? "pts_initial_unlocked"
        : claim?.outcome === "unlocked"
          ? "pts_report_unlocked"
          : "pts_report_ready";
      const redesignParams = {
        firstName: normalizedFirstName,
        reportUrl,
        siteUrl,
        unsubscribeUrl,
      };
      const tpl =
        redesign === EMAIL_STAGES.u1
          ? coreUnlockedEmail(redesignParams)
          : redesign === EMAIL_STAGES.c1
            ? fullUnlockedEmail({ ...redesignParams, shareUrl: withShareOpen(reportUrl) })
            : redesign === EMAIL_STAGES.i1
              ? reportReadyEmail({ ...redesignParams, choosePrice: await isGatePriceEnabled() })
              : claim?.outcome === "unlocked"
                ? unlockedInitial
                  ? initialUnlockEmail({
                      firstName: normalizedFirstName,
                      reportUrl,
                      siteUrl,
                      unsubscribeUrl,
                    })
                  : reportFullEmail({
                      firstName: normalizedFirstName,
                      reportUrl,
                      siteUrl,
                      unsubscribeUrl,
                    })
                : variant === "b"
                  ? surveyCompleteBEmail({
                      firstName: normalizedFirstName,
                      reportUrl,
                      siteUrl,
                      unsubscribeUrl,
                    })
                  : surveyCompleteEmail({
                      firstName: normalizedFirstName,
                      reportUrl,
                      siteUrl,
                      unsubscribeUrl,
                    });

      try {
        const { error } = await Promise.race([
          getMailer().emails.send({
            from: fromAddress(),
            to: normalizedEmail,
            replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
            subject: tpl.subject,
            html: tpl.html,
            text: tpl.text,
            // Echoed back on every Resend webhook: `exp` and `arm` count the A/B test per day,
            // `stage` and `sub` keep this email's own events per reader (email_message_event).
            tags: redesign
              ? [
                  { name: "template", value: redesign },
                  { name: "stage", value: redesign },
                  { name: "sub", value: String(submissionId) },
                  ...(claim ? [{ name: "journey", value: PAY_TO_START_JOURNEY }] : []),
                ]
              : experiment
                ? [
                    { name: "template", value: EMAIL_STAGES.i1 },
                    ...emailExperimentTags(experiment, variant),
                    // The same stage as the redesign (I1), so it stays one email across the switch.
                    { name: "stage", value: EMAIL_STAGES.i1 },
                    { name: "sub", value: String(submissionId) },
                  ]
                : [
                    { name: "template", value: ptsEmail },
                    { name: "journey", value: PAY_TO_START_JOURNEY },
                    { name: "email", value: ptsEmail },
                    { name: "stage", value: ptsEmail },
                    { name: "sub", value: String(submissionId) },
                  ],
            headers: {
              "X-LoveIQ-Variant": variant,
              ...(unsubscribeUrl && {
                "List-Unsubscribe": `<${unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              }),
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Email send timeout")), 8_000)
          ),
        ]);
        if (error) {
          // warn-not-error: best-effort post-response email. Submission is
          // already persisted; nurture-sequence cron picks up unviewed
          // reports anyway. Resend-side outages are caught by their own
          // alerting; per-recipient failures here don't warrant a page.
          logger.warn({ error, submissionId, variant }, "Survey complete email send failed");
        } else {
          logger.info({ submissionId, variant }, "Survey complete email sent");
        }
      } catch (err) {
        logger.warn({ err, submissionId, variant }, "Survey complete email error");
      }
    });

    // Per-stage timing in Server-Timing format. Header name is X-Server-Timing
    // rather than Server-Timing because Vercel's edge strips Server-Timing
    // from Function responses (see vercel/next.js#12382, discussion #62353).
    // Visible in DevTools Network → Headers → Response Headers.
    const serverTiming = [
      `gate;dur=${(tGate - tStart).toFixed(1)}`,
      `submit;dur=${(tSubmit - tGate).toFixed(1)}`,
      `post-submit;dur=${(tPost - tSubmit).toFixed(1)}`,
    ].join(", ");

    const response = NextResponse.json(
      {
        success: true,
        // submissionId lets the client pre-set the analytics_event submission
        // context (window.__loveiqReportSubmissionId) BEFORE PreReportWizard
        // mounts. Without it, wizard_slide_advanced events skip durable
        // persistence (silent — see persistAnalyticsEvent in features/analytics/client.ts).
        // The id is an internal auto-increment int; access to /report/* is still
        // gated by report_token, so exposing this int is not a security risk.
        submissionId,
        ...(reportToken ? { reportToken } : {}),
        // No archetype: nothing reads it here, and the EUR 1.99 gate sells it. The report
        // route tells it, to a reader allowed to see it.
        // Pay to start: whether the report is unlocked, and the wizard its offer shows.
        ...(claim ? claimResponseFields(claim) : {}),
        // The EUR 1.99 gate will stop this reader: the pre-report map names its price. Not while
        // Choose your price runs: every reader chooses their own.
        ...(gated && !gatePickerArm ? { initialGatePriceCents: INITIAL_UNLOCK_PRICE_CENTS } : {}),
        // Which half of Mark's 50/50 that gate is: his new page, or today's. The wizard's map
        // names that page's offer, as the survey's sheets did (Mark, 13 and 16 Nov); with a
        // picker, no price at all (wizardGateArm).
        ...(gated && wizardGateArm(gateRevealArm, gatePickerArm)
          ? { initialGateArm: wizardGateArm(gateRevealArm, gatePickerArm) }
          : {}),
      },
      {
        // The response carries a fresh report access token — never let
        // intermediaries cache it.
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Server-Timing": serverTiming,
        },
      }
    );
    // Holding the cookie means holding an unused entitlement: once it is claimed (or can
    // never be), it goes. Kept after an error, so a retry can still claim it.
    if (claim && claimSettlesCookie(claim)) {
      response.cookies.set(PREPAID_COOKIE, "", clearedPrepaidCookieOptions());
    }
    return response;
  } catch (err) {
    // An attempt that failed gives the cooldown back, so Retry works at once. One whose
    // outcome is unknown keeps it: the insert may still land, and an immediate Retry
    // would find no submission and make a second. Retry then reads "Almost There" (429)
    // until the window passes, and the replay above returns the submission once it exists.
    const outcomeUnknown = (err as Error).message === SUBMIT_OUTCOME_UNKNOWN;
    if (!outcomeUnknown) await releaseCooldown(normalizedEmail, "survey-email");
    if ((err as Error).message === "supabase_not_configured") {
      return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
    }

    if (
      (err as Error).message === "submit_survey_rpc_failed" ||
      (err as Error).message === "submit_survey_rpc_rejected" ||
      (err as Error).message === "submit_survey_rpc_missing_submission_id"
    ) {
      return NextResponse.json({ error: "Unable to process request." }, { status: 500 });
    }

    logger.error({ err }, "Supabase error on survey submission");
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }
}
