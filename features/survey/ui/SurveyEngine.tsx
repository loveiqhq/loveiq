"use client";

import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  type FC,
  type ReactNode,
} from "react";
import posthog from "posthog-js";
import { surveyQuestions } from "@/data/survey-data";
import { useSurveyState, type AnswerValue } from "./hooks/useSurveyState";
import SurveyControls from "./SurveyControls";
import SurveyJumpMenu from "./SurveyJumpMenu";
import SurveyNav from "./SurveyNav";
import SurveyPauseModal from "./SurveyPauseModal";
import OptInSheet from "./OptInSheet";
import SurveySheetHost from "./sheets/SurveySheetHost";
import { trustpilotSheetReady } from "./sheets/InfoSheets";
import { OPEN_GUARD_MS, type SheetDismissVia } from "./sheets/SurveySheetShell";
import SurveyProgress, { minutesLeft } from "./SurveyProgress";
import GuidancePanel from "./GuidancePanel";
import OpenResponseQuestion from "./questions/OpenResponseQuestion";
import AlertCircleIcon from "./questions/AlertCircleIcon";
import ScaleQuestion from "./questions/ScaleQuestion";
import SingleChoiceQuestion from "./questions/SingleChoiceQuestion";
import MultipleChoiceQuestion from "./questions/MultipleChoiceQuestion";
import CountryQuestion from "./questions/CountryQuestion";
import {
  trackSurveyStart,
  trackSurveyAnswer,
  trackSurveyProgress,
  trackSurveyComplete,
  trackSurveyFormError,
  trackSurveyPause,
  trackOptInSheetShown,
  trackOptInSheetClosed,
  trackSurveySheetShown,
  trackSurveySheetClosed,
  setReportSubmissionContext,
  setSurveyVariant,
  setEmailQuestionArm,
  trackExperimentExposure,
} from "@features/analytics/client";
import { funnelVisitorId } from "@features/analytics/funnelVisitor";
import { stopClarity } from "@shared/consent/browser";
import { assignSurveyVariant, type SurveyVariant } from "@shared/experiments/surveyVariant";
import { freshQuestionOrderArm, SURVEY_2_ARM } from "@shared/experiments/questionOrderArm";
import type { DetailsQuestionsVisit } from "@shared/experiments/detailsQuestionsArm";
import type { MicroRewardsVisit } from "@shared/experiments/microRewardsArm";
import { pruneTopics, withPickedAreas } from "@features/survey/survey2/areas";
import { SURVEY_2_AREAS_QID, SURVEY_2_MINUTES } from "@features/survey/survey2/order";
import { detailsLayout, NAME_QID, type DetailsField } from "@features/survey/survey2/details";
import { EXPERT_QID, expertPhoneValid, isExpertYes } from "@features/survey/survey2/expert";
import {
  echoBand,
  echoesShownFor,
  forgetEchoesShown,
  MICRO_REWARD_AUTO_ADVANCE_MS,
  MICRO_REWARD_HOLD_MS,
  MICRO_REWARDS_REPLACE,
  microRewardFor,
  rememberEchoShown,
  type EchoCloseVia,
} from "@features/survey/survey2/microRewards";
import { BARS_HEADING_TEXT, EchoCard, echoLineText } from "./MicroRewardEcho";
import DetailsStep, { DETAILS_NEXT_HINT_ID, type DetailsStepHandle } from "./questions/DetailsStep";

/** 16016, whose topics Survey 2.0 asks inside the areas picked on `16016a`. */
const TOPICS_QID = "16016";

/**
 * The newsletter question and the country question, which Survey 2.0's details screen asks.
 * Looked up when used, never at import: the survey data is read at render (a test swaps it).
 */
const optInQuestion = () => surveyQuestions.find((q) => q.qId === OPT_IN_QID);
import { askedScreens, EMAIL_QID, OPT_IN_QID } from "./questionOrder";
import {
  forgetOptInSheetShown,
  isOptInYes,
  optInSheetShownFor,
  optInYesOption,
  rememberOptInSheetShown,
  shouldOfferOptInSheet,
  type OptInSheetDismissVia,
} from "@features/survey/optInSheet";
import {
  ASKING_SHEETS,
  CHOOSE_PRICE_SHEETS,
  forgetSheetsShown,
  GATE_TEST_SHEETS,
  rememberSheetShown,
  sheetAfterQuestion,
  sheetBeforeQuestion,
  desireTickedFor,
  rememberDesireTick,
  placementFor,
  sheetsShownFor,
  surveySheetDef,
  type SheetContext,
  type SurveySheetCloseVia,
  type SurveySheetId,
} from "@features/survey/surveySheets";
import {
  assignGateRevealArm,
  resolveGateRevealOverride,
  type GateRevealArm,
} from "@shared/experiments/gateRevealArm";
import { offerForGateArm, type LightMapOffer } from "@features/report/logic/lightReportMap";
import {
  EMAIL_QUESTION_EXPERIMENT,
  EMAIL_QUESTION_WINNER,
  resolveEmailQuestionOverride,
  type EmailQuestionArm,
} from "@shared/experiments/emailQuestionArm";
import { applyEmailQuestionArm } from "@features/survey/anonymousEmail";
import { SurveyThemeProvider } from "./SurveyThemeContext";
import { useSubmitSurvey } from "./hooks/useSubmitSurvey";
import { useSurveyTracking } from "./hooks/useSurveyTracking";
import { useUtmCapture } from "./hooks/useUtmCapture";
import { usePartialSave } from "./hooks/usePartialSave";
import { useAutoAdvance } from "./hooks/useAutoAdvance";
import {
  BASE_STATE_KEY,
  CONSENT_STATE_KEY,
  QUESTION_STATE_KEY,
  hasSurveyConsent,
  recordSurveyConsent,
} from "./hooks/surveyStorage";
import {
  completedReportToken,
  gatePriceRemembered,
  gateArmRemembered,
  getSessionId,
  paidWizardRemembered,
} from "./hooks/surveySession";
import { isValidSurveyEmail, tidySurveyEmail } from "@features/survey/email";
import { getCsrfToken } from "@shared/http/csrf-client";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { LoveIQWordmark } from "@shared/ui/branding/LoveIQBrand";
import {
  isLandingVariant,
  LANDING_VARIANT_COOKIE,
  SKIPPED_WAY_BACK,
} from "@shared/experiments/landingVariant";
import { getStoredUtm, sanitizeUtmSource } from "@shared/url/utm";
import SurveyConfirmation from "./SurveyConfirmation";
import PreReportWizard from "./PreReportWizard";
import ProcessingSequence from "./ProcessingSequence";

type CompletionPhase = "processing" | "wizard" | "done";

interface SurveyEngineProps {
  onExit: () => void;
  onComplete: (reportToken?: string | null) => void;
  /** Discard this run and begin again. Without it the error screen offers no Start Over. */
  onStartOver?: () => void;
  /**
   * A buyer who paid before the survey (pay to start): in no survey test. Their email
   * question stays today's: the anonymous version's "feel free to use an anonymous one" would
   * part the survey's address from the one they paid with, and the purchase's continue
   * link opens a report only under that one.
   */
  payToStart?: boolean;
  /**
   * The sheets between questions this visit shows (features/survey/surveySheets.ts): their
   * switches, or a staging preview (app/survey/page.tsx). None by default.
   */
  sheets?: readonly SurveySheetId[];
  /**
   * Choose your price runs (shared/experiments/gatePriceArm.ts): every reader will choose their
   * price, so nobody meets the sheet that tells what EUR 1.99 opens (GATE_TEST_SHEETS), as
   * nothing in it is true of their page (Fatih, 24 Nov 2026, for the half that chose then; both
   * halves in the picker test, Marcus, 7 Dec 2026), and every reader meets the one that tells
   * them they choose (CHOOSE_PRICE_SHEETS, Mark's "How to read your report", 8 Dec 2026), which
   * nobody meets otherwise.
   */
  gatePrice?: boolean;
  /**
   * Survey 2.0 for a FRESH run, the classic survey without it, as SurveyPage's consent showed it,
   * so the questions always follow the words agreed to. A draft keeps the order it began in
   * (resolveDraftQuestionOrderArm). Off by default.
   */
  survey2?: boolean;
  /**
   * The test of Survey 2.0's last questions for a FRESH run (app/survey/page.tsx): "test" while its
   * switch is on, which draws the run's version from its session id, a preview's version, or null
   * for today's details page. A draft keeps the version it began with (useSurveyState).
   */
  details?: DetailsQuestionsVisit;
  /**
   * The micro-rewards test for a FRESH run (app/survey/page.tsx): "test" while its switch is on,
   * which draws the run's half from its session id, a preview's half, or null for none. A draft
   * keeps the half it began with (useSurveyState).
   */
  rewards?: MicroRewardsVisit;
  /**
   * The consent page, given to the questions when no wizard came before them (SurveyPage's
   * `skipsWizard`): they show it once they have asked the name, and nothing the reader answers
   * leaves the browser until they agree on it. Without it the reader agreed before question 1.
   */
  lateConsent?: (onAgree: () => void) => ReactNode;
}

const NO_SHEETS: readonly SurveySheetId[] = [];

const TEXT_ENTRY_TYPES = /^(text|email|search|tel|url|number|password)$/;

/** A field the reader types into, where the arrow keys are theirs. Not radios or checkboxes. */
function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === "TEXTAREA") return true;
  return target instanceof HTMLInputElement && TEXT_ENTRY_TYPES.test(target.type);
}

/**
 * An answer already chosen on the question on screen: a ticked option or the pressed
 * scale point. Never a control around the answers (Previous/Next, a guidance row, a
 * group's header, the Auto-advance switch), which keep their own Enter.
 */
function isChosenAnswer(control: Element, questionBody: HTMLElement | null): boolean {
  return (
    !!questionBody?.contains(control) &&
    control.matches('[aria-checked="true"], [aria-pressed="true"]')
  );
}

/**
 * How many question entries this one sits above its base (the consent page's over a question
 * is one more), or 0 when the entry on screen is not the question shown (out of step, or not a
 * question entry at all), so that nothing ever pops or jumps history it did not stack.
 */
function entriesAboveBase(currentIndex: number): number {
  const state = window.history.state as Record<string, unknown> | null;
  const q = state?.[QUESTION_STATE_KEY];
  const base = state?.[BASE_STATE_KEY];
  if (typeof q !== "number" || typeof base !== "number" || q !== currentIndex) return 0;
  return Math.max(0, q - base) + (state?.[CONSENT_STATE_KEY] ? 1 : 0);
}

/** The line that says what a blocked Next is missing; Next names it (aria-describedby). */
const NEXT_HINT_ID = "survey-next-hint";

/** How long a page that loaded mid-submit waits before sending the run again. */
const RESUME_AFTER_MS = 2000;

/** Where a touch never starts a swipe between questions. */
const NO_SWIPE = "input, textarea, select, [contenteditable], [data-no-swipe]";

const SurveyEngine: FC<SurveyEngineProps> = ({
  onExit,
  onComplete,
  onStartOver,
  payToStart = false,
  sheets: sheetsOffered = NO_SHEETS,
  gatePrice = false,
  survey2 = false,
  details = null,
  rewards = null,
  lateConsent,
}) => {
  const asksConsent = !!lateConsent;
  /** Those readers, until they agree. */
  const beforeConsent = useCallback(() => asksConsent && !hasSurveyConsent(), [asksConsent]);
  const unagreed = beforeConsent();
  // No recorder runs on them: hidden or not, where a tap landed says which option it was, and
  // PostHog's heatmaps, dead clicks and replays keep that (Clarity, which one is picked). Once they
  // agree, or leave, PostHog's are on again, as our project has them; Clarity's with the next page.
  useEffect(() => {
    if (!unagreed) return;
    const record = (on: boolean) =>
      posthog.set_config({
        autocapture: on,
        capture_heatmaps: on,
        capture_dead_clicks: on,
        disable_session_recording: !on,
      });
    stopClarity();
    record(false);
    return () => record(true);
  }, [unagreed]);
  // Mark's 50/50 (shared/experiments/gateRevealArm.ts, his write-up of 16 Nov): the halfway
  // sheet tells the EUR 1.99 offer in the words of the page that follows, the archetype free
  // before his new page and in the EUR 1.99 before today's. The arm comes from this run's session
  // id, the one the report's server reads off the submission when it builds the gate, so both
  // agree; `?reveal=1` or `0` picks one on staging. Read once, in the browser, as the run's
  // session id itself is (surveySession.ts).
  const [revealArm] = useState<GateRevealArm>(() =>
    typeof window === "undefined"
      ? "control"
      : (resolveGateRevealOverride(new URLSearchParams(window.location.search).get("reveal")) ??
        assignGateRevealArm(getSessionId()))
  );
  const sheetOffer: LightMapOffer = revealArm === "reveal" ? "light" : "price";
  // Both halves of the picker test choose their price (gatePriceArm.ts).
  const choosesPrice = gatePrice;
  const {
    answers,
    currentIndex,
    startedAt,
    prefilled,
    orderArm,
    detailsArm,
    rewardsArm,
    setAnswer,
    getAnswer,
    getLatestAnswers,
    setCurrentIndex,
    // A fresh run is Survey 2.0 while its switch is on. A buyer who paid before the survey stays on
    // the classic one.
  } = useSurveyState({
    freshArm: freshQuestionOrderArm(!payToStart && survey2),
    detailsVisit: details,
    rewardsVisit: rewards,
  });
  // A sheet that would draw nothing is never opened, or it would hold the move with nothing
  // on screen: the Trustpilot sheet needs the site's Trustpilot switch and its numbers. And a
  // sheet that speaks of one price page only opens before that page, whatever a preview asks.
  // The half with Mark's micro-rewards has no Science sheet: 02004's own echo shows the same
  // question's shares (his plan board). The other half keeps it, as Survey 2.0 has it today.
  const sheets = useMemo(
    () =>
      sheetsOffered.filter(
        (id) =>
          (id !== "trustpilot" || trustpilotSheetReady()) &&
          (id !== MICRO_REWARDS_REPLACE || rewardsArm !== "on") &&
          (choosesPrice ? !GATE_TEST_SHEETS.has(id) : !CHOOSE_PRICE_SHEETS.has(id))
      ),
    [sheetsOffered, choosesPrice, rewardsArm]
  );
  const {
    submit: submitSurvey,
    retryPending,
    clearPendingCompletion,
    hasPendingCompletion,
    pendingSentMomentsAgo,
    reportToken,
    submissionId,
    paidWizard,
    gatePriceCents,
    gateArm,
    status: submitStatus,
    errorKind: submitErrorKind,
  } = useSubmitSurvey();

  // PreReportWizard fires wizard_slide_advanced (and its map's wizard_map_step) via
  // persistAnalyticsEvent, which requires window.__loveiqReportSubmissionId to write
  // durable rows. Set it as soon as the submission lands so the wizard's first
  // slide-advance ping already has context. /report's own setReportSubmissionContext
  // call will re-set the same value once the user lands there.
  useEffect(() => {
    if (submissionId != null) {
      setReportSubmissionContext(submissionId);
    }
  }, [submissionId]);
  const utmTracker = useUtmCapture();
  const { savePartial } = usePartialSave(
    answers,
    currentIndex,
    startedAt,
    utmTracker,
    submitStatus === "success"
  );

  const { autoAdvance, toggleAutoAdvance } = useAutoAdvance();

  const [animKey, setAnimKey] = useState(0);
  const [showPauseModal, setShowPauseModal] = useState(false);
  /**
   * The opt-in's "Sure you want to miss out?" sheet (OptInSheet, Mark, 10 Nov). Open: the
   * state draws it; the ref answers at once for the handlers that run in the same tick.
   * Shown: once per run, also across a reload (optInSheetShownFor). Yes: the opt-in's own
   * Yes, taken from the question when the sheet opens.
   */
  const [optInSheetOpen, setOptInSheetOpen] = useState(false);
  const optInSheetOpenRef = useRef(false);
  const optInSheetShown = useRef(false);
  const optInSheetYes = useRef<string | null>(null);
  /** Survey 2.0's details screen, which Next asks to move through its fields. */
  const detailsRef = useRef<DetailsStepHandle>(null);
  /** The details field to open: the email, once the server refused it. */
  const [detailsFocus, setDetailsFocus] = useState<DetailsField | undefined>(undefined);
  /** Whether Next would move on from the details screen's open field (DetailsStep says). */
  const [detailsReady, setDetailsReady] = useState(false);
  /**
   * The sheet goes; the caller then handles the reader's choice, if any. Its events wait for the
   * consent: it opens on a No, so that it did is an answer, and so is how it went.
   */
  const closeOptInSheet = useCallback(
    (how: Parameters<typeof trackOptInSheetClosed>[0]) => {
      optInSheetOpenRef.current = false;
      setOptInSheetOpen(false);
      if (!beforeConsent()) trackOptInSheetClosed(how);
    },
    [beforeConsent]
  );
  /**
   * The sheets between questions (Mark, 11 Nov): the one open now, if any. The state draws
   * it; the ref answers at once for the handlers that run in the same tick. Shown: once per
   * run each, also across a reload (sheetsShownFor), keyed by the run.
   */
  const [openSheet, setOpenSheet] = useState<SurveySheetId | null>(null);
  const openSheetRef = useRef<SurveySheetId | null>(null);
  const sheetsShown = useRef<{ run: string; shown: Set<SurveySheetId> } | null>(null);
  const sheetQid = useRef("");
  const sheetOpenedAt = useRef(0);
  /**
   * Mark's micro-rewards (features/survey/survey2/microRewards.ts): the echo question whose
   * statistics are on screen, if any, and whether their seconds run (Pause stops them). The
   * state draws them; the refs answer at once for the handlers that run in the same tick, as
   * openSheetRef does. Shown: once per run each, also across a reload (echoesShownFor), keyed
   * by the run.
   */
  const [echo, setEcho] = useState<{ qId: string; timed: boolean } | null>(null);
  const echoRef = useRef<string | null>(null);
  const echoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When they showed (their close's ms_open), and whether their seconds ran out. */
  const echoOpenedAt = useRef(0);
  const echoTimedOut = useRef(false);
  const echoesShown = useRef<{ run: string; shown: Set<string> } | null>(null);
  /**
   * The consent page (`lateConsent`) over the question that asked the name. It holds the move as a
   * sheet does, on a history entry of its own: the phone's Back returns to the question, and a
   * reload on that entry opens the page again. The state draws it; the ref answers at once.
   */
  const [consentOpen, setConsentOpen] = useState(() => {
    if (!lateConsent || hasSurveyConsent() || Object.keys(answers).length === 0) return false;
    const entry = window.history.state as Record<string, unknown> | null;
    return entry?.[CONSENT_STATE_KEY] === true && entry[QUESTION_STATE_KEY] === currentIndex;
  });
  const consentOpenRef = useRef(consentOpen);
  const closeConsent = useCallback(() => {
    consentOpenRef.current = false;
    setConsentOpen(false);
  }, []);
  /**
   * The question the last move went to, set the moment it moves. Until React draws that move,
   * the screen's handlers are the last question's: a tap on Next as the statistics' seconds
   * (or Auto-advance) move on would run the last question's Next and move a second time.
   */
  const movingTo = useRef(currentIndex);
  useLayoutEffect(() => {
    movingTo.current = currentIndex;
  }, [currentIndex]);
  /** The latest Next, for the moves a timer makes (kept current below, once goNext exists). */
  const goNextRef = useRef<() => void>(() => {});
  const [emailConfirmValue, setEmailConfirmValue] = useState("");
  const hasTrackedStart = useRef(false);
  const hasCompleted = useRef(false);
  /** Pending fallback for a Previous whose history.back() found nothing to go back to. */
  const backFallback = useRef<number | null>(null);
  /** The move an answer schedules while Auto-advance is on. */
  const autoAdvanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  // The card's last pixel; while it is below the fold the sticky footer is
  // floating over content and gets a hairline to separate the two.
  const cardEndRef = useRef<HTMLDivElement | null>(null);
  const cardWrapRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const [footerFloating, setFooterFloating] = useState(false);

  // The email question. Its test (Marcus's anonymous redesign, Figma 11600:15119, against
  // today's question) ended on 4 Nov 2026 in the redesign's favour, so every run is asked
  // the anonymous version now. It moves no question, so a run resumed from a draft begun
  // during the test skips nothing whichever version it saw before. A buyer who paid before
  // the survey keeps today's question (see `payToStart`). `?email=control|anonymous`
  // previews either version on dev and staging, never on production.
  const [emailArm] = useState<EmailQuestionArm>(() => {
    if (payToStart) return "control";
    const devParam =
      typeof window === "undefined"
        ? null
        : new URLSearchParams(window.location.search).get("email");
    return resolveEmailQuestionOverride(devParam) ?? EMAIL_QUESTION_WINNER;
  });

  // Questions answered before the survey opened (the landing-page card) are
  // dropped from the flow so nobody is asked twice. Their answers stay in
  // `answers` and submit + score exactly like the rest, so the total is
  // unchanged — only where the question gets asked moves.
  // `orderEmailLast` moves the email question from its generated index 0 to just
  // before the marketing opt-in, for everyone (the email-position A/B that used
  // to pick this per visitor was retired 2026-08-16 in favour of "last").
  // C13 — the opening-order experiment. Resolved once per run by useSurveyState and kept
  // in the draft: the order must not change under a respondent who reloads, goes back or
  // resumes, so a draft begun before C13 keeps the control order (its saved position
  // would otherwise skip the questions the variant moves forward), and a draft begun in
  // either arm keeps it. A fresh run is asked the new order (QUESTION_ORDER_WINNER): the
  // test ended, so its session id no longer decides it, storage blocked included.
  // `?order=control|variant` previews either arm on dev and staging, never on production.
  // The email test's copy goes onto the question in the same pass, so the heading, the
  // screen-reader line and the jump menu all read the same words.
  // Joined into a string so the memo key is stable across re-renders.
  const prefilledKey = prefilled.join(",");
  // Survey 2.0 asks 16016's topics only inside the areas picked on the screen before it
  // (features/survey/survey2/areas.ts). Keyed by the areas, so only a change to them redraws.
  const areasKey = JSON.stringify(answers[SURVEY_2_AREAS_QID] ?? null);
  // The expert question is retired (HIDDEN_QIDS). A draft resumes by its saved position, so a run
  // that had answered it keeps its screen: one screen fewer would put a reader on the details
  // page past the end, on the pre-report with nothing submitted.
  const expertAnswered = EXPERT_QID in answers;
  // A Survey 2.0 run's last screens are its version's of the A/B test (detailsArm, kept in the
  // draft like the order), its order its half's of the micro-rewards test (rewardsArm), and its
  // email question is in its own words: version A's (copy.ts), never the email test's.
  const orderedQuestions = useMemo(() => {
    const screens = askedScreens(
      surveyQuestions,
      orderArm,
      prefilledKey.split(","),
      expertAnswered ? [EXPERT_QID] : [],
      detailsArm,
      rewardsArm
    );
    return withPickedAreas(
      orderArm === SURVEY_2_ARM ? screens : screens.map((q) => applyEmailQuestionArm(q, emailArm)),
      { [SURVEY_2_AREAS_QID]: JSON.parse(areasKey) as unknown }
    );
  }, [prefilledKey, orderArm, emailArm, areasKey, expertAnswered, detailsArm, rewardsArm]);
  const totalQuestions = orderedQuestions.length;
  const question = orderedQuestions[currentIndex];
  /** Survey 2.0 tells its own time (its guide's), the classic survey the progress's default. */
  const totalMinutes = orderArm === SURVEY_2_ARM ? SURVEY_2_MINUTES : undefined;

  // Survey theme. The A/B concluded in white's favour on 2026-08-25, so this is
  // "white" for everyone. The `?survey=dark` preview went with the 2026-10-04
  // redesign (Figma 11303:174), which has no dark version to preview. Resolved
  // here because assignSurveyVariant also expires the old arm cookie.
  const [surveyVariant] = useState<SurveyVariant>(() => assignSurveyVariant());
  const surveyExposureFired = useRef(false);
  useEffect(() => {
    if (surveyExposureFired.current) return;
    surveyExposureFired.current = true;
    /**
     * Stamp the theme onto persisted survey events, so they keep carrying the
     * same `survey_variant` property they always have.
     *
     * No `trackExperimentExposure` any more. That wrote a one-per-visitor
     * `experiment_exposure` row as the denominator for a per-arm completion
     * rate, and the experiment is over: it would have gone on recording
     * exposures to a concluded test, for one arm, forever.
     */
    setSurveyVariant(surveyVariant);
  }, [surveyVariant]);

  // The email test's exposure, its per-arm denominator: once, the first time the email
  // question is on screen, which is also when the version goes onto PostHog and GA4. Still
  // sent since the test ended, with the version shown (`anonymous` for every free run), so
  // nothing analytics collects stops; readouts of the test end at EMAIL_QUESTION_TEST_END.
  const emailExposureFired = useRef(false);
  const onEmailQuestion = question?.qId === EMAIL_QID;
  useEffect(() => {
    if (!onEmailQuestion || emailExposureFired.current || payToStart) return;
    emailExposureFired.current = true;
    setEmailQuestionArm(emailArm);
    trackExperimentExposure({
      experiment: EMAIL_QUESTION_EXPERIMENT,
      variant: emailArm,
      surface: "survey_email_question",
    });
  }, [onEmailQuestion, emailArm, payToStart]);

  // Post-survey completion phase management
  // Mounting onto a finished run: a pending submission shows its retry screen. With none,
  // nothing is in flight (it landed while the reader was elsewhere), so the screens that
  // lead to the report. "processing" here waited for a submit that would never come, at
  // 95%, with no button.
  /**
   * Mounting onto a finished run whose submit was sent moments ago: the page loaded again
   * while it was in flight. In a restored tab (a reopened tab, or a phone bringing the
   * browser back) the finish's step back through history loads the survey anew, and 2 of
   * 195 finishers (1-15 Oct 2026) met "Submission Interrupted" for answers the server had
   * already saved. Sent again, it gets that submission back, so the reader carries on.
   */
  const [resumesSubmit] = useState(
    () => currentIndex >= totalQuestions && hasPendingCompletion && pendingSentMomentsAgo
  );
  const [completionPhase, setCompletionPhase] = useState<CompletionPhase>(() => {
    if (currentIndex < totalQuestions) return "processing";
    if (hasPendingCompletion) return resumesSubmit ? "processing" : "done";
    return submitStatus === "idle" ? "wizard" : "processing";
  });
  const retryRef = useRef(retryPending);
  useEffect(() => {
    retryRef.current = retryPending;
  }, [retryPending]);
  useEffect(() => {
    if (!resumesSubmit) return;
    // Not at once: a repeat that beats the original's insert meets the email cooldown
    // ("Almost There") instead of the submission it would have found.
    const timer = window.setTimeout(() => void retryRef.current(), RESUME_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [resumesSubmit]);

  // Track survey start once
  useEffect(() => {
    if (!hasTrackedStart.current) {
      hasTrackedStart.current = true;
      trackSurveyStart();

      // Server-side engine-mount ping for the daily Slack digest, for every visitor: the
      // visitor cookie, or this page's own id without it (funnelVisitorId). The funnel_event
      // PK dedupes per (visitor_id, day) so a re-mount in the same day is a no-op server-side.
      const visitorId = funnelVisitorId();
      // The landing arm is NOT sent from here: /api/funnel-event reads the same
      // cookie server-side, so it cannot be attested by a client.
      // First-touch acquisition source, so start-rate can be split by channel
      // (the visitor denominator carries it too — see proxy.ts/recordVisit.ts).
      // Best-effort: empty/unparseable stored UTM just sends no source.
      let utmSource: string | undefined;
      try {
        const rawUtm = getStoredUtm();
        if (rawUtm) {
          const parsed = JSON.parse(rawUtm) as { utm_source?: unknown };
          if (typeof parsed.utm_source === "string") {
            // Same normalizer as proxy.ts so both rows share one label format
            // (this is first-touch localStorage; the visitor row is last-touch
            // URL — per-channel start-rate is directional, not exact).
            utmSource = sanitizeUtmSource(parsed.utm_source);
          }
        }
      } catch {
        /* no usable stored UTM */
      }
      fetch("/api/funnel-event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": getCsrfToken(),
        },
        body: JSON.stringify({
          event: "survey_engine_mount",
          visitor_id: visitorId,
          ...(utmSource ? { utm_source: utmSource } : {}),
        }),
        keepalive: true,
      }).catch(() => {
        // Best-effort — failure just means the day's count is short by one.
      });
    }
  }, []);

  // Current answer — discard stale data whose type doesn't match the question
  const rawAnswer = question ? getAnswer(question.qId) : null;
  const currentAnswer = useMemo(() => {
    if (!question || rawAnswer === null || rawAnswer === undefined) return rawAnswer;
    // V6 migrated some questions from single→multiple; clear mismatched types
    if (question.answerType === "multiple" && !Array.isArray(rawAnswer)) return null;
    if (question.answerType === "scale" && typeof rawAnswer !== "number") return null;
    return rawAnswer;
  }, [question, rawAnswer]);

  // "Other" companion text
  const otherText = question ? ((getAnswer(question.qId + "_other") as string | null) ?? "") : "";

  const handleOtherTextChange = useCallback(
    (text: string) => {
      if (question) setAnswer(question.qId + "_other", text);
    },
    [question, setAnswer]
  );

  const hasAnswer = useMemo(() => {
    // Survey 2.0's details screen: Next, Enter and a swipe always go to the screen, which opens
    // the next field or says at the field what is missing (DetailsStep). How Next is drawn
    // follows its open field instead (detailsReady, canGoNext).
    if (question?.answerType === "details") return true;
    if (currentAnswer === null || currentAnswer === undefined) return false;
    if (typeof currentAnswer === "string") return currentAnswer.trim().length > 0;
    if (Array.isArray(currentAnswer)) return currentAnswer.length > 0;
    if (typeof currentAnswer === "number") return true;
    return false;
  }, [question, currentAnswer]);

  const isEmailValid = useMemo(() => {
    if (question?.inputType !== "email") return true;
    if (!currentAnswer || typeof currentAnswer !== "string") return true;
    // The server's own rule (features/survey/email.ts): an address this let through and the
    // server refused stranded the reader at the final submit.
    if (!isValidSurveyEmail(currentAnswer)) return false;
    // The email test's anonymous arm draws no confirm box.
    if (emailArm === "anonymous") return true;
    return (
      emailConfirmValue.trim().length > 0 &&
      tidySurveyEmail(emailConfirmValue).toLowerCase() ===
        tidySurveyEmail(currentAnswer).toLowerCase()
    );
  }, [question, currentAnswer, emailConfirmValue, emailArm]);

  const isSelectionCountValid = useMemo(() => {
    if (question?.answerType !== "multiple") return true;
    if (!Array.isArray(currentAnswer)) return true;
    if (typeof question.maxSelections !== "number") return true;
    return currentAnswer.length <= question.maxSelections;
  }, [question, currentAnswer]);

  // Survey 2.0's expert question: a Yes needs the number our expert calls (Mark's board turns
  // Next solid at six digits); the field under the Yes says what is missing.
  const isExpertPhoneValid = useMemo(() => {
    if (question?.qId !== EXPERT_QID || !isExpertYes(currentAnswer)) return true;
    return expertPhoneValid(otherText);
  }, [question, currentAnswer, otherText]);

  /**
   * Why the last move on was refused. "missing": the footer says what is needed. "invalid":
   * the fields say what is wrong, as you type (forceValidation). Kept apart: a tap on the
   * empty email question turned on as-you-type errors, so its first letter read as invalid.
   */
  const [blocked, setBlocked] = useState<null | "missing" | "invalid">(null);

  const { trackNavigation } = useSurveyTracking(currentIndex, hasAnswer, question);

  /** A pending Previous fallback belongs to the question it was pressed on. */
  const cancelBackFallback = useCallback(() => {
    if (backFallback.current === null) return;
    window.clearTimeout(backFallback.current);
    backFallback.current = null;
  }, []);

  /** So does an answer's pending auto-advance: any move, Previous or Pause drops it. */
  const cancelAutoAdvance = useCallback(() => {
    if (autoAdvanceTimer.current === null) return;
    clearTimeout(autoAdvanceTimer.current);
    autoAdvanceTimer.current = null;
  }, []);

  /** The statistics' seconds stop (Pause, Previous, the page going); the statistics stay. */
  const stopEchoTimer = useCallback(() => {
    if (echoTimer.current === null) return;
    clearTimeout(echoTimer.current);
    echoTimer.current = null;
    setEcho((e) => (e?.timed ? { ...e, timed: false } : e));
  }, []);

  /**
   * The statistics go with the question they were shown over: every move drops them. AP hears it
   * as the sheets' close, with how they went (`via`) and for how long; a move that names no way
   * (staging's jump menu) tells nothing, as leaving the page does.
   */
  const clearEcho = useCallback(
    (via?: EchoCloseVia) => {
      stopEchoTimer();
      echoTimedOut.current = false;
      const qId = echoRef.current;
      if (qId === null) return;
      echoRef.current = null;
      setEcho(null);
      const reward = microRewardFor(qId);
      if (via && reward) {
        trackSurveySheetClosed(
          { sheet: reward.apId, question_id: qId },
          { via, ms_open: Date.now() - echoOpenedAt.current }
        );
      }
    },
    [stopEchoTimer]
  );

  /** This run's shown sheets, read from storage once per run. */
  const shownSheets = useCallback((): Set<SurveySheetId> => {
    if (sheetsShown.current?.run !== startedAt) {
      sheetsShown.current = { run: startedAt, shown: sheetsShownFor(startedAt) };
    }
    return sheetsShown.current.shown;
  }, [startedAt]);

  /** This run's shown echoes, read from storage once per run, as the sheets are. */
  const shownEchoes = useCallback((): Set<string> => {
    if (echoesShown.current?.run !== startedAt) {
      echoesShown.current = { run: startedAt, shown: echoesShownFor(startedAt) };
    }
    return echoesShown.current.shown;
  }, [startedAt]);

  /** The question has a micro-reward still to show in this run. */
  const echoAhead = useCallback(
    (qId: string) => rewardsArm === "on" && !!microRewardFor(qId) && !shownEchoes().has(qId),
    [rewardsArm, shownEchoes]
  );

  const sheetContext = useCallback(
    (): SheetContext => ({ enabled: sheets, shown: shownSheets(), payToStart, arm: orderArm }),
    [sheets, shownSheets, payToStart, orderArm]
  );

  /** Opens a sheet over the question `qId`: once per run, and an answer's pending move goes. */
  const showSheet = useCallback(
    (id: SurveySheetId, qId: string) => {
      shownSheets().add(id);
      rememberSheetShown(startedAt, id);
      openSheetRef.current = id;
      sheetQid.current = qId;
      sheetOpenedAt.current = Date.now();
      cancelAutoAdvance();
      setOpenSheet(id);
      if (!ASKING_SHEETS.has(id) || !beforeConsent())
        trackSurveySheetShown({ sheet: id, question_id: qId });
    },
    [shownSheets, startedAt, cancelAutoAdvance, beforeConsent]
  );

  /** The sheet goes; says which it was, for the caller to carry on. */
  const closeSheet = useCallback(
    (via: SurveySheetCloseVia, extra?: { ticked?: boolean }): SurveySheetId | null => {
      const id = openSheetRef.current;
      if (!id) return null;
      openSheetRef.current = null;
      setOpenSheet(null);
      if (!ASKING_SHEETS.has(id) || !beforeConsent()) {
        trackSurveySheetClosed(
          { sheet: id, question_id: sheetQid.current },
          {
            via,
            ms_open: Date.now() - sheetOpenedAt.current,
            ...(extra?.ticked === undefined ? {} : { ticked: extra.ticked }),
          }
        );
      }
      // Mark, 13 Nov: record the State of Desire tick. Kept for this run and sent with the
      // answers, whose message in #incoming-surveys says who asked for the study.
      if (id === "desire" && extra?.ticked !== undefined) {
        rememberDesireTick(startedAt, extra.ticked);
      }
      return id;
    },
    [startedAt, beforeConsent]
  );

  // Navigation
  const goTo = useCallback(
    (index: number) => {
      if (index < 0 || index > totalQuestions) return;
      movingTo.current = index;
      cancelBackFallback();
      cancelAutoAdvance();
      clearEcho();
      setAnimKey((k) => k + 1);
      setBlocked(null);
      // Clear transient email-confirm state when leaving the email question
      const targetQuestion = orderedQuestions[index];
      if (targetQuestion?.inputType !== "email") {
        setEmailConfirmValue("");
      }
      setCurrentIndex(index);
      window.scrollTo({ top: 0, behavior: "instant" });
    },
    [
      totalQuestions,
      setCurrentIndex,
      cancelBackFallback,
      cancelAutoAdvance,
      clearEcho,
      orderedQuestions,
    ]
  );

  /**
   * The staging jump menu (SurveyJumpMenu, never on the live site) moves as goTo does, and
   * replays the sheets: this run forgets which it has seen, the miss-out sheet and the
   * micro-rewards too, so each opens again when its question is passed. A reviewer who has seen
   * one no longer needs a new run to see it again (Fatih, 15 Nov).
   */
  const jumpTo = useCallback(
    (index: number) => {
      sheetsShown.current = { run: startedAt, shown: new Set() };
      forgetSheetsShown();
      optInSheetShown.current = false;
      forgetOptInSheetShown();
      echoesShown.current = { run: startedAt, shown: new Set() };
      forgetEchoesShown();
      goTo(index);
    },
    [goTo, startedAt]
  );

  /**
   * Make the entry on screen the questions' base, pointing at `index`, unless it
   * already names that question; an earlier run's consent page there is over (left on the entry,
   * it took the next question's for its own, and Back left the survey). Done at the first move rather than on mount: React
   * runs this component's effects before SurveyPage's, so on mount the entry on screen
   * is still consent's, and stamping it turned Back from the first question into a
   * jump back to it. An entry naming ANOTHER question is out of step (another tab moved
   * the run on, or the reader jumped through the Back menu) and its base is not ours:
   * kept, it let Previous and the collapse fall through to questions long passed.
   */
  const markBase = useCallback((index: number, force = false) => {
    if (!force && window.history.state?.[QUESTION_STATE_KEY] === index) return;
    window.history.replaceState(
      {
        ...window.history.state,
        [QUESTION_STATE_KEY]: index,
        [BASE_STATE_KEY]: index,
        [CONSENT_STATE_KEY]: undefined,
      },
      ""
    );
  }, []);

  /**
   * "Sure you want to miss out?" (Mark's sheet of 10 Nov), once per run: on leaving the newsletter
   * question with a No, wherever it stands (goNext), and on Survey 2.0's details page on leaving
   * the email with its newsletter switch off (DetailsStep's onOptInOff). Says whether it opened
   * (or was open), so the move holds for it.
   */
  const offerOptInSheet = useCallback((): boolean => {
    if (optInSheetOpenRef.current) return true;
    if (optInSheetShown.current || optInSheetShownFor(startedAt)) return false;
    const optInYes = optInYesOption(optInQuestion()?.options);
    if (!optInYes) return false;
    optInSheetShown.current = true;
    rememberOptInSheetShown(startedAt);
    optInSheetYes.current = optInYes;
    optInSheetOpenRef.current = true;
    cancelAutoAdvance();
    setOptInSheetOpen(true);
    if (!beforeConsent()) trackOptInSheetShown();
    return true;
  }, [startedAt, cancelAutoAdvance, beforeConsent]);

  /**
   * Mark's micro-rewards (card "Six micro-rewards in survey"): in the half that sees them, the
   * first way on from one of six questions shows how others answered instead of moving on, once
   * per run, and moves on by itself once its seconds run out (MICRO_REWARD_HOLD_MS: 6 for a card,
   * 8 for bars). Says whether it opened, so the move holds.
   */
  const offerEcho = useCallback((): boolean => {
    if (!question || !echoAhead(question.qId)) return false;
    shownEchoes().add(question.qId);
    rememberEchoShown(startedAt, question.qId);
    cancelAutoAdvance();
    echoRef.current = question.qId;
    echoOpenedAt.current = Date.now();
    setEcho({ qId: question.qId, timed: true });
    // AP reads them as the sheets' events, under their own ids (Micro-Reward 1-6).
    const opening = microRewardFor(question.qId)!;
    trackSurveySheetShown({ sheet: opening.apId, question_id: question.qId });
    echoTimer.current = setTimeout(() => {
      echoTimer.current = null;
      echoTimedOut.current = true;
      goNextRef.current();
    }, MICRO_REWARD_HOLD_MS[opening.kind]);
    return true;
  }, [question, echoAhead, shownEchoes, startedAt, cancelAutoAdvance]);

  const goNext = useCallback(() => {
    // Finished: the same guard as goPrev. A remount onto the retry screen resets
    // hasCompleted, and ArrowRight, Enter or a left swipe there re-ran the whole
    // completion: a second survey_completed, and a new payload under this tab's session.
    if (currentIndex >= totalQuestions) return;
    // A move React has not drawn yet: this Next is the last question's (movingTo).
    if (movingTo.current !== currentIndex) return;
    // A sheet between questions is open: it has the move (its Keep going carries on). A held
    // Enter, a pending Auto-advance or a second tap on Next must not move the survey under it.
    // So is the consent page's "I agree".
    if (openSheetRef.current || consentOpenRef.current) return;
    // A tap on the blocked Next lands here now (it used to be a disabled button), so an
    // unanswered required question must stop here too, not only at the keyboard's gate.
    const missingAnswer = !!question?.required && !hasAnswer;
    if (missingAnswer || !isEmailValid || !isSelectionCountValid || !isExpertPhoneValid) {
      /**
       * A blocked Next is the only "form error" this survey can produce, and
       * until now nothing recorded it: `trackSurveyFormError` was defined in
       * features/analytics/client.ts and never called once, so the event was
       * not even in PostHog's taxonomy. Marcus asked the agents to check
       * against form errors; we were blind to them.
       *
       * PostHog only, deliberately. persistAnalyticsEvent needs
       * `window.__loveiqReportSubmissionId`, and during the survey nothing has
       * been submitted yet — there is no submission to key a row to. The daily
       * digest therefore cannot see these, and says so rather than implying it
       * looked.
       *
       * Fired per attempt, not once per question: a reader pressing Next four
       * times against the same rejection is the signal, the same way a rage
       * click is.
       */
      if (question?.qId) {
        trackSurveyFormError({
          question_id: question.qId,
          error_kind: missingAnswer
            ? "required"
            : !isEmailValid
              ? "invalid_email"
              : !isExpertPhoneValid
                ? "invalid_phone"
                : "out_of_range",
        });
      }
      setBlocked(missingAnswer ? "missing" : "invalid");
      return;
    }
    // Survey 2.0's details screen moves through its own steps first (DetailsStep), holds while
    // the miss-out sheet is up, and only goes on, to the submit below, once every one is done.
    if (question?.answerType === "details") {
      const step = detailsRef.current?.advance(getLatestAnswers());
      if (step?.kind === "blocked") {
        trackSurveyFormError({ question_id: question.qId, error_kind: "required" });
      }
      if (step?.kind !== "done") return;
    }
    // Mark's micro-rewards hold the move once on each of their questions (offerEcho). The next
    // way on, a tap or their timer, goes on from here, sheets included. Every way on lands
    // here (Next, Auto-advance, Enter, ArrowRight, a swipe), so this one check holds them all.
    // A second way on this soon after they open is the first one's double (a double tap, or a
    // tap as Auto-advance moves), not a choice to move on: as with a sheet, it changes nothing.
    if (echoRef.current) {
      if (!echoTimedOut.current && Date.now() - echoOpenedAt.current < OPEN_GUARD_MS) return;
      clearEcho(echoTimedOut.current ? "timer" : "keep_going");
    } else if (offerEcho()) return;
    // A sheet after this question (Mark's placements, features/survey/surveySheets.ts) holds
    // the move, once per run. Every way on lands here (Next, Auto-advance, Enter, ArrowRight,
    // a swipe), so this one check holds them all.
    const sheetAfter = sheetAfterQuestion(
      question?.qId,
      currentIndex,
      totalQuestions,
      sheetContext()
    );
    if (sheetAfter && question) {
      showSheet(sheetAfter, question.qId);
      return;
    }
    // A No on the newsletter question opens "Sure you want to miss out?" (Mark, 10 Nov) instead
    // of moving on, once per run (offerOptInSheet), wherever the question stands: last in the
    // classic survey and in version B of Survey 2.0's last questions, before the name in version
    // A. Every way off the question lands here (Next, Auto-advance, Enter, ArrowRight, a swipe),
    // so this one check holds them all, while the sheet is up too (offerOptInSheet answers that it
    // is open). The answer is read from getLatestAnswers() for the same reason the submit is.
    if (
      shouldOfferOptInSheet(question?.qId, getLatestAnswers()[OPT_IN_QID], false) &&
      offerOptInSheet()
    ) {
      return;
    }
    // With no wizard before the questions, the consent page comes once they have asked the name
    // (Mark, 30 Dec 2026), and never later than the last of them: nothing is sent without it.
    // "I agree" is this Next again, every check above included.
    const asksName = question?.qId === NAME_QID || question?.answerType === "details";
    if (beforeConsent() && (asksName || currentIndex >= totalQuestions - 1)) {
      cancelAutoAdvance();
      markBase(currentIndex);
      if (!window.history.state?.[CONSENT_STATE_KEY]) {
        window.history.pushState({ ...window.history.state, [CONSENT_STATE_KEY]: true }, "");
      }
      consentOpenRef.current = true;
      setConsentOpen(true);
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (currentIndex >= totalQuestions - 1) {
      if (hasCompleted.current) return;
      hasCompleted.current = true;
      trackNavigation("complete");
      const duration = Date.now() - new Date(startedAt).getTime();
      /**
       * Reported here, once. A second emitter used to live in
       * `useSubmitSurvey` — see the note there — which double-counted every
       * completion. This path is the one that survives because it reaches GA4
       * as well as PostHog.
       */
      trackSurveyComplete(duration, totalQuestions);
      // `getLatestAnswers()`, never the `answers` closure: on the last question the
      // answer and this submit are two clicks apart, and the closure can predate the
      // first of them. See the note in useSurveyState.
      const latest = getLatestAnswers();
      // A Yes given once the sheet has been shown, in it or on the question after closing
      // it (also after a reload: optInSheetShownFor), is filed under the sheet's consent
      // version (server.ts): that reader saw the question's words and the sheet's.
      const viaSheet =
        isOptInYes(latest[OPT_IN_QID]) &&
        (optInSheetShown.current || optInSheetShownFor(startedAt));
      const desireTicked = desireTickedFor(startedAt);
      submitSurvey(
        latest,
        startedAt,
        utmTracker,
        viaSheet || desireTicked || detailsArm
          ? {
              ...(viaSheet ? { marketingOptInVia: "sheet" as const } : {}),
              ...(desireTicked ? { stateOfDesireTicked: true } : {}),
              // The run's version of the last questions: its answers can't show it (server.ts).
              ...(detailsArm ? { detailsArm } : {}),
            }
          : undefined
      );
      goTo(totalQuestions); // one past the end → triggers completion
      // Collapse the question entries back onto their base, so Back after submitting
      // never meets dozens of ignored entries (the listener ignores pops once
      // hasCompleted is set; the move to the report then drops the entries above).
      // Only entries this engine stacked, and never further than the browser holds:
      // Chromium and Firefox keep 50, so a full run has already lost its base and first
      // questions, and this lands on the oldest entry left, where Back has nowhere
      // further to go. A go() past the first entry would do nothing at all.
      const above = Math.min(entriesAboveBase(currentIndex), window.history.length - 1);
      if (above > 0) window.history.go(-above);
      return;
    }
    savePartial();
    trackNavigation("forward");
    if (question) {
      trackSurveyAnswer(question.qId, question.chapter);
      trackSurveyProgress(question.qId, currentIndex + 1, totalQuestions);
    }
    // Its own history entry, so the phone's Back returns here. See the popstate effect.
    markBase(currentIndex);
    // Every entry carries its base, so the stack is readable after a remount (back to
    // consent and forward again) when nothing in memory survived. The consent page's becomes the
    // next question's: left under it, the next question's first Back would do nothing.
    const { [CONSENT_STATE_KEY]: overConsent, ...entry } = window.history.state ?? {};
    window.history[overConsent ? "replaceState" : "pushState"](
      { ...entry, [QUESTION_STATE_KEY]: currentIndex + 1 },
      ""
    );
    goTo(currentIndex + 1);
    // A sheet before the next question rises over it as it arrives, in the same render.
    const next = orderedQuestions[currentIndex + 1];
    const sheetBefore = sheetBeforeQuestion(next?.qId, currentIndex + 1, sheetContext());
    if (sheetBefore && next) showSheet(sheetBefore, next.qId);
  }, [
    currentIndex,
    totalQuestions,
    startedAt,
    question,
    goTo,
    orderedQuestions,
    sheetContext,
    showSheet,
    submitSurvey,
    // `answers` is deliberately NOT a dependency. Nothing in this callback reads it any
    // more: the submit reads getLatestAnswers(), so a Next pressed before React has
    // committed the last answer still sends it.
    getLatestAnswers,
    trackNavigation,
    hasAnswer,
    isEmailValid,
    isSelectionCountValid,
    isExpertPhoneValid,
    utmTracker,
    savePartial,
    markBase,
    offerOptInSheet,
    detailsArm,
    offerEcho,
    clearEcho,
    beforeConsent,
    cancelAutoAdvance,
  ]);

  /**
   * The latest Next, for Auto-advance's move. Scheduled by the answer's own change, its
   * callback predates the render that holds the answer: in production that once filed the
   * last question without its answer (e2e/survey-last-answer.spec.ts). The submit reads
   * getLatestAnswers() anyway; this keeps everything else the move reads current too.
   */
  useEffect(() => {
    goNextRef.current = goNext;
  }, [goNext]);

  const handleLateAgree = useCallback(() => {
    recordSurveyConsent();
    closeConsent();
    goNextRef.current();
  }, [closeConsent]);

  const goPrev = useCallback(() => {
    // Finished: the screens after submitting are not questions. ArrowLeft and a right swipe
    // reach this through window listeners on them too, and reopened the last question under
    // the finished run's session id, saving its answers again; a reload then read them as a
    // new run (#393) and Next filed the same answers as a second submission.
    if (currentIndex >= totalQuestions) return;
    // A sheet covers Previous; ArrowLeft and a right swipe are its, not the question's.
    if (openSheetRef.current) return;
    cancelAutoAdvance();
    // The statistics go at once, before the browser's Back arrives: their seconds would move
    // the screen on under it, and AP hears that Previous left them, not the phone's Back.
    clearEcho("previous");
    const moveWithoutHistory = () => {
      trackNavigation("back");
      if (currentIndex > 0) markBase(currentIndex - 1, true);
      goTo(currentIndex - 1);
    };
    if (entriesAboveBase(currentIndex) > 0) {
      // A second tap before the first popstate must not leave the first tap's fallback
      // armed: it would fire later with a stale index and move the screen forward.
      cancelBackFallback();
      window.history.back(); // the popstate effect shows the previous question
      // The browser keeps 50 entries, so deep into a run the one below may be gone and
      // back() does nothing. No popstate soon after means exactly that: move anyway.
      backFallback.current = window.setTimeout(() => {
        backFallback.current = null;
        moveWithoutHistory();
      }, 500);
      return;
    }
    moveWithoutHistory();
  }, [
    currentIndex,
    totalQuestions,
    goTo,
    trackNavigation,
    markBase,
    cancelBackFallback,
    cancelAutoAdvance,
    clearEcho,
  ]);

  /**
   * The phone's Back goes to the previous question, and Forward to the next.
   *
   * The questions used to share ONE history entry, so Back left them: it showed the
   * 18+ consent screen with both boxes unticked, which reads as "the survey reset",
   * and a couple more presses reached the homepage. 30 Sep–4 Oct, 20 readers landed
   * on the homepage mid-survey that way (8 past question 40) and 19 never answered
   * again; the recording watchers flagged it 26 times as "sent back to the start".
   *
   * So the history mirrors the questions: every forward move pushes an entry, every
   * backward move pops one, and the entry the questions opened on (the base) holds
   * the question on screen whenever nothing sits above it. A pop past the base is
   * SurveyPage's, as before: Back from the first question still reaches consent.
   */
  const navigateFromHistory = useRef<(index: number, onConsent: boolean) => void>(() => {});
  // What a Next press would accept here: the button's rule and goNext's own checks.
  const mayMoveOn =
    (hasAnswer || !question?.required) &&
    isEmailValid &&
    isSelectionCountValid &&
    isExpertPhoneValid;
  const answerMissing = !!question?.required && !hasAnswer;
  useEffect(() => {
    navigateFromHistory.current = (index: number, onConsent: boolean) => {
      // Finished, including a run restored onto its completion screen (hasCompleted is
      // only set by submitting in this mount): the same guard as goPrev, see #393.
      if (currentIndex >= totalQuestions) return;
      if (index === currentIndex) {
        // Back from the consent page to its question, or Forward onto it again, which is a Next:
        // refused, the history steps back as below.
        if (!onConsent) closeConsent();
        else if (beforeConsent()) {
          goNextRef.current();
          if (!consentOpenRef.current) window.history.back();
        }
        return;
      }
      // Forward is a Next, so Next's checks apply, one question at a time. Without
      // them, Back to the email question, an edit and Forward submitted an address
      // nobody had confirmed; and a jump over several entries (the browser's history
      // list) would skip the checks of every question edited since. Refused, the
      // history steps back ONE entry and this runs again where it lands: entries can
      // skip question numbers once a run was re-based (another tab moved it on), so a
      // go() by the question gap could overshoot. A refused jump therefore ends one
      // question on, if this one passes, or back on this one.
      if (index > currentIndex && (index > currentIndex + 1 || onConsent || !mayMoveOn)) {
        setBlocked(answerMissing ? "missing" : "invalid");
        window.history.back();
        return;
      }
      // Back while paused goes back a question like any other Back, and the dialog
      // closes with it instead of promising "where you left off" over another question.
      setShowPauseModal(false);
      // The opt-in's sheet too: it goes with the question it was asked over.
      if (optInSheetOpenRef.current) {
        closeOptInSheet({ outcome: "dismissed", via: "back" });
      }
      // A sheet between questions goes with the question it was shown over.
      closeSheet("back");
      closeConsent();
      // So do the statistics. A Forward can't meet them: it needs an entry this question pushed,
      // so it was left once, and its statistics with it.
      clearEcho("back");
      trackNavigation(index < currentIndex ? "back" : "forward");
      goTo(index);
    };
  }, [
    currentIndex,
    totalQuestions,
    goTo,
    trackNavigation,
    mayMoveOn,
    answerMissing,
    closeOptInSheet,
    closeSheet,
    clearEcho,
    beforeConsent,
    closeConsent,
  ]);

  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      cancelBackFallback();
      const entry = e.state as Record<string, unknown> | null;
      const index = entry?.[QUESTION_STATE_KEY];
      if (typeof index !== "number") return; // consent or a slide: SurveyPage's
      if (hasCompleted.current) return; // after submitting these are not questions
      navigateFromHistory.current(index, entry?.[CONSENT_STATE_KEY] === true);
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      cancelBackFallback();
    };
  }, [cancelBackFallback]);

  /**
   * Pause (SurveyControls): the draft goes to the server, and a dialog says the run is
   * saved, with "Continue where I left off" and "Go back to main page" (the page a
   * pay-to-start buyer paid on, else the homepage). Back from Marcus's review of 20.10.
   */
  const pauseRun = useCallback(() => {
    cancelBackFallback(); // it would move the question under the dialog
    cancelAutoAdvance();
    // The statistics stay under the dialog, and wait: after Continue, Next moves on from them.
    stopEchoTimer();
    savePartial();
    trackNavigation("abandon");
    if (question) {
      trackSurveyPause(question.qId, Math.round((currentIndex / totalQuestions) * 100));
    }
    setShowPauseModal(true);
  }, [
    question,
    currentIndex,
    totalQuestions,
    trackNavigation,
    savePartial,
    cancelBackFallback,
    cancelAutoAdvance,
    stopEchoTimer,
  ]);
  const handlePause = useCallback(() => {
    if (openSheetRef.current) return; // the sheet covers the question's Pause
    pauseRun();
  }, [pauseRun]);
  // The upsell's own Pause: the dialog opens over the screen, which stays open under it, and no
  // close is sent. "Continue where I left off" is the screen again; leaving from the dialog
  // leaves the sheet open, which AP counts as a bounce, as it does any reader who goes from it.
  const handleSheetPause = pauseRun;

  const handleResumeFromPause = useCallback(() => {
    setShowPauseModal(false);
  }, []);

  const handleExitFromPause = useCallback(() => {
    setShowPauseModal(false);
    onExit();
  }, [onExit]);

  // "Yes, I want to keep learning": the answer becomes the opt-in's own Yes, word for word
  // (submit_survey matches the option text), through setAnswer so the submit reads it at
  // once, and the run is submitted as Next would. Then filed with the sheet's version.
  /**
   * On from the miss-out sheet, as Next would: the submit where the newsletter question is last
   * (the classic survey, version B of Survey 2.0's last questions), the name in version A, and on
   * today's details page, where the sheet opens on leaving the email, the country.
   */
  const carryOnFromOptInSheet = useCallback(() => {
    goNextRef.current();
  }, []);

  const handleOptInSheetYes = useCallback(() => {
    closeOptInSheet({ outcome: "yes" });
    const yes = optInSheetYes.current;
    if (yes) setAnswer(OPT_IN_QID, yes);
    carryOnFromOptInSheet();
  }, [closeOptInSheet, setAnswer, carryOnFromOptInSheet]);

  // "Not now": the No stands and the survey goes on, one tap, as Next would.
  const handleOptInSheetNotNow = useCallback(() => {
    closeOptInSheet({ outcome: "not_now" });
    carryOnFromOptInSheet();
  }, [closeOptInSheet, carryOnFromOptInSheet]);

  // Closed without a choice (outside, Esc, a swipe down): back on the question, the No
  // still picked. It has been shown, so the next Next goes on without it.
  const handleOptInSheetDismiss = useCallback(
    (via: OptInSheetDismissVia) => {
      closeOptInSheet({ outcome: "dismissed", via });
    },
    [closeOptInSheet]
  );

  // A sheet between questions: Keep going (and the map's Next) closes it and the survey
  // carries on. One shown before a question leaves the reader on that question to answer it.
  // Which it was is this run's order's: classic shows the expert's before 01005, Survey 2.0
  // after 03012 (placementFor).
  const sheetWasBefore = useCallback(
    (id: SurveySheetId) => placementFor(surveySheetDef(id), orderArm).kind === "before",
    [orderArm]
  );
  const handleSheetKeepGoing = useCallback(
    (extra?: { ticked?: boolean }) => {
      const id = closeSheet("keep_going", extra);
      if (id && !sheetWasBefore(id)) goNextRef.current();
    },
    [closeSheet, sheetWasBefore]
  );

  // Closed without the button (the scrim, Esc, a swipe down). These sheets ask nothing, so it
  // carries on as Keep going does.
  const handleSheetDismiss = useCallback(
    (via: SheetDismissVia, extra?: { ticked?: boolean }) => {
      const id = closeSheet(via, extra);
      if (id && !sheetWasBefore(id)) goNextRef.current();
    },
    [closeSheet, sheetWasBefore]
  );

  // The map's Previous (and its Esc): back to the question on screen, which can still change.
  const handleSheetPrevious = useCallback(() => {
    closeSheet("previous");
  }, [closeSheet]);

  // Handle answer change. With Auto-advance on (off by default, SurveyControls), a single
  // choice, a scale point or a country moves on by itself a moment later. Never a
  // multiple choice or an open answer, where the reader is not done yet.
  const handleChange = useCallback(
    (value: AnswerValue) => {
      if (!question) return;
      // The answers are locked while the statistics show: a tap would change the answer they
      // were picked by, and with Auto-advance on start a second move.
      if (echoRef.current) return;
      setAnswer(question.qId, value);
      // New areas on Survey 2.0's first 16016 screen: topics outside them are dropped, so the
      // topics answer only ever holds what its screen can show.
      if (question.qId === SURVEY_2_AREAS_QID) {
        const topics = getLatestAnswers()[TOPICS_QID];
        if (Array.isArray(topics)) {
          const areas = Array.isArray(value) ? value.map(String) : [];
          const kept = pruneTopics(topics.map(String), areas);
          if (kept.length !== topics.length) setAnswer(TOPICS_QID, kept);
        }
      }

      cancelAutoAdvance();
      if (
        !autoAdvance ||
        (question.answerType !== "single" &&
          question.answerType !== "scale" &&
          question.answerType !== "country")
      ) {
        return;
      }
      // "Other" waits for its text; a cleared country is no answer.
      // No auto-advance onto a text box still to fill: "Other", or the number under a Yes on
      // Survey 2.0's expert question.
      if (
        value === "" ||
        (question.answerType === "single" &&
          (/^other\b/i.test(String(value)) || (question.qId === EXPERT_QID && isExpertYes(value))))
      ) {
        return;
      }
      // Before a micro-reward it waits about a second (Mark's plan board), so the tap shows
      // before the statistics do.
      autoAdvanceTimer.current = setTimeout(
        () => {
          autoAdvanceTimer.current = null;
          goNextRef.current();
        },
        echoAhead(question.qId) ? MICRO_REWARD_AUTO_ADVANCE_MS : 350
      );
    },
    [question, setAnswer, getLatestAnswers, autoAdvance, cancelAutoAdvance, echoAhead]
  );

  // Once the last question is answered there is nothing to navigate: the processing
  // screen, the pre-report wizard and the confirmation own the keys and the swipes. Left
  // live, these handlers swallowed the wizard's ArrowRight and Enter and took ArrowLeft
  // or a back swipe to the last question, whose Next does nothing once the survey is
  // submitted (final review, 30.09).
  const surveyOver = currentIndex >= totalQuestions;

  // Keyboard navigation
  useEffect(() => {
    if (surveyOver) return;
    const handleKey = (e: KeyboardEvent) => {
      // The dialog, or the consent page, has the keyboard.
      if (showPauseModal || optInSheetOpen || openSheet || consentOpen) return;
      // A key held down repeats, and past the micro-rewards' statistics it would skip them
      // unread. Before the focused-control check below: on a focused Next the browser makes each
      // repeat a press of its own, unless the repeat is cancelled.
      if (e.repeat && echoRef.current && (e.key === "Enter" || e.key === "ArrowRight")) {
        e.preventDefault();
        return;
      }
      // Enter on a focused control is that control's own press: a scale point, an
      // option, Previous/Next, a guidance row. Taking it here moved the survey on AND
      // cancelled the press, so a changed answer was never saved, and Enter on Next
      // moved twice. Enter anywhere else (a text box, the page) still means next.
      //
      // Except on the answer already chosen. A click leaves focus on the answer, so
      // after clicking one on a desktop Enter pressed it again (a ticked box came
      // unticked) and never moved on (Marcus, 20.10: Enter should save the answer
      // and go to the next question). Pressing it again changes nothing worth
      // keeping, so there Enter is next; the answer is already saved.
      const control =
        e.key === "Enter" && e.target instanceof Element ? e.target.closest("button, a") : null;
      if (control && !isChosenAnswer(control, bodyRef.current)) return;
      // In a text field the arrows move the caret. They used to change the question,
      // so fixing a typo in your email threw you back to the question before it.
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && isTextEntry(e.target)) return;
      if (e.key === "ArrowRight" || e.key === "Enter") {
        if (hasAnswer || !question?.required) {
          e.preventDefault();
          goNext();
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    hasAnswer,
    question,
    goNext,
    goPrev,
    surveyOver,
    showPauseModal,
    optInSheetOpen,
    openSheet,
    consentOpen,
  ]);

  // Touch swipe — only trigger on primarily horizontal gestures
  useEffect(() => {
    if (surveyOver) return;
    const clearSwipe = () => {
      touchStartX.current = null;
      touchStartY.current = null;
    };
    const handleTouchStart = (e: TouchEvent) => {
      // A drag that starts on the scale (it looks like a slider) or in a text box (moving
      // the caret, selecting text) is not a swipe between questions; it changed the
      // question under the reader. Nor is a pinch (the finger it lifts first was measured
      // from the other finger's start), or a drag across a zoomed-in page, which is a
      // reader moving around the question to read it.
      if (
        e.touches.length !== 1 ||
        (window.visualViewport?.scale ?? 1) > 1.01 ||
        (e.target as Element | null)?.closest?.(NO_SWIPE)
      ) {
        clearSwipe();
        return;
      }
      touchStartX.current = e.touches[0]!.clientX;
      touchStartY.current = e.touches[0]!.clientY;
    };
    const handleTouchEnd = (e: TouchEvent) => {
      // A finger still down: the end of one finger of a pinch.
      if (e.touches.length > 0) {
        clearSwipe();
        return;
      }
      if (touchStartX.current === null || touchStartY.current === null) return;
      if (showPauseModal || optInSheetOpen || openSheet || consentOpen) {
        // A swipe on the dialog is not a question move.
        clearSwipe();
        return;
      }
      const diffX = e.changedTouches[0]!.clientX - touchStartX.current;
      const diffY = e.changedTouches[0]!.clientY - touchStartY.current;
      clearSwipe();
      if (Math.abs(diffX) < 50) return;
      // Ignore if gesture is more vertical than horizontal (prevents false triggers on scroll)
      if (Math.abs(diffY) >= Math.abs(diffX)) return;
      if (diffX < 0 && (hasAnswer || !question?.required)) goNext();
      if (diffX > 0) goPrev();
    };
    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchend", handleTouchEnd);
    };
  }, [
    hasAnswer,
    question,
    goNext,
    goPrev,
    surveyOver,
    showPauseModal,
    optInSheetOpen,
    openSheet,
    consentOpen,
  ]);

  // An answer's pending move goes with the screen.
  useEffect(() => cancelAutoAdvance, [cancelAutoAdvance]);
  // So do the statistics' seconds.
  useEffect(() => stopEchoTimer, [stopEchoTimer]);

  // The country search opens a list under its box, which a phone keyboard would cover
  // if the question sat lower: that one stays at the top on a phone.
  const holdAtTop = question?.answerType === "country";

  // No dead space. From 640px the card hugs its content and sits a little above the
  // middle of the window; on a phone the question sits a little above the middle of
  // the room left over the pinned buttons. Placed once as each question opens, then
  // held: picking an answer or opening a row grows it downward instead of moving what
  // was just pressed, and too tall to fit just starts at the top. Written to the
  // elements directly, so placing costs no re-render.
  useLayoutEffect(() => {
    let placedWidth = -1;
    const place = () => {
      const wrap = cardWrapRef.current;
      const card = cardRef.current;
      const body = bodyRef.current;
      const foot = footerRef.current;
      if (!wrap || !card || !body || !foot) return;
      placedWidth = window.innerWidth;
      const banner =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--liq-consent-h")
        ) || 0;
      const room = window.innerHeight - banner;
      const wide =
        typeof window.matchMedia === "function" && window.matchMedia("(min-width: 640px)").matches;
      wrap.style.paddingTop = "";
      body.style.paddingTop = "";
      if (wide) {
        const free = room - card.offsetHeight;
        wrap.style.paddingTop = `${Math.max(24, Math.floor(free * 0.4))}px`;
        return;
      }
      if (holdAtTop) return;
      const first = body.firstElementChild;
      const last = body.lastElementChild;
      if (!first || !last) return;
      const content = last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
      const top = parseFloat(getComputedStyle(body).paddingTop) || 0;
      // 24px always kept between the content and the buttons.
      const free = room - foot.offsetHeight - top - content - 24;
      if (free > 0) body.style.paddingTop = `${top + Math.floor(free * 0.4)}px`;
    };
    // A phone's toolbar sliding away on scroll is a height-only resize: re-placing on
    // it would shift the question under the reader's thumb. Re-place on width only.
    const onResize = () => {
      if (window.innerWidth !== placedWidth) place();
    };
    place();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // Under the consent page the question measures nothing, so it is placed again after it.
  }, [currentIndex, totalQuestions, holdAtTop, consentOpen]);

  // Hairline over the sticky footer only while it floats over the card's content.
  useEffect(() => {
    const end = cardEndRef.current;
    if (!end || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setFooterFloating(entry ? !entry.isIntersecting : false),
      // A few px of slack: a card ending exactly on the viewport edge is not floating.
      { rootMargin: "0px 0px 4px 0px" }
    );
    io.observe(end);
    return () => io.disconnect();
  }, [currentIndex, totalQuestions]);

  // Survey complete — phase-based rendering
  const handleRetry = useCallback(async () => {
    setCompletionPhase("processing");
    await retryPending();
  }, [retryPending]);

  // The server refused the email (an old page, or a rule that changed): back to that
  // question with every other answer kept, where only Start Over was on offer.
  const handleFixEmail = useCallback(() => {
    // Survey 2.0 asks the email on its details screen, which then opens on it.
    const emailIndex = orderedQuestions.findIndex(
      (q) => q.inputType === "email" || q.answerType === "details"
    );
    if (emailIndex < 0) return;
    if (orderedQuestions[emailIndex]!.answerType === "details") setDetailsFocus("email");
    clearPendingCompletion();
    hasCompleted.current = false;
    setCompletionPhase("processing");
    goTo(emailIndex);
  }, [orderedQuestions, clearPendingCompletion, goTo]);

  if (!question || currentIndex >= totalQuestions) {
    // Processing sequence phase (5 animated steps)
    if (completionPhase === "processing") {
      return (
        <ProcessingSequence
          submitDone={submitStatus === "success" || submitStatus === "error"}
          onComplete={() => {
            if (submitStatus === "error") {
              setCompletionPhase("done");
            } else {
              setCompletionPhase("wizard");
            }
          }}
        />
      );
    }

    // Pre-report wizard phase
    if (completionPhase === "wizard") {
      return (
        <PreReportWizard
          // Paid before the survey: the offer's wizard, four slides for the full report and
          // five, with the map, for the initial one (wizardContent.ts). The stored one covers
          // a reload mid-wizard, when this run's reply is gone.
          variant={paidWizard ?? paidWizardRemembered() ?? "standard"}
          // The EUR 1.99 gate will stop this reader: the map names its price.
          gatePriceCents={gatePriceCents ?? gatePriceRemembered()}
          // Mark's new page will show their archetype: the map names that offer.
          mapOffer={offerForGateArm(gateArm ?? gateArmRemembered())}
          onComplete={() => onComplete(reportToken ?? completedReportToken())}
        />
      );
    }

    // Error confirmation only
    return (
      <SurveyConfirmation
        status={submitStatus === "idle" && hasPendingCompletion ? "error" : submitStatus}
        onExit={onExit}
        errorKind={submitErrorKind}
        onRetry={handleRetry}
        onFixEmail={handleFixEmail}
        onStartOver={onStartOver}
      />
    );
  }
  // The details screen's Next is drawn ready once its open field is filled; tapped before that,
  // it still goes to the screen, which says what is missing at the field.
  const canGoNext =
    question.answerType === "details"
      ? detailsReady
      : (hasAnswer && isEmailValid && isSelectionCountValid && isExpertPhoneValid) ||
        !question.required;
  /**
   * Question 1 of the version with no wizard: the first thing of ours these readers see, with the
   * cookie box still up. It has our logo, their way to the site, and on a phone Next waits under
   * the box until it has something to do: pinned above it, it covered the answers (390x664).
   */
  const opensTheVisit = asksConsent && currentIndex === 0;
  // Only for an answer that is missing: a wrong one (an email, too many picks) is already
  // explained at the field.
  const blockedHint =
    blocked === "missing" && !hasAnswer ? "Answer this question to continue." : null;
  // Mark's micro-rewards on this question: Echo A's sentence for the answer given, or Echo B's
  // shares for the answers, while the statistics show.
  const reward = echo?.qId === question.qId ? microRewardFor(echo.qId) : undefined;
  const echoLine =
    reward?.kind === "card" && typeof currentAnswer === "number"
      ? reward.lines[echoBand(currentAnswer)]
      : null;
  const echoShares = reward?.kind === "bars" ? reward.shares : undefined;
  // What a screen reader hears: Echo A's sentence, or Echo B's line and each answer's share, on
  // the words shown, in their order.
  const echoSpoken = echoLine
    ? echoLineText(echoLine)
    : echoShares
      ? [
          `${BARS_HEADING_TEXT}.`,
          ...question.options
            .filter((option) => echoShares[option] !== undefined)
            .map(
              (option) => `${question.optionLabels?.[option] ?? option}: ${echoShares[option]}%.`
            ),
        ].join(" ")
      : "";

  return (
    // The question screen, Figma 11303:174 (ready for dev 2026-10-06): one card holding
    // the question, then one footer row with Previous, the progress strip and Next. The
    // theme provider stays for the components that still read it; it is always "white".
    <SurveyThemeProvider variant={surveyVariant}>
      {/* NOTE: the survey root is deliberately NOT masked from session replay
          (owner decision, 2026-08-10) — this reverses audit finding L8. It
          previously carried data-clarity-mask (and data-hj-suppress before
          that), which stopped the recorder capturing question text, choice
          labels and selection state. Without it, Clarity recordings can
          reconstruct a visitor's Article-9 answers, and those recordings sit
          with Microsoft as an independent controller (30-day retention, no
          per-user deletion). Documented in docs/compliance/DPIA.md §6.

          To restore the protection, put data-clarity-mask="true" back on the
          <main> below — that single attribute is the whole control. It is there, with PostHog's
          ph-no-capture, in the version that asks for the consent after the name, until they agree:
          no recorder runs on them, and this covers the moment before it stops. */}
      {consentOpen ? lateConsent?.(handleLateAgree) : null}
      <main
        id="main-content"
        className={`relative flex min-h-dvh flex-col bg-white ${unagreed ? "ph-no-capture" : ""}`}
        // pinch-zoom too: pan-y alone turned off zooming on the whole survey. Under the consent
        // page the question is hidden rather than gone, so Back finds it as it was; inline, as
        // `hidden` loses to `flex`.
        style={{
          touchAction: "pan-y pinch-zoom",
          ...(consentOpen ? { display: "none" } : null),
        }}
        data-survey-theme={surveyVariant}
        data-clarity-mask={unagreed || undefined}
      >
        {/* Background gradient blurs */}
        <div className="pointer-events-none fixed inset-0 overflow-hidden">
          <div className="absolute -left-40 -top-40 h-[500px] w-[500px] rounded-full bg-[rgba(167,139,250,0.10)] blur-[120px]" />
          <div className="absolute -bottom-40 -right-40 h-[500px] w-[500px] rounded-full bg-[rgba(254,104,57,0.08)] blur-[120px]" />
        </div>

        {/* Phones: the card is the screen. From 640px: a 720px card with a border. */}
        <div
          ref={cardWrapRef}
          className="relative z-10 mx-auto flex w-full max-w-[768px] flex-1 flex-col sm:flex-none sm:px-6 sm:pb-6"
        >
          {/* Figma draws its 1px strokes INSIDE a frame; a CSS border adds 1px. So
              every bordered box here sits 1px in from the frame's padding (36 → 35). */}
          <section
            ref={cardRef}
            aria-label={`Question ${currentIndex + 1} of ${totalQuestions}`}
            className="relative flex flex-1 flex-col bg-white sm:rounded-[22px] sm:border sm:border-[rgba(22,16,33,0.09)]"
          >
            {/* Read out each new question: focus stays on Next, so a screen reader said
                nothing when the question changed. */}
            <p className="sr-only" aria-live="polite">
              {`Question ${currentIndex + 1} of ${totalQuestions}: ${question.question}`}
            </p>
            {/* And the statistics as they show: a region already in the page is read out when
                its words change; one added with them often is not. */}
            <p className="sr-only" aria-live="polite">
              {echoSpoken}
            </p>
            {/* Auto-advance and Pause, top right as the old header had them (Marcus,
                20.10). Inside the card, so placing the card counts them. */}
            <div className="px-[18.4px] pt-3 sm:px-[35px] sm:pt-[22px]">
              <SurveyControls
                onPause={handlePause}
                autoAdvance={autoAdvance}
                onToggleAutoAdvance={toggleAutoAdvance}
                logo={
                  opensTheVisit ? (
                    // A full page load and 44px high to tap, as on the wizard's cards (SurveyGuide).
                    <a
                      href={SKIPPED_WAY_BACK}
                      className="relative mr-auto rounded-sm py-1.5 after:absolute after:inset-x-0 after:-inset-y-1 focus-visible-ring"
                    >
                      <LoveIQWordmark loveClassName="text-[#161021]" />
                    </a>
                  ) : undefined
                }
              />
            </div>
            {/* Staging, previews and dev only (Mark, 30.09): jump straight to any question.
                Inside the card, so placing the card counts it. */}
            {isNonProdDeploy() ? (
              <div className="px-[18.4px] pt-3 sm:px-[35px]">
                <SurveyJumpMenu
                  questions={orderedQuestions}
                  currentIndex={currentIndex}
                  onJump={jumpTo}
                />
              </div>
            ) : null}
            {/* Fill `backwards`, not `both`: a transform left in place after the
                entrance would trap the country dropdown under the sticky footer. */}
            <div
              key={animKey}
              ref={bodyRef}
              className="flex flex-1 flex-col gap-5 px-[18.4px] pb-3 pt-[22.4px] motion-safe:animate-[survey-fade-up_0.4s_cubic-bezier(0.16,1,0.3,1)_backwards] sm:px-[35px] sm:pt-[33px]"
            >
              {question.answerType === "open" && (
                <OpenResponseQuestion
                  question={question}
                  value={currentAnswer as string | null}
                  onChange={handleChange}
                  forceValidation={blocked === "invalid"}
                  confirmValue={emailConfirmValue}
                  onConfirmChange={setEmailConfirmValue}
                  emailArm={emailArm}
                  underline={orderArm === SURVEY_2_ARM && question.qId === NAME_QID}
                />
              )}
              {question.answerType === "scale" && (
                <ScaleQuestion
                  question={question}
                  value={currentAnswer as number | null}
                  onChange={handleChange}
                  locked={!!echo}
                />
              )}
              {question.answerType === "single" && (
                <SingleChoiceQuestion
                  question={question}
                  value={currentAnswer as string | null}
                  onChange={handleChange}
                  otherText={otherText}
                  onOtherTextChange={handleOtherTextChange}
                  forceValidation={blocked === "invalid"}
                  shares={echoShares}
                  locked={!!echo}
                />
              )}
              {question.answerType === "multiple" && (
                <MultipleChoiceQuestion
                  question={question}
                  value={currentAnswer as string[] | null}
                  onChange={handleChange}
                  otherText={otherText}
                  onOtherTextChange={handleOtherTextChange}
                  forceValidation={blocked === "invalid"}
                />
              )}
              {question.answerType === "country" && (
                <CountryQuestion
                  question={question}
                  value={currentAnswer as string | null}
                  onChange={handleChange}
                />
              )}
              {question.answerType === "details" && (
                <DetailsStep
                  ref={detailsRef}
                  answers={answers}
                  onAnswer={setAnswer}
                  onOptInOff={offerOptInSheet}
                  optInOptions={optInQuestion()?.options ?? []}
                  focusField={detailsFocus}
                  onReadyChange={setDetailsReady}
                  layout={detailsLayout(question.qId)}
                />
              )}

              {echoLine ? <EchoCard line={echoLine} /> : null}

              <GuidancePanel question={question} />
            </div>

            {/* The footer row (Previous, the progress strip, Next) stays on screen while
                a long question scrolls (above the cookie banner while it is up). Not in
                a window 500px tall or less (a landscape phone, a short desktop window),
                where it would cover a third to half of it: there it follows the
                question and the page scrolls to it. The row draws its own hairline, so
                floating adds only the soft shadow. */}
            <div
              ref={footerRef}
              data-survey-footer
              className={`sticky bottom-[var(--liq-consent-h,0px)] ${echo ? "z-40" : "z-20"} bg-white transition-shadow duration-200 sm:rounded-b-[21px] [@media(max-height:500px)]:static ${
                footerFloating ? "shadow-[0_-12px_24px_-16px_rgba(22,16,33,0.2)]" : ""
              } ${opensTheVisit && !hasAnswer && !blockedHint ? "max-sm:bottom-0" : ""}`}
            >
              {/* While a statistic shows, this footer rises over EchoSpotlight's grey and greys
                  itself in the same colour, under Next (z-[2] in SurveyNav): Next stays lit. */}
              {echo ? (
                <span
                  aria-hidden="true"
                  data-echo-footer-scrim=""
                  className="pointer-events-none absolute inset-0 z-[1] bg-[rgba(22,16,33,0.38)] motion-safe:animate-[survey-fade-in_0.2s_ease-out_backwards] sm:rounded-b-[21px]"
                />
              ) : null}
              {/* What a blocked Next is missing, next to the button the reader just tapped:
                  under a long list (58's 53 topics) the end of the answers is off screen.
                  Answering, or moving on, clears it. 20px on top: 58's "more categories"
                  pill is centred on this footer's top edge, half of it over this line. */}
              <p
                id={NEXT_HINT_ID}
                aria-live="polite"
                className={
                  blockedHint
                    ? "flex items-center gap-1.5 px-[18.4px] pt-5 font-sans text-[13px] font-medium text-[#ef4444] sm:px-[35px]"
                    : "sr-only"
                }
              >
                {blockedHint ? (
                  <>
                    <AlertCircleIcon />
                    {blockedHint}
                  </>
                ) : null}
              </p>
              <SurveyNav
                canGoBack={currentIndex > 0}
                canGoNext={canGoNext}
                // Drawn "ready" on an optional question even when it is empty: the faded
                // Next would tell the respondent they are blocked when they are not.
                hasAnswer={hasAnswer || !question.required}
                onPrevious={goPrev}
                onNext={goNext}
                nextHintId={question.answerType === "details" ? DETAILS_NEXT_HINT_ID : NEXT_HINT_ID}
                fillMs={echo?.timed && reward ? MICRO_REWARD_HOLD_MS[reward.kind] : undefined}
                progress={
                  <SurveyProgress
                    index={currentIndex}
                    total={totalQuestions}
                    totalMinutes={totalMinutes}
                  />
                }
              />
            </div>
            <div ref={cardEndRef} aria-hidden className="absolute bottom-0 h-px w-px" />
          </section>
        </div>

        <SurveyPauseModal
          open={showPauseModal}
          // Until they agree the address is only in this browser, so no reminder can reach it.
          email={unagreed ? "" : ((answers[EMAIL_QID] as string | undefined) ?? "")}
          onResume={handleResumeFromPause}
          onExit={handleExitFromPause}
        />
        <OptInSheet
          open={optInSheetOpen}
          onAccept={handleOptInSheetYes}
          onDecline={handleOptInSheetNotNow}
          onDismiss={handleOptInSheetDismiss}
        />
        {sheets.length > 0 ? (
          <SurveySheetHost
            enabled={sheets}
            open={openSheet}
            offer={sheetOffer}
            minutesLeft={minutesLeft(currentIndex + 1, totalQuestions, totalMinutes)}
            progressIndex={currentIndex}
            total={totalQuestions}
            totalMinutes={totalMinutes}
            autoAdvance={autoAdvance}
            onToggleAutoAdvance={toggleAutoAdvance}
            onSheetPause={handleSheetPause}
            paused={showPauseModal}
            onKeepGoing={handleSheetKeepGoing}
            onDismiss={handleSheetDismiss}
            onMapPrevious={handleSheetPrevious}
          />
        ) : null}
      </main>
    </SurveyThemeProvider>
  );
};

export default SurveyEngine;
