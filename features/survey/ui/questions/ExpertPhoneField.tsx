"use client";

import { useId, useMemo, useState, type FC } from "react";
import {
  EXPERT_COPY,
  EXPERT_COUNTRIES,
  EXPERT_PHONE_MAX_LENGTH,
  expertCountryFor,
  expertCountryLabel,
  expertDialCode,
  guessExpertCountry,
  joinExpertPhone,
  splitExpertPhone,
} from "@features/survey/survey2/expert";

/**
 * The phone number under a Yes on Survey 2.0's expert question (Mark's board "Q-new-expert",
 * Marcus's ask): a country code, the reader's own from the browser until they pick one (Mark,
 * 24 Nov), and the number, kept as one string ("+49 151 2345678", features/survey/survey2/expert.ts).
 * Every country is listed by name (Eman, 28 Nov); the closed field shows the short "NZ +64".
 *
 * The number is personal, so the field stays out of session recordings: data-clarity-mask for
 * Clarity and ph-no-capture for PostHog, as the survey's other free-text boxes.
 */
const ExpertPhoneField: FC<{
  value: string;
  onChange: (value: string) => void;
  /** Next was refused: say what is missing. */
  showError: boolean;
}> = ({ value, onChange, showError }) => {
  const id = useId();
  // The field opens on a Yes, in the browser, so the browser's own time zone and languages are
  // there to read.
  const guess = useMemo(
    () =>
      guessExpertCountry(
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        typeof navigator === "undefined" ? [] : navigator.languages
      ),
    []
  );
  const { code, number } = splitExpertPhone(value, expertDialCode(guess));
  // The country picked, so Jamaica stays Jamaica although the number keeps only its +1.
  const [picked, setPicked] = useState(guess);
  const country = expertCountryFor(code, picked);
  const helperId = `${id}-helper`;
  const errorId = `${id}-error`;
  const field =
    "h-12 rounded-xl border border-[#d6d1de] bg-white font-sans text-[#161021] focus:outline focus:outline-2 focus:outline-offset-1 focus:outline-[#8f72c0]";

  return (
    <div className="-mt-1 rounded-[14px] border border-[#e4dcf0] bg-[#faf8fd] px-4 py-[14px] motion-safe:animate-expert-phone-in">
      <label htmlFor={id} className="block font-sans text-[13.5px] font-bold text-[#161021]">
        {EXPERT_COPY.phoneLabel}
      </label>
      <div className="mt-2 flex gap-2">
        {/* 16px, not 15 as on the board: iOS zooms into a smaller form control and never back out. */}
        <div className="relative w-[104px] flex-none">
          <select
            aria-label={EXPERT_COPY.codeLabel}
            value={country}
            onChange={(e) => {
              setPicked(e.target.value);
              onChange(joinExpertPhone(expertDialCode(e.target.value), number));
            }}
            className={`${field} w-full appearance-none pl-[10px] pr-6 text-[16px] font-semibold text-transparent`}
          >
            {EXPERT_COUNTRIES.map((c) => (
              <option key={c.iso} value={c.iso} className="font-normal text-[#161021]">
                {c.name} {c.code}
              </option>
            ))}
          </select>
          {/* The closed field's short label over the transparent select; the list names countries. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-[10px] flex items-center font-sans text-[16px] font-semibold text-[#161021]"
          >
            {expertCountryLabel(country)}
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className="pointer-events-none absolute right-[9px] top-1/2 h-3 w-3 -translate-y-1/2 text-[#5b5568]"
          >
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </div>
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder={EXPERT_COPY.phonePlaceholder}
          maxLength={EXPERT_PHONE_MAX_LENGTH}
          value={number}
          onChange={(e) => onChange(joinExpertPhone(code, e.target.value))}
          aria-invalid={showError || undefined}
          aria-describedby={showError ? `${helperId} ${errorId}` : helperId}
          data-clarity-mask="true"
          className={`${field} ph-no-capture min-w-0 flex-1 px-[14px] text-[16px] placeholder:text-[#8e8e8e]`}
        />
      </div>
      <p id={helperId} className="mt-2 font-sans text-[12px] leading-[17px] text-[#5b5568]">
        {EXPERT_COPY.phoneHelper}
      </p>
      {showError && (
        <p
          id={errorId}
          role="alert"
          className="mt-2 font-sans text-[12.5px] font-semibold leading-[18px] text-[#d92d20]"
        >
          {EXPERT_COPY.phoneMissing}
        </p>
      )}
    </div>
  );
};

export default ExpertPhoneField;
