"use client";

import type { FC } from "react";
import { useSurveyTheme } from "../SurveyThemeContext";

interface ChoiceCardProps {
  label: string;
  description?: string;
  selected: boolean;
  onClick: () => void;
  multi?: boolean;
  dimmed?: boolean;
  /**
   * A small green tag before the radio, such as the "Free" on Survey 2.0's expert question
   * (Mark's board "Q-new-expert"). Hidden from screen readers: the label already says it.
   */
  badge?: string;
  /**
   * Mark's micro-rewards, Echo B (boards P3-E2, E5, E6): the share of people who gave this
   * answer, drawn as a bar from the left and a % before the radio.
   */
  share?: number;
  /** Locked while the statistics show: announced as unavailable; the engine ignores the tap. */
  locked?: boolean;
}

const CheckIcon: FC = () => (
  <svg
    aria-hidden
    className="h-4 w-4 text-white"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m3.4 8.15 2.45 2.45 6-6" />
  </svg>
);

const ChoiceCard: FC<ChoiceCardProps> = ({
  label,
  description,
  selected,
  onClick,
  multi = false,
  dimmed = false,
  badge,
  share,
  locked = false,
}) => {
  const hasDescription = Boolean(description?.trim());
  const isDimmed = dimmed && !selected;
  const white = useSurveyTheme() === "white";

  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      aria-disabled={locked || undefined}
      onClick={onClick}
      className={`relative flex min-h-[68px] w-full gap-[28px] rounded-[16px] border px-[21px] text-left font-sans transition-[background-color,border-color,box-shadow,transform,opacity] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6b5b95]/60 focus-visible:ring-offset-2 ${
        white ? "focus-visible:ring-offset-white" : "focus-visible:ring-offset-[#0a0510]"
      } ${hasDescription ? "items-start py-4" : "items-center py-px"} ${
        share === undefined ? "" : "overflow-hidden"
      } ${locked ? "cursor-default" : ""} ${
        selected
          ? white
            ? "border-[rgba(107,91,149,0.7)] bg-[rgba(107,91,149,0.1)] shadow-[0_0_20px_rgba(107,91,149,0.16)]"
            : "border-[rgba(167,139,250,0.5)] bg-[rgba(167,139,250,0.1)] shadow-[0_0_20px_rgba(167,139,250,0.15)]"
          : white
            ? `border-black/[0.08] bg-[#f5f6f8] ${locked ? "" : "hover:border-black/[0.14] hover:bg-[#eef0f4]"}`
            : `border-white/10 bg-white/[0.05] ${locked ? "" : "hover:border-white/15 hover:bg-white/[0.07]"}`
      } ${isDimmed ? "opacity-50" : "opacity-100"}`}
    >
      {/* The boards' colours, multiplied onto this card's grey (or the picked card's tint) as
          they sit on the boards' white: the same darkening, so the bar reads on either. */}
      {share === undefined ? null : (
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 left-0 origin-left mix-blend-multiply motion-safe:animate-[survey-echo-grow_0.7s_cubic-bezier(0.16,1,0.3,1)_both] ${
            selected ? "bg-[#e2d6fb]" : "bg-[#f3f0f7]"
          }`}
          style={{ width: `${share}%` }}
        />
      )}
      <span className="relative flex min-w-0 flex-1 flex-col justify-center gap-[2px] py-[4px] pr-2">
        <span
          className={`text-[16px] font-medium leading-[26px] ${
            white
              ? selected
                ? "text-[#161021]"
                : "text-[#4a4458]"
              : selected
                ? "text-white"
                : "text-white/70"
          }`}
        >
          {label}
        </span>
        {hasDescription ? (
          <span
            className={`text-[13px] font-light leading-[21px] ${
              white
                ? selected
                  ? "text-[#6b6678]"
                  : "text-[#6b6678]"
                : selected
                  ? "text-white/60"
                  : "text-white/45"
            }`}
          >
            {description}
          </span>
        ) : null}
      </span>

      {badge ? (
        <span
          aria-hidden="true"
          className="-mr-[14px] flex-none self-center rounded-full bg-[#e3f5ea] px-[10px] py-[3px] font-sans text-[12px] font-bold leading-[16px] text-[#1d6b3f]"
        >
          {badge}
        </span>
      ) : null}

      {share === undefined ? null : (
        <span
          className={`relative -mr-[14px] flex h-6 min-w-[34px] flex-none items-center justify-end font-sans text-[14px] font-extrabold leading-[19px] ${
            hasDescription ? "mt-1" : "self-center"
          } ${selected ? "text-[#5b3fa8]" : "text-[#6b6678]"}`}
        >
          {share}%
        </span>
      )}

      <span
        aria-hidden="true"
        className={`relative flex h-6 w-6 shrink-0 items-center justify-center ${
          hasDescription ? "mt-1" : "self-center"
        }`}
      >
        {multi ? (
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-[8px] transition-[background-color,border-color,box-shadow] duration-200 ${
              selected
                ? "bg-[#6b5b95] text-white shadow-[0_0_10px_rgba(107,91,149,0.5)]"
                : white
                  ? "h-5 w-5 rounded-[8px] border-2 border-black/20 bg-transparent text-transparent"
                  : "h-5 w-5 rounded-[8px] border-2 border-white/20 bg-transparent text-transparent"
            }`}
          >
            {selected ? <CheckIcon /> : null}
          </span>
        ) : (
          <span
            className={`flex items-center justify-center rounded-full transition-[background-color,border-color,box-shadow] duration-200 ${
              selected
                ? "h-6 w-6 border border-[#6b5b95]/70 bg-[#6b5b95] shadow-[0_0_10px_rgba(107,91,149,0.35)]"
                : white
                  ? "h-5 w-5 border-2 border-black/20 bg-transparent"
                  : "h-5 w-5 border-2 border-white/20 bg-transparent"
            }`}
          >
            <span
              className={`rounded-full bg-white transition-[width,height,opacity] duration-200 ${
                selected ? "h-2.5 w-2.5 opacity-100" : "h-0 w-0 opacity-0"
              }`}
            />
          </span>
        )}
      </span>
    </button>
  );
};

export default ChoiceCard;
