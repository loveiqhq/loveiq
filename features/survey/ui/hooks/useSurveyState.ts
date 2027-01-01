"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { SurveyAnswerValue } from "@features/survey/server/types";
import {
  beginsNow,
  hasProgress,
  QUESTION_ORDER_WINNER,
  resolveDraftQuestionOrderArm,
  resolveQuestionOrderOverride,
  SURVEY_2_ARM,
  type QuestionOrderArm,
} from "@shared/experiments/questionOrderArm";
import {
  isDetailsQuestionsArm,
  resolveDetailsQuestionsArm,
  type DetailsQuestionsArm,
  type DetailsQuestionsVisit,
} from "@shared/experiments/detailsQuestionsArm";
import {
  isMicroRewardsArm,
  resolveMicroRewardsArm,
  type MicroRewardsArm,
  type MicroRewardsVisit,
} from "@shared/experiments/microRewardsArm";
import { NAME_QID } from "@features/survey/survey2/details";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { completedReportToken, getSessionId } from "./surveySession";
import {
  SURVEY_STATE_KEY,
  clearPersistedSurveyState,
  hasSurveyConsent,
  loadPendingCompletion,
} from "./surveyStorage";

export type AnswerValue = SurveyAnswerValue;

interface SurveyState {
  answers: Record<string, AnswerValue>;
  currentIndex: number;
  startedAt: string;
  /**
   * qIds already answered before the survey opened (the landing-page question).
   * SurveyEngine drops these from the flow so nobody is asked twice; the answers
   * themselves stay in `answers` and submit + score exactly like any other.
   */
  prefilled: string[];
  /**
   * C13's arm for this run, kept with the draft so a resume reopens the order it was
   * answered in. Decided once, when the draft loads — see resolveDraftQuestionOrderArm.
   */
  orderArm: QuestionOrderArm;
  /**
   * The run's version of Survey 2.0's last questions (detailsQuestionsArm.ts), kept with the draft
   * so a resume reopens the screens it was answered on: null for today's details page, and for
   * every classic run. Decided once, when the draft loads (resolveDetailsQuestionsArm).
   */
  detailsArm: DetailsQuestionsArm | null;
  /**
   * The run's half of the micro-rewards test (microRewardsArm.ts), kept with the draft so a resume
   * reopens the order it was asked in ("on" asks three questions later): null when the run is not
   * in the test, and for every classic run. Decided once, when the draft loads.
   */
  rewardsArm: MicroRewardsArm | null;
}

/** A draft as stored: its arms are whatever the device holds, if anything. */
type Draft = Omit<SurveyState, "orderArm" | "detailsArm" | "rewardsArm"> & {
  orderArm?: unknown;
  detailsArm?: unknown;
  rewardsArm?: unknown;
};

/** Prefilled qIds and the runs' versions live alongside the answers, so they survive a resume. */
function readDraftExtras(): Pick<Draft, "prefilled" | "orderArm" | "detailsArm" | "rewardsArm"> {
  try {
    const raw = localStorage.getItem(SURVEY_STATE_KEY);
    if (!raw) return { prefilled: [] };
    const parsed = JSON.parse(raw);
    return {
      prefilled: Array.isArray(parsed?.prefilled) ? parsed.prefilled.filter(Boolean) : [],
      orderArm: parsed?.orderArm,
      detailsArm: parsed?.detailsArm,
      rewardsArm: parsed?.rewardsArm,
    };
  } catch {
    return { prefilled: [] };
  }
}

/**
 * The order arm for a run: `?order=` where previews are allowed (never production), else
 * what the draft says, and `freshArm` for a fresh run: Survey 2.0 while its switch is on
 * (freshQuestionOrderArm; the page reads the switch: features/survey/server/survey2Switch.ts), the
 * classic survey's order otherwise.
 * Without a window (server render) there is no draft, so a fresh run's order.
 */
function orderArmFor(draft: Draft, freshArm: QuestionOrderArm): QuestionOrderArm {
  if (typeof window === "undefined") return freshArm;
  const preview = resolveQuestionOrderOverride(
    new URLSearchParams(window.location.search).get("order")
  );
  return preview ?? resolveDraftQuestionOrderArm(draft, freshArm);
}

/**
 * A Survey 2.0 run's version of its last questions: what the draft recorded, else, for a run not
 * begun, the page's answer (`visit`: "test" draws one from the session id while the test's switch
 * is on, a preview names one), else today's page (resolveDetailsQuestionsArm). Server: none.
 */
function detailsArmFor(
  draft: Draft,
  orderArm: QuestionOrderArm,
  visit: DetailsQuestionsVisit
): DetailsQuestionsArm | null {
  if (typeof window === "undefined") return null;
  return resolveDetailsQuestionsArm(draft, orderArm === SURVEY_2_ARM, visit, getSessionId());
}

/** A Survey 2.0 run's half of the micro-rewards test, decided as its version is. Server: none. */
function rewardsArmFor(
  draft: Draft,
  orderArm: QuestionOrderArm,
  visit: MicroRewardsVisit
): MicroRewardsArm | null {
  if (typeof window === "undefined") return null;
  return resolveMicroRewardsArm(draft, orderArm === SURVEY_2_ARM, visit, getSessionId());
}

/** What the page answers for the two tests that run on Survey 2.0. */
interface Visits {
  detailsVisit: DetailsQuestionsVisit;
  rewardsVisit: MicroRewardsVisit;
}

/** A run's arms: its order, and in Survey 2.0 its version of the last questions and its half. */
function armsFor(draft: Draft, freshArm: QuestionOrderArm, visits: Visits) {
  const orderArm = orderArmFor(draft, freshArm);
  return {
    orderArm,
    detailsArm: detailsArmFor(draft, orderArm, visits.detailsVisit),
    rewardsArm: rewardsArmFor(draft, orderArm, visits.rewardsVisit),
  };
}

/**
 * The order arm the questions open on now, decided as `useSurveyState` decides it: the page reads
 * it to show the consent of that version (Survey 2.0's or today's), and the guide unless
 * survey_guide_all shows it to every run, so a run is never asked to agree to one version's words
 * and then answer the other's questions. Server: `freshArm`.
 */
export function runOrderArm(freshArm: QuestionOrderArm): QuestionOrderArm {
  return orderArmFor(loadDraft(), freshArm);
}

/**
 * Whether this page's preview link names another version of the survey than the run open on this
 * device was asked: another order (`?order=`), another version of the last questions (`?details=`)
 * or the other micro-rewards half (`?rewards=`). A draft resumes at its saved position, so its
 * screens must not change under it: version A's 63rd screen is past the end of version B's 62, and
 * the survey opened its pre-report with nothing submitted (staging, 21 Dec). SurveyPage then starts
 * a new run, as a first visit would. A run not yet begun is left to the link. Previews never run
 * on production, so no reader's run is replaced. Server: false.
 *
 * The same for a check of the version with no wizard (`?variant=lp_wizard_skipped`, `skipsWizard`):
 * it asks for the consent after the name, so a run that agreed without having given one began in
 * another version, and would never show that page.
 */
export function previewReplacesRun(
  freshArm: QuestionOrderArm,
  visits: Visits,
  skipsWizard = false
): boolean {
  if (typeof window === "undefined") return false;
  const draft = loadDraft();
  const params = new URLSearchParams(window.location.search);
  if (
    skipsWizard &&
    isNonProdDeploy() &&
    params.get("variant") === "lp_wizard_skipped" &&
    hasSurveyConsent() &&
    !draft.answers[NAME_QID]
  ) {
    return true;
  }
  if (!hasProgress(draft)) return false;
  const arms = armsFor(draft, freshArm, visits);
  const orderPreview = resolveQuestionOrderOverride(params.get("order"));
  return (
    (orderPreview !== null && arms.orderArm !== draft.orderArm) ||
    (isDetailsQuestionsArm(visits.detailsVisit) &&
      arms.detailsArm !== (draft.detailsArm ?? null)) ||
    (isMicroRewardsArm(visits.rewardsVisit) && arms.rewardsArm !== (draft.rewardsArm ?? null))
  );
}

function loadState(freshArm: QuestionOrderArm, visits: Visits): SurveyState {
  // Never another version's run (previewReplacesRun): SurveyPage starts a new one as the page
  // opens, and a tab still open on the other version can save its run again before the
  // questions open here.
  const saved: Draft = previewReplacesRun(freshArm, visits)
    ? { answers: {}, currentIndex: 0, startedAt: new Date().toISOString(), prefilled: [] }
    : loadDraft();
  // A fresh run on a draft dated before C13 ended (a landing card answered then) begins now,
  // so the server stamps it with the order it is asked (beginsNow).
  const draft = beginsNow(saved) ? { ...saved, startedAt: new Date().toISOString() } : saved;
  return { ...draft, ...armsFor(draft, freshArm, visits) };
}

function loadDraft(): Draft {
  if (typeof window === "undefined") {
    return { answers: {}, currentIndex: 0, startedAt: new Date().toISOString(), prefilled: [] };
  }

  try {
    const pendingCompletion = loadPendingCompletion();
    if (pendingCompletion) {
      return {
        answers: pendingCompletion.answers || {},
        currentIndex: pendingCompletion.currentIndex || 0,
        startedAt: pendingCompletion.startedAt || new Date().toISOString(),
        // A pending completion predates these fields, so read them from the draft —
        // otherwise the question list would grow back, or reorder, under a saved index.
        ...readDraftExtras(),
      };
    }

    const raw = localStorage.getItem(SURVEY_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        answers: parsed.answers || {},
        currentIndex: parsed.currentIndex || 0,
        startedAt: parsed.startedAt || new Date().toISOString(),
        prefilled: Array.isArray(parsed.prefilled) ? parsed.prefilled.filter(Boolean) : [],
        orderArm: parsed.orderArm,
        detailsArm: parsed.detailsArm,
        rewardsArm: parsed.rewardsArm,
      };
    }
  } catch {
    // Corrupted data - start fresh
  }

  return { answers: {}, currentIndex: 0, startedAt: new Date().toISOString(), prefilled: [] };
}

export interface SurveyStateOptions {
  /** What a fresh run is asked: Survey 2.0 while its switch is on, the C13 winner otherwise. */
  freshArm?: QuestionOrderArm;
  /**
   * The page's answer for the test of Survey 2.0's last questions (detailsQuestionsForVisit):
   * "test" while its switch is on, a preview's version, or null for today's details page.
   */
  detailsVisit?: DetailsQuestionsVisit;
  /**
   * The page's answer for the micro-rewards test (microRewardsForVisit): "test" while its switch
   * is on, a preview's half, or null for none.
   */
  rewardsVisit?: MicroRewardsVisit;
}

export function useSurveyState({
  freshArm = QUESTION_ORDER_WINNER,
  detailsVisit = null,
  rewardsVisit = null,
}: SurveyStateOptions = {}) {
  const [state, setState] = useState<SurveyState>(() =>
    loadState(freshArm, { detailsVisit, rewardsVisit })
  );

  /**
   * The answers, readable SYNCHRONOUSLY — before React has committed the render that
   * `setAnswer` queued.
   *
   * This exists for one specific loss. `goNext` in SurveyEngine closes over `answers`,
   * and on the final question the answer is given and the survey submitted in two clicks
   * a fraction of a second apart. Click Next before React commits the state update from
   * the option click and the submit sends the map WITHOUT the last answer — no error, no
   * retry, the answer simply is not in the payload.
   *
   * Measured on production 2026-09-11: 202 of 1,764 completed submissions in 120 days
   * (11.5%) had NO row for 16015, the marketing opt-in, which is the last question. Of
   * the 20 whose draft outlived the submission, all 20 held the answer client-side and
   * 11 of them said "Yes" — consent given, never recorded, never added to the audience.
   *
   * Writing the ref inside `setAnswer` rather than in an effect is the whole point: an
   * effect runs after commit, which is exactly the window being missed.
   */
  const answersRef = useRef(state.answers);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // Finished: the submission cleared the draft. This save can come after it (the two race), and a
    // draft brought back reads as a new run on a reload (#393). The next run forgets the token first.
    if (completedReportToken()) return;
    try {
      localStorage.setItem(SURVEY_STATE_KEY, JSON.stringify(state));
    } catch {
      // Storage full - silently ignore
    }
  }, [state]);

  const setAnswer = useCallback((qId: string, value: AnswerValue) => {
    answersRef.current = { ...answersRef.current, [qId]: value };
    setState((s) => ({ ...s, answers: { ...s.answers, [qId]: value } }));
  }, []);

  /**
   * The answers as of the last `setAnswer`, not as of the last render. Anything that
   * SENDS the answers must read them through this — a closure over `answers` can be one
   * interaction stale, and on the final question that interaction is the whole answer.
   */
  const getLatestAnswers = useCallback(() => answersRef.current, []);

  const getAnswer = useCallback(
    (qId: string): AnswerValue | null => {
      return state.answers[qId] ?? null;
    },
    [state.answers]
  );

  const setCurrentIndex = useCallback((i: number) => {
    setState((s) => ({ ...s, currentIndex: i }));
  }, []);

  const clearState = useCallback(() => {
    // Starting over drops the landing prefill too, so every question returns.
    answersRef.current = {};
    // Cleared first: it drops the session id, so the new run gets its own, and is asked the
    // new order like any fresh run.
    clearPersistedSurveyState({ clearPendingCompletion: true });
    const fresh: Draft = {
      answers: {},
      currentIndex: 0,
      startedAt: new Date().toISOString(),
      prefilled: [],
    };
    setState({ ...fresh, ...armsFor(fresh, freshArm, { detailsVisit, rewardsVisit }) });
  }, [freshArm, detailsVisit, rewardsVisit]);

  return {
    answers: state.answers,
    currentIndex: state.currentIndex,
    startedAt: state.startedAt,
    prefilled: state.prefilled,
    orderArm: state.orderArm,
    detailsArm: state.detailsArm,
    rewardsArm: state.rewardsArm,
    setAnswer,
    getAnswer,
    getLatestAnswers,
    setCurrentIndex,
    clearState,
  };
}
