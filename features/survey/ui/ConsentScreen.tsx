"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { pingFunnelEvent } from "@features/analytics/client";

/* ------------------------------------------------------------------ */
/*  Consent screen — "Before we begin"                                 */
/* ------------------------------------------------------------------ */
/** A link in the consent's words (Survey 2.0's), opening in a new tab as today's do. */
export const ConsentLink: FC<{ href: string; children: ReactNode; nowrap?: boolean }> = ({
  href,
  children,
  nowrap = false,
}) => (
  <Link
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={`text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-all duration-300 hover:text-white hover:underline ${nowrap ? "whitespace-nowrap" : ""}`}
  >
    {children}
  </Link>
);

const ConsentScreen: FC<{
  onAgree: () => void;
  onReturn: () => void;
  /**
   * The words of the second tick, in place of Survey 2.0's: the Libido Blueprint names Applied
   * Psychometrics and the withdrawal in its own words (Survey Spec v1.5, Flow step 1).
   */
  dataConsent?: ReactNode;
  /** A line under the ticks, not a tick of its own (the Libido Blueprint's research line). */
  note?: ReactNode;
  /** In place of the main survey's consent_view funnel ping: another survey counts its own views. */
  onView?: () => void;
  /**
   * Survey 2.0's words (Mark's Pre Survey Wizard, "18+ and data consent as separate ticks"): the
   * 18+ and the use of the answers, sex life included, as two ticks, and the terms in a line
   * under the buttons. Filed under CONSENT_TERMS_VERSION_SURVEY_2 (features/survey/server).
   */
  survey2?: boolean;
}> = ({ onAgree, onReturn, survey2 = false, dataConsent, note, onView }) => {
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const canProceed = ageConfirmed && termsAccepted;

  const viewRef = useRef(onView);
  useEffect(() => {
    if (viewRef.current) viewRef.current();
    else pingFunnelEvent("consent_view");
  }, []);

  const handleAgreeClick = useCallback(() => {
    setIsLeaving(true);
    setTimeout(() => onAgree(), 400);
  }, [onAgree]);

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
      id="main-content"
      className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4"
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
        className={`survey-animate relative z-10 w-full max-w-[512px] overflow-hidden rounded-[24px] border border-[rgba(167,139,250,0.2)] bg-[rgba(19,11,28,0.9)] px-8 py-7 sm:py-10 shadow-[0_0_50px_rgba(84,20,117,0.4)] sm:px-10 transition-all duration-[400ms] ${isLeaving ? "opacity-0 scale-95" : ""}`}
        style={{ animation: "survey-scale-in 600ms cubic-bezier(0.16,1,0.3,1) 100ms both" }}
      >
        {/* 18+ badge */}
        <div className="flex justify-center">
          <div className="rounded-[14px] border border-[rgba(254,104,57,0.3)] bg-[rgba(254,104,57,0.1)] px-5 py-[11px] shadow-[0_0_20px_rgba(254,104,57,0.15)]">
            <span className="text-[24px] font-bold leading-[32px] tracking-[1.2px] text-[#fe6839]">
              18+
            </span>
          </div>
        </div>

        {/* Heading */}
        <h2 className="mt-4 sm:mt-5 text-center font-serif text-[30px] font-medium leading-[40px] text-white sm:text-[36px]">
          Before we begin
        </h2>

        {/* Subtext (Survey 2.0 has none: its ticks say what they are for) */}
        {!survey2 && (
          <p className="mt-3 text-[15px] font-light leading-[26px] text-white/70 sm:text-[16px]">
            We need your explicit consent before proceeding to the survey. Please confirm the
            following:
          </p>
        )}

        {/* Checkboxes */}
        <div className={survey2 ? "mt-[18px] space-y-3 sm:mt-6" : "mt-6 sm:mt-8 space-y-4"}>
          <div
            role="checkbox"
            aria-checked={ageConfirmed}
            tabIndex={0}
            onClick={() => setAgeConfirmed(!ageConfirmed)}
            onKeyDown={(e) => handleBoxKey(e, () => setAgeConfirmed(!ageConfirmed))}
            className={`flex cursor-pointer items-start gap-4 rounded-[16px] border bg-white/5 px-4 py-4 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fe6839]/50 ${ageConfirmed ? "border-[rgba(254,104,57,0.3)]" : "border-white/10"}`}
          >
            <div
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] border transition-all duration-200 ease-out ${ageConfirmed ? "border-[#fe6839] bg-[#fe6839]" : "border-white/20 bg-[rgba(0,0,0,0.4)]"}`}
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
            <span className="text-[15px] font-medium leading-[24px] text-white/90 sm:text-[16px]">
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
            className={`flex cursor-pointer items-start gap-4 rounded-[16px] border bg-white/5 px-4 py-4 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fe6839]/50 ${termsAccepted ? "border-[rgba(254,104,57,0.3)]" : "border-white/10"}`}
          >
            <div
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] border transition-all duration-200 ease-out ${termsAccepted ? "border-[#fe6839] bg-[#fe6839]" : "border-white/20 bg-[rgba(0,0,0,0.4)]"}`}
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
            {survey2 && dataConsent ? (
              <span className="text-[15px] font-medium leading-[24px] text-white/90 sm:text-[16px]">
                {dataConsent}
              </span>
            ) : survey2 ? (
              <span className="text-[15px] font-medium leading-[24px] text-white/90 sm:text-[16px]">
                I agree that LoveIQ uses my answers, including about my sex life, to create my
                report.
                <br />I can withdraw anytime.{" "}
                <ConsentLink href="/privacy-policy" nowrap>
                  Privacy Policy
                </ConsentLink>
              </span>
            ) : (
              <span className="text-[15px] font-medium leading-[24px] text-white/90 sm:text-[16px]">
                I have read the{" "}
                <Link
                  href="/privacy-policy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-all duration-300 hover:text-white hover:underline"
                >
                  Privacy Policy
                </Link>{" "}
                and agree to the{" "}
                <Link
                  href="/terms-and-conditions"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-all duration-300 hover:text-white hover:underline"
                >
                  Terms &amp; Conditions
                </Link>
                ,{" "}
                <Link
                  href="/terms-of-use"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-all duration-300 hover:text-white hover:underline"
                >
                  Terms of Use
                </Link>
                ,{" "}
                <Link
                  href="/digital-content-terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-all duration-300 hover:text-white hover:underline"
                >
                  Digital Content &amp; Subscription Terms
                </Link>{" "}
                and{" "}
                <Link
                  href="/medical-disclaimer"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#A78BFA] no-underline decoration-white/50 underline-offset-2 transition-all duration-300 hover:text-white hover:underline"
                >
                  Medical &amp; Psychological Disclaimer
                </Link>
              </span>
            )}
          </div>
        </div>
        {note && <p className="mt-3 text-[13px] font-light leading-[20px] text-white/60">{note}</p>}

        {/* Action buttons */}
        <div className="mt-6 sm:mt-8 flex gap-4">
          <button
            type="button"
            onClick={() => onReturn()}
            className="flex-1 rounded-full border border-white/10 py-[15px] text-[14px] font-bold leading-[20px] tracking-[0.7px] text-white/60 transition hover:border-white/20 hover:text-white/80 focus-visible-ring"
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
            className="flex-1 rounded-full border border-white/10 bg-white/5 py-[15px] text-[14px] font-bold leading-[20px] tracking-[0.7px] shadow-[0_10px_15px_rgba(0,0,0,0.1),0_4px_6px_rgba(0,0,0,0.1)] transition focus-visible-ring disabled:text-white/40 enabled:bg-[#fe6839] enabled:text-white enabled:hover:-translate-y-[1px]"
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

          The two checkboxes are ABOVE the button and the cookie banner covers
          the lower one on a Pixel 7 and both on an iPhone SE on a first visit,
          so "just look up" is not advice this reader can act on without being
          told. That is the whole defect: not that consent is required, but that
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
            className="mt-4 text-center text-[13px] font-light leading-[20px] text-white/50"
          >
            Tick both boxes above to continue.
          </p>
        )}

        {/* Survey 2.0: the terms, accepted by continuing, under the buttons */}
        {survey2 && (
          <p className="mt-4 text-[12px] font-light leading-[18px] text-white/55">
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

export default ConsentScreen;
