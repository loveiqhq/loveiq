"use client";

/**
 * The Libido Blueprint's short screens between questions (Survey Spec v1.4, Flow "Short screens";
 * words and layout from the survey beta on the Master File): a research fact after B1.2 and an
 * expert's words before C.4. They ask nothing: Keep going, the scrim, Esc or a swipe down all
 * carry on. Built on the main survey's sheet shell, so they move and close as its sheets do.
 *
 * Not built yet, on purpose: the review (its Trustpilot words are still placeholders on the
 * canvas), the State of Desire offer (its tick needs the details screen to email the code) and the
 * report map (it says "3 questions left", which only holds once the details screen exists).
 */
import Image from "next/image";
import { useId, useRef, type FC, type ReactNode, type RefObject } from "react";

import { GradientText, IconTile, KeepGoingButton } from "@features/survey/ui/sheets/parts";
import SurveySheetShell, {
  SheetGrabber,
  type SheetDismissVia,
} from "@features/survey/ui/sheets/SurveySheetShell";

export type LibidoSheetId = "research" | "expert";

/** Which sheet opens as a person moves on from a question: after B1.2, and after C.3 (so before C.4). */
export const SHEET_AFTER: Readonly<Record<string, LibidoSheetId>> = {
  "B1.2": "research",
  "C.3": "expert",
};

interface SheetProps {
  open: boolean;
  onClose: (via: SheetDismissVia | "keep_going") => void;
}

const HEADING =
  "font-serif text-[20px] font-medium leading-[1.2] tracking-[-0.2px] text-[#161021] outline-none [text-wrap:balance]";

function Frame({
  open,
  onClose,
  sheet,
  titleId,
  headingRef,
  children,
}: SheetProps & {
  sheet: LibidoSheetId;
  titleId: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  return (
    <SurveySheetShell
      open={open}
      rootAttributes={{ "data-libido-sheet": sheet }}
      labelledBy={titleId}
      initialFocusRef={headingRef}
      scrimLabel="Continue the survey"
      onDismiss={(via) => onClose(via)}
      exitOnClose
      panelClassName="gap-[14px]"
    >
      <SheetGrabber />
      {children}
      <KeepGoingButton onPress={() => onClose("keep_going")} />
    </SurveySheetShell>
  );
}

const FlaskIcon: FC = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M9 3h6" />
    <path d="M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 9V3" />
    <path d="M7 15h10" />
  </svg>
);

/** Short screen 1, after B1.2: low desire is common, so people feel normal and keep going. */
export const ResearchSheet: FC<SheetProps> = (props) => {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  return (
    <Frame {...props} sheet="research" titleId={titleId} headingRef={headingRef}>
      <div className="flex items-center gap-[10px]">
        <IconTile>
          <FlaskIcon />
        </IconTile>
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className={HEADING}>
          Low desire can be <GradientText>situational</GradientText>
        </h2>
      </div>
      <p className="font-serif text-[19px] leading-[26px] text-[#161021]">
        <GradientText>34%</GradientText> of women and <GradientText>15%</GradientText> of men went 3
        months or more without interest in sex in the past year.
        <span className="mt-2 block font-sans text-[12px] leading-[17px] text-[#6b6678]">
          Mitchell, Natsal-3, The Lancet · 15,000 people
        </span>
      </p>
    </Frame>
  );
};

/** Short screen 3, before C.4: an expert says the questions connect in the end, for the long middle. */
export const ExpertSheet: FC<SheetProps> = (props) => {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  return (
    <Frame {...props} sheet="expert" titleId={titleId} headingRef={headingRef}>
      <div className="flex items-center gap-[14px]">
        <div className="h-16 w-16 flex-none rounded-full bg-gradient-to-br from-[#fe6839] via-[#bf66d9] to-[#958ef6] p-[2.5px]">
          <div className="h-full w-full overflow-hidden rounded-full border-[3px] border-white bg-[#f4effd]">
            <Image
              src="/academic/dijana-avatar.jpg"
              alt="Dr. Dijana Galijašević"
              width={64}
              height={64}
              className="h-full w-full object-cover"
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="text-[15px] font-bold leading-5 text-[#161021] outline-none"
          >
            Dr. Dijana Galijašević
          </h2>
          <p className="text-[13px] leading-[18px] text-[#4a4558]">
            Business Ethics &amp; Social Science
          </p>
          <p className="text-[12px] leading-4 text-[#6b6678]">HHL &amp; ESADE</p>
        </div>
      </div>
      <blockquote className="border-l-2 border-[#9d8ad7] pl-[14px] font-serif text-[18px] leading-[26px] text-[#161021]">
        “Not every question made sense to me at first, but in the end{" "}
        <GradientText>all the dots connected</GradientText>.”
      </blockquote>
    </Frame>
  );
};
