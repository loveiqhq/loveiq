"use client";

import { submittableAnswers, withPickedAreas } from "@features/survey/survey2/areas";
import { useState, useCallback } from "react";
import posthog from "posthog-js";
import { surveyQuestions } from "@/data/survey-data";
import { getCsrfToken } from "@shared/http/csrf-client";
import { getLandingPath } from "@shared/url/utm";
import type { PayToStartWizard } from "@features/pay-to-start/logic/journey";
import { isGateRevealArm, type GateRevealArm } from "@shared/experiments/gateRevealArm";
import type { SurveyAnswers } from "@features/survey/server/types";
import type { MarketingOptInVia } from "@features/survey/optInSheet";
import type { DetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";
import { getSurveyContactInfo } from "@features/survey/server/utils";
import type { AnswerValue } from "./useSurveyState";
import { isRandomised } from "@features/survey/questionFlags";
import { orderedOptions } from "../questionOrder";
import {
  getSessionId,
  rememberCompletedReport,
  rememberGatePrice,
  rememberGateArm,
  rememberPaidWizard,
  setReportSessionId,
} from "./surveySession";
import {
  clearPendingCompletion,
  clearPersistedSurveyState,
  loadPendingCompletion,
  savePendingCompletion,
  type PendingSurveyCompletion,
} from "./surveyStorage";
import { copySurveySessionToReportSession } from "./surveySession";

type SubmitStatus = "idle" | "submitting" | "success" | "error";

/**
 * Why the last submit failed, so the screen says what is true instead of "we lost
 * connection" for every refusal, and offers what can actually help.
 */
export type SubmitErrorKind = "connection" | "email" | "answers" | "busy" | "paused";

/**
 * A stalled request (a phone moving from Wi-Fi to mobile data) used to leave the
 * processing screen at 95% with no way on. Past this it is an error with Retry, and a
 * submit that did land meanwhile comes back on Retry as that same submission.
 */
export const SUBMIT_TIMEOUT_MS = 30_000;

async function errorKindOf(res: Response): Promise<SubmitErrorKind> {
  if (res.status === 429) return "busy";
  if (res.status === 409) return "paused";
  if (res.status === 400) {
    const body = (await res.json().catch(() => null)) as { field?: string } | null;
    return body?.field === "email" ? "email" : "answers";
  }
  return "connection";
}

/**
 * The order this respondent was shown the options in, for every randomised question
 * they answered — `{ "<qId>": ["<option text>", ...] }`.
 *
 * Recomputed here rather than reported up from the question components. `orderedOptions`
 * is deterministic given (question, sessionId) and the components derive their order the
 * same way, so recomputing yields exactly what was on screen without threading render
 * state through the engine. If the session id is unavailable (storage blocked — see
 * `getSessionId`) the components could not have shuffled either, so an empty map is the
 * honest answer rather than a fabricated order.
 */
function buildOptionOrder(
  answers: Record<string, AnswerValue>,
  sessionId: string | undefined
): Record<string, string[]> {
  const shown: Record<string, string[]> = {};
  if (!sessionId) return shown;

  for (const question of surveyQuestions) {
    if (!isRandomised(question.qId)) continue;
    if (answers[question.qId] === undefined) continue; // never shown, or skipped
    // Survey 2.0 shows 16016's topics only for the areas picked before it (survey2/areas.ts).
    const onScreen = withPickedAreas([question], answers)[0]!;
    shown[question.qId] = orderedOptions(onScreen, sessionId);
  }
  return shown;
}

/**
 * PostHog's `$session_id` for the session that just filled in the survey, so the
 * Slack notification can link straight to the replay of it.
 *
 * Read here rather than server-side because it exists only in the browser, and at
 * submit time rather than on mount because the session id can roll over (PostHog
 * starts a new session after 30 minutes idle) and the id that matters is the one
 * covering the moment they finished.
 *
 * Wrapped: `get_session_id()` throws if PostHog never initialised — which is the
 * normal case when the project token is unset, and also what an ad blocker leaves
 * behind. A missing recording link is a missing row in a Slack message, so it must
 * never be able to fail a submission.
 */
function posthogSessionId(): string | null {
  try {
    const id = posthog.get_session_id();
    return typeof id === "string" && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

/**
 * The browser's time zone ("Europe/Berlin"): the newsletter's send hour since the postal code
 * question went (19 Dec 2026). Null where Intl gives none; the server checks it again.
 */
function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * The API rejects `durationMs` outside [0, 86_400_000], and `startedAt` is restored from
 * the localStorage draft — so a respondent who came back to a survey they began more than
 * a day ago produced a value the schema refused, and their COMPLETED submission was lost
 * to a 400 with nothing recorded.
 *
 * Not hypothetical: 20 of 1,074 drafts in the last 120 days were still being saved more
 * than 24 hours after their start (the longest spanned 97 days), 7 of them past question
 * 40. And of 1,754 completed submissions, exactly ZERO have a duration over 24 hours —
 * the ceiling is visible in the data as an absence.
 *
 * Clamping rather than raising the cap: the bound is an anti-abuse limit worth keeping,
 * and nothing is lost by capping. `survey_submission.start_date_time` stores the real
 * start and `created_date_time` the real finish, so true elapsed time stays recoverable;
 * a 97-day "duration" was never usable as a completion-time measure anyway.
 *
 * The lower bound catches the other direction — a clock that moved backwards mid-survey
 * makes this negative, which `min(0)` refuses just as hard.
 */
const MAX_DURATION_MS = 86_400_000;

function clampDuration(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.min(Math.max(Math.round(ms), 0), MAX_DURATION_MS);
}

/**
 * How long after it was sent a pending submission still counts as in flight. The page can
 * load again while one is being sent, and that loses the reply, not the submission: the
 * server answers a repeat with the submission that landed (replyWithExistingSubmission in
 * app/api/survey/route.ts, "a reload mid-submit").
 */
const IN_FLIGHT_MS = 2 * 60_000;

/** A pending submission sent moments ago, so the page loaded again while it was in flight. */
export function sentMomentsAgo(
  pending: PendingSurveyCompletion | null,
  now: number = Date.now()
): boolean {
  const age = now - (pending ? Date.parse(pending.savedAt) : Number.NaN);
  return age >= 0 && age < IN_FLIGHT_MS;
}

export function useSubmitSurvey() {
  const [status, setStatus] = useState<SubmitStatus>("idle");
  const [errorKind, setErrorKind] = useState<SubmitErrorKind | null>(null);
  const [reportToken, setReportTokenState] = useState<string | null>(null);
  // Captured from the /api/survey response so SurveyEngine can pre-set the
  // analytics submission context (window.__loveiqReportSubmissionId) BEFORE
  // PreReportWizard mounts. Without this, wizard_slide_advanced events silently
  // skip durable persistence — see persistAnalyticsEvent in features/analytics/client.ts.
  const [submissionId, setSubmissionId] = useState<number | null>(null);
  /**
   * The survey was paid for before it was taken (pay to start) and the reply says the
   * report is unlocked, or will be when the payment settles: the wizard its offer shows.
   */
  const [paidWizard, setPaidWizard] = useState<PayToStartWizard | null>(null);
  /** The EUR 1.99 gate will stop this reader: its price, which the pre-report map names. */
  const [gatePriceCents, setGatePriceCents] = useState<number | null>(null);
  /** The gate will be Mark's new page (his 50/50): the pre-report map names its offer. */
  const [gateArm, setGateArm] = useState<GateRevealArm | null>(null);
  const [pendingCompletion, setPendingCompletion] = useState<PendingSurveyCompletion | null>(() =>
    loadPendingCompletion()
  );
  // Read once, as this page loads: whether what it found pending was still being sent.
  const [pendingSentMomentsAgo] = useState(() => sentMomentsAgo(pendingCompletion));

  const syncPendingCompletion = useCallback((payload: PendingSurveyCompletion | null) => {
    setPendingCompletion(payload);
    if (payload) {
      savePendingCompletion(payload);
    } else {
      clearPendingCompletion();
    }
  }, []);

  const saveCompletionSnapshot = useCallback((payload: PendingSurveyCompletion) => {
    void fetch("/api/survey-partial", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": getCsrfToken(),
      },
      keepalive: true,
      body: JSON.stringify({
        sessionId: payload.sessionId,
        answers: payload.answers,
        currentIndex: payload.currentIndex,
        startedAt: payload.startedAt,
        ...(payload.utmTracker ? { utmTracker: payload.utmTracker } : {}),
      }),
    }).catch(() => {
      // Best-effort recovery snapshot.
    });
  }, []);

  const submitPayload = useCallback(
    async (payload: PendingSurveyCompletion) => {
      if (status === "submitting") return;

      setStatus("submitting");
      setErrorKind(null);
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), SUBMIT_TIMEOUT_MS) : null;

      // Read once: two calls could straddle a PostHog session rollover.
      const replaySessionId = posthogSessionId();
      const optionOrder = buildOptionOrder(payload.answers, payload.sessionId);
      const landingPath = getLandingPath();
      const timeZone = browserTimeZone();

      try {
        const res = await fetch("/api/survey", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-csrf-token": getCsrfToken(),
          },
          body: JSON.stringify({
            email: payload.email,
            firstName: payload.firstName,
            // Survey 2.0's areas screen stays in the draft; the topics say which were picked.
            answers: submittableAnswers(payload.answers),
            startedAt: payload.startedAt,
            durationMs: payload.durationMs,
            ...(payload.utmTracker ? { utmTracker: payload.utmTracker } : {}),
            ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
            ...(replaySessionId ? { posthogSessionId: replaySessionId } : {}),
            ...(Object.keys(optionOrder).length > 0 ? { optionOrder } : {}),
            ...(landingPath ? { landingPath } : {}),
            ...(timeZone ? { timeZone } : {}),
            ...(payload.marketingOptInVia ? { marketingOptInVia: payload.marketingOptInVia } : {}),
            ...(payload.stateOfDesireTicked ? { stateOfDesireTicked: true } : {}),
            ...(payload.detailsArm ? { detailsArm: payload.detailsArm } : {}),
          }),
          ...(controller ? { signal: controller.signal } : {}),
        });

        if (res.ok) {
          setReportSessionId(payload.sessionId);
          try {
            const json = (await res.json()) as {
              reportToken?: string;
              submissionId?: number;
              journey?: string;
              unlocked?: boolean;
              unlockPending?: boolean;
              wizard?: string;
              initialGatePriceCents?: unknown;
              initialGateArm?: unknown;
            };
            if (
              json.journey === "pay_to_start" &&
              (json.unlocked === true || json.unlockPending === true)
            ) {
              // A reply that names no wizard (a server from before the EUR 1.99 one) means
              // the full report's.
              const wizard: PayToStartWizard =
                json.wizard === "pay_to_start_initial" ? "pay_to_start_initial" : "pay_to_start";
              setPaidWizard(wizard);
              rememberPaidWizard(wizard);
            }
            const gatePrice = json.initialGatePriceCents;
            if (typeof gatePrice === "number" && Number.isSafeInteger(gatePrice) && gatePrice > 0) {
              setGatePriceCents(gatePrice);
              rememberGatePrice(gatePrice);
            }
            // Which half of Mark's 50/50 the gate is: the wizard's map tells its page's offer.
            if (isGateRevealArm(json.initialGateArm)) {
              setGateArm(json.initialGateArm);
              rememberGateArm(json.initialGateArm);
            }
            if (json.reportToken) {
              setReportTokenState(json.reportToken);
              // Recorded HERE rather than on the way out, because submission
              // already clears the answers and the step key (SurveyEngine does
              // it on success), so every route off this screen — finishing the
              // wizard, a refresh, the back button — otherwise leaves the tab
              // looking like a first-time visitor.
              rememberCompletedReport(json.reportToken);
            }
            // submissionId is required for wizard-slide analytics persistence;
            // type-guard against legacy / unexpected response shapes.
            if (typeof json.submissionId === "number" && json.submissionId > 0) {
              setSubmissionId(json.submissionId);
            }
          } catch {
            /* token extraction is best-effort */
          }
          syncPendingCompletion(null);
          // Here rather than in the engine: a reader who pressed Back while this was in
          // flight has no engine left to run its cleanup, and the finished draft it left
          // behind put the next visit onto a processing screen that never finished.
          copySurveySessionToReportSession();
          clearPersistedSurveyState({ clearPendingCompletion: true, clearSurveySession: false });
          /**
           * Identify on submit. distinct_id is the lower-cased email, which is
           * exactly what the server-side purchase uses
           * (features/analytics/server/posthog.ts) — otherwise the
           * Stripe-webhook purchase would land on an orphan person and no
           * funnel could join browsing to revenue.
           *
           * There used to be a `posthog.capture("survey_completed")` directly
           * below this, added so the event landed AFTER the identify. But
           * `SurveyEngine` already reports completion through
           * `trackSurveyComplete`, so every completion was counted TWICE:
           * measured at 2.06 events per session, 209 of 218 sessions firing a
           * pair 30-95ms apart (the gap being this path recomputing its own
           * duration). Server-side truth was singular the whole time — 79
           * `direction=complete` rows across 79 sessions.
           *
           * Removing it costs nothing, because `identify` merges the
           * anonymous person into the identified one and carries this
           * session's earlier events with it. The engine's call also reaches
           * GA4, which a bare `posthog.capture` never did.
           */
          if (payload.email) {
            const identity = payload.email.trim().toLowerCase();
            posthog.identify(identity, {
              email: identity,
              ...(payload.firstName ? { first_name: payload.firstName } : {}),
            });
          }
          setStatus("success");
          return;
        }

        setErrorKind(await errorKindOf(res));
        setStatus("error");
      } catch {
        setErrorKind("connection");
        setStatus("error");
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    [status, syncPendingCompletion]
  );

  const submit = useCallback(
    async (
      answers: Record<string, AnswerValue>,
      startedAt: string,
      utmTracker?: string | null,
      options?: {
        marketingOptInVia?: MarketingOptInVia;
        stateOfDesireTicked?: boolean;
        detailsArm?: DetailsQuestionsArm | null;
      }
    ) => {
      if (status === "submitting") return;

      const { email, firstName } = getSurveyContactInfo(answers as SurveyAnswers);

      if (!email) {
        setStatus("error");
        return;
      }

      const payload: PendingSurveyCompletion = {
        sessionId: getSessionId(),
        email,
        firstName,
        answers: answers as SurveyAnswers,
        startedAt,
        durationMs: clampDuration(Date.now() - new Date(startedAt).getTime()),
        utmTracker: utmTracker ?? null,
        currentIndex: surveyQuestions.length,
        savedAt: new Date().toISOString(),
        ...(options?.marketingOptInVia ? { marketingOptInVia: options.marketingOptInVia } : {}),
        ...(options?.stateOfDesireTicked ? { stateOfDesireTicked: true } : {}),
        ...(options?.detailsArm ? { detailsArm: options.detailsArm } : {}),
      };

      syncPendingCompletion(payload);
      saveCompletionSnapshot(payload);
      await submitPayload(payload);
    },
    [saveCompletionSnapshot, status, submitPayload, syncPendingCompletion]
  );

  const retryPending = useCallback(async () => {
    if (status === "submitting") return;

    const payload = pendingCompletion ?? loadPendingCompletion();
    if (!payload) {
      setStatus("error");
      return;
    }

    syncPendingCompletion(payload);
    saveCompletionSnapshot(payload);
    await submitPayload(payload);
  }, [pendingCompletion, saveCompletionSnapshot, status, submitPayload, syncPendingCompletion]);

  return {
    submit,
    retryPending,
    clearPendingCompletion: () => syncPendingCompletion(null),
    hasPendingCompletion: !!pendingCompletion,
    pendingSentMomentsAgo,
    reportToken,
    submissionId,
    paidWizard,
    gatePriceCents,
    gateArm,
    status,
    errorKind,
  };
}
