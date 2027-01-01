"use client";

/**
 * The Libido Blueprint's short screens between questions (Survey Spec v1.4, Flow "Short screens";
 * words and layout from the survey beta on the Master File): a research fact after B1.2 and an
 * expert's words before C.4. They ask nothing: Keep going, the scrim, Esc or a swipe down all
 * carry on. Built on the main survey's sheet shell, so they move and close as its sheets do.
 *
 * And the report map right before the details screen (Flow 9b, board RW-SC-6), and the State of
 * Desire offer after C7 (board RW-SC-4): the main survey's own sheet, whose board this one copies,
 * with its true numbers (2,369 participants, where the board says +2.500). Its tick is consent to an
 * email with a 5€ off code: it goes with the answers and is kept with the details. And the review
 * right after the About you questions (board RW-SC-2): LoveIQ's own Trustpilot sheet, its TrustScore
 * and one real review, as Mark chose on 21 Dec 2026 (M4), shown when the main survey's would be,
 * under Trustpilot's own logo, as this board has it.
 */
import Image from "next/image";
import {
  useId,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type FC,
  type ReactNode,
  type RefObject,
} from "react";

import {
  DesireSheet as MainDesireSheet,
  TrustpilotSheet,
} from "@features/survey/ui/sheets/InfoSheets";
import { GradientText, IconTile, KeepGoingButton } from "@features/survey/ui/sheets/parts";
import SurveySheetShell, {
  SheetBody,
  SheetGrabber,
  type SheetDismissVia,
} from "@features/survey/ui/sheets/SurveySheetShell";

export { trustpilotSheetReady } from "@features/survey/ui/sheets/InfoSheets";

export type LibidoSheetId = "review" | "research" | "expert" | "desire" | "reportmap";

/**
 * Which sheet opens as a person moves on from a question: after the last About you question (INT.R
 * for someone in a relationship, INT.P for someone not), after B1.2, after C.3 (so before C.4),
 * after C7 (the body-worry question), and after END.3, the last closing question (so right before
 * the details screen).
 */
export const SHEET_AFTER: Readonly<Record<string, LibidoSheetId>> = {
  "INT.R": "review",
  "INT.P": "review",
  "B1.2": "research",
  "C.3": "expert",
  C7: "desire",
  "END.3": "reportmap",
};

interface SheetProps {
  open: boolean;
  onClose: (via: SheetDismissVia | "keep_going") => void;
}

/** These boards have the gradients' middle colour at 43%, the main survey's at 50%. */
const BOARD = { "--sheet-mid": "43%" } as CSSProperties;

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
      panelClassName="max-h-[calc(100%-var(--liq-consent-h,0px))] gap-[14px]"
      panelStyle={BOARD}
    >
      <SheetGrabber />
      <SheetBody className="gap-[14px]">{children}</SheetBody>
      <KeepGoingButton onPress={() => onClose("keep_going")} />
    </SurveySheetShell>
  );
}

export const DesireSheet: FC<ComponentProps<typeof MainDesireSheet>> = (props) => (
  <MainDesireSheet
    {...props}
    panelStyle={BOARD}
    cardClassName="rounded-[20px] shadow-[0_2px_5px_rgba(20,15,33,0.05)]"
  />
);

export const ReviewSheet: FC<ComponentProps<typeof TrustpilotSheet>> = (props) => (
  <TrustpilotSheet
    {...props}
    panelStyle={BOARD}
    logo={
      <Image
        src="/libido-blueprint/trustpilot.webp"
        alt="Trustpilot"
        width={112}
        height={27}
        unoptimized
        className="mb-0.5 h-auto w-28"
      />
    }
  />
);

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
        Among sexually active people, <GradientText>34%</GradientText> of women and{" "}
        <GradientText>15%</GradientText> of men went 3 months or more without interest in sex in the
        past year.
        <span className="mt-2 block font-sans text-[12px] leading-[17px] text-[#6b6678]">
          Mitchell, Natsal-3, The Lancet - 15,000 people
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
        <div className="h-16 w-16 flex-none rounded-full border-[2.5px] border-transparent p-[3px] [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]">
          <div className="h-full w-full overflow-hidden rounded-full bg-[linear-gradient(160deg,#f4effd_0%,#e6dcfa_100%)]">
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
            className="font-sans text-[15px] font-bold leading-5 text-[#161021] outline-none"
          >
            Dr. Dijana Galijašević
          </h2>
          <p className="text-[13px] leading-[18px] text-[#4a4558]">
            Business Ethics &amp; Social Science
          </p>
          <p className="text-[12px] leading-4 text-[#6b6678]">HHL &amp; ESADE</p>
        </div>
      </div>
      <blockquote className="pl-[14px] font-serif text-[18px] leading-[26px] text-[#161021]">
        “Not every question made sense to me at first, but in the end{" "}
        <GradientText>all the dots connected</GradientText>.”
      </blockquote>
    </Frame>
  );
};

const LockIcon: FC<{ size?: number; color?: string; stroke?: number }> = ({
  size = 11,
  color = "#795fc8",
  stroke = 2.2,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className="flex-none"
  >
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

/** The report's chapters as the map lists them (Flow 9b; the reasons chapter's name since 17 Dec). */
const MAP_FREE = [
  "Your profile",
  "How your libido works",
  "Where your desire goes",
  "What’s getting in the way",
];
const MAP_LOCKED = [
  "What turns you on",
  "What turns you off",
  "Your reasons",
  "What it doesn’t point to",
  "What’s in the way",
  "Your next step",
  "Track your change",
  "Sources",
];

const MAP_LABEL =
  "mb-[2.3px] text-[7.5px] font-bold uppercase leading-[13px] tracking-[0.8px] text-[#5f6675]";

/** Short screen 5, right before the details screen: what the free and the full report hold. */
export const ReportMapSheet: FC<SheetProps> = (props) => {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  return (
    <Frame {...props} sheet="reportmap" titleId={titleId} headingRef={headingRef}>
      <h2
        id={titleId}
        ref={headingRef}
        tabIndex={-1}
        className={`${HEADING} !text-[24px] !tracking-[-0.01em]`}
      >
        Only <GradientText>3 questions left</GradientText> to unlock your results.{" "}
        <GradientText>This is waiting:</GradientText>
      </h2>
      {/* The board draws the card at 0.96 of its size; a phone under 360px gets it smaller, so the
          words beside it still have room. The box is a little taller than the card, as drawn. */}
      <div className="-mb-7 flex items-center gap-4 max-[359px]:-mb-6">
        <div className="h-[480px] w-[190px] flex-none max-[359px]:h-[400px] max-[359px]:w-[158px]">
          <div className="w-[198px] origin-top-left scale-[0.96] rounded-[20px] border border-[#e9e6ee] bg-white pb-3.5 pl-[10.5px] pr-2.5 pt-[13px] shadow-[0_10px_32px_rgba(22,16,33,0.14)] max-[359px]:scale-[0.8]">
            <p className={MAP_LABEL}>Your desire profile</p>
            <div className="relative -mr-px mb-px mt-1 rounded-[10px] border border-[#e9e6ee] bg-[#f3ecff] py-1">
              <span className="absolute -top-[7px] right-2 rounded-full bg-[#e3f3ea] px-1.5 py-0.5 text-[8px] font-bold leading-[11px] text-[#2d7a59]">
                Free
              </span>
              <ul>
                {MAP_FREE.map((c) => (
                  <li
                    key={c}
                    className="flex h-[29px] items-center whitespace-nowrap pl-[15.7px] text-[10px] font-semibold text-[#161021]"
                  >
                    {c}
                  </li>
                ))}
              </ul>
            </div>
            <p className={`mt-4 ${MAP_LABEL}`}>Full report</p>
            <ul>
              {MAP_LOCKED.map((c, i) => (
                <li
                  key={c}
                  className={`-mr-px flex h-[33px] items-center justify-between gap-1.5 whitespace-nowrap pl-[16.5px] pr-[7.8px] text-[10px] text-[#3f3a4d] ${i ? "border-t border-[#e9e6ee]" : ""}`}
                >
                  <span>{c}</span>
                  <LockIcon />
                  <span className="sr-only">(in the full report)</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <p className="font-serif text-[#161021]">
            <span className="block text-[26px] font-medium leading-[30px]">2 parts,</span>
            <span className="block text-[19px] leading-6">12 sections</span>
          </p>
          <div className="flex flex-col gap-1.5">
            <span className="self-start rounded-full bg-[#e3f3ea] px-[9px] py-[3px] text-[11px] font-bold text-[#2d7a59]">
              Free
            </span>
            <p className="text-[13px] leading-[19px] text-[#4a4558]">
              Your profile, how your desire compares with others, where it’s heading now and what
              may be holding it back.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <LockIcon size={18} color="#6b6678" stroke={2} />
            <p className="text-[13px] leading-[19px] text-[#4a4558]">
              The <strong className="font-bold text-[#161021]">full report</strong> shows exactly
              what turns you on and off, reveals the reasons behind what’s holding your desire back,
              and shows you the next steps that fit you.
            </p>
          </div>
        </div>
      </div>
    </Frame>
  );
};
