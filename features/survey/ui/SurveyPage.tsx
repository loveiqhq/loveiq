"use client";

import {
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import Image from "next/image";
import Link from "next/link";
import SurveyEngine from "./SurveyEngine";
import { reportUrlAfterSurvey } from "./reportUrlAfterSurvey";
import {
  ANSWERS_STORAGE_KEY,
  SURVEY_STEP_KEY,
  clearPersistedSurveyState,
  forgetSurveyConsent,
  hasSurveyConsent,
  loadPendingCompletion,
  recordSurveyConsent,
} from "./hooks/surveyStorage";
import {
  completedReportToken,
  copySurveySessionToReportSession,
  forgetCompletedReport,
} from "./hooks/surveySession";
import { useIntroCardNav } from "./hooks/useIntroCardNav";
import { previewReplacesRun, runOrderArm } from "./hooks/useSurveyState";
import { FIT_SCREEN, GIVES_WAY, GuideScreen } from "./guide/SurveyGuide";
import { GUIDE_CARD_COUNT } from "./guide/guideContent";
import { CLASSIC_SURVEY_MINUTES, SURVEY_2_MINUTES } from "@features/survey/survey2/order";
import type { DetailsQuestionsVisit } from "@shared/experiments/detailsQuestionsArm";
import type { MicroRewardsVisit } from "@shared/experiments/microRewardsArm";
import { pingFunnelEvent, setLandingVariant, trackLateConsent } from "@features/analytics/client";
import type { SurveyJourney } from "@features/pay-to-start/logic/journey";
import type { SurveySheetId } from "@features/survey/surveySheets";
import {
  LANDING_VARIANT_COOKIE,
  SKIPPED_WAY_BACK,
  skipsLandingPage,
} from "@shared/experiments/landingVariant";
import { freshQuestionOrderArm, SURVEY_2_ARM } from "@shared/experiments/questionOrderArm";
import { readCookie } from "@shared/observability/cookie";

/*
 * The intro's cards record themselves in `funnel_event`, one row per visitor, day and step
 * (every visitor; see pingFunnelEvent): intro_view, intro_slide_1..4 and
 * consent_view when shown, intro_back_N / consent_back on going back, intro_skip_N on Skip
 * Intro. Leaving is not sent: AP-Analytics takes each visitor's furthest card that day.
 *
 * A Survey 2.0 run shows Mark's short guide in the intro's place (./guide), and so does every run
 * while the guide's own switch is on (survey_guide_all, Mark 8 Dec 2026): three cards on steps 0
 * to 2, recording guide_card_N, guide_back_N and guide_skip_N, then the consent on step 5 and the
 * questions on step 6, both in the run's own version (2.0's words for a 2.0 run, today's for a
 * classic one).
 */

/* ------------------------------------------------------------------ */
/*  Shared icons                                                       */
/* ------------------------------------------------------------------ */
const ArrowRight: FC<{ className?: string }> = ({ className = "h-5 w-5" }) => (
  <svg
    aria-hidden
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M5 12h14" />
    <path d="m12 5 7 7-7 7" />
  </svg>
);

const ArrowLeft: FC<{ className?: string }> = ({ className = "h-5 w-5" }) => (
  <svg
    aria-hidden
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </svg>
);

/* ------------------------------------------------------------------ */
/*  Slide icons with purple glow                                       */
/* ------------------------------------------------------------------ */
const IconGlow: FC<{ children: ReactNode }> = ({ children }) => (
  <div
    className="relative flex-shrink-0"
    style={{ width: "80px", height: "80px", aspectRatio: "1/1" }}
  >
    <div
      className="pointer-events-none absolute rounded-full"
      style={{
        width: "176px",
        height: "176px",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        background:
          "radial-gradient(circle, rgba(167, 139, 250, 0.55) 0%, rgba(167, 139, 250, 0.15) 40%, transparent 70%)",
      }}
    />
    {children}
  </div>
);

/* Slide 1 — Sparkle: main 62×62 star centered in 80×80 + two accent marks */
const SparkleIcon: FC = () => (
  <IconGlow>
    <div className="relative h-[80px] w-[80px] opacity-90">
      <svg
        aria-hidden
        className="absolute left-[10px] top-[10px]"
        width="62"
        height="62"
        viewBox="0 0 31 31"
        fill="none"
      >
        <path
          d="M13.7775 2.15656C13.8382 1.83158 14.0106 1.53806 14.2649 1.32684C14.5193 1.11562 14.8395 1 15.1701 1C15.5007 1 15.8208 1.11562 16.0752 1.32684C16.3295 1.53806 16.5019 1.83158 16.5626 2.15656L18.0516 10.0304C18.1573 10.5902 18.4293 11.1051 18.8322 11.5079C19.235 11.9108 19.7499 12.1828 20.3097 12.2886L28.1836 13.7775C28.5085 13.8382 28.8021 14.0106 29.0133 14.2649C29.2245 14.5193 29.3401 14.8395 29.3401 15.1701C29.3401 15.5007 29.2245 15.8208 29.0133 16.0752C28.8021 16.3295 28.5085 16.5019 28.1836 16.5626L20.3097 18.0516C19.7499 18.1573 19.235 18.4293 18.8322 18.8322C18.4293 19.235 18.1573 19.7499 18.0516 20.3097L16.5626 28.1836C16.5019 28.5085 16.3295 28.8021 16.0752 29.0133C15.8208 29.2245 15.5007 29.3401 15.1701 29.3401C14.8395 29.3401 14.5193 29.2245 14.2649 29.0133C14.0106 28.8021 13.8382 28.5085 13.7775 28.1836L12.2886 20.3097C12.1828 19.7499 11.9108 19.235 11.5079 18.8322C11.1051 18.4293 10.5902 18.1573 10.0304 18.0516L2.15656 16.5626C1.83158 16.5019 1.53806 16.3295 1.32684 16.0752C1.11562 15.8208 1 15.5007 1 15.1701C1 14.8395 1.11562 14.5193 1.32684 14.2649C1.53806 14.0106 1.83158 13.8382 2.15656 13.7775L10.0304 12.2886C10.5902 12.1828 11.1051 11.9108 11.5079 11.5079C11.9108 11.1051 12.1828 10.5902 12.2886 10.0304L13.7775 2.15656Z"
          stroke="#F7F5F7"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <svg
        aria-hidden
        className="absolute right-[4px] top-[0px]"
        width="16"
        height="16"
        viewBox="0 0 8 8"
        fill="none"
      >
        <path
          d="M4 1v6M1 4h6"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <svg
        aria-hidden
        className="absolute bottom-[4px] left-[4px]"
        width="16"
        height="16"
        viewBox="0 0 8 8"
        fill="none"
      >
        <path
          d="M3.83333 6.66667C5.39814 6.66667 6.66667 5.39814 6.66667 3.83333C6.66667 2.26853 5.39814 1 3.83333 1C2.26853 1 1 2.26853 1 3.83333C1 5.39814 2.26853 6.66667 3.83333 6.66667Z"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  </IconGlow>
);

/* Slide 2 — Scale / balance: single clean 80×80 SVG */
const ScaleIcon: FC = () => (
  <IconGlow>
    <svg
      aria-hidden
      className="relative opacity-90"
      width="80"
      height="80"
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M40 10 V68"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M24 68 H56"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 28 H70"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13 28 L7 44 Q13 52 19 44 L13 28"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M67 28 L61 44 Q67 52 73 44 L67 28"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </IconGlow>
);

/* Slide 3 — User with privacy indicator: existing paths scaled to 80×80 */
const PrivacyIcon: FC = () => (
  <IconGlow>
    <div className="relative flex h-[80px] w-[80px] items-center justify-center opacity-90">
      <svg aria-hidden width="80" height="80" viewBox="0 0 32 32" fill="none">
        <path
          d="M25.3335 14.668V22.668"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M25.3335 17.332H28.0002"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M2.6665 27.9995C2.66636 26.0088 3.22328 24.0578 4.27425 22.3672C5.32522 20.6766 6.82832 19.3138 8.61351 18.433C10.3987 17.5522 12.3947 17.1885 14.3759 17.3831C16.357 17.5777 18.2441 18.3228 19.8238 19.5341"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13.3332 17.3333C17.0151 17.3333 19.9998 14.3486 19.9998 10.6667C19.9998 6.98477 17.0151 4 13.3332 4C9.65127 4 6.6665 6.98477 6.6665 10.6667C6.6665 14.3486 9.65127 17.3333 13.3332 17.3333Z"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M25.3332 28.0013C26.8059 28.0013 27.9998 26.8074 27.9998 25.3346C27.9998 23.8619 26.8059 22.668 25.3332 22.668C23.8604 22.668 22.6665 23.8619 22.6665 25.3346C22.6665 26.8074 23.8604 28.0013 25.3332 28.0013Z"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  </IconGlow>
);

/* Slide 4 — Clipboard with question mark: existing paths scaled to 80×80 */
const ClipboardIcon: FC = () => (
  <IconGlow>
    <div className="relative flex h-[80px] w-[80px] items-center justify-center opacity-90">
      <svg aria-hidden width="80" height="80" viewBox="0 0 34 34" fill="none">
        <path
          d="M21.2499 2.83203H12.7499C11.9675 2.83203 11.3333 3.46629 11.3333 4.2487V7.08203C11.3333 7.86444 11.9675 8.4987 12.7499 8.4987H21.2499C22.0323 8.4987 22.6666 7.86444 22.6666 7.08203V4.2487C22.6666 3.46629 22.0323 2.83203 21.2499 2.83203Z"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M22.6667 5.66797H25.5001C26.2515 5.66797 26.9722 5.96648 27.5036 6.49783C28.0349 7.02919 28.3334 7.74986 28.3334 8.5013V28.3346C28.3334 29.0861 28.0349 29.8068 27.5036 30.3381C26.9722 30.8695 26.2515 31.168 25.5001 31.168H8.50008C7.74863 31.168 7.02797 30.8695 6.49661 30.3381C5.96526 29.8068 5.66675 29.0861 5.66675 28.3346V8.5013C5.66675 7.74986 5.96526 7.02919 6.49661 6.49783C7.02797 5.96648 7.74863 5.66797 8.50008 5.66797H11.3334"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M16.8696 26.125H16.8827"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13.0769 15.667C13.3907 14.8021 13.9985 14.0751 14.7941 13.6129C15.5896 13.1507 16.5223 12.9829 17.429 13.1387C18.3358 13.2945 19.159 13.764 19.7546 14.4652C20.3503 15.1664 20.6805 16.0547 20.6877 16.9747C20.6877 19.5901 16.7646 20.8978 16.7646 20.8978"
          stroke="#F7F5F7"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  </IconGlow>
);

const slideIcons: Record<string, FC> = {
  sparkle: SparkleIcon,
  scale: ScaleIcon,
  privacy: PrivacyIcon,
  clipboard: ClipboardIcon,
};

/* ------------------------------------------------------------------ */
/*  Slide data                                                         */
/* ------------------------------------------------------------------ */
const TOTAL_STEPS = 4;
interface Slide {
  icon: string;
  heading: string;
  body: ReactNode;
}

const slides: Slide[] = [
  {
    icon: "sparkle",
    heading: "Quality In \u2192 Magic Out",
    body: (
      <>
        {/* Mobile — natural wrap */}
        <span className="md:hidden">
          LoveIQ follows a strict input–output principle:{" "}
          <strong>the accuracy of your report depends on the accuracy of your answers.</strong>{" "}
          Rushed or filtered responses lower signal quality; honest, precise responses produce
          clear, high-resolution insights.
        </span>
        {/* Desktop line breaks */}
        <span className="hidden md:inline">
          LoveIQ follows a strict input–output principle:{" "}
          <strong>
            the accuracy of your
            <br />
            report depends on the accuracy of your answers.
          </strong>{" "}
          Rushed or filtered
          <br />
          responses lower signal quality; honest, precise responses produce
          <br />
          clear, high-resolution insights.
        </span>
      </>
    ),
  },
  {
    icon: "scale",
    heading: "Judgment-Free Zone",
    body: (
      <>
        {/* Mobile — natural wrap */}
        <span className="md:hidden">
          This is a strictly judgment-free space.{" "}
          <strong>
            There are no good, bad, impressive, or embarrassing answers and no one is rating you.
          </strong>{" "}
          Don&rsquo;t answer how you should feel, how you wish to be seen, or what sounds mature or
          attractive. Answer what is actually true for you.{" "}
          <strong>
            The more real you are, the more precise and powerful your results will be.
          </strong>
        </span>
        {/* Desktop line breaks */}
        <span className="hidden md:inline">
          This is a strictly judgment-free space.{" "}
          <strong>
            There are no good, bad, impressive,
            <br />
            or embarrassing answers and no one is rating you.
          </strong>{" "}
          Don&rsquo;t answer how you
          <br />
          should feel, how you wish to be seen, or what sounds mature or
          <br />
          attractive. Answer what is actually true for you.{" "}
          <strong>
            The more real you are, the
            <br />
            more precise and powerful your results will be.
          </strong>
        </span>
      </>
    ),
  },
  {
    icon: "privacy",
    heading: "Your Privacy Matters",
    body: (
      <>
        {/* Mobile — natural wrap */}
        <span className="md:hidden">
          We encrypt with high security standards. If you prefer to remain unidentifiable,
          you&rsquo;re welcome to use an alias email address and anonymize your identity and name.
          Learn more in our{" "}
          <a
            href="/trust-zone"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#fe6839] underline decoration-[#fe6839] decoration-2 underline-offset-2 transition-all duration-300 hover:text-[#ff8a6a] hover:decoration-[#ff8a6a]"
          >
            &gt; Trust Zone
          </a>
          .
        </span>
        {/* Desktop line breaks */}
        <span className="hidden md:inline">
          We encrypt with high security standards. If you prefer to remain unidentifiable,
          you&rsquo;re
          <br />
          welcome to use an alias email address and anonymize your identity and name.
          <br />
          Learn more in our{" "}
          <a
            href="/trust-zone"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#fe6839] underline decoration-[#fe6839] decoration-2 underline-offset-2 transition-all duration-300 hover:text-[#ff8a6a] hover:decoration-[#ff8a6a]"
          >
            &gt; Trust Zone
          </a>
          .
        </span>
      </>
    ),
  },
  {
    icon: "clipboard",
    heading: "How the Test Works",
    body: (
      <>
        {/* Mobile — natural wrap */}
        <span className="md:hidden">
          For ~15 min we will guide you towards a highly meaningful exploration of your sexuality.
          Questions appear one at a time. Answer options are clear and simple. Dynamic Guidance
          adapts the journey to your responses.
          <br />
          <br />
          Now take a breath, trust your intuition — and enjoy the journey ahead.
        </span>
        {/* Desktop line breaks */}
        <span className="hidden md:inline">
          For ~15 min we will guide you towards a highly meaningful exploration of
          <br />
          your sexuality. Questions appear one at a time. Answer options are clear
          <br />
          and simple. Dynamic Guidance adapts the journey to your responses.
          <br />
          <br />
          Now take a breath, trust your intuition — and enjoy the journey ahead.
        </span>
      </>
    ),
  },
];

/* ------------------------------------------------------------------ */
/*  Screen 0 — Light intro                                             */
/* ------------------------------------------------------------------ */
/**
 * "Open my report" on AlreadyFinishedScreen: a plain click opens the report in this entry's
 * place. A new tab (a modifier or a middle click) is left to the browser.
 */
function openReportInPlace(event: ReactMouseEvent<HTMLAnchorElement>): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const href = event.currentTarget.getAttribute("href");
  if (!href) return;
  event.preventDefault();
  window.location.replace(href);
}

/**
 * What a reader sees on /survey when THIS TAB has already finished it.
 *
 * Submission clears the answers and the step key, and `loadInitialStep()` reads
 * only those two — so pressing Back from the report used to land on the intro
 * screen, which says "Let's prepare you well to discover your sexual
 * archetypes". To someone who had just answered every question that reads as
 * losing all of it. Four scanners reported it 24 times in 30 days and
 * `scripts/probes/verify-survey-loop.mjs` reproduces it on every device.
 *
 * Deliberately a screen and not a redirect: bouncing Back straight to the
 * report traps the reader, who then cannot leave at all.
 *
 * "Open my report" takes this screen's place in the history (openReportInPlace). Pushed on top,
 * the report's Back found this screen again, whose button led back to the report: the EUR 1.99
 * page's Back loop (04.11).
 */
const AlreadyFinishedScreen: FC<{
  token: string;
  onStartOver: () => void;
}> = ({ token, onStartOver }) => (
  <main
    className="relative flex min-h-dvh flex-col items-center justify-center overflow-x-hidden px-7 py-8 sm:px-8 sm:py-10 md:py-16"
    style={{
      backgroundImage: "linear-gradient(180deg, #fff 0%, rgba(250,245,255,0.3) 50%, #fff 100%)",
      paddingLeft: "max(1.75rem, env(safe-area-inset-left, 0px))",
      paddingRight: "max(1.75rem, env(safe-area-inset-right, 0px))",
    }}
  >
    <div className="relative z-10 flex w-full max-w-[700px] flex-col items-center text-center">
      <h1
        className="font-serif text-[36px] font-normal leading-[1.18] tracking-[-0.8px] text-[#1a1a2e] sm:text-[52px] sm:tracking-[-1.2px] md:text-[64px] md:tracking-[-1.5px]"
        style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 0ms both" }}
      >
        You&rsquo;ve already finished
        <br />
        <span
          className="bg-clip-text text-transparent"
          style={{
            backgroundImage: "linear-gradient(90deg, #FE6839 27.4%, #A78BFA 76.92%, #E9D5FF 100%)",
          }}
        >
          your assessment
        </span>
      </h1>

      <p
        className="mt-8 max-w-[540px] font-sans text-[16px] font-light leading-[1.5] text-[#6a7282] sm:text-[18px] sm:leading-[29px] md:max-w-[640px] md:text-[20px]"
        style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 150ms both" }}
      >
        Your answers are saved and your report is ready. You do not need to answer anything again.
      </p>

      <a
        href={`/report/${token}`}
        onClick={openReportInPlace}
        className="focus-visible-ring mt-10 inline-flex h-[54px] items-center justify-center gap-3 rounded-full bg-[#fe6839] px-8 text-[16px] font-bold uppercase tracking-[0.1em] text-white shadow-[0_15px_22px_rgba(254,104,57,0.2),0_6px_9px_rgba(254,104,57,0.2)] transition hover:-translate-y-[2px] hover:shadow-[0_18px_28px_rgba(254,104,57,0.28),0_8px_12px_rgba(254,104,57,0.24)] sm:h-[60px] sm:gap-4 sm:px-9 sm:text-[18px]"
        style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 300ms both" }}
      >
        Open my report
        <ArrowRight className="h-5 w-5 sm:h-6 sm:w-6" />
      </a>

      <button
        type="button"
        onClick={onStartOver}
        className="focus-visible-ring mt-6 rounded-full px-4 py-2 font-sans text-[15px] font-light text-[#6a7282] underline underline-offset-4 transition hover:text-[#1a1a2e] sm:text-[16px]"
        style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 450ms both" }}
      >
        Start a new one
      </button>
    </div>
  </main>
);

const IntroScreen: FC<{
  onContinue: () => void;
  transitioning: boolean;
}> = ({ onContinue, transitioning }) => {
  useEffect(() => {
    pingFunnelEvent("intro_view");
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !transitioning) onContinue();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onContinue, transitioning]);

  return (
    <main
      className={`relative flex flex-col items-center justify-center overflow-x-hidden px-7 sm:px-8 py-8 sm:py-10 md:py-16 ${transitioning ? "h-dvh overflow-hidden" : "min-h-dvh"}`}
      style={{
        backgroundImage: "linear-gradient(180deg, #fff 0%, rgba(250,245,255,0.3) 50%, #fff 100%)",
        paddingLeft: "max(1.75rem, env(safe-area-inset-left, 0px))",
        paddingRight: "max(1.75rem, env(safe-area-inset-right, 0px))",
      }}
    >
      <div className="relative z-10 flex w-full max-w-[700px] flex-col items-center text-center">
        {/* Text + button container — fades out during transition */}
        <div
          className="flex flex-col items-center transition-opacity duration-[600ms] ease-out"
          style={{ opacity: transitioning ? 0 : 1 }}
        >
          {/* Mobile heading */}
          <h1
            className="font-serif text-[36px] font-normal leading-[1.18] tracking-[-0.8px] text-[#1a1a2e] sm:text-[52px] sm:tracking-[-1.2px] md:hidden"
            style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 0ms both" }}
          >
            Let&rsquo;s prepare you
            <br />
            well to discover
            <br />
            your
            <br />
            <span
              className="bg-clip-text text-transparent"
              style={{
                backgroundImage:
                  "linear-gradient(90deg, #FE6839 27.4%, #A78BFA 76.92%, #E9D5FF 100%)",
              }}
            >
              sexual archetypes
            </span>
          </h1>

          {/* Desktop heading */}
          <h1
            className="hidden font-serif font-normal leading-[1.18] text-[#1a1a2e] md:block md:text-[64px] md:leading-[1.18] md:tracking-[-1.5px]"
            style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 0ms both" }}
          >
            Let&rsquo;s prepare you well
            <br />
            to discover your
            <br />
            <span
              className="bg-clip-text text-transparent"
              style={{
                backgroundImage:
                  "linear-gradient(90deg, #FE6839 27.4%, #A78BFA 76.92%, #E9D5FF 100%)",
              }}
            >
              sexual archetypes
            </span>
          </h1>

          {/* Mobile paragraph */}
          <p
            className="mt-8 max-w-[540px] font-sans text-[16px] font-light leading-[1.5] text-[#6a7282] sm:text-[18px] sm:leading-[29px] md:hidden"
            style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 150ms both" }}
          >
            This short guide will help you get the most
            <br />
            meaningful and accurate results. Tap the
            <br />
            silhouette below to begin.
          </p>

          {/* Desktop paragraph */}
          <p
            className="mt-8 hidden max-w-[640px] font-sans font-light leading-[1.5] text-[#6a7282] md:block md:text-[20px]"
            style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 150ms both" }}
          >
            This short guide will help you get the most meaningful and accurate
            <br />
            results. Tap the silhouette below to begin.
          </p>

          <button
            type="button"
            onClick={onContinue}
            disabled={transitioning}
            className="mt-10 inline-flex h-[54px] items-center justify-center gap-3 rounded-full bg-[#fe6839] px-8 text-[16px] font-bold uppercase tracking-[0.1em] text-white shadow-[0_15px_22px_rgba(254,104,57,0.2),0_6px_9px_rgba(254,104,57,0.2)] transition hover:-translate-y-[2px] hover:shadow-[0_18px_28px_rgba(254,104,57,0.28),0_8px_12px_rgba(254,104,57,0.24)] focus-visible-ring sm:h-[60px] sm:gap-4 sm:px-9 sm:text-[18px] disabled:opacity-70"
            style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 300ms both" }}
          >
            Continue
            <ArrowRight className="h-5 w-5 sm:h-6 sm:w-6" />
          </button>
        </div>

        {/* Clickable avatar */}
        <div
          className="flex flex-col items-center"
          style={{ animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 450ms both" }}
        >
          <button
            type="button"
            onClick={onContinue}
            disabled={transitioning}
            className={`group mt-12 h-[160px] w-[118px] sm:mt-10 sm:h-[200px] sm:w-[148px] md:mt-12 md:h-[240px] md:w-[177px] will-change-transform transition-transform duration-[1200ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
              transitioning ? "scale-[6] sm:scale-[12]" : "cursor-pointer hover:scale-[1.03]"
            }`}
            aria-label="Continue to survey introduction"
          >
            <div className="relative h-[240px] w-[177px] origin-top-left scale-[0.667] sm:scale-[0.833] md:scale-100">
              {/* Hover glow — head */}
              <div className="pointer-events-none absolute left-1/2 -top-3 h-[152px] w-[140px] -translate-x-1/2 rounded-full bg-[#A78BFA] opacity-0 blur-[24px] transition-opacity duration-500 ease-out group-hover:opacity-100" />
              {/* Hover glow — body */}
              <div className="pointer-events-none absolute -bottom-3 left-1/2 h-[120px] w-[200px] -translate-x-1/2 rounded-[9999px_9999px_0_0] bg-[#A78BFA] opacity-0 blur-[24px] transition-opacity duration-500 ease-out group-hover:opacity-100" />
              <div className="absolute -left-[22px] top-0 h-[180px] w-[180px] rounded-full bg-[rgba(255,184,106,0.2)] blur-[56px]" />
              <div
                className="absolute left-1/2 top-0 h-[128px] w-[115px] -translate-x-1/2 rounded-full shadow-[0_2.813px_14.063px_0_rgba(126,87,194,0.3)]"
                style={{
                  background:
                    "radial-gradient(70.71% 70.71% at 50% 50%, #FE6839 0%, #A78BFA 79.81%, #A78BFA 100%)",
                }}
              />
              <div
                className="absolute bottom-0 left-1/2 h-[103px] w-[177px] -translate-x-1/2"
                style={{
                  borderRadius: "23592938px 23592938px 0 0",
                  background: "linear-gradient(180deg, #A78BFA 0%, #541475 68.03%)",
                }}
              />
            </div>
          </button>
          <span
            className="mt-4 font-sans text-[10px] font-bold uppercase leading-[15px] tracking-[2px] text-[#90A1B9] sm:text-[11px] sm:tracking-[2.5px] transition-opacity duration-300"
            style={
              transitioning
                ? { opacity: 0 }
                : { animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 600ms both" }
            }
          >
            Tap to begin
          </span>
        </div>
      </div>

      {/* Dark overlay — crossfades in during transition */}
      <div
        className="pointer-events-none fixed inset-0 z-20 bg-[#0a0510] transition-opacity duration-[800ms] ease-out"
        style={{ opacity: transitioning ? 1 : 0, transitionDelay: transitioning ? "200ms" : "0ms" }}
      />
    </main>
  );
};

/* ------------------------------------------------------------------ */
/*  Dark wizard slide screen                                           */
/* ------------------------------------------------------------------ */
const SlideScreen: FC<{
  slideIndex: number;
  onContinue: () => void;
  onBack: () => void;
  onSkip: () => void;
}> = ({ slideIndex, onContinue, onBack, onSkip }) => {
  // slides is non-empty by construction; the fallback ensures `slide` is defined.
  const slide = (slides[slideIndex] ?? slides[0])!;
  const Icon = slideIcons[slide.icon] ?? SparkleIcon;
  const { isLeaving, isLeavingForward, handleNext, handlePrev, handleTouchStart, handleTouchEnd } =
    useIntroCardNav({
      index: slideIndex,
      // Pre-survey intro slide reach signal. Fires once per (visitor, day, slide).
      viewEvent: `intro_slide_${slideIndex + 1}`,
      // Slide 1 has no Back (only the browser's Back).
      backEvent: slideIndex > 0 ? `intro_back_${slideIndex + 1}` : null,
      onContinue,
      onBack,
    });

  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden bg-[#140a1a]">
      {/* Orange corner blob */}
      <div className="pointer-events-none absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2">
        <div
          className="rounded-full bg-[#FE6839] w-[718px] h-[1895px] blur-[500px] sm:w-[1296px] sm:h-[1296px] animate-pulse-glow-opacity"
          style={{ willChange: "opacity", transform: "translateZ(0)" }}
        />
      </div>
      {/* Purple corner blob */}
      <div className="pointer-events-none absolute right-0 top-0 translate-x-1/2 -translate-y-1/2">
        <div
          className="rounded-full bg-[#A78BFA] w-[653px] h-[1724px] blur-[400px] sm:w-[920px] sm:h-[920px] animate-pulse-glow-opacity"
          style={{
            animationDelay: "2s",
            animationFillMode: "backwards",
            willChange: "opacity",
            transform: "translateZ(0)",
          }}
        />
      </div>
      <div
        className="relative z-10 mx-auto flex w-full max-w-[1120px] flex-1 flex-col px-7 py-12 pb-28 sm:px-10 sm:py-14 sm:pb-14"
        style={{
          paddingLeft: "max(1.75rem, env(safe-area-inset-left, 0px))",
          paddingRight: "max(1.75rem, env(safe-area-inset-right, 0px))",
        }}
      >
        {/* Top bar */}
        <div
          className="survey-animate flex items-center justify-between"
          style={{ animation: "survey-fade-in 600ms cubic-bezier(0.16,1,0.3,1) both" }}
        >
          <div className="flex items-center gap-4">
            <Image
              src="/images/loveiq-mark.svg"
              alt=""
              width={57}
              height={50}
              unoptimized
              className="h-[42px] w-[48px] shrink-0 sm:h-[50px] sm:w-[57px]"
            />
            <span className="text-[12px] font-bold uppercase tracking-[1.6px] text-white/90 sm:text-[16px]">
              Identify Your Sexual Archetype
            </span>
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="text-[12px] font-bold uppercase tracking-[1.2px] text-white/50 transition hover:text-white/80 focus-visible-ring"
          >
            Skip Intro
          </button>
        </div>

        {/* Slide content — key forces remount on slide change, retriggering animations */}
        <div
          key={slideIndex}
          className={`flex flex-1 flex-col justify-center py-12 sm:py-16 transition-opacity duration-200 ${isLeaving ? "opacity-0" : "opacity-100"}`}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="max-w-[294px] sm:max-w-none">
            <div
              className="survey-animate"
              style={{
                opacity: 0,
                animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 0ms both",
              }}
            >
              {/* Mobile: 34×34; desktop: natural 80×80 */}
              <div className="relative w-[34px] h-[34px] flex-shrink-0 sm:w-[80px] sm:h-[80px]">
                <div className="absolute top-0 left-0 origin-top-left scale-[0.425] sm:scale-100">
                  <Icon />
                </div>
              </div>
            </div>

            <h2
              className="survey-animate mt-6 sm:mt-2 font-serif text-[28px] font-medium leading-[38px] sm:text-[48px] sm:leading-[66px] lg:text-[64px] lg:leading-[90px] text-white break-words"
              style={{
                opacity: 0,
                animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 150ms both",
              }}
            >
              {slide.heading}
            </h2>

            <p
              className="survey-animate mt-6 max-w-[798px] lg:max-w-[880px] font-sans not-italic text-[18px] font-light leading-[29.25px] text-white/80 [&_strong]:font-extrabold [&_strong]:text-white [&_strong]:[font-variation-settings:'wght'_800]"
              style={{
                opacity: 0,
                animation: "survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) 300ms both",
                fontVariationSettings: '"wght" 300',
              }}
            >
              {slide.body}
            </p>
          </div>
        </div>

        {/* Bottom: step bar + navigation */}
        <div
          className="survey-animate space-y-10 sm:space-y-12"
          style={{ animation: "survey-fade-in 700ms cubic-bezier(0.16,1,0.3,1) 400ms both" }}
        >
          {/* Step progress bar */}
          <div className="space-y-2">
            <div className="flex h-1 w-full max-w-[448px] gap-3">
              {Array.from({ length: TOTAL_STEPS }).map((_, i) => (
                <div
                  key={i}
                  className="relative h-1 flex-1 overflow-hidden rounded-full"
                  style={{ background: "rgba(255,255,255,0.1)" }}
                >
                  <div
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{
                      width: i <= slideIndex ? "100%" : "0%",
                      background: "#fe6839",
                      boxShadow: i <= slideIndex ? "0 0 8px rgba(254,104,57,0.5)" : "none",
                      transition: "width 500ms cubic-bezier(0.16,1,0.3,1), box-shadow 400ms ease",
                    }}
                  />
                </div>
              ))}
            </div>
            <span className="text-[12px] font-medium tracking-[0.5px] text-white/30">
              {slideIndex + 1} / {TOTAL_STEPS}
            </span>
          </div>

          {/* Navigation buttons */}
          <div className="flex items-center justify-between">
            {/* Back button — fades in/out based on slideIndex */}
            <div
              className={`transition-opacity duration-300 ${slideIndex > 0 ? "opacity-100" : "opacity-0 pointer-events-none"}`}
            >
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Go to previous slide"
                className="flex h-[48px] w-[48px] items-center justify-center rounded-full border border-[rgba(254,104,57,0.3)] bg-[rgba(254,104,57,0.1)] text-[#fe6839] transition hover:-translate-y-[1px] focus-visible-ring"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            </div>

            {/* Inline continue — desktop only */}
            <button
              type="button"
              onClick={handleNext}
              aria-label="Continue to next slide"
              className="hidden sm:inline-flex h-[48px] items-center gap-3 rounded-full bg-[#FE6839] px-8 text-[14px] font-bold uppercase leading-[20px] tracking-[1.4px] text-white shadow-[0_10px_15px_-3px_rgba(254,104,57,0.2),0_4px_6px_-4px_rgba(254,104,57,0.2)] transition hover:-translate-y-[1px] hover:shadow-[0_14px_20px_-3px_rgba(254,104,57,0.28)] focus-visible-ring"
            >
              Continue
              <ArrowRight className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
      </div>

      {/* Sticky continue button — mobile only, fixed bottom-right. While the cookie banner is up it
          sits just above it (--liq-consent-h, the banner's height), or nobody could press it. */}
      <button
        type="button"
        onClick={handleNext}
        aria-label="Continue to next slide"
        className="sm:hidden fixed z-10 inline-flex h-[52px] items-center gap-3 rounded-full bg-[#FE6839] px-7 text-[14px] font-bold uppercase leading-[20px] tracking-[1.4px] text-white shadow-[0_10px_30px_-3px_rgba(254,104,57,0.45)] transition hover:-translate-y-[1px] focus-visible-ring"
        style={{
          right: "max(1.5rem, env(safe-area-inset-right, 1.5rem))",
          bottom:
            "calc(max(1.75rem, env(safe-area-inset-bottom, 1.75rem)) + var(--liq-consent-h, 0px))",
        }}
      >
        Continue
        <ArrowRight className="h-[18px] w-[18px]" />
      </button>

      {/* Dark overlay — crossfades in when leaving last slide for consent */}
      {slideIndex === TOTAL_STEPS - 1 && (
        <div
          className="pointer-events-none fixed inset-0 z-20 bg-[#0a0510] transition-opacity duration-200 ease-out"
          style={{ opacity: isLeavingForward ? 1 : 0 }}
        />
      )}
    </main>
  );
};

/* ------------------------------------------------------------------ */
/*  Consent screen — "Before we begin"                                 */
/* ------------------------------------------------------------------ */
/** A link in the consent's words (Survey 2.0's), opening in a new tab as today's do. */
const ConsentLink: FC<{ href: string; children: ReactNode; nowrap?: boolean }> = ({
  href,
  children,
  nowrap = false,
}) => (
  <Link
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={`text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-colors duration-300 hover:text-white hover:underline ${nowrap ? "whitespace-nowrap" : ""}`}
  >
    {children}
  </Link>
);

const ConsentScreen: FC<{
  onAgree: () => void;
  onReturn: () => void;
  /**
   * Survey 2.0's words (Mark's Pre Survey Wizard, "18+ and data consent as separate ticks"): the
   * 18+ and the use of the answers, sex life included, as two ticks, and the terms in a line
   * under the buttons. Filed under CONSENT_TERMS_VERSION_SURVEY_2 (features/survey/server).
   */
  survey2?: boolean;
  /**
   * After the name instead of before question 1 (`skipsWizard`). Recorded under events of its own:
   * consent_view is AP's card between the wizard and the questions.
   */
  late?: boolean;
}> = ({ onAgree, onReturn, survey2 = false, late = false }) => {
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const canProceed = ageConfirmed && termsAccepted;
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (late) trackLateConsent("shown");
    else pingFunnelEvent("consent_view");
  }, [late]);

  // Back while the page fades out is not an agreement.
  useEffect(() => () => clearTimeout(leaving.current), []);

  const handleAgreeClick = useCallback(() => {
    setIsLeaving(true);
    leaving.current = setTimeout(() => {
      if (late) trackLateConsent("agreed");
      onAgree();
    }, 400);
  }, [onAgree, late]);

  /**
   * Space ticks or unticks a box, and so does Enter until both are ticked. Then Enter is
   * "I agree", as Enter sends a form: a click leaves focus on the box, so after ticking
   * both with the mouse Enter used to untick the last one (Marcus, 20.10).
   */
  const handleBoxKey = (e: ReactKeyboardEvent<HTMLDivElement>, toggle: () => void) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (e.key === "Enter" && canProceed) {
      if (!isLeaving) handleAgreeClick();
      return;
    }
    toggle();
  };

  return (
    <main
      className={`relative flex min-h-dvh items-center justify-center overflow-hidden px-4 pb-[var(--liq-consent-h,0px)] ${FIT_SCREEN} ${survey2 ? "" : "[--extra:65px]"}`}
      style={{
        background:
          "linear-gradient(145deg, #d4a88a 0%, #c89888 25%, #b8909a 45%, #a890b0 65%, #9a8cb8 85%, #9088b0 100%)",
      }}
    >
      {/* Background gradient blobs. Survey 2.0's breathe in opacity only, and not at all under
          reduced motion (globals.css, .survey-calm-glow). */}
      <div className="pointer-events-none absolute inset-0">
        <div
          className={`${survey2 ? "animate-pulse-glow-opacity survey-calm-glow" : "animate-pulse-glow"} absolute h-[140%] w-[110%] rounded-full`}
          style={{
            bottom: "-40%",
            left: "-35%",
            background:
              "radial-gradient(ellipse at center, rgba(195,130,85,0.7) 0%, rgba(185,120,90,0.3) 45%, transparent 70%)",
          }}
        />
        <div
          className={`${survey2 ? "animate-pulse-glow-opacity survey-calm-glow" : "animate-pulse-glow"} absolute h-[130%] w-[100%] rounded-full`}
          style={{
            top: "-35%",
            right: "-25%",
            animationDelay: "2s",
            animationFillMode: "backwards",
            background:
              "radial-gradient(ellipse at center, rgba(155,140,195,0.7) 0%, rgba(145,130,185,0.3) 45%, transparent 70%)",
          }}
        />
      </div>

      {/* Popup card */}
      <div
        className={`survey-animate relative z-10 w-full max-w-[512px] overflow-hidden rounded-[24px] border border-[rgba(167,139,250,0.2)] bg-[rgba(19,11,28,0.9)] px-[calc(2rem-12*var(--tight))] py-[calc(1.75rem-19*var(--tight))] shadow-[0_0_50px_rgba(84,20,117,0.4)] sm:px-[calc(2.5rem-12*var(--tight))] sm:py-[calc(2.5rem-28*var(--tight))] transition-[opacity,transform] duration-[400ms] ${isLeaving ? "opacity-0 scale-95" : ""}`}
        style={{ animation: "survey-scale-in 600ms cubic-bezier(0.16,1,0.3,1) 100ms both" }}
      >
        {/* 18+ badge */}
        <div
          className={`mb-[calc(1rem-10*var(--tight))] flex justify-center sm:mb-[calc(1.25rem-14*var(--tight))] ${GIVES_WAY}`}
        >
          <div className="rounded-[14px] border border-[rgba(254,104,57,0.3)] bg-[rgba(254,104,57,0.1)] px-5 py-[calc(11px-7*var(--tight))] shadow-[0_0_20px_rgba(254,104,57,0.15)]">
            <span className="text-[length:calc(24px-6*var(--tight))] font-bold leading-[calc(32px-10*var(--tight))] tracking-[1.2px] text-[#fe6839]">
              18+
            </span>
          </div>
        </div>

        {/* Heading. The late one is longer: at 30px it took two lines on a 360px phone. */}
        <h2
          className={`text-center font-serif text-[length:calc(30px-8*var(--tight))] font-medium leading-[calc(40px-12*var(--tight))] text-white sm:text-[length:calc(36px-10*var(--tight))] ${late ? "max-[379px]:text-[length:calc(28px-6*var(--tight))]" : ""}`}
        >
          {late ? "Before we continue" : "Before we begin"}
        </h2>

        {/* Subtext (Survey 2.0 has none: its ticks say what they are for) */}
        {!survey2 && (
          <p className="mt-3 text-[15px] font-light leading-[26px] text-white/70 sm:text-[16px]">
            We need your explicit consent before proceeding to the survey. Please confirm the
            following:
          </p>
        )}

        {/* Checkboxes */}
        <div
          className={
            survey2
              ? "mt-[calc(18px-10*var(--tight))] space-y-[calc(12px-6*var(--tight))] sm:mt-[calc(1.5rem-14*var(--tight))]"
              : "mt-[calc(1.5rem-16*var(--tight))] space-y-[calc(1rem-10*var(--tight))] sm:mt-[calc(2rem-22*var(--tight))]"
          }
        >
          {/* One line is 34px high on the tightest screen: its `before:` keeps 44px to tap. */}
          <div
            role="checkbox"
            aria-checked={ageConfirmed}
            tabIndex={0}
            onClick={() => setAgeConfirmed(!ageConfirmed)}
            onKeyDown={(e) => handleBoxKey(e, () => setAgeConfirmed(!ageConfirmed))}
            className={`relative flex cursor-pointer items-start gap-[calc(1rem-6*var(--tight))] rounded-[16px] border bg-white/5 px-[calc(1rem-4*var(--tight))] py-[calc(1rem-9*var(--tight))] transition-colors duration-200 before:absolute before:inset-x-0 before:inset-y-[calc(-6*var(--tight))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fe6839]/50 ${ageConfirmed ? "border-[rgba(254,104,57,0.3)]" : "border-white/10"}`}
          >
            <div
              className={`mt-[calc(2px-4*var(--tight))] flex h-[calc(24px-4*var(--tight))] w-[calc(24px-4*var(--tight))] shrink-0 items-center justify-center rounded-[8px] border transition-colors duration-200 ease-out ${ageConfirmed ? "border-[#fe6839] bg-[#fe6839]" : "border-white/20 bg-[rgba(0,0,0,0.4)]"}`}
            >
              <svg
                className={`h-3.5 w-3.5 text-white transition-all duration-200 ${ageConfirmed ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}
                viewBox="0 0 14 14"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M11.6667 3.5L5.25 9.91667L2.33333 7"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <span className="text-[length:calc(15px-2*var(--tight))] font-medium leading-[calc(24px-7*var(--tight))] text-white/90 sm:text-[length:calc(16px-2*var(--tight))]">
              {survey2
                ? "I’m 18 years of age or older."
                : "I confirm that I am 18 years of age or older."}
            </span>
          </div>

          <div
            role="checkbox"
            aria-checked={termsAccepted}
            tabIndex={0}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a")) return;
              setTermsAccepted(!termsAccepted);
            }}
            onKeyDown={(e) => {
              if ((e.target as HTMLElement).closest("a")) return;
              handleBoxKey(e, () => setTermsAccepted(!termsAccepted));
            }}
            className={`flex cursor-pointer items-start gap-[calc(1rem-6*var(--tight))] rounded-[16px] border bg-white/5 px-[calc(1rem-4*var(--tight))] py-[calc(1rem-9*var(--tight))] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fe6839]/50 ${termsAccepted ? "border-[rgba(254,104,57,0.3)]" : "border-white/10"}`}
          >
            <div
              className={`mt-[calc(2px-4*var(--tight))] flex h-[calc(24px-4*var(--tight))] w-[calc(24px-4*var(--tight))] shrink-0 items-center justify-center rounded-[8px] border transition-colors duration-200 ease-out ${termsAccepted ? "border-[#fe6839] bg-[#fe6839]" : "border-white/20 bg-[rgba(0,0,0,0.4)]"}`}
            >
              <svg
                className={`h-3.5 w-3.5 text-white transition-all duration-200 ${termsAccepted ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}
                viewBox="0 0 14 14"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M11.6667 3.5L5.25 9.91667L2.33333 7"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            {survey2 ? (
              <span className="text-[length:calc(15px-2*var(--tight))] font-medium leading-[calc(24px-7*var(--tight))] text-white/90 sm:text-[length:calc(16px-2*var(--tight))]">
                I agree that LoveIQ uses my answers, including about my sex life, to create my
                report.
                <br />I can withdraw anytime.{" "}
                <ConsentLink href="/privacy-policy" nowrap>
                  Privacy Policy
                </ConsentLink>
              </span>
            ) : (
              <span className="text-[length:calc(15px-2*var(--tight))] font-medium leading-[calc(24px-7*var(--tight))] text-white/90 sm:text-[length:calc(16px-2*var(--tight))]">
                I have read the{" "}
                <Link
                  href="/privacy-policy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-colors duration-300 hover:text-white hover:underline"
                >
                  Privacy Policy
                </Link>{" "}
                and agree to the{" "}
                <Link
                  href="/terms-and-conditions"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-colors duration-300 hover:text-white hover:underline"
                >
                  Terms &amp; Conditions
                </Link>
                ,{" "}
                <Link
                  href="/terms-of-use"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-colors duration-300 hover:text-white hover:underline"
                >
                  Terms of Use
                </Link>
                ,{" "}
                <Link
                  href="/digital-content-terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-colors duration-300 hover:text-white hover:underline"
                >
                  Digital Content &amp; Subscription Terms
                </Link>{" "}
                and{" "}
                <Link
                  href="/medical-disclaimer"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-colors duration-300 hover:text-white hover:underline"
                >
                  Medical &amp; Psychological Disclaimer
                </Link>
              </span>
            )}
          </div>
        </div>

        {/* Action buttons */}
        <div className="mt-[calc(1.5rem-14*var(--tight))] flex gap-4 sm:mt-[calc(2rem-20*var(--tight))]">
          <button
            type="button"
            onClick={() => onReturn()}
            className="flex-1 rounded-full border border-white/10 py-[calc(15px-4*var(--tight))] text-[14px] font-bold leading-[20px] tracking-[0.7px] text-white/60 transition hover:border-white/20 hover:text-white/80 focus-visible-ring"
          >
            Return to site
          </button>
          <button
            type="button"
            onClick={handleAgreeClick}
            disabled={!canProceed || isLeaving}
            // Points at the line below that explains the disabled state. This
            // is what a screen reader reads out when the button takes focus,
            // and it is also the machine-readable form of "this control
            // explains itself" — scripts/probes/verify-dead-click-target.mjs
            // reads it to tell a dead end apart from a blocked-but-explained
            // control, which otherwise look identical from the outside.
            aria-describedby={canProceed ? undefined : "consent-blocked-reason"}
            className="flex-1 rounded-full border border-white/10 bg-white/5 py-[calc(15px-4*var(--tight))] text-[14px] font-bold leading-[20px] tracking-[0.7px] shadow-[0_10px_15px_rgba(0,0,0,0.1),0_4px_6px_rgba(0,0,0,0.1)] transition focus-visible-ring disabled:text-white/40 enabled:bg-[#fe6839] enabled:text-white enabled:hover:-translate-y-[1px]"
          >
            I agree
          </button>
        </div>

        {/*
          Why the button is not working, said out loud.

          A disabled control cannot report anything: it takes no pointer events,
          so there is no hover, no click, no way for it to explain itself. On
          production 22 people tapped this exact button while it was disabled in
          30 days and 3 of them never got past this screen at all — a hard stop
          at the entrance to the whole funnel.

          The two checkboxes are ABOVE the button and the cookie banner covered
          the lower one on a Pixel 7 and both on an iPhone SE on a first visit
          (until FIT_SCREEN, 30 Dec 2026), so "just look up" was not advice this
          reader could act on without being told. That is the whole defect: not that consent is required, but that
          nothing says so.

          Consent semantics are deliberately untouched. The button stays
          disabled until both boxes are ticked; this only explains why.
          `aria-live` because a sighted reader sees the line appear and a screen
          reader user otherwise gets nothing at all.
        */}
        {!canProceed && (
          <p
            id="consent-blocked-reason"
            aria-live="polite"
            className="mt-[calc(1rem-11*var(--tight))] text-center text-[length:calc(13px-1*var(--tight))] font-light leading-[calc(20px-5*var(--tight))] text-white/50"
          >
            Tick both boxes above to continue.
          </p>
        )}

        {/* Survey 2.0: the terms, accepted by continuing, under the buttons */}
        {survey2 && (
          <p className="mt-[calc(1rem-11*var(--tight))] text-[12px] font-light leading-[calc(18px-4*var(--tight))] text-white/55">
            By continuing, you accept our{" "}
            <ConsentLink href="/terms-and-conditions">Terms &amp; Conditions</ConsentLink>,{" "}
            <ConsentLink href="/terms-of-use">Terms of Use</ConsentLink>,{" "}
            <ConsentLink href="/digital-content-terms">
              Digital Content &amp; Subscription Terms
            </ConsentLink>{" "}
            and{" "}
            <ConsentLink href="/medical-disclaimer">
              Medical &amp; Psychological Disclaimer
            </ConsentLink>
            .
          </p>
        )}
      </div>
    </main>
  );
};

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */
/**
 * Whether this visit's run is a Survey 2.0 run, decided as the questions decide their order
 * (runOrderArm): a fresh run while 2.0's switch is on, unless it is a pay-to-start buyer's
 * (freshQuestionOrderArm), and a run already on 2.0 whatever the switch says now. Its consent and
 * questions are then 2.0's, so a reader never agrees to one version's words and then answers the
 * other's questions (the server files the consent by the questions answered, isSurvey2Run). Its
 * guide too, which other runs show only while the guide's own switch is on (`guideForAll`).
 */
function isSurvey2Visit(survey2: boolean, journey: SurveyJourney | null): boolean {
  return runOrderArm(freshQuestionOrderArm(!journey && survey2)) === SURVEY_2_ARM;
}

/**
 * The short guide's card for a step: steps 0 to 2 are its three cards. Steps 3 and 4 (today's
 * last two slides, restored from this tab after the switch went on) show its last card.
 */
function guideCardAt(step: number): number {
  return Math.min(Math.max(step, 0), GUIDE_CARD_COUNT - 1);
}

/**
 * Where a visit opens. Whatever would open the questions (a draft, a pending completion, a
 * refresh on them) opens the consent screen instead until the reader has agreed for this
 * run. The homepage question card saves a draft before anyone has seen that screen, and
 * those readers went straight to question 1, while the server stamps consent on every
 * submission.
 */
function loadInitialStep(): number {
  const step = loadSavedStep();
  return step === TOTAL_STEPS + 2 && !hasSurveyConsent() ? TOTAL_STEPS + 1 : step;
}

/** A run is under way in this browser, in this tab or another: its draft holds an answer. */
function draftHasAnswers(): boolean {
  try {
    const draft = JSON.parse(localStorage.getItem(ANSWERS_STORAGE_KEY) ?? "null");
    return Object.keys(draft?.answers ?? {}).length > 0;
  } catch {
    return false; // corrupted or unavailable
  }
}

function loadSavedStep(): number {
  if (typeof window === "undefined") return 0;

  try {
    if (loadPendingCompletion()) {
      return TOTAL_STEPS + 2;
    }
  } catch {
    /* blocked or unavailable */
  }

  // 1. Try sessionStorage (same-tab refresh)
  try {
    const stored = sessionStorage.getItem(SURVEY_STEP_KEY);
    if (stored !== null) {
      const parsed = parseInt(stored, 10);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= TOTAL_STEPS + 2) {
        return parsed;
      }
    }
  } catch {
    /* blocked or unavailable */
  }

  // 2. If localStorage has answers, skip to engine (returning user)
  return draftHasAnswers() ? TOTAL_STEPS + 2 : 0; // step 6 = engine
}

/* ------------------------------------------------------------------ */
/*  Root — orchestrates all steps                                      */
/* ------------------------------------------------------------------ */
/**
 * Entering the survey after this tab finished ("I agree", or Forward onto it) starts a NEW
 * submission, as "Start a new one" does. Under the finished id, submitSurveyOnce() returned
 * the old submission and kept nothing (#375). Only when finished: forgetting also resets the
 * in-memory id a storage-refused reader is partway through.
 */
function retireFinishedRun(): void {
  if (completedReportToken()) forgetCompletedReport();
}

interface SurveyPageProps {
  /**
   * A visitor who paid before the survey (pay to start), read from their entitlement
   * cookie on the server. The survey is the same; the way out leads back to the page they
   * paid on, and a run this tab finished before (a free one) never stands in the way.
   */
  journey?: SurveyJourney | null;
  /**
   * The sheets between questions this visit shows (app/survey/page.tsx: their switches, or a
   * staging preview). None by default.
   */
  sheets?: readonly SurveySheetId[];
  /** The EUR 1.99 page's price test runs (app/survey/page.tsx): see SurveyEngine's `gatePrice`. */
  gatePrice?: boolean;
  /**
   * Whether a fresh run is Survey 2.0 (app/survey/page.tsx): while its switch is on, or on a
   * staging preview. Off by default.
   */
  survey2?: boolean;
  /**
   * The short guide for every run, not only Survey 2.0's (app/survey/page.tsx: survey_guide_all, or
   * `?guide=all` off production). Only the cards before the consent change: the consent, the
   * questions and the minutes the guide tells stay the run's own version's. Off by default.
   */
  guideForAll?: boolean;
  /**
   * The test of Survey 2.0's last questions (app/survey/page.tsx): see SurveyEngine's `details`.
   * Today's details page by default.
   */
  details?: DetailsQuestionsVisit;
  /** The micro-rewards test (app/survey/page.tsx): see SurveyEngine's `rewards`. None by default. */
  rewards?: MicroRewardsVisit;
  /**
   * The third version of "Skip the landing page" (app/survey/page.tsx): no wizard, the visit opens
   * on the first question, and the consent page comes once the survey has asked the name. Off by
   * default.
   */
  skipsWizard?: boolean;
}

const NO_SHEETS: readonly SurveySheetId[] = [];

const SurveyPage: FC<SurveyPageProps> = ({
  journey = null,
  sheets = NO_SHEETS,
  gatePrice = false,
  survey2 = false,
  guideForAll = false,
  details = null,
  rewards = null,
  skipsWizard = false,
}) => {
  // 0 = intro, 1–4 = slides, 5 = consent, 6 = engine (the short guide: 0–2 its cards)
  const [step, setStep] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  /** Set only when THIS TAB already finished the survey. See AlreadyFinishedScreen. */
  const [finishedToken, setFinishedToken] = useState<string | null>(null);
  const [transitioning, setTransitioning] = useState(false);
  /** A Survey 2.0 run: 2.0's consent words, questions and minutes (isSurvey2Visit). */
  const [survey2Run, setSurvey2Run] = useState(false);
  /** The short guide in the intro's place: a Survey 2.0 run, or any run while `guideForAll`. */
  const [guide, setGuide] = useState(false);
  /** The same, for the popstate handler, which is bound once: which cards' steps it records. */
  const guideRef = useRef(false);
  /** A version of "Skip the landing page" that came straight here (proxy.ts). */
  const [skippedLanding, setSkippedLanding] = useState(false);
  const isPopStateNav = useRef(false);
  /** The step on screen, for the popstate handler, which is bound once. */
  const stepRef = useRef(step);
  // As the step is committed, not in a later effect: a slide's own Back moves the step from
  // a timer, and the browser's Back in between read the step before it (intro_back_2 again,
  // so intro_back_1 was never recorded).
  useLayoutEffect(() => {
    stepRef.current = step;
  }, [step]);

  // Restore step from sessionStorage on mount (hydration-safe).
  // setState in a mount-only effect is intentional here — we need to read
  // sessionStorage after hydration to avoid SSR/client mismatch.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    // A preview link naming another version than the run in this tab begins a new run, as Start
    // over does: that run's screens would change under its saved position (previewReplacesRun).
    const visits = { detailsVisit: details, rewardsVisit: rewards };
    if (previewReplacesRun(freshQuestionOrderArm(!journey && survey2), visits, skipsWizard)) {
      clearPersistedSurveyState({ clearPendingCompletion: true });
      retireFinishedRun();
    }
    const saved = loadSavedStep();
    // With no wizard the questions are the only step, except over a run this tab just finished.
    // They ask a run not begun for its own consent, whatever an earlier one left.
    if (skipsWizard && saved !== TOTAL_STEPS + 2 && !draftHasAnswers()) forgetSurveyConsent();
    const restored =
      skipsWizard && (saved !== 0 || !completedReportToken()) ? TOTAL_STEPS + 2 : loadInitialStep();
    // Straight into the survey from saved answers (the landing page's question saves one)
    // is a new run too. A pending completion carries its own session and is left alone.
    if (restored === TOTAL_STEPS + 2 && !loadPendingCompletion()) retireFinishedRun();
    // Paid for a survey not yet taken: "You've already finished" would offer the free run
    // this tab did before, and Start a new one is the only right answer. Start it.
    if (journey && completedReportToken()) retireFinishedRun();
    if (restored !== 0) setStep(restored);
    const run2 = isSurvey2Visit(survey2, journey);
    guideRef.current = run2 || guideForAll;
    setSurvey2Run(run2);
    setGuide(guideRef.current);
    // Everyone else's version reaches analytics from the landing page (LandingPageTracker), which
    // these never opened: unsaid, their events carry no version, or one from an earlier visit.
    const version = readCookie(LANDING_VARIANT_COOKIE);
    if (skipsLandingPage(version)) {
      setSkippedLanding(true);
      setLandingVariant(version);
    }
    setFinishedToken(completedReportToken());
    setHydrated(true);
  }, [journey, survey2, guideForAll, details, rewards, skipsWizard]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Persist step to sessionStorage on every change
  useEffect(() => {
    if (!hydrated) return;
    try {
      sessionStorage.setItem(SURVEY_STEP_KEY, String(step));
    } catch {
      /* ignore */
    }
  }, [step, hydrated]);

  // Push history entry on forward navigation
  useEffect(() => {
    if (isPopStateNav.current) {
      isPopStateNav.current = false;
      return;
    }
    if (step > 0) {
      // A reload restores the step onto the entry it was saved from. Pushing another
      // copy buried the questions' own entry (SurveyEngine), so the first Back after a
      // reload landed on the same question and did nothing.
      if (window.history.state?.surveyStep === step) return;
      // With no wizard the questions are where the visit arrived: on an entry of their own, the
      // first Back from question 1 would do nothing.
      if (skipsWizard) {
        window.history.replaceState({ ...window.history.state, surveyStep: step }, "");
        return;
      }
      window.history.pushState({ surveyStep: step }, "");
    }
  }, [step, skipsWizard]);

  // Handle browser back button
  useEffect(() => {
    // With no wizard there is no step to go back to: the questions answer their own entries.
    if (skipsWizard) return;
    const handlePopState = (e: PopStateEvent) => {
      isPopStateNav.current = true;
      const prevStep = e.state?.surveyStep;
      const saved = prevStep !== undefined ? prevStep : 0;
      // Never onto the questions without consent for this run (see loadInitialStep). A pop from
      // the questions to one of their own entries arrives nowhere new: it is the engine's, as is
      // its step back after a submit, whose cleanup may already have dropped the consent.
      const onto = saved === TOTAL_STEPS + 2 && stepRef.current !== TOTAL_STEPS + 2;
      const next = onto && !hasSurveyConsent() ? TOTAL_STEPS + 1 : saved;
      // The browser's Back from a slide or the consent (the only Back slide 1 and it have).
      const from = stepRef.current;
      if (next < from && from >= 1 && from <= TOTAL_STEPS + 1) {
        pingFunnelEvent(
          from > TOTAL_STEPS
            ? "consent_back"
            : guideRef.current
              ? `guide_back_${guideCardAt(from) + 1}`
              : `intro_back_${from}`
        );
      }
      // Only a real entry: a second history entry for the survey, which a reload on it
      // pushes, lands on step 6 FROM step 6, and must not retire the run just finished.
      if (next === TOTAL_STEPS + 2 && stepRef.current !== TOTAL_STEPS + 2) {
        retireFinishedRun();
        // Back to the start of a new run shows the intro, not the retired report.
        setFinishedToken(null);
      }
      setStep(next);
      setTransitioning(false);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [skipsWizard]);

  const handleIntroContinue = useCallback(() => {
    setTransitioning(true);
    setTimeout(() => {
      setStep(1);
      setTransitioning(false);
    }, 1200);
  }, []);

  const handleSlideContinue = useCallback(() => {
    setStep((s) => s + 1);
  }, []);

  const handleSlideBack = useCallback(() => {
    setStep((s) => Math.max(1, s - 1));
  }, []);

  const handleSkip = useCallback(() => {
    // The slide (1 to 4) or the short guide's card (1 to 3) it was pressed on.
    pingFunnelEvent(
      guideRef.current
        ? `guide_skip_${guideCardAt(stepRef.current) + 1}`
        : `intro_skip_${stepRef.current}`
    );
    setStep(TOTAL_STEPS + 1); // jump to consent
  }, []);

  // The short guide: on to the next card, from the last to the consent; back one card.
  const handleGuideContinue = useCallback(() => {
    setStep((s) => (s >= GUIDE_CARD_COUNT - 1 ? TOTAL_STEPS + 1 : s + 1));
  }, []);

  const handleGuideBack = useCallback(() => {
    setStep((s) => Math.max(0, guideCardAt(s) - 1));
  }, []);

  const handleReturn = useCallback((clearAnswersArg?: boolean, reportTokenArg?: string | null) => {
    // Guard against a caller wired straight to onClick: React would pass the
    // MouseEvent here, which is truthy, wiping answers and sending the user to
    // the token-less /report ("Can't find your report") screen. The same event
    // arriving as the token sent a reader to /report/[object Object] (2026-10-03).
    const clearAnswers = clearAnswersArg === true;
    const reportToken = typeof reportTokenArg === "string" ? reportTokenArg : null;
    try {
      if (clearAnswers) {
        copySurveySessionToReportSession();
        clearPersistedSurveyState({
          clearPendingCompletion: true,
          clearSurveySession: false,
        });
      }
      sessionStorage.removeItem(SURVEY_STEP_KEY);
    } catch {
      /* ignore */
    }
    // The finished run's report takes the survey's place. On top of it, Back from the report
    // found the survey's "You've already finished", whose button led straight back: the EUR
    // 1.99 page's Back loop (04.11). The survey's older entries stay (iPhone Safari keeps
    // them); the report's own Back catch answers those (features/report/ui/gate/useGateBack.ts).
    // The way out keeps its entry, so Back from there returns to the questions. It leads home
    // for a pay-to-start buyer too: their offer pages send visitors to /survey since pay to
    // start was retired (27 Nov 2026), where their cookie reopened this survey.
    if (clearAnswers) window.location.replace(reportUrlAfterSurvey(reportToken));
    else {
      const skipped = skipsLandingPage(readCookie(LANDING_VARIANT_COOKIE));
      window.location.href = skipped ? SKIPPED_WAY_BACK : "/";
    }
  }, []);

  /**
   * "Start Over" on the failed-submission screen: drop this run (its answers, the
   * pending completion Retry keeps resending, and its session id, so the next run is
   * a new submission) and begin again at the intro. It used to be wired to the
   * success path, which wiped the answers and opened a report that did not exist.
   */
  const handleStartOver = useCallback(() => {
    clearPersistedSurveyState({ clearPendingCompletion: true });
    window.location.href = "/survey";
  }, []);

  const handleAgree = useCallback(() => {
    recordSurveyConsent();
    retireFinishedRun();
    setFinishedToken(null);
    setStep(TOTAL_STEPS + 2);
  }, []);

  // Wait for hydration before rendering to avoid flash
  if (!hydrated) return null;

  let content: ReactNode;

  // Already finished in this tab — never the intro, which reads as "your
  // answers are gone" to someone who just spent twenty minutes on them.
  //
  // `step === 0` is the whole condition, and it is what keeps this screen out
  // of everyone else's way: a reader who still has answers is restored to the
  // engine (step 6) and one mid-wizard to their slide, so neither can land
  // here. Guarding the token read as well only looked safer.
  if (step === 0 && finishedToken) {
    content = (
      <AlreadyFinishedScreen
        token={finishedToken}
        onStartOver={() => {
          forgetCompletedReport();
          setFinishedToken(null);
          if (skipsWizard) setStep(TOTAL_STEPS + 2);
        }}
      />
    );
  } else if (guide && step <= TOTAL_STEPS) {
    // The short guide, in place of the intro and its slides, telling the run's own minutes
    content = (
      <GuideScreen
        cardIndex={guideCardAt(step)}
        minutes={survey2Run ? SURVEY_2_MINUTES : CLASSIC_SURVEY_MINUTES}
        showLogo={skippedLanding}
        onContinue={handleGuideContinue}
        onBack={handleGuideBack}
        onSkip={handleSkip}
      />
    );
  } else if (step === 0) {
    content = <IntroScreen onContinue={handleIntroContinue} transitioning={transitioning} />;
  } else if (step - 1 < TOTAL_STEPS) {
    // Wizard slides
    content = (
      <SlideScreen
        slideIndex={step - 1}
        onContinue={handleSlideContinue}
        onBack={handleSlideBack}
        onSkip={handleSkip}
      />
    );
  } else if (step === TOTAL_STEPS + 1) {
    // Consent screen
    content = <ConsentScreen onAgree={handleAgree} onReturn={handleReturn} survey2={survey2Run} />;
  } else {
    // Survey engine — identical for both landing arms.
    content = (
      <SurveyEngine
        onExit={() => handleReturn()}
        onComplete={(token) => handleReturn(true, token)}
        onStartOver={handleStartOver}
        payToStart={journey !== null}
        sheets={sheets}
        gatePrice={gatePrice}
        // The version this visit's consent showed, so the questions are always the ones agreed to.
        survey2={survey2Run}
        details={details}
        rewards={rewards}
        lateConsent={
          skipsWizard
            ? (onAgree) => (
                <ConsentScreen
                  late
                  onAgree={onAgree}
                  onReturn={handleReturn}
                  survey2={survey2Run}
                />
              )
            : undefined
        }
      />
    );
  }

  return (
    <div
      className="survey-protected"
      onCopy={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
    >
      {content}
    </div>
  );
};

export default SurveyPage;
