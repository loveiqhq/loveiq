"use client";

import { useId, useLayoutEffect, useRef, useState, type FC, type ReactNode } from "react";
import Image from "next/image";
import { EXPERT_SHEET_COPY, UPSELL_SHEET_COPY } from "@features/survey/surveySheetsCopy";
import SurveyControls from "../SurveyControls";
import SurveyNav from "../SurveyNav";
import SurveyProgress from "../SurveyProgress";
import SurveySheetShell, {
  OPEN_GUARD_MS,
  useSheetPress,
  type SheetDismissVia,
} from "./SurveySheetShell";
import { GradientText, order } from "./parts";

export type UpsellChoice = "premium" | "standard";

/** The check before each of the premium survey's points. */
const Check: FC = () => (
  <svg
    aria-hidden
    focusable="false"
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="#2e7d5b"
    strokeWidth="2.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="mt-[2px] flex-none"
  >
    <path d="M4 12.5l5 5L20 6.5" />
  </svg>
);

/** An option's ring: orange with a dot when picked. */
const Ring: FC<{ on: boolean; className?: string }> = ({ on, className = "" }) => (
  <span
    aria-hidden
    className={`flex h-5 w-5 flex-none items-center justify-center rounded-full border-2 border-solid ${
      on ? "border-[#e8542a]" : "border-[#d4d0dc]"
    } ${className}`}
  >
    {on ? <span className="h-[10px] w-[10px] rounded-full bg-[#e8542a]" /> : null}
  </span>
);

/** An option's price tag. */
const Price: FC<{ id: string; free?: boolean; children: ReactNode }> = ({
  id,
  free = false,
  children,
}) => (
  <span
    id={id}
    className={`flex-none rounded-full px-[9px] py-[2px] text-[12px] font-bold leading-[17px] ${
      free ? "bg-[#e3f3ea] text-[#2e7d5b]" : "bg-[#f4effd] text-[#6b5b95]"
    }`}
  >
    {children}
  </span>
);

/**
 * An option, the whole card a label for its radio. The radio is the board's: 1px, see-through,
 * still the thing a click or a screen reader lands on. A keyboard's focus rings the card.
 */
const OPTION =
  "relative flex cursor-pointer gap-3 rounded-[14px] border-[1.5px] border-solid p-[14px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#6b5b95]/60 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-white";
const optionTone = (on: boolean) =>
  on ? "border-[#e8542a] bg-[#fff4ef]" : "border-[#e6e3eb] bg-white";
const RADIO = "absolute m-0 h-px w-px opacity-0";
const TITLE = "text-[15px] font-bold leading-[21px] text-[#161021]";

/** The survey's own footer, its buttons pressed through the screen's guard. */
const UpsellFooter: FC<{
  progressIndex: number;
  total: number;
  totalMinutes?: number;
  onNext: () => void;
  onPrevious: () => void;
}> = ({ progressIndex, total, totalMinutes, onNext, onPrevious }) => {
  const press = useSheetPress();
  return (
    // From 640px the question's footer sits in its 720px card: 25px in from the 768px column.
    <div className="flex-none bg-white sm:px-[25px]">
      <SurveyNav
        canGoBack
        canGoNext
        hasAnswer
        onPrevious={() => press(onPrevious)}
        onNext={() => press(onNext)}
        progress={
          <SurveyProgress index={progressIndex} total={total} totalMinutes={totalMinutes} />
        }
      />
    </div>
  );
};

export interface UpsellScreenProps {
  open: boolean;
  /** The question on screen (31 of 62), for the progress strip. */
  progressIndex: number;
  total: number;
  /** The whole survey's minutes: Survey 2.0's own, the classic survey's when absent. */
  totalMinutes?: number;
  /** The survey's own top row, live: the reader's Auto-advance setting and Pause. */
  autoAdvance: boolean;
  onToggleAutoAdvance: () => void;
  onPause: () => void;
  /** The survey's Pause dialog is up over the screen. */
  paused: boolean;
  /** Next, with whether the premium survey was picked: on to the next question either way. */
  onNext: (premium: boolean) => void;
  /** Previous, or Esc: back to the question on screen. */
  onPrevious: () => void;
  onDismiss: (via: SheetDismissVia) => void;
}

/**
 * Sheet 7, after question 31 of 62: the premium survey upsell. Mark's board "Halfway · Premium
 * upsell · free first · A" (Survey – Proposal 10.11.2026) for his card "Upsell Survey Instruments"
 * (9 Dec 2026), a fake door: "Upgrade to premium survey" for EUR 1.99 or "Continue with standard",
 * free and picked from the start. Nothing is sold and nothing changes after either pick; Next
 * carries on to question 32 and tells AP which was picked (the sheet's click-through).
 *
 * The title, options and quote box are the board's, to the pixel; the quote's words are reworded
 * so they are true (UPSELL_SHEET_COPY, Fatih, 14 Dec). The top row and the footer are
 * the survey's own, live, so on a phone they sit exactly where question 31 had them, with its
 * real count (31/62). Auto-advance never moves on from here: a pick is not an answer, and a
 * stray tap must not count as a click-through. Pause opens the survey's Pause dialog over the
 * screen, which stays open under it.
 *
 * Its moment: the screen fades in as the map's does, and the heading, helper and quote arrive in
 * turn. The options stay still: nothing holding a price moves (sheets-motion.css).
 */
const UpsellScreen: FC<UpsellScreenProps> = ({
  open,
  progressIndex,
  total,
  totalMinutes,
  autoAdvance,
  onToggleAutoAdvance,
  onPause,
  paused,
  onNext,
  onPrevious,
  onDismiss,
}) => {
  const titleId = useId();
  const name = useId();
  const premiumTitleId = useId();
  const premiumPriceId = useId();
  const premiumPointsId = useId();
  const standardTitleId = useId();
  const standardPriceId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  // Standard is picked each time the screen opens (a staging replay opens it again).
  const [choice, setChoice] = useState<UpsellChoice>("standard");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setChoice("standard");
  }

  // A pick in the screen's first OPEN_GUARD_MS is ignored, as the State of Desire box's tick is:
  // the screen opens under the thumb that pressed Next, and that tap must never pick premium
  // unseen. Not through the screen's press guard: that lets one action land, and a pick would
  // use it up before Next. Armed before paint, as the shell's guard is.
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    if (open) openedAt.current = Date.now();
  }, [open]);
  const pick = (next: UpsellChoice) => {
    if (Date.now() - openedAt.current < OPEN_GUARD_MS) return;
    setChoice(next);
  };

  const copy = UPSELL_SHEET_COPY;
  const expert = EXPERT_SHEET_COPY;
  const premium = choice === "premium";
  return (
    <SurveySheetShell
      open={open}
      layout="screen"
      rootAttributes={{ "data-survey-sheet": "upsell" }}
      labelledBy={titleId}
      initialFocusRef={headingRef}
      scrimLabel={copy.previous}
      onDismiss={onDismiss}
      exitOnClose
      noSwipe
      suspended={paused}
    >
      {/* The question page's top row, where a phone has it: 12px down, 18.4px in. The band is
          the board's 56px, so the heading starts on its 76px line. At least 56px: on a 320px
          phone the pills wrap onto two lines, as on question 31, and the band grows with them
          rather than putting Pause over the heading. */}
      <div className="min-h-14 flex-none px-[18.4px] pt-3 sm:px-[60px]">
        <SurveyControls
          onPause={onPause}
          autoAdvance={autoAdvance}
          onToggleAutoAdvance={onToggleAutoAdvance}
        />
      </div>
      {/* Scrolls when the window is too short for it (a small phone, the cookie banner up). */}
      <div className="min-h-0 flex-1 overflow-y-auto" data-lenis-prevent>
        <div className="flex flex-col px-5 pb-4 pt-5 font-sans sm:px-[60px]">
          <h1
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="sheet-in m-0 font-serif text-[24px] font-medium leading-[1.2] text-[#161021] outline-none"
            style={order(0)}
          >
            {copy.titleLead}
            <GradientText>{copy.titleEmphasis}</GradientText>
            {copy.titleEnd}
          </h1>
          <p
            data-upsell-helper
            className="sheet-in m-0 mt-3 text-[15px] leading-[22px] text-[#a78bfa]"
            style={order(1)}
          >
            {copy.helper}
          </p>
          <div role="radiogroup" aria-label={copy.group} className="mt-4 flex flex-col gap-2">
            <label
              data-upsell-option="premium"
              className={`${OPTION} ${optionTone(premium)} items-start`}
            >
              <input
                type="radio"
                name={name}
                value="premium"
                checked={premium}
                onChange={() => pick("premium")}
                aria-labelledby={`${premiumTitleId} ${premiumPriceId}`}
                aria-describedby={premiumPointsId}
                className={RADIO}
              />
              {/* Top-aligned with its title, picked or not. */}
              <Ring on={premium} className="mt-[2px]" />
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="flex items-baseline justify-between gap-2">
                  <span id={premiumTitleId} className={TITLE}>
                    {copy.premium.title}
                  </span>
                  <Price id={premiumPriceId}>{copy.premium.price}</Price>
                </span>
                <span id={premiumPointsId} className="flex flex-col gap-[6px]">
                  {copy.premium.points.map((point) => (
                    <span
                      key={point.lead}
                      className="flex items-start gap-2 text-[13.5px] leading-[19px] text-[#3f3a4d]"
                    >
                      <Check />
                      <span>
                        <b className="font-bold text-[#161021]">{point.lead}</b>
                        {point.rest}
                      </span>
                    </span>
                  ))}
                </span>
              </span>
            </label>
            <label
              data-upsell-option="standard"
              className={`${OPTION} ${optionTone(!premium)} items-center`}
            >
              <input
                type="radio"
                name={name}
                value="standard"
                checked={!premium}
                onChange={() => pick("standard")}
                aria-labelledby={`${standardTitleId} ${standardPriceId}`}
                className={RADIO}
              />
              <Ring on={!premium} />
              <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                <span id={standardTitleId} className={TITLE}>
                  {copy.standard.title}
                </span>
                <Price id={standardPriceId} free>
                  {copy.standard.price}
                </Price>
              </span>
            </label>
          </div>
          <figure
            className="sheet-in m-0 mt-[18px] flex flex-col gap-2 rounded-[14px] border border-solid border-[#ece8f3] bg-[#faf8fd] px-4 py-[14px]"
            style={order(3)}
          >
            <blockquote className="m-0 font-serif text-[16px] leading-[23px] text-[#161021]">
              {"“"}
              {copy.quoteLead}
              <GradientText>{copy.quoteEmphasis}</GradientText>
              {copy.quoteEnd}
              {"”"}
            </blockquote>
            <figcaption className="flex items-center gap-[10px]">
              <Image
                src={expert.photo}
                alt=""
                width={32}
                height={32}
                className="h-8 w-8 flex-none rounded-full object-cover"
              />
              <span className="flex flex-col">
                <span className="text-[13px] font-bold leading-[18px] text-[#161021]">
                  {expert.name}
                </span>
                <span className="text-[12px] leading-4 text-[#6b6678]">{copy.role}</span>
              </span>
            </figcaption>
          </figure>
        </div>
      </div>
      <UpsellFooter
        progressIndex={progressIndex}
        total={total}
        totalMinutes={totalMinutes}
        onNext={() => onNext(premium)}
        onPrevious={onPrevious}
      />
    </SurveySheetShell>
  );
};

export default UpsellScreen;
