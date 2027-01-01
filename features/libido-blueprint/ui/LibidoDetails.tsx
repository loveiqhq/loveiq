"use client";

/**
 * The details screen, the survey's last (Survey Spec v1.5, Flow step 10): name (optional), email and
 * the newsletter switch (off until switched on: a switch that starts on isn't valid consent), on one
 * screen. Next on it sends the survey; what is missing is named under its field. The follow-ups about
 * the report (server/journey.ts) come whatever the switch says, so the email field says that they do.
 * No country: dropped on 19 Dec 2026, as Survey 2.0 dropped it.
 */
import { useId, useRef, type FC } from "react";

import { FOCUS, Heading, LINE_FIELD } from "./LibidoParts";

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

const LABEL = "block text-[15px] font-bold leading-[21px] text-[#161021]";
const GUIDE = "mt-1 text-[13px] leading-[18px] text-[#6b6678]";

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
    <>
      <Heading text="Your details" />
      <div className="mt-[22px] flex flex-col gap-[26px]">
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
            placeholder="e.g. Alex"
            value={value.name}
            onChange={(e) => set({ name: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") email.current?.focus();
            }}
            className={`mt-2.5 ${LINE_FIELD}`}
          />
        </div>

        <div>
          <label htmlFor={`${id}-email`} className={LABEL}>
            What’s your email? Feel free to use an anonymous one.
          </label>
          <p id={`${id}-email-about`} className={GUIDE}>
            Use an inbox you check. A private one works best. We’ll send your report there, and
            emails about it, some with offers. Each has a link that stops them.
          </p>
          <input
            ref={email}
            id={`${id}-email`}
            type="email"
            inputMode="email"
            autoComplete="email"
            enterKeyHint="go"
            maxLength={254}
            placeholder="e.g. name@example.com"
            value={value.email}
            aria-invalid={emailBad || undefined}
            aria-describedby={`${id}-email-about${emailBad ? ` ${id}-email-error` : ""}`}
            onChange={(e) => set({ email: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") onEnter();
            }}
            className={`mt-2.5 ${LINE_FIELD} ${emailBad ? "!border-[#d93a3a]" : ""}`}
          />
          {emailBad && (
            <p id={`${id}-email-error`} className="mt-2 text-[13px] font-medium text-[#d93a3a]">
              Enter a valid email address.
            </p>
          )}

          <p id={`${id}-optin`} className="mt-3.5 text-[14px] font-bold leading-5 text-[#161021]">
            Would you like to receive free Applied Psychometrics hints and insights?
          </p>
          <p id={`${id}-optin-about`} className={GUIDE}>
            Insights on desire, intimacy and new tests. We see which emails you open and click, to
            improve them.
          </p>
          <button
            type="button"
            role="switch"
            aria-checked={value.optin}
            aria-labelledby={`${id}-optin ${id}-optin-answer`}
            aria-describedby={`${id}-optin-about`}
            onClick={() => set({ optin: !value.optin })}
            className={`mt-2.5 flex min-h-[52px] w-full items-center gap-5 rounded-[14px] border py-1.5 pl-[18px] pr-4 text-left text-[15px] leading-[22px] text-[#3f3a4d] ${FOCUS} ${value.optin ? "border-[#6b5b95] bg-[#f1edf8]" : "border-[#e8e8ee] bg-[#f3f4f7]"}`}
          >
            <span id={`${id}-optin-answer`} className="flex-1">
              {value.optin ? "Yes, please" : "No, thanks"}
            </span>
            <span
              aria-hidden
              className={`flex h-[26px] w-11 flex-none items-center rounded-full p-[3px] ${value.optin ? "justify-end bg-[#6b5b95]" : "bg-[#d9d4e2]"}`}
            >
              <span className="h-5 w-5 rounded-full bg-white shadow-[0_1px_2px_rgba(22,16,33,0.2)]" />
            </span>
          </button>
        </div>
      </div>
    </>
  );
};

export default LibidoDetails;
