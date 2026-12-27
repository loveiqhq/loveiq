import { getBreaker } from "@shared/http/circuit-breaker";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import {
  getScoringConfig,
  getScoringConfigSha,
  scoreArchetypes,
  type ScoringResult,
} from "@features/scoring/logic";
import type { SurveyAnswers } from "./types";
import { supabaseRestUrl } from "@shared/env/supabase-urls";
import { OPT_IN_SHEET_COPY_VERSION, type MarketingOptInVia } from "@features/survey/optInSheet";
import { DESIRE_SHEET_COPY_VERSION } from "@features/survey/surveySheetsCopy";
import type { DetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";

const SUPABASE_TIMEOUT_MS = 8000;
/** The submit writes every answer, so it gets longer than a lookup; the browser waits 30 s. */
const SUBMIT_RPC_TIMEOUT_MS = 15_000;
/** How long, after a submit we stopped waiting for, to look for it landing anyway. */
const SUBMIT_LAND_CHECKS = 3;
const SUBMIT_LAND_POLL_MS = 2_000;
let submitLandPollMs = SUBMIT_LAND_POLL_MS;
/** The longest the submit itself can hold the request. The browser must outwait it. */
export const SUBMIT_WORST_CASE_MS =
  SUBMIT_RPC_TIMEOUT_MS + SUBMIT_LAND_CHECKS * SUBMIT_LAND_POLL_MS;

/** Test hook: the landing checks run without real waits. */
export function __setSubmitLandPollMsForTests(ms: number) {
  submitLandPollMs = ms;
}

/**
 * The submit timed out or its connection dropped, so whether the insert committed is
 * unknown: the database carries on after we stop waiting. The route keeps the email
 * cooldown for it (see app/api/survey/route.ts).
 */
export const SUBMIT_OUTCOME_UNKNOWN = "submit_survey_outcome_unknown";

/**
 * T-11: GDPR Art. 7(1) consent versioning. Bumped whenever the Q16015
 * marketing-opt-in copy changes (in `data/survey-source.csv`). Stored on
 * `survey_submission.marketing_opt_in_terms_version` so a regulator inquiry
 * can map a user's "yes" back to the exact text they consented to.
 *
 * Format: ISO date of the copy change. To bump, change the constant AND
 * update `data/survey-source.csv` in the same commit.
 *
 * 2026-10-14: the guide line adds that we see whether our emails are opened
 * and which links are clicked.
 */
export const MARKETING_OPT_IN_TERMS_VERSION = "2026-10-14";

/**
 * T-11 again, for a Yes given once the opt-in's "Sure you want to miss out?" sheet (Mark,
 * 10 Nov 2026) has been shown, which happens only after a No: in the sheet, or on the
 * question after closing it. That reader saw Q16015's words AND the sheet's
 * (features/survey/optInSheet.ts), so the version names both: the question's version,
 * then "+sheet-", then the sheet copy's date (2026-10-14+sheet-2026-11-10). It follows
 * either bump by itself. A Yes from a reader who never saw the sheet keeps
 * MARKETING_OPT_IN_TERMS_VERSION.
 */
export const MARKETING_OPT_IN_SHEET_TERMS_VERSION = `${MARKETING_OPT_IN_TERMS_VERSION}+sheet-${OPT_IN_SHEET_COPY_VERSION}`;

/**
 * T-11 for Survey 2.0, which asks for the newsletter on its details screen in its own words: a
 * switch under the email, off until the reader turns it on (DETAILS_COPY in
 * features/survey/survey2/details.ts: "Keep learning after your report" · New research on desire
 * and intimacy · Small practices to try the same day · First access to new tests · "Free emails.
 * We track opens and clicks to improve them. Unsubscribe any time."). Dated when those words were
 * written (Mark's board 2b, 24 Nov 2026; the Yes/No question before it was 2026-11-23); bump it
 * with them. A Yes once the miss-out sheet has been shown names both texts, as
 * MARKETING_OPT_IN_SHEET_TERMS_VERSION does.
 */
export const MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2 = "2026-11-24";
export const MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2 = `${MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2}+sheet-${OPT_IN_SHEET_COPY_VERSION}`;

/**
 * T-11 for the newsletter question of the test of Survey 2.0's last questions (versions A and B,
 * shared/experiments/detailsQuestionsArm.ts), asked on a screen of its own in Mark's words of 17
 * Dec 2026 (SURVEY_2_COPY["16015"] in features/survey/survey2/copy.ts): "Would you like to receive
 * free LoveIQ hints and insights?" · "This includes insights on sexuality, intimacy, research
 * papers, news and future advanced tests." Today's line on opens and clicks is not among them.
 * Bump it with them. A Yes once the miss-out sheet has been shown names both texts, as
 * MARKETING_OPT_IN_SHEET_TERMS_VERSION does.
 */
export const MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS = "2026-12-17";
export const MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2_DETAILS = `${MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS}+sheet-${OPT_IN_SHEET_COPY_VERSION}`;

/**
 * Audit M2: GDPR Art. 5(2)/9(2)(a) accountability. Version of the consent terms
 * shown on the survey ConsentScreen (age confirmation + terms acceptance).
 * Stored on `survey_submission.terms_version` alongside `consent_at` so a
 * regulator inquiry can map a submission back to the exact consent text the data
 * subject agreed to. Bump (ISO date) whenever the ConsentScreen copy / linked
 * terms change.
 */
export const CONSENT_TERMS_VERSION = "2026-06-04";

/**
 * The same record for Survey 2.0's consent (features/survey/ui/SurveyPage.tsx, ConsentScreen with
 * `survey2`): "I'm 18 years of age or older." and "I agree that LoveIQ uses my answers, including
 * about my sex life, to create my report. I can withdraw anytime." as two ticks, and the terms in
 * the line under its buttons ("By continuing, you accept our Terms & Conditions, Terms of Use,
 * Digital Content & Subscription Terms and Medical & Psychological Disclaimer."). Mark's Pre
 * Survey Wizard, built 23 Nov 2026. A 2.0 run (isSurvey2Run) is filed under it.
 */
export const CONSENT_TERMS_VERSION_SURVEY_2 = "2026-11-23";

export interface SurveySubmissionPayload {
  email: string;
  firstName: string;
  answers: SurveyAnswers;
  startedAt: string;
  durationMs: number;
  utmTracker?: string | null;
  sessionId?: string | null;
  /**
   * PostHog `$session_id` for the session that submitted, so a reader can open the
   * session replay. Stored on `survey_submission.posthog_session_id`. Absent
   * whenever replay did not run (no project token, ad blocker, sampled out).
   */
  posthogSessionId?: string | null;
  /**
   * Order the answer options were shown in, per question — `{ "<qId>": ["<label>", …] }`.
   * Stored on `survey_submission.option_order`. Absent for questions that do not
   * randomise, and for any respondent whose browser blocks storage (no session id, so no
   * stable shuffle). Analysis-only: nothing reads it to resolve an answer.
   */
  optionOrder?: Record<string, string[]> | null;
  /**
   * The browser's time zone (Intl), validated by the route. Stored on
   * `survey_submission.time_zone`: the newsletter's send hour since the postal code went.
   */
  timeZone?: string | null;
  /**
   * Marketing-opt-in answer (Q16015). `true` = user picked "Yes", `false` =
   * "No", `null` (or absent) = unknown / question not answered. Stored on
   * `survey_submission.marketing_opt_in`; when true, the row also gets a
   * `marketing_opt_in_at = now()` timestamp set inside the RPC.
   */
  marketingOptIn?: boolean | null;
  /**
   * "sheet" when that Yes came once the "Sure you want to miss out?" sheet had been shown:
   * the row is then stamped with MARKETING_OPT_IN_SHEET_TERMS_VERSION. Ignored unless the
   * answer is Yes.
   */
  marketingOptInVia?: MarketingOptInVia | null;
  /**
   * A Survey 2.0 run (its closing questions answered, isSurvey2Run): its consent texts are 2.0's,
   * so its versions are too.
   */
  survey2?: boolean | null;
  /**
   * The run's version of the test of Survey 2.0's last questions (detailsQuestionsArmOfSubmission):
   * its newsletter question is in the words of 17 Dec 2026, so a Yes is filed under their version.
   * Kept on `survey_submission.details_arm`, the run's only record of it: its answers can't show it.
   */
  detailsArm?: DetailsQuestionsArm | null;
  /**
   * The State of Desire sheet's box was ticked ("Email me a 5€ off code"). Stamps
   * `state_of_desire_opt_in_at` and `state_of_desire_opt_in_version` (the box's words,
   * DESIRE_SHEET_COPY_VERSION). Anything but `true` stamps nothing.
   */
  stateOfDesireTicked?: boolean | null;
}

export interface SurveyScoringSummary {
  primaryArchetype: string;
  v5PrimaryArchetype: string | null;
}

export interface SubmitSurveyOnceResult {
  submissionId: number;
  isExisting: boolean;
}

function getSupabaseConfig() {
  const url = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("supabase_not_configured");
  }

  return { url, serviceRoleKey };
}

async function supabaseServiceFetch(
  path: string,
  options: {
    method?: string;
    body?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {}
) {
  const { url, serviceRoleKey } = getSupabaseConfig();
  const { method = "GET", body, headers = {}, timeoutMs = SUPABASE_TIMEOUT_MS } = options;

  return getBreaker("supabase").fire(() =>
    fetchWithTimeout(`${url}${path}`, {
      method,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body,
      timeoutMs,
    })
  );
}

function buildScoringSummary(scoringResult: ScoringResult | null): SurveyScoringSummary | null {
  if (!scoringResult) return null;

  return {
    primaryArchetype: scoringResult.primaryArchetype,
    v5PrimaryArchetype: scoringResult.v5?.primaryArchetype ?? null,
  };
}

export function computeSurveyScoring(answers: SurveyAnswers): ScoringResult | null {
  try {
    const config = getScoringConfig();
    return scoreArchetypes(config, answers);
  } catch (err) {
    logger.error({ err }, "Scoring error - submission saved without score");
    return null;
  }
}

export async function fetchSubmissionBySessionId(sessionId: string | null | undefined) {
  if (!sessionId) return null;

  const response = await supabaseServiceFetch(
    `/rest/v1/survey_submission?session_id=eq.${encodeURIComponent(sessionId)}&select=id,status&limit=1`
  );

  if (!response.ok) {
    throw new Error("survey_submission_lookup_failed");
  }

  const rows = (await response.json()) as Array<{ id: number; status: string }>;
  return rows[0] ?? null;
}

async function runSubmitSurveyRpc(payload: SurveySubmissionPayload) {
  let response: Response;
  try {
    response = await supabaseServiceFetch("/rest/v1/rpc/submit_survey", {
      method: "POST",
      timeoutMs: SUBMIT_RPC_TIMEOUT_MS,
      body: JSON.stringify({
        p_email: payload.email,
        p_first_name: payload.firstName,
        p_answers: payload.answers,
        p_started_at: payload.startedAt,
        p_duration_ms: payload.durationMs,
        p_utm_tracker: payload.utmTracker || null,
        p_session_id: payload.sessionId || null,
        p_marketing_opt_in: payload.marketingOptIn ?? null,
      }),
    });
  } catch (err) {
    // A timeout, or a connection that failed with the request out, says nothing about
    // the insert. Anything else (not configured, the circuit open) never sent it.
    const maybeSent =
      err instanceof TypeError ||
      (err instanceof Error && err.message.startsWith("Request timeout after"));
    throw maybeSent ? new Error(SUBMIT_OUTCOME_UNKNOWN, { cause: err }) : err;
  }

  if (!response.ok) {
    logger.error({ status: response.status }, "Supabase survey RPC failed");
    throw new Error("submit_survey_rpc_failed");
  }

  const rpcResult = await response.json();
  if (rpcResult?.success === false) {
    logger.error({ error: rpcResult.error }, "Survey RPC returned failure");
    throw new Error("submit_survey_rpc_rejected");
  }

  if (typeof rpcResult === "number") return rpcResult;
  if (typeof rpcResult?.submission_id === "number") return rpcResult.submission_id;

  throw new Error("submit_survey_rpc_missing_submission_id");
}

async function waitForSubmission(sessionId: string | null | undefined) {
  if (!sessionId) return null;
  for (let check = 0; check < SUBMIT_LAND_CHECKS; check++) {
    await new Promise((resolve) => setTimeout(resolve, submitLandPollMs));
    const landed = await fetchSubmissionBySessionId(sessionId).catch(() => null);
    if (landed) return landed;
  }
  return null;
}

export async function submitSurveyOnce(
  payload: SurveySubmissionPayload
): Promise<SubmitSurveyOnceResult> {
  const existing = await fetchSubmissionBySessionId(payload.sessionId);
  if (existing) {
    return { submissionId: existing.id, isExisting: true };
  }

  let submissionId: number;
  try {
    submissionId = await runSubmitSurveyRpc(payload);
  } catch (err) {
    if ((err as Error).message !== SUBMIT_OUTCOME_UNKNOWN) throw err;
    // Answering "failed" for an insert about to land sends the reader to Retry, which
    // finds no submission yet and makes a second one. Wait a little for it instead; if
    // it lands, this request finishes it (scoring, link, email) as if it had answered.
    const landed = await waitForSubmission(payload.sessionId);
    if (!landed) throw err;
    submissionId = landed.id;
  }

  // Audit M2 + T-11: stamp consent-accountability fields as a follow-up PATCH
  // (keeps the submit_survey RPC body — with answer_options / answer_history
  // fan-out — untouched). consent_at + terms_version are recorded on EVERY
  // submission: the survey UI hard-gates submission behind the age + terms
  // checkboxes, so a stored submission implies consent, and persisting an
  // explicit timestamp + terms version closes the GDPR Art. 5(2) accountability
  // gap (proving WHICH terms were agreed to, and when). The marketing-opt-in
  // terms version is added only when the user opted in. Best-effort: a failure
  // is logged and swallowed — the submission itself already succeeded and the
  // audit-trail gap can be backfilled if needed.
  const termsVersion = payload.survey2 ? CONSENT_TERMS_VERSION_SURVEY_2 : CONSENT_TERMS_VERSION;
  try {
    const consentPatch: Record<string, string | Record<string, string[]>> = {
      consent_at: new Date().toISOString(),
      terms_version: termsVersion,
    };
    if (payload.marketingOptIn === true) {
      // The words the Yes was given to: the A/B test's own question, Survey 2.0's details page,
      // or the classic question. Each with its sheet form for a Yes given after the sheet.
      const [own, sheet] = payload.detailsArm
        ? [
            MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS,
            MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2_DETAILS,
          ]
        : payload.survey2
          ? [MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2, MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2]
          : [MARKETING_OPT_IN_TERMS_VERSION, MARKETING_OPT_IN_SHEET_TERMS_VERSION];
      consentPatch.marketing_opt_in_terms_version =
        payload.marketingOptInVia === "sheet" ? sheet : own;
    }
    // Session-replay id rides along on the PATCH that already exists rather than in
    // the submit_survey RPC: the RPC's signature would have to change (and with it
    // every caller and the migration that defines it) to carry one nullable string
    // that nothing else in the fan-out needs. Same best-effort contract as the
    // consent fields — if this PATCH fails the submission still stands, and the
    // only loss is a link in a Slack message.
    if (payload.posthogSessionId) {
      consentPatch.posthog_session_id = payload.posthogSessionId;
    }
    // Shown option order rides along for the same reason as the replay id above: it is
    // one nullable value the answer fan-out has no use for, so it is not worth changing
    // the submit_survey signature (and its migration, and every caller) to carry it.
    // Best-effort to match — a lost order costs one submission's worth of primacy
    // correction, never the submission itself.
    if (payload.optionOrder && Object.keys(payload.optionOrder).length > 0) {
      consentPatch.option_order = payload.optionOrder;
    }
    // The time zone rides along for the same reason: one nullable value only the newsletter reads.
    if (payload.timeZone) {
      consentPatch.time_zone = payload.timeZone;
    }
    // And the run's version of the last questions, which Slack's journey posts count by.
    if (payload.detailsArm) {
      consentPatch.details_arm = payload.detailsArm;
    }
    const patch = (body: object) =>
      supabaseServiceFetch(`/rest/v1/survey_submission?id=eq.${submissionId}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(body),
        timeoutMs: 3000,
      });

    let response = await patch(consentPatch);

    /**
     * `fetch` only rejects on a network error, so an HTTP 4xx/5xx lands here as a normal
     * response and the catch below never runs — the "logged and swallowed" contract above
     * was only ever true for timeouts and breaker trips. An HTTP failure was silent.
     *
     * That matters most for one specific failure. `option_order` is the newest field on
     * this patch, and PostgREST rejects the WHOLE body when a column is missing from its
     * schema cache — verified: `{"code":"PGRST204","message":"Could not find the
     * 'option_order' column"}`, HTTP 400, while the same patch without that key returns
     * 204. Migrations are applied by hand, not by CI or the build, so a deploy that lands
     * before the migration that adds the `option_order` column would take `consent_at`
     * and `terms_version` down with it on EVERY submission, with nothing logged.
     *
     * Those two fields are the GDPR Art. 5(2) accountability record. Losing an option
     * order costs one submission's worth of primacy correction; losing the consent stamp
     * costs the proof of which terms were agreed to and when. So the order gets dropped
     * and the consent record is retried on its own.
     */
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      // The same holds for time_zone (19 Dec 2026) and details_arm, the newest fields: each is
      // rejected by name.
      const blamed = (["option_order", "time_zone", "details_arm"] as const).filter(
        (key) => key in consentPatch && detail.includes(key)
      );

      if (blamed.length > 0) {
        const consentOnly = Object.fromEntries(
          Object.entries(consentPatch).filter(
            ([key]) => !(blamed as readonly string[]).includes(key)
          )
        );
        response = await patch(consentOnly);
        logger.warn(
          { submissionId, status: response.status, dropped: blamed },
          response.ok
            ? `${blamed.join(" and ")} rejected by PostgREST (migration not applied?) — consent stamped without it`
            : `consent patch failed even without ${blamed.join(" and ")}`
        );
      }

      if (!response.ok) {
        logger.warn(
          { submissionId, status: response.status, detail: detail.slice(0, 200) },
          "Audit M2 / T-11: consent patch rejected"
        );
      }
    }
  } catch (err) {
    logger.warn(
      { err, submissionId, termsVersion },
      "Audit M2 / T-11: failed to stamp consent fields"
    );
  }

  /**
   * The State of Desire tick's own consent record (Eman's switch note: "the tick is kept with
   * its own consent"): when the box was ticked and under which words. Mark sends the EUR 5 code
   * by hand from #incoming-surveys, whose message reads the tick off this row.
   *
   * ITS OWN PATCH, never a key on the consent PATCH above: PostgREST refuses a whole body that
   * names a missing column (see the option_order note), so a deploy that beats its migration
   * would take consent_at and terms_version down with it. Here it costs only this stamp, logged.
   * Best-effort like the rest: the submission already stands.
   */
  if (payload.stateOfDesireTicked === true) {
    try {
      const response = await supabaseServiceFetch(
        `/rest/v1/survey_submission?id=eq.${submissionId}`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            state_of_desire_opt_in_at: new Date().toISOString(),
            state_of_desire_opt_in_version: DESIRE_SHEET_COPY_VERSION,
          }),
          timeoutMs: 3000,
        }
      );
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        logger.warn(
          { submissionId, status: response.status, detail: detail.slice(0, 200) },
          "State of Desire tick: consent stamp rejected (migration not applied?)"
        );
      }
    } catch (err) {
      logger.warn({ err, submissionId }, "State of Desire tick: failed to stamp its consent");
    }
  }

  return { submissionId, isExisting: false };
}

export async function fetchScoringSummary(
  submissionId: number
): Promise<SurveyScoringSummary | null> {
  const response = await supabaseServiceFetch(
    `/rest/v1/scoring_result?survey_submission_id=eq.${submissionId}&select=primary_archetype,v5_primary_archetype&limit=1`
  );

  if (!response.ok) {
    throw new Error("scoring_result_lookup_failed");
  }

  const rows = (await response.json()) as Array<{
    primary_archetype: string;
    v5_primary_archetype: string | null;
  }>;

  if (rows.length === 0) return null;

  // rows.length > 0 checked above.
  return {
    primaryArchetype: rows[0]!.primary_archetype,
    v5PrimaryArchetype: rows[0]!.v5_primary_archetype ?? null,
  };
}

async function storeScoringResult(submissionId: number, scoringResult: ScoringResult) {
  const response = await supabaseServiceFetch(
    "/rest/v1/scoring_result?on_conflict=survey_submission_id",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        survey_submission_id: submissionId,
        engine_version: scoringResult.v5 ? "v4+v5" : "v4",
        config_sha: getScoringConfigSha(),
        primary_archetype: scoringResult.primaryArchetype,
        percentages: scoringResult.percent,
        raw_scores: scoringResult.rawScore,
        diagnostics: scoringResult.diagnostics,
        v5_primary_archetype: scoringResult.v5?.primaryArchetype ?? null,
        v5_percentages: scoringResult.v5?.finalPct ?? null,
        v5_raw_scores: scoringResult.v5?.rawTotal ?? null,
        v5_diagnostics: scoringResult.v5
          ? {
              rawPct: scoringResult.v5.rawPct,
              ranking: scoringResult.v5.ranking,
              anchors: scoringResult.v5.diagnostics.anchors,
              gaps: scoringResult.v5.diagnostics.gaps,
              payloadFingerprint: scoringResult.v5.diagnostics.payloadFingerprint,
            }
          : null,
      }),
      timeoutMs: 5000,
    }
  );

  if (!response.ok) {
    logger.error({ status: response.status }, "Failed to store scoring result");
    throw new Error("store_scoring_result_failed");
  }
}

export async function ensureSubmissionScored(
  submissionId: number,
  answers: SurveyAnswers,
  precomputedScoring?: ScoringResult | null
): Promise<SurveyScoringSummary | null> {
  try {
    const existingSummary = await fetchScoringSummary(submissionId);
    if (existingSummary) return existingSummary;
  } catch (err) {
    logger.error({ err, submissionId }, "Unable to look up existing scoring result");
  }

  const scoringResult = precomputedScoring ?? computeSurveyScoring(answers);
  const scoringSummary = buildScoringSummary(scoringResult);

  if (!scoringResult) {
    return null;
  }

  try {
    await storeScoringResult(submissionId, scoringResult);
  } catch (err) {
    logger.error({ err, submissionId }, "Error storing scoring result");
  }

  return scoringSummary;
}

// Survey-closed enforcement (F-04). Reads `survey.status` and caches the
// answer in-process for 30 s so concurrent submissions don't each hit
// Supabase. Fails OPEN: any Supabase error returns `false` (allow the
// submission) — never block users on infra trouble; the admin still has
// the toggle for next time.
const SURVEY_STATUS_CACHE_MS = 30_000;
// Shorter TTL applied when the Supabase fetch fails. Prevents a sustained
// outage from adding the per-request 2s timeout to every survey submission
// while still letting the gate recover within seconds once Supabase returns.
const SURVEY_STATUS_FAIL_OPEN_TTL_MS = 5_000;
let surveyStatusCache: { closed: boolean; expiresAt: number } | null = null;

// Test-only: clear the in-process cache between assertions. NOT for prod code.
// Pass a boolean to pre-populate the cache with a known value (avoids hitting
// the Supabase mock for tests that don't care about the gate). Pass nothing
// (or undefined) to fully invalidate so the next call refetches.
export function __resetSurveyStatusCacheForTests(closed?: boolean): void {
  if (closed === undefined) {
    surveyStatusCache = null;
    return;
  }
  surveyStatusCache = { closed, expiresAt: Date.now() + SURVEY_STATUS_CACHE_MS };
}

export async function isSurveyClosed(): Promise<boolean> {
  const now = Date.now();
  if (surveyStatusCache && surveyStatusCache.expiresAt > now) {
    return surveyStatusCache.closed;
  }

  try {
    const res = await supabaseServiceFetch("/rest/v1/survey?select=status&limit=1&order=id.asc", {
      timeoutMs: 2000,
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "Survey status check failed - failing open");
      surveyStatusCache = { closed: false, expiresAt: now + SURVEY_STATUS_FAIL_OPEN_TTL_MS };
      return false;
    }
    const rows = (await res.json()) as Array<{ status: string }>;
    const closed = rows.length > 0 && rows[0]!.status === "closed";
    surveyStatusCache = { closed, expiresAt: now + SURVEY_STATUS_CACHE_MS };
    return closed;
  } catch (err) {
    logger.warn({ err }, "Survey status check threw - failing open");
    surveyStatusCache = { closed: false, expiresAt: now + SURVEY_STATUS_FAIL_OPEN_TTL_MS };
    return false;
  }
}
