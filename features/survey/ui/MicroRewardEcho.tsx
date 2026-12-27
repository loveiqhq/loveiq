"use client";

import { useEffect, useRef, type CSSProperties, type FC } from "react";
import { BARS_HEADING, type EchoLine } from "@features/survey/survey2/microRewards";
import { GradientText } from "./sheets/parts";
import { prefersReducedMotion } from "./sheets/SurveySheetShell";

/**
 * Mark's micro-rewards on screen (boards P3-E*-stats): Echo A's card under a scale's answers,
 * and the line under Echo B's bars (the bars themselves are in ChoiceCard), with everything else
 * greyed out. Neither carries the sheets' data-survey-sheet: they are part of the question, not a
 * sheet over it.
 */

/** The boards' card: a 1.5px brand-gradient frame around white. */
const GRADIENT_FRAME: CSSProperties = {
  background:
    "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(135deg, #fe6839 0%, #bf66d9 50%, #958ef6 100%) border-box",
};

const RISE = "motion-safe:animate-[survey-echo-in_0.45s_cubic-bezier(0.16,1,0.3,1)_both]";

/** On a phone the statistics can land under the sticky footer: brought into view as they show. */
function useInView<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    // The page's scroll padding (globals.css) keeps it above the footer and the cookie bar.
    ref.current?.scrollIntoView?.({
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, []);
  return ref;
}

/**
 * Everything but the statistic greys out, in the sheets' grey (Mark, 21 Dec 2026: "greying out
 * everything but the statistic"; the 21 Dec sync: as behind the sheets). A hole the size of the
 * box it is placed in, whose shadow covers the rest of the screen, the footer included (z-30
 * over its z-20). It sits beside the statistic, never inside it: the statistic's rise makes the
 * statistic a stacking context, which would keep the grey under the footer. Taps go through it,
 * so Next, Previous and Pause work as before.
 */
export const EchoSpotlight: FC<{ className: string }> = ({ className }) => (
  <span
    aria-hidden="true"
    data-echo-spotlight=""
    className={`pointer-events-none absolute z-30 shadow-[0_0_0_200vmax_rgba(22,16,33,0.38)] motion-safe:animate-[survey-fade-in_0.2s_ease-out_backwards] ${className}`}
  />
);

/** Echo A's sentence as one line, for the screen reader's announcement. */
export const echoLineText = (line: EchoLine): string => `${line.before}${line.share}%${line.after}`;

/** Echo B's line, as one string. */
export const BARS_HEADING_TEXT = `${BARS_HEADING.before}${BARS_HEADING.people}${BARS_HEADING.after}`;

/**
 * Echo A (P3-E1, E4, E8): 26px under the answers (20 of them the question's gap), under the same
 * "How 2,960 people answered this" as the bars (Mark, 23 Dec 2026), 12px above the card. Heading
 * and card are the only thing not greyed out, in a hole 12px around them.
 */
export const EchoCard: FC<{ line: EchoLine }> = ({ line }) => {
  const ref = useInView<HTMLDivElement>();
  return (
    <div className="relative mt-[6px]">
      <EchoSpotlight className="-inset-3 rounded-[24px]" />
      <BarsHeading className="" />
      <div
        ref={ref}
        className={`mt-3 flex rounded-[20px] border-[1.5px] border-solid border-transparent px-[18px] py-4 ${RISE}`}
        style={GRADIENT_FRAME}
      >
        <p className="flex-1 text-balance text-center font-serif text-[19px] leading-[27px] text-[#161021]">
          {line.before}
          <span className="text-[24px]">
            <GradientText>{line.share}%</GradientText>
          </span>
          {line.after}
        </p>
      </div>
    </div>
  );
};

/**
 * Echo B's line under the bars (P3-E2, E5, E6), and Echo A's above its card: the boards' h2, one level under the question's
 * own heading here, 18px under the answers (20 of them their wrapper's gap). Drawn by
 * SingleChoiceQuestion, so the bars and this line share one hole in the grey.
 */
export const BarsHeading: FC<{ className?: string }> = ({ className = "-mt-[2px]" }) => {
  const ref = useInView<HTMLHeadingElement>();
  return (
    <h3
      ref={ref}
      className={`${className} font-serif text-[20px] font-medium leading-[26px] text-[#161021] ${RISE}`}
    >
      {BARS_HEADING.before}
      <GradientText>{BARS_HEADING.people}</GradientText>
      {BARS_HEADING.after}
    </h3>
  );
};
