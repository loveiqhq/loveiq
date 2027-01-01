"use client";

/**
 * The question screens' parts, as the Master File's survey boards draw them (the playable beta, and
 * the closing questions "final, 17 Dec 2026"): the heading, the answers, the dots, the rows that open,
 * the top row and the footer. The main survey keeps its own look (features/survey/ui).
 */
import { useEffect, useId, useRef, useState, type FC, type KeyboardEvent } from "react";

/** The boards' focus line. */
export const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#795fc8]";
/** The boards' gradient: a button, the dot in a picked ring. */
export const GRADIENT = "bg-[linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)]";
/** The same gradient as the border of what is picked, white inside. */
const RING =
  "border-transparent [background:linear-gradient(#fff,#fff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_43%,#958ef6_100%)_border-box]";
/** A one-line field: its answer on a thin line, which turns violet under the cursor. */
export const LINE_FIELD =
  "w-full rounded-none border-b-[1.5px] border-[#cacaca] bg-transparent pb-2.5 text-[17px] leading-[22px] text-[#161021] placeholder:text-[#757575] focus:border-[#795fc8] focus:outline-none";
const PILL =
  "flex h-[38px] flex-none items-center rounded-full border bg-white text-[#3f3a4d] hover:bg-[#faf9fc]";

/**
 * The colour behind the page. Safari paints the strips above and below a page in it (26 and later
 * reads the body's, older ones the theme colour), so the dark guide has no white bands around it and
 * a white page no dark one (Mark's review of the LoveIQ report, 24 Sep 2026).
 */
export const PageColour: FC<{ colour: string }> = ({ colour }) => {
  useEffect(() => {
    document.body.style.backgroundColor = colour;
    return () => {
      document.body.style.backgroundColor = "";
    };
  }, [colour]);
  return <meta name="theme-color" content={colour} />;
};

/** A line icon from one path, on the boards' 24px grid. */
export const Line: FC<{ d: string; size: number; stroke: number; className?: string }> = ({
  d,
  size,
  stroke,
  className = "",
}) => (
  <svg
    aria-hidden
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`flex-none ${className}`}
  >
    <path d={d} />
  </svg>
);
const TICK = "M20 6 9 17l-5-5";
const NEXT = "M9 18l6-6-6-6";

/** `closing`: the slightly smaller, airier title of the closing cards and the AI questions. */
export const Heading: FC<{ text: string; guide?: string; format?: string; closing?: boolean }> = ({
  text,
  guide,
  format,
  closing,
}) => (
  <>
    <h1
      className={`text-balance break-words font-serif font-medium text-[#161021] sm:text-[32px] sm:leading-[1.2] ${
        closing
          ? "text-[22px] leading-[29px] tracking-[-0.01em]"
          : "text-[22.5px] leading-[27px] tracking-[-0.2px]"
      }`}
    >
      {text}
    </h1>
    {guide && (
      <p className="mt-3 text-[13.5px] leading-5 text-[#3f3a4d] sm:max-w-[625px]">{guide}</p>
    )}
    {/* One shade darker than drawn (#a07cf5 is 3.1:1 on white). */}
    {format && <p className="mt-3 text-[13px] leading-[18px] text-[#795fc8]">{format}</p>}
  </>
);

const STEP: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};
/** Arrow keys move between the answers without picking one: with Auto-advance on, a pick moves on. */
export function moveByArrows(e: KeyboardEvent<HTMLElement>) {
  const step = STEP[e.key];
  if (!step) return;
  e.preventDefault();
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = radios.indexOf(e.target as HTMLElement);
  radios[(at + step + radios.length) % radios.length]?.focus();
}

interface AnswerProps {
  label: string;
  /** Several may be picked: a square mark instead of a round one. */
  multi?: boolean;
  picked: boolean;
  onPick: () => void;
}

/** An answer: a grey tile, white with the gradient ring once picked. */
export const Tile: FC<AnswerProps> = ({ label, multi, picked, onPick }) => (
  <button
    type="button"
    role={multi ? "checkbox" : "radio"}
    aria-checked={picked}
    onClick={onPick}
    className={`flex min-h-[66px] w-full items-center gap-[30px] rounded-[14px] py-2 pl-[21px] pr-[22px] text-left text-[16.5px] leading-[26px] text-[#3f3a4d] ${FOCUS} ${
      picked ? `border-2 ${RING}` : "border border-[#e8e8ee] bg-[#f3f4f7] hover:bg-[#eeeff4]"
    }`}
  >
    <span className="min-w-0 flex-1">{label}</span>
    <span
      aria-hidden
      className={`flex h-5 w-5 flex-none items-center justify-center border-[1.5px] ${
        multi ? "rounded-[5px]" : "rounded-full"
      } ${picked ? "border-[#6b5b95]" : "border-[#c2c3c6]"} ${picked && multi ? "bg-[#6b5b95]" : "bg-white"}`}
    >
      {picked &&
        (multi ? (
          <Line d={TICK} size={12} stroke={3.5} className="text-white" />
        ) : (
          <span className="h-2.5 w-2.5 rounded-full bg-[#6b5b95]" />
        ))}
    </span>
  </button>
);

/** The icons of "which would you choose?" (END.1), by its stored answers. */
export const HELP_ICONS: Partial<Record<string, string>> = {
  guide:
    "M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z",
  program_4w:
    "M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 10h16M9 3v4M15 3v4",
  ai_coach: "M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  expert_session:
    "M8.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5",
  small_group:
    "M6 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0M14 10a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M15 14.6c2.6-.3 4.8 1.1 5.5 4.4",
  none: "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M8.5 12h7",
};

/**
 * An answer to END.6 or END.1: a white card, a label's words in brackets on a line of their own ("A
 * short guide (read at your own pace)").
 */
export const ClosingCard: FC<AnswerProps & { icon?: string }> = ({
  label,
  icon,
  multi,
  picked,
  onPick,
}) => {
  const [, title = label, about = ""] = /^(.+?) \((.+)\)$/.exec(label) ?? [];
  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={picked}
      onClick={onPick}
      className={`flex w-full items-center gap-3.5 rounded-[18px] text-left shadow-ap ${FOCUS} ${
        about ? "min-h-[64px]" : "min-h-[56px]"
      } ${
        picked
          ? `border-2 px-[15px] py-[11px] ${RING}`
          : "border border-[#e9e6ee] bg-white px-4 py-3 hover:border-[#cfc9da]"
      }`}
    >
      {icon && (
        <span
          className={`flex h-10 w-10 flex-none items-center justify-center rounded-[12px] text-[#3a2a55] ${picked ? "bg-white" : "bg-[#f3ecff]"}`}
        >
          <Line d={icon} size={20} stroke={1.5} />
        </span>
      )}
      <span className="min-w-0 flex-1 text-[15px] font-bold leading-[21px] text-[#161021]">
        {title}
        {about && (
          <span className="mt-0.5 block text-[13px] font-normal leading-[18px] text-[#6b6678]">
            {about.charAt(0).toUpperCase() + about.slice(1)}
          </span>
        )}
      </span>
      <span
        aria-hidden
        className={`flex h-[22px] w-[22px] flex-none items-center justify-center border-2 bg-white ${
          multi ? "rounded-[6px]" : "rounded-full"
        } ${picked ? "border-[#795fc8]" : "border-[#8a8496]"}`}
      >
        {picked && (
          <span
            className={`h-2.5 w-2.5 bg-[#795fc8] ${multi ? "rounded-[2px]" : "rounded-full"}`}
          />
        )}
      </span>
    </button>
  );
};

/** The boards' dots grow towards both ends: 32px in the middle (28 on a long scale), 8px more outside. */
export function dotSize(i: number, points: number): number {
  const mid = (points - 1) / 2;
  return Math.round((points > 7 ? 28 : 32) + (8 * Math.abs(i - mid)) / mid);
}

/** A scale: a row of dots, each with its answer under it (`labels`) or the two ends named. */
export const Dots: FC<{
  name: string;
  min: number;
  max: number;
  labels?: readonly string[];
  ends?: readonly [string, string];
  value: number | null;
  onPick: (value: number) => void;
}> = ({ name, min, max, labels, ends, value, onPick }) => {
  const points = max - min + 1;
  const endOf = (i: number) => (i === 0 ? ends?.[0] : i === points - 1 ? ends?.[1] : undefined);
  return (
    <div className="relative">
      <span aria-hidden className="absolute inset-x-[22px] top-[25px] h-0.5 bg-[#efedf2]" />
      <div
        role="radiogroup"
        aria-label={name}
        onKeyDown={moveByArrows}
        className="relative grid gap-1"
        style={{ gridTemplateColumns: `repeat(${points}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: points }, (_, i) => {
          const picked = value === min + i;
          const label = labels?.[i];
          // Its place in words, not the stored number: nobody sees a number here.
          const place = [`${i + 1} of ${points}`, endOf(i)].filter(Boolean).join(", ");
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={picked}
              aria-label={label ? undefined : place}
              onClick={() => onPick(min + i)}
              className={`flex min-w-0 flex-col items-center gap-2.5 rounded-[10px] ${FOCUS}`}
            >
              <span className="flex h-[52px] w-full items-center justify-center">
                {/* On a 320px screen nine dots are wider than their columns: they shrink to fit. */}
                <span
                  className={`flex aspect-square max-w-[calc(100%+1px)] flex-none items-center justify-center rounded-full ${
                    picked
                      ? `scale-110 border-[3px] shadow-[0_0_0_6px_rgba(191,102,217,0.16)] ${RING}`
                      : "border-2 border-[#8a8496] bg-white"
                  }`}
                  style={{ width: dotSize(i, points) }}
                >
                  {picked && <span className={`h-[13px] w-[13px] rounded-full ${GRADIENT}`} />}
                </span>
              </span>
              {label && (
                <span
                  className={`text-center text-[13px] leading-[17px] ${picked ? "font-bold text-[#6b5b95]" : "font-medium text-[#3f3a4d]"}`}
                >
                  {label}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {!labels && ends && (
        <p
          aria-hidden
          className="mt-2.5 flex justify-between gap-4 text-[13px] font-medium leading-[17px] text-[#3f3a4d]"
        >
          <span>{ends[0]}</span>
          <span className="text-right">{ends[1]}</span>
        </p>
      )}
    </div>
  );
};

/** "Why we ask this" and "What the answers mean": closed until tapped. */
export const Row: FC<{ label: string; text: string; onToggle: (open: boolean) => void }> = ({
  label,
  text,
  onToggle,
}) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="border-t border-[#eaeaeb]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          onToggle(!open);
        }}
        className={`flex w-full items-center gap-2.5 pt-3.5 text-left text-[13px] font-semibold leading-[18px] text-[#614f88] ${FOCUS}`}
      >
        <Line
          d={NEXT}
          size={12}
          stroke={2.4}
          className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`}
        />
        {label}
      </button>
      <p
        id={id}
        hidden={!open}
        className="whitespace-pre-line pt-2.5 text-[13px] leading-5 text-[#3f3a4d]"
      >
        {text}
      </p>
    </div>
  );
};

/** Auto-advance, with what it does behind its "i", and Pause, which reads Resume while paused. */
export const TopRow: FC<{
  autoAdvance: boolean;
  onAutoAdvance: () => void;
  paused: boolean;
  onPause: () => void;
}> = ({ autoAdvance, onAutoAdvance, paused, onPause }) => {
  const [open, setOpen] = useState(false);
  const why = useRef<HTMLSpanElement>(null);
  const tip = useId();
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const kept =
        e instanceof globalThis.KeyboardEvent
          ? e.key !== "Escape"
          : why.current?.contains(e.target as Node);
      if (!kept) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="flex flex-wrap items-center justify-end gap-3 px-5 pt-3.5 text-[13.5px] [line-height:normal] sm:px-[35px] sm:pt-[22px]">
      <div className={`relative border-[#e4e2e8] ${PILL}`}>
        <button
          type="button"
          aria-pressed={autoAdvance}
          onClick={onAutoAdvance}
          className={`flex h-full items-center gap-2.5 rounded-full pl-3 pr-[5px] ${FOCUS}`}
        >
          <span
            aria-hidden
            className={`flex h-5 w-[34px] items-center rounded-full p-0.5 ${autoAdvance ? "justify-end bg-[#cdc1e1]" : "bg-[#e4e2e8]"}`}
          >
            <span
              className={`flex h-4 w-4 items-center justify-center rounded-full ${autoAdvance ? "bg-[#8f72c0]" : "bg-white shadow-[0_1px_2px_rgba(22,16,33,0.25)]"}`}
            >
              {autoAdvance && <Line d={TICK} size={9} stroke={4} className="text-white" />}
            </span>
          </span>
          Auto-advance
        </button>
        <span ref={why} className="group flex h-full">
          <button
            type="button"
            aria-label="Explain auto-advance"
            aria-describedby={tip}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className={`flex h-full items-center rounded-full pl-[5px] pr-3 text-[#a07cf5] ${FOCUS}`}
          >
            <Line
              d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M12 16v-4M12 8h.01"
              size={13}
              stroke={2}
            />
          </button>
          {/* Also under the mouse, without a tap. */}
          <span
            id={tip}
            role="tooltip"
            hidden={!open}
            className="absolute left-0 top-[calc(100%+8px)] z-30 w-[240px] rounded-[14px] border border-[#e9e6ee] bg-white px-4 py-3 text-left text-[13px] leading-[19px] text-[#3f3a4d] shadow-[0_16px_48px_rgba(22,16,33,0.14)] group-hover:block"
          >
            When it’s on, the next question opens as soon as you pick an answer.
          </span>
        </span>
      </div>
      <button
        type="button"
        onClick={onPause}
        className={`gap-2 border-[#e4e2e8] pl-3.5 pr-4 ${PILL} ${FOCUS}`}
      >
        <svg aria-hidden width="9" height="11" viewBox="0 0 10 12" fill="#413b4d">
          <rect x="1" y="0.5" width="2.4" height="11" rx="1" />
          <rect x="6.6" y="0.5" width="2.4" height="11" rx="1" />
        </svg>
        {paused ? "Resume" : "Pause"}
      </button>
    </div>
  );
};

/** Previous, the progress and Next. */
export const Footer: FC<{
  /** Screens behind the one shown, and all of this person's screens. */
  done: number;
  total: number;
  minutes: number;
  /** The line that says what a pale Next is missing, read out with it. */
  hintId: string;
  /** Pale, but it still takes the tap, so the screen can say what is missing. */
  nextOff: boolean;
  onPrevious: () => void;
  /** Absent while paused: Next is off. */
  onNext?: () => void;
}> = ({ done, total, minutes, hintId, nextOff, onPrevious, onNext }) => {
  const position = Math.min(done + 1, total);
  const share = `${((100 * position) / total).toFixed(1)}%`;
  return (
    <nav className="flex items-center gap-3 border-t border-[#eaeaeb] px-5 pb-[max(18px,env(safe-area-inset-bottom))] pt-4 [line-height:normal] sm:gap-5 sm:px-[35px]">
      <button
        type="button"
        onClick={onPrevious}
        className={`gap-2 border-[#ebeaeb] pl-3.5 pr-[18px] text-[14.5px] font-medium max-[360px]:pr-3.5 ${PILL} ${FOCUS}`}
      >
        <Line d="M15 18l-6-6 6-6" size={12} stroke={2.4} />
        <span className="max-[360px]:sr-only">Previous</span>
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* One shade darker than drawn, as the answer format line. */}
        <p className="flex items-center gap-[5px] whitespace-nowrap text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#795fc8]">
          {position}/{total}
          <span aria-hidden className="text-[#ddd3fb]">
            |
          </span>
          <Line d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M12 6v6l4 2" size={10} stroke={2.4} />~
          {minutes} min
        </p>
        <div
          role="progressbar"
          aria-label="Survey progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((100 * position) / total)}
          aria-valuetext={`Question ${position} of ${total}`}
          className="relative h-2 rounded-full bg-[#ebe9ee]"
        >
          <span
            className="block h-2 rounded-full bg-[linear-gradient(90deg,#ff7440_0%,#f05a2b_100%)] transition-[width] duration-500 ease-out"
            style={{ width: share }}
          />
          <span
            className="absolute -top-0.5 h-3 w-3 rounded-full bg-[#ff8a4c] shadow-[0_0_0_3px_rgba(255,138,76,0.25),0_0_10px_2px_rgba(255,120,70,0.45)] transition-[left] duration-500 ease-out"
            style={{ left: `calc(${share} - 7px)` }}
          />
        </div>
      </div>
      <button
        type="button"
        onClick={onNext}
        disabled={!onNext}
        aria-disabled={nextOff || undefined}
        aria-describedby={nextOff ? hintId : undefined}
        className={`flex h-11 flex-none items-center gap-2.5 rounded-full pl-[22px] pr-[18px] text-[16px] font-semibold text-white ${FOCUS} ${
          nextOff || !onNext
            ? "cursor-default bg-[#f5b6a8]"
            : "bg-[#ff5f33] shadow-[0_8px_18px_rgba(255,95,51,0.28)] hover:bg-[#f7552a]"
        }`}
      >
        Next
        <Line d={NEXT} size={12} stroke={2.6} />
      </button>
    </nav>
  );
};
