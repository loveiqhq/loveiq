"use client";

/**
 * The details screen, the survey's last (Survey Spec v1.5, Flow step 10): name (optional), email and
 * the newsletter switch (off until switched on: a switch that starts on isn't valid consent), on one
 * screen. Next on it sends the survey; what is missing is named under its field. No country: dropped
 * on 19 Dec 2026, as Survey 2.0 dropped it.
 */
import { useId, useRef, type FC } from "react";

export interface DetailsValue {
  name: string;
  email: string;
  optin: boolean;
}
export const EMPTY_DETAILS: DetailsValue = { name: "", email: "", optin: false };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The fields still missing or wrong, in screen order. The name may stay empty (16 Dec 2026). */
export function detailsIssues(d: DetailsValue): "email"[] {
  return EMAIL.test(d.email.trim()) ? [] : ["email"];
}

/** What the submit route takes: an empty name as none. */
export const asContact = (d: DetailsValue) => ({
  email: d.email.trim(),
  name: d.name.trim() || null,
  optin: d.optin,
});

const LABEL = "font-serif text-[18px] font-medium leading-[1.3] text-[#161021] sm:text-[20px]";
const GUIDE = "mt-1 font-sans text-[13px] leading-[19px] text-[#4a4458]";
const INPUT =
  "mt-3 w-full border-b-2 bg-transparent pb-2.5 pt-1.5 font-sans text-[17px] text-[#161021] placeholder:text-black/35 focus:outline-none";
const ERROR = "mt-2 font-sans text-[13px] font-medium text-[#d93a3a]";

const LibidoDetails: FC<{
  value: DetailsValue;
  onChange: (next: DetailsValue) => void;
  /** Go on the phone's keyboard, or Enter: what Next does. */
  onEnter: () => void;
  /** Next was pressed with something missing: name it under its field. */
  showIssues: boolean;
}> = ({ value, onChange, onEnter, showIssues }) => {
  const id = useId();
  const email = useRef<HTMLInputElement>(null);
  const issues = showIssues ? detailsIssues(value) : [];
  const set = (patch: Partial<DetailsValue>) => onChange({ ...value, ...patch });
  const emailBad = issues.includes("email");
  return (
    <div className="flex flex-col gap-7">
      <div>
        <label htmlFor={`${id}-name`} className={LABEL}>
          What should we call you in our emails? (optional)
        </label>
        <p className={GUIDE}>Only used in our emails. You can leave it empty.</p>
        <input
          id={`${id}-name`}
          type="text"
          autoComplete="given-name"
          enterKeyHint="next"
          maxLength={80}
          placeholder="Enter your name."
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") email.current?.focus();
          }}
          className={`${INPUT} border-[rgba(107,91,149,0.2)] focus:border-[rgba(107,91,149,0.5)]`}
        />
      </div>

      <div>
        <label htmlFor={`${id}-email`} className={LABEL}>
          What’s your email? Feel free to use an anonymous one.
        </label>
        <p className={GUIDE}>Use an inbox you check. A private one works best.</p>
        <input
          ref={email}
          id={`${id}-email`}
          type="email"
          inputMode="email"
          autoComplete="email"
          enterKeyHint="go"
          maxLength={254}
          placeholder="Enter a valid email address."
          value={value.email}
          aria-invalid={emailBad || undefined}
          aria-describedby={emailBad ? `${id}-email-error` : undefined}
          onChange={(e) => set({ email: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") onEnter();
          }}
          className={`${INPUT} ${emailBad ? "border-[#d93a3a]" : "border-[rgba(107,91,149,0.2)] focus:border-[rgba(107,91,149,0.5)]"}`}
        />
        {emailBad && (
          <p id={`${id}-email-error`} className={ERROR}>
            Enter a valid email address.
          </p>
        )}
      </div>

      <div className="rounded-[14px] border border-[#e8e8ee] bg-[#f3f4f7] px-4 py-3.5">
        <div className="flex items-center gap-4">
          <span
            id={`${id}-optin`}
            className="flex-1 font-sans text-[15px] font-semibold leading-[21px] text-[#161021]"
          >
            Would you like to receive free Applied Psychometrics hints and insights?
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={value.optin}
            aria-labelledby={`${id}-optin`}
            onClick={() => set({ optin: !value.optin })}
            className={`flex h-[26px] w-[44px] flex-none items-center rounded-full p-[3px] transition-colors focus-visible-ring ${value.optin ? "justify-end bg-[#6b5b95]" : "justify-start bg-[#d9d4e2]"}`}
          >
            <span className="h-5 w-5 rounded-full bg-white shadow-[0_1px_2px_rgba(22,16,33,0.25)]" />
          </button>
        </div>
        <p className="mt-1.5 font-sans text-[13px] leading-[19px] text-[#4a4458]">
          {value.optin ? "Yes, please. " : "Switch on if you’d like them. "}
          Insights on desire, intimacy and new tests. We see which emails are opened, to improve
          them.
        </p>
      </div>
    </div>
  );
};

export default LibidoDetails;
