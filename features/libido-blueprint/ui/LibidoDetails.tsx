"use client";

/**
 * The details screen, the survey's last (Survey Spec v1.5, Flow step 10, DET.NAME to DET.COUNTRY):
 * name (optional), email, the newsletter switch (off until switched on: a switch that starts on isn't
 * valid consent) and country, on one screen. Next on it sends the survey; what is missing is named
 * under its field.
 */
import { useId, type FC } from "react";

import type { SurveyQuestion } from "@/data/survey-data";
import { COUNTRY_CODE_MAP } from "@/data/countries";
import CountryQuestion from "@features/survey/ui/questions/CountryQuestion";

export interface DetailsValue {
  name: string;
  email: string;
  optin: boolean;
  /** The country's name as the list shows it; sent as its ISO code. */
  country: string;
}
export const EMPTY_DETAILS: DetailsValue = { name: "", email: "", optin: false, country: "" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The fields still missing or wrong, in screen order. The name may stay empty (16 Dec 2026). */
export function detailsIssues(d: DetailsValue): ("email" | "country")[] {
  const out: ("email" | "country")[] = [];
  if (!EMAIL.test(d.email.trim())) out.push("email");
  if (!COUNTRY_CODE_MAP[d.country]) out.push("country");
  return out;
}

/** What the submit route takes: the country as its ISO code, an empty name as none. */
export const asContact = (d: DetailsValue) => ({
  email: d.email.trim(),
  name: d.name.trim() || null,
  country: COUNTRY_CODE_MAP[d.country] ?? "",
  optin: d.optin,
});

const COUNTRY_QUESTION: SurveyQuestion = {
  qId: "DET.COUNTRY",
  cId: 0,
  chapter: "Your details",
  question: "Which country do you live in?",
  answerType: "single",
  options: [],
  required: true,
  guide: "",
  supportAndGuidance: "",
};

const LABEL = "font-serif text-[18px] font-medium leading-[1.3] text-[#161021] sm:text-[20px]";
const GUIDE = "mt-1 font-sans text-[13px] leading-[19px] text-[#4a4458]";
const INPUT =
  "mt-3 w-full border-b-2 bg-transparent pb-2.5 pt-1.5 font-sans text-[17px] text-[#161021] placeholder:text-black/35 focus:outline-none";
const ERROR = "mt-2 font-sans text-[13px] font-medium text-[#d93a3a]";

const LibidoDetails: FC<{
  value: DetailsValue;
  onChange: (next: DetailsValue) => void;
  /** Next was pressed with something missing: name it under its field. */
  showIssues: boolean;
}> = ({ value, onChange, showIssues }) => {
  const id = useId();
  const issues = showIssues ? detailsIssues(value) : [];
  const set = (patch: Partial<DetailsValue>) => onChange({ ...value, ...patch });
  const emailBad = issues.includes("email");
  const countryBad = issues.includes("country");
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
          maxLength={80}
          placeholder="Enter your name."
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          className={`${INPUT} border-[rgba(107,91,149,0.2)] focus:border-[rgba(107,91,149,0.5)]`}
        />
      </div>

      <div>
        <label htmlFor={`${id}-email`} className={LABEL}>
          What’s your email? Feel free to use an anonymous one.
        </label>
        <p className={GUIDE}>Use an inbox you check. A private one works best.</p>
        <input
          id={`${id}-email`}
          type="email"
          inputMode="email"
          autoComplete="email"
          maxLength={254}
          placeholder="Enter a valid email address."
          value={value.email}
          aria-invalid={emailBad || undefined}
          aria-describedby={emailBad ? `${id}-email-error` : undefined}
          onChange={(e) => set({ email: e.target.value })}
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

      <div>
        <p className={LABEL}>Which country do you live in?</p>
        <p className={GUIDE}>Where you live most of the time.</p>
        <div className="mt-2">
          <CountryQuestion
            question={COUNTRY_QUESTION}
            value={value.country || null}
            onChange={(c) => set({ country: c })}
            heading={false}
          />
        </div>
        {countryBad && (
          <p role="alert" className={ERROR}>
            Select your country.
          </p>
        )}
      </div>
    </div>
  );
};

export default LibidoDetails;
