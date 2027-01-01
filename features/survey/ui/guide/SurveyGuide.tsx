"use client";

import { Fragment, type FC, type ReactNode } from "react";
import { LoveIQWordmark } from "@shared/ui/branding/LoveIQBrand";
import { useIntroCardNav } from "../hooks/useIntroCardNav";
import { GRADIENT_TEXT } from "../sheets/parts";
import {
  GUIDE_CARD_COUNT,
  GUIDE_HEADER,
  guideCards,
  type GuideCard,
  type GuideRule,
  type GuideRun,
} from "./guideContent";

/*
 * The short guide: three cards in the intro's place (copy: ./guideContent.ts). Mark's
 * boards give the header, the rules list, the icons and the progress under the header; what they
 * redraw of today's slides in their own palette (the dark background, the orange, the bars, Skip
 * Intro, Continue) keeps today's values. Desktop follows today's slides: Mark drew phones only.
 *
 * It moves as today's slides do (useIntroCardNav) and records `guide_card_N` when a card shows,
 * `guide_back_N` on Back (cards 2 and 3) and, from SurveyPage, `guide_skip_N` on Skip Intro.
 */

const ICONS: Record<GuideCard["icon"], ReactNode> = {
  sparkle: (
    <>
      <path d="M11 3.5c.6 3.6 2.4 5.4 6 6-3.6.6-5.4 2.4-6 6-.6-3.6-2.4-5.4-6-6 3.6-.6 5.4-2.4 6-6z" />
      <path d="M19 3v3M17.5 4.5h3" />
      <circle cx="4.5" cy="18.5" r="1.3" />
    </>
  ),
  perspective: (
    <>
      <circle cx="12" cy="12" r="2.2" />
      <path d="M8 12H3M5.5 9.5 3 12l2.5 2.5" />
      <path d="M16 12h5M18.5 9.5 21 12l-2.5 2.5" />
    </>
  ),
  privacy: (
    <>
      <circle cx="10" cy="8" r="4" />
      <path d="M3 20a7 7 0 0 1 10.5-6" />
      <circle cx="18" cy="15" r="2" />
      <path d="M18 17v4M18 19h1.6" />
    </>
  ),
};

/** The card's icon in its soft purple glow (36px; half as big again on desktop), drawn in ems. */
const GuideIcon: FC<{ icon: GuideCard["icon"] }> = ({ icon }) => (
  <div className="relative h-[1em] w-[1em] text-[length:calc(36px-12*var(--tight))] leading-none sm:text-[length:calc(54px-24*var(--tight))]">
    <span
      aria-hidden
      className="pointer-events-none absolute inset-[calc(-22em/36)] rounded-full"
      style={{
        background: "radial-gradient(circle, rgba(190,160,255,0.45) 0%, rgba(190,160,255,0) 65%)",
      }}
    />
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="#f1e9ff"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="relative mx-[calc(1em/12)] my-[3px] h-[calc(5em/6)] w-[calc(5em/6)]"
    >
      {ICONS[icon]}
    </svg>
  </div>
);

const ArrowRight: FC = () => (
  <svg
    aria-hidden
    className="h-[18px] w-[18px]"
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

const ArrowLeft: FC = () => (
  <svg
    aria-hidden
    className="h-5 w-5"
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

/** Card 1: the three rules, numbered in rings. */
const RulesList: FC<{ rules: readonly GuideRule[] }> = ({ rules }) => (
  <ol className="flex flex-col gap-[calc(22px-16*var(--tight))] sm:max-w-[560px] [@media(max-width:639px)_and_(max-height:720px)]:gap-[calc(16px-10*var(--tight))]">
    {rules.map((rule, i) => (
      <li key={rule.title} className="flex items-start gap-[14px]">
        <span className="flex h-[calc(28px-8*var(--tight))] w-[calc(28px-8*var(--tight))] flex-none items-center justify-center rounded-full border-[1.5px] border-white/35 text-[length:calc(13px-2*var(--tight))] font-bold text-white">
          {i + 1}
        </span>
        <div>
          <div
            className="text-[length:calc(16px-2.5*var(--tight))] font-bold leading-[calc(23px-6*var(--tight))] text-white sm:text-[length:calc(18px-4*var(--tight))] sm:leading-[calc(26px-8*var(--tight))]"
            style={{ fontVariationSettings: '"wght" 700' }}
          >
            {rule.title}
          </div>
          <div
            className="mt-[calc(2px-2*var(--tight))] text-[length:calc(15px-3*var(--tight))] font-light leading-[calc(23px-7*var(--tight))] text-white/80 sm:text-[length:calc(17px-4*var(--tight))] sm:leading-[calc(26px-8*var(--tight))]"
            style={{ fontVariationSettings: '"wght" 300' }}
          >
            {rule.text}
          </div>
        </div>
      </li>
    ))}
  </ol>
);

function Run({ run }: { run: GuideRun }): ReactNode {
  if (typeof run === "string") return run;
  if ("strong" in run) {
    return (
      <strong className="font-extrabold text-white [font-variation-settings:'wght'_800]">
        {run.strong}
      </strong>
    );
  }
  return (
    <a
      href={run.href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-[#fe6839] underline decoration-[#fe6839] decoration-2 underline-offset-2 transition-colors duration-300 hover:text-[#ff8a6a] hover:decoration-[#ff8a6a]"
    >
      {run.link}
    </a>
  );
}

/** Cards 2 and 3: lines of text, today's slide body. */
const Lines: FC<{ lines: readonly (readonly GuideRun[])[]; gap: number }> = ({ lines, gap }) => (
  <p
    className="mr-6 max-w-[798px] font-sans text-[length:calc(18px-4*var(--tight))] font-light leading-[calc(29.25px-8.25*var(--tight))] text-white/80 sm:mr-0"
    style={{ fontVariationSettings: '"wght" 300' }}
  >
    {lines.map((line, i) => (
      <span key={i} className="block" style={i > 0 && gap > 0 ? { marginTop: gap } : undefined}>
        {line.map((run, j) => (
          <Fragment key={j}>
            <Run run={run} />
          </Fragment>
        ))}
      </span>
    ))}
  </p>
);

/**
 * For the <main> of a screen that has to fit without scrolling: these cards and the consent after
 * them (e2e/survey-guide-fit.spec.ts). The cookie banner's height goes inside the screen, as bottom
 * padding, so the margin takes back the room the page adds under it for the banner (globals.css).
 *
 * `--tight` is how tight the screen is: 0px (Mark's design) where the tallest card has its full
 * height free above the banner, 1px where it lacks 320px of it. Each size on the screen gives up
 * its share; lower than that the page scrolls. The full height is 660px, more where the text takes
 * extra lines: on the narrowest phones, and up to 979px on wider screens, where the heading does.
 * `--extra` is what a taller screen adds (the classic consent). A browser without `dvh` (before
 * Safari 15.4 and Chrome 108) keeps 0px: the sum, and with it every size here, is invalid there.
 */
export const FIT_SCREEN =
  "mb-[calc(-1*var(--liq-consent-h,0px))] [--full:660px] [--tight:0px] supports-[height:100dvh]:[--tight:clamp(0px,calc((var(--full)+var(--extra,0px)-100dvh+var(--liq-consent-h,0px))/320),1px)] max-[359px]:[--full:780px] [@media(min-width:640px)_and_(max-width:979px)]:[--full:720px]";

/** A decoration that leaves its room to the text on the lowest phones, and on every phone while the
    cookie banner is up. No quotes in the selector: Tailwind would not find the class. */
export const GIVES_WAY =
  "max-sm:[html[style*=--liq-consent-h]_&]:hidden [@media(max-width:639px)_and_(max-height:600px)]:hidden";

const fadeUp = (delayMs: number) => ({
  opacity: 0,
  animation: `survey-fade-up 700ms cubic-bezier(0.16,1,0.3,1) ${delayMs}ms both`,
});

export const GuideScreen: FC<{
  /** The card, from 0. */
  cardIndex: number;
  /** How long the run's survey takes, which the first card tells (SurveyPage, by its version). */
  minutes: number;
  /** Someone who skipped the landing page hasn't met us yet: our logo, which leads there. */
  showLogo: boolean;
  onContinue: () => void;
  onBack: () => void;
  onSkip: () => void;
}> = ({ cardIndex, minutes, showLogo, onContinue, onBack, onSkip }) => {
  const index = Math.min(Math.max(cardIndex, 0), GUIDE_CARD_COUNT - 1);
  const cards = guideCards(minutes);
  const card = cards[index]!;
  const number = index + 1;
  const { isLeaving, isLeavingForward, handleNext, handlePrev, handleTouchStart, handleTouchEnd } =
    useIntroCardNav({
      index,
      viewEvent: `guide_card_${number}`,
      backEvent: index > 0 ? `guide_back_${number}` : null,
      onContinue,
      onBack,
    });

  return (
    <main className={`relative flex min-h-dvh flex-col overflow-hidden bg-[#140a1a] ${FIT_SCREEN}`}>
      {/* Today's slides' glows, in opacity only, and still under reduced motion (globals.css) */}
      <div className="pointer-events-none absolute bottom-0 left-0 -translate-x-1/2 translate-y-1/2">
        <div
          className="animate-pulse-glow-opacity survey-calm-glow h-[1895px] w-[718px] rounded-full bg-[#FE6839] blur-[500px] sm:h-[1296px] sm:w-[1296px]"
          style={{ willChange: "opacity", transform: "translateZ(0)" }}
        />
      </div>
      <div className="pointer-events-none absolute right-0 top-0 -translate-y-1/2 translate-x-1/2">
        <div
          className="animate-pulse-glow-opacity survey-calm-glow h-[1724px] w-[653px] rounded-full bg-[#A78BFA] blur-[400px] sm:h-[920px] sm:w-[920px]"
          style={{
            animationDelay: "2s",
            animationFillMode: "backwards",
            willChange: "opacity",
            transform: "translateZ(0)",
          }}
        />
      </div>

      {/* The gutters in classes, not an inline style: inline, the safe-area padding (0 off a notch)
          overrode sm:px-10, and from 640px to the 1120px column (tablets, small windows) the
          cards touched both edges of the screen. Phones keep 0 here: their rows carry their own. */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1120px] flex-1 flex-col pb-[calc(6rem-40*var(--tight)+var(--liq-consent-h,0px))] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] pt-[calc(1.5rem-12*var(--tight))] sm:pb-[calc(2.5rem-28*var(--tight)+var(--liq-consent-h,0px))] sm:pt-[calc(2.5rem-28*var(--tight))] sm:pl-[max(2.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(2.5rem,env(safe-area-inset-right,0px))]">
        {/* Header: "Short guide / before you start", Skip Intro */}
        <div
          className="survey-animate relative z-10 flex items-center gap-4 px-[26px] text-[length:calc(18px-3*var(--tight))] leading-[calc(24px-6*var(--tight))] sm:px-0 sm:text-[length:calc(22px-5*var(--tight))] sm:leading-[calc(30px-10*var(--tight))]"
          style={{ animation: "survey-fade-in 600ms cubic-bezier(0.16,1,0.3,1) both" }}
        >
          <p className="flex-1 font-serif font-normal tracking-[-0.01em] text-white">
            <span className="text-transparent" style={GRADIENT_TEXT}>
              {GUIDE_HEADER.accent}
            </span>
            <br />
            <span>{GUIDE_HEADER.rest}</span>
          </p>
          {/* The logo and Skip Intro sit level with the title's two lines, so the card stays where it
              is; without the logo this box isn't there. Each is 44px high to tap (its `after:`), the
              logo upwards, to the screen's edge at most, and Skip Intro downwards, over the progress,
              so neither takes the other's taps. */}
          <div className={showLogo ? "flex flex-col items-end" : "contents"}>
            {showLogo && (
              // A full page load, like "Return to site": Safari and Firefox take a reload of a page
              // that <Link> opened for a new arrival, and proxy.ts would send it back to the survey.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a
                href="/"
                className="relative rounded-sm after:absolute after:inset-x-0 after:bottom-0 after:h-11 focus-visible-ring"
              >
                <LoveIQWordmark />
              </a>
            )}
            <button
              type="button"
              onClick={onSkip}
              className={`relative text-[12px] font-bold uppercase tracking-[1.2px] text-white/50 transition after:absolute after:inset-x-0 after:h-11 hover:text-white/80 focus-visible-ring ${showLogo ? "after:top-0" : "after:-top-2.5"}`}
            >
              Skip Intro
            </button>
          </div>
        </div>

        {/* Progress, under the header */}
        <div
          className="survey-animate mt-[calc(1.5rem-15*var(--tight))] space-y-[calc(8px-4*var(--tight))] px-7 sm:px-0"
          style={{ animation: "survey-fade-in 600ms cubic-bezier(0.16,1,0.3,1) both" }}
        >
          <div aria-hidden className="flex h-1 w-full gap-3 sm:max-w-[448px]">
            {cards.map((_, i) => (
              <div
                key={i}
                className="relative h-1 flex-1 overflow-hidden rounded-full"
                style={{ background: "rgba(255,255,255,0.1)" }}
              >
                <div
                  className="absolute inset-y-0 left-0 rounded-full"
                  style={{
                    width: i <= index ? "100%" : "0%",
                    background: "#fe6839",
                    boxShadow: i <= index ? "0 0 8px rgba(254,104,57,0.5)" : "none",
                    transition: "width 500ms cubic-bezier(0.16,1,0.3,1), box-shadow 400ms ease",
                  }}
                />
              </div>
            ))}
          </div>
          <span className="block text-[12px] font-medium leading-[calc(18px-4*var(--tight))] tracking-[0.5px] text-white/30 max-sm:[html[style*=--liq-consent-h]_&]:sr-only">
            {number} / {GUIDE_CARD_COUNT}
          </span>
        </div>

        {/* The card: key remounts it, replaying its entrance */}
        <div
          key={index}
          className={`flex flex-1 flex-col pt-[calc(clamp(1.5rem,6.6dvh,3.5rem)-38*var(--tight))] transition-opacity duration-200 sm:justify-center sm:py-[calc(1.5rem-24*var(--tight))] ${isLeaving ? "opacity-0" : "opacity-100"}`}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="pl-7 pr-10 sm:px-0">
            <div
              className={`survey-animate mb-[calc(1.5rem-12*var(--tight))] sm:mb-[calc(22px-14*var(--tight))] [@media(max-width:639px)_and_(max-height:720px)]:mb-[calc(1rem-8*var(--tight))] ${GIVES_WAY}`}
              style={fadeUp(0)}
            >
              <GuideIcon icon={card.icon} />
            </div>
            {/* Short phones (an iPhone SE) get a compact card. */}
            <h1
              className="survey-animate break-words font-serif text-[length:calc(28px-9*var(--tight))] font-semibold leading-[calc(38px-15*var(--tight))] tracking-[-0.01em] text-white sm:text-[length:calc(44px-20*var(--tight))] sm:leading-[calc(58px-30*var(--tight))] [@media(max-width:639px)_and_(max-height:720px)]:text-[length:calc(26px-7*var(--tight))] [@media(max-width:639px)_and_(max-height:720px)]:leading-[calc(34px-11*var(--tight))]"
              style={fadeUp(150)}
            >
              {card.heading}
            </h1>
            <div
              className="survey-animate mt-[calc(22px-13*var(--tight))] sm:mt-[calc(1.5rem-16*var(--tight))]"
              style={fadeUp(300)}
            >
              {"rules" in card ? (
                <RulesList rules={card.rules} />
              ) : (
                <Lines lines={card.lines} gap={card.gap} />
              )}
            </div>
          </div>
        </div>

        {/* Back (cards 2 and 3): the phone's bottom-left corner, in the row on desktop */}
        <div className="flex items-center justify-between">
          {index > 0 ? (
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Go to previous slide"
              className="fixed z-10 flex h-[calc(48px-4*var(--tight))] w-[calc(48px-4*var(--tight))] items-center justify-center rounded-full border border-[rgba(254,104,57,0.3)] bg-[rgba(254,104,57,0.1)] text-[#fe6839] transition hover:-translate-y-[1px] focus-visible-ring sm:static"
              style={{
                left: "max(1.75rem, env(safe-area-inset-left, 1.75rem))",
                bottom:
                  "calc(max(1.875rem, env(safe-area-inset-bottom, 1.875rem)) - 22 * var(--tight) + var(--liq-consent-h, 0px))",
              }}
            >
              <ArrowLeft />
            </button>
          ) : (
            <span aria-hidden className="hidden h-[48px] w-[48px] sm:block" />
          )}
          {/* Inline continue — desktop only */}
          <button
            type="button"
            onClick={handleNext}
            aria-label="Continue to next slide"
            className="hidden h-[calc(48px-4*var(--tight))] items-center gap-3 rounded-full bg-[#FE6839] px-8 text-[14px] font-bold uppercase leading-[20px] tracking-[1.4px] text-white shadow-[0_10px_15px_-3px_rgba(254,104,57,0.2),0_4px_6px_-4px_rgba(254,104,57,0.2)] transition hover:-translate-y-[1px] hover:shadow-[0_14px_20px_-3px_rgba(254,104,57,0.28)] focus-visible-ring sm:inline-flex"
          >
            Continue
            <ArrowRight />
          </button>
        </div>
      </div>

      {/* Sticky continue button — mobile only, fixed bottom-right. While the cookie banner is up it
          sits just above it (--liq-consent-h, the banner's height), as Back above does. */}
      <button
        type="button"
        onClick={handleNext}
        aria-label="Continue to next slide"
        className="fixed z-10 inline-flex h-[calc(52px-8*var(--tight))] items-center gap-3 rounded-full bg-[#FE6839] px-7 text-[14px] font-bold uppercase leading-[20px] tracking-[1.4px] text-white shadow-[0_10px_30px_-3px_rgba(254,104,57,0.45)] transition hover:-translate-y-[1px] focus-visible-ring sm:hidden"
        style={{
          right: "max(1.5rem, env(safe-area-inset-right, 1.5rem))",
          bottom:
            "calc(max(1.75rem, env(safe-area-inset-bottom, 1.75rem)) - 20 * var(--tight) + var(--liq-consent-h, 0px))",
        }}
      >
        Continue
        <ArrowRight />
      </button>

      {/* Dark overlay — crossfades in when leaving the last card for the consent */}
      {index === GUIDE_CARD_COUNT - 1 && (
        <div
          className="pointer-events-none fixed inset-0 z-20 bg-[#0a0510] transition-opacity duration-200 ease-out"
          style={{ opacity: isLeavingForward ? 1 : 0 }}
        />
      )}
    </main>
  );
};
